// Keep a request below the trial API's 1000-character limit even when a
// character switches engine. Long paragraphs are independently resumable.
const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' });
const markers = /\[[^[\]\r\n]{1,180}\]|<\/?[a-z][^<>\r\n]{0,80}>/gi;
const preferred = /[。！？.!?；;\n]/u;

function* tokens(text) {
    let from = 0;
    for (const marker of text.matchAll(markers)) {
        for (const { segment } of graphemes.segment(text.slice(from, marker.index))) yield segment;
        yield marker[0];
        from = marker.index + marker[0].length;
    }
    for (const { segment } of graphemes.segment(text.slice(from))) yield segment;
}

export function splitParagraph(line) {
    // Group members can speak translations of different lengths. Their
    // provider-sized fragments are concatenated per voice before mixing.
    if (line.parts?.length || line.text.length <= 800) return [line];
    const rows = [];
    let offset = 0, cursor = 0, lastStop = 0, lastWord = 0;
    function emit(end) {
        const part = line.text.slice(offset, end);
        const text = part.trim();
        // LLM-inserted cues can make the edited text longer than its source.
        const exact = !line.originalText && line.end - line.start === line.text.length;
        if (text) rows.push({ ...line, text,
            start: exact ? line.start + offset + part.length - part.trimStart().length : line.start,
            end: exact ? line.start + offset + part.trimEnd().length : line.end,
        });
        offset = end;
        lastStop = lastWord = 0;
    }
    for (const token of tokens(line.text)) {
        if (cursor + token.length - offset > 800) {
            const cut = lastStop - offset > 300 ? lastStop : lastWord - offset > 300 ? lastWord : cursor;
            emit(cut);
        }
        cursor += token.length;
        if (preferred.test(token) && token.length === 1) lastStop = cursor;
        if (/^[，、,\s]$/u.test(token)) lastWord = cursor;
    }
    emit(cursor);
    // Splitting a long utterance must never repeat a knock or a vocal lead-in.
    for (const row of rows.slice(1)) {
        delete row.leadCue;
        delete row.ambience;
        delete row.sounds;
    }
    if (line.sounds?.length && rows.length > 1) {
        rows[0].sounds = [];
        delete rows[0].ambience;
        for (const event of line.sounds) {
            const target = event.anchor && rows.find(r => r.text.includes(event.anchor)) || rows[0];
            (target.sounds ??= []).push(event);
        }
    }
    return rows;
}
