import { loadSharedAgentSettings } from '../../agent-core/settings-repository.js';
import { resolveExecutionProviderConfig, isSillyTavernProvider } from '../../agent-core/provider-resolution.js';
import { VERTEX_PROVIDER } from '../../agent-core/vertex-config.js';
import { SUMMARY_AGENT_SCOPE } from './settings.js';
import { buildProviderAssistantToolCallMessage, buildProviderToolResultMessage, resolveResultToolCalls } from '../../agent-core/runtime/protocol.js';
import { replayAfterPrefixChange } from '../../agent-core/runtime/history-replay.js';
import { chatWithUsage } from '../../agent-core/runtime/prompt-cache-usage.js';
import { createDeliveryExecutor, isDeliveryTool, TOOL_DELIVER, DELIVERY_FINAL_STEP } from '../../agent-core/runtime/response-delivery.js';
import { memoryBrief, maintenanceReminder, changedSourceReminder, MEMORY_RESPONSE_REPAIR, MEMORY_SAVE_RECOVERY } from './prompt.js';
import { memoryChatTools, MEMORY_TOOLS, READ_MAINTENANCE_TOOL, RECOVER_MAINTENANCE_SAVE_TOOL, GRAPH_VISIBILITY_TOOL } from './tools.js';
import { normalizeToolArguments, validateToolArguments } from './arguments.js';
import { MemoryMaintenanceError, requireMemory, retiredMaintenanceTarget } from './errors.js';
import { memoryRequestLimits, OPENING_TOKENS } from './limits.js';
import { createMemoryContext } from './context.js';
import { buildMemoryChatMessages, memoryChatMaterial, memoryDeliveryPrelude, settleMemoryToolMessages } from './conversation.js';
import { memoryRunError, recordMemoryResponse, recordMemoryToolErrors } from './run-feedback.js';
import { PLAN_WRITE, PLAN_WRITE_TOOL, validatePlanWrite } from '../../agent-core/runtime/plan-contract.js';
import { createPageReview } from './page-review.js';
export { REVIEW_LIMITS } from './limits.js';
export { estimateMemoryChatContext } from './conversation.js';

export async function createSharedMemoryAgent() {
    const settings = await loadSharedAgentSettings();
    const config = resolveExecutionProviderConfig(settings, SUMMARY_AGENT_SCOPE);
    // Vertex resolves official endpoints and validates relay URLs when its adapter is created.
    if (config.provider !== VERTEX_PROVIDER && !isSillyTavernProvider(config.provider)) {
        requireMemory(config.baseUrl?.trim(), 'not_configured');
    }
    const core = await import('../../agent-core/browser-entry.js');
    const { getRequestHeaders } = await import('../../../../../../../script.js');
    core.setHostChatCompletionsRequestHeadersProvider(() => getRequestHeaders());
    return { adapter: core.createAgentAdapter(config), createSummaryAdapter: () => core.createAgentAdapter(config), config };
}

export const memoryRunId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');

