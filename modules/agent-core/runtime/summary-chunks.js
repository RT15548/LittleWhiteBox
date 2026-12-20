import { estimateTokenCount } from './context-tokens.js';

export function summaryRecordLines(turns, formatMessage) {
    return turns.flatMap((turn, index) => [
        `第 ${index + 1} 段历史:`,
        ...turn.map(formatMessage),
        '',
    ]);
}

// Archived history can exceed one request (a long tool run may hold whole
// written files). It is read in consecutive pieces of at most half the
// request capacity, leaving the rest for the running summary it is folded into.
export function buildSummaryChunks(turns, inputLimit, formatMessage) {
    const limit = Math.max(1, Math.floor(inputLimit / 2));
    // A character is at most four UTF-8 bytes, so this slice fits the token limit.
    const pieceChars = Math.max(1, Math.floor(limit * 3.35 / 4));
    const pieces = summaryRecordLines(turns, formatMessage).flatMap(line => (line.length <= pieceChars ? [line]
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

export function buildSummarySource(lines, existingSummary = '') {
    return [
        ...(existingSummary?.trim()
            ? ['已有历史摘要（合并保留事实、归属、进度与未决事项，按后续记录更新）:', existingSummary.trim(), '']
            : []),
        ...lines,
    ].join('\n').trim();
}
