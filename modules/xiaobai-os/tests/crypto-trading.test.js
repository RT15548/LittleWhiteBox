import { contractLimit } from '../domains/crypto-trading/rules.js';
import { gateCandle } from './fixtures/gate-market.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { units as parseUnits, decimal, UNIT } from '../domains/crypto-trading/money.js';
import { project, available, validateTrading, liquidationPrice, atRisk } from '../domains/crypto-trading/ledger.js';
import { executeOrder, MakerQueue, validateOrder } from '../domains/crypto-trading/orders.js';
import { createTradingService } from '../apps/crypto-trading/application/service.js';
import { CRYPTO_PARTITION } from '../apps/crypto-trading/partition.js';
import { userEconomyHarness } from './user-economy-harness.js';
import { recoveryEvents, loadRecoveryHistory, applyRecoveryHistory } from '../apps/crypto-trading/application/recovery.js';
import { createMarket } from '../apps/crypto-trading/market/index.js';

// Contracts and costs: docs/crypto-trading-app-target-design.md §7.
const units = value => parseUnits(String(value));
const u = value => units(value).toString();
const spec = { tick: u('0.01'), minPrice: u('0.01'), maxPrice: u(10000000), step: u('0.00001'), marketStep: u('0.00001'), minQty: u('0.00001'), maxQty: u(1000), marketMinQty: u('0.00001'), marketMaxQty: u(1000), minNotional: u(5) };
const book = (market = 'spot', price = '50000', quantity = '2') => ({ symbol: 'BTCUSDT', market, at: 1000, sequence: '1', bids: [[u(price), u(quantity)]], asks: [[u(price), u(quantity)]] });
const order = (id, changes = {}) => ({ id, mode: 'isolated', symbol: 'BTCUSDT', at: 1000, market: 'spot', side: 'buy', intent: 'open', type: 'market', price: u(50000), quantity: u('0.001'), leverage: 5, ...changes });
function funded(coins = 10000) { return { version: 4, events: [{ kind: 'exchange', id: 'fund', at: 1, coins }] }; }
function run(data, o, b = book(o.market), rule = spec) { validateOrder(data, o, rule, b, 1000); data.events.push(...executeOrder(data, o, b, rule)); validateTrading(data); }

test('spot round trip charges received assets and leaves an exact redeemable balance', () => {
    const data = funded(100);
    run(data, order('buy'));
    assert.equal(project(data).assets.BTCUSDT, units('0.000999'));
    run(data, order('sell', { side: 'sell', quantity: u('0.000999') }), book(), { ...spec, step: u('0.000001'), marketStep: u('0.000001') });
    const state = project(data);
    assert.equal(state.assets.BTCUSDT, 0n);
    assert.equal(decimal(state.spotUsdt), '99.90005');
    assert.equal(decimal(state.fees), '0.09995');
});

test('market fills walk depth; unfilled remainder cancels without fabricated liquidity', () => {
    const data = funded();
    const depth = book(); depth.asks = [[u(50000), u('0.001')], [u(50010), u('0.001')]];
    run(data, order('depth', { quantity: u('0.003') }), depth);
    assert.equal(project(data).orders.length, 0);
    assert.equal(project(data).spotUsdt, units('9899.99'));
    assert.equal(data.events.filter(e => e.kind === 'fill').length, 2);
});

test('passive orders consume observed queue once; partial cancel releases only remaining funds', () => {
    const data = funded(); const queue = new MakerQueue(), depth = book();
    depth.bids = [[u(49000), u('0.002')]];
    const o = order('limit', { type: 'limit', price: u(49000), quantity: u('0.002') });
    run(data, o, depth); queue.add(data, o.id, depth);
    const trade = { symbol: 'BTCUSDT', market: 'spot', at: 1001, id: '1', seller: true, price: u(49000), quantity: u('0.003') };
    data.events.push(...queue.match(project(data), trade));
    assert.equal(project(data).orders[0].remaining, units('0.001'));
    assert.deepEqual(queue.match(project(data), trade), []);
    data.events.push({ kind: 'cancel', id: 'cancel', at: 1002, orderId: o.id, reason: 'user' });
    assert.equal(available(project(data)).usdt, units(9951));
    assert.equal(project(data).assets.BTCUSDT, units('0.000999'));
});

test('same price local orders do not multiply the same trade volume', () => {
    const data = funded(), queue = new MakerQueue(), depth = book(); depth.bids = [[u(49000), u('0.001')]];
    for (const id of ['first', 'second']) { run(data, order(id, { type: 'limit', price: u(49000) }), depth); queue.add(data, id, depth); }
    const fills = queue.match(project(data), { symbol: 'BTCUSDT', market: 'spot', at: 1001, id: '1', seller: true, price: u(49000), quantity: u('0.0025') });
    assert.equal(fills.reduce((sum, e) => sum + BigInt(e.quantity), 0n), units('0.0015'));
});

