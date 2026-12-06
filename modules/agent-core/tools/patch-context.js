import { numberedLine, parseNumberedQuote } from './numbered-lines.js';

export const MAX_PATCH_CANDIDATES = 4;
const clip = str => str.length > 240 ? str.slice(0, 240) + '…' : str;

export function patchCandidate(lines, startLine, endLine = startLine, startColumn = 1) {
    startLine = Math.min(startLine, lines.length);
    endLine = Math.min(endLine, lines.length);
    const from = Math.max(1, startLine - 2), to = Math.min(lines.length, endLine + 2);
    const content = [];
    let truncated = false;
    for (let n = from; n <= to; n++) {
        if (n === from + 4 && n < to - 2) { content.push('…'); truncated = true; n = to - 3; continue; }
        const line = lines[n - 1].text;
        const offset = n === startLine ? Math.min(Math.max(0, line.length - 240), Math.max(0, startColumn - 61)) : 0;
        if (line.length > 240) truncated = true;
        content.push(numberedLine(n, (offset ? '…' : '') + clip(line.slice(offset)), lines.length));
    }
    return { startLine, endLine, content: content.join('\n'), ...(truncated ? { truncated } : {}) };
}

// Suggestions only. An approximate match never grants permission to write.
export function nearbyPatchLines(lines, oldText) {
    const tokens = s => s.match(/[\p{L}\p{N}_$-]+/gu) || [];
    const hints = new Set(tokens(oldText).filter(t => t.length > 1));
    if (!hints.size) return [];
    const scored = [];
    for (const [index, line] of lines.entries()) {
        const words = new Set(tokens(line.text));
        let hits = 0;
        for (const token of words) if (hints.has(token)) hits++;
        if (!hits) continue;
        scored.push({ line: index + 1, score: hits / (hints.size + words.size - hits) });
    }
    return scored.sort((a, b) => b.score - a.score || a.line - b.line).slice(0, 2)
        .map(({ line }) => patchCandidate(lines, line));
}

export const patchExcerpt = clip;

export function numberedConflictContext(files, conflictPaths, currentText, previousText) {
    for (const [fileIndex, file] of files.entries()) {
        if (!conflictPaths.includes(file.path)) continue;
        for (const [editIndex, edit] of (file.edits || []).entries()) {
            const quote = typeof edit.oldString === 'string' && parseNumberedQuote(edit.oldString.replace(/\r\n?/g, '\n'));
            const text = currentText(file.path);
            if (typeof text !== 'string') continue;
            const lines = text.split(/\r\n?|\n/).map(text => ({ text }));
            let first = quote?.first ?? edit.startLine ?? edit.insertAtLine;
            if (!first && edit.oldString) {
                const previous = previousText?.(file.path)?.replace(/\r\n?/g, '\n') ?? '';
                const literal = edit.oldString.replace(/\r\n?/g, '\n');
                const index = previous.indexOf(literal);
                if (index < 0 || index !== previous.lastIndexOf(literal)) continue;
                first = previous.slice(0, index).split('\n').length;
            }
            if (!first) continue;
            const last = edit.endLine ?? first + (quote?.content.length ?? 1) - 1;
            return { path: file.path, fileIndex, editIndex, ...(edit.oldString && { expected: clip(edit.oldString) }),
                message: 'The file changed after it was read. Compare the current lines before retrying.',
                candidates: [patchCandidate(lines, first, last)] };
        }
    }
    return null;
}
