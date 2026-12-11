import test from 'node:test';
import assert from 'node:assert/strict';
import { createStorageId } from '../kernel/identity.js';
import { createTradingService } from '../apps/crypto-trading/application/service.js';
import { createPayments } from '../apps/crypto-trading/payments/service.js';
import { createTransferClient } from '../apps/crypto-trading/payments/client.js';
import { accountId } from '../apps/crypto-trading/payments/protocol.js';
import { CRYPTO_PARTITION } from '../apps/crypto-trading/partition.js';
import worker from '../apps/crypto-trading/transfer-worker/worker.mjs';
import { createD1TestDatabase } from '../apps/crypto-trading/transfer-worker/tests/d1-harness.js';
import { project, available } from '../domains/crypto-trading/ledger.js';
import { units as parseUnits } from '../domains/crypto-trading/money.js';
import { userEconomyHarness } from './user-economy-harness.js';

// Acceptance contracts: docs/crypto-trading-app-target-design.md, 联网收付款.
const guard = () => true;
const units = value => parseUnits(String(value));
const u = value => units(String(value)).toString();
function server(t) {
    const db = createD1TestDatabase(t), requests = [];
    const state = { lose: '', offline: '', corrupt: null, after: null };
    async function fetcher(url, init) {
        const path = new URL(url).pathname;
        requests.push({ path, method: init.method });
        if (state.offline === path) { throw new TypeError('test offline before request'); }
        const result = await worker.fetch(new Request(url, init), { DB: db.DB });
        await state.after?.(path);
        if (state.lose === path) { state.lose = ''; throw new TypeError('test lost response'); }
        if (state.corrupt && path.endsWith('/claim')) { return Response.json(state.corrupt(await result.json())); }
        return result;
    }
    return { ...db, state, requests, request: createTransferClient(fetcher) };
}
async function player(t, cloud, files) {
    const h = await userEconomyHarness({ ...(files && { files }), additionalPartitions: [CRYPTO_PARTITION] });
    const service = createTradingService(h.store(CRYPTO_PARTITION), h.transactions, h.economy);
    await service.prepare();
    const payments = createPayments(service, () => undefined, cloud.request);
    t.after(async () => { await payments.stop(); service.dispose(); });
    return { h, service, payments, state: () => project(service.data()) };
}

test('identity is saved before any registration, stays private in views, and backup restores only the receiving identity', async t => {
    const cloud = server(t), a = await player(t, cloud);
    a.h.state.mode = 'rejected';
    await assert.rejects(a.payments.sync(guard));
    assert.equal(cloud.requests.length, 0);
    a.h.state.mode = 'confirmed';
    await a.payments.sync(guard);
    const key = a.service.data().transferKey, backup = a.payments.backup(guard), id = a.payments.view().account;
    assert.equal(id, accountId(key));
    assert.ok(!JSON.stringify(a.payments.view()).includes(key));
    a.h.switchStory('other'); await a.payments.sync(guard);
    assert.equal(a.payments.view().account, id);
    const b = await player(t, cloud); await b.service.exchange('fund:b', 20);
    await b.payments.restore(backup, guard);
    assert.equal(b.payments.view().account, id);
    assert.equal(b.state().spotUsdt, units(20));
    await assert.rejects(b.payments.restore('{"key":"not-a-backup"}', guard), /payment_backup/);
    assert.equal(b.payments.view().account, id);
});

test('a failed first registration never advertises a usable receiving identity, and retries reuse the saved secret', async t => {
    const cloud = server(t), a = await player(t, cloud);
    cloud.state.lose = '/v1/account';
    await assert.rejects(a.payments.sync(guard), /payment_network/);
    const key = a.service.data().transferKey;
    assert.equal(a.payments.view().registered, false);
    assert.ok(key);
    await a.payments.sync(guard);
    assert.equal(a.payments.view().registered, true);
    assert.equal(a.service.data().transferKey, key);
    const restarted = await player(t, cloud, a.h.state.files);
    assert.equal(restarted.payments.view().registered, true);
    const registrations = cloud.requests.filter(r => r.path === '/v1/account').length;
    cloud.state.offline = '/v2/inbox';
    await assert.rejects(restarted.payments.sync(guard), /payment_network/);
    assert.equal(restarted.payments.view().registered, true);
    assert.equal(restarted.payments.view().account, a.payments.view().account);
    cloud.state.offline = '';
    await restarted.payments.sync(guard);
    assert.equal(cloud.requests.filter(r => r.path === '/v1/account').length, registrations);
});

