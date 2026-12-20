const banal = /^(?:好的?|好吧|好啊|嗯+|哦+|是的?|知道了|没事|没有|谢谢|我知道了)$/u;
const passageLimit = 120;
const hasWords = value => /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(value);

function meaningful(text) {
    const units = text.replace(/[\p{P}\p{Z}\s]/gu, '');
    return hasWords(units) && units.length >= 3 && !banal.test(units);
}

// Keep the attribution and qualifications of quoted speech in the same sentence.
function* sentences(text) {
    for (const line of text.split(/\r?\n/u)) {
        let start = 0, quotes = 0, doubleQuote = false;
        for (let i = 0; i < line.length; i++) {
            if (/[“「『]/u.test(line[i])) quotes++;
            if (/[”」』]/u.test(line[i])) quotes = Math.max(0, quotes - 1);
            if (line[i] === '"') doubleQuote = !doubleQuote;
            // A closing quote can be followed by the speaker or a denial.
            // Only punctuation outside the quote (or the line end) completes it.
            const stop = /[。！？!?]/u.test(line[i]) || (line[i] === '.' && /\s/u.test(line[i + 1] ?? ' '));
            if (quotes || doubleQuote || !stop) continue;
            while (i + 1 < line.length && /[。！？!?]/u.test(line[i + 1])) i++;
            yield line.slice(start, i + 1).trim();
            start = i + 1;
        }
        const tail = line.slice(start).trim();
        if (tail) yield tail;
    }
}

// Prefer a self-contained line of dialogue. Let its immediate surroundings
// supply the context, never reach into another chunk or another recall.
export function dreamPassage(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!hasWords(text)) return null;
    let previous = '', best, score = -1;
    for (const sentence of sentences(text)) {
        if (best && best.after === undefined) best.after = sentence;
        if (hasWords(sentence)) {
            const rank = sentence.length > passageLimit ? -1
                : (meaningful(sentence) ? 4 : 0) + (sentence.length <= 16 ? 2 : 0) + (/[“「『"]/u.test(sentence) ? 3 : 0);
            if (!best || rank > score) {
                best = { before: previous, sentence };
                score = rank;
            }
        }
        previous = sentence;
    }
    if (!best) return null;
    const { before, sentence, after } = best;
    const caption = shorten(sentence, 32);
    if (sentence.length > passageLimit) return { caption, text: shorten(sentence, passageLimit) };
    let passage = sentence;
    if (before && before.length + passage.length + 1 <= passageLimit) passage = `${before}\n${passage}`;
    if (after && passage.length + after.length + 1 <= passageLimit) passage += `\n${after}`;
    return { caption, text: passage };
}

function shorten(text, limit) {
    if (text.length <= limit) return text;
    // Preserve the narration after quoted speech at both the caption limit
    // and the narrower membrane width. A leading ellipsis marks a retained tail.
    const tail = /(?:[”」』"]|^…)([^“”「」『』"]+)$/u.exec(text)?.[1];
    if (tail && hasWords(tail)) {
        // If the cut falls inside a reference to the omitted quotation, drop
        // the whole reference instead of leaving a fragment like “话她…”.
        const reference = /^[这那](?:一?[句段番]|些)话[，,]?/u.exec(tail)?.[0] ?? '';
        const start = tail.length < limit ? 0 : Math.max(reference.length, tail.length - limit + 1);
        const suffix = tail.slice(start).replace(/^[\uDC00-\uDFFF]/u, '').trimStart();
        return '…' + suffix;
    }
    const prefix = text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/u, '').trimEnd();
    return prefix + '…';
}

// Even a long, unpunctuated line needs a readable face. Only shorten the
// inscription, never substitute a line belonging to a different memory.
export function chooseDreamInscription(caption, fits) {
    if (!caption) return '';
    if (fits(caption)) return caption;
    for (let limit = caption.length - 1; limit >= 2; limit--) {
        const candidate = shorten(caption, limit);
        if (hasWords(candidate) && fits(candidate)) return candidate;
    }
    return Array.from(caption).find(hasWords) ?? '';
}
