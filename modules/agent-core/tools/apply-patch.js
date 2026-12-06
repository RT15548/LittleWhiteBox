import { applyPatchLineEdits } from './text-edit.js';
import { parseNumberedQuote } from './numbered-lines.js';
import { MAX_PATCH_CANDIDATES, nearbyPatchLines, patchCandidate, patchExcerpt } from './patch-context.js';
import { mergePatchQuotes } from './patch-merge.js';

import { patchError } from './patch-input.js';
export { parseApplyPatch, patchError } from './patch-input.js';

const MATCH_FALLBACKS = [
    line => line.trimEnd(),
    line => line.trim(),
    line => line.trim()
        .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
        .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
        .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015]/g, '-')
        .replace(/\u2026/g, '...')
        .replace(/\u00A0/g, ' '),
];

function textView(content) {
    const lineBreak = /\r\n|\r|\n/g;
    const lines = [];
    let start = 0;
    for (const match of content.matchAll(lineBreak)) {
        lines.push({ text: content.slice(start, match.index), start, end: match.index, separator: match[0] });
        start = match.index + match[0].length;
    }
    lines.push({ text: content.slice(start), start, end: content.length, separator: '' });
    return lines;
}

function exactMatches(lines, oldString) {
    const normalized = lines.map(line => line.text).join('\n');
    const matches = [];
    let index = normalized.indexOf(oldString);
    if (index < 0) return matches;
    const offsets = [];
    let offset = 0;
    let lineIndex = 0;
    for (const line of lines) {
        offsets.push(offset);
        offset += line.text.length + 1;
    }
    const originalOffset = target => {
        while (lineIndex + 1 < offsets.length && offsets[lineIndex + 1] <= target) lineIndex++;
        return lines[lineIndex].start + target - offsets[lineIndex];
    };
    while (index >= 0 && matches.length <= MAX_PATCH_CANDIDATES) {
        const start = originalOffset(index);
        const line = lineIndex;
        matches.push({ start, end: originalOffset(index + oldString.length) });
        lineIndex = line;
        index = normalized.indexOf(oldString, index + 1);
    }
    return matches;
}

function lineMatches(lines, oldLines, project) {
    const needle = oldLines.map(project);
    const actual = lines.map(({ text }) => project(text));
    const matches = [];
    for (let index = 0; index <= lines.length - needle.length && matches.length <= MAX_PATCH_CANDIDATES; index++) {
        if (needle.every((line, offset) => actual[index + offset] === line)) {
            matches.push({ start: lines[index].start, end: lines[index + needle.length - 1].end });
        }
    }
    return matches;
}

function applyTextReplacements(original, edits, path) {
    const lines = textView(original);
    const quotes = edits.map(({ oldString, newString }, editIndex) => {
        const oldText = oldString.replace(/\r\n?/g, '\n');
        // A fragment can match exactly anywhere. The existing loose patch
        // profiles still apply to complete lines, never to surrounding code.
        let matches = exactMatches(lines, oldText);
        const numbered = parseNumberedQuote(oldText);
        if (numbered) {
            const from = numbered.first - 1, to = from + numbered.content.length - 1;
            if (numbered.content.every((text, i) => lines[from + i]?.text === text)) {
                matches.push({ start: lines[from].start, end: lines[to].end });
            } else if (!(matches.length === 1 && matches[0].start === lines[from]?.start && matches[0].end === lines[to]?.end)) {
                throw patchError('missing_block_match', 'The quoted lines differ from the current file.', {
                    path, editIndex, expected: patchExcerpt(oldText), candidates: [patchCandidate(lines, from + 1, to + 1)],
                });
            }
        }
        if (!matches.length) {
            const oldLines = oldText.split('\n');
            const hasTerminalMarker = lines.at(-1).start === original.length;
            const matchableLines = hasTerminalMarker && !oldText.endsWith('\n') ? lines.slice(0, -1) : lines;
            for (const project of MATCH_FALLBACKS) {
                matches = lineMatches(matchableLines, oldLines, project);
                if (matches.length) break;
            }
        }
        if (matches.length !== 1) {
            const ambiguous = matches.length > 1;
            const candidates = ambiguous ? matches.slice(0, MAX_PATCH_CANDIDATES).map(({ start, end }) => {
                const from = lines.findLastIndex(line => line.start <= start);
                const to = lines.findLastIndex(line => line.start <= Math.max(start, end - 1));
                const startColumn = start - lines[from].start + 1;
                return { ...patchCandidate(lines, from + 1, to + 1, startColumn), startColumn };
            }) : nearbyPatchLines(lines, oldText);
            throw patchError(ambiguous ? 'ambiguous_block_match' : 'missing_block_match',
                ambiguous ? 'oldString matches more than one location.' : 'oldString was not found in the current file.',
                { path, editIndex, expected: patchExcerpt(oldText), candidates, moreMatches: matches.length > MAX_PATCH_CANDIDATES });
        }
        const [{ start, end }] = matches;
        const separator = lines.find(line => line.end >= start && line.separator)?.separator
            || lines.find(line => line.separator)?.separator || '\n';
        const endings = original.slice(start, end).match(/\r\n?|\n/g) || [];
        const nextLines = newString.split(/\r\n?|\n/);
        const replacement = nextLines.length === endings.length + 1
            ? nextLines.map((line, i) => line + (endings[i] || '')).join('') : nextLines.join(separator);
        return { start, end, text: replacement, index: editIndex };
    });
    const content = mergePatchQuotes(original, quotes, (a, b) => {
        throw patchError('conflicting_patch_edits', 'These edits request different changes in the same place.',
            { path, editIndex: Math.max(a, b), conflictingEditIndex: Math.min(a, b) });
    });
    return { content, results: quotes.map(q => ({ index: q.index, matchedBy: 'old_string' })) };
}

export function applyPatchUpdateToText(content, edits, path) {
    if (Object.hasOwn(edits[0], 'oldString')) return applyTextReplacements(content, edits, path);
    const result = applyPatchLineEdits(content, edits);
    if (!result.ok) {
        const failure = result.results.find(item => !item.ok);
        throw patchError(failure.error, failure.message, { path, editIndex: failure.index, suggestion: failure.suggestion,
            ...(Number.isInteger(failure.conflictingEditIndex) ? { conflictingEditIndex: failure.conflictingEditIndex } : {}) });
    }
    return { content: result.content, results: result.results };
}