test('perpetual winning direction can net lose after both fees; partial closes account exactly once', () => {
    const data = funded(); data.events.push({ kind: 'transfer', id: 'transfer', at: 2, quantity: u(1000) });
    run(data, order('open', { market: 'futures', quantity: u('0.2'), leverage: 20 }));
    for (const [id, quantity] of [['close1', '0.1'], ['close2', '0.1']]) {
        run(data, order(id, { market: 'futures', side: 'sell', intent: 'close', price: u(50040), quantity: u(quantity), leverage: 20 }), book('futures', '50040'));
    }
    const s = project(data);
    assert.equal(s.positions.BTCUSDT, undefined);
    assert.equal(s.futuresUsdt, units('997.996'));
    assert.equal(s.receipts.filter(r => r.net).reduce((sum, r) => sum + BigInt(r.net), 0n), units('-2.004'));
    assert.throws(() => run(data, order('overclose', { market: 'futures', intent: 'close', side: 'sell' })), /trade_position/);
});

test('isolated liquidation, funding and sign changes never debit spot or the external wallet', () => {
    for (const side of ['buy', 'sell']) {
        const data = funded(); data.events.push({ kind: 'transfer', id: 'transfer', at: 2, quantity: u(1000) });
        run(data, order('open', { market: 'futures', side, leverage: 20, quantity: u('0.2') }));
        data.events.push({ kind: 'funding', symbol: 'BTCUSDT', id: 'funding:1', at: 1001, price: u(50000), rate: u('0.001'), freeDebit: side === 'buy' ? u(10) : '0' });
        const s = project(data), p = s.positions.BTCUSDT;
        assert.equal(s.receipts.at(-1).change, u(side === 'buy' ? -10 : 10));
        const mark = side === 'buy' ? units(40000) : units(60000);
        assert.ok(atRisk(p, mark));
        assert.ok(liquidationPrice(p) > 0n);
        data.events.push({ kind: 'liquidate', symbol: 'BTCUSDT', id: 'liquidation', at: 1002, price: mark.toString(), offline: false });
        const after = project(data); validateTrading(data);
        assert.equal(after.spotUsdt, units(9000)); assert.equal(after.positions.BTCUSDT, undefined);
        assert.equal(after.futuresUsdt, s.futuresUsdt);
    }
});

test('wrong market, stale book, overspend and frozen withdrawal are rejected', () => {
    const data = funded(100);
    assert.throws(() => validateOrder(data, order('wrong'), spec, book('futures'), 1000), /trade_stale/);
    assert.throws(() => validateOrder(data, order('stale'), spec, book(), 9000), /trade_stale/);
    assert.throws(() => run(data, order('overspend', { quantity: u(1) })), /trade_balance/);
    run(data, order('pending', { type: 'limit', price: u(49000), quantity: u('0.002') }));
    assert.equal(available(project(data)).usdt, units(2));
});

test('exact margin plus fee buys the complete market lot; one unit short cannot spend it', () => {
    const rule = { ...spec, step: u('0.001'), marketStep: u('0.001'), minNotional: u(100) };
    const buy = order('exact', { market: 'futures', price: u(100000), quantity: u('0.001') });
    for (const offset of [0n, -1n]) {
        const data = funded(100);
        data.events.push({ kind: 'transfer', id: 't', at: 2, quantity: (units('20.05') + offset).toString() });
        const trade = () => run(data, buy, book('futures', '100000'), rule);
        if (offset < 0n) { assert.throws(trade, /trade_balance/); continue; }
        trade(); const state = project(data);
        assert.equal(state.positions.BTCUSDT.quantity, units('0.001')); assert.equal(state.futuresUsdt, 0n);
    }
});

