import { protect, touched } from '../../../domains/crypto-trading/protection.js';
import { amount, max, units } from '../../../domains/crypto-trading/money.js';
import { applyFunding, atRisk, available, liquidationPrice, project, replayEvent, settleFunding } from '../../../domains/crypto-trading/ledger.js';
import type { Event, Position, TradingData, Symbol } from '../../../domains/crypto-trading/types.js';
import { gateContract } from '../market/gate.js';
import { gateFunding, gateMarkHistory, firstFundingTime, MINUTE as minute, HOUR as hour, type MarkBar } from '../market/gate-history.js';

type Funding = { fundingTime: number; fundingRate: string; markPrice: string };
export type RecoveryHistory = { start: number; funding: Funding[]; bars: MarkBar[]; missing?: boolean };
export type RiskMark = { price: string; at: number; next: number; bid?: string; ask?: string };
const fundingPeriod = (at: number) => Math.floor(at / 1000);

export async function loadRecoveryHistory(data: TradingData, symbol: Symbol, until: number, signal?: AbortSignal,
    expectedFunding = 0, nextFunding = 0): Promise<RecoveryHistory> {
    const initial = project(data);
    expectedFunding ||= initial.checks[symbol]?.nextFunding ?? 0;
    const start = Math.max(initial.positions[symbol]?.openedAt ?? until, initial.checks[symbol]?.at ?? 0);
    const funding: Funding[] = [];
    const bars: MarkBar[] = [];
    if (!initial.positions[symbol] || (until - start < 2000 && !(expectedFunding > start && expectedFunding <= until))) { return { start, funding, bars }; }
    const now = Date.now(), rateStart = Math.max(start, firstFundingTime(now));
    let missing = rateStart > start;
    const published = new Map(await gateFunding(symbol, rateStart, until, signal));
    const requireFunding = (at: number) => {
        if (at > rateStart && at <= until && !published.has(at)) { throw new Error('trade_funding_pending'); }
    };
    requireFunding(expectedFunding);
    if (nextFunding > until && until - start >= hour && nextFunding > expectedFunding) {
        const contract = await gateContract(symbol, signal);
        const interval = Number(contract.funding_interval) * 1000;
        if (!Number.isSafeInteger(interval) || interval <= 0) { throw new Error('trade_protocol'); }
        const since = Math.max(rateStart, Number(contract.config_change_time) * 1000);
        for (let at = nextFunding - interval; at > since; at -= interval) { requireFunding(at); }
    }
    const firstFull = Math.ceil(start / minute) * minute, end = Math.floor(until / minute) * minute;
    const referenceEnd = (at: number) => Math.floor(at / minute) * minute;
    const from = published.size ? Math.min(firstFull, referenceEnd(published.keys().next().value!) - minute) : firstFull;
    const candles = (await gateMarkHistory(symbol, from, end, now, signal)).sort((a, b) => a.at - b.at);
    const closes = new Map(candles.map(c => [c.end, c.close]));
    for (const [at, rate] of published) {
        // A closed hour ending at the same instant has the same closing mark as its final minute.
        const price = closes.get(referenceEnd(at));
        if (price === undefined) {
            if (until - at < minute) { throw new Error('trade_funding_pending'); }
            missing = true; continue;
        }
        funding.push({ fundingTime: at, fundingRate: rate, markPrice: price });
    }
    let cursor = firstFull;
    for (const c of candles) {
        if (c.at < firstFull || c.at < cursor) { continue; }
        if (c.at > cursor) { missing = true; }
        bars.push(c); cursor = c.end;
    }
    missing ||= cursor < end;
    return { start, funding, bars, missing };
}

export function markLiquidation(symbol: Symbol, position: Position, mark: RiskMark): Extract<Event, { kind: 'liquidate' }> | undefined {
    if (!atRisk(position, amount(mark.price))) { return; }
    const execution = position.side === 'buy' ? mark.bid : mark.ask;
    return { kind: 'liquidate', symbol, id: `risk:${symbol}:${mark.at}`, at: mark.at, price: execution ?? mark.price, offline: execution === undefined };
}

