import { gateMetadata, gateTickerRow, gateBook, pushGate, gateCandle, fullMarkMinutes } from './fixtures/gate-market.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createTradingRuntime } from '../apps/crypto-trading/host/runtime.js';
import { createTradingService } from '../apps/crypto-trading/application/service.js';
import { CRYPTO_PARTITION } from '../apps/crypto-trading/partition.js';
import { createStorageId } from '../kernel/identity.js';
import { SYMBOLS } from '../domains/crypto-trading/instruments.js';
import { available, project } from '../domains/crypto-trading/ledger.js';
import { units } from '../domains/crypto-trading/money.js';
import { userEconomyHarness } from './user-economy-harness.js';

// Contracts and costs: crypto-trading-app-target-design.md, 验收契约.
const u = value => units(String(value)).toString(), gate = () => Promise.withResolvers();
async function fixture(t) {
    let now = 1800000010000, serial = 0;
    t.mock.method(Date, 'now', () => now);
    const sockets = [], requests = [], prices = { BTCUSDT: '50000', ETHUSDT: '2000', SOLUSDT: '100', LTCUSDT: '80' };
    const hooks = { history: async () => [], metadata: async () => {} };
    const info = { symbols: SYMBOLS.map(symbol => ({ symbol, filters: [
        { filterType: 'PRICE_FILTER', minPrice: '0.01', maxPrice: '10000000', tickSize: '0.01' },
        { filterType: 'LOT_SIZE', minQty: '0.00001', maxQty: '9000', stepSize: '0.00001' },
        { filterType: 'NOTIONAL', minNotional: '5' },
    ] })) };
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        if (String(url).includes('exchangeInfo')) { await hooks.metadata(); return Response.json(info); }
        const row = gateMetadata(url, prices, now); if (row) { return Response.json(row); }
        requests.push(new URL(url)); return Response.json(await hooks.history(new URL(url), init));
    });
    t.mock.property(globalThis, 'WebSocket', class { constructor(url) { this.url = url; sockets.push(this); } close() {} });
    const h = await userEconomyHarness({ additionalPartitions: [CRYPTO_PARTITION] });
    const service = createTradingService(h.store(CRYPTO_PARTITION), h.transactions, h.economy), runtime = createTradingRuntime(service);
    t.after(async () => { await runtime.stopBackground(); service.dispose(); });
    let posted;
    const activation = { isCurrent: () => true, post(_type, payload) { posted = payload.state; } };
    await runtime.activate(activation);
    await setImmediate();
    const call = (type, payload = {}) => runtime.handleMessage({ type: 'crypto-trading/' + type, payload });
    await call('exchange', { actionId: 'seed:initial', coins: 100 });
    const socket = part => sockets.findLast(s => s.url.includes(part));
    function feed(s, stream, data) { s.onmessage({ data: JSON.stringify({ stream, data }) }); }
    function depth(symbol = 'BTCUSDT', market = 'futures', price = prices[symbol]) {
        if (market === 'futures') { gateBook(socket('fx-ws.'), symbol, ++serial, Number(price) - 1, price, now); return; }
        feed(socket('data-stream'), symbol.toLowerCase() + '@depth20@100ms',
            { lastUpdateId: ++serial, b: [[String(Number(price) - 1), '2']], a: [[price, '2']] });
    }
    const mark = (symbol = 'BTCUSDT', price = prices[symbol], next = now + 28800000) =>
        pushGate(socket('fx-ws.'), 'tickers', [gateTickerRow(symbol, price, now, next)]);
    const barrier = () => call('cancel', { actionId: 'barrier:' + createStorageId(), orderId: 'absent' });
    async function open(symbol = 'BTCUSDT', next) {
        mark(symbol, prices[symbol], next); depth(symbol); await barrier();
        return call('order', { actionId: 'open:' + createStorageId(), symbol, market: 'futures', mode: 'isolated', type: 'market',
            side: 'buy', intent: 'open', leverage: 5, price: u(prices[symbol]), quantity: u(symbol === 'BTCUSDT' ? '0.001' : '0.01') });
    }
    async function until(predicate) {
        for (let i = 0; i < 100; i++) { await setImmediate(); const state = await barrier(); if (predicate(state)) { return state; } }
        assert.fail('expected recovery state did not arrive');
    }
    return { h, runtime, service, hooks, requests, call, socket, feed, depth, mark, open, barrier, until, posted: () => posted,
        now: () => now, advance: ms => { now += ms; }, state: () => project(service.data()) };
}

async function crossFixture(t) {
    const f = await fixture(t);
    await f.call('transfer', { actionId: 'margin:cross', quantity: u(70) });
    async function open(symbol, quantity, extra = {}) {
        f.mark(symbol); f.depth(symbol); await f.barrier();
        return f.call('order', { actionId: 'cross:' + symbol, symbol, market: 'futures', mode: 'cross', type: 'market',
            side: 'buy', intent: 'open', leverage: 20, quantity: u(quantity), ...extra });
    }
    return { ...f, open };
}

