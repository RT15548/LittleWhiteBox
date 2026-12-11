// Standalone module Worker: paste this entire file into Cloudflare's code editor.
// D1 binding: DB. The protocol and client recovery rules are in README.md.
const HEADERS = Object.freeze({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'X-Content-Type-Options': 'nosniff',
});
const ERRORS = Object.freeze({
    unauthorized: [401, '账户凭证无效'],
    account_missing: [404, '请先创建收款账户'],
    not_found: [404, '记录不存在'],
    recipient_missing: [404, '收款账户不存在'],
    invalid_body: [400, '请求内容无效'],
    invalid_transfer: [400, '收款号或金额无效'],
    conflict: [409, '这个转账编号已用于另一笔转账'],
    claim_mismatch: [409, '请回领取这笔款的酒馆存档确认到账'],
    upgrade_required: [426, '请更新小白盒后再收款'],
    too_large: [413, '请求内容过大'],
    unavailable: [503, '转账服务暂时不可用，请稍后查询原转账单'],
});
const ACCOUNT_ID = /^xb_[0-9a-f]{64}$/;
const TRANSFER_PATH = /^\/v1\/transfers\/([0-9a-f]{32})$/;
const RECEIPT_PATH = /^\/v2\/transfers\/([0-9a-f]{32})\/(claim|ack)$/;
const MAX_BODY_BYTES = 4096;
const INBOX_PAGE_SIZE = 50;
const FIELDS = 'id, sender_id AS sender, recipient_id AS recipient, quantity, created_at AS createdAt, received_at AS receivedAt';

class ApiError extends Error {
    constructor(code) {
        super(ERRORS[code][1]);
        this.code = code;
        this.status = ERRORS[code][0];
    }
}

function json(value, status = 200) {
    return new Response(status === 204 ? null : JSON.stringify(value), { status, headers: HEADERS });
}

async function accountId(request) {
    const match = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('Authorization') ?? '');
    if (!match) { throw new ApiError('unauthorized'); }
    // The 256-bit secret is generated AND saved by the client before registration.
    // Its SHA-256 is the public identifier; no recoverable credential is stored in D1.
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(match[1]));
    return 'xb_' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function readBody(request) {
    if (request.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json' || !request.body) {
        throw new ApiError('invalid_body');
    }
    const reader = request.body.getReader();
    const chunks = [];
    let length = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) { break; }
            length += value.byteLength;
            if (length > MAX_BODY_BYTES) {
                await reader.cancel();
                throw new ApiError('too_large');
            }
            chunks.push(value);
        }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    let body;
    try { body = JSON.parse(new TextDecoder().decode(bytes)); }
    catch { throw new ApiError('invalid_body'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) { throw new ApiError('invalid_body'); }
    return body;
}

function transfer(row) {
    return { ...row, state: row.receivedAt === null ? 'pending' : 'received' };
}

async function send(request, db, sender, id) {
    const { recipient, quantity } = await readBody(request);
    // Same integer 10^-8 units as the local trading ledger; never convert to Number.
    if (typeof recipient !== 'string' || !ACCOUNT_ID.test(recipient)
        || typeof quantity !== 'string' || !/^[1-9][0-9]{0,63}$/.test(quantity)) {
        throw new ApiError('invalid_transfer');
    }
    const [, result] = await db.batch([
        db.prepare(`INSERT INTO transfers (id, sender_id, recipient_id, quantity, created_at)
            SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM accounts WHERE id = ?)
            ON CONFLICT (id) DO NOTHING`).bind(id, sender, recipient, quantity, Date.now(), recipient),
        db.prepare(`SELECT ${FIELDS} FROM transfers WHERE id = ?`).bind(id),
    ]);
    const row = result.results[0];
    if (!row) { throw new ApiError('recipient_missing'); }
    if (row.sender !== sender || row.recipient !== recipient || row.quantity !== quantity) {
        throw new ApiError('conflict');
    }
    return json({ transfer: transfer(row) });
}

