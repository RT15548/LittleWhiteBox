import { diff_match_patch } from '@dmsnell/diff-match-patch';

const SPACE = /[\s\u200B\uFEFF]/g;

// Keep line boundaries for the diff, but never use a whitespace-only selection
// edge to choose a paragraph. All offsets, including DOM Range offsets, are UTF-16.
function normalize(text) {
    const chars = [], offsets = [];
    let lineBreak = -1;
    for (let i = 0; i < text.length; i++) {
        if (text[i] === '\n' || text[i] === '\r') lineBreak = i;
        if (/[\s\u200B\uFEFF]/.test(text[i])) continue;
        if (lineBreak !== -1 && chars.length) {
            chars.push('\n');
            offsets.push(lineBreak);
        }
        lineBreak = -1;
        chars.push(text[i]);
        offsets.push(i);
    }
    return { text: chars.join(''), offsets };
}

function isBoundary(text, index) {
    return index < 0 || index >= text.length || text[index] === '\n';
}

// A pure deletion/insertion can slide across a repeated passage without
// changing the diff cost. Exclude the movable portion from the anchors, so
// deleting one of two identical paragraphs never silently picks the other.
function anchorsFor(source, display, first, last, protectedGap) {
    const differ = new diff_match_patch();
    differ.Diff_Timeout = 0.15;
    const diffs = differ.diff_main(source, display, false);
    const anchors = [];
    let src = 0, dom = 0;
    for (let i = 0; i < diffs.length; i++) {
        const { 0: op, 1: text } = diffs[i];
        // Check the complete replacement before any line clipping. Even an
        // empty protected tag can occupy a gap between visible characters.
        if (op === 1 && dom <= last && dom + text.length > first) {
            const removed = diffs[i - 1]?.[0] === -1 ? diffs[i - 1][1].length : 0;
            let from = src - removed, to = src;
            if (source[from - 1] === '\n') from--;
            if (source[to] === '\n') to++;
            if (protectedGap(from, to)) return null;
        }
        if (op === 0) {
            const before = diffs[i - 1]?.[1];
            const after = diffs[i + 1]?.[1];
            const start = before && !diffs[i - 2]?.[0] ? differ.diff_commonPrefix(text, before + text) : 0;
            const trimEnd = after && !diffs[i + 2]?.[0] ? differ.diff_commonSuffix(text, text + after) : 0;
            for (const match of text.slice(start, text.length - trimEnd).matchAll(/[^\n]+/g)) {
                const value = match[0];
                const offset = start + match.index;
                const srcStart = src + offset, domStart = dom + offset;
                // A single shared character in the middle of two rewritten
                // lines (e.g. 的) is too weak to establish a paragraph.
                const meaningful = value.match(/[\p{L}\p{N}\p{S}]/gu);
                if (!meaningful) continue;
                if (meaningful.length === 1
                    && !(isBoundary(source, srcStart - 1) && isBoundary(display, domStart - 1))
                    && !(isBoundary(source, srcStart + value.length) && isBoundary(display, domStart + value.length))) continue;
                anchors.push({ src: srcStart, dom: domStart, length: value.length });
            }
        }
        if (op <= 0) src += text.length;
        if (op >= 0) dom += text.length;
    }
    return constrainParagraphs(source, display, anchors, first, last, protectedGap);
}

// Equal line counts can hide a deletion followed by an unrelated insertion.
// Consecutive intact paragraphs establish their own local offset. An isolated
// match can still come from two substitutions (e.g. swapping two animal names).
function constrainParagraphs(source, display, anchors, first, last, protectedGap) {
    const sourceLines = source.split('\n'), displayLines = display.split('\n');
    if (sourceLines.length === 1 || displayLines.length === 1) return anchors;
    let si = 0, di = 0, src = 0, dom = 0;
    const runs = [];
    for (const a of anchors) {
        while (a.src > src + sourceLines[si].length) src += sourceLines[si++].length + 1;
        while (a.dom > dom + displayLines[di].length) dom += displayLines[di++].length + 1;
        a.shift = si - di;
        a.whole = sourceLines[si] === displayLines[di];
        if (!a.whole) continue;
        let run = runs.at(-1);
        if (!run || run.shift !== a.shift || di > run.end + 1) {
            run = { shift: a.shift, start: di, dom, src };
            runs.push(run);
        }
        run.end = di;
        run.domEnd = dom + displayLines[di].length;
    }

    const stable = runs.filter(run => {
        if (run.end > run.start) return true;
        // A single shifted paragraph is also supported by a neighbouring
        // filtered line on the side from which it disappeared.
        const line = run.start + run.shift;
        if (run.shift > 0) return protectedGap(run.src - 1 - sourceLines[line - 1].length, run.src - 1);
        if (run.shift < 0 && line + 1 < sourceLines.length) {
            const from = run.src + sourceLines[line].length + 1;
            return protectedGap(from, from + sourceLines[line + 1].length);
        }
        return false;
    });
    for (const run of stable) {
        if (run.dom > last || run.domEnd <= first) continue;
        // A surviving copy of a repeated block is insufficient evidence of
        // which copy disappeared. Match full lines, including both edges.
        const block = `\n${display.slice(run.dom, run.domEnd)}\n`;
        for (const text of [source, display]) {
            const lines = `\n${text}\n`;
            if (lines.indexOf(block) !== lines.lastIndexOf(block)) return [];
        }
    }

    // Between stable runs, two isolated whole paragraphs at the same
    // offset still bound substitutions. Never extend that constraint across
    // a stable run with a different offset.
    const bounds = [];
    const firstByShift = new Map();
    for (const run of runs) {
        const left = firstByShift.get(run.shift);
        if (left) bounds.push({ start: left.domEnd, end: run.dom, shift: run.shift });
        if (run.end > run.start) firstByShift.clear();
        if (!firstByShift.has(run.shift)) firstByShift.set(run.shift, run);
    }
    let next = 0, leftShift = 0;
    const tailShift = sourceLines.length - displayLines.length;
    return anchors.filter(a => {
        while (stable[next]?.domEnd <= a.dom) leftShift = stable[next++].shift;
        const right = stable[next];
        if (right && right.dom <= a.dom) return true;
        const rightShift = right?.shift ?? tailShift;
        if (leftShift === rightShift) return a.shift === leftShift;
        return !bounds.some(b => b.shift !== a.shift && b.start <= a.dom && a.dom < b.end);
    });
}

