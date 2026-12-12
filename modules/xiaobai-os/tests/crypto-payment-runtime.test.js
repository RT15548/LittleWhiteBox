import { gateMetadata, gateTickerRow, gateBook, pushGate } from './fixtures/gate-market.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createTradingRuntime } from '../apps/crypto-trading/host/runtime.js';
import { createTradingService } from '../apps/crypto-trading/application/service.js';
import { CRYPTO_PARTITION } from '../apps/crypto-trading/partition.js';
import { createPayments } from '../apps/crypto-trading/payments/service.js';
import { createTransferClient } from '../apps/crypto-trading/payments/client.js';
import { createStorageId } from '../kernel/identity.js';
import { SYMBOLS } from '../domains/crypto-trading/instruments.js';
import { project } from '../domains/crypto-trading/ledger.js';
import { units } from '../domains/crypto-trading/money.js';
import { userEconomyHarness } from './user-economy-harness.js';
import worker from '../apps/crypto-trading/transfer-worker/worker.mjs';
import { createD1TestDatabase } from '../apps/crypto-trading/transfer-worker/tests/d1-harness.js';

// Contracts: crypto-trading-app-target-design.md, 收付款与撮合/仓位核对交错.
const u = value => units(String(value)).toString();
const gate = () => Promise.withResolvers();
async function fixture(t) {
    const db = createD1TestDatabase(t);
    const hooks = { cloud: async () => {}, afterCloud: () => {}, history: async () => [] }, sockets = [];
    const info = { symbols: SYMBOLS.map(symbol => ({ symbol, filters: [
        { filterType: 'PRICE_FILTER', minPrice: '0.01', maxPrice: '10000000', tickSize: '0.01' },
        { filterType: 'LOT_SIZE', minQty: '0.00001', maxQty: '9000', stepSize: '0.00001' },
        { filterType: 'NOTIONAL', minNotional: '5' },
    ] })) };
    const cloud = async (url, init) => {
        const path = new URL(url).pathname;
        await hooks.cloud(path, init);
        const result = await worker.fetch(new Request(url, init), { DB: db.DB });
        hooks.afterCloud(path); return result;
    };
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        if (String(url).includes('workers.dev')) { return cloud(url, init); }
        const gateRow = gateMetadata(url, Object.fromEntries(SYMBOLS.map(s => [s, 50]))); if (gateRow) { return Response.json(gateRow); }
        return Response.json(String(url).includes('exchangeInfo') ? info : await hooks.history(url));
    });
    t.mock.property(globalThis, 'WebSocket', class { constructor(url) { this.url = url; sockets.push(this); } close() {} });
    const h = await userEconomyHarness({ additionalPartitions: [CRYPTO_PARTITION] });
    const service = createTradingService(h.store(CRYPTO_PARTITION), h.transactions, h.economy), runtime = createTradingRuntime(service);
    const other = await userEconomyHarness({ additionalPartitions: [CRYPTO_PARTITION] });
    const otherService = createTradingService(other.store(CRYPTO_PARTITION), other.transactions, other.economy);
    await otherService.prepare();
    const recipient = createPayments(otherService, () => {}, createTransferClient(cloud));
    await recipient.sync(() => true);
    t.after(async () => { await runtime.stopBackground(); service.dispose(); otherService.dispose(); await recipient.stop(); });
    await runtime.activate({ isCurrent: () => true, post() {} });
    const call = (type, payload = {}) => runtime.handleMessage({ type: 'crypto-trading/' + type, payload });
    await call('exchange', { actionId: 'review:fund', coins: 100 }); await call('payments/sync');
    const send = () => call('payments/send', { id: createStorageId(), recipient: recipient.view().account, quantity: u(7) });
    const feed = (socket, stream, data) => socket.onmessage({ data: JSON.stringify({ stream, data }) });
    const barrier = () => call('cancel', { actionId: 'barrier:' + createStorageId(), orderId: 'absent' });
    return { h, service, runtime, hooks, sockets, call, send, feed, barrier };
}