test('cross gains support another symbol but cannot be withdrawn; group liquidation spares isolated collateral', async t => {
    const f = await crossFixture(t);
    await f.open('LTCUSDT', '1', { mode: 'isolated' });
    const first = await f.open('BTCUSDT', '0.01');
    f.advance(1000); f.mark('BTCUSDT', '60000');
    const win = await f.barrier();
    assert.ok(BigInt(win.cross.free) > BigInt(first.cross.free));
    await assert.rejects(f.call('transfer', { actionId: 'withdraw:gain', quantity: u(-75) }), /trade_balance/);
    await f.open('ETHUSDT', '0.1');
    f.advance(1000); f.mark('ETHUSDT', '1200');
    const hedged = await f.barrier();
    assert.equal(hedged.positions.BTCUSDT.liquidation, null);
    assert.equal(hedged.positions.ETHUSDT.ratio, hedged.positions.BTCUSDT.ratio);
    f.advance(1000); f.mark('BTCUSDT', '50000');
    const end = await f.barrier();
    assert.deepEqual(Object.keys(end.positions), ['LTCUSDT']);
    assert.equal(end.futures, '0');
    assert.equal(end.usdt, u(30));
    assert.equal(f.service.data().events.filter(e => e.kind === 'clear').length, 1);
    assert.equal(project(f.h.document().partitions[CRYPTO_PARTITION.key]).positions.LTCUSDT.margin, units('4'));
});

test('a delayed wallet save cannot mix earlier ETH marks with a later BTC drop', async t => {
    const f = await crossFixture(t);
    await f.open('BTCUSDT', '0.01');
    await f.open('ETHUSDT', '0.1');
    const entered = gate(), release = gate();
    const replace = f.h.storage.replace;
    t.mock.method(f.h.storage, 'replace', async (name, candidate) => {
        entered.resolve();
        await release.promise;
        return replace(name, candidate);
    });
    const saving = f.call('exchange', { actionId: 'wallet:during-marks', coins: -1 });
    await entered.promise;
    try {
        f.advance(100); f.mark('ETHUSDT', '2000');
        f.advance(100); f.mark('ETHUSDT', '3000');
        f.advance(100); f.mark('BTCUSDT', '42000');
    } finally { release.resolve(); }
    await saving;
    const end = await f.barrier();
    assert.equal(end.cross.count, 2);
    assert.equal(end.cross.equity, u('89.65'));
    assert.equal(f.service.data().events.some(e => e.kind === 'clear'), false);
});

test('same-time prices in one Gate frame are valued together even when the losing leg arrives first', async t => {
    const f = await crossFixture(t);
    await f.open('BTCUSDT', '0.01');
    await f.open('ETHUSDT', '0.1');
    f.advance(1000);
    pushGate(f.socket('fx-ws.'), 'tickers', [
        gateTickerRow('BTCUSDT', '42000', f.now()),
        gateTickerRow('ETHUSDT', '3000', f.now()),
    ]);
    const end = await f.barrier();
    assert.equal(end.cross.count, 2);
    assert.equal(end.cross.equity, u('89.65'));
});

async function exhaustCrossPool(t, laterDeposit) {
    const f = await crossFixture(t);
    await f.open('BTCUSDT', '0.01', { stops: { stopLoss: u(46000) } });
    await f.open('ETHUSDT', '0.1', { stops: { stopLoss: u(1600) } });
    f.hooks.history = async url => {
        if (!url.pathname.endsWith('/candlesticks')) { return []; }
        const btc = url.searchParams.get('contract').includes('BTC');
        const open = btc ? '50000' : '2000';
        return fullMarkMinutes(url).map(c => ({ ...c, o: open, h: open, l: btc ? '45500' : '1550', c: open }));
    };
    f.advance(150000);
    if (laterDeposit) { await f.call('transfer', { actionId: 'deposit:after-stops', quantity: u(laterDeposit) }); }
    f.mark(); f.mark('ETHUSDT');
    const end = await f.until(v => !v.recovery.BTCUSDT.recovering);
    assert.equal(end.recovery.BTCUSDT.failed, false);
    assert.deepEqual(end.positions, {});
    assert.equal(end.futures, u(laterDeposit));
    const saved = project(f.h.document().partitions[CRYPTO_PARTITION.key]);
    assert.equal(saved.receipts.filter(r => r.reason === 'stopLoss').length, 1);
    assert.equal(saved.receipts.filter(r => r.kind === 'liquidate').length, 1);
}