/** A turn owns its provider session and write baseline; chat history is only material. */
export async function runMemoryAgent(session, { adapter, config, signal, onCall = () => {}, onProgress = () => {},
    onStream = () => {}, onContext = () => {}, onUsage, mode = 'auto', question = '', history = [], review, readMaintenance,
    onFinish, onRecover, readCurrent, setGraphVisibility, summaryStyle, limits: requestedLimits, runId = memoryRunId(), createSummaryAdapter, countTokens } = {}) {
    const limits = memoryRequestLimits(config, requestedLimits);
    const calls = [], receipts = [];
    const tools = mode === 'chat' ? memoryChatTools(session, !!setGraphVisibility, review)
        : [...MEMORY_TOOLS, PLAN_WRITE_TOOL, ...(readMaintenance ? [READ_MAINTENANCE_TOOL] : [])];
    const { prompt: basePrompt, delivery } = memoryBrief(mode, config, summaryStyle, review);
    const pages = review && createPageReview(review);
    let plan = [], prematureReplies = 0;
    let lastReviewAction, reviewing = [], freshChange = false;
    let deliver = delivery?.execute;
    if (delivery) tools.push(...delivery.definitions);
    const prelude = memoryDeliveryPrelude(delivery, runId);
    let systemPrompt = basePrompt, lastRequestPrompt;
    let messages = [], responses = null, outcome = { status: 'turn_limit', summary: '' }, failure = null;
    let finalRanges, summaryAdapter, rulesMeasurement;
    let correctionUsed = false, finalized = false, saveAttempted = false, recovery = null;
    const taskForModel = () => session?.task({ includeStaged: true }) || null;
    // Recovery belongs to this execution, not reusable or summarized conversation history.
    const requestPrompt = () => recovery
        ? `${systemPrompt}\n\n${MEMORY_SAVE_RECOVERY}\n${JSON.stringify({ saveState: recovery })}` : systemPrompt;
    let savedGraphActions = 0;
    const savedCount = () => (session?.savedCount || 0) + savedGraphActions;
    const stagedCount = () => session?.stagedCount || 0;
    const assigned = mode === 'auto' ? session?.task().pending : null;
    const progress = (action, count = calls.length) => onProgress({ runId, action, calls: count, saved: savedCount(), staged: stagedCount(),
        ...(assigned ? { assigned, registered: session.stagedCompletions, lastReviewAction, reviewing } : {}) });
    const finishPayload = () => ({ session, calls, runId, mode,
        canReview: mode === 'auto' && outcome.status === 'completed' && calls.length < limits.turns && !signal?.aborted });
    const recoveryState = error => ({ state: error.uncertain ? 'unknown' : 'not_saved', error: memoryRunError(error, config),
        saved: savedCount(), staged: stagedCount(), receiptIds: error.receiptIds || (error.receiptId ? [error.receiptId] : []) });
    function acceptSave(saved) {
        requireMemory(saved?.current && saved.receipt, 'save_unavailable');
        session.acknowledge(saved);
        receipts.push(...(saved.receipts || [saved.receipt]).map(receipt => receipt.id));
        if (saved.outcome) outcome = { ...outcome, ...saved.outcome };
        finalRanges = saved.ranges;
        finalized = true;
        recovery = null;
        failure = null;
    }
    function reopenReview(error) {
        if (error.uncertain || error.code !== 'source_updated' || !error.review) return false;
        // Detected before sending a save, including an explicitly retried write.
        recovery = failure = null;
        saveAttempted = false;
        outcome = { status: 'turn_limit', summary: '' };
        reviewing = error.review.floors;
        progress('rechecking');
        return true;
    }
    async function finish() {
        if (finalized || !session || !(mode === 'auto' || session.hasPending)) return true;
        if (!onFinish && !session.hasPending) return true;
        requireMemory(typeof onFinish === 'function', 'save_unavailable');
        session.conclude(outcome);
        saveAttempted = true;
        progress('saving');
        try {
            const saved = await onFinish(finishPayload());
            acceptSave(saved);
            return true;
        } catch (error) {
            if (reopenReview(error)) {
                messages = [...replayAfterPrefixChange(messages, config),
                    { role: 'system', content: changedSourceReminder(error.review), memoryResponseRepair: true }];
                return false;
            }
            if (error.confirmed && error.commitResult) {
                acceptSave(error.commitResult);
                failure = error;
                outcome = { ...outcome, status: 'failed', code: error.code, error: memoryRunError(error, config) };
                return true;
            }
            failure = error;
            if (!error.uncertain && (['conflict', 'cancelled'].includes(error.code)
                || signal?.aborted && error.code === 'metadata_not_saved')) {
                session.discard();
                finalized = true;
                recovery = null;
                outcome = { status: signal?.aborted || error.code === 'cancelled' ? 'cancelled' : 'failed',
                    code: error.code, error: memoryRunError(error, config), summary: '' };
                return true;
            }
            recovery = recoveryState(error);
            if (!tools.includes(RECOVER_MAINTENANCE_SAVE_TOOL)) tools.push(RECOVER_MAINTENANCE_SAVE_TOOL);
            rulesMeasurement = null;
            return false;
        }
    }

    async function concludeReply(summary) {
        // A later reply may explain a failed save after seeing its actual result.
        if (recovery) { outcome.summary = summary; return 'sent'; }
        outcome = { status: 'completed', summary };
        const finished = await finish();
        if (finished && !failure && outcome.status !== 'partial') return 'sent';
        outcome.summary = '';
        if (finished || signal?.aborted || calls.length >= limits.turns) return 'failed';
        if (delivery) deliver = createDeliveryExecutor();
        return 'retry';
    }

    function reviewReminder() {
        if (++prematureReplies > 2) throw new MemoryMaintenanceError('review_incomplete');
        return pages.guidance();
    }

    // Both delivery paths must pass this check before consuming the one-shot
    // delivery or starting a save. Only a newly staged range resets the budget.
    async function unfinishedTask() {
        if (mode !== 'auto' || finalized) return null;
        if (recovery) return null;
        const review = session.evidence.hasSources ? session.recheckSources(await readCurrent?.()) : null;
        requireMemory(!signal?.aborted, 'cancelled');
        freshChange ||= review?.floors.some(floor => !reviewing.includes(floor));
        reviewing = review?.floors || [];
        const task = taskForModel();
        if (!task.pending.length && !reviewing.length) return null;
        if (!freshChange && ++prematureReplies > 2) throw new MemoryMaintenanceError('maintenance_stalled');
        if (reviewing.length) return changedSourceReminder(review);
        return maintenanceReminder(task, stagedCount(), limits.turns - calls.length);
    }

    async function requestModel(target, request, measured, kind) {
        requireMemory(!signal?.aborted, 'cancelled');
        requireMemory(calls.length < limits.turns, 'turn_limit');
        requireMemory(measured.tokens <= (kind === 'compaction' ? limits.summaryInputTokens : limits.inputTokens), 'input_limit');
        const call = { turn: calls.length + 1, kind, stage: 'request', inputTokens: measured.tokens, tokenSource: measured.source,
            startedAt: Date.now(), provider: config.provider, model: config.model };
        calls.push(call);
        try {
            if (kind === 'maintenance') session?.inputProvided();
            const result = await chatWithUsage(target, { temperature: config.temperature, maxTokens: config.maxTokens,
                reasoning: config.reasoning, signal, captureRawAssistantMessage: true,
                ...(kind === 'maintenance' ? { onStreamProgress: snapshot => {
                    if (mode === 'chat' && !delivery && !pages && !session?.hasPending && !recovery) onStream(snapshot);
                } } : {}), ...request }, onUsage && (usage => onUsage(usage, kind, config)));
            recordMemoryResponse(call, result);
            return { result, call };
        } catch (error) {
            call.error = memoryRunError(error, config); call.code = call.error.code;
            onCall({ call, result: null, tools: [] });
            throw error;
        } finally { call.durationMs = Date.now() - call.startedAt; }
    }
    const context = createMemoryContext({ config, signal, limits, countTokens, systemPrompt: requestPrompt, tools,
        async summarize(request, measured) {
            requireMemory(typeof createSummaryAdapter === 'function', 'compaction_failed', '缺少整理上下文所需的独立模型会话。');
            summaryAdapter ||= createSummaryAdapter();
            requireMemory(typeof summaryAdapter?.chat === 'function' && summaryAdapter !== adapter, 'compaction_failed', '无法建立独立的上下文整理会话。');
            const { result, call } = await requestModel(summaryAdapter, request, measured, 'compaction');
            onCall({ call, result, tools: [] });
            return result;
        },
    });
    async function reportContext(measured) {
        rulesMeasurement ||= await context.count([], basePrompt, tools);
        const rules = Math.min(measured.tokens, rulesMeasurement.tokens);
        let historyTokens = 0, materialTokens;
        if (mode === 'chat') {
            const start = messages.findLastIndex(message => message.role === 'user');
            const previous = await context.count(messages.slice(0, Math.max(0, start)), basePrompt, tools);
            historyTokens = Math.min(measured.tokens - rules, Math.max(0, previous.tokens - rulesMeasurement.tokens));
            materialTokens = measured.tokens - rules - historyTokens;
        } else {
            const opening = await context.count(messages.slice(0, 1), basePrompt, tools);
            materialTokens = Math.min(measured.tokens - rules, Math.max(0, opening.tokens - rulesMeasurement.tokens));
            historyTokens = measured.tokens - rules - materialTokens;
        }
        onContext({ used: measured.tokens, limit: limits.contextTokens, trigger: limits.compactTokens, source: measured.source,
            sections: { rules, history: historyTokens, material: materialTokens } });
    }
    async function executeTool(toolCall, editFailed, native) {
        if (toolCall.name === 'CompleteMaintenance' && editFailed) throw new MemoryMaintenanceError('edit_failed', '', 'from');
        const definition = tools.find(tool => tool.function.name === toolCall.name);
        requireMemory(definition, 'unknown_tool', toolCall.name, 'name');
        const args = JSON.parse(toolCall.arguments);
        if (toolCall.name === PLAN_WRITE) {
            const result = validatePlanWrite(args);
            if (!result.ok) return { ...result, status: 'error', code: result.error };
            if (editFailed) throw new MemoryMaintenanceError('edit_failed');
            plan = args.steps;
            return result;
        }
        if (delivery && isDeliveryTool(toolCall.name)) {
            if (toolCall.name !== TOOL_DELIVER && !native) return { ok: false, error: 'response_delivery_requires_native_tool_call' };
            if (toolCall.name === TOOL_DELIVER) {
                const rejected = responses.find(item => item.response.code === 'maintenance_incomplete');
                if (rejected) return rejected.response;
                const reminder = await unfinishedTask();
                if (reminder) return { ok: false, error: 'maintenance_incomplete', message: reminder };
            }
            if (toolCall.name === TOOL_DELIVER && responses.some(item => ['error', 'needs_fix'].includes(item.response.status))) {
                return { ok: false, error: 'resolve_tool_errors_before_delivery' };
            }
            if (toolCall.name === TOOL_DELIVER && pages && !pages.done) {
                return { ok: false, error: 'review_incomplete', message: reviewReminder() };
            }
            if (toolCall.name === TOOL_DELIVER && recovery && responses.some(item => item.name === 'RecoverMaintenanceSave')) {
                return { ok: false, error: 'check_save_result_before_delivery' };
            }
            return deliver(toolCall.name, args);
        }
        if (definition === GRAPH_VISIBILITY_TOOL) {
            requireMemory(!recovery && !finalized, 'save_recovery_required');
            const input = normalizeToolArguments(args, definition.function.parameters);
            validateToolArguments(input, definition.function.parameters);
            try {
                const result = await setGraphVisibility(input.names.map(name => ({ name, visible: input.visible })));
                if (result.status === 'saved') savedGraphActions++;
                return result;
            }
            catch (error) {
                if (error.code === 'graph_person_missing') throw new MemoryMaintenanceError('record_missing');
                throw error;
            }
        }
        if (['ReadMaintenance', 'RecoverMaintenanceSave'].includes(toolCall.name)) {
            const normalized = normalizeToolArguments(args, definition.function.parameters);
            validateToolArguments(normalized, definition.function.parameters);
            if (toolCall.name === 'ReadMaintenance') {
                requireMemory(typeof readMaintenance === 'function', 'diagnostics_unavailable');
                return await readMaintenance(normalized);
            }
            if (!recovery) return { state: finalized ? 'confirmed' : 'not_needed', saved: savedCount(), staged: stagedCount(), receiptIds: receipts };
            requireMemory(typeof onRecover === 'function', 'save_unavailable');
            if (normalized.action === 'retry') requireMemory(recovery.state === 'not_saved', 'save_retry_unconfirmed');
            progress('checking_save');
            try {
                const result = await onRecover({ ...finishPayload(), ...normalized });
                if (result.state === 'confirmed') {
                    acceptSave(result);
                    return { state: 'confirmed', saved: savedCount(), staged: stagedCount(), receiptIds: receipts };
                }
                recovery = { ...recovery, ...result, saved: savedCount(), staged: stagedCount() };
                return recovery;
            } catch (error) {
                if (reopenReview(error)) {
                    freshChange = true;
                    return { status: 'error', code: error.code, message: changedSourceReminder(error.review) };
                }
                if (error.confirmed && error.commitResult) {
                    acceptSave(error.commitResult);
                    failure = error;
                    return { state: 'confirmed', saved: savedCount(), staged: stagedCount(), receiptIds: receipts, error: memoryRunError(error, config) };
                }
                if (recovery.state === 'unknown' && error.code !== 'metadata_not_saved') error.uncertain = true;
                failure = error;
                recovery = recoveryState(error);
                return recovery;
            }
        }
        requireMemory(session, 'no_boundary');
        if (recovery || finalized) requireMemory(!['EditMemory', 'CompleteMaintenance'].includes(toolCall.name), 'save_recovery_required');
        const current = await readCurrent?.();
        requireMemory(!signal?.aborted, 'cancelled');
        let reviewNotice;
        if (mode === 'auto' && session.evidence.hasSources) {
            const change = session.recheckSources(current);
            freshChange ||= change.floors.some(floor => !reviewing.includes(floor));
            reviewing = change.floors;
            if (reviewing.length) {
                progress('rechecking');
                reviewNotice = changedSourceReminder(change);
                const affected = toolCall.name === 'CompleteMaintenance' && reviewing.some(floor => args?.from <= floor && floor <= args?.to);
                if (affected || toolCall.name === 'EditMemory') return { status: 'error', code: 'source_updated', message: reviewNotice };
            }
        }
        const execute = input => session.runTool(toolCall.name, input, current, review);
        if (pages && editFailed && args?.reviewedPage !== undefined) throw new MemoryMaintenanceError('edit_failed');
        const input = pages ? normalizeToolArguments(args, definition.function.parameters) : args;
        if (review?.view === 'cards') validateToolArguments(input, definition.function.parameters);
        const result = pages ? pages.run(toolCall.name, input, calls.length, execute, !!recovery) : execute(input);
        if (toolCall.name === 'CompleteMaintenance' && result.status === 'staged') {
            prematureReplies = 0;
            progress('registering');
        }
        if (result.reviewed !== undefined) prematureReplies = 0;
        return reviewNotice ? { ...result, reviewNotice } : result;
    }
    function toolError(error) {
        return { status: 'error', ...memoryRunError(error, config),
            ...(error instanceof SyntaxError ? { code: 'invalid_arguments' } : {}), field: error.field || 'arguments',
            ...(error.rejected ? { rejected: error.rejected, unchecked: error.unchecked } : {}),
            ...(error.expected ? { expected: error.expected } : {}) };
    }

    try {
        requireMemory(['auto', 'chat'].includes(mode), 'invalid_arguments', '', 'mode');
        requireMemory(limits.inputTokens > 0, 'input_limit', '请将 Agent API 的最大输出设置为小于上下文窗口的值。');
        if (mode === 'chat') {
            requireMemory(typeof question === 'string' && question.trim(), 'invalid_arguments', '', 'question');
            messages = [...buildMemoryChatMessages(question, history, config), ...prelude];
            systemPrompt = `${basePrompt}\n\n${memoryChatMaterial(taskForModel(), limits.turns)}`;
        } else {
            requireMemory(session, 'no_boundary');
            let initialBudget = OPENING_TOKENS;
            const opening = budget => [{ role: 'user', content: JSON.stringify({ ...session.initial(budget), callsRemaining: limits.turns }) }, ...prelude];
            messages = opening();
            let measured = await context.count(messages), material = await context.count(messages.slice(0, 1), '', []);
            while ((material.tokens > OPENING_TOKENS || measured.tokens >= Math.min(limits.compactTokens, limits.inputTokens)) && initialBudget > 1) {
                initialBudget = Math.max(1, Math.floor(initialBudget / 2));
                messages = opening(initialBudget);
                measured = await context.count(messages); material = await context.count(messages.slice(0, 1), '', []);
            }
            requireMemory(material.tokens <= OPENING_TOKENS, 'input_limit');
            requireMemory(measured.tokens <= limits.inputTokens, 'input_limit');
        }
        while (calls.length < limits.turns) {
            requireMemory(!signal?.aborted, 'cancelled');
            if (lastRequestPrompt !== undefined && lastRequestPrompt !== requestPrompt()) {
                messages = replayAfterPrefixChange(messages, config);
                responses = null;
            }
            let measured = await context.count(messages);
            if (measured.tokens >= Math.min(limits.compactTokens, limits.inputTokens)) {
                progress('compacting');
                const task = taskForModel();
                if (task && (pages || plan.length || session.lastMemoryPage)) {
                    task.atCompaction = { stagedEdits: stagedCount(), plan,
                        ...(pages ? { review: pages.snapshot() } : { lastMemoryPage: session.lastMemoryPage }) };
                }
                const chatPrompt = () => `${basePrompt}\n\n${memoryChatMaterial(task, limits.turns - calls.length)}`;
                if (mode === 'chat') systemPrompt = chatPrompt();
                const compacted = mode === 'chat' ? await context.compactChat(messages)
                    : await context.compact(messages, task, limits.turns - calls.length);
                messages = compacted.messages;
                if (mode === 'auto') {
                    const first = JSON.parse(messages[0].content);
                    first.callsRemaining = limits.turns - calls.length;
                    messages[0].content = JSON.stringify(first);
                } else systemPrompt = chatPrompt();
                measured = await context.count(messages);
                responses = null;
            }
            requireMemory(measured.tokens <= limits.inputTokens, 'input_limit');
            await reportContext(measured);
            progress(recovery ? 'checking_save' : 'thinking', calls.length + 1);
            const request = { systemPrompt: requestPrompt(), tools, toolChoice: 'auto', messages };
            lastRequestPrompt = request.systemPrompt;
            if (adapter.supportsSessionToolLoop && responses) request.toolResponses = responses;
            const { result, call } = await requestModel(adapter, request, measured, 'maintenance');
            freshChange = false;
            let toolCalls;
            try {
                requireMemory(!signal?.aborted, 'cancelled');
                toolCalls = resolveResultToolCalls(result, config);
                if (!toolCalls.length) requireMemory(typeof result.text === 'string' && result.text.trim(), 'empty_response');
            } catch (error) {
                call.error = memoryRunError(error, config); call.code = call.error.code;
                const rejected = (result.toolCalls || []).map(tool => ({ name: tool.name, arguments: tool.arguments,
                    response: { status: 'not_executed', ...call.error } }));
                recordMemoryToolErrors(call, rejected, config);
                onCall({ call, result: null, tools: rejected });
                if (!['AGENT_TOOL_ARGUMENTS_INVALID', 'empty_response'].includes(error.code)
                    || correctionUsed || signal?.aborted || calls.length >= limits.turns) throw error;
                correctionUsed = true;
                // Never replay the invalid native payload or execute even a partial batch.
                messages = [...replayAfterPrefixChange(messages, config),
                    { role: 'system', content: delivery ? `${MEMORY_RESPONSE_REPAIR}\n${DELIVERY_FINAL_STEP}` : MEMORY_RESPONSE_REPAIR, memoryResponseRepair: true }];
                responses = null;
                continue;
            }
            requireMemory(!signal?.aborted, 'cancelled');
            if (!toolCalls.length) {
                call.stage = 'finished';
                const reminder = pages && !pages.done ? reviewReminder() : await unfinishedTask();
                if (reminder) {
                    onCall({ call, result: null, tools: [] });
                    messages = [...replayAfterPrefixChange(messages, config),
                        { role: 'system', content: reminder, memoryResponseRepair: true }];
                    responses = null;
                    continue;
                }
                const decision = await concludeReply(result.text);
                onCall({ call, result: decision === 'sent' ? result : null, tools: [] });
                if (decision === 'sent') {
                    messages.push(buildProviderAssistantToolCallMessage(result, []));
                    onStream({ text: result.text, toolCalls });
                    await reportContext(await context.count(messages));
                }
                if (decision !== 'retry') break;
                responses = null;
                continue;
            }
            messages.push(buildProviderAssistantToolCallMessage(result, toolCalls));
            responses = [];
            let editFailed = false, activeId, draft, decision;
            const ordered = [...toolCalls.filter(tool => !['CompleteMaintenance', TOOL_DELIVER].includes(tool.name)),
                ...toolCalls.filter(tool => tool.name === 'CompleteMaintenance'), ...toolCalls.filter(tool => tool.name === TOOL_DELIVER)];
            try {
                for (const toolCall of ordered) {
                    activeId = toolCall.id;
                    call.stage = 'tools';
                    if (!isDeliveryTool(toolCall.name)) {
                        const action = { EditMemory: 'editing', CompleteMaintenance: 'registering', ReadMemory: 'reading', RecoverMaintenanceSave: 'checking_save' }[toolCall.name];
                        progress(action || toolCall.name);
                    }
                    requireMemory(!signal?.aborted, 'cancelled');
                    let response;
                    try { response = await executeTool(toolCall, editFailed, result.toolCallsAreNative === true); }
                    catch (error) {
                        if (error.uncertain || (!(error instanceof MemoryMaintenanceError) && !(error instanceof SyntaxError))
                            || ['conflict', 'cancelled', 'invalid_history', 'no_boundary', 'save_unavailable', 'pending_edit', 'review_incomplete', 'maintenance_stalled'].includes(error.code)) throw error;
                        response = toolError(error);
                    }
                    if (isDeliveryTool(toolCall.name) && response.ok === false) {
                        response = { ...response, status: 'error', code: response.error, message: response.message || response.error };
                    }
                    if (toolCall.name === 'EditMemory' && ['error', 'needs_fix'].includes(response.status)) editFailed = true;
                    if (mode === 'auto' && !isDeliveryTool(toolCall.name) && !['error', 'needs_fix'].includes(response.status)) {
                        lastReviewAction = toolCall.name;
                    }
                    response = { ...response, callsRemaining: limits.turns - calls.length };
                    const awaitingSave = toolCall.name === TOOL_DELIVER && response.ok === true;
                    if (awaitingSave) response = { ok: false, status: 'not_executed', code: 'reply_not_delivered', callsRemaining: response.callsRemaining };
                    const entry = { id: toolCall.id, name: toolCall.name, arguments: toolCall.arguments, response,
                        ...(Object.hasOwn(toolCall, 'providerId') ? { providerId: toolCall.providerId } : {}) };
                    responses.push(entry);
                    const receipt = buildProviderToolResultMessage({ toolCallId: toolCall.id, toolName: toolCall.name, content: JSON.stringify(response) });
                    if (awaitingSave) draft = { body: JSON.parse(toolCall.arguments).body, receipt, entry };
                    messages.push(receipt);
                    activeId = undefined;
                }
                call.stage = 'finished';
                if (draft) {
                    decision = await concludeReply(draft.body);
                    if (decision === 'sent') {
                        draft.entry.response = { ok: true, callsRemaining: limits.turns - calls.length };
                        draft.receipt.memoryDelivered = true;
                        draft.receipt.content = JSON.stringify(draft.entry.response);
                        onStream({ text: draft.body, toolCalls: [] });
                    }
                }
            } catch (error) {
                call.error = memoryRunError(error, config); call.code = call.error.code;
                settleMemoryToolMessages(messages, toolCalls, responses, { ...call.error, uncertain: error.uncertain }, activeId);
                throw error;
            } finally {
                recordMemoryToolErrors(call, responses, config);
                onCall({ call, result: delivery || pages || session?.hasPending ? null : result, plan,
                    reviewed: pages?.snapshot().reviewed, tools: responses.map(({ name, arguments: args, response }) => ({ name, arguments: args, response })) });
            }
            if (decision === 'retry') responses = null;
            else if (decision) {
                if (decision === 'sent') await reportContext(await context.count(messages));
                break;
            }
        }
        if (outcome.status === 'turn_limit') throw new MemoryMaintenanceError('turn_limit');
    } catch (error) {
        failure = error;
        const detail = memoryRunError(error, config);
        if (signal?.aborted && !error.uncertain && signal.reason?.maintenanceCode) detail.code = signal.reason.maintenanceCode;
        outcome = { status: error.uncertain ? 'unconfirmed' : signal?.aborted ? 'cancelled'
            : ['turn_limit', 'input_limit'].includes(error.code) ? error.code : 'failed', code: detail.code, error: detail, summary: '' };
    }
    if (retiredMaintenanceTarget(signal) && !saveAttempted) {
        session?.discard();
        recovery = null;
    } else if (!saveAttempted && !finalized && session && (mode === 'auto' || session.hasPending)) {
        try { await finish(); }
        catch (error) { failure = error; recovery = recoveryState(error); }
    }
    if (failure?.confirmed) outcome = { ...outcome, status: 'failed', code: failure.code, error: memoryRunError(failure, config) };
    if (recovery) outcome = { ...outcome, status: recovery.state === 'unknown' ? 'unconfirmed' : 'failed',
        code: recovery.error?.code, error: recovery.error };
    const questionIndex = messages.findLastIndex(message => message.role === 'user');
    return { ...outcome, mode, calls, runId, receipts, saved: savedCount(), staged: stagedCount(), ranges: finalRanges || session?.task() || null,
        messages, replayBeforeTurn: mode === 'chat' ? messages.slice(0, Math.max(0, questionIndex)) : [],
        ...(failure ? { error: { ...memoryRunError(failure, config), ...(failure.uncertain ? { uncertain: true } : {}),
            ...(failure.receiptId ? { receiptId: failure.receiptId } : {}) } } : {}) };
}
