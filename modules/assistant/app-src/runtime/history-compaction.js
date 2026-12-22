import { createModelRequestRetry } from './model-retry.js';
import { invalidateContextUsage, projectInputTokens } from './context-stats.js';
import { resetMessageWindow } from '../../../agent-core/ui/message-windowing.js';
import { checkpointText, currentCheckpoint, turnStartCheckpoint } from '../state/compaction-history.js';
import { projectTaskPlan, taskPlanSnapshot } from '../state/task-plan.js';
import { selectCompactionRange } from './compaction-range.js';
import { fitSummaryChunk, preparePrefixSummary, prepareSummary, readSubmittedSummary } from './summary-request.js';
import { hasImageParts } from './request-images.js';
import { ACTIVITY_COPY } from '../ui/activity-copy.js';
import { loadedSkillIds } from '../../shared/skill-tools.js';
import { PLAN_WRITE } from '../../shared/plan-contract.js';
import { activeDrawingHandoffs, archivedDrawingHandoffs } from '../state/drawing-handoffs.js';
import { preserveToolThinking, replayAfterPrefixChange } from '../../../agent-core/runtime/history-replay.js';
import { summaryRecordLines } from '../../../agent-core/runtime/summary-chunks.js';
import { estimateConversationTokens, estimateMessageTokenCosts } from '../../../agent-core/runtime/context-tokens.js';
import { projectModelHistory } from '../state/message-history.js';
import { projectDeliveredAnswers } from '../../plugins/delivery/history.js';
import { TOOL_RESULT_READ } from '../../../agent-core/runtime/tool-result-contract.js';

export function splitMessagesIntoTurns(messages = []) {
    const turns = [];
    let currentTurn = [];

    (messages || []).filter((message) => !message?.approvalRequest).forEach((message) => {
        if (message.role === 'user' && currentTurn.length) {
            turns.push(currentTurn);
            currentTurn = [message];
            return;
        }
        currentTurn.push(message);
    });

    if (currentTurn.length) {
        turns.push(currentTurn);
    }

    return turns.filter((turn) => turn.length);
}