test('offline stops that exhaust the cross pool settle once', t => exhaustCrossPool(t, 0));
test('offline stops that exhaust the cross pool spare a later deposit', t => exhaustCrossPool(t, 20));

test('an isolated live stop awaiting depth still liquidates on a later buffered mark before a rebound', async t => {
    const f = await crossFixture(t);
    await f.open('BTCUSDT', '0.01', { mode: 'isolated', stops: { stopLoss: u(49000) } });
    const entered = gate(), release = gate();
    f.hooks.history = async () => { entered.resolve(); await release.promise; return []; };
    f.advance(6000); f.mark(); await entered.promise;
    try {
        f.advance(1000); f.mark('BTCUSDT', '48800'); await f.barrier();
        f.advance(1000); f.mark('BTCUSDT', '44000'); await f.barrier();
        f.advance(1000); f.mark(); await f.barrier();
    } finally { release.resolve(); }
    const end = await f.until(v => !v.recovery.BTCUSDT.recovering);
    assert.equal(end.recovery.BTCUSDT.failed, false);
    assert.equal(end.positions.BTCUSDT, undefined);
    assert.deepEqual(end.receipts.filter(r => r.kind === 'liquidate').map(r => r.price), [u(44000)]);
    assert.equal(f.service.data().events.filter(e => e.kind === 'trigger').length, 1);
});

test('isolated adjustments conserve cash and partial close retains a single protective exit', async t => {
    const f = await crossFixture(t);
    const start = await f.open('BTCUSDT', '0.01', { mode: 'isolated', stops: { takeProfit: u(52000), stopLoss: u(49000) } });
    const p = start.positions.BTCUSDT;
    const params = { symbol: p.symbol, openedAt: p.openedAt };
    for (const [change, leverage] of [[25, 10], [0, 20], [-20, 20]]) {
        const result = await f.call('adjust', { ...params, actionId: 'adjust:' + change, change: u(change), leverage });
        assert.equal(BigInt(result.futures) + BigInt(result.positions.BTCUSDT.margin), units('69.75'));
    }
    await f.call('order', { ...params, actionId: 'manual:half', market: 'futures', mode: 'isolated', type: 'market',
        side: 'sell', intent: 'close', leverage: 20, quantity: u('0.005') });
    f.advance(1000); f.depth('BTCUSDT', 'futures', '48901'); f.mark('BTCUSDT', '48900'); await f.barrier();
    f.advance(1000); f.mark('BTCUSDT', '53000');
    const end = await f.barrier();
    assert.equal(end.positions.BTCUSDT, undefined);
    assert.deepEqual(end.receipts.filter(r => r.reason).map(r => [r.reason, r.quantity]), [['stopLoss', u('0.005')]]);
});

test('offline cross valuation does not combine different intraminute lows or spend a later deposit', async t => {
    const f = await crossFixture(t);
    await f.open('BTCUSDT', '0.01'); await f.open('ETHUSDT', '0.1');
    let breach = false;
    f.hooks.history = async url => {
        if (!url.pathname.endsWith('/candlesticks')) { return []; }
        const btc = url.searchParams.get('contract').includes('BTC');
        const opening = btc ? '50000' : '2000';
        return fullMarkMinutes(url).map(c => ({ ...c, h: opening, o: opening,
            l: btc ? '40000' : '1500', c: btc && breach ? '42000' : opening }));
    };
    f.advance(150000); f.mark(); f.mark('ETHUSDT');
    const safe = await f.until(v => v.cross?.count === 2 && !v.recovery.BTCUSDT.recovering);
    assert.equal(safe.futures, u('69.65'));
    breach = true; f.advance(150000);
    await f.call('transfer', { actionId: 'deposit:late', quantity: u(20) });
    f.mark(); f.mark('ETHUSDT');
    const end = await f.until(v => !v.positions.BTCUSDT);
    assert.equal(end.futures, u(20));
    assert.equal(end.positions.ETHUSDT, undefined);
});

test('cross history resolves a double touch once at stop-loss and survives a later rebound', async t => {
    const f = await crossFixture(t);
    await f.open('BTCUSDT', '0.01', { stops: { takeProfit: u(51000), stopLoss: u(49000) } });
    f.hooks.history = async url => url.pathname.endsWith('/candlesticks')
        ? fullMarkMinutes(url).map(c => ({ ...c, h: '52000', l: '48000' })) : [];
    f.advance(150000); f.mark('BTCUSDT', '52000');
    const result = await f.until(v => !v.positions.BTCUSDT);
    assert.deepEqual(result.receipts.filter(r => r.reason).map(r => [r.reason, r.price, r.offline]), [['stopLoss', u(49000), true]]);
    assert.equal(f.state().orders.length, 0);
});

