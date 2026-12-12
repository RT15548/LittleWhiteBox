import { units, mul, decimal, UNIT } from '../../../domains/crypto-trading/money.js';
import { INSTRUMENTS, SYMBOLS, isSymbol } from '../../../domains/crypto-trading/instruments.js';
import type { Candle, Specification, Symbol } from '../../../domains/crypto-trading/types.js';
import type { MarketSink } from './index.js';
import { publicJson } from './http.js';

const REST = 'https://api.gateio.ws/api/v4/futures/usdt';
export const GATE_WS = 'wss://fx-ws.gateio.ws/v4/ws/usdt';
export const gateName = (symbol: Symbol) => INSTRUMENTS[symbol].base + '_USDT';
export const gateGet = (path: string, params: Record<string, string>, signal?: AbortSignal) => publicJson(REST, path, params, signal);
const contractSymbol = (name: string) => {
    const s = name.replace('_', ''); if (!isSymbol(s) || gateName(s) !== name) { throw new Error('trade_protocol'); } return s;
};
const money = (n: unknown) => units(String(n)).toString();
function clock(n: unknown) {
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0) { throw new Error('trade_protocol'); }
    return n;
}
type Row = Record<string, string | number>;
function subscribe(ws: WebSocket, channel: string, payload: string[]) {
    ws.send(JSON.stringify({ time: Math.floor(Date.now() / 1000), channel, event: 'subscribe', payload }));
}
function frame(message: string) {
    const m = JSON.parse(message);
    if (m.error || m.result?.status === 'fail') { throw new Error('trade_protocol'); }
    return m;
}
function quote(row: Row) {
    return { symbol: contractSymbol(String(row.contract)), price: money(row.last), change: String(row.change_percentage), volume: money(row.volume_24h_quote) };
}
export async function gateTicker(symbol: Symbol, signal: AbortSignal) {
    const rows = await gateGet('tickers', { contract: gateName(symbol) }, signal) as Row[];
    const q = quote(rows[0]);
    if (q.symbol !== symbol) { throw new Error('trade_protocol'); }
    return { ...q, at: clock(rows[0].cur_time), mark: money(rows[0].mark_price), funding: money(rows[0].funding_rate) };
}
export async function gateContract(symbol: Symbol, signal?: AbortSignal) {
    const row = await gateGet('contracts/' + gateName(symbol), {}, signal) as Row;
    if (row.name !== gateName(symbol)) { throw new Error('trade_protocol'); }
    return row;
}
export function createGateMarket() {
    const funding = new Map<Symbol, number>();
    const sizes = new Map<Symbol, bigint>();
    async function specification(symbol: Symbol, signal: AbortSignal): Promise<Specification> {
        const row = await gateContract(symbol, signal);
        const size = units(String(row.quanto_multiplier)), tick = units(String(row.order_price_round));
        // The browser's public integer-size feed truncates fractional contracts. Trade only the visible whole lots.
        const whole = BigInt(Math.max(1, Math.ceil(Number(row.order_size_min))));
        const maxQty = size * BigInt(row.order_size_max), marketMax = size * BigInt(row.market_order_size_max);
        if (size <= 0n || tick <= 0n || maxQty <= 0n || marketMax <= 0n) { throw new Error('trade_protocol'); }
        signal.throwIfAborted();
        sizes.set(symbol, size);
        if (row.funding_next_apply) { funding.set(symbol, clock(row.funding_next_apply) * 1000); }
        return { tick: tick.toString(), minPrice: tick.toString(), step: size.toString(), marketStep: size.toString(),
            minQty: (size * whole).toString(), marketMinQty: (size * whole).toString(), maxQty: maxQty.toString(),
            marketMaxQty: (marketMax < maxQty ? marketMax : maxQty).toString(), minNotional: '0' };
    }
    function candles(rows: Row[], size: bigint): Candle[] {
        return rows.map(r => ({ time: clock(r.t) * 1000, open: Number(r.o), high: Number(r.h), low: Number(r.l), close: Number(r.c),
            volume: Number(decimal(mul(units(String(r.v)), size))) }));
    }
    return { specification, nextFunding: (symbol: Symbol) => funding.get(symbol) ?? 0, endpoint: GATE_WS,
        open(ws: WebSocket) {
            for (const channel of ['futures.tickers', 'futures.trades']) { subscribe(ws, channel, SYMBOLS.map(gateName)); }
            for (const symbol of SYMBOLS) { subscribe(ws, 'futures.order_book', [gateName(symbol), '20', '0']); }
        },
        receive(message: string, sink: MarketSink) {
            const m = frame(message);
            if (m.channel === 'futures.order_book' && m.event === 'all') {
                const r = m.result, symbol = contractSymbol(r.contract), size = sizes.get(symbol);
                if (!size) { return; }
                const levels = (rows: Row[]): [string, string][] => rows.flatMap(l => {
                    const q = units(String(l.s)) / UNIT * size; return q > 0n ? [[money(l.p), q.toString()]] : [];
                });
                sink.book({ market: 'futures', symbol, at: clock(r.t), eventAt: r.t, sequence: String(r.id), asks: levels(r.asks), bids: levels(r.bids) });
            } else if (m.channel === 'futures.tickers' && m.event === 'update') {
                for (const r of m.result) {
                    const q = quote(r), at = clock(r.t);
                    sink.ticker(q.symbol, q.price, q.change, q.volume, at);
                    sink.mark(q.symbol, money(r.mark_price), money(r.funding_rate), at, clock(r.funding_next_apply) * 1000);
                }
            } else if (m.channel === 'futures.trades' && m.event === 'update') {
                for (const r of [...m.result].sort((a, b) => a.id - b.id)) {
                    const symbol = contractSymbol(r.contract), size = sizes.get(symbol), count = units(String(r.size)) / UNIT;
                    if (!size || !count || r.is_internal) { continue; }
                    sink.trade({ market: 'futures', symbol, at: clock(r.create_time_ms), price: money(r.price), id: String(r.id),
                        seller: count < 0n, quantity: ((count < 0n ? -count : count) * size).toString() });
                }
            }
        },
        async candles(symbol: Symbol, interval: string, signal: AbortSignal) {
            if (!sizes.has(symbol)) { await specification(symbol, signal); }
            const rows = await gateGet('candlesticks', { contract: gateName(symbol), interval, limit: '120' }, signal) as Row[];
            return candles(rows, sizes.get(symbol)!);
        },
        openChart(ws: WebSocket, symbol: Symbol, interval: string) { subscribe(ws, 'futures.candlesticks', [interval, gateName(symbol)]); },
        chartUpdate(message: string, symbol: Symbol, interval: string) {
            const m = frame(message), size = sizes.get(symbol);
            if (m.event !== 'update' || m.channel !== 'futures.candlesticks' || !size) { return []; }
            return candles(m.result.filter((r: Row) => r.n === interval + '_' + gateName(symbol)), size);
        },
    };
}
