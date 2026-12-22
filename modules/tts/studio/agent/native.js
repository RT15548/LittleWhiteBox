import { directivePattern, lyric, parseScript } from '../script.js';
import { createMessageVoiceRegex, replaceMessageVoiceMarkers } from '../../tts-message-markup.js';
import { quotationSpans } from '../../../../shared/quotation-spans.js';

// Project before sending text. Only a local parser can assign explicit voices.
// Bare directives end at the next line; <vic> can deliberately span lines.
export function explicitSpeech(source, mask, characters) {
    if (!directivePattern().test(source) && !createMessageVoiceRegex().test(source) && !source.includes('#')) return [];
    const visible = source.split('').map((unit, i) => mask[i] && unit !== '\n' ? '\x00' : unit).join('');
    const rows = [];
    function collect(start, end) {
        const text = visible.slice(start, end);
        if (!directivePattern().test(text) && !createMessageVoiceRegex().test(text) && !text.includes('#')) return;
        const parsed = parseScript(text, { studio: { mode: 'local' } }, characters);
        for (const line of parsed) {
            if (!line.explicit) continue;
            rows.push({ ...line, type: '话语', start: start + line.start, end: start + line.end });
        }
        for (const match of text.matchAll(createMessageVoiceRegex())) {
            const from = start + match.index, to = from + match[0].length;
            if (parsed.some(row => row.explicit && start + row.start < to && start + row.end > from)) continue;
            const owner = parsed.find(row => row.start >= match.index && start + row.end <= to);
            replaceMessageVoiceMarkers(match[0], (body, emotion) => {
                const words = body.replaceAll('\x00', '').trim();
                if (lyric(words)) rows.push({ type: '话语', start: from, end: to, text: words, emotion, speaker: owner?.speaker || '' });
                return body;
            });
        }
    }
    const quotes = quotationSpans(visible);
    let inside = false, start = 0, next = 0;
    for (const match of visible.matchAll(/<\/?vic\s*>|\n/gi)) {
        if (match[0] !== '\n') inside = !match[0].startsWith('</');
        else if (!inside) {
            while (quotes[next]?.end <= match.index) next++;
            if (quotes[next]?.start < match.index) continue;
            const line = visible.slice(start, match.index);
            if (directivePattern().test(line) && !lyric(line)) continue;
            collect(start, match.index);
            start = match.index + 1;
        }
    }
    collect(start, visible.length);
    return rows.sort((a, b) => a.start - b.start);
}
