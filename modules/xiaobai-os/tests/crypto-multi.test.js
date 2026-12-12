import { gateMetadata, gateTickerRow, gateBook, pushGate, gateCandle } from './fixtures/gate-market.js';
import { createGateMarket } from '../apps/crypto-trading/market/gate.js';
import { decodeSpecification } from '../apps/crypto-trading/market/binance.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { units, decimal } from '../domains/crypto-trading/money.js';
import { project, validateTrading } from '../domains/crypto-trading/ledger.js';
import { SYMBOLS } from '../domains/crypto-trading/instruments.js';
import { executeOrder, validateOrder } from '../domains/crypto-trading/orders.js';
import { createMarket } from '../apps/crypto-trading/market/index.js';
import { recoveryEvents } from '../apps/crypto-trading/application/recovery.js';
import { createTradingService } from '../apps/crypto-trading/application/service.js';
import { createTradingRuntime } from '../apps/crypto-trading/host/runtime.js';
import { CRYPTO_PARTITION } from '../apps/crypto-trading/partition.js';
import { userEconomyHarness } from './user-economy-harness.js';

// High-cost acceptance contracts: crypto-trading-app-target-design.md, multi-symbol section.
const u = v => units(String(v)).toString();
const info = { symbols: SYMBOLS.map(symbol => ({ symbol, filters: [
    { filterType: 'PRICE_FILTER', minPrice: '0.01', maxPrice: '10000000', tickSize: '0.01' },
    { filterType: 'LOT_SIZE', minQty: '0.00001', maxQty: '9000', stepSize: '0.00001' },
    { filterType: 'MARKET_LOT_SIZE', minQty: '0', maxQty: '157.40066907', stepSize: '0' },
    { filterType: 'NOTIONAL', minNotional: '5' },
] })) };
const prices = { BTCUSDT: 50000, ETHUSDT: 2000, SOLUSDT: 100, LTCUSDT: 50 };
const book = (symbol, market, at = 1000) => ({ symbol, market, at, sequence: '1', bids: [[u(prices[symbol]), u(100)]], asks: [[u(prices[symbol]), u(100)]] });
const order = (symbol, market, id, extra = {}) => ({ symbol, market, mode: 'isolated', id, at: 1000, side: 'buy', intent: 'open', type: 'market', price: u(prices[symbol]), quantity: u(100 / prices[symbol]), leverage: 5, ...extra });
function funded() { return { version: 4, events: [{ kind: 'exchange', id: 'fund', at: 1, coins: 10000 }, { kind: 'transfer', id: 'transfer', at: 2, quantity: u(4000) }] }; }
function run(data, o) {
    const b = book(o.symbol, o.market), spec = decodeSpecification(info, o.symbol);
    validateOrder(data, o, spec, b, 1000); data.events.push(...executeOrder(data, o, b, spec)); validateTrading(data);
}
function transport(t) {
    const sockets = [];
    t.mock.method(globalThis, 'fetch', async url => {
        return Response.json(String(url).includes('exchangeInfo') ? info : gateMetadata(url, prices) ?? []);
    });
    const original = globalThis.WebSocket;
    globalThis.WebSocket = class { constructor(url) { this.url = url; sockets.push(this); } close() {} };
    t.after(() => { globalThis.WebSocket = original; });
    return sockets;
}
function feed(socket, symbol, channel, data) { socket.onmessage({ data: JSON.stringify({ stream: symbol.toLowerCase() + '@' + channel, data }) }); }

test('v3 migrates funded contracts as isolated without charging again', async () => {
    const raw = JSON.parse(await readFile(new URL('./fixtures/crypto-v3.json', import.meta.url), 'utf8'));
    const result = CRYPTO_PARTITION.parse(raw);
    assert.equal(result.ok, true);
    const state = project(result.value);
    assert.equal(state.positions.BTCUSDT.mode, 'isolated');
    assert.deepEqual([state.positions.BTCUSDT.margin, state.futuresUsdt, state.fees], [units('9.975'), 0n, units('0.025')]);
    assert.deepEqual(CRYPTO_PARTITION.parse(result.value).value, result.value);
});