for (const side of ['buy', 'sell']) {
    test('100x ' + side + ': mark, return on margin, equity and partial-close receipts reconcile to the saved wallet', async t => {
        const f = await fixture(t);
        await f.call('transfer', { actionId: 'seed:margin', quantity: u(60) });
        const long = side === 'buy', symbol = 'BTCUSDT', closeSide = long ? 'sell' : 'buy';
        const entry = 50000, exit = long ? 50500 : 49500;
        f.mark(symbol, String(entry)); f.depth(symbol, 'futures', String(long ? entry : entry + 1));
        const order = (id, direction, intent, quantity) => f.call('order', { actionId: id, symbol, market: 'futures', mode: 'isolated',
            type: 'market', side: direction, intent, leverage: 100, price: u(entry), quantity: u(quantity),
            ...(intent === 'open' && { marginBudget: u(10) }) });
        const opened = await order('open:100x', side, 'open', '0.02');
        assert.deepEqual([opened.positions[symbol].basis, opened.positions[symbol].margin, opened.free.futures], [u(1000), u(10), u('49.5')]);
        f.advance(500); f.mark(symbol, String(long ? 49950 : 50050));
        const loss = await f.barrier();
        assert.deepEqual([loss.positions[symbol].pnl, loss.positions[symbol].roe, loss.totalFutures], [u(-1), u(-10), u('58.5')]);
        f.advance(500); f.mark(symbol, String(exit)); f.depth(symbol, 'futures', String(long ? exit + 1 : exit));
        const win = await f.barrier();
        assert.deepEqual([win.positions[symbol].pnl, win.positions[symbol].roe, win.totalFutures], [u(10), u(100), u('69.5')]);
        const partial = await order('close:half', closeSide, 'close', '0.01');
        assert.deepEqual([partial.positions[symbol].pnl, partial.positions[symbol].roe], [u(5), u(100)]);
        const closed = await order('close:rest', closeSide, 'close', '0.01');
        const saved = project(f.h.document().partitions[CRYPTO_PARTITION.key]);
        const net = long ? '8.995' : '9.005';
        assert.deepEqual(closed.receipts.filter(r => r.net !== undefined).map(r => [r.pnl, r.net, r.netRoe]),
            Array(2).fill([u(5), u(long ? '4.4975' : '4.5025'), u(long ? '89.95' : '90.05')]));
        assert.equal(saved.futuresUsdt, units('60') + units(net));
        assert.equal(closed.totalFutures, saved.futuresUsdt.toString());
        assert.equal(saved.positions[symbol], undefined);
    });
}

test('a saved position without a mark has no quoted profit or equity; free funds remain available', async t => {
    const f = await fixture(t);
    await f.call('transfer', { actionId: 'seed:margin', quantity: u(60) }); await f.open();
    await f.runtime.stopBackground();
    const restored = await f.runtime.activate({ isCurrent: () => true, post() {} });
    assert.deepEqual([restored.positions.BTCUSDT.pnl, restored.positions.BTCUSDT.roe, restored.totalFutures], [null, null, null]);
    assert.equal(restored.free.futures, u('49.975'));
});

test('disconnect, refresh and a new runtime preserve partially filled orders and cannot spend a public trade twice', { timeout: 10000 }, async t => {
    const f = await fixture(t); f.depth('BTCUSDT', 'spot');
    await f.call('order', { actionId: 'limit:kept', symbol: 'BTCUSDT', market: 'spot', type: 'limit',
        side: 'buy', intent: 'open', leverage: 1, price: u(40000), quantity: u('0.001') });
    const trade = (player, id) => player.feed(player.socket('data-stream'), 'btcusdt@aggTrade',
        { e: 'aggTrade', a: id, p: '40000', q: '0.0005', T: player.now(), m: true });
    trade(f, 101); await f.barrier();
    const firstBalance = f.state().spotUsdt;
    assert.equal(f.state().orders[0].remaining, units('0.0005'));
    f.socket('data-stream').onclose(); await f.barrier();
    assert.equal(available(f.state()).usdt, units('60'));
    await f.call('refresh');
    assert.equal(f.state().orders[0].id, 'limit:kept');
    await f.runtime.stopBackground();
    const h = await userEconomyHarness({ files: f.h.state.files, additionalPartitions: [CRYPTO_PARTITION] });
    const service = createTradingService(h.store(CRYPTO_PARTITION), h.transactions, h.economy), runtime = createTradingRuntime(service);
    t.after(async () => { await runtime.stopBackground(); service.dispose(); });
    f.advance(1000);
    await runtime.activate({ isCurrent: () => true, post() {} });
    const restarted = { ...f, service, state: () => project(service.data()),
        barrier: () => runtime.handleMessage({ type: 'crypto-trading/cancel', payload: { actionId: 'barrier:' + createStorageId(), orderId: 'absent' } }) };
    assert.equal(restarted.state().orders[0].remaining, units('0.0005'));
    restarted.depth('BTCUSDT', 'spot');
    trade(restarted, 101); await restarted.barrier();
    assert.equal(restarted.state().spotUsdt, firstBalance);
    restarted.advance(1); trade(restarted, 102); await restarted.barrier();
    assert.equal(restarted.state().orders.length, 0);
    assert.equal(restarted.state().assets.BTCUSDT, units('0.000999'));
    assert.equal(restarted.service.data().events.filter(e => e.kind === 'cancel').length, 0);
});

