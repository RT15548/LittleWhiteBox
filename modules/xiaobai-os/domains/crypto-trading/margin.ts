import { amount, ceilDiv, max, min, mul, UNIT } from './money.js';
import { CONTRACTS, RULES } from './rules.js';
import type { Marks, OpenOrder, Position, TradingState } from './types.js';

export function pnl(position: Position, price: bigint, quantity = position.quantity): bigint {
    const basis = position.basis * quantity / position.quantity;
    const value = mul(price, quantity);
    return position.side === 'buy' ? value - basis : basis - value;
}

export function liquidationPrice(position: Position): bigint {
    let floor = 0n;
    for (const tier of CONTRACTS[position.symbol].tiers) {
        const numerator = position.side === 'buy' ? position.basis - position.margin - tier.deduction : position.basis + position.margin + tier.deduction;
        const rate = tier.rate + (position.mode === 'cross' ? RULES.takerFee : 0n);
        const denominator = position.side === 'buy' ? UNIT - rate : UNIT + rate;
        const price = max(0n, numerator * UNIT * UNIT / position.quantity / denominator);
        const value = mul(price, position.quantity);
        if (value >= floor && value <= tier.cap) { return price; }
        floor = tier.cap;
    }
    return 0n;
}

export function maintenance(position: Position, mark: bigint): bigint {
    const value = mul(position.quantity, mark);
    const tiers = CONTRACTS[position.symbol].tiers;
    const tier = tiers.find(t => value <= t.cap) ?? tiers[tiers.length - 1];
    return mul(value, tier.rate) - tier.deduction + (position.mode === 'cross' ? mul(value, RULES.takerFee) : 0n);
}
export function atRisk(position: Position, mark: bigint): boolean {
    return position.margin + pnl(position, mark) <= maintenance(position, mark);
}
export const openingCost = (value: bigint, leverage: number, fee: bigint) => ceilDiv(value, BigInt(leverage)) + mul(value, fee);
export function reserve(order: OpenOrder): bigint {
    const notional = mul(amount(order.price), order.remaining);
    if (order.market === 'spot') { return order.side === 'buy' ? notional : order.remaining; }
    return order.intent === 'close' ? order.remaining : openingCost(notional, order.leverage, RULES.takerFee);
}

export const crossPositions = (state: TradingState) => Object.values(state.positions).filter(p => p.mode === 'cross');
export function crossAccount(state: TradingState, marks: Marks) {
    let equity = state.futuresUsdt, used = 0n, required = 0n, frozen = 0n;
    const positions = crossPositions(state);
    for (const p of positions) {
        const mark = marks[p.symbol];
        if (!mark || mark <= 0n) { throw new Error('trade_stale'); }
        equity += pnl(p, mark);
        used += ceilDiv(mul(p.quantity, mark), BigInt(p.leverage));
        required += maintenance(p, mark);
    }
    for (const o of state.orders) {
        if (o.market === 'futures' && o.intent === 'open') { frozen += reserve(o); }
    }
    const free = equity - used - frozen;
    const transferable = max(0n, min(state.futuresUsdt - frozen, min(free, equity - required - 1n)));
    return { equity, used, required, frozen, free, transferable: positions.length ? transferable : max(0n, free),
        risk: positions.length > 0 && equity - frozen <= required };
}
export function marginFloor(p: Position, mark: bigint, leverage: number) {
    return max(ceilDiv(p.basis, BigInt(leverage)), maintenance(p, mark) - pnl(p, mark) + 1n);
}
export const ratio = (equity: bigint, required: bigint) => required > 0n ? (equity * 100n * UNIT / required).toString() : null;
