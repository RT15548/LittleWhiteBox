import { diff_match_patch } from '@dmsnell/diff-match-patch';

// Keep numbers (including exponents) and dotted versions indivisible. Han
// characters have no word separators; align them individually within a quote.
const TOKENS = /[+-]?(?:\d+(?:,\d{3}(?!\d))*(?:\.\d+)*|\.\d+)(?:[eE][+-]?\d+)?[\w$-]*|(?:(?!\p{Script=Han})[\p{L}\p{M}\p{N}_$-])+(?:\.\d+[\w$-]*)*|\r\n|[^]/gu;

// Only touching or overlapping quotes need decomposition. The diff identifies unchanged
// context inside a verified span; it is never used to locate text in the file.
function changes(original, quote, differ) {
    // Keep a changed value atomic: two edits turning "1" into "21" and "13"
    // must conflict, not silently combine to "213".
    const tokens = [], codes = new Map();
    const encode = text => {
        const chars = [];
        for (const [token] of text.matchAll(TOKENS)) {
            let code = codes.get(token);
            if (code === undefined) {
                if (tokens.length === 0x10000) return null;
                code = String.fromCharCode(tokens.length);
                codes.set(token, code);
                tokens.push(token);
            }
            chars.push(code);
        }
        return chars.join('');
    };
    const before = encode(original.slice(quote.start, quote.end)), after = encode(quote.text);
    // A huge vocabulary cannot be represented as UTF-16 diff symbols. Keep the
    // verified replacement intact rather than synthesising an uncertain merge.
    if (before === null || after === null) return [quote];
    let pos = quote.start, pending;
    const out = [];
    for (const [op, sequence] of differ.diff_main(before, after, false)) {
        const text = sequence.split('').map(c => tokens[c.charCodeAt(0)]).join('');
        if (op === 0) { pending = null; pos += text.length; continue; }
        if (!pending) {
            pending = { start: pos, end: pos, text: '', index: quote.index };
            out.push(pending);
        }
        if (op < 0) { pos += text.length; pending.end = pos; }
        else pending.text += text;
    }
    return out;
}

export function mergePatchQuotes(original, quotes, onConflict) {
    const ordered = quotes.filter(q => original.slice(q.start, q.end) !== q.text).sort((a, b) => a.start - b.start || a.end - b.end);
    // Two explicit replacements of exactly the same span must agree on its result.
    for (let i = 1; i < ordered.length; i++) {
        const a = ordered[i - 1], b = ordered[i];
        if (a.start === b.start && a.end === b.end && a.text !== b.text) onConflict(a.index, b.index);
    }
    const output = [];
    let pos = 0;
    const write = change => { output.push(original.slice(pos, change.start), change.text); pos = change.end; };
    for (let i = 0; i < ordered.length;) {
        const first = ordered[i++];
        let end = first.end, j = i;
        while (j < ordered.length && ordered[j].start < end) { end = Math.max(end, ordered[j].end); j++; }
        if (j === i) { write(first); continue; }
        const differ = new diff_match_patch();
        const edits = ordered.slice(i - 1, j).flatMap(q => changes(original, q, differ))
            .sort((a, b) => a.start - b.start || a.end - b.end || a.index - b.index);
        let prev, witnesses = [];
        for (let n = 0; n < edits.length;) {
            let e = edits[n++];
            const at = [e];
            while (n < edits.length && edits[n].start === e.start && edits[n].end === e.end) {
                at.push(edits[n++]);
            }
            const current = at.map(change => quotes[change.index]);
            const different = at.find(change => change.text !== e.text);
            if (different) {
                // A closing tag at the end of the left quote precedes an opening
                // tag at the start of the right quote, regardless of call order.
                if (e.start !== e.end) onConflict(e.index, different.index);
                const sides = new Map();
                for (const change of at) {
                    const source = quotes[change.index];
                    const side = source.end === e.start ? 'left' : source.start === e.start ? 'right' : null;
                    if (!side) onConflict(change.index, at.find(item => item.text !== change.text).index);
                    const prior = sides.get(side);
                    if (prior && prior.text !== change.text) onConflict(prior.index, change.index);
                    sides.set(side, change);
                }
                e = { ...e, text: sides.get('left').text + sides.get('right').text };
            }
            if (prev && prev.end > e.start) onConflict(prev.index, e.index);
            if (prev && prev.end === e.start && (prev.start === prev.end || e.start === e.end)) {
                // At a shared boundary an insertion might extend the value being replaced.
                // Independent source spans or a separate inserted line establish its side.
                const separateLine = prev.start === prev.end ? /[\r\n]$/.test(prev.text) : /^[\r\n]/.test(e.text);
                const separateSpans = witnesses.some(a => current.some(b => a.end <= b.start || b.end <= a.start));
                if (!separateLine && !separateSpans) onConflict(prev.index, e.index);
            }
            write(e);
            prev = e;
            witnesses = current;
        }
        i = j;
    }
    output.push(original.slice(pos));
    return output.join('');
}