test('BTC history in flight never holds cancellation, spot, another contract or free-fund transfers; buffered liquidation survives rebound', { timeout: 10000 }, async t => {
    const f = await fixture(t); await f.call('transfer', { actionId: 'margin:seed', quantity: u(60) }); await f.open();
    f.depth('BTCUSDT', 'spot');
    await f.call('order', { actionId: 'limit:cancel', symbol: 'BTCUSDT', market: 'spot', type: 'limit',
        side: 'buy', intent: 'open', leverage: 1, price: u(30000), quantity: u('0.001') });
    const entered = gate(), release = gate();
    f.hooks.history = async () => { entered.resolve(); await release.promise; return []; };
    t.after(() => release.resolve());
    f.advance(6000); f.mark(); await entered.promise;
    try {
        await f.call('cancel', { actionId: 'cancel:waiting', orderId: 'limit:cancel' });
        await f.call('transfer', { actionId: 'withdraw:free', quantity: u(-10) });
        await f.open('ETHUSDT');
        f.depth('BTCUSDT', 'spot');
        await f.call('order', { actionId: 'spot:during', symbol: 'BTCUSDT', market: 'spot', type: 'market',
            side: 'buy', intent: 'open', leverage: 1, price: u(50000), quantity: u('0.0001') });
        f.advance(1000); f.mark('BTCUSDT', '100'); await f.barrier();
        f.advance(1000); f.mark(); await f.barrier();
        assert.ok(f.state().positions.ETHUSDT);
        assert.equal(f.state().orders.length, 0);
        assert.ok(f.state().assets.BTCUSDT > 0n);
        assert.equal((await f.barrier()).recovery.BTCUSDT.recovering, true);
    } finally { release.resolve(); }
    await f.until(state => !state.recovery.BTCUSDT.recovering);
    assert.equal(f.state().positions.BTCUSDT, undefined);
    assert.ok(f.state().positions.ETHUSDT);
    const receipt = f.state().receipts.find(e => e.kind === 'liquidate');
    assert.deepEqual([receipt.at, receipt.price, receipt.fee, receipt.offline], [f.now() - 1000, u(100), u(0), true]);
    assert.equal(f.service.data().events.filter(e => e.kind === 'liquidate').length, 1);
});

test('unpublished funding automatically retries with a later time boundary and debits exactly once against the current wallet', async t => {
    const f = await fixture(t); await f.call('transfer', { actionId: 'margin:seed', quantity: u(60) });
    const due = f.now() + 6000; await f.open('BTCUSDT', due);
    let published = false;
    f.hooks.history = async url => url.pathname.endsWith('funding_rate') && published
        ? [{ t: due / 1000, r: '0.001' }] : url.pathname.endsWith('candlesticks') ? [gateCandle(Math.floor(due / 60000) * 60000 - 60000)] : [];
    f.advance(6000); f.mark('BTCUSDT', '50000', due + 28800000);
    await f.until(state => state.recovery.BTCUSDT.failed);
    await f.call('transfer', { actionId: 'during:failure', quantity: u(-5) });
    published = true; f.advance(6000); f.mark();
    await f.until(state => !state.recovery.BTCUSDT.failed && !state.recovery.BTCUSDT.recovering);
    f.advance(1000); f.mark(); await f.barrier();
    assert.equal(f.service.data().events.filter(e => e.kind === 'funding').length, 1);
    assert.equal(f.state().futuresUsdt, units('44.925'));
    assert.ok(+f.requests.findLast(url => url.pathname.endsWith('funding_rate')).searchParams.get('to') * 1000 > due);
});

test('a transient history failure retains already observed liquidation evidence across its automatic retry', async t => {
    const f = await fixture(t); await f.call('transfer', { actionId: 'margin:seed', quantity: u(60) }); await f.open();
    let fail = true; f.hooks.history = async () => { if (fail) { throw new Error('temporary network error'); } return []; };
    f.advance(6000); f.mark('BTCUSDT', '100');
    await f.until(state => state.recovery.BTCUSDT.failed);
    f.advance(1000); f.mark(); await f.barrier();
    fail = false; f.advance(5000); f.mark();
    await f.until(state => !state.recovery.BTCUSDT.failed && !state.recovery.BTCUSDT.recovering);
    assert.equal(f.state().positions.BTCUSDT, undefined);
    assert.equal(f.service.data().events.filter(e => e.kind === 'liquidate').length, 1);
});