export function createHistoryCompactionController(deps) {
    const {
        createRequestRetry = createModelRequestRetry,
        state,
        render,
        persistSession,
        getToolDefinitions = () => [],
        getActiveProviderConfig,
        getCompactionProviderConfig,
        createAdapter,
        formatToolResultDisplay,
        buildTextWithAttachmentSummary,
        compactionThreshold,
        requestInputLimit,
        updateContextStats,
        toProviderMessages,
        prepareRetained = toProviderMessages,
        mapMessageCosts = (_messages, costs) => costs,
    } = deps;

    function normalizeSummarySourceText(text) {
        return String(text || '').replace(/\r\n/g, '\n').trim();
    }

    function getMessageTextForSummary(message, handoffs) {
        if (message?.approvalRequest) {
            return '';
        }
        if (message.role === 'tool') {
            if (message.replayOnly) return message.content;
            const display = formatToolResultDisplay(message);
            const lines = [
                display?.summary ? `工具摘要:\n${display.summary}` : '',
                display?.continuation ? `仅在产生此结果的那次运行中可续读：${TOOL_RESULT_READ} ${JSON.stringify(display.continuation)}` : '',
                display?.details ? `工具输出详情:\n${display.details}` : '',
                !display?.summary && !display?.details ? `工具原始结果:\n${message.content || ''}` : '',
            ].filter(Boolean);
            if (handoffs.has(message)) lines.push(JSON.stringify(handoffs.get(message)));
            return normalizeSummarySourceText(lines.join('\n\n'));
        }
        if (message.role === 'assistant' && Array.isArray(message.toolCalls) && message.toolCalls.length) {
            const toolLines = message.toolCalls.filter(call => call.name !== PLAN_WRITE)
                .map(toolCall => `工具: ${toolCall.name} ${toolCall.arguments || '{}'}`.trim());
            return normalizeSummarySourceText([message.content || '', ...toolLines].filter(Boolean).join('\n'));
        }
        // The page handoff is part of what the user sent; keep it in the summary source.
        const text = [message.handoff, message.content].filter(Boolean).join('\n\n');
        return normalizeSummarySourceText(buildTextWithAttachmentSummary(text, message.attachments));
    }

    function messageLabel(message) {
        return message.role === 'user'
            ? '用户'
            : message.role === 'assistant'
                ? '助手'
                : `工具${message.toolName ? `(${message.toolName})` : ''}`;
    }

    function getActiveContextMessages() {
        return state.messages.filter(message => !message.approvalRequest);
    }

    function summaryRecords(messages) {
        return projectDeliveredAnswers(projectModelHistory(messages)).filter(message =>
            (message.role !== 'tool' || message.toolName !== PLAN_WRITE)
            && (message.role !== 'assistant' || message.content?.trim()
                || message.toolCalls?.some(call => call.name !== PLAN_WRITE)));
    }

    async function submitSummary({ adapter, providerConfig }, { request, tokens, textField }, signal) {
        const limit = requestInputLimit(providerConfig);
        if (tokens > limit) throw new Error(ACTIVITY_COPY.summaryOverBudget(tokens, limit));
        const retry = createRequestRetry();
        request.promptCacheKey = state.assistantSessionId;
        let result;
        try {
            while (true) {
                signal?.throwIfAborted();
                try {
                    result = await adapter.chat(request, retry.transport);
                    break;
                }
                catch (error) { if (!await retry.wait(error, signal)) throw error; }
            }
        } finally { retry.reset(); }
        signal?.throwIfAborted();
        return readSubmittedSummary(result, textField);
    }

    async function summarizeHistory(summarizer, { archived, prior, current, retained, recent, base, carried, replay }, signal) {
        const { providerConfig, presetName } = summarizer;
        try {
            const limit = requestInputLimit(providerConfig);
            const handoffs = archivedDrawingHandoffs(archived);
            // Archive order is inherited receipts, newly archived history, then current-turn work.
            const drawingHandoffs = [...carried, ...handoffs.values()];
            const drawingHandoffCount = carried.length + prior.filter(message => handoffs.has(message)).length;
            const pinned = new Set(retained);
            const format = message => `${messageLabel(message)}: ${getMessageTextForSummary(message, handoffs) || '[空]'}`;
            const prepare = (summary, records, tail = '') => prepareSummary(summary, records, tail, providerConfig, signal);
            // The main request replays the entire tail. A smaller summary preset only needs the archive.
            const tailText = summaryRecords(recent).map(format).join('\n');
            const background = tailText && prepare('', '', tailText).tokens <= limit ? tailText : '';
            async function fold(messages, checkpoint, tail, prefixOptions) {
                // Only the first, unchanged archive starts at the main request's prefix. Later folds
                // incorporate paid summaries and must not replay earlier work or cross the rewind boundary.
                // Attachment metadata can outlive the image bytes. The text path
                // preserves those filenames as well as descriptions of live images.
                if (prefixOptions && messages.length && !messages.some(message => message.attachments?.length)) {
                    const prefix = toProviderMessages(messages, { ...prefixOptions, finalAnswerReminderText: '' });
                    if (!hasImageParts(prefix)) {
                        const prepared = preparePrefixSummary(prefix, tail, prefixOptions, providerConfig, signal);
                        if (prepared.tokens <= limit && projectInputTokens(state, prepared.measurement).usedTokens <= limit) {
                            return submitSummary(summarizer, prepared, signal);
                        }
                    }
                }
                let summary = checkpointText(checkpoint);
                const turns = splitMessagesIntoTurns(summaryRecords(messages));
                let remaining = summaryRecordLines(turns, message => pinned.has(message) ? `[Retained] ${format(message)}` : format(message)).join('\n').trim();
                let lastSize = 0;
                while (remaining) {
                    signal?.throwIfAborted();
                    const chunk = fitSummaryChunk(remaining, records => prepare(summary, records), limit, lastSize);
                    if (tail && chunk.end === remaining.length) {
                        const final = prepare(summary, remaining, tail);
                        if (final.tokens <= limit) return submitSummary(summarizer, final, signal);
                    }
                    summary = await submitSummary(summarizer, chunk, signal);
                    lastSize = chunk.end;
                    remaining = remaining.slice(chunk.end);
                }
                // The last chunk may have needed the room. Reuse its result if even that plus the tail is too large.
                if (tail) {
                    const final = prepare(summary, '', tail);
                    if (final.tokens <= limit) return submitSummary(summarizer, final, signal);
                }
                // With no submission, do not persist the serialized receipts as part of the prose.
                return lastSize ? summary : checkpoint?.summary ?? '';
            }
            const priorSummary = prior.length ? await fold(prior, base, '', replay) : undefined;
            const beforeTurn = prior.length ? { summary: priorSummary, drawingHandoffs: drawingHandoffs.slice(0, drawingHandoffCount) } : base;
            const summary = await fold(current, beforeTurn, background, prior.length ? null : replay);
            return { priorSummary, summary, drawingHandoffs, drawingHandoffCount };
        } catch (error) {
            if (signal?.aborted || error?.name === 'AbortError') throw error;
            throw Object.assign(new Error(ACTIVITY_COPY.summaryFailed(error.message, presetName), { cause: error }), { code: 'assistant_summary_failed' });
        }
    }

    // A larger archive advances only the unsummarized suffix. Drafts never enter session history.
    async function extendCheckpoint(summarizer, context, { archived, retained, priorCount }, pinned, draft, signal) {
        const previous = currentCheckpoint(state);
        const checkpoint = draft?.checkpoint ?? previous;
        const covered = draft?.covered ?? 0;
        const prior = pinned ? archived.slice(0, priorCount) : [];
        const addedPrior = prior.slice(covered);
        const hasCurrent = priorCount < archived.length;
        // A live update may already mention this user's work. It can seed more work in the
        // same draft, but never an extension of the archive before the rewind boundary.
        const usePrefix = checkpoint?.turnStart?.prefixOnly && (!draft || addedPrior.length);
        const last = state.compactions?.lastIndexOf(previous) ?? -1;
        const keepReceipts = draft || last >= (pinned?.compactionEpoch ?? 0);
        const cut = context.lastIndexOf(archived.at(-1)) + 1;
        const { priorSummary, summary, drawingHandoffs, drawingHandoffCount } = await summarizeHistory(summarizer, {
            replay: draft || usePrefix ? null : summarizer.replay,
            archived: archived.slice(covered), prior: addedPrior, retained,
            current: context.slice((draft?.cut ?? 0) + addedPrior.length, cut),
            recent: draft ? [] : context.slice(cut),
            base: usePrefix ? turnStartCheckpoint(checkpoint) : checkpoint,
            carried: keepReceipts ? checkpoint?.drawingHandoffs ?? [] : [],
        }, signal);
        // Project the entire final prefix once from the committed plan; the pinned user is crossed at most once.
        const prefix = hasCurrent && pinned ? [...prior, pinned, ...archived.slice(priorCount)] : archived;
        const plan = taskPlanSnapshot(projectTaskPlan(prefix, previous?.plan).steps, retained, { throughUser: hasCurrent });
        const next = { summary, ...(plan ? { plan } : {}) };
        if (pinned) {
            const boundary = prior.length > covered ? {
                summary: priorSummary, planSteps: projectTaskPlan(prior, previous?.plan).steps,
                ...(drawingHandoffCount ? { drawingHandoffCount } : {}),
            } : draft?.checkpoint.turnStart;
            next.turnStart = { ...boundary, archivedSkillIds: loadedSkillIds(prior, state.archivedSkillIds) };
            if (!hasCurrent) next.turnStart.prefixOnly = true;
            else delete next.turnStart.prefixOnly;
        }
        // A mixed checkpoint needs the unresolved prefix to undo a later save. Other checkpoints
        // can retire the failure immediately; older checkpoints already own their own undo data.
        if (drawingHandoffs.length) next.drawingHandoffs = next.turnStart?.drawingHandoffCount
            ? drawingHandoffs : activeDrawingHandoffs(drawingHandoffs);
        return { checkpoint: next, covered: archived.length, cut };
    }

    // Do not buy a rejected summary of the same prefix again within a run.
    const skippedThrough = new WeakMap();

    async function ensureContextBudget(mainAdapter, signal, options = {}) {
        const runKey = mainAdapter ?? signal;
        signal?.throwIfAborted();
        const context = getActiveContextMessages();
        const original = toProviderMessages(context, options);
        const tools = options.requestTools ?? getToolDefinitions();
        updateContextStats(original, tools);
        const pressure = state.contextStats.usedTokens;
        const limit = requestInputLimit();
        const checkLimit = used => {
            if (used > limit) throw Object.assign(new Error(ACTIVITY_COPY.contextFull(used, limit)), { code: 'assistant_context_over_budget' });
        };
        const threshold = compactionThreshold();
        if (!options.manual && (threshold === null || pressure <= threshold)) {
            checkLimit(pressure);
            return original;
        }
        const providerConfig = getActiveProviderConfig();
        // DeepSeek Messages requires the whole tool turn even after a summary.
        // Use the same projection for the tail budget and the saved checkpoint.
        const afterSummary = messages => replayAfterPrefixChange(messages, providerConfig);
        const count = messages => estimateConversationTokens({ messages, tools, providerConfig });
        const before = count(original);
        const userIndex = context.findLastIndex(message => message.role === 'user');
        const pinned = context[userIndex];
        const pinnedMessages = [...(options.pinnedMessages ?? [])];
        if (options.unseenBatchSize) pinnedMessages.push(...context.slice(-options.unseenBatchSize));
        const required = afterSummary(pinned ? [pinned, ...pinnedMessages] : pinnedMessages);
        const fixed = count(toProviderMessages(required, { ...options, historySummary: '', estimateImages: true }));
        checkLimit(fixed);
        function autoRange() {
            // A summary can share the first user's wire message; only raw history spends the tail allowance.
            const raw = currentCheckpoint(state) ? toProviderMessages(context, { ...options, historySummary: '' }) : original;
            // Claude's signed thinking is sent until a checkpoint replaces the prefix.
            const claude = !preserveToolThinking(providerConfig) && ['anthropic', 'sillytavern-claude'].includes(providerConfig.provider);
            const replay = afterSummary(raw);
            const costs = mapMessageCosts(replay, estimateMessageTokenCosts(replay, tools, providerConfig));
            const sourceIndices = projectModelHistory(context, (_message, index) => index);
            const historyOffset = costs.length - Number(!!options.finalAnswerReminderText) - sourceIndices.length;
            const timelineCosts = context.map(() => 0);
            sourceIndices.forEach((sourceIndex, i) => { timelineCosts[sourceIndex] += costs[historyOffset + i]; });
            // If the existing packet is unsendable, leave room for its memory separately from the raw cap.
            const memoryRoom = pressure > limit && raw !== original ? before - count(raw) : 0;
            const tailCapacity = Math.max(0, limit - fixed - Math.max(memoryRoom, 0));
            return (capacity = tailCapacity) => selectCompactionRange(context, timelineCosts, limit, capacity, pinnedMessages,
                { requireArchive: claude && pressure > limit });
        }
        const priorEnd = pinned ? userIndex : context.length;
        const selectRange = options.manual ? null : autoRange();
        let range = selectRange ? selectRange()
            : { archived: context.slice(0, priorEnd), retained: context.slice(priorEnd), priorCount: priorEnd };
        if (!range.archived.length || skippedThrough.get(runKey) === range.archived.at(-1)) {
            checkLimit(pressure);
            return original;
        }

        const previousPhase = state.progressLabel;
        const previous = { messages: state.messages, compactions: state.compactions, archivedSkillIds: state.archivedSkillIds, contextStats: state.contextStats };
        state.compactionPending = true;
        state.progressLabel = ACTIVITY_COPY.compacting;
        render();
        try {
            const selected = getCompactionProviderConfig?.();
            const summarizer = selected
                ? { adapter: createAdapter(selected), providerConfig: selected, presetName: selected.currentPresetName }
                : { adapter: mainAdapter ?? createAdapter(providerConfig), providerConfig };
            const target = summarizer.providerConfig;
            // The delivery system prompt requires a tool call. Its higher-priority
            // instructions conflict with the prefix summarizer's text-only contract.
            if (!options.delivery && providerConfig.modelId && target.modelId === providerConfig.modelId && target.provider === providerConfig.provider
                && target.model === providerConfig.model && target.baseUrl === providerConfig.baseUrl) {
                summarizer.replay = { ...options, requestTools: tools };
            }
            let draft, messages, next, after;
            while (true) {
                draft = await extendCheckpoint(summarizer, context, range, pinned, draft, signal);
                signal?.throwIfAborted();
                messages = afterSummary(range.retained);
                next = await prepareRetained(messages, { ...options, historySummary: checkpointText(draft.checkpoint, messages),
                    historyCheckpoint: draft.checkpoint }, signal);
                signal?.throwIfAborted();
                after = count(next);
                // A sendable original can simply skip an unhelpful summary. Manual mode never prunes the current turn.
                if (after <= limit || pressure <= limit || !selectRange || !range.retainedTokens) break;
                // When the mandatory input and handoff fit below the trigger, don't pay again on the next short turn.
                const trigger = threshold ?? limit;
                const target = after - range.retainedTokens <= trigger ? Math.min(limit, trigger) : limit;
                const smaller = selectRange(Math.max(0, range.retainedTokens - (after - target)));
                if (smaller.archived.length <= range.archived.length) break;
                range = smaller;
            }
            let record;
            if (after >= before || (after > limit && pressure <= limit)) {
                checkLimit(pressure);
                record = { skipped: true };
            } else {
                checkLimit(after);
                record = { before, ...draft.checkpoint, after };
                state.messages = messages;
                state.archivedSkillIds = loadedSkillIds(range.archived, previous.archivedSkillIds);
            }
            state.compactions = [...(previous.compactions || []), record];
            if (!record.skipped) {
                // The old measurement still applies if the checkpoint cannot be saved.
                previous.modelUsage = state.modelUsage;
                invalidateContextUsage(state);
                updateContextStats(next, tools);
            }
            state.compactionPending = false;
            const saved = await persistSession();
            if (saved?.ok === false) throw new Error(ACTIVITY_COPY.compactionSaveFailed(saved.error));
            if (record.skipped) {
                skippedThrough.set(runKey, range.archived.at(-1));
                return original;
            }
            skippedThrough.delete(runKey);
            resetMessageWindow(state);
            return next;
        } catch (error) {
            Object.assign(state, previous);
            if (signal?.aborted || error?.name === 'AbortError') throw error;
            // The outer run failure handler persists the same terminal state, without an extra chat reply.
            state.compactions = [...(previous.compactions || []), { error: error.message }];
            throw Object.assign(error, { compactionReported: true });
        } finally {
            state.compactionPending = false;
            state.progressLabel = previousPhase;
            render();
        }
    }

    return { ensureContextBudget, getActiveContextMessages };
}
