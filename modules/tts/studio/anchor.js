import { lyric } from './script.js';
import { readableLines } from './agent/dialogue.js';
import { quotationSpans } from '../../../shared/quotation-spans.js';

const compact = value => lyric(value).replace(/\s/g, '');

// Anchor the spoken segment to the original rendered text, never to the
// translation. A Range leaves Tavern's message, Markdown and listeners alone.
function scan(messageId) {
    const doc = globalThis.document;
    if (!doc?.createRange || !doc.createTreeWalker) return null;
    const content = doc.querySelector('.mes[mesid="' + messageId + '"] .mes_text');
    if (!content) return null;
    const walker = doc.createTreeWalker(content, 4); // SHOW_TEXT
    const runs = [];
    let text = '';
    while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.parentElement || node.parentElement.closest(
            'pre,code,.xb-tts-tag,script,style,details:not([open]),[hidden],[aria-hidden="true"],.mes_reasoning')) continue;
        const part = node.data.replace(/\s/g, '');
        if (!part) continue;
        runs.push({ start: text.length, node });
        text += part;
    }
    return { runs, text, doc };
}

export function findRange(messageId, line, source, cache = {}) {
    const data = cache.data ??= scan(messageId);
    if (!data) return null;
    const { runs, text, doc } = data;
    const raw = source.slice(line.start, line.end);
    const candidates = [line.originalText, !line.edited && !line.originalText && line.text, raw].filter(Boolean).map(compact);
    let before;
    for (const target of new Set(candidates)) {
        if (!target) continue;
        const first = text.indexOf(target);
        if (first < 0) continue;
        const readable = cache.readable ??= readableLines(source).map(r => compact(r.text)).join('');
        if (readable.split(target).length !== text.split(target).length) continue;
        const repeated = text.indexOf(target, first + target.length) >= 0;
        if (repeated) before ??= readableLines(source.slice(0, line.start)).map(r => compact(r.text)).join('');
        const ordinal = repeated ? before.split(target).length - 1 : 0;
        let at = -1;
        for (let i = 0; i <= ordinal; i++) {
            at = text.indexOf(target, at < 0 ? 0 : at + target.length);
            if (at < 0) break;
        }
        if (at < 0) continue;
        const offset = index => {
            const run = runs.findLast(r => r.start <= index);
            let pos = run.start;
            for (let i = 0; i < run.node.length; i++) {
                if (!/\s/.test(run.node.data[i]) && pos++ === index) return [run.node, i];
            }
        };
        let last = at + target.length - 1;
        if (cache.afterQuote) {
            // The closing mark may be in a separate Markdown text node.
            const ends = cache.ends ??= new Set(quotationSpans(text).map(span => span.end - 1));
            if (ends.has(last + 1)) last++;
        }
        const [endNode, end] = offset(last);
        const range = doc.createRange();
        range.setStart(...offset(at));
        range.setEnd(endNode, end + 1);
        return range;
    }
    return null;
}

// Only the visible chat area counts. A mobile keyboard or fixed send form
// can obscure the last lines even when the page itself is fully visible.
export function viewportDistance(range) {
    if (!range?.startContainer.isConnected || range.collapsed || !range.getBoundingClientRect) return null;
    const rect = range.getBoundingClientRect();
    if (!rect.height || !rect.width) return null;
    const vv = globalThis.visualViewport;
    const top = vv?.offsetTop || 0;
    const chat = document.querySelector('#chat')?.getBoundingClientRect();
    let bottom = top + (vv?.height || globalThis.innerHeight);
    if (chat?.height) bottom = Math.min(bottom, chat.bottom);
    for (const el of [document.querySelector('#send_form'), document.querySelector('#xb-tts-bottom')?.shadowRoot?.querySelector('.docked')]) {
        const bounds = el?.getBoundingClientRect();
        if (bounds?.height && bounds.top > top) bottom = Math.min(bottom, bounds.top);
    }
    const visibleTop = Math.max(top, chat?.top || top);
    const height = bottom - visibleTop;
    if (!(height > 0)) return null;
    // Extremely long dialogue can span a screen. Require its first lines,
    // not the final pixel of a paragraph longer than the viewport.
    if (rect.bottom <= visibleTop) return visibleTop - rect.bottom + 1;
    return Math.max(0, Math.min(rect.bottom, rect.top + height * 0.45) - bottom);
}