test('stopping during history fetch invalidates a late response and retains the original position for restart', async t => {
    const f = await fixture(t); await f.call('transfer', { actionId: 'margin:seed', quantity: u(60) }); await f.open();
    const entered = gate(), release = gate();
    f.hooks.history = async () => { entered.resolve(); await release.promise; return []; };
    f.advance(6000); f.mark('BTCUSDT', '100'); await entered.promise;
    const before = structuredClone(f.service.data()), stopping = f.runtime.stopBackground();
    release.resolve(); await stopping;
    assert.deepEqual(f.service.data(), before);
    assert.ok(f.state().positions.BTCUSDT);
});

test('explicit current-price recovery invalidates an in-flight historical result for that position', async t => {
    const f = await fixture(t); await f.call('transfer', { actionId: 'margin:seed', quantity: u(60) }); await f.open();
    f.advance(130000); f.mark();
    await f.until(state => state.recovery.BTCUSDT.missingHistory);
    const entered = gate(), release = gate(), returned = gate();
    f.hooks.history = async url => {
        if (url.pathname.endsWith('funding_rate')) { entered.resolve(); await release.promise; return []; }
        returned.resolve(); return fullMarkMinutes(url, () => '100');
    };
    f.advance(6000); f.mark(); await entered.promise;
    await f.call('resume', { actionId: 'resume:explicit', symbol: 'BTCUSDT' });
    const resumed = structuredClone(f.service.data());
    release.resolve(); await returned.promise;
    for (let i = 0; i < 5; i++) { await setImmediate(); await f.barrier(); }
    assert.deepEqual(f.service.data(), resumed);
    assert.ok(f.state().positions.BTCUSDT);
});

test('fast history, delayed history and a failed write settle the same trigger price, fee and saved balance', async t => {
    const f = await fixture(t);
    await f.call('transfer', { actionId: 'margin:seed', quantity: u(60) });
    const results = [];
    for (const scenario of ['fast', 'delayed', 'rejected', 'unknown', 'accepted-without-reply']) {
        await f.open();
        const entered = gate(), release = gate();
        f.hooks.history = async url => {
            if (url.pathname.endsWith('funding_rate')) { entered.resolve(); await release.promise; return []; }
            return fullMarkMinutes(url);
        };
        f.advance(6000); f.mark(); await entered.promise;
        if (scenario === 'fast') { release.resolve(); await f.until(s => !s.recovery.BTCUSDT.recovering); }
        const openingBalance = f.state().futuresUsdt;
        f.advance(1000); const trigger = f.now();
        f.depth('BTCUSDT', 'futures', '40100'); f.mark('BTCUSDT', '40100'); await f.barrier();
        f.advance(1000); f.depth(); f.mark(); await f.barrier();
        if (scenario === 'rejected' || scenario === 'unknown' || scenario === 'accepted-without-reply') { f.h.state.mode = scenario; }
        release.resolve();
        if (scenario === 'rejected' || scenario === 'unknown') {
            for (let i = 0; i < 10 && !f.posted()?.recovery.BTCUSDT.failed; i++) { await new Promise(resolve => setTimeout(resolve, 50)); }
            assert.ok(f.posted()?.recovery.BTCUSDT.failed && f.posted().positions.BTCUSDT);
            f.h.state.mode = 'confirmed'; f.advance(6000); f.mark();
        }
        await f.until(s => !s.positions.BTCUSDT && !s.recovery.BTCUSDT.recovering).catch(error => {
            throw new Error(scenario + ': ' + JSON.stringify(f.posted()?.recovery.BTCUSDT), { cause: error });
        });
        f.h.state.mode = 'confirmed';
        const saved = project(f.h.document().partitions[CRYPTO_PARTITION.key]);
        const receipt = saved.receipts.find(r => r.kind === 'liquidate' && r.at === trigger);
        assert.ok(receipt);
        results.push([receipt.price, receipt.fee, receipt.offline, (saved.futuresUsdt - openingBalance).toString()]);
        assert.equal(saved.positions.BTCUSDT, undefined);
        f.advance(1000);
    }
    assert.deepEqual(results, Array(5).fill([u(40099), u('0.099'), false, u(0)]));
});