test('slippage cannot create fractional contract lots or bypass exposure limits through a distant limit price', () => {
    const data = funded(100);
    data.events.push({ kind: 'transfer', id: 'transfer', at: 2, quantity: u(100) });
    const depth = book('futures'); depth.asks = [[u(50000), u('0.001')], [u(70000), u('0.01')]];
    const rule = { ...spec, step: u('0.001'), marketStep: u('0.001') };
    run(data, order('slip', { market: 'futures', quantity: u('0.009') }), depth, rule);
    const state = project(data);
    assert.equal(state.orders.length, 0);
    assert.equal(state.positions.BTCUSDT.quantity % units('0.001'), 0n);
    assert.ok(state.futuresUsdt >= 0n);
    const rich = funded(1000000); rich.events.push({ kind: 'transfer', id: 't', at: 2, quantity: u(1000000) });
    assert.throws(() => run(rich, order('low', { market: 'futures', type: 'limit', price: u(1000), quantity: (contractLimit('BTCUSDT') * UNIT / units(50000) + units('0.001')).toString() })), /trade_limit/);
    // The boundary must reflect the tier reached by the position, including short price growth.
    const p = { symbol: 'BTCUSDT', side: 'sell', quantity: contractLimit('BTCUSDT') * UNIT / units(50000), basis: contractLimit('BTCUSDT'), margin: contractLimit('BTCUSDT'), leverage: 1, openFees: 0n, funding: 0n, openedAt: 1 };
    const trigger = liquidationPrice(p);
    assert.equal(atRisk(p, trigger - units('0.01')), false);
    assert.equal(atRisk(p, trigger + units('0.01')), true);
});

test('opening with a margin budget rejects higher execution cost without debiting the wallet', () => {
    const data = funded(200);
    data.events.push({ kind: 'transfer', id: 'fund-contract', at: 2, quantity: u(100) });
    const o = order('margin', { market: 'futures' }), depth = book('futures');
    depth.asks = [[u(50000), u('0.0005')], [u(50100), u('0.0005')]];
    assert.throws(() => executeOrder(data, o, structuredClone(depth), spec, units(10)), /trade_margin_budget/);
    assert.equal(project(data).futuresUsdt, units(100));
    data.events.push(...executeOrder(data, o, depth, spec, units('10.01')));
    const state = project(data);
    assert.equal(state.positions.BTCUSDT.margin, units('10.01'));
    assert.equal(state.positions.BTCUSDT.margin + state.futuresUsdt + state.fees, units(100));
});

test('stale depth reports a disconnect immediately even if WebSocket close never completes', async t => {
    const original = globalThis.WebSocket, sockets = [], disconnected = [];
    globalThis.WebSocket = class {
        constructor(url) { this.url = url; sockets.push(this); }
        close() {} // A dead transport never acknowledges its closing handshake.
    };
    t.after(() => { globalThis.WebSocket = original; });
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1000 });
    t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ symbols: [{ symbol: 'BTCUSDT', filters: [
        { filterType: 'PRICE_FILTER', tickSize: '0.01', minPrice: '0.01', maxPrice: '1000000' },
        { filterType: 'LOT_SIZE', minQty: '0.00001', maxQty: '100', stepSize: '0.00001' },
        { filterType: 'MIN_NOTIONAL', minNotional: '5' },
    ] }] }) }));
    const market = createMarket({ book() {}, trade() {}, mark() {}, changed() {}, error() {}, disconnected: name => disconnected.push(name) });
    t.after(() => market.stop());
    market.start();
    const socket = sockets.find(s => s.url.includes('data-stream'));
    socket.onmessage({ data: JSON.stringify({ stream: 'btcusdt@depth20@100ms', data: { lastUpdateId: 1, bids: [['50000', '1']], asks: [['50001', '1']] } }) });
    t.mock.timers.tick(4000);
    socket.onmessage({ data: JSON.stringify({ stream: 'ethusdt@depth20@100ms', data: { lastUpdateId: 1, bids: [['2000', '1']], asks: [['2001', '1']] } }) });
    t.mock.timers.tick(2000);
    assert.deepEqual(disconnected, []); // One quiet symbol must not disconnect a live shared stream.
    t.mock.timers.tick(4000);
    assert.deepEqual(disconnected, ['spot']);
    assert.equal(market.books.spot.BTCUSDT, undefined);
    market.stop();
});

test('wallet conversion is one atomic user-file action, survives unknown save and chat switches', async () => {
    const h = await userEconomyHarness({ additionalPartitions: [CRYPTO_PARTITION] });
    const service = createTradingService(h.store(CRYPTO_PARTITION), h.transactions, h.economy);
    await service.prepare();
    await service.exchange('exchange:one', 80);
    await service.exchange('exchange:one', 80);
    assert.equal(h.economy.getPlayerBalance(), 20);
    h.switchStory('other'); await service.prepare();
    assert.equal(project(service.data()).spotUsdt, 80n * UNIT);
    h.state.mode = 'unknown';
    await assert.rejects(service.exchange('exchange:two', -20));
    assert.equal(h.economy.getPlayerBalance(), 20);
    h.state.mode = 'confirmed'; await service.recover();
    await service.exchange('exchange:two', -20);
    assert.equal(h.economy.getPlayerBalance(), 40);
    assert.equal(project(service.data()).spotUsdt, units(60));
    await assert.rejects(service.transfer('transfer:too-much', u(61)), /trade_balance/);
    await service.transfer('transfer:valid', u('0.45'));
    assert.equal(project(service.data()).spotUsdt, units('59.55'));
    await assert.rejects(service.exchange('exchange:fraction', 0.5), /trade_amount/);
});