async function receipt(request, db, recipient, id, action) {
    const { token } = await readBody(request);
    if (typeof token !== 'string' || !/^[0-9a-f]{32}$/.test(token)) { throw new ApiError('invalid_body'); }
    // Both the conditional write and the ownership result are in one D1 transaction.
    const write = action === 'claim'
        ? db.prepare('UPDATE transfers SET claim_token = ? WHERE id = ? AND recipient_id = ? AND received_at IS NULL AND claim_token IS NULL')
            .bind(token, id, recipient)
        : db.prepare('UPDATE transfers SET received_at = ? WHERE id = ? AND recipient_id = ? AND received_at IS NULL AND claim_token = ?')
            .bind(Date.now(), id, recipient, token);
    const [, result] = await db.batch([
        write,
        db.prepare(`SELECT ${FIELDS}, claim_token = ? AS mine FROM transfers WHERE id = ? AND recipient_id = ?`).bind(token, id, recipient),
    ]);
    const row = result.results[0];
    if (!row) { throw new ApiError('not_found'); }
    const { mine, ...record } = row;
    if (!mine) {
        if (action === 'ack') { throw new ApiError('claim_mismatch'); }
        return json({ transfer: null });
    }
    return json({ transfer: transfer(record) });
}

async function handle(request, env) {
    if (request.method === 'OPTIONS') { return json(null, 204); }
    const path = new URL(request.url).pathname;
    if (!env.DB) { throw new ApiError('unavailable'); }
    // Plain D1 binding queries use the primary; no eventually consistent KV or replicas.
    const db = env.DB;
    if (path === '/health' && request.method === 'GET') {
        await db.batch([
            db.prepare('SELECT id FROM accounts LIMIT 1'),
            db.prepare('SELECT claim_token FROM transfers LIMIT 1'),
        ]);
        return json({ ok: true, service: 'littlewhitebox-transfers', version: 2 });
    }
    const id = await accountId(request);
    if (path === '/v1/account' && request.method === 'PUT') {
        await db.prepare('INSERT INTO accounts (id, created_at) VALUES (?, ?) ON CONFLICT (id) DO NOTHING')
            .bind(id, Date.now()).run();
    }
    const account = await db.prepare('SELECT id, created_at AS createdAt FROM accounts WHERE id = ?').bind(id).first();
    if (!account) { throw new ApiError('account_missing'); }
    if (path === '/v1/account' && ['GET', 'PUT'].includes(request.method)) { return json({ account }); }
    if (path.startsWith('/v1/accounts/') && request.method === 'GET') {
        const recipient = path.slice('/v1/accounts/'.length);
        if (!ACCOUNT_ID.test(recipient)) { throw new ApiError('recipient_missing'); }
        const found = await db.prepare('SELECT id FROM accounts WHERE id = ?').bind(recipient).first();
        if (!found) { throw new ApiError('recipient_missing'); }
        return json({ account: found });
    }
    if (path === '/v1/inbox' || /^\/v1\/transfers\/[0-9a-f]{32}\/ack$/.test(path)) { throw new ApiError('upgrade_required'); }
    if (path === '/v2/inbox' && request.method === 'GET') {
        const result = await db.prepare(`SELECT id FROM transfers WHERE recipient_id = ? AND received_at IS NULL AND claim_token IS NULL
            ORDER BY created_at, id LIMIT ?`).bind(id, INBOX_PAGE_SIZE).all();
        return json({ ids: result.results.map(row => row.id) });
    }
    const receiving = RECEIPT_PATH.exec(path);
    if (receiving && request.method === 'POST') { return receipt(request, db, id, receiving[1], receiving[2]); }
    const match = TRANSFER_PATH.exec(path);
    if (match) {
        const [, transferId] = match;
        if (request.method === 'PUT') { return send(request, db, id, transferId); }
        if (request.method === 'GET') {
            const row = await db.prepare(`SELECT ${FIELDS} FROM transfers WHERE id = ? AND (sender_id = ? OR recipient_id = ?)`)
                .bind(transferId, id, id).first();
            if (!row) { throw new ApiError('not_found'); }
            return json({ transfer: transfer(row) });
        }
    }
    throw new ApiError('not_found');
}

export default {
    async fetch(request, env) {
        try { return await handle(request, env); }
        catch (error) {
            if (error instanceof ApiError) { return json({ error: { code: error.code, message: error.message } }, error.status); }
            // Do not log the request, Authorization header or body.
            console.error(ERRORS.unavailable[1], error);
            return json({ error: { code: 'unavailable', message: ERRORS.unavailable[1] } }, ERRORS.unavailable[0]);
        }
    },
};
