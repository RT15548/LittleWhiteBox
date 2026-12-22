// UTF-16 ranges including both delimiters. Only completed outer quotations
// are indivisible; an unmatched opener cannot hide later complete turns.
const pairs = new Map([['“', '”'], ['「', '」'], ['『', '』'], ['«', '»'], ['＂', '＂'], ['"', '"'], ['‘', '’']]);
export const quoteOpeners = [...pairs.keys()].join('');
export const quoteClosers = [...pairs.values()].join('');
export const closingQuote = opener => pairs.get(opener);

export function quotationSpans(text, excluded) {
    const pending = new Map();
    const spans = [];
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        const stack = pending.get(char);
        if (!stack?.length && !pairs.has(char)) continue;
        if (excluded?.(i)) continue;
        if (stack?.length) {
            if (char === '’' && /\p{Script=Latin}/u.test(text[i - 1]) && /\p{Script=Latin}/u.test(text[i + 1] || '')) continue;
            stack.pop().end = i + 1;
        } else {
            const close = pairs.get(char);
            const span = { start: i, end: 0 };
            if (!pending.has(close)) pending.set(close, []);
            pending.get(close).push(span);
            spans.push(span);
        }
    }
    let boundary = 0;
    return spans.filter(span => {
        if (!span.end || span.start < boundary) return false;
        boundary = span.end;
        return true;
    });
}
