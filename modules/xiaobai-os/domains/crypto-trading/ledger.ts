import { UNIT, amount, ceilDiv, max, min, mul } from './money.js';
import { validateStops } from './protection.js';
import { crossPositions, pnl, reserve } from './margin.js';
import { CONTRACTS, RULES } from './rules.js';
import { INSTRUMENTS, isSymbol, symbolMap } from './instruments.js';
import type { Event, Receipt, TradingData, TradingState } from './types.js';

export const emptyTrading = (): TradingData => ({ version: 4, events: [] });
export const feeRate = (market: 'spot' | 'futures', maker: boolean) => market === 'spot' ? RULES.spotFee : maker ? RULES.makerFee : RULES.takerFee;
export { atRisk, liquidationPrice, openingCost, pnl, reserve } from './margin.js';
/** Percentage in fixed-point units, relative to the entry notional / leverage of these lots. */
export function returnOnEntryMargin(profit: bigint, basis: bigint, leverage: number): bigint | null {
    return basis > 0n ? profit * 100n * UNIT * BigInt(leverage) / basis : null;
}
function closedResult(realized: bigint, openFee: bigint, closeFee: bigint, funding: bigint, basis: bigint, leverage: number) {
    const net = realized - openFee - closeFee + funding;
    return { pnl: realized.toString(), openFee: openFee.toString(), funding: funding.toString(),
        net: net.toString(), netRoe: returnOnEntryMargin(net, basis, leverage)?.toString() };
}
export function available(state: TradingState) {
    let usdt = state.spotUsdt, futures = state.futuresUsdt;
    for (const payment of state.payments) { if (payment.direction === 'out' && payment.confirmedAt === null) { usdt -= amount(payment.quantity); } }
    const assets = { ...state.assets }, closable = symbolMap(symbol => state.positions[symbol]?.quantity ?? 0n);
    for (const order of state.orders) {
        const held = reserve(order);
        if (order.market === 'spot') { if (order.side === 'buy') { usdt -= held; } else { assets[order.symbol] -= held; } }
        else if (order.intent === 'close') { closable[order.symbol] -= held; }
        else { futures -= held; }
    }
    return { usdt, assets, futures, closable };
}

function settleFill(state: TradingState, event: Extract<Event, { kind: 'fill' }>): void {
    const order = state.orders.find(item => item.id === event.orderId);
    const q = amount(event.quantity), price = amount(event.price);
    if (!order || q <= 0n || q > order.remaining || price <= 0n) { throw new Error('trade_invalid'); }
    const value = mul(q, price), rate = feeRate(order.market, event.maker);
    const feeAsset = order.market === 'spot' && order.side === 'buy' ? INSTRUMENTS[order.symbol].base : 'USDT';
    const fee = mul(feeAsset !== 'USDT' ? q : value, rate);
    const feeQuote = feeAsset !== 'USDT' ? mul(fee, price) : fee;
    const receipt: Receipt = { id: event.id, kind: 'fill', at: event.at, symbol: order.symbol, market: order.market, side: order.side,
        quantity: q.toString(), price: price.toString(), fee: fee.toString(), feeAsset, feeQuote: feeQuote.toString() };
    if (order.market === 'spot') {
        if (order.side === 'buy') { state.spotUsdt -= value; state.assets[order.symbol] += q - fee; }
        else { state.assets[order.symbol] -= q; state.spotUsdt += value - fee; }
    } else if (order.intent === 'open') {
        const old = state.positions[order.symbol];
        if (!order.mode || old && (old.mode !== order.mode || old.side !== order.side || old.leverage !== order.leverage)) { throw new Error('trade_direction'); }
        const margin = order.mode === 'cross' ? 0n : ceilDiv(value, BigInt(order.leverage));
        state.futuresUsdt -= margin + fee;
        state.positions[order.symbol] = { symbol: order.symbol, mode: order.mode, stops: order.stops ?? old?.stops, side: order.side, leverage: order.leverage, quantity: (old?.quantity ?? 0n) + q,
            basis: (old?.basis ?? 0n) + value, margin: (old?.margin ?? 0n) + margin,
            openFees: (old?.openFees ?? 0n) + fee, funding: old?.funding ?? 0n, openedAt: old?.openedAt ?? event.at };
    } else {
        const position = state.positions[order.symbol];
        if (!position || position.side === order.side || q > position.quantity) { throw new Error('trade_position'); }
        const realized = pnl(position, price, q), margin = position.margin * q / position.quantity;
        const openFee = position.openFees * q / position.quantity, funding = position.funding * q / position.quantity;
        if (position.mode === 'isolated' && margin + realized - fee < 0n) { throw new Error('trade_risk'); }
        state.futuresUsdt += margin + realized - fee;
        const closedBasis = position.basis * q / position.quantity;
        receipt.reason = order.reason; receipt.offline = order.offline;
        Object.assign(receipt, closedResult(realized, openFee, fee, funding, closedBasis, position.leverage));
        position.basis -= closedBasis;
        position.margin -= margin; position.openFees -= openFee; position.funding -= funding;
        position.quantity -= q;
        if (!position.quantity) { delete state.positions[order.symbol]; }
    }
    state.fees += feeQuote;
    order.remaining -= q;
    state.orders = state.orders.filter(item => item.remaining > 0n);
    state.receipts.push(receipt);
}