// Map a selected character to a source interval. For a changed word the
// interval covers the whole replacement, including any protected source text.
function mapCharacter(source, display, anchors, index) {
    const next = anchors.findIndex(a => a.dom + a.length > index);
    const right = anchors[next];
    if (right && index >= right.dom) {
        const pos = right.src + index - right.dom;
        return [pos, pos + 1];
    }
    const left = next < 0 ? anchors.at(-1) : anchors[next - 1];
    if (!left && !right) return null;
    const src = left ? left.src + left.length : 0;
    const dom = left ? left.dom + left.length : 0;
    const rawGap = source.slice(src, right?.src);
    const visibleGap = display.slice(dom, right?.dom);
    const onLeft = left && !display.slice(dom, index).includes('\n');
    const onRight = right && !display.slice(index, right.dom).includes('\n');
    let start = src, end = src + rawGap.length;
    if (onLeft && onRight) {
        if (rawGap.includes('\n')) return null;
    } else if (onLeft) {
        if (rawGap.includes('\n')) end = src + rawGap.indexOf('\n');
    } else if (onRight) {
        start = src + rawGap.lastIndexOf('\n') + 1;
    } else {
        // Map several fully replaced lines in order only between two intact
        // paragraphs. With fewer anchors, only one missing line is justified.
        if (!left && (!isBoundary(source, right.src - 1) || !isBoundary(display, right.dom - 1))) return null;
        if (!right && (!isBoundary(source, src) || !isBoundary(display, dom))) return null;
        const lines = rawGap.split('\n');
        if (visibleGap.split('\n').length !== lines.length) return null;
        if (lines.length !== 1 + Number(!!left) + Number(!!right) && !(left?.whole && right?.whole)) return null;
        const line = display.slice(dom, index).split('\n').length - 1;
        if (line > 0) start += lines.slice(0, line).join('\n').length + 1;
        end = start + lines[line].length;
    }
    // Only true additions may borrow a neighbour on the same line.
    if (start === end) {
        if (/[^\n]/.test(rawGap)) return null;
        if (onLeft) start--;
        if (onRight) end++;
    }
    return start < end ? [start, end] : null;
}

export function mapDisplayedSelection(visibleSource, { displayText, selectionStart, selectionEnd, selectionText }, intersectsFilter) {
    if (typeof displayText !== 'string' || !Number.isSafeInteger(selectionStart) || !Number.isSafeInteger(selectionEnd)
        || selectionStart < 0 || selectionStart >= selectionEnd || selectionEnd > displayText.length
        || displayText.slice(selectionStart, selectionEnd).replace(SPACE, '') !== selectionText.replace(SPACE, '')) {
        return { reason: 'displayChanged' };
    }
    const source = normalize(visibleSource), display = normalize(displayText);
    const first = display.offsets.findIndex((offset, i) => offset >= selectionStart && display.text[i] !== '\n');
    const last = display.offsets.findLastIndex((offset, i) => offset < selectionEnd && display.text[i] !== '\n');
    if (first < 0 || last < first) return { reason: 'empty' };
    if (source.text === display.text) return { start: source.offsets[first], end: source.offsets[last] + 1 };

    const protectedGap = (from, to) => intersectsFilter(source.offsets[from - 1], source.offsets[to]);
    const anchors = anchorsFor(source.text, display.text, first, last, protectedGap);
    if (!anchors) return { reason: 'protected' };
    const start = mapCharacter(source.text, display.text, anchors, first);
    const end = mapCharacter(source.text, display.text, anchors, last);
    if (!start || !end || start[0] >= end[1]) return { reason: 'unaligned' };
    return { start: source.offsets[start[0]], end: source.offsets[end[1] - 1] + 1 };
}