test('the saved BTC-only partition upgrades once without changing funds or received coins', async () => {
    const raw = JSON.parse(await readFile(new URL('./fixtures/crypto-v1.json', import.meta.url), 'utf8'));
    const parsed = CRYPTO_PARTITION.parse(raw); assert.equal(parsed.ok, true);
    const state = project(parsed.value);
    assert.equal(decimal(state.spotUsdt), '45'); assert.equal(decimal(state.futuresUsdt), '50');
    assert.equal(decimal(state.assets.BTCUSDT), '0.0000999');
    assert.equal(parsed.value.events[2].order.symbol, 'BTCUSDT');
    assert.deepEqual(CRYPTO_PARTITION.parse(parsed.value).value, parsed.value);
    assert.equal(raw.version, 1);
});

test('upgrading a settled v2 fee preserves its actual wallet and isolated debits on reload', async () => {
    const raw = JSON.parse(await readFile(new URL('./fixtures/crypto-v2.json', import.meta.url), 'utf8'));
    const parsed = CRYPTO_PARTITION.parse(raw);
    assert.equal(parsed.ok, true);
    const state = project(parsed.value);
    assert.equal(parsed.value.events.at(-1).freeDebit, u('0.025'));
    assert.equal(state.positions.BTCUSDT.margin, units('9.975')); assert.equal(state.futuresUsdt, 0n);
    assert.deepEqual(CRYPTO_PARTITION.parse(CRYPTO_PARTITION.serialize(parsed.value)), parsed);
});

test('four symbols share USDT but never consume each other’s coins, positions or orders', () => {
    const data = funded();
    for (const symbol of SYMBOLS) {
        run(data, order(symbol, 'spot', 'spot:' + symbol));
        run(data, order(symbol, 'futures', 'perp:' + symbol));
    }
    const before = project(data);
    assert.equal(Object.keys(before.positions).length, 4);
    for (const symbol of SYMBOLS) {
        assert.equal(before.receipts.find(r => r.id === 'spot:' + symbol + ':fill:1').feeAsset, symbol.slice(0, -4));
        assert.throws(() => validateOrder(data, order(symbol, 'spot', 'wrong'), decodeSpecification(info, symbol), book(SYMBOLS.find(s => s !== symbol), 'spot'), 1000), /trade_stale/);
    }
    data.events.push({ kind: 'liquidate', symbol: 'LTCUSDT', id: 'risk:ltc', at: 2000, price: u(1), offline: false });
    const after = project(data); validateTrading(data);
    assert.equal(after.positions.LTCUSDT, undefined);
    assert.deepEqual(after.positions.ETHUSDT, before.positions.ETHUSDT);
    assert.deepEqual(after.assets, before.assets);
    for (const symbol of SYMBOLS) {
        const quantity = project(data).assets[symbol] / 1000n * 1000n;
        run(data, order(symbol, 'spot', 'sell:' + symbol, { side: 'sell', quantity: quantity.toString() }));
        assert.ok(project(data).assets[symbol] < 1000n);
    }
    for (const symbol of ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']) {
        run(data, order(symbol, 'futures', 'close:' + symbol, { intent: 'close', side: 'sell' }));
    }
    assert.equal(Object.keys(project(data).positions).length, 0);
});

test('market quantity obeys the base lot filter when the extra market step is disabled', () => {
    const data = funded(), spec = decodeSpecification(info, 'BTCUSDT');
    assert.throws(() => validateOrder(data, order('BTCUSDT', 'spot', 'bad', { quantity: u('0.00012345') }), spec, book('BTCUSDT', 'spot'), 1000), /trade_amount/);
    assert.doesNotThrow(() => validateOrder(data, order('BTCUSDT', 'spot', 'good', { quantity: u('0.00012') }), spec, book('BTCUSDT', 'spot'), 1000));
});

test('Gate settled funding uses its own last completed mark minute exactly once per symbol', async t => {
    t.mock.method(Date, 'now', () => 240000);
    const data = funded();
    for (const symbol of ['BTCUSDT', 'LTCUSDT']) {
        run(data, order(symbol, 'futures', 'open:' + symbol));
        data.events.push({ kind: 'check', symbol, id: 'check:' + symbol, at: 1000, price: u(prices[symbol]), nextFunding: 60000 });
    }
    t.mock.method(globalThis, 'fetch', async url => {
        const query = new URL(url), symbol = query.searchParams.get('contract').replace('mark_', '').replace('_', ''), p = String(prices[symbol]);
        return { ok: true, json: async () => query.pathname.endsWith('funding_rate') ? [{ t: 60, r: '0.0001' }]
            : [gateCandle(0, p), gateCandle(60000, String(Number(p) + 1))] };
    });
    for (const symbol of ['BTCUSDT', 'LTCUSDT']) { data.events.push(...await recoveryEvents(data, symbol, 120000, u(prices[symbol]))); }
    assert.deepEqual(data.events.filter(e => e.kind === 'funding').map(e => [e.symbol, e.price]), [['BTCUSDT', u(50000)], ['LTCUSDT', u(50)]]);
    validateTrading(data);
    for (const symbol of ['BTCUSDT', 'LTCUSDT']) { assert.deepEqual(await recoveryEvents(data, symbol, 120000, u(prices[symbol])), []); }
});