export const emptyTradingState = (): TradingState => ({ spotUsdt: 0n, assets: symbolMap(() => 0n), futuresUsdt: 0n, orders: [], positions: {},
    receipts: [], fees: 0n, checks: {}, ids: new Set(), payments: [] });
export function replayEvent(state: TradingState, event: Event): void {
    if (state.ids.has(event.id)) { throw new Error('trade_duplicate'); }
    state.ids.add(event.id);
    if (event.kind === 'payment') {
        if (state.payments.some(p => p.id === event.transferId && p.direction === event.direction)) { throw new Error('trade_duplicate'); }
        state.payments.push({ id: event.transferId, sender: event.sender, recipient: event.recipient, quantity: event.quantity,
            direction: event.direction, at: event.at, confirmedAt: event.direction === 'in' ? event.at : null });
        if (event.direction === 'in') { state.spotUsdt += amount(event.quantity); }
    } else if (event.kind === 'payment-confirm') {
        const payment = state.payments.find(p => p.id === event.transferId && p.direction === 'out');
        if (!payment || payment.confirmedAt !== null) { throw new Error('trade_invalid'); }
        state.spotUsdt -= amount(payment.quantity); payment.confirmedAt = event.at;
    } else if (event.kind === 'exchange') {
        state.spotUsdt += BigInt(event.coins) * UNIT;
        state.receipts.push({ id: event.id, at: event.at, kind: event.kind, change: (BigInt(event.coins) * UNIT).toString() });
    } else if (event.kind === 'transfer') {
        const q = amount(event.quantity); state.spotUsdt -= q; state.futuresUsdt += q;
        state.receipts.push({ id: event.id, at: event.at, kind: event.kind, change: q.toString() });
    } else if (event.kind === 'order') {
        state.orders.push({ ...event.order, remaining: amount(event.order.quantity) });
    } else if (event.kind === 'cancel') {
        state.orders = state.orders.filter(order => order.id !== event.orderId);
    } else if (event.kind === 'fill') { settleFill(state, event); }
    else if (event.kind === 'clear') {
        const positions = crossPositions(state), shield = amount(event.shield);
        if (!positions.length || shield < 0n) { throw new Error('trade_invalid'); }
        let cash = state.futuresUsdt - shield;
        const rows = positions.map(p => {
            const price = amount(event.prices[p.symbol] ?? '0');
            if (price <= 0n) { throw new Error('trade_invalid'); }
            const realized = pnl(p, price);
            cash += realized;
            return { p, price, realized, charge: mul(mul(p.quantity, price), CONTRACTS[p.symbol].liquidationFee) };
        });
        const total = rows.reduce((n, r) => n + r.charge, 0n);
        let left = min(max(0n, cash), total), weight = total;
        state.futuresUsdt = shield + max(0n, cash) - left;
        state.fees += left;
        for (const { p, price, realized, charge } of rows) {
            const fee = weight ? left * charge / weight : 0n;
            weight -= charge; left -= fee;
            state.receipts.push({ id: event.id + ':' + p.symbol, kind: 'liquidate', symbol: p.symbol, at: event.at,
                market: 'futures', side: p.side, price: price.toString(), quantity: p.quantity.toString(),
                fee: fee.toString(), feeAsset: 'USDT', feeQuote: fee.toString(), offline: event.offline,
                ...closedResult(realized, p.openFees, fee, p.funding, p.basis, p.leverage) });
            delete state.positions[p.symbol];
        }
        state.orders = state.orders.filter(o => o.market !== 'futures' || o.mode !== 'cross');
    } else if (event.kind === 'adjust' || event.kind === 'protect' || event.kind === 'trigger') {
        const p = state.positions[event.symbol];
        if (!p || p.trigger) { throw new Error('trade_position'); }
        if (event.kind === 'adjust') {
            const change = amount(event.change);
            if (!Number.isInteger(event.leverage) || event.leverage < 1 || event.leverage > CONTRACTS[p.symbol].maxLeverage
                || (p.mode === 'cross' ? change !== 0n : p.margin + change <= 0n)) { throw new Error('trade_invalid'); }
            p.leverage = event.leverage; p.margin += change; state.futuresUsdt -= change;
            state.receipts.push({ id: event.id, at: event.at, kind: event.kind, symbol: p.symbol, change: event.change });
        } else if (event.kind === 'protect') {
            p.stops = event.stops;
        } else {
            if (!p.stops?.[event.reason]) { throw new Error('trade_invalid'); }
            p.trigger = event.reason; delete p.stops;
        }
    } else if (event.kind === 'funding') {
        applyFunding(state, event);
    } else if (event.kind === 'liquidate') {
        const p = state.positions[event.symbol];
        if (!p || p.mode !== 'isolated') { throw new Error('trade_position'); }
        const realized = pnl(p, amount(event.price)), equity = max(0n, p.margin + realized);
        const fee = min(equity, mul(mul(p.quantity, amount(event.price)), CONTRACTS[p.symbol].liquidationFee));
        const returned = equity - fee;
        state.futuresUsdt += returned; state.fees += fee;
        state.receipts.push({ id: event.id, kind: event.kind, symbol: event.symbol, at: event.at, market: 'futures', side: p.side,
            price: event.price, quantity: p.quantity.toString(), fee: fee.toString(), feeAsset: 'USDT', feeQuote: fee.toString(),
            ...closedResult(returned - p.margin + fee, p.openFees, fee, p.funding, p.basis, p.leverage), offline: event.offline });
        delete state.positions[event.symbol];
        state.orders = state.orders.filter(order => order.market !== 'futures' || order.symbol !== event.symbol);
    } else if (event.kind === 'check') { state.checks[event.symbol] = { at: event.at, mark: amount(event.price), nextFunding: event.nextFunding ?? 0 }; }
    if (state.spotUsdt < 0n || Object.values(state.assets).some(q => q < 0n) || (state.futuresUsdt < 0n && !crossPositions(state).length)) { throw new Error('trade_balance'); }
}
export function project(data: TradingData, after?: (event: Event, state: TradingState) => void): TradingState {
    const state = emptyTradingState();
    for (const event of data.events) { replayEvent(state, event); after?.(event, state); }
    return state;
}

