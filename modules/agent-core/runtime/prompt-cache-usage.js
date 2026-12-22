import { resolveModelFamily } from '../../../shared/host-llm/model-family.js';

// Adapters return each provider's own `usage`; this reads input and cache-hit counts from it.
// Absent fields stay absent: a missing count is not a zero or a hit.
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : undefined;

export function readPromptCacheUsage(usage, { provider, model } = {}) {
    if (!usage || typeof usage !== 'object') return null;
    let inputTokens, cachedInputTokens, outputTokens;
    // Select the protocol before reading fields: relays can include counters from another protocol.
    if (provider === 'openai-responses') {
        inputTokens = count(usage.input_tokens);
        cachedInputTokens = count(usage.input_tokens_details?.cached_tokens);
        outputTokens = count(usage.output_tokens);
    } else if (['google', 'google-vertex', 'sillytavern-google'].includes(provider)) {
        // Gemini: promptTokenCount already includes cachedContentTokenCount.
        inputTokens = count(usage.promptTokenCount);
        cachedInputTokens = count(usage.cachedContentTokenCount);
        if (count(usage.candidatesTokenCount) !== undefined) {
            outputTokens = usage.candidatesTokenCount + (count(usage.thoughtsTokenCount) ?? 0);
        }
    } else if (['anthropic', 'sillytavern-claude'].includes(provider)) {
        // Anthropic: input_tokens excludes both cache reads and cache writes.
        cachedInputTokens = count(usage.cache_read_input_tokens);
        inputTokens = (count(usage.input_tokens) ?? 0) + (cachedInputTokens ?? 0) + (count(usage.cache_creation_input_tokens) ?? 0);
        outputTokens = count(usage.output_tokens);
    } else if (['openai-compatible', 'sillytavern-openai-compatible'].includes(provider)) {
        inputTokens = count(usage.prompt_tokens);
        const standard = count(usage.prompt_tokens_details?.cached_tokens);
        const deepSeek = count(usage.prompt_cache_hit_tokens);
        cachedInputTokens = resolveModelFamily(model) === 'deepseek' ? deepSeek ?? standard : standard ?? deepSeek;
        outputTokens = count(usage.completion_tokens);
    }
    if (!inputTokens) return null;
    return {
        inputTokens,
        ...(cachedInputTokens !== undefined && cachedInputTokens <= inputTokens ? { cachedInputTokens } : {}),
        ...(outputTokens !== undefined ? { outputTokens } : {}),
    };
}

function addUsage(total, request) {
    const next = { inputTokens: (total?.inputTokens ?? 0) + request.inputTokens };
    if (request.outputTokens !== undefined || total?.outputTokens !== undefined) {
        next.outputTokens = (total?.outputTokens ?? 0) + (request.outputTokens ?? 0);
    }
    // Only requests reporting cache reads contribute to the hit-rate denominator.
    if (request.cachedInputTokens !== undefined || total?.cachedInputTokens !== undefined) {
        next.cachedInputTokens = (total?.cachedInputTokens ?? 0) + (request.cachedInputTokens ?? 0);
        next.reportedInputTokens = (total?.reportedInputTokens ?? 0)
            + (request.cachedInputTokens === undefined ? 0 : request.inputTokens);
    }
    return next;
}

// A single chat can receive several responses (compatibility retry), or throw
// after receiving a refusal. Count each response once, before parsing its content.
export async function chatWithUsage(adapter, task, onUsage, transport) {
    if (!onUsage) return adapter.chat(task, transport);
    let reported = false;
    const result = await adapter.chat({
        ...task,
        onModelUsage(usage) {
            reported = true;
            onUsage(usage);
        },
    }, transport);
    // Adapters that only return usage, including unmetered Tavern requests.
    if (!reported) onUsage(result?.usage);
    return result;
}

// Replace snapshots so queued saves and completed replies keep their original counts.
export function recordModelUsage(session, turn, usage, { auxiliary = false, providerConfig } = {}) {
    const request = readPromptCacheUsage(usage, providerConfig);
    const previous = session.modelUsage;
    if (!request) {
        if (!auxiliary && previous?.last) session.modelUsage = { total: previous.total };
        return null;
    }
    session.modelUsage = {
        last: auxiliary ? previous?.last : request,
        total: addUsage(previous?.total, request),
    };
    if (turn) turn.turnUsage = addUsage(turn.turnUsage, request);
    const { inputTokens, cachedInputTokens } = request;
    return { inputTokens, ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}) };
}
