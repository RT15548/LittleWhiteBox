import { readableLines } from './agent/dialogue.js';
import { findRange, viewportDistance } from './anchor.js';
import { speechSource } from './script.js';

let last;
const readable = /[\p{L}\p{N}]/u;

// The projection keeps original UTF-16 offsets even around omitted blocks.
// Search both lines and their offsets: some chats have no line breaks at all.
function lowerBound(values, start, offset) {
    let low = 0, high = values.length;
    while (low < high) {
        const mid = (low + high) >>> 1;
        if (offset(values[mid]) < start) low = mid + 1;
        else high = mid;
    }
    return low;
}

export function gapCharacters(source, previous, next, skipRanges) {
    if (previous.end >= next.start || !Number.isInteger(previous.end) || !Number.isInteger(next.start)) return 0;
    const rules = JSON.stringify(skipRanges);
    if (!last || last.source !== source || last.rules !== rules) {
        last = { source, rules, lines: readableLines(source, skipRanges) };
    }
    const { lines } = last;
    const first = lowerBound(lines, previous.end, line => line.offsets.at(-1));
    let count = 0;
    for (let j = first; j < lines.length; j++) {
        const { text, offsets } = lines[j];
        const start = j === first ? lowerBound(offsets, previous.end, value => value) : 0;
        for (let i = start; i < offsets.length; i++) {
            if (offsets[i] >= next.start) return count;
            const code = text.codePointAt(i);
            if ((code >= 0x4e00 && code <= 0x9fff) || readable.test(String.fromCodePoint(code))) count++;
            if (code > 0xffff) i++;
        }
    }
    return count;
}

// Pure clock used for both viewport tracking and front ends without text
// ranges. A positive distance is a hard gate, even if the clock has expired.
export function readingClock(chars, prefs, now, distance) {
    const speed = Math.min(3000, Math.max(60, Number(prefs.readingSpeed) || 480));
    const gap = chars < 8 ? 0 : chars * 60000 / speed;
    const settle = Math.max(0, Math.min(10, Number(prefs.readingDelay ?? 2))) * 1000;
    const startDistance = Math.max(100, distance || 0);
    let visibleAt = now, outside = false, wasOutside = false;
    return (time, pixels) => {
        if (pixels == null) return gap ? Math.max(0, 1 - (time - now) / gap) : 0;
        if (pixels > 0) {
            wasOutside = outside = true;
            return Math.min(1, 0.22 + 0.78 * pixels / startDistance);
        }
        if (outside) {
            visibleAt = time;
            outside = false;
        }
        if (!wasOutside && !gap) return 0;
        const duration = wasOutside ? settle : gap;
        return duration ? (wasOutside ? 0.22 : 1) * Math.max(0, 1 - (time - visibleAt) / duration) : 0;
    };
}

export function readingPause(current, previous, next) {
    const prefs = current.config.studio || {};
    if (prefs.pacing === 'continuous') return null;
    if (prefs.pacing === 'manual') return previous ? () => null : null;
    const source = speechSource(current.message.mes);
    const skipIntro = !previous && (prefs.mode === 'script' || prefs.includeNarration || current.config.readRangesEnabled && prefs.mode === 'local');
    const chars = skipIntro ? 0 : gapCharacters(source, previous || { end: 0 }, next, current.config.skipRanges);
    const range = prefs.followViewport === false ? null : findRange(current.messageId, next, source);
    const clock = readingClock(chars, prefs, performance.now(), viewportDistance(range));
    return () => clock(performance.now(), viewportDistance(range));
}
