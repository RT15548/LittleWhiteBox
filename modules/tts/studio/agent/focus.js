// Offsets always refer to the public projection. Model-visible IDs are local
// to one reply, never a recording key, array index or position in the DOM.
import { quotationSpans } from '../../../../shared/quotation-spans.js';
const dash = /(?:^|(?<=[。！？!?；;]))\s*(?:[—–]{1,2}|-\s+)\s*/gu;
const lead = /(?:(?<![小听据传学解假游])说|问|答|喊|叫|低声道|笑道|回应|开口|低语|心想|暗想|心里想|心声|心道|想到|[她他我你]想)(?:道|着|了句)?/u;
const direct = new RegExp(lead.source + String.raw`\s*[，,]\s*`, 'gu');
const words = /[\p{L}\p{N}]/u;

function span(line, from, to) {
    const { text, offsets } = line;
    while (from < to && /\s/.test(text[from])) from++;
    while (to > from && /\s/.test(text[to - 1])) to--;
    if (from >= to) return;
    return { line, from, to, start: offsets[from], end: offsets[to - 1] + 1 };
}

function candidates(line) {
    const { text } = line;
    const ranges = [];
    function add(from, to, outerFrom = from, outerTo = to, quoted = false) {
        const point = span(line, from, to);
        if (!point || !words.test(text.slice(from, to))) return;
        ranges.push({ ...point, outerFrom, outerTo, quoted });
    }
    for (const { start, end } of quotationSpans(text)) {
        add(start + 1, end - 1, start, end, true);
    }
    function plain(from, to, nextQuote) {
        const part = text.slice(from, to);
        const headers = [...part.matchAll(dash)];
        const endOfProse = headers[0]?.index ?? part.length;
        const stops = [...part.slice(0, endOfProse).matchAll(direct)];
        for (const [i, match] of stops.entries()) {
            const at = match.index + match[0].length;
            const limit = stops[i + 1]?.index ?? endOfProse;
            const stop = part.slice(at, limit).search(/[。！？!?；;]/u);
            add(from + at, from + (stop < 0 ? limit : at + stop + 1));
        }
        for (const [i, header] of headers.entries()) {
            const start = header.index + header[0].length;
            const end = headers[i + 1]?.index ?? part.length;
            // A Markdown list item can be a status field ("- 地点：旧车站").
            if (header[0].includes('-') && /[:：]/u.test(part.slice(start, end))) continue;
            if (nextQuote && start === part.length) nextQuote.outerFrom = from + header.index;
            else add(from + start, from + end, from + header.index, from + end);
        }
    }
    let cursor = 0;
    for (const point of ranges.slice()) {
        plain(cursor, point.outerFrom, point);
        cursor = point.outerTo;
    }
    plain(cursor, text.length);
    return ranges.sort((a, b) => a.from - b.from);
}
// Only unquoted guesses can be narrowed. Both anchors must be unique
// inside this one candidate, not across the message.
export function speechBounds(point, item) {
    const { startAt, endBefore } = item;
    if (startAt == null && endBefore == null) return point;
    if (point.quoted) return;
    const { line, from, to } = point;
    const text = line.text.slice(from, to);
    function anchor(phrase, fallback) {
        if (phrase == null) return fallback;
        if (typeof phrase !== 'string' || !phrase.trim()) return -1;
        const at = text.indexOf(phrase);
        return at === text.lastIndexOf(phrase) ? at : -1;
    }
    const start = anchor(startAt, 0), end = anchor(endBefore, text.length);
    if (start < 0 || end <= start || !words.test(text.slice(start, end))) return;
    const range = span(line, from + start, from + end);
    return { ...point, ...range, outerFrom: start ? range.from : point.outerFrom, outerTo: range.to };
}

export function focusPoints(lines, target) {
    const points = lines.flatMap(candidates);
    // A manually retried extra may be a plain, unquoted sentence. Promote it
    // to a required mark instead of treating a repeated omission as narration.
    if (target && !points.some(p => p.start >= target.start && p.end <= target.end)) {
        const line = lines.find(l => l.offsets.includes(target.start) && l.offsets.includes(target.end - 1));
        if (!line) throw new Error('找不到待补充的原文，请重新准备台词');
        const from = line.offsets.indexOf(target.start), to = line.offsets.indexOf(target.end - 1) + 1;
        points.push({ line, from, to, start: target.start, end: target.end });
    }
    return points.map((point, i) => ({ ...point, id: i + 1 }));
}

const escapeMarkers = text => text.replace(/【(\/?)配(\d+)】/g, '〔$1配$2〕');

export function markedPassage(lines, points, missing) {
    const offsets = new Map();
    let cursor = 0;
    for (const line of lines) {
        offsets.set(line, cursor);
        cursor += line.text.length + 1;
    }
    const body = escapeMarkers(lines.map(line => line.text).join('\n'));
    const targets = new Set(missing?.map(issue => issue.id));
    const marks = points.filter(p => !missing || targets.has(p.id)).sort((a, b) => a.start - b.start);
    // A whole 3000-character reply can be a single paragraph. For a repair,
    // bound both sides of each missing utterance, merging nearby windows.
    const context = 240;
    const around = (from, to, left, right) => {
        if (!missing || to - from <= left + right) return body.slice(from, to);
        const head = from + left, tail = to - right;
        const high = /[\uD800-\uDBFF]/;
        return body.slice(from, head + Number(high.test(body[head - 1]))) + '\n…\n' +
            body.slice(tail - Number(high.test(body[tail - 1])), to);
    };
    let text = '';
    cursor = 0;
    for (const p of marks) {
        const base = offsets.get(p.line);
        text += around(cursor, base + p.from, cursor ? context : 0, context) +
            '【配' + p.id + '】' + body.slice(base + p.from, base + p.to) + '【/配' + p.id + '】';
        cursor = base + p.to;
    }
    return text + around(cursor, body.length, context, 0);
}

// Optional observations outside the marked dialogue must name an unambiguous
// public span. Never use the first occurrence of a repeated short answer.
export function locateExtra(lines, item) {
    const text = item?.text;
    if (typeof text !== 'string' || !text.trim()) return;
    let found;
    for (const line of lines) {
        const index = line.text.indexOf(text);
        if (index < 0) continue;
        if (found || line.text.indexOf(text, index + 1) >= 0) return;
        found = span(line, index, index + text.length);
    }
    return found;
}

export function narrationBetween(lines, occupied, target) {
    const gaps = [];
    for (const line of lines) {
        let cursor = 0;
        if (target && (line.offsets.at(-1) < target.start || line.offsets[0] >= target.end)) continue;
        function gap(to) {
            let from = cursor;
            if (target) {
                while (from < to && line.offsets[from] < target.start) from++;
                while (to > from && line.offsets[to - 1] >= target.end) to--;
            }
            const p = span(line, from, to);
            if (p && words.test(line.text.slice(p.from, p.to))) gaps.push(p);
        }
        for (const point of occupied) {
            if (point.line !== line) continue;
            gap(point.outerFrom ?? point.from);
            cursor = point.outerTo ?? point.to;
        }
        gap(line.text.length);
    }
    return gaps;
}