test('unmatched public trades perform no user-file reads or writes', async t => {
    let reads = 0;
    class Files extends Map { get(key) { reads++; return super.get(key); } }
    const h = await userEconomyHarness({ files: new Files(), additionalPartitions: [CRYPTO_PARTITION] });
    const service = createTradingService(h.store(CRYPTO_PARTITION), h.transactions, h.economy), runtime = createTradingRuntime(service);
    const sockets = transport(t); t.after(async () => { await runtime.stopBackground(); service.dispose(); });
    await runtime.activate({ isCurrent: () => true, post() {} });
    const call = (type, payload) => runtime.handleMessage({ type: 'crypto-trading/' + type, payload });
    await call('exchange', { actionId: 'test:exchange', coins: 100 });
    const spot = sockets.find(s => s.url.includes('data-stream'));
    feed(spot, 'BTCUSDT', 'depth20@100ms', { lastUpdateId: 1, bids: [['49999', '2']], asks: [['50000', '2']] });
    await call('order', { ...order('BTCUSDT', 'spot', 'limit'), actionId: 'test:limit', type: 'limit', price: u(40000), quantity: u('0.001') });
    const before = reads, writes = h.state.writes.length;
    for (let i = 1; i <= 80; i++) { feed(spot, 'BTCUSDT', 'aggTrade', { e: 'aggTrade', a: i, p: '50000', q: '0.01', T: Date.now(), m: true }); }
    // This no-op command is a serial queue barrier; it accounts for the single expected read.
    await call('cancel', { actionId: 'test:barrier', orderId: 'absent' });
    assert.equal(reads - before, 1); assert.equal(h.state.writes.length, writes);
});

test('placing orders cannot freshen an old mark; fresh LTC remains tradable', async t => {
    const h = await userEconomyHarness({ additionalPartitions: [CRYPTO_PARTITION] });
    const service = createTradingService(h.store(CRYPTO_PARTITION), h.transactions, h.economy), runtime = createTradingRuntime(service);
    const sockets = transport(t); t.after(async () => { await runtime.stopBackground(); service.dispose(); });
    let now = 1800000000000; t.mock.method(Date, 'now', () => now);
    await runtime.activate({ isCurrent: () => true, post() {} });
    const call = (type, payload) => runtime.handleMessage({ type: 'crypto-trading/' + type, payload });
    await call('exchange', { actionId: 'test:exchange', coins: 100 }); await call('transfer', { actionId: 'test:transfer', quantity: u(90) });
    const ticks = sockets.find(s => s.url.includes('fx-ws.'));
    pushGate(ticks, 'tickers', [gateTickerRow('BTCUSDT', '50000', now)]);
    for (const i of [1, 2]) {
        now += 4000; gateBook(ticks, 'BTCUSDT', i, 49999, 50000, now);
        const request = call('order', { ...order('BTCUSDT', 'futures', 'open', { quantity: u('0.001') }), actionId: 'test:order:' + i });
        if (i === 1) { await request; } else { await assert.rejects(request, /trade_stale/); }
    }
    pushGate(ticks, 'tickers', [gateTickerRow('LTCUSDT', '50', now)]);
    gateBook(ticks, 'LTCUSDT', 1, 50, 50, now);
    const result = await call('order', { ...order('LTCUSDT', 'futures', 'ltc', { quantity: u('0.1') }), actionId: 'test:ltc' });
    assert.ok(result.positions.LTCUSDT); assert.equal(project(service.data()).positions.BTCUSDT.quantity, units('0.001'));
});

test('futures snapshots show the right contract without creating execution evidence or overwriting a newer tick', async t => {
    const sockets = transport(t), callbacks = [];
    const market = createMarket({ book() { callbacks.push('book'); }, trade() { callbacks.push('trade'); }, mark() { callbacks.push('mark'); },
        changed() {}, disconnected() {}, error(error) { throw error; } });
    t.after(() => market.stop()); market.start();
    pushGate(sockets.find(s => s.url.includes('fx-ws.')), 'tickers', [gateTickerRow('LTCUSDT', '123', Date.now() + 1000)]);
    await setImmediate();
    assert.equal(market.quotes.futures.BTCUSDT.price, u(prices.BTCUSDT));
    assert.equal(market.quotes.futures.LTCUSDT.price, u(123));
    assert.equal(market.quotes.futures.BTCUSDT.markAt, 0);
    assert.deepEqual(market.books.futures, {}); assert.deepEqual(callbacks, ['mark']);
});

