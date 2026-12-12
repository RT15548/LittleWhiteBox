import { createModelRequestRetry } from './model-retry.js';
import { resetMessageWindow } from '../../../agent-core/ui/message-windowing.js';
import { checkpointText, currentCheckpoint, currentHistorySummary } from '../state/compaction-history.js';
import { projectTaskPlan, taskPlanSnapshot } from '../state/task-plan.js';
import { selectCompactionRange } from './compaction-range.js';
import { buildSummaryRequest, readSubmittedSummary } from './summary-request.js';
import { ACTIVITY_COPY } from '../ui/activity-copy.js';
import { loadedSkillIds } from '../../shared/skill-tools.js';
import { DELEGATE_RUN, PLAN_WRITE } from '../../shared/plan-contract.js';
import { imageResultFiles } from '../../shared/image-tools.js';
import { dropInvalidatedThinkingFromMessage } from '../../../agent-core/runtime/protocol.js';
import { resolveModelFamily } from '../../../agent-core/reasoning-capabilities.js';
import { estimateTokenCount, estimateConversationTokens, estimateMessageTokenCosts } from '../../../agent-core/runtime/context-tokens.js';
import { projectModelHistory } from '../state/message-history.js';
import { TOOL_RESULT_READ } from '../../../agent-core/runtime/tool-result-contract.js';