/** Apply a funding event already selected for the open position. Also used in recovery's in-memory projection. */
type Funding = Extract<Event, { kind: 'funding' }>;
function fundingChange(state: TradingState, event: Omit<Funding, 'freeDebit'>): bigint {
    const position = state.positions[event.symbol];
    if (!position) { throw new Error('trade_position'); }
    return mul(mul(position.quantity, amount(event.price)), amount(event.rate)) * (position.side === 'buy' ? -1n : 1n);
}
export function settleFunding(state: TradingState, event: Omit<Funding, 'freeDebit'>, laterCredit: bigint): Funding {
    if (state.positions[event.symbol]?.mode === 'cross') { return { ...event, freeDebit: '0' }; }
    const debit = max(0n, -fundingChange(state, event));
    return { ...event, freeDebit: min(debit, max(0n, available(state).futures - laterCredit)).toString() };
}
export function applyFunding(state: TradingState, event: Funding): void {
    const change = fundingChange(state, event), position = state.positions[event.symbol]!;
    const fromFree = amount(event.freeDebit);
    if (fromFree < 0n || fromFree > max(0n, -change) || fromFree > max(0n, available(state).futures) || (position.mode === 'cross' && fromFree !== 0n)) { throw new Error('trade_invalid'); }
    if (position.mode === 'cross') { state.futuresUsdt += change; }
    else if (change >= 0n) { state.futuresUsdt += change; }
    else { state.futuresUsdt -= fromFree; position.margin += change + fromFree; }
    position.funding += change;
    state.receipts.push({ id: event.id, kind: event.kind, symbol: event.symbol, at: event.at, change: change.toString() });
}