test('replacing an identity requires its exact backup acknowledgement, preserving access to late money on the old number', async t => {
    const cloud = server(t), a = await player(t, cloud), b = await player(t, cloud), c = await player(t, cloud);
    await a.service.exchange('fund:a', 30); await b.payments.sync(guard); await c.payments.sync(guard);
    const oldNumber = b.payments.view().account, oldBackup = b.payments.backup(guard), newBackup = c.payments.backup(guard);
    await a.payments.send(createStorageId(), oldNumber, u(8), guard);
    await assert.rejects(b.payments.restore(newBackup, guard), /payment_backup_required/);
    await assert.rejects(b.payments.restore(newBackup, guard, c.payments.view().account), /payment_backup_required/);
    assert.equal(b.payments.view().account, oldNumber);
    await b.payments.restore(oldBackup, guard); // Same identity needs no replacement acknowledgement.
    await b.payments.restore(newBackup, guard, oldNumber);
    await a.payments.send(createStorageId(), oldNumber, u(2), guard); // Old address remains receivable at CF.
    await b.payments.restore(oldBackup, guard, c.payments.view().account);
    await b.payments.sync(guard);
    assert.equal(b.state().spotUsdt, units(10));
    assert.equal(b.state().payments.length, 2);
});

test('restoring an identity succeeds independently of a subsequent failed inbox check', async t => {
    const cloud = server(t), a = await player(t, cloud), b = await player(t, cloud);
    await a.payments.sync(guard);
    cloud.state.lose = '/v2/inbox';
    await b.payments.restore(a.payments.backup(guard), guard);
    assert.equal(b.payments.view().account, a.payments.view().account);
    assert.equal(b.payments.view().registered, true);
    await assert.rejects(b.payments.sync(guard), /payment_network/);
    assert.equal(b.payments.view().account, a.payments.view().account);
    assert.equal(b.payments.view().registered, true);
});

test('a lost send response keeps funds frozen and same-ID recovery debits once while unrelated trading funds remain usable', async t => {
    const cloud = server(t), a = await player(t, cloud), b = await player(t, cloud);
    await a.service.exchange('fund:a', 80); await b.payments.sync(guard);
    const id = createStorageId(), recipient = b.payments.view().account;
    cloud.state.lose = '/v1/transfers/' + id;
    await assert.rejects(a.payments.send(id, recipient, u(30), guard), /payment_network/);
    assert.equal(a.state().spotUsdt, units(80)); assert.equal(available(a.state()).usdt, units(50));
    await assert.rejects(a.service.transfer('too-much', u(51)), /trade_balance/);
    await a.service.transfer('still-trade', u(10));
    await assert.rejects(a.payments.restore(b.payments.backup(guard), guard), /payment_pending/);
    await a.payments.sync(guard); await a.payments.send(id, recipient, u(30), guard);
    assert.equal(a.state().spotUsdt, units(40)); assert.equal(available(a.state()).usdt, units(40));
    assert.equal(cloud.sql.prepare('SELECT count(*) AS n FROM transfers').get().n, 1);
    await assert.rejects(a.payments.send(id, recipient, u(31), guard), /payment_conflict/);
    await b.payments.sync(guard); await b.payments.sync(guard);
    assert.equal(b.state().spotUsdt, units(30));
    await b.service.exchange('cashout:b', -10);
    assert.equal(b.state().spotUsdt, units(20)); assert.equal(b.h.economy.getPlayerBalance(), 110);
});

