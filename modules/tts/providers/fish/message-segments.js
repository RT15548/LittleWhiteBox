const OPENING = 100;
const BODY = 260;
const sentences = new Intl.Segmenter('zh', { granularity: 'sentence' });
const letters = new Intl.Segmenter('zh', { granularity: 'grapheme' });

// Split only within one voice/direction block. Cuts are offsets into the source:
// punctuation, closing quotes, whitespace and compound emoji stay in the reading.
export function splitFishText(text, opening) {
    if (text.length <= BODY) return [text];
    const parts = [];
    let buffer = '';
    let target = opening ? OPENING : BODY;
    function flush() {
        parts.push(buffer);
        buffer = '';
        target = BODY;
    }
    for (const { segment } of sentences.segment(text)) {
        if (buffer.trim() && segment.trim() && (buffer + segment).trimEnd().length > target) flush();
        buffer += segment;
        // An ordinary sentence can run past the opening target; only a genuinely
        // long sentence needs a weaker boundary than its sentence ending.
        while (buffer.trimEnd().length > BODY) {
            let edge = 0, clause = 0, space = 0, hasText = false;
            for (const { segment: ch, index } of letters.segment(buffer)) {
                if (index >= target && hasText) break;
                edge = index + ch.length;
                if (/^[，,；;：:]$/u.test(ch)) clause = edge;
                if (ch.trim()) hasText = true;
                else if (hasText) space = edge;
            }
            const cut = clause || space || edge;
            const tail = buffer.slice(cut);
            buffer = buffer.slice(0, cut);
            flush();
            buffer = tail;
        }
    }
    if (buffer.trim()) parts.push(buffer);
    else if (buffer) parts[parts.length - 1] += buffer;
    return parts;
}