export function validateTrading(value: unknown): asserts value is TradingData {
    if (!value || typeof value !== 'object') { throw new Error('trade_invalid'); }
    const data = value as TradingData;
    if (data.version !== 4 || !Array.isArray(data.events)) { throw new Error('trade_invalid'); }
    if (data.transferKey !== undefined && (typeof data.transferKey !== 'string' || !/^[0-9a-f]{64}$/.test(data.transferKey))) { throw new Error('trade_invalid'); }
    if (data.transferRegistered !== undefined && (data.transferRegistered !== true || !data.transferKey)) { throw new Error('trade_invalid'); }
    if (data.receiptClaim !== undefined && (!data.transferKey || !data.receiptClaim
        || ![data.receiptClaim.transferId, data.receiptClaim.token].every(v => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v)))) { throw new Error('trade_invalid'); }
    const kinds = ['exchange', 'transfer', 'order', 'cancel', 'fill', 'funding', 'liquidate', 'check', 'payment', 'payment-confirm', 'adjust', 'protect', 'trigger', 'clear'];
    for (const e of data.events) {
        if (!e || !kinds.includes(e.kind) || typeof e.id !== 'string' || !e.id || !Number.isSafeInteger(e.at) || e.at < 0) { throw new Error('trade_invalid'); }
        if (e.kind === 'exchange' && (!Number.isSafeInteger(e.coins) || e.coins === 0)) { throw new Error('trade_invalid'); }
        if ((e.kind === 'payment' || e.kind === 'payment-confirm') && !/^[0-9a-f]{32}$/.test(e.transferId)) { throw new Error('trade_invalid'); }
        if (e.kind === 'payment' && (!['in', 'out'].includes(e.direction) || !/^xb_[0-9a-f]{64}$/.test(e.sender)
            || !/^xb_[0-9a-f]{64}$/.test(e.recipient) || typeof e.quantity !== 'string' || !/^[1-9][0-9]{0,63}$/.test(e.quantity))) { throw new Error('trade_invalid'); }
        if ((e.kind === 'funding' || e.kind === 'liquidate' || e.kind === 'check') && !isSymbol(e.symbol)) { throw new Error('trade_invalid'); }
        if (e.kind === 'protect' || (e.kind === 'order' && e.order?.stops !== undefined)) {
            const stops = e.kind === 'protect' ? e.stops : e.order.stops!;
            validateStops(stops);
        }
        if (e.kind === 'order') {
            const o = e.order;
            if (!o || o.id !== e.id || !['spot', 'futures'].includes(o.market) || !['buy', 'sell'].includes(o.side)
                || !['open', 'close'].includes(o.intent) || !['market', 'limit'].includes(o.type)
                || (o.market === 'futures' && o.mode !== 'isolated' && o.mode !== 'cross')
                || !isSymbol(o.symbol) || !Number.isInteger(o.leverage) || o.leverage < 1 || o.leverage > CONTRACTS[o.symbol].maxLeverage
                || amount(o.quantity) <= 0n || amount(o.price) <= 0n) { throw new Error('trade_invalid'); }
        }
    }
    const state = project(data), free = available(state);
    if ([free.usdt, crossPositions(state).length ? 0n : free.futures, ...Object.values(free.assets), ...Object.values(free.closable)].some(v => v < 0n)) { throw new Error('trade_balance'); }
}