test('failed local receipt save never ACKs, and a lost ACK response never creates a second credit', async t => {
    const cloud = server(t), a = await player(t, cloud), b = await player(t, cloud), id = createStorageId();
    await a.service.exchange('fund:a', 50); await b.payments.sync(guard);
    await a.payments.send(id, b.payments.view().account, u('12.34567891'), guard);
    b.h.state.mode = 'rejected';
    await assert.rejects(b.payments.sync(guard));
    assert.equal(b.state().spotUsdt, 0n);
    assert.equal(cloud.sql.prepare('SELECT received_at FROM transfers WHERE id = ?').get(id).received_at, null);
    assert.equal(cloud.requests.filter(r => r.path.endsWith('/ack')).length, 0);
    assert.equal(cloud.requests.filter(r => r.path.endsWith('/claim')).length, 0); // No CF reservation without a saved ticket.
    b.h.state.mode = 'confirmed';
    cloud.state.after = path => { if (path.endsWith('/claim')) { b.h.state.mode = 'rejected'; } };
    await assert.rejects(b.payments.sync(guard));
    assert.equal(b.state().spotUsdt, 0n);
    assert.ok(b.service.data().receiptClaim);
    assert.equal(cloud.requests.filter(r => r.path.endsWith('/ack')).length, 0);
    cloud.state.after = null; b.h.state.mode = 'confirmed'; cloud.state.lose = `/v2/transfers/${id}/ack`;
    await assert.rejects(b.payments.sync(guard), /payment_network/);
    assert.equal(b.state().spotUsdt, units('12.34567891'));
    await b.payments.sync(guard);
    assert.equal(b.state().payments.filter(p => p.direction === 'in').length, 1);
    assert.equal(b.state().spotUsdt, units('12.34567891'));
    assert.equal(b.service.data().receiptClaim, undefined);
});

test('two independent saves see the same 8 USDT before either claims: exactly one save is credited', async t => {
    const cloud = server(t), sender = await player(t, cloud), first = await player(t, cloud), second = await player(t, cloud);
    await sender.service.exchange('fund:a', 10); await first.payments.sync(guard);
    await second.payments.restore(first.payments.backup(guard), guard);
    const id = createStorageId();
    await sender.payments.send(id, first.payments.view().account, u(8), guard);
    const bothListed = Promise.withResolvers(); let readers = 0;
    cloud.state.after = async path => {
        if (path === '/v2/inbox' && readers < 2) {
            if (++readers === 2) { bothListed.resolve(); }
            await bothListed.promise;
        }
    };
    await Promise.all([first.payments.sync(guard), second.payments.sync(guard)]);
    assert.equal(cloud.requests.filter(r => r.path.endsWith('/claim')).length, 2);
    assert.deepEqual([first.state().spotUsdt, second.state().spotUsdt].sort(), [0n, units(8)]);
    assert.equal(cloud.requests.filter(r => r.path.endsWith('/ack')).length, 1);
    assert.equal(sender.state().spotUsdt, units(2));
});

test('a lost claim response survives restart in the original save; restoring its account elsewhere only receives other money', async t => {
    const cloud = server(t), a = await player(t, cloud), b = await player(t, cloud), other = await player(t, cloud);
    await a.service.exchange('fund:a', 20); await b.payments.sync(guard);
    const id = createStorageId(), address = b.payments.view().account;
    await a.payments.send(id, address, u(8), guard);
    cloud.state.lose = `/v2/transfers/${id}/claim`;
    await assert.rejects(b.payments.sync(guard), /payment_network/);
    const ticket = b.service.data().receiptClaim;
    assert.equal(ticket.transferId, id); assert.equal(b.state().spotUsdt, 0n);
    const backup = b.payments.backup(guard); assert.ok(!backup.includes(ticket.token));
    await assert.rejects(b.payments.restore(a.payments.backup(guard), guard, address), /payment_pending/);
    await other.payments.restore(backup, guard);
    await a.payments.send(createStorageId(), address, u(3), guard);
    await other.payments.sync(guard);
    assert.equal(other.state().spotUsdt, units(3));
    const restarted = await player(t, cloud, b.h.state.files);
    await restarted.payments.sync(guard); await other.payments.sync(guard);
    assert.equal(restarted.state().spotUsdt, units(8)); assert.equal(other.state().spotUsdt, units(3));
    assert.equal(restarted.service.data().receiptClaim, undefined);
});