test('continuing after missing candles settles a known trigger and the published funding before it', async t => {
    const f = await fixture(t); await f.call('transfer', { actionId: 'margin:seed', quantity: u(60) });
    const due = f.now() + 60000; await f.open('BTCUSDT', due);
    f.hooks.history = async url => url.pathname.endsWith('funding_rate') ? [{ t: due / 1000, r: '0.001' }] : [gateCandle(Math.floor(due / 60000) * 60000 - 60000)];
    f.advance(130000); const at = f.now(); f.mark('BTCUSDT', '39000', due + 28800000);
    await f.until(s => s.recovery.BTCUSDT.missingHistory);
    f.advance(1000); f.depth(); f.mark('BTCUSDT', '50000', due + 28800000); await f.barrier();
    await f.call('resume', { actionId: 'resume:known', symbol: 'BTCUSDT' });
    const saved = project(f.h.document().partitions[CRYPTO_PARTITION.key]);
    assert.equal(saved.positions.BTCUSDT, undefined);
    assert.deepEqual(saved.receipts.filter(r => r.kind === 'liquidate' || r.kind === 'funding').map(r => [r.kind, r.at, r.change ?? r.price]),
        [['funding', due, u('-0.05')], ['liquidate', at, u(39000)]]);
    assert.ok(f.service.data().events.some(e => e.kind === 'check' && e.gap));
});

test('a missing middle or final funding period holds the checkpoint until all three are settled exactly once', async t => {
    const f = await fixture(t); await f.call('transfer', { actionId: 'margin:seed', quantity: u(60) });
    const interval = 28800000, first = f.now() + 6000, second = first + interval, third = second + interval; await f.open('BTCUSDT', first);
    let periods = [first];
    f.hooks.history = async url => {
        if (url.pathname.endsWith('funding_rate')) {
            return periods.map(at => ({ t: at / 1000, r: '0.001' }));
        }

        return fullMarkMinutes(url);
    };
    f.advance(second + 1000 - f.now()); f.mark('BTCUSDT', '50000', second + interval);
    await f.until(s => s.recovery.BTCUSDT.failed);
    assert.ok(f.state().checks.BTCUSDT.at < second);
    periods = [first, third]; f.advance(third + 1000 - f.now()); f.mark('BTCUSDT', '50000', third + interval);
    await f.barrier();
    await f.until(state => state.recovery.BTCUSDT.failed && !state.recovery.BTCUSDT.recovering);
    assert.ok(f.state().checks.BTCUSDT.at < second);
    periods = [first, second, third]; f.advance(6000); f.mark('BTCUSDT', '50000', third + interval);
    await f.until(s => !s.recovery.BTCUSDT.failed && !s.recovery.BTCUSDT.recovering);
    assert.deepEqual(f.state().receipts.filter(e => e.kind === 'funding').map(e => [e.at, e.change]), periods.map(at => [at, u('-0.05')]));
    assert.equal(f.state().futuresUsdt, units('49.825'));
});

for (const sequence of ['history-first', 'deposit-first']) {
    test('late deposits cannot rescue a previously liquidated position: ' + sequence, async t => {
        const f = await fixture(t); await f.call('transfer', { actionId: 'margin:seed', quantity: u(40) });
        const due = f.now() + 60000; await f.open('BTCUSDT', due);
        await f.call('transfer', { actionId: 'withdraw:all', quantity: (-f.state().futuresUsdt).toString() });
        const entered = gate(), release = gate();
        f.hooks.history = async url => {
            if (url.pathname.endsWith('funding_rate')) {
                entered.resolve(); await release.promise; return [{ t: due / 1000, r: '0.001' }];
            }
            return fullMarkMinutes(url, at => at > due ? '40170' : '50000');
        };
        f.advance(240000); f.mark('BTCUSDT', '50000', due + 28800000); await entered.promise;
        const deposit = () => f.call('transfer', { actionId: 'deposit:later', quantity: u(10) });
        try { if (sequence === 'deposit-first') { await deposit(); } } finally { release.resolve(); }
        await f.until(s => !s.recovery.BTCUSDT.recovering && !s.recovery.BTCUSDT.failed);
        if (sequence === 'history-first') { await deposit(); }
        const saved = project(f.h.document().partitions[CRYPTO_PARTITION.key]);
        assert.equal(saved.positions.BTCUSDT, undefined); assert.equal(saved.futuresUsdt, units('10'));
        assert.equal(saved.receipts.filter(e => e.kind === 'liquidate').length, 1);
        assert.equal(f.service.data().events.find(e => e.kind === 'funding').freeDebit, '0');
    });
}

