import { SYMBOLS, symbolMap } from '../../../domains/crypto-trading/instruments.js';
import { RULES } from '../../../domains/crypto-trading/rules.js';
import type { Book, Candle, Market, Specification, Symbol, Trade } from '../../../domains/crypto-trading/types.js';
import { spotMarket } from './binance.js';
import { createGateMarket, gateTicker } from './gate.js';

export interface Quote {
    price: string; change: string; volume: string; at: number; mark: string; markAt: number; funding: string; fundingAt: number;
}
export interface Chart { market: Market; symbol: Symbol; interval: string; candles: Candle[]; revision: number; historyDelayed: boolean }
export interface MarketCallbacks {
    book(book: Book): void; trade(trade: Trade): void; mark(symbol: Symbol, price: string, at: number, next: number): void;
    changed(): void; disconnected(market: Market): void; error(error: unknown): void;
}
const initialQuote = (): Quote => ({ price: '0', change: '0', volume: '0', at: 0, mark: '0', markAt: 0, funding: '0', fundingAt: 0 });

export interface MarketSink {
    book(book: Book): void; trade(trade: Trade): void;
    ticker(symbol: Symbol, price: string, change: string, volume: string, at: number): void;
    mark(symbol: Symbol, price: string, rate: string, at: number, next: number): void;
}
export function createMarket(callbacks: MarketCallbacks) {
    const quotes = { spot: symbolMap(initialQuote), futures: symbolMap(initialQuote) };
    const books: Record<Market, Partial<Record<Symbol, Book>>> = { spot: {}, futures: {} };
    const specifications: Record<Market, Partial<Record<Symbol, Specification>>> = { spot: {}, futures: {} };
    const gate = createGateMarket(), retryState = () => ({ loading: false, at: 0 });
    let spotRetry = retryState(), futuresRetry = symbolMap(retryState);
    type SocketKey = Market | 'chart';
    const sockets: Partial<Record<SocketKey, WebSocket>> = {}, reconnects: Partial<Record<SocketKey, ReturnType<typeof setTimeout>>> = {};
    const deadlines = new Map<WebSocket, number>();
    let active = false, generation = 0, abort = new AbortController(), watchdog: ReturnType<typeof setInterval> | null = null;
    let chart: Chart | null = null, reconnectChart: (() => void) | undefined, stopSnapshot: (() => void) | undefined;
    let chartRevision = 0;
    let tickerRetries = symbolMap(() => 0);
    // Local receipt time schedules refreshes; only Gate timestamps determine price validity.
    const receivedAt = symbolMap(() => 0);
    function updateMark(symbol: Symbol, price: string, rate: string, at: number, next: number) {
        const q = quotes.futures[symbol];
        if (at <= q.markAt || BigInt(price) <= 0n) { return; }
        receivedAt[symbol] = Date.now();
        Object.assign(q, { mark: price, markAt: at, funding: rate, fundingAt: next });
        callbacks.mark(symbol, price, at, next);
    }
    async function readFuturesTicker(symbol: Symbol) {
        const retries = tickerRetries, now = Date.now(), quote = quotes.futures[symbol];
        if (now < retries[symbol] || (quote.markAt && now - Math.min(receivedAt[symbol], quote.markAt) < 3000)) { return; }
        const socket = sockets.futures;
        retries[symbol] = Infinity;
        let delay: number = RULES.quoteLifetime;
        try {
            const row = await gateTicker(symbol, abort.signal);
            if (retries !== tickerRetries || socket !== sockets.futures) { return; }
            delay = 1000;
            if ((quote.markAt || books.futures[symbol]) && quote.fundingAt > row.at && Date.now() - row.at <= RULES.quoteLifetime) {
                updateMark(symbol, row.mark, row.funding, row.at, quote.fundingAt);
                callbacks.changed();
            }
            if (row.at > quote.at) {
                Object.assign(quote, { price: row.price, change: row.change, volume: row.volume, at: row.at });
                callbacks.changed();
            }
        } catch (error) { if (retries === tickerRetries) { callbacks.error(error); } }
        finally { retries[symbol] = Date.now() + delay; }
    }
    function disconnect(market: Market, key: SocketKey, ws: WebSocket) {
        if (sockets[key] !== ws) { return; }
        delete sockets[key]; deadlines.delete(ws); ws.close();
        if (key === 'futures') { for (const symbol of SYMBOLS) { quotes.futures[symbol].markAt = 0; } }
        if (key !== 'chart') {
            books[market] = {};
            callbacks.disconnected(market);
        }
        if (active) { reconnects[key] = setTimeout(() => {
            if (key === 'chart') { reconnectChart?.(); }
            else { connect(market); }
        }, 3500); }
    }
    async function metadata(symbol?: Symbol) {
        const retry = symbol ? futuresRetry[symbol] : spotRetry;
        if (retry.loading || retry.at > Date.now()) { return; }
        retry.loading = true;
        const current = generation;
        try {
            if (symbol) {
                const spec = await gate.specification(symbol, abort.signal);
                if (current === generation) {
                    specifications.futures[symbol] = spec;
                    const q = quotes.futures[symbol];
                    if (!q.markAt) { q.fundingAt = gate.nextFunding(symbol); }
                }
            } else {
                const specs = await spotMarket.specifications(abort.signal);
                if (current === generation) { specifications.spot = specs; }
            }
            if (current === generation) { callbacks.changed(); }
        } catch (error) {
            if (current === generation) { retry.at = Date.now() + RULES.quoteLifetime; callbacks.error(error); }
        } finally { retry.loading = false; }
    }
    function connect(which: Market) {
        if (!active) { return; }
        const venue = which === 'spot' ? spotMarket : gate;
        const ws = new WebSocket(venue.endpoint); sockets[which] = ws;
        const sink: MarketSink = {
            book(book) {
                const last = books[which][book.symbol];
                if (last && BigInt(book.sequence) < BigInt(last.sequence)) { return; }
                books[which][book.symbol] = book; callbacks.book(book);
            },
            trade(trade) {
                const quote = quotes[which][trade.symbol];
                if (trade.at >= quote.at) { quote.price = trade.price; quote.at = trade.at; }
                callbacks.trade(trade);
            },
            ticker(symbol, price, change, volume, at) {
                const q = quotes[which][symbol]; Object.assign(q, { change, volume });
                if (at >= q.at) { Object.assign(q, { price, at }); }
            },
            mark: updateMark,
        };
        deadlines.set(ws, Date.now() + 12000);
        ws.onopen = () => { if (sockets[which] === ws) { if (which === 'futures') { gate.open(ws); } deadlines.set(ws, Date.now() + RULES.quoteLifetime); } };
        ws.onmessage = message => {
            if (sockets[which] !== ws) { return; }
            try {
                venue.receive(String(message.data), sink);
                deadlines.set(ws, Date.now() + RULES.quoteLifetime); callbacks.changed();
            } catch (error) { callbacks.error(error); disconnect(which, which, ws); }
        };
        ws.onclose = () => disconnect(which, which, ws);
        ws.onerror = () => { if (sockets[which] === ws) { callbacks.error(new Error('trade_network')); disconnect(which, which, ws); } };
    }
    function stopChart() {
        reconnectChart = undefined; stopSnapshot?.(); stopSnapshot = undefined; clearTimeout(reconnects.chart);
        const ws = sockets.chart; delete sockets.chart; if (ws) { deadlines.delete(ws); ws.close(); } chart = null;
    }
    async function history(market: Market, symbol: Symbol, interval: string): Promise<void> {
        const previous = chart?.market === market && chart.symbol === symbol && chart.interval === interval ? chart.candles : [];
        stopChart();
        const next: Chart = { market, symbol, interval, candles: previous.slice(), revision: ++chartRevision, historyDelayed: false }; chart = next;
        const controller = new AbortController();
        let loading: Promise<void> | undefined, retry: ReturnType<typeof setTimeout> | undefined;
        let liveDuringSnapshot: Map<number, Candle> | undefined;
        stopSnapshot = () => { clearTimeout(retry); controller.abort(); };
        function snapshot(): Promise<void> {
            if (loading) { return loading; }
            clearTimeout(retry);
            const live = new Map<number, Candle>(); liveDuringSnapshot = live;
            loading = (market === 'spot' ? spotMarket : gate).candles(symbol, interval, controller.signal).then(candles => {
                if (chart !== next) { return; }
                const merged = new Map(next.candles.map(c => [c.time, c]));
                for (const candle of candles) { merged.set(candle.time, candle); }
                for (const candle of live.values()) { merged.set(candle.time, candle); }
                next.candles = [...merged.values()].sort((a, b) => a.time - b.time).slice(-240);
                next.historyDelayed = false; next.revision = ++chartRevision; callbacks.changed();
            }).catch(error => {
                if (chart !== next) { return; }
                next.historyDelayed = true; callbacks.error(error); callbacks.changed();
                retry = setTimeout(() => { void snapshot().catch(callbacks.error); }, 5000);
            }).finally(() => { loading = undefined; liveDuringSnapshot = undefined; });
            return loading;
        }
        function connectChart() {
            const ws = new WebSocket(market === 'spot' ? spotMarket.chartEndpoint(symbol, interval) : gate.endpoint); sockets.chart = ws;
            if (market === 'futures') { ws.onopen = () => { if (sockets.chart === ws) { gate.openChart(ws, symbol, interval); } }; }
            deadlines.set(ws, Date.now() + 15000);
            ws.onmessage = message => {
                if (sockets.chart !== ws) { return; }
                try {
                    const batch = market === 'spot' ? spotMarket.chartUpdate(String(message.data)) : gate.chartUpdate(String(message.data), symbol, interval);
                    deadlines.set(ws, Date.now() + 15000);
                    if (!batch.length) { return; }
                    for (const item of batch) {
                        liveDuringSnapshot?.set(item.time, item);
                        if (next.candles.at(-1)?.time === item.time) { next.candles[next.candles.length - 1] = item; }
                        else if (!next.candles.length || item.time > next.candles.at(-1)!.time) { next.candles.push(item); }
                    }
                    if (next.candles.length > 240) { next.candles.shift(); }
                    next.revision = ++chartRevision; callbacks.changed();
                } catch (error) { callbacks.error(error); disconnect(market, 'chart', ws); }
            };
            ws.onclose = () => disconnect(market, 'chart', ws);
            ws.onerror = () => { callbacks.error(new Error('trade_network')); disconnect(market, 'chart', ws); };
        }
        reconnectChart = () => { connectChart(); void snapshot().catch(callbacks.error); };
        connectChart(); callbacks.changed(); await snapshot();
    }
    function stop() {
        active = false; generation++; tickerRetries = symbolMap(() => 0); abort.abort(); stopChart();
        if (watchdog) { clearInterval(watchdog); watchdog = null; }
        for (const key of ['spot', 'futures'] as const) {
            clearTimeout(reconnects[key]); const ws = sockets[key]; delete sockets[key]; ws?.close();
        }
        deadlines.clear(); books.spot = {}; books.futures = {};
        for (const symbol of SYMBOLS) { quotes.futures[symbol].markAt = 0; }
    }
    function start() {
        if (active) { return; } active = true; generation++; abort = new AbortController();
        spotRetry = retryState(); futuresRetry = symbolMap(retryState);
        connect('spot'); connect('futures');
        void metadata().catch(callbacks.error);
        for (const symbol of SYMBOLS) { void metadata(symbol).catch(callbacks.error); }
        for (const symbol of SYMBOLS) { void readFuturesTicker(symbol).catch(callbacks.error); }
        watchdog = setInterval(() => {
            for (const key of ['spot', 'futures'] as const) {
                const ws = sockets[key];
                const deadline = ws && deadlines.get(ws);
                if (ws && deadline !== undefined && Date.now() > deadline) { disconnect(key, key, ws); }
            }
            if (SYMBOLS.some(s => !specifications.spot[s])) { void metadata().catch(callbacks.error); }
            for (const symbol of SYMBOLS) { if (!specifications.futures[symbol]) { void metadata(symbol).catch(callbacks.error); } }
            for (const symbol of SYMBOLS) { void readFuturesTicker(symbol).catch(callbacks.error); }
            const ws = sockets.chart;
            if (chart && ws && Date.now() > (deadlines.get(ws) ?? Infinity)) { disconnect(chart.market, 'chart', ws); }
        }, 1000);
    }
    return { quotes, books, specifications, get chart() { return chart; }, start, stop, stopChart, isActive: () => active,
        retry() { stop(); callbacks.disconnected('spot'); callbacks.disconnected('futures'); start(); }, history };
}
export type TradingMarket = ReturnType<typeof createMarket>;
