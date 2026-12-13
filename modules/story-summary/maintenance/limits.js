import { normalizeMaxTokens } from '../../agent-core/config.js';

export const REVIEW_LIMITS = Object.freeze({ turns: 256, contextTokens: 256000, compactTokens: 228000, summaryTokens: 10000 });

// The meter shows the whole window. Each request reserves its own reply first.
export function memoryRequestLimits(config = {}, overrides = {}) {
    const limits = { ...REVIEW_LIMITS, ...overrides };
    const reply = normalizeMaxTokens(config.maxTokens);
    const inputTokens = Math.max(0, Math.min(limits.contextTokens - reply, overrides.inputTokens ?? Infinity));
    const summaryTokens = Math.min(reply, limits.summaryTokens);
    const summaryInputTokens = Math.min(limits.contextTokens - summaryTokens, overrides.inputTokens ?? Infinity);
    return { ...limits, inputTokens, summaryTokens, summaryInputTokens, compactTokens: Math.min(limits.compactTokens, inputTokens) };
}
export const OPENING_TOKENS = 50000;
export const MEMORY_PAGE_CHARS = 16000;
export const MEMORY_PAGE_SIZE = 32;
