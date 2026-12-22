import { currentHistorySummary } from '../state/compaction-history.js';
import { modelInputLimit } from '../../../agent-core/model-fields.js';
import { recordModelUsage } from '../../../agent-core/runtime/prompt-cache-usage.js';
import { buildTokenCounterPayload, estimateTokenCount, estimateConversationTokens } from '../../../agent-core/runtime/context-tokens.js';
import { sha256 } from '../../../../libs/js-sha256.mjs';

const textEncoder = new TextEncoder();
const CONTEXT_DEBUG_PREVIEW_CHARS = 140;
const CONTEXT_DEBUG_TOP_ENTRY_COUNT = 6;

function normalizeDebugPreview(value, limit = CONTEXT_DEBUG_PREVIEW_CHARS) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    if (!text) return '';
    return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

function summarizeContextPayload(messages = [], tools = [], providerConfig = {}) {
    const payload = buildTokenCounterPayload(messages, tools, providerConfig);
    const entries = payload.map((message, index) => {
        const content = String(message.content || '');
        const countedText = content + (message.reasoning_content || '');
        const bytes = textEncoder.encode(countedText).length;
        const isTools = tools.length > 0 && index === payload.length - 1;
        return {
            index: isTools ? -1 : index,
            kind: isTools ? 'tools' : 'message',
            role: String(message.role || ''),
            bytes,
            estimatedTokens: estimateTokenCount(countedText),
            containsLocalPath: content.includes('local/'),
            preview: normalizeDebugPreview(content),
        };
    });

    const serializedPayload = JSON.stringify(payload);
    const payloadBytes = textEncoder.encode(serializedPayload).length;
    const totalMessageBytes = entries
        .filter((entry) => entry.kind === 'message')
        .reduce((sum, entry) => sum + entry.bytes, 0);
    const toolEntry = entries.find((entry) => entry.kind === 'tools') || null;

    return {
        payloadBytes,
        payloadEstimatedTokens: estimateTokenCount(serializedPayload),
        totalMessageBytes,
        toolBytes: toolEntry?.bytes || 0,
        toolEstimatedTokens: toolEntry?.estimatedTokens || 0,
        messageCount: messages.length,
        entries,
        topEntries: [...entries]
            .sort((left, right) => right.bytes - left.bytes)
            .slice(0, CONTEXT_DEBUG_TOP_ENTRY_COUNT),
    };
}

function isContextStatsDebugEnabled() {
    try {
        return localStorage.getItem('xiaobaix_assistant_context_stats_debug') === '1';
    } catch {
        return false;
    }
}

function logContextStats(reason, {
    providerConfig,
    messages,
    tools,
    usedTokens,
    source,
    summaryActive,
} = {}) {
    if (!isContextStatsDebugEnabled()) return;
    const payloadSummary = summarizeContextPayload(messages, tools, providerConfig);
    console.info('[Assistant][ContextStats]', {
        reason,
        source,
        provider: String(providerConfig?.provider || ''),
        model: String(providerConfig?.model || ''),
        usedTokens,
        summaryActive: !!summaryActive,
        messageCount: payloadSummary.messageCount,
        toolCount: Array.isArray(tools) ? tools.length : 0,
        payloadBytes: payloadSummary.payloadBytes,
        payloadEstimatedTokens: payloadSummary.payloadEstimatedTokens,
        messageBytes: payloadSummary.totalMessageBytes,
        toolBytes: payloadSummary.toolBytes,
        toolEstimatedTokens: payloadSummary.toolEstimatedTokens,
    });
    console.info('[Assistant][ContextStats][TopEntries]', payloadSummary.topEntries);
}

// The last main input measures this history; cumulative usage survives edits and summaries.
export function invalidateContextUsage(state) {
    if (state.modelUsage?.last) state.modelUsage = { total: state.modelUsage.total };
}

