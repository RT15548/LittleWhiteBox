import { project, replayEvent, settleFunding } from '../../../domains/crypto-trading/ledger.js';
import { crossAccount, crossPositions, liquidationPrice } from '../../../domains/crypto-trading/margin.js';
import { amount, max, units } from '../../../domains/crypto-trading/money.js';
import { crossRisk, protect, touched } from '../../../domains/crypto-trading/protection.js';
import type { Event, Marks, Symbol, TradingData } from '../../../domains/crypto-trading/types.js';
import type { MarkBar } from '../market/gate-history.js';
import type { RecoveryHistory } from './recovery.js';

export type Sample = { at: number; marks: Marks; next: Partial<Record<Symbol, number>> };
export type History = { symbol: Symbol; history: RecoveryHistory };
type Frame = Omit<Sample, 'next'> & { bars: Partial<Record<Symbol, MarkBar>>; charges: Event[]; live: boolean };

// A portfolio is priced at common boundaries; never combine unrelated candle extremes.
export function replayCross(data: TradingData, rows: History[], samples: Sample[]): Event[] {
    const state = project(data), positions = crossPositions(state);
    const frames = new Map<number, Frame>();
    const start = Math.max(...positions.map(p => Math.max(p.openedAt, state.checks[p.symbol]?.at ?? 0)));
    const changes: { at: number; amount: bigint }[] = [];
    let previous = 0n;
    project(data, (event, current) => {
        if (event.at > start && current.futuresUsdt !== previous) {
            changes.push({ at: event.at, amount: current.futuresUsdt - previous });
        }
        previous = current.futuresUsdt;
    });
    const frame = (at: number) => {
        let item = frames.get(at);
        if (!item) { item = { at, marks: {}, bars: {}, charges: [], live: false }; frames.set(at, item); }
        return item;
    };
    for (const { symbol, history } of rows) {
        for (const bar of history.bars) {
            if (bar.at < start) { continue; }
            frame(bar.at).marks[symbol] = units(bar.open);
            const end = frame(bar.end - 1);
            end.marks[symbol] = units(bar.close); end.bars[symbol] = bar;
        }
        for (const f of history.funding) {
            const at = f.fundingTime;
            if (at <= start) { continue; }
            const entry = frame(at);
            entry.marks[symbol] = units(f.markPrice);
            entry.charges.push({ kind: 'funding', symbol, id: 'funding:' + symbol + ':' + Math.floor(at / 1000),
                at, price: units(f.markPrice).toString(), rate: units(f.fundingRate).toString(), freeDebit: '0' });
        }
    }
    const events: Event[] = [];
    const append = (e: Event) => { replayEvent(state, e); events.push(e); };
    for (const sample of samples) {
        const entry = frame(sample.at); entry.live = true; entry.marks = sample.marks;
    }
    for (const f of [...frames.values()].sort((a, b) => a.at - b.at)) {
        const active = crossPositions(state);
        if (!active.length) { break; }
        if (f.at < start) { continue; }
        for (const e of f.charges) {
            if (e.kind === 'funding' && state.positions[e.symbol] && !state.ids.has(e.id)) {
                append(settleFunding(state, e, 0n));
            }
        }
        if (active.some(p => !f.marks[p.symbol])) { continue; }
        const shield = max(0n, changes.reduce((n, c) => c.at > f.at ? n + c.amount : n, 0n));
        const p = active[0], b = f.bars[p.symbol];
        if (active.length === 1 && b && !f.live) {
            const adverse = units(p.side === 'buy' ? b.low : b.high);
            const pool = crossAccount(state, { [p.symbol]: adverse });
            if (pool.equity - shield <= pool.required) {
                const price = liquidationPrice({ ...p, margin: state.futuresUsdt - shield });
                f.marks[p.symbol] = price > 0n ? price : adverse;
                if (crossAccount(state, f.marks).equity - shield > crossAccount(state, f.marks).required) {
                    f.marks[p.symbol] = adverse;
                }
            }
        }
        crossRisk(state, f.marks, f.at, !f.live, shield).forEach(append);
        for (const pos of crossPositions(state)) {
            if (!pos.stops) { continue; }
            const bar = f.bars[pos.symbol], price = f.marks[pos.symbol]!;
            const reason = bar ? touched(pos, units(bar.low), units(bar.high)) : touched(pos, price);
            if (!reason) { continue; }
            if (f.live) {
                protect(state, pos, reason, f.at).forEach(append);
                continue;
            }
            const exit = bar ? amount(pos.stops[reason]!) : price;
            // Earlier exits can exhaust the pool. Only the last contract can be priced at
            // its own trigger without mixing intrabar prices across contracts.
            if (exit !== price && crossPositions(state).length === 1) {
                crossRisk(state, { [pos.symbol]: exit }, f.at, true, shield).forEach(append);
                if (!state.positions[pos.symbol]) { break; }
            }
            protect(state, pos, reason, f.at, exit).forEach(append);
            crossRisk(state, f.marks, f.at, true, shield).forEach(append);
            if (!crossPositions(state).length) { break; }
        }
    }
    return events;
}