// For a past fee, exclude money that became available afterwards. The largest
// suffix gain also excludes withdrawn-and-redeposited funds. Scan the journal
// once; funding instants are visited in chronological order.
function fundingProjection(data: TradingData, first: number) {
    let previous = 0n;
    const changes: { at: number; delta: bigint; excluded: bigint }[] = [];
    const state = project(data, (event, current) => {
        if (event.kind === 'check') { return; }
        const free = available(current).futures;
        if (event.at >= first && free !== previous) { changes.push({ at: event.at, delta: free - previous, excluded: 0n }); }
        previous = free;
    });
    changes.sort((a, b) => a.at - b.at);
    let suffix = 0n, peak = 0n, index = 0;
    for (let i = changes.length - 1; i >= 0; i--) {
        suffix += changes[i].delta; peak = max(peak, suffix); changes[i].excluded = peak;
    }
    return { state, excluded(at: number) {
        while (index < changes.length && changes[index].at < at) { index++; }
        return changes[index]?.excluded ?? 0n;
    } };
}

export function applyRecoveryHistory(data: TradingData, symbol: Symbol, target: RiskMark,
    history: RecoveryHistory, observed: readonly RiskMark[] = [], gap = false): Event[] {
    const until = target.at;
    const { funding, bars } = history, events: Event[] = [];
    const funds = funding.length ? fundingProjection(data, history.start) : undefined;
    const state = funds?.state ?? project(data), position = state.positions[symbol];
    if (!position || (state.checks[symbol]?.at ?? 0) >= until) { return events; }
    const start = Math.max(history.start, state.checks[symbol]?.at ?? 0, position.openedAt);
    let checked = start;
    const candidates = [...funding.map(f => ({ at: Number(f.fundingTime), funding: f, candle: null as MarkBar | null, mark: null as RiskMark | null })),
        ...bars.filter(c => c.end <= until).map(c => ({ at: c.end - 1, funding: null, candle: c, mark: null as RiskMark | null })),
        ...observed.filter(m => m.at < until).map(m => ({ at: m.at, funding: null, candle: null, mark: m })),
        { at: until, funding: null, candle: null, mark: target }].sort((a, b) => a.at - b.at);
    for (const item of candidates) {
        if (item.at <= start) { continue; }
        let liquidation: Extract<Event, { kind: 'liquidate' }> | undefined;
        if (item.funding) {
            const f = item.funding;
            const id = `funding:${symbol}:${fundingPeriod(item.at)}`, price = units(f.markPrice).toString();
            if (!state.ids.has(id)) {
                const event = settleFunding(state, { kind: 'funding', symbol, id, at: item.at,
                    rate: units(f.fundingRate).toString(), price }, funds!.excluded(item.at));
                applyFunding(state, event); state.ids.add(id); events.push(event);
            }
            liquidation = markLiquidation(symbol, position, { at: item.at, price, next: 0 });
            checked = item.at;
        } else if (item.mark !== null) {
            liquidation = markLiquidation(symbol, position, item.mark);
        } else if (item.candle) {
            const c = item.candle, from = c.at;
            if (from < checked || from < position.openedAt) { continue; }
            const extreme = units(position.side === 'buy' ? c.low : c.high);
            if (atRisk(position, extreme)) {
                const opening = units(c.open);
                const reference = atRisk(position, opening) ? opening : liquidationPrice(position);
                liquidation = { kind: 'liquidate', symbol, id: `offline-risk:${symbol}:${from}`, at: item.at, price: reference.toString(), offline: true };
            }
            checked = item.at;
        }
        if (liquidation) { events.push(liquidation); break; }
        if (position.stops) {
            const c = item.candle;
            const price = c ? units(c.open) : item.mark ? amount(item.mark.price) : units(item.funding!.markPrice);
            const reason = c ? touched(position, units(c.low), units(c.high)) : touched(position, price);
            if (reason) {
                const exit = touched(position, price) === reason ? price : amount(position.stops[reason]!);
                const protection = protect(state, position, reason, item.at, item.mark ? undefined : exit);
                events.push(...protection);
                if (!item.mark) { break; }
                // Live triggers await depth. Funding and liquidation still apply until the exit fills.
                for (const event of protection) { replayEvent(state, event); }
            }
        }
    }
    events.push({ kind: 'check', symbol, id: `check:${symbol}:${until}`, at: until, price: target.price, nextFunding: target.next, ...(gap ? { gap } : {}) });
    return events;
}

export async function recoveryEvents(data: TradingData, symbol: Symbol, until: number, currentMark: string, signal?: AbortSignal, expectedFunding = 0): Promise<Event[]> {
    const history = await loadRecoveryHistory(data, symbol, until, signal, expectedFunding);
    if (history.missing) { throw new Error('trade_history_missing'); }
    return applyRecoveryHistory(data, symbol, { at: until, price: currentMark, next: 0 }, history);
}