// The delegate's visible conclusion may be empty even after it produced images.
// Preserve its exact handoff as data; never store or send image bytes in a summary.
function delegateDrawingHandoff(message) {
    if (message.role !== 'tool' || message.toolName !== DELEGATE_RUN) return null;
    let result;
    try { result = JSON.parse(message.content); } catch { return null; }
    const images = imageResultFiles(result).map(file => file.path);
    const drawingFailures = (Array.isArray(result?.drawingFailures) ? result.drawingFailures : []).filter(Boolean).map(({ error, receiptId, receivedCount }) =>
        ({ error, receiptId, receivedCount }));
    return images.length || drawingFailures.length ? { images, drawingFailures } : null;
}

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

    // Archived history can exceed one request (a long tool run may hold whole
    // written files). It is read in consecutive pieces of at most half the
    // request capacity, leaving the rest for the running summary it is folded into.
    function buildSummaryChunks(turns, handoffs, inputLimit, retainedUser) {
        const limit = Math.max(1, Math.floor(inputLimit / 2));
        // A character is at most four UTF-8 bytes, so this slice fits the token limit.
        const pieceChars = Math.max(1, Math.floor(limit * 3.35 / 4));
        const pieces = turns.flatMap((turn, index) => [
            `第 ${index + 1} 段历史:`,
            ...turn.map(message => `${message === retainedUser ? '本轮用户原话（将保留在对话中，供理解后续记录）' : messageLabel(message)}: ${getMessageTextForSummary(message, handoffs) || '[空]'}`),
            '',
        ]).flatMap(line => (line.length <= pieceChars ? [line]
            : Array.from({ length: Math.ceil(line.length / pieceChars) }, (_, index) => line.slice(index * pieceChars, (index + 1) * pieceChars))));
        const chunks = [];
        let size = Infinity;
        for (const piece of pieces) {
            const tokens = estimateTokenCount(piece) + 1;
            if (size + tokens > limit) { chunks.push([]); size = 0; }
            chunks.at(-1).push(piece);
            size += tokens;
        }
        return chunks;
    }

    function buildSummarySource(lines, existingSummary = '') {
        return [
            ...(existingSummary?.trim()
                ? ['已有历史摘要（当前记忆底稿，除非新增历史明确纠正，否则需要合并保留）:', existingSummary.trim(), '']
                : []),
            ...lines,
        ].join('\n').trim();
    }

    function getActiveContextMessages() {
        return state.messages.filter(message => !message.approvalRequest);
    }

    async function summarizeMessages({ adapter, providerConfig, presetName }, messages, summary, signal, handoffs, retainedUser) {
        try {
            const inputLimit = requestInputLimit(providerConfig);
            const source = projectModelHistory(retainedUser ? [retainedUser, ...messages] : messages).filter(message =>
                (message.role !== 'tool' || message.toolName !== PLAN_WRITE)
                && (message.role !== 'assistant' || message.content?.trim() || !message.toolCalls?.length
                    || message.toolCalls.some(call => call.name !== PLAN_WRITE)));
            for (const lines of buildSummaryChunks(splitMessagesIntoTurns(source), handoffs, inputLimit, retainedUser)) {
                const request = buildSummaryRequest(buildSummarySource(lines, summary), providerConfig, signal);
                const inputTokens = estimateConversationTokens({ messages: [{ role: 'system', content: request.systemPrompt }, ...request.messages],
                    tools: request.tools, providerConfig });
                if (inputTokens > inputLimit) throw new Error(ACTIVITY_COPY.summaryOverBudget(inputTokens, inputLimit));
                const retry = createRequestRetry();
                let result;
                try {
                    while (true) {
                        signal?.throwIfAborted();
                        try { result = await adapter.chat(request, retry.transport); break; }
                        catch (error) { if (!await retry.wait(error, signal)) throw error; }
                    }
                } finally { retry.reset(); }
                signal?.throwIfAborted();
                summary = readSubmittedSummary(result);
            }
            return summary;
        } catch (error) {
            if (signal?.aborted || error?.name === 'AbortError') throw error;
            throw Object.assign(new Error(ACTIVITY_COPY.summaryFailed(error.message, presetName), { cause: error }), { code: 'assistant_summary_failed' });
        }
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
        const before = state.contextStats.usedTokens;
        if (!options.manual && before <= compactionThreshold()) return original;

        const limit = requestInputLimit();
        const checkLimit = used => {
            if (used > limit) throw Object.assign(new Error(ACTIVITY_COPY.contextFull(used, limit)), { code: 'assistant_context_over_budget' });
        };
        const providerConfig = getActiveProviderConfig();
        // DeepSeek Messages requires the whole tool turn even after a summary.
        // Use the same projection for the tail budget and the saved checkpoint.
        const keepThinking = providerConfig.provider === 'anthropic' && resolveModelFamily(providerConfig.model) === 'deepseek';
        const afterSummary = messages => keepThinking ? messages : messages.map(dropInvalidatedThinkingFromMessage);
        const count = messages => estimateConversationTokens({ messages, tools, providerConfig });
        const userIndex = context.findLastIndex(message => message.role === 'user');
        const pinned = context[userIndex];
        const pinnedMessages = options.pinnedMessages ?? [];
        const fixed = count(toProviderMessages([...(pinned ? [pinned] : []), ...pinnedMessages], { ...options, historySummary: '', estimateImages: true }));
        checkLimit(fixed);
        function autoRange() {
            // A summary can share the first user's wire message; only raw history spends the tail allowance.
            const raw = currentCheckpoint(state) ? toProviderMessages(context, { ...options, historySummary: '' }) : original;
            // Claude's signed thinking is sent until a checkpoint replaces the prefix.
            const claude = !keepThinking && ['anthropic', 'sillytavern-claude'].includes(providerConfig.provider);
            const replay = afterSummary(raw);
            const costs = mapMessageCosts(replay, estimateMessageTokenCosts(replay, tools, providerConfig));
            const sourceIndices = projectModelHistory(context, (_message, index) => index);
            const historyOffset = costs.length - Number(!!options.finalAnswerReminderText) - sourceIndices.length;
            const timelineCosts = context.map(() => 0);
            sourceIndices.forEach((sourceIndex, i) => { timelineCosts[sourceIndex] += costs[historyOffset + i]; });
            // If the existing packet is unsendable, leave room for its memory separately from the raw cap.
            const memoryRoom = before > limit && raw !== original ? before - count(raw) : 0;
            const tailCapacity = Math.max(0, limit - fixed - Math.max(memoryRoom, providerConfig.maxTokens || 0));
            return selectCompactionRange(context, timelineCosts, limit, tailCapacity, pinnedMessages, { requireArchive: claude && before > limit });
        }
        const priorEnd = pinned ? userIndex : context.length;
        const { archived, retained, priorCount } = options.manual
            ? { archived: context.slice(0, priorEnd), retained: context.slice(priorEnd), priorCount: priorEnd }
            : autoRange();
        if (!archived.length || skippedThrough.get(runKey) === archived.at(-1)) {
            checkLimit(before);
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
            // Fold up to the user's boundary first. A reroll can then keep just the
            // older memory, without storing raw tool output or resummarizing it.
            const prior = archived.slice(0, priorCount);
            const handoffs = new Map();
            for (const message of archived) {
                const outcome = delegateDrawingHandoff(message);
                if (outcome) handoffs.set(message, outcome);
            }
            const priorText = await summarizeMessages(summarizer, prior, currentHistorySummary(state), signal, handoffs);
            const priorSummary = checkpointText({ summary: priorText, drawingHandoffs: prior.flatMap(message => handoffs.get(message) || []) });
            const hasCurrent = priorCount < archived.length;
            const summary = hasCurrent ? await summarizeMessages(summarizer, archived.slice(priorCount), priorSummary, signal, handoffs, pinned) : priorText;
            // Keep exact handoffs through repeated compactions of this user turn.
            // On a later turn the previous handoff enters ordinary summary history.
            const records = state.compactions || [];
            const last = records.findLastIndex(record => record.summary);
            const carried = last >= (pinned?.compactionEpoch ?? 0) ? records[last].drawingHandoffs || [] : [];
            const drawingHandoffs = [...carried, ...handoffs.values()];
            const previousPlan = currentCheckpoint(state)?.plan;
            // The latest user is pinned but still crossed in the logical prefix
            // when pruning this turn's early tools. Count that user exactly once.
            const prefix = hasCurrent && pinned ? [...prior, pinned, ...archived.slice(priorCount)] : archived;
            const plan = taskPlanSnapshot(projectTaskPlan(prefix, previousPlan).steps, retained, { throughUser: hasCurrent });
            const checkpoint = { summary, ...(drawingHandoffs.length ? { drawingHandoffs } : {}), ...(plan ? { plan } : {}) };
            signal?.throwIfAborted();
            const messages = afterSummary(retained);
            const next = await prepareRetained(messages, { ...options, historySummary: checkpointText(checkpoint), historyCheckpoint: checkpoint }, signal);
            const after = count(next);
            let record;
            if (after >= before) {
                checkLimit(before);
                record = { skipped: true };
            } else {
                checkLimit(after);
                record = { before, ...checkpoint, after };
                if (hasCurrent) record.turnStart = {
                    archivedSkillIds: loadedSkillIds(prior, previous.archivedSkillIds),
                    ...(prior.length ? { summary: priorSummary, planSteps: projectTaskPlan(prior, previousPlan).steps } : {}),
                };
                state.messages = messages;
                state.archivedSkillIds = loadedSkillIds(archived, previous.archivedSkillIds);
            }
            state.compactions = [...(previous.compactions || []), record];
            if (!record.skipped) updateContextStats(next, tools);
            state.compactionPending = false;
            const saved = await persistSession();
            if (saved?.ok === false) throw new Error(ACTIVITY_COPY.compactionSaveFailed(saved.error));
            if (record.skipped) {
                skippedThrough.set(runKey, archived.at(-1));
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
