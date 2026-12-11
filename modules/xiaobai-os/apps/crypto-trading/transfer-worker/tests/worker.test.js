import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createD1TestDatabase } from './d1-harness.js';
import worker from '../worker.mjs';

// Acceptance contracts and failure costs: ../README.md, 最少验收契约.
const random = length => Array.from(crypto.getRandomValues(new Uint8Array(length)), byte => byte.toString(16).padStart(2, '0')).join('');

function fixture(t) {
    const { DB, sql, loseNextResponse } = createD1TestDatabase(t);
    async function call(secret, method, path, body, headers = {}) {
        const response = await worker.fetch(new Request('https://transfers.test' + path, {
            method,
            headers: { ...(secret && { Authorization: 'Bearer ' + secret }), ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
            ...(body !== undefined && { body: JSON.stringify(body) }),
        }), { DB });
        return { status: response.status, headers: response.headers, body: response.status === 204 ? null : await response.json() };
    }
    async function register(secret = random(32)) {
        const result = await call(secret, 'PUT', '/v1/account');
        assert.equal(result.status, 200);
        return { secret, ...result.body.account };
    }
    const inbox = async secret => (await call(secret, 'GET', '/v2/inbox')).body.ids;
    const receipt = (secret, id, action, token) => call(secret, 'POST', `/v2/transfers/${id}/${action}`, { token });
    return { call, register, inbox, receipt, DB, sql, loseNextResponse };
}

test('身份: a saved credential restores the same account and is absent from public results and storage', async t => {
    const f = fixture(t), a = await f.register();
    const repeated = await Promise.all(Array.from({ length: 4 }, () => f.register(a.secret)));
    assert.ok(repeated.every(account => account.id === a.id && account.createdAt === a.createdAt));
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM accounts').get().n, 1);
    const restored = await f.call(a.secret, 'GET', '/v1/account');
    assert.equal(restored.body.account.id, a.id);
    assert.ok(!JSON.stringify(restored.body).includes(a.secret));
    assert.ok(!JSON.stringify(f.sql.prepare('SELECT * FROM accounts').all()).includes(a.secret));
    assert.equal((await f.call(a.id, 'GET', '/v1/account')).status, 401);
    assert.equal((await f.call(null, 'GET', '/v1/account')).status, 401);
    assert.equal((await f.call(random(32), 'GET', '/v1/account')).status, 404);
});

test('权限: only transfer parties read it and only its recipient can acknowledge it', async t => {
    const f = fixture(t), a = await f.register(), b = await f.register(), c = await f.register(), id = random(16);
    const sent = await f.call(a.secret, 'PUT', '/v1/transfers/' + id, { recipient: b.id, quantity: '100', sender: c.id });
    assert.equal(sent.body.transfer.sender, a.id);
    const token = random(16);
    for (const outsider of [a, c]) { for (const action of ['claim', 'ack']) {
        assert.equal((await f.receipt(outsider.secret, id, action, token)).status, 404);
    } }
    assert.equal((await f.call(c.secret, 'GET', '/v1/transfers/' + id)).status, 404);
    assert.deepEqual(await f.inbox(c.secret), []);
    for (const party of [a, b]) { assert.equal((await f.call(party.secret, 'GET', '/v1/transfers/' + id)).status, 200); }
    assert.deepEqual(await f.inbox(b.secret), [id]);
    assert.equal((await f.receipt(b.secret, id, 'ack', token)).status, 409);
    assert.equal((await f.receipt(b.secret, id, 'claim', token)).body.transfer.id, id);
    assert.equal((await f.receipt(b.secret, id, 'ack', random(16))).status, 409);
    assert.equal((await f.receipt(b.secret, id, 'ack', token)).body.transfer.state, 'received');
});

test('去重: concurrent identical sends create one receipt and conflicting reuses never change it', async t => {
    const f = fixture(t), a = await f.register(), b = await f.register(), c = await f.register(), id = random(16);
    const body = { recipient: b.id, quantity: '12345678901234567890' };
    const results = await Promise.all(Array.from({ length: 8 }, () => f.call(a.secret, 'PUT', '/v1/transfers/' + id, body)));
    assert.ok(results.every(result => result.status === 200));
    for (const result of results) { assert.deepEqual(result.body, results[0].body); }
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM transfers').get().n, 1);
    for (const [sender, changed] of [[a, { ...body, quantity: '2' }], [a, { ...body, recipient: c.id }], [c, body]]) {
        const rejected = await f.call(sender.secret, 'PUT', '/v1/transfers/' + id, changed);
        assert.equal(rejected.status, 409);
        assert.equal(rejected.body.error.code, 'conflict');
    }
    assert.deepEqual((await f.call(a.secret, 'GET', '/v1/transfers/' + id)).body, results[0].body);
});

test('金额: integer strings retain all digits and invalid quantities or unknown recipients never write a transfer', async t => {
    const f = fixture(t), a = await f.register(), b = await f.register(), id = random(16);
    const quantity = '90071992547409930000000001';
    const result = await f.call(a.secret, 'PUT', '/v1/transfers/' + id, { recipient: b.id, quantity });
    assert.equal(result.body.transfer.quantity, quantity);
    assert.equal(f.sql.prepare('SELECT quantity FROM transfers WHERE id = ?').get(id).quantity, quantity);
    for (const invalid of [0, 10, -1, null, '0', '-1', '1.0', '01', '1e8', ' 1', '', '1'.repeat(65)]) {
        assert.equal((await f.call(a.secret, 'PUT', '/v1/transfers/' + random(16), { recipient: b.id, quantity: invalid })).status, 400);
    }
    assert.equal((await f.call(a.secret, 'PUT', '/v1/transfers/' + random(16), { recipient: 'xb_' + random(32), quantity: '1' })).status, 404);
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM transfers').get().n, 1);
});

test('离线: polling does not consume money; repeated ACK preserves the original result and later PUT does not recreate it', async t => {
    const f = fixture(t), a = await f.register(), b = await f.register(), id = random(16);
    const body = { recipient: b.id, quantity: '17' };
    await f.call(a.secret, 'PUT', '/v1/transfers/' + id, body);
    for (let attempt = 0; attempt < 3; attempt++) { assert.deepEqual(await f.inbox(b.secret), [id]); }
    const token = random(16);
    assert.equal((await f.receipt(b.secret, id, 'claim', token)).body.transfer.state, 'pending');
    const acknowledged = await f.receipt(b.secret, id, 'ack', token);
    for (let attempt = 0; attempt < 3; attempt++) {
        assert.deepEqual((await f.receipt(b.secret, id, 'ack', token)).body, acknowledged.body);
    }
    assert.deepEqual(await f.inbox(b.secret), []);
    assert.deepEqual((await f.call(a.secret, 'PUT', '/v1/transfers/' + id, body)).body, acknowledged.body);
    // More than one inbox page must survive until every receipt is acknowledged.
    const remaining = new Set(Array.from({ length: 57 }, () => random(16)));
    await Promise.all([...remaining].map(nextId => f.call(a.secret, 'PUT', '/v1/transfers/' + nextId, body)));
    while (remaining.size) {
        const incoming = await f.inbox(b.secret);
        assert.ok(incoming.length > 0);
        for (const nextId of incoming) {
            assert.equal(remaining.delete(nextId), true);
            const nextToken = random(16);
            assert.equal((await f.receipt(b.secret, nextId, 'claim', nextToken)).body.transfer.id, nextId);
            assert.equal((await f.receipt(b.secret, nextId, 'ack', nextToken)).status, 200);
        }
    }
    assert.deepEqual(await f.inbox(b.secret), []);
});

test('异常: a committed write with a lost response recovers under the same ID for both send and ACK', async t => {
    const f = fixture(t), a = await f.register(), b = await f.register(), id = random(16);
    const errors = t.mock.method(console, 'error', () => undefined);
    const body = { recipient: b.id, quantity: '19' };
    f.loseNextResponse();
    assert.equal((await f.call(a.secret, 'PUT', '/v1/transfers/' + id, body)).status, 503);
    const recovered = await f.call(a.secret, 'PUT', '/v1/transfers/' + id, body);
    assert.equal(recovered.status, 200);
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM transfers').get().n, 1);
    const token = random(16);
    assert.equal((await f.receipt(b.secret, id, 'claim', token)).body.transfer.id, id);
    f.loseNextResponse();
    assert.equal((await f.receipt(b.secret, id, 'ack', token)).status, 503);
    assert.equal((await f.receipt(b.secret, id, 'ack', token)).body.transfer.state, 'received');
    assert.deepEqual(await f.inbox(b.secret), []);
    assert.equal(errors.mock.callCount(), 2);
    assert.ok(!JSON.stringify(errors.mock.calls).includes(a.secret));
});

test('升级: v1 records survive the dashboard SQL and old receivers cannot bypass the claim', async t => {
    const f = fixture(t), a = await f.register(), b = await f.register(), pending = random(16), done = random(16);
    f.sql.exec('ALTER TABLE transfers DROP COLUMN claim_token'); // v1 had exactly the same schema minus this column.
    for (const [id, at] of [[pending, null], [done, 123]]) {
        f.sql.prepare('INSERT INTO transfers VALUES (?, ?, ?, ?, ?, ?)').run(id, a.id, b.id, '800000000', 100, at);
    }
    const errors = t.mock.method(console, 'error', () => undefined);
    assert.equal((await f.call(null, 'GET', '/health')).status, 503);
    assert.equal(errors.mock.callCount(), 1);
    f.sql.exec(readFileSync(new URL('../upgrade-v1-to-v2.sql', import.meta.url), 'utf8'));
    assert.equal((await f.call(null, 'GET', '/health')).body.version, 2);
    assert.equal((await f.call(b.secret, 'GET', '/v1/inbox')).status, 426);
    assert.equal((await f.call(b.secret, 'POST', `/v1/transfers/${pending}/ack`)).status, 426);
    assert.deepEqual(await f.inbox(b.secret), [pending]);
    assert.equal((await f.receipt(b.secret, done, 'claim', random(16))).body.transfer, null);
    assert.equal((await f.call(a.secret, 'GET', '/v1/transfers/' + done)).body.transfer.receivedAt, 123);
    assert.equal((await f.receipt(b.secret, pending, 'claim', random(16))).body.transfer.quantity, '800000000');
});

test('协议: cross-origin preflight works and malformed requests do not leak credentials or write transfers', async t => {
    const f = fixture(t), a = await f.register(), id = random(16);
    const origin = { Origin: 'http://192.168.1.2:8000' };
    const preflight = await f.call(null, 'OPTIONS', '/v1/transfers/' + id, undefined, origin);
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), '*');
    assert.match(preflight.headers.get('Access-Control-Allow-Headers'), /Authorization/);
    assert.equal((await f.call(null, 'GET', '/health')).body.ok, true);
    for (const [body, status] of [[null, 400], [[], 400], [{ padding: 'x'.repeat(5000) }, 413]]) {
        const result = await f.call(a.secret, 'PUT', '/v1/transfers/' + id, body, origin);
        assert.equal(result.status, status);
        assert.equal(result.headers.get('Cache-Control'), 'no-store');
        assert.equal(result.headers.get('Access-Control-Allow-Origin'), '*');
        assert.ok(!JSON.stringify(result.body).includes(a.secret));
    }
    const badJson = await worker.fetch(new Request('https://transfers.test/v1/transfers/' + id, {
        method: 'PUT', headers: { Authorization: 'Bearer ' + a.secret, 'Content-Type': 'application/json' }, body: '{',
    }), { DB: f.DB });
    assert.equal(badJson.status, 400);
    assert.equal(f.sql.prepare('SELECT count(*) AS n FROM transfers').get().n, 0);
});