export function measureContextInput(messages, tools, providerConfig) {
    const { modelId, provider, model, baseUrl, toolMode, responsesInstructionRole } = providerConfig;
    const system = messages.filter(message => message.role === 'system').map(message => message.content);
    const layout = sha256(JSON.stringify([modelId, provider, model, baseUrl, toolMode,
        responsesInstructionRole, providerConfig.reasoning?.mode, system, tools]));
    // Image bytes are deliberately not stored in session snapshots. Track which
    // positions actually carried images so reopening or rotating them out reprices the request.
    const images = [];
    for (const [index, message] of messages.entries()) {
        if (!Array.isArray(message.content)) continue;
        const count = message.content.filter(part => part?.type === 'image_url').length;
        if (count) images.push([index, count]);
    }
    return { tokens: estimateConversationTokens({ messages, tools, providerConfig }), layout, images };
}

export function recordMainUsage(state, run, usage, measurement) {
    // A response without a measurement still extends the last measured history.
    const receipt = { modelUsage: state.modelUsage };
    const prompt = recordModelUsage(receipt, run, usage, { providerConfig: run.providerConfig });
    if (!prompt) return null;
    const { last, total } = receipt.modelUsage;
    state.modelUsage = { total, last: { ...last, measurement } };
    return prompt;
}

export function projectInputTokens(state, current) {
    // Both estimates include the same history, so only changes since dispatch are priced locally.
    const last = state.modelUsage?.last;
    const anchor = last?.measurement;
    if (anchor?.layout === current.layout && anchor.images.every(([index, count]) =>
        current.images.some(([position, size]) => position === index && size >= count))) {
        const delta = current.tokens - anchor.tokens;
        const usedTokens = last.inputTokens + delta;
        if (usedTokens > 0) return { usedTokens, source: delta === 0 ? 'reported' : 'projected' };
    }
    return { usedTokens: current.tokens, source: 'estimated' };
}

export function createContextStatsController(deps) {
    const {
        state,
        getActiveProviderConfig,
        getToolDefinitions,
        TOOL_DEFINITIONS,
        MAX_CONTEXT_TOKENS,
        SUMMARY_TRIGGER_TOKENS,
    } = deps;

    // Estimated input one request can carry: the reply shares the window with it.
    function requestInputLimit(providerConfig = getActiveProviderConfig()) {
        return modelInputLimit({ contextWindow: providerConfig.contextWindow ?? MAX_CONTEXT_TOKENS, maxTokens: providerConfig.maxTokens });
    }

    function compactionThreshold() {
        const percent = state.config?.compactionPercent;
        if (percent === 0) return null;
        const preset = getActiveProviderConfig();
        const size = preset.contextWindow ?? MAX_CONTEXT_TOKENS;
        const trigger = percent == null
            ? Math.floor(size * SUMMARY_TRIGGER_TOKENS / MAX_CONTEXT_TOKENS)
            : Math.floor(size * percent / 100);
        return Math.min(trigger, requestInputLimit(preset));
    }

    function resolveToolDefinitions(tools = null) {
        if (Array.isArray(tools)) return tools;
        if (typeof getToolDefinitions === 'function') {
            return getToolDefinitions();
        }
        return TOOL_DEFINITIONS;
    }

    function updateContextStats(messages = [], tools = null) {
        const providerConfig = getActiveProviderConfig();
        const resolvedTools = resolveToolDefinitions(tools);
        const summaryActive = !!currentHistorySummary(state);
        const measurement = measureContextInput(messages, resolvedTools, providerConfig);
        const { usedTokens, source } = projectInputTokens(state, measurement);

        state.contextStats = {
            modelId: providerConfig.modelId,
            usedTokens,
            budgetTokens: requestInputLimit(providerConfig),
            summaryActive,
            source,
        };
        logContextStats('updateContextStats', {
            providerConfig,
            messages,
            tools: resolvedTools,
            usedTokens,
            source,
            summaryActive,
        });
        return usedTokens;
    }

    return {
        compactionThreshold,
        requestInputLimit,
        updateContextStats,
    };
}
