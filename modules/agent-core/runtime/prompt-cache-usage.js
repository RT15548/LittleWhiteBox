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