test('device B goes offline after local credit; another save checks later and cannot collect before B acknowledges', async t => {
    const cloud = server(t), a = await player(t, cloud), b = await player(t, cloud), other = await player(t, cloud);
    await a.service.exchange('fund:a', 10); await b.payments.sync(guard);
    await other.payments.restore(b.payments.backup(guard), guard);
    const id = createStorageId(); await a.payments.send(id, b.payments.view().account, u(8), guard);
    cloud.state.offline = `/v2/transfers/${id}/ack`;
    await assert.rejects(b.payments.sync(guard), /payment_network/);
    assert.equal(b.state().spotUsdt, units(8));
    assert.equal(cloud.sql.prepare('SELECT received_at FROM transfers WHERE id = ?').get(id).received_at, null);
    await other.payments.sync(guard); assert.equal(other.state().spotUsdt, 0n);
    cloud.state.offline = '';
    const restarted = await player(t, cloud, b.h.state.files); await restarted.payments.sync(guard);
    assert.equal(restarted.state().spotUsdt, units(8));
    assert.equal((await a.payments.inspect(id, guard)).state, 'received');
    assert.equal(restarted.service.data().receiptClaim, undefined);
});

test('closing the chat after server acceptance preserves the pending transfer and reload resumes its original ID', async t => {
    const cloud = server(t), a = await player(t, cloud), b = await player(t, cloud), id = createStorageId();
    await a.service.exchange('fund:a', 50); await a.payments.sync(guard); await b.payments.sync(guard);
    let current = true;
    const initial = cloud.request;
    const duringSwitch = createPayments(a.service, () => undefined, async (...args) => {
        const result = await initial(...args);
        if (args[2] === '/v1/transfers/' + id) { current = false; }
        return result;
    });
    t.after(() => duringSwitch.stop());
    await assert.rejects(duringSwitch.send(id, b.payments.view().account, u(17), () => current), /trade_activation/);
    assert.equal(available(a.state()).usdt, units(33));
    const restored = await player(t, cloud, a.h.state.files);
    assert.equal(restored.payments.view().account, a.payments.view().account);
    await restored.payments.sync(guard); await b.payments.sync(guard);
    assert.equal(restored.state().spotUsdt, units(33)); assert.equal(b.state().spotUsdt, units(17));
    assert.equal(cloud.sql.prepare('SELECT count(*) AS n FROM transfers').get().n, 1);
});

test('incorrect cloud receipts cannot add money or ACK; self-transfers use independent debit and credit IDs', async t => {
    const cloud = server(t), a = await player(t, cloud), b = await player(t, cloud), id = createStorageId();
    await a.service.exchange('fund:a', 40); await a.payments.sync(guard); await b.payments.sync(guard);
    await a.payments.send(id, b.payments.view().account, u(10), guard);
    cloud.state.corrupt = body => ({ transfer: { ...body.transfer, recipient: a.payments.view().account } });
    await assert.rejects(b.payments.sync(guard), /payment_protocol/);
    assert.equal(b.state().spotUsdt, 0n);
    assert.equal(cloud.sql.prepare('SELECT received_at FROM transfers WHERE id = ?').get(id).received_at, null);
    cloud.state.corrupt = null;
    await b.payments.sync(guard);
    const selfId = createStorageId(); await a.payments.send(selfId, a.payments.view().account, u(3), guard);
    await a.payments.sync(guard); await a.payments.sync(guard);
    assert.equal(a.state().spotUsdt, units(30));
    assert.equal(a.state().payments.filter(p => p.id === selfId).length, 2);
    const inspected = await a.payments.inspect(id, guard); assert.equal(inspected.state, 'received');
});
