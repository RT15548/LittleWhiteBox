import type { Symbol } from '../../../domains/crypto-trading/types.js';
import { gateGet, gateName } from './gate.js';

export const MINUTE = 60_000;
export const HOUR = MINUTE * 60;
const POINTS = 10_000;
export const firstFundingTime = (now: number) => Math.ceil(now / 1000) * 1000 - 180 * 24 * HOUR + 1000;
export type MarkBar = { at: number; end: number; open: string; high: string; low: string; close: string };
export async function gateFunding(symbol: Symbol, start: number, until: number, signal?: AbortSignal) {
    const funding = new Map<number, string>(), from = Math.floor(start / 1000);
    let to = Math.floor(until / 1000) + 1;
    while (from < to) {
        const rows = await gateGet('funding_rate', { contract: gateName(symbol), from: String(from), to: String(to), limit: '1000' }, signal) as { t: number; r: string }[];
        if (!Array.isArray(rows)) { throw new Error('trade_protocol'); }
        for (const r of rows) {
            if (!Number.isSafeInteger(r.t) || typeof r.r !== 'string') { throw new Error('trade_protocol'); }
            const at = r.t * 1000;
            if (at > start && at <= until) { funding.set(at, r.r); }
        }
        if (rows.length < 1000) { break; }
        const oldest = Math.min(...rows.map(r => r.t));
        if (oldest >= to) { throw new Error('trade_protocol'); }
        to = oldest;
    }
    return [...funding].sort(([a], [b]) => a - b);
}
async function readBars(symbol: Symbol, from: number, end: number, width: number, signal?: AbortSignal) {
    const bars: MarkBar[] = [];
    for (let cursor = from; cursor < end; ) {
        const next = Math.min(end, cursor + 1000 * width);
        const rows = await gateGet('candlesticks', { contract: 'mark_' + gateName(symbol), interval: width === MINUTE ? '1m' : '1h',
            from: String(cursor / 1000), to: String(next / 1000) }, signal) as { t: number; o: string; h: string; l: string; c: string }[];
        if (!Array.isArray(rows)) { throw new Error('trade_protocol'); }
        for (const r of rows) {
            const at = r.t * 1000;
            if (!Number.isSafeInteger(at) || at % width || ![r.o, r.h, r.l, r.c].every(p => Number(p) > 0)) { throw new Error('trade_protocol'); }
            if (at >= cursor && at + width <= next) { bars.push({ at, end: at + width, open: r.o, high: r.h, low: r.l, close: r.c }); }
        }
        cursor = next;
    }
    return bars;
}
// Gate serves the most recent 10,000 bars per interval. Never query an expired range or splice a partial hour into minute evidence.
export async function gateMarkHistory(symbol: Symbol, from: number, end: number, now: number, signal?: AbortSignal) {
    const earliest = (width: number) => (Math.ceil(now / width) - POINTS + 1) * width;
    if (from >= earliest(MINUTE)) { return readBars(symbol, from, end, MINUTE, signal); }
    const cut = Math.ceil(earliest(MINUTE) / HOUR) * HOUR;
    const coarse = await readBars(symbol, Math.max(Math.floor(from / HOUR) * HOUR, earliest(HOUR)),
        Math.min(cut, Math.floor(end / HOUR) * HOUR), HOUR, signal);
    return coarse.concat(await readBars(symbol, cut, end, MINUTE, signal));
}