for (const mode of ['rejected', 'unknown', 'accepted-without-reply']) {
    test('a matched order retries its original fill without another public trade: ' + mode, async t => {
        const f = await fixture(t);
        f.depth('BTCUSDT', 'spot');
        await f.call('order', { actionId: 'limit:original', symbol: 'BTCUSDT', market: 'spot', type: 'limit',
            side: 'buy', intent: 'open', leverage: 1, price: u(40000), quantity: u('0.001') });
        t.mock.timers.enable({ apis: ['setTimeout'] });
        const ws = f.socket('data-stream'); f.h.state.mode = mode;
        const print = () => f.feed(ws, 'btcusdt@aggTrade', { e: 'aggTrade', a: 501, p: '40000', q: '0.0005', T: f.now(), m: true });
        print(); await setImmediate(); print(); await setImmediate();
        f.h.state.mode = 'confirmed'; f.advance(6000); t.mock.timers.tick(6000); await setImmediate(); await f.barrier();
        const saved = project(f.h.document().partitions[CRYPTO_PARTITION.key]);
        assert.equal(saved.orders[0].remaining, units('0.0005')); assert.equal(saved.spotUsdt, units('80'));
        assert.equal(saved.receipts.filter(e => e.kind === 'fill').length, 1); assert.equal(f.socket('data-stream'), ws);
    });
}

test('a pending maker open settles its captured risk mark before a later rebound or cancellation', async t => {
    const f = await fixture(t); await f.call('transfer', { actionId: 'margin:seed', quantity: u(60) });
    f.depth(); f.mark(); await f.barrier();
    await f.call('order', { actionId: 'maker:open', symbol: 'BTCUSDT', market: 'futures', mode: 'isolated', type: 'limit',
        side: 'buy', intent: 'open', leverage: 5, price: u(49000), quantity: u('0.001') });
    f.h.state.mode = 'rejected'; f.advance(1);
    pushGate(f.socket('fx-ws.'), 'trades', [{ id: 501, contract: 'BTC_USDT', price: '49000', size: -10, create_time_ms: f.now() }]);
    await setImmediate(); f.advance(1000); f.depth('BTCUSDT', 'futures', '39000'); f.mark('BTCUSDT', '39000');
    f.advance(1000); f.depth(); f.mark(); await setImmediate();
    f.h.state.mode = 'confirmed';
    await f.call('cancel', { actionId: 'cancel:after', orderId: 'maker:open' });
    const saved = project(f.h.document().partitions[CRYPTO_PARTITION.key]);
    assert.equal(saved.positions.BTCUSDT, undefined); assert.equal(saved.orders.length, 0);
    assert.deepEqual(saved.receipts.filter(r => r.symbol).map(r => [r.kind, r.price]), [['fill', u(49000)], ['liquidate', u(38999)]]);
});

test('a single stale depth stream resets only its own queue and rejects trades from before its fresh snapshot', async t => {
    const f = await fixture(t); f.depth('BTCUSDT', 'spot');
    await f.call('order', { actionId: 'limit:stale-book', symbol: 'BTCUSDT', market: 'spot', type: 'limit',
        side: 'buy', intent: 'open', leverage: 1, price: u(40000), quantity: u('0.001') });
    f.advance(6000); f.depth('ETHUSDT', 'spot'); const staleAt = f.now();
    f.advance(300); f.depth('BTCUSDT', 'spot');
    const trade = (id, at) => f.feed(f.socket('data-stream'), 'btcusdt@aggTrade',
        { e: 'aggTrade', a: id, p: '40000', q: '0.001', T: at, m: true });
    trade(1, staleAt); await f.barrier(); assert.equal(f.state().orders[0].remaining, units('0.001'));
    f.advance(1); trade(2, f.now()); await f.barrier(); assert.equal(f.state().orders.length, 0);
});

test('the first specification failure retries in the background and an order works without reconnecting', async t => {
    const f = await fixture(t);
    await f.runtime.stopBackground();
    // A cold market instance must have no cached trading specifications.
    let failed = 0;
    f.hooks.metadata = async () => { failed++; throw new Error('offline'); };
    const runtime = createTradingRuntime(f.service);
    t.after(() => runtime.stopBackground());
    await runtime.activate({ isCurrent: () => true, post() {} });
    await setImmediate();
    const socket = f.socket('data-stream');
    const call = (type, payload) => runtime.handleMessage({ type: 'crypto-trading/' + type, payload });
    const barrier = () => call('cancel', { actionId: 'barrier:' + createStorageId(), orderId: 'absent' });
    assert.ok(failed > 0);
    assert.equal((await barrier()).specifications.spot.BTCUSDT, undefined);
    f.hooks.metadata = async () => {};
    f.advance(6000); f.depth('BTCUSDT', 'spot');
    const deadline = performance.now() + 2500;
    while (!(await barrier()).specifications.spot.BTCUSDT && performance.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    await call('order', { actionId: 'limit:after-metadata', symbol: 'BTCUSDT', market: 'spot', type: 'limit',
        side: 'buy', intent: 'open', leverage: 1, price: u(40000), quantity: u('0.001') });
    assert.equal(f.socket('data-stream'), socket);
    assert.equal(f.state().orders.length, 1);
});
