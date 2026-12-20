import { buildSummaryRequest as buildRequest } from '../../../agent-core/runtime/summary-request.js';
import { ASSISTANT_COMPACTION, handoffSource } from '../prompts/summary-prompt.js';
import { estimateConversationTokens } from '../../../agent-core/runtime/context-tokens.js';
import { ACTIVITY_COPY } from '../ui/activity-copy.js';

export { SUMMARY_TOOLS, readSubmittedSummary } from '../../../agent-core/runtime/summary-request.js';

export function buildSummaryRequest(source, providerConfig, signal) {
    return buildRequest(source, providerConfig, signal, ASSISTANT_COMPACTION);
}

// In native mode the source is part of a tool definition. Escaping it can cost more than the text itself.
export function prepareSummary(summary, records, tail, providerConfig, signal) {
    const request = buildSummaryRequest(handoffSource(summary, records, tail), providerConfig, signal);
    const tokens = estimateConversationTokens({ messages: [{ role: 'system', content: request.systemPrompt }, ...request.messages],
        tools: request.tools, providerConfig });
    return { request, tokens };
}

// Price only unsent evidence against the latest handoff. The upper bound grows from the last
// successful piece, so a very large result isn't serialized in full again for each small request.
export function fitSummaryChunk(records, prepare, limit, lastSize) {
    const at = end => prepare(records.slice(0, end));
    // A lone high surrogate is escaped in JSON and may look more expensive than the complete character.
    const boundary = end => records.codePointAt(end - 1) > 0xffff ? end + 1 : end;
    let low = 0;
    let high = boundary(Math.min(records.length, lastSize ? lastSize * 2 : records.length));
    let candidate = at(high);
    while (candidate.tokens <= limit) {
        if (high === records.length) return { ...candidate, end: high };
        low = high;
        high = boundary(Math.min(records.length, high * 2));
        candidate = at(high);
    }
    while (high - low > 1) {
        const mid = boundary(Math.floor((low + high) / 2));
        if (mid === high) break;
        if (at(mid).tokens <= limit) low = mid;
        else high = mid;
    }
    if (!low) throw new Error(ACTIVITY_COPY.summaryOverBudget(at(high).tokens, limit));
    // Prefer intact lines without spending a submission on a short heading before a long tool result.
    const lineEnd = records.lastIndexOf('\n', low - 1) + 1;
    const end = lineEnd > low / 2 ? lineEnd : low;
    return { ...at(end), end };
}