test('a quiet mark stream refreshes from a timed Gate mark, not the last trade or a disconnected socket', async t => {
    let now = 1800000000000;
    t.mock.method(Date, 'now', () => now);
    const sockets = transport(t), marks = [];
    let watchdog;
    t.mock.method(globalThis, 'setInterval', fn => { watchdog = fn; return 1; });
    t.mock.method(globalThis, 'clearInterval', () => {});
    const market = createMarket({ book() {}, trade() {}, mark(symbol, price) { marks.push([symbol, price]); },
        changed() {}, disconnected() {}, error(error) { throw error; } });
    t.after(() => market.stop()); market.start();
    await setImmediate();
    const socket = sockets.find(s => s.url.includes('fx-ws.'));
    pushGate(socket, 'tickers', [gateTickerRow('BTCUSDT', '51000', now)]);
    now += 3100;
    gateBook(socket, 'BTCUSDT', 1, 49999, 50000, now);
    t.mock.method(globalThis, 'fetch', async url => {
        const rows = gateMetadata(url, prices, now);
        if (Array.isArray(rows)) { rows[0].mark_price = '50001'; }
        return Response.json(rows);
    });
    watchdog(); await setImmediate();
    assert.deepEqual(marks, [['BTCUSDT', u(51000)], ['BTCUSDT', u(50001)]]);
    assert.equal(market.quotes.futures.BTCUSDT.price, u(50000));
    now += 3100; watchdog(); socket.onclose(); await setImmediate();
    assert.equal(market.quotes.futures.BTCUSDT.markAt, 0);
});

test('each chart interval consumes its live stream; abandoned symbol ticks cannot replace it', async t => {
    const sockets = transport(t), market = createMarket({ book() {}, trade() {}, mark() {}, changed() {}, disconnected() {}, error(error) { throw error; } });
    t.after(() => market.stop());
    for (const interval of ['1m', '15m', '1h', '4h', '1d']) {
        await market.history('spot', 'LTCUSDT', interval);
        const socket = sockets.at(-1);
        feed(socket, 'LTCUSDT', 'kline_' + interval, { k: { t: 60000, o: '50', h: '52', l: '49', c: '51', v: '10' } });
        assert.equal(market.chart.candles.at(-1).close, 51);
        await market.history('futures', 'ETHUSDT', interval);
        feed(socket, 'LTCUSDT', 'kline_' + interval, { k: { t: 60000, o: '50', h: '60', l: '49', c: '59', v: '10' } });
        assert.equal(market.chart.symbol, 'ETHUSDT'); assert.equal(market.chart.candles.length, 0);
        pushGate(sockets.at(-1), 'candlesticks', [{ ...gateCandle(60000, '2000'), n: interval + '_ETH_USDT' }]);
        assert.deepEqual([market.chart.candles[0].close, market.chart.candles[0].volume], [2000, 0.1]);
    }
});

test('Gate lots convert to base units exactly once for depth and signed trades; zero visible lots never fill', async t => {
    transport(t);
    const venue = createGateMarket(), books = [], trades = [];
    const sink = { book: b => books.push(b), trade: print => trades.push(print) };
    const spec = await venue.specification('LTCUSDT', new AbortController().signal);
    const socket = { onmessage: m => venue.receive(m.data, sink) };
    pushGate(socket, 'order_book', { id: 21, t: 1800000000100, contract: 'LTC_USDT',
        bids: [{ p: '80.1', s: 0 }, { p: '80', s: 7 }], asks: [{ p: '81', s: 14 }] }, 'all');
    pushGate(socket, 'trades', [-3, 0, 2].map((size, index) => ({ contract: 'LTC_USDT', price: '80', size, id: 8 + index, create_time_ms: 1800000000100 })));
    assert.deepEqual([spec.step, books[0].bids, books[0].asks], [u(0.1), [[u(80), u(0.7)]], [[u(81), u(1.4)]]]);
    assert.deepEqual(trades.map(v => [v.seller, v.quantity, v.id]), [[true, u(0.3), '8'], [false, u(0.2), '10']]);
});