test('offline full-minute breach survives rebound; ambiguous partial-minute low never fabricates a liquidation', async t => {
    const data = funded(); data.events.push({ kind: 'transfer', id: 'transfer', at: 2, quantity: u(1000) });
    run(data, order('open', { market: 'futures', leverage: 20, quantity: u('0.2') }));
    let breach = true;
    t.mock.method(Date, 'now', () => 240000);
    t.mock.method(globalThis, 'fetch', async url => ({ ok: true, json: async () => String(url).includes('funding_rate') ? [] : [
        gateCandle(0, '50000', '30000'),
        gateCandle(60000, '50000', breach ? '30000' : '49990'),
    ] }));
    const events = await recoveryEvents(data, 'BTCUSDT', 120000, u(50000));
    assert.equal(events.filter(e => e.kind === 'liquidate').length, 1);
    assert.equal(project({ ...data, events: [...data.events, ...events] }).positions.BTCUSDT, undefined);
    breach = false;
    const partial = await recoveryEvents(data, 'BTCUSDT', 120000, u(50000));
    assert.equal(partial.some(e => e.kind === 'liquidate'), false);
    await assert.rejects(recoveryEvents(data, 'BTCUSDT', 120000, u(50000), undefined, 60000), /trade_funding_pending/);
});

test('funding is signed, deduplicated and missing historical evidence cannot be silently skipped', async t => {
    const data = funded(); data.events.push({ kind: 'transfer', id: 'transfer', at: 2, quantity: u(1000) });
    run(data, order('open', { market: 'futures', leverage: 20, quantity: u('0.2') }));
    let missing = false;
    t.mock.method(Date, 'now', () => 240000);
    t.mock.method(globalThis, 'fetch', async url => ({ ok: true, json: async () => String(url).includes('funding_rate')
        ? [{ t: 60, r: '0.001' }]
        : missing ? [] : [gateCandle(0), gateCandle(60000)] }));
    const events = await recoveryEvents(data, 'BTCUSDT', 120000, u(50000), undefined, 60000);
    data.events.push(...events);
    assert.equal(project(data).receipts.find(r => r.kind === 'funding').change, u(-10));
    assert.deepEqual(await recoveryEvents(data, 'BTCUSDT', 120000, u(50000)), []);
    missing = true;
    await assert.rejects(recoveryEvents(data, 'BTCUSDT', 240000, u(50000)), /trade_history_missing/);
});

test('expired Gate minutes: complete hours settle funding and liquidation, while missing history needs explicit confirmation', async t => {
    const hour = 3600000, first = Math.floor(1800000000000 / hour) * hour, due = first + hour, end = due + hour;
    let now = end + 9 * 24 * hour;
    t.mock.method(Date, 'now', () => now);
    const data = funded(); data.events.push({ kind: 'transfer', id: 'transfer', at: 2, quantity: u(1000) });
    run(data, order('open', { market: 'futures', leverage: 20, quantity: u('0.2') }));
    data.events.push({ kind: 'check', id: 'start', symbol: 'BTCUSDT', at: first, price: u(50000), nextFunding: due });
    t.mock.method(globalThis, 'fetch', async url => {
        const q = new URL(url);
        if (q.pathname.endsWith('funding_rate')) { return Response.json([{ t: due / 1000, r: '0.001' }]); }
        assert.equal(q.searchParams.get('interval'), '1h');
        return Response.json([gateCandle(first), gateCandle(due, '50100', '30000')]);
    });
    const target = { at: end, price: u(50100), next: 0 };
    const history = await loadRecoveryHistory(data, 'BTCUSDT', end);
    assert.equal(history.missing, false);
    const settled = applyRecoveryHistory(data, 'BTCUSDT', target, history);
    assert.deepEqual(settled.map(e => e.kind), ['funding', 'liquidate', 'check']);
    assert.equal(settled[0].price, u(50000));
    now = end + 200 * 24 * hour;
    const expired = await loadRecoveryHistory(data, 'BTCUSDT', end);
    assert.equal(expired.missing, true); assert.equal(expired.funding.length, 0);
    assert.equal(applyRecoveryHistory(data, 'BTCUSDT', target, expired, [], true).at(-1).gap, true);
});
