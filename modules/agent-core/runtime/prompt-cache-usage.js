// Adapters return each provider's own `usage`; this reads input and cache-hit counts from it.
// Absent fields stay absent: a missing count is not a zero or a hit.
export function readPromptCacheUsage(usage) {
    if (!usage || typeof usage !== 'object') return null;
    const count = value => (Number.isFinite(value) ? value : undefined);
    let inputTokens, cachedInputTokens;
    if ('promptTokenCount' in usage) {
        // Gemini: promptTokenCount already includes cachedContentTokenCount.
        inputTokens = count(usage.promptTokenCount);
        cachedInputTokens = count(usage.cachedContentTokenCount);
    } else if ('cache_read_input_tokens' in usage || 'cache_creation_input_tokens' in usage) {
        // Anthropic: input_tokens excludes both cache reads and cache writes.
        inputTokens = (count(usage.input_tokens) ?? 0) + (count(usage.cache_read_input_tokens) ?? 0)
            + (count(usage.cache_creation_input_tokens) ?? 0);
        cachedInputTokens = count(usage.cache_read_input_tokens);
    } else if ('prompt_tokens' in usage) {
        // Chat Completions; DeepSeek also reports prompt_cache_hit_tokens.
        inputTokens = count(usage.prompt_tokens);
        cachedInputTokens = count(usage.prompt_tokens_details?.cached_tokens) ?? count(usage.prompt_cache_hit_tokens);
    } else if ('input_tokens' in usage) {
        // Responses API, or Anthropic without cache fields.
        inputTokens = count(usage.input_tokens);
        cachedInputTokens = count(usage.input_tokens_details?.cached_tokens);
    }
    if (inputTokens === undefined) return null;
    return { inputTokens, ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}) };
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
export function recordModelUsage(session, turn, usage, { auxiliary = false } = {}) {
    const prompt = readPromptCacheUsage(usage);
    const previous = session.modelUsage;
    if (!prompt) {
        if (!auxiliary && previous?.last) session.modelUsage = { total: previous.total };
        return null;
    }
    const output = usage.completion_tokens ?? usage.output_tokens ?? usage.candidatesTokenCount;
    const request = { ...prompt };
    if (Number.isFinite(output)) request.outputTokens = output + (usage.thoughtsTokenCount ?? 0);
    session.modelUsage = {
        last: auxiliary ? previous?.last : request,
        total: addUsage(previous?.total, request),
    };
    if (turn) turn.turnUsage = addUsage(turn.turnUsage, request);
    return prompt;
}
