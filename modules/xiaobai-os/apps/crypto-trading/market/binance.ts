import { units, max, min } from '../../../domains/crypto-trading/money.js';
import { isSymbol, SYMBOLS, symbolMap } from '../../../domains/crypto-trading/instruments.js';
import type { Candle, Specification, Symbol } from '../../../domains/crypto-trading/types.js';
import { publicJson } from './http.js';
import type { MarketSink } from './index.js';

const REST = 'https://data-api.binance.vision/api/v3', WS = 'wss://data-stream.binance.vision/stream?streams=';
const integer = (value: unknown) => {
    const n = Number(value); if (!Number.isSafeInteger(n) || n < 0) { throw new Error('trade_protocol'); } return n;
};
const time = (value: unknown) => { const n = integer(value); return n > 100_000_000_000_000 ? Math.floor(n / 1000) : n; };
const money = (value: unknown) => units(String(value)).toString();
export function decodeLevels(value: unknown): [string, string][] {
    if (!Array.isArray(value)) { throw new Error('trade_protocol'); }
    return value.map(level => {
        if (!Array.isArray(level) || level.length < 2) { throw new Error('trade_protocol'); }
        const p = money(level[0]), q = money(level[1]);
        if (BigInt(p) <= 0n || BigInt(q) < 0n) { throw new Error('trade_protocol'); }
        return [p, q];
    });
}
export function decodeSpecification(raw: unknown, symbol: Symbol): Specification {
    const info = raw as { symbols: { symbol: string; filters: { filterType: string; tickSize?: string; minPrice?: string; maxPrice?: string; stepSize?: string; minQty?: string; maxQty?: string; minNotional?: string; notional?: string }[] }[] };
    const filters = info.symbols?.find(s => s.symbol === symbol)?.filters;
    const price = filters?.find(f => f.filterType === 'PRICE_FILTER');
    const lot = filters?.find(f => f.filterType === 'LOT_SIZE');
    const market = filters?.find(f => f.filterType === 'MARKET_LOT_SIZE');
    const notional = filters?.find(f => f.filterType === 'NOTIONAL' || f.filterType === 'MIN_NOTIONAL');
    if (!price?.tickSize || !price.minPrice || !price.maxPrice || !lot?.stepSize || !lot.minQty || !lot.maxQty || !(notional?.minNotional ?? notional?.notional)) { throw new Error('trade_protocol'); }
    const step = units(lot.stepSize), extra = units(market?.stepSize ?? '0');
    const gcd = (a: bigint, b: bigint): bigint => b ? gcd(b, a % b) : a;
    if (step <= 0n) { throw new Error('trade_protocol'); }
    return { tick: money(price.tickSize), step: step.toString(), marketStep: (extra > 0n ? step / gcd(step, extra) * extra : step).toString(),
        minPrice: money(price.minPrice), maxPrice: money(price.maxPrice), maxQty: money(lot.maxQty),
        marketMaxQty: min(units(lot.maxQty), units(market?.maxQty ?? lot.maxQty)).toString(),
        minQty: money(lot.minQty), marketMinQty: max(units(lot.minQty), units(market?.minQty ?? '0')).toString(),
        minNotional: money(notional?.minNotional ?? notional?.notional) };
}
export function decodeCandles(raw: unknown): Candle[] {
    if (!Array.isArray(raw)) { throw new Error('trade_protocol'); }
    return raw.map(row => ({ time: time(row[0]), open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]), volume: Number(row[5]) }));
}

export const spotMarket = {
    endpoint: WS + SYMBOLS.flatMap(symbol => ['aggTrade', 'ticker', 'depth20@100ms'].map(s => symbol.toLowerCase() + '@' + s)).join('/'),
    async specifications(signal: AbortSignal) {
        const info = await publicJson(REST, 'exchangeInfo', { symbols: JSON.stringify(SYMBOLS) }, signal);
        return symbolMap(symbol => decodeSpecification(info, symbol));
    },
    receive(message: string, sink: MarketSink) {
        const { data: d, stream } = JSON.parse(message);
        const symbol = String(stream).split('@')[0].toUpperCase();
        if (!d || !isSymbol(symbol)) { throw new Error('trade_protocol'); }
        if (stream.includes('@depth')) {
            sink.book({ symbol, market: 'spot', bids: decodeLevels(d.bids ?? d.b), asks: decodeLevels(d.asks ?? d.a),
                at: Date.now(), sequence: String(d.lastUpdateId ?? d.u) });
        } else if (d.e === 'aggTrade') {
            sink.trade({ symbol, market: 'spot', at: time(d.T), id: String(d.a), price: money(d.p), quantity: money(d.q), seller: d.m === true });
        } else if (d.e === '24hrTicker') {
            sink.ticker(symbol, money(d.c), String(d.P), money(d.q), time(d.E));
        }
    },
    chartEndpoint: (symbol: Symbol, interval: string) => WS + symbol.toLowerCase() + '@kline_' + interval,
    async candles(symbol: Symbol, interval: string, signal: AbortSignal) {
        return decodeCandles(await publicJson(REST, 'klines', { symbol, interval, limit: '120' }, signal));
    },
    chartUpdate(message: string): Candle[] { const k = JSON.parse(message).data.k; return decodeCandles([[k.t, k.o, k.h, k.l, k.c, k.v]]); },
};
