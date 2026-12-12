import { amount, max, min, mul, UNIT } from './money.js';
import { available, openingCost, project, reserve } from './ledger.js';
import { crossAccount } from './margin.js';
import { CONTRACTS, contractLimit, RULES } from './rules.js';
import type { Book, Event, Marks, Order, Specification, TradingData, TradingState, Trade, Symbol, Market } from './types.js';

export function validateOrder(data: TradingData, order: Order, spec: Specification, book: Book, now: number, marks: Marks = {}): void {
    const state = project(data), free = available(state), position = state.positions[order.symbol];
    const price = amount(order.price), q = amount(order.quantity);
    const step = amount(order.type === 'market' ? spec.marketStep : spec.step);
    if (book.symbol !== order.symbol || book.market !== order.market || now - book.at > RULES.quoteLifetime || !book.asks.length || !book.bids.length) { throw new Error('trade_stale'); }
    if (q <= 0n || q % step || q < amount(order.type === 'market' ? spec.marketMinQty : spec.minQty) || price <= 0n || (order.type === 'limit' && price % amount(spec.tick))) { throw new Error('trade_amount'); }
    if (q > amount(order.type === 'market' ? spec.marketMaxQty : spec.maxQty)
        || (order.type === 'limit' && (price < amount(spec.minPrice) || (spec.maxPrice !== undefined && price > amount(spec.maxPrice))))) { throw new Error('trade_amount'); }
    if (!(order.market === 'futures' && order.intent === 'close') && mul(price, q) < amount(spec.minNotional)) { throw new Error('trade_minimum'); }
    const held = reserve({ ...order, remaining: q });
    if (order.market === 'spot') {
        if (held > (order.side === 'buy' ? free.usdt : free.assets[order.symbol])) { throw new Error('trade_balance'); }
    } else if (order.intent === 'open') {
        if (!Number.isInteger(order.leverage) || order.leverage < 1 || order.leverage > CONTRACTS[order.symbol].maxLeverage) { throw new Error('trade_leverage'); }
        if (!order.mode || position && (position.trigger || position.mode !== order.mode || position.side !== order.side || position.leverage !== order.leverage)) { throw new Error('trade_direction'); }
        const pending = state.orders.filter(o => o.symbol === order.symbol && o.market === 'futures' && o.intent === 'open');
        if (pending.some(o => o.mode !== order.mode || o.side !== order.side || o.leverage !== order.leverage)) { throw new Error('trade_direction'); }
        const reference = max(price, amount(book.asks[0][0]));
        const notional = mul(position?.quantity ?? 0n, reference) + pending.reduce((sum, o) => sum + mul(max(amount(o.price), reference), o.remaining), 0n) + mul(reference, q);
        if (notional > contractLimit(order.symbol)) { throw new Error('trade_limit'); }
        const pool = crossAccount(state, marks);
        if (held > (order.mode === 'cross' ? pool.free : pool.transferable)) { throw new Error('trade_balance'); }
    } else if (!position || position.mode !== order.mode || position.side === order.side || q > free.closable[order.symbol]) { throw new Error('trade_position'); }
}

/** Consumes a local copy of a book; caller commits it only with the resulting order. */
export function executeOrder(data: TradingData, order: Order, book: Book, spec: Specification, marginBudget?: bigint, marks: Marks = {}): Event[] {
    const events: Event[] = [{ kind: 'order', id: order.id, at: order.at, order }];
    const levels = order.side === 'buy' ? book.asks : book.bids;
    let remaining = amount(order.quantity), fillIndex = 0, filledMargin = 0n;
    for (const level of levels) {
        if (!remaining) { break; }
        const price = amount(level[0]);
        if (order.type === 'limit' && (order.side === 'buy' ? price > amount(order.price) : price < amount(order.price))) { break; }
        let q = min(remaining, amount(level[1]));
        if (!q) { continue; }
        const current = project({ ...data, events: [...data.events, ...events] });
        // Market orders reserve an estimate; real execution must still fit the available funds.
        if (order.market === 'spot' && order.side === 'buy') {
            const otherReserved = current.spotUsdt - available(current).usdt - reserve(current.orders.find(o => o.id === order.id)!);
            q = min(q, (current.spotUsdt - otherReserved) * UNIT / price);
        } else if (order.market === 'futures' && order.intent === 'open') {
            const pool = crossAccount({ ...current, orders: current.orders.filter(o => o.id !== order.id) }, marks);
            const budget = order.mode === 'cross' ? pool.free : pool.transferable;
            const step = amount(order.type === 'market' ? spec.marketStep : spec.step);
            q = affordableLots(q, step, budget, price, order.leverage);
            const capacity = contractLimit(order.symbol) * UNIT / price - (current.positions[order.symbol]?.quantity ?? 0n)
                - current.orders.filter(o => o.id !== order.id && o.symbol === order.symbol && o.market === 'futures' && o.intent === 'open').reduce((sum, o) => sum + o.remaining, 0n);
            q = min(q, capacity > 0n ? capacity : 0n);
        }
        const step = amount(order.type === 'market' ? spec.marketStep : spec.step);
        q = q / step * step;
        if (!q) { break; }
        if (marginBudget !== undefined) { filledMargin += openingCost(mul(q, price), order.leverage, 0n); }
        const fill: Event = { kind: 'fill', id: `${order.id}:fill:${++fillIndex}`, at: order.at, orderId: order.id,
            quantity: q.toString(), price: level[0], maker: false };
        // A closing fill which exceeds its isolated collateral is handled by risk settlement.
        project({ ...data, events: [...data.events, ...events, fill] });
        events.push(fill); level[1] = (amount(level[1]) - q).toString(); remaining -= q;
    }
    if (marginBudget !== undefined) {
        const resting = order.type === 'limit' ? openingCost(mul(remaining, amount(order.price)), order.leverage, 0n) : 0n;
        if (filledMargin + resting > marginBudget) { throw new Error('trade_margin_budget'); }
    }
    if (remaining && order.type === 'market') { events.push({ kind: 'cancel', id: `${order.id}:ioc`, at: order.at, orderId: order.id, reason: 'ioc' }); }
    return events;
}