test('a payment save overlapping a matching trade preserves the fill and never cancels unrelated orders', async t => {
    const f = await fixture(t), spot = f.sockets.find(s => s.url.includes('data-stream'));
    f.feed(spot, 'btcusdt@depth20@100ms', { lastUpdateId: 1, bids: [['49999', '2']], asks: [['50000', '2']] });
    for (const price of [40000, 30000]) {
        await f.call('order', { actionId: 'limit:' + price, symbol: 'BTCUSDT', market: 'spot', type: 'limit', side: 'buy', intent: 'open',
            leverage: 1, price: u(price), quantity: u('0.001') });
    }
    const entered = gate(), release = gate(), replace = f.h.storage.replace;
    let blocked = false;
    f.h.storage.replace = async (name, value) => {
        if (!blocked && value.partitions['crypto-trading']?.events.some(e => e.kind === 'payment')) {
            blocked = true; entered.resolve(); await release.promise;
        }
        return replace(name, value);
    };
    const send = f.send(); await entered.promise;
    f.feed(spot, 'btcusdt@aggTrade', { e: 'aggTrade', a: 101, p: '40000', q: '0.01', T: Date.now(), m: true });
    await setImmediate(); release.resolve(); await send; await f.barrier(); await f.barrier();
    const state = project(f.service.data());
    assert.equal(state.assets.BTCUSDT > 0n, true);
    assert.deepEqual(state.orders.map(o => o.id), ['limit:30000']);
    assert.equal(f.service.data().events.some(e => e.kind === 'cancel'), false);
});

test('payments overlapping offline risk reconciliation cannot suppress liquidation or leave recovery failed', async t => {
    let now = 1800000000000; t.mock.method(Date, 'now', () => now);
    const f = await fixture(t), ticks = f.sockets.find(s => s.url.includes('fx-ws.'));
    await f.call('transfer', { actionId: 'margin:fund', quantity: u(60) });
    const mark = price => pushGate(ticks, 'tickers', [gateTickerRow('BTCUSDT', price, now)]);
    mark('50000'); gateBook(ticks, 'BTCUSDT', 1, 49999, 50000, now);
    await f.call('order', { actionId: 'futures:open', symbol: 'BTCUSDT', market: 'futures', mode: 'isolated', type: 'market', side: 'buy', intent: 'open', leverage: 5, price: u(50000), quantity: u('0.001') });
    const entered = gate(), release = gate(), verified = gate();
    f.hooks.history = async () => { entered.resolve(); await release.promise; return []; };
    f.hooks.afterCloud = path => { if (path.startsWith('/v1/accounts/')) { verified.resolve(); } };
    now += 6000; mark('100'); await entered.promise;
    const sending = f.send(); await verified.promise; await setImmediate(); release.resolve(); await sending;
    const result = await f.barrier(); now += 1000; mark('100'); await f.barrier();
    assert.equal(result.recovery.BTCUSDT.failed, false);
    assert.equal(project(f.service.data()).positions.BTCUSDT, undefined);
    assert.equal(f.service.data().events.filter(e => e.kind === 'liquidate').length, 1);
});

test('waiting for CF never occupies the market queue and a failed payment stays local to payments', async t => {
    const f = await fixture(t), entered = gate(), release = gate();
    f.hooks.cloud = async path => { if (path.startsWith('/v1/accounts/')) { entered.resolve(); await release.promise; throw new Error('offline'); } };
    const sending = f.send(); const rejected = assert.rejects(sending, /payment_network/); await entered.promise;
    try {
        await f.call('transfer', { actionId: 'still:trade', quantity: u(9) });
        assert.equal(project(f.service.data()).futuresUsdt, units('9'));
    } finally { release.resolve(); }
    await rejected;
    const state = await f.barrier();
    assert.equal(state.message, ''); assert.ok(state.payments.error);
});
