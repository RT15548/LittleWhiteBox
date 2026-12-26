import { numberedLine } from '../../agent-core/tools/numbered-lines.js';
import { splitSourceLines } from '../../agent-core/runtime/text-preview.js';
export { splitSourceLines };

export const MAX_READ_RETURN_CHARS = 50 * 1024;
export const MAX_READ_LINE_CHARS = 2000;
export const MAX_READ_LINES = 2000;
const READ_LINE_TRUNCATION_SUFFIX = `... (line truncated to ${MAX_READ_LINE_CHARS} chars)`;

export function truncateReadLine(line = '') {
    const text = String(line ?? '');
    return text.length <= MAX_READ_LINE_CHARS
        ? text
        : `${text.slice(0, MAX_READ_LINE_CHARS)}${READ_LINE_TRUNCATION_SUFFIX}`;
}

export function headPreviewLines(preview) {
    const lines = preview.text === '' ? [] : splitSourceLines(preview.text);
    // The last fragment of a cancelled stream is not a complete line. Leave it
    // for nextOffset; a single oversized line already exceeds the display cap.
    if (preview.truncated && lines.length > 1) lines.pop();
    return lines;
}

// Keep a fragment on its own page, without a numbered prefix that could be
// mistaken for a complete, editable line. The first page is a cheap preview.
export function workspaceLineFragment(line, lineNumber, charOffset, fromEnd) {
    if (!charOffset && line.length <= MAX_READ_LINE_CHARS) return null;
    let start = fromEnd ? line.length - MAX_READ_LINE_CHARS : charOffset;
    if (fromEnd && line.codePointAt(start - 1) > 0xffff) start++;
    let end = Math.min(line.length, start + (start ? MAX_READ_RETURN_CHARS : MAX_READ_LINE_CHARS));
    if (line.codePointAt(end - 1) > 0xffff) end--;
    return {
        startLine: lineNumber, endLine: lineNumber, returnedLines: 1,
        contentFormat: 'line_fragment', content: line.slice(start, end),
        charOffset: start, nextCharOffset: end < line.length ? end : null,
        charLimited: end < line.length || fromEnd,
    };
}

export function sliceLinesWithBudget(lines, startLine, requestedEndLine, options = {}) {
    const selected = [];
    const lastLine = Math.min(Math.max(startLine, requestedEndLine), lines.length);
    let totalChars = 0;
    let charLimited = false;

    for (let index = 0; index <= lastLine - startLine; index += 1) {
        const lineNumber = options.fromEnd ? lastLine - index : startLine + index;
        // Ask for this line as the first item of the next page so that its
        // continuation never skips any later lines from a mixed file.
        if (options.workspace && lines[lineNumber - 1].length > MAX_READ_LINE_CHARS) {
            charLimited = true;
            break;
        }
        const line = truncateReadLine(lines[lineNumber - 1]);
        const formatted = options.numbered === false ? line : numberedLine(lineNumber, line, lines.length);
        const addition = formatted.length + (selected.length ? 1 : 0);
        if (selected.length && totalChars + addition > MAX_READ_RETURN_CHARS) {
            charLimited = true;
            break;
        }
        selected.push(formatted);
        totalChars += addition;
    }

    if (options.fromEnd) selected.reverse();
    const firstLine = options.fromEnd ? lastLine - selected.length + 1 : startLine;
    return {
        content: selected.join('\n'),
        startLine: firstLine,
        endLine: lines.length ? firstLine + selected.length - 1 : 0,
        returnedLines: selected.length,
        charLimited,
    };
}
