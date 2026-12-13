import { estimateConversationTokens } from '../../agent-core/runtime/context-tokens.js';
import { buildProviderAssistantToolCallMessage, buildProviderToolResultMessage } from '../../agent-core/runtime/protocol.js';
import { replayAfterPrefixChange } from '../../agent-core/runtime/history-replay.js';
import { memoryBrief, MEMORY_REGENERATION_PROMPT } from './prompt.js';
import { memoryChatTools } from './tools.js';
import { memoryRequestLimits } from './limits.js';

export function memoryChatMaterial(task, callsRemaining) {
    return `## Current runtime material\n${JSON.stringify({ task, callsRemaining, memoryAvailable: !!task })}`;
}

// The two local exchanges belong to the current request. Reuse their exact
// content through tool continuations and compaction; previews never draw lines.
export function memoryDeliveryPrelude(delivery, runId) {
    if (!delivery?.createPrelude) return [];
    const preview = runId === undefined;
    const entries = delivery.createPrelude(preview ? lines => lines[0] : undefined);
    return entries.flatMap(({ name, content }, index) => {
        const id = `delivery-${runId ?? '00000000000000000000000000000000'}-${index}`;
        const call = { id, name, arguments: '{}' };
        const receipt = buildProviderToolResultMessage({ toolCallId: id, toolName: name, content: JSON.stringify(delivery.execute(name)) });
        return [{ ...buildProviderAssistantToolCallMessage({ text: content }, [call]), memoryDeliveryPrelude: true },
            { ...receipt, memoryDeliveryPrelude: true }];
    });
}

export function memoryRegenerationNote({ runId, receipts = [], saved = 0, status } = {}) {
    return { role: 'system', memoryRegeneration: true,
        content: `${MEMORY_REGENERATION_PROMPT}\n${JSON.stringify({ previousAttempt: { runId, receipts, saved, status } })}` };
}

function memoryChatHistory(history, config) {
    const retained = history.filter((message, index) => !message.memoryResponseRepair
        && (!message.memoryRegeneration || index === history.length - 1));
    return replayAfterPrefixChange(retained, config);
}

export function buildMemoryChatMessages(question, history = [], config) {
    // The fresh task in the system prefix invalidates signatures from old turns.
    // Repair instructions last only for their turn. A regeneration instruction
    // is current only when the controller has just appended it before a question.
    return [...structuredClone(memoryChatHistory(history, config)), { role: 'user', content: question }];
}

/** Local preview only. Send-time measurement remains the execution authority. */
export function estimateMemoryChatContext({ question = '', history = [], task = null, graphAvailable = false, config = {}, summaryStyle } = {}) {
    const { prompt, delivery } = memoryBrief('chat', config, summaryStyle);
    const messages = [...memoryChatHistory(history, config), { role: 'user', content: question }];
    const tools = memoryChatTools(task, graphAvailable);
    if (delivery) tools.push(...delivery.definitions);
    const limits = memoryRequestLimits(config);
    const material = memoryChatMaterial(task, limits.turns);
    const count = (items, definitions = []) => estimateConversationTokens({ messages: items, tools: definitions, providerConfig: config });
    const rules = count([{ role: 'system', content: prompt }], tools);
    const past = Math.max(0, count([{ role: 'system', content: prompt }, ...messages.slice(0, -1)], tools) - rules);
    const used = count([{ role: 'system', content: `${prompt}\n\n${material}` }, ...messages, ...memoryDeliveryPrelude(delivery)], tools);
    return { used, limit: limits.contextTokens, trigger: limits.compactTokens, source: 'estimated',
        sections: { rules, history: past, material: Math.max(0, used - rules - past) } };
}

/**
 * One conversation owns this ephemeral cache; typing recounts only the question.
 * Preview framing can differ by a few estimated tokens; execution still measures
 * the complete provider request before sending it. No history payload is retained.
 */
export function createMemoryChatContextEstimator() {
    let previousHistory, previousTask, previousConfig, previousStyle, base;
    return ({ question = '', history = [], task = null, graphAvailable = false, config = {}, summaryStyle } = {}) => {
        const taskKey = JSON.stringify([task, graphAvailable]), configKey = JSON.stringify(config);
        if (!base || previousHistory !== history || previousTask !== taskKey || previousConfig !== configKey || previousStyle !== summaryStyle) {
            base = estimateMemoryChatContext({ history, task, graphAvailable, config, summaryStyle });
            previousHistory = history; previousTask = taskKey; previousConfig = configKey;
            previousStyle = summaryStyle;
        }
        const questionTokens = question ? Math.max(0, estimateConversationTokens({ messages: [{ role: 'user', content: question }] })
            - estimateConversationTokens()) : 0;
        return { ...base, used: base.used + questionTokens,
            sections: { ...base.sections, material: base.sections.material + questionTokens } };
    };
}

/** Complete protocol groups after cancellation/failure without executing their remaining calls. */
export function settleMemoryToolMessages(messages, toolCalls, responses, error, activeId) {
    for (const tool of toolCalls) {
        if (responses.some(response => response.id === tool.id)) continue;
        const active = tool.id === activeId;
        const response = { status: active ? error.uncertain ? 'unconfirmed' : 'error' : 'not_executed',
            code: active ? error.code || 'agent_failed' : 'run_stopped',
            message: active ? error.message : 'The run stopped before this tool was executed.' };
        const item = { id: tool.id, name: tool.name, arguments: tool.arguments, response,
            ...(Object.hasOwn(tool, 'providerId') ? { providerId: tool.providerId } : {}) };
        responses.push(item);
        messages.push({ role: 'tool', tool_call_id: tool.id, toolName: tool.name, content: JSON.stringify(response) });
    }
}
