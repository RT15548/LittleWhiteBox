import { amount } from './money.js';
import { crossAccount, crossPositions } from './margin.js';
import type { Event, Marks, Order, Position, Side, Stops, Symbol, TradingState, Trigger } from './types.js';

export function validateStops(stops: Stops, side?: Side, price?: bigint) {
    if (!stops || typeof stops !== 'object' || Array.isArray(stops)) { throw new Error('trade_stops'); }
    for (const [kind, value] of Object.entries(stops)) {
        if (!['stopLoss', 'takeProfit'].includes(kind) || typeof value !== 'string' || !/^[1-9]\d*$/.test(value)
            || (side && price !== undefined && ((kind === 'takeProfit') === (side === 'buy') ? amount(value) <= price : amount(value) >= price))) {
            throw new Error('trade_stops');
        }
    }
}
export function touched(p: Position, low: bigint, high = low): Trigger | undefined {
    const { stopLoss, takeProfit } = p.stops ?? {};
    if (stopLoss && (p.side === 'buy' ? low <= amount(stopLoss) : high >= amount(stopLoss))) { return 'stopLoss'; }
    if (takeProfit && (p.side === 'buy' ? high >= amount(takeProfit) : low <= amount(takeProfit))) { return 'takeProfit'; }
}
export function cancelFor(state: TradingState, id: string, at: number, filter: (o: Order) => boolean): Event[] {
    return state.orders.filter(o => o.market === 'futures' && filter(o)).map(o => ({
        kind: 'cancel', orderId: o.id, at, id: id + ':cancel:' + o.id, reason: 'risk',
    }));
}
export function closeOrder(p: Position, at: number, id: string, price: string, reason: NonNullable<Order['reason']>): Order {
    return { id, at, market: 'futures', mode: p.mode, symbol: p.symbol, side: p.side === 'buy' ? 'sell' : 'buy',
        intent: 'close', type: 'market', price, quantity: p.quantity.toString(), leverage: p.leverage, reason };
}
export function protect(state: TradingState, p: Position, reason: Trigger, at: number, offlinePrice?: bigint): Event[] {
    const id = 'protect:' + p.symbol + ':' + at;
    const events = cancelFor(state, id, at, o => o.symbol === p.symbol);
    events.push({ kind: 'trigger', symbol: p.symbol, at, id, reason });
    if (offlinePrice !== undefined) {
        const order = closeOrder(p, at, id + ':exit', offlinePrice.toString(), reason);
        order.offline = true;
        events.push({ kind: 'order', id: order.id, at, order },
            { kind: 'fill', id: id + ':fill', at, orderId: order.id, quantity: order.quantity, price: order.price, maker: false });
    }
    return events;
}
export function crossRisk(state: TradingState, marks: Marks, at: number, offline: boolean, shield = 0n): Event[] {
    const pool = crossAccount({ ...state, futuresUsdt: state.futuresUsdt - shield }, marks);
    if (!pool.risk && (pool.free >= 0n || !pool.frozen)) { return []; }
    const id = 'clear:' + at;
    const events = cancelFor(state, id, at, o => o.intent === 'open');
    if (pool.equity <= pool.required && crossPositions(state).length) {
        const prices: Partial<Record<Symbol, string>> = {};
        for (const p of crossPositions(state)) { prices[p.symbol] = marks[p.symbol]!.toString(); }
        events.push({ kind: 'clear', id, at, prices, offline, shield: shield.toString() });
    }
    return events;
}