export function affordableLots(quantity: bigint, step: bigint, budget: bigint, price: bigint, leverage: number): bigint {
    const fits = (lots: bigint) => {
        const notional = mul(lots * step, price);
        return openingCost(notional, leverage, RULES.takerFee) <= budget;
    };
    let lo = 0n, hi = quantity / step;
    if (fits(hi)) { return hi * step; }
    while (lo < hi) {
        const mid = (lo + hi + 1n) / 2n;
        if (fits(mid)) { lo = mid; } else { hi = mid - 1n; }
    }
    return lo * step;
}

/** Session-only queue. Observed cancels do not move our virtual order forward. */
export class MakerQueue {
    private ahead = new Map<string, { volume: bigint; market: Market; symbol: Symbol; from: number }>();
    private last = new Map<string, bigint>();
    reset(market?: Market, symbol?: Symbol): void {
        for (const [id, entry] of this.ahead) {
            if ((!market || entry.market === market) && (!symbol || entry.symbol === symbol)) { this.ahead.delete(id); }
        }
    }
    restore(state: TradingState, book: Book): void {
        const key = `${book.market}:${book.symbol}`;
        if (!this.last.has(key)) {
            let last = -1n;
            for (const id of state.ids) {
                const parts = id.split(':');
                if (parts[0] === 'trade' && parts[1] === book.market && parts[2] === book.symbol && /^[0-9]+$/.test(parts[3])) {
                    const sequence = BigInt(parts[3]); if (sequence > last) { last = sequence; }
                }
            }
            this.last.set(key, last);
        }
        for (const order of state.orders) {
            if (order.market === book.market && order.symbol === book.symbol && !this.ahead.has(order.id)) { this.queue(order, book); }
        }
    }
    private queue(order: Order, book: Book): void {
        const levels = order.side === 'buy' ? book.bids : book.asks;
        this.ahead.set(order.id, { volume: amount(levels.find(level => level[0] === order.price)?.[1] ?? '0'),
            market: order.market, symbol: order.symbol, from: book.at });
    }
    add(data: TradingData, id: string, book: Book): void {
        const order = project(data).orders.find(o => o.id === id);
        if (!order) { return; }
        this.queue(order, book);
    }
    match(state: TradingState, trade: Trade): Event[] {
        const sequence = BigInt(trade.id);
        const key = `${trade.market}:${trade.symbol}`;
        if (sequence <= (this.last.get(key) ?? -1n)) { return []; }
        this.last.set(key, sequence);
        const orders = state.orders.filter(o => o.symbol === trade.symbol && o.market === trade.market && this.ahead.has(o.id)
            && (o.side === 'buy') === trade.seller && o.at <= trade.at && this.ahead.get(o.id)!.from <= trade.at
            && (o.side === 'buy' ? amount(trade.price) <= amount(o.price) : amount(trade.price) >= amount(o.price)));
        orders.sort((a, b) => a.price === b.price ? a.at - b.at :
            (amount(a.price) < amount(b.price) ? -1 : 1) * (a.side === 'buy' ? -1 : 1));
        const events: Event[] = [];
        let availableVolume = amount(trade.quantity);
        let lastPrice = '';
        for (const order of orders) {
            if (!availableVolume) { break; }
            const ahead = this.ahead.get(order.id)!.volume;
            // Orders at the same price share the external queue; earlier local orders consume first.
            const consume = lastPrice === order.price ? 0n : min(ahead, availableVolume);
            availableVolume -= consume; lastPrice = order.price;
            for (const peer of orders.filter(o => o.price === order.price)) { this.ahead.get(peer.id)!.volume = ahead - consume; }
            const q = min(order.remaining, availableVolume);
            if (!q) { continue; }
            events.push({ kind: 'fill', id: `trade:${trade.market}:${trade.symbol}:${trade.id}:${order.id}`, at: trade.at,
                orderId: order.id, quantity: q.toString(), price: order.price, maker: true });
            availableVolume -= q;
        }
        for (const id of this.ahead.keys()) { if (!state.orders.some(o => o.id === id)) { this.ahead.delete(id); } }
        return events;
    }
}
