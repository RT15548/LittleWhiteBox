'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { after, before, test } = require('node:test');
const { encode } = require('@msgpack/msgpack');
const { mkdtemp, readFile, writeFile, rm, rmdir } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const novelAdapter = require('../../../modules/draw/server/providers/novelai/adapter.js');
const { registerTransportRoutes } = require('../../../modules/draw/server/transport.js');
const { registerReferenceDirectory } = require('../../../modules/draw/server/providers/novelai/reference-files.cjs');

const { init, exit } = require('../index.js');
const {
    generateImage,
    generateImageBuffer,
    generateV5ImageBuffer,
    openImageStream,
    testConnection,
} = require('../../../modules/draw/server/providers/novelai/client.js');

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

function v5Frame(event) {
    const payload = Buffer.from(encode(event));
    const header = Buffer.alloc(4);
    header.writeUInt32BE(payload.length);
    return Buffer.concat([header, payload]);
}

const V5_STREAM = Buffer.concat([
    v5Frame({ event_type: 'intermediate', image: PNG, samp_ix: 0, step_ix: 1 }),
    v5Frame({ event_type: 'final', image: PNG, samp_ix: 0 }),
]);

let server;
let origin;
let upstreamRequests = 0;
let slowRequestHooks = null;
let crossOriginTarget = '';
let lastStreamRequest = null;
let lastLegacyRequest = null;
let queuedRequest;
const referenceRequests = [];
const retryProbes = new Map();

async function invokeRoute(handler, body, user, params) {
    const req = new EventEmitter();
    req.user = { directories: { extensions: require('node:path').resolve(__dirname, '../../../..') } };
    if (user) req.user = { ...req.user, ...user, directories: { ...req.user.directories, ...user.directories } };
    req.params = params;
    req.aborted = false;
    req.destroyed = false;
    req.body = body;
    const res = new EventEmitter();
    res.destroyed = false;
    res.writableEnded = false;
    res.type = () => res;
    res.status = status => {
        res.statusCode = status;
        return res;
    };
    res.send = responseBody => {
        res.writableEnded = true;
        res.body = responseBody;
        return res;
    };
    await handler(req, res);
    return res;
}

before(async () => {
    server = http.createServer((req, res) => {
        upstreamRequests++;
        const probe = retryProbes.get(req.url);
        if (probe) {
            const chunks = [];
            req.on('data', chunk => chunks.push(Buffer.from(chunk)));
            req.on('end', () => {
                probe.requests.push(Buffer.concat(chunks));
                const status = probe.replies.shift() ?? 500;
                if (status === 'disconnect') {
                    req.socket.destroy();
                } else if (status === 429 && probe.onRefusalClosed) {
                    res.once('close', probe.onRefusalClosed);
                    res.writeHead(status).flushHeaders();
                } else if (status === 200) {
                    res.writeHead(200, { 'Content-Type': probe.stream ? 'application/octet-stream' : 'image/png' });
                    res.end(probe.stream ? V5_STREAM : PNG);
                } else {
                    res.writeHead(status);
                    res.end(`upstream ${status}`);
                }
            });
            return;
        }
        if (req.url === '/queue-gate') {
            req.resume();
            queuedRequest = () => { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(PNG); };
            return;
        }
        if (req.url === '/v5/ai/generate-image-stream') {
            const chunks = [];
            req.on('data', chunk => chunks.push(Buffer.from(chunk)));
            req.on('end', () => {
                lastStreamRequest = {
                    authorization: req.headers.authorization || '',
                    contentType: req.headers['content-type'] || '',
                    body: Buffer.concat(chunks).toString('utf8'),
                    bytes: Buffer.concat(chunks),
                };
                res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
                res.write(V5_STREAM.subarray(0, 2));
                res.end(V5_STREAM.subarray(2));
            });
            return;
        }
        if (req.url === '/reference/ai/generate-image') {
            const chunks = [];
            req.on('data', chunk => chunks.push(Buffer.from(chunk)));
            req.on('end', () => {
                lastLegacyRequest = JSON.parse(Buffer.concat(chunks).toString('utf8'));
                referenceRequests.push(lastLegacyRequest.parameters.director_reference_images_cached?.[0].data);
                res.writeHead(200, { 'Content-Type': 'image/png' });
                res.end(PNG);
            });
            return;
        }
        if (req.url === '/huge-error/ai/generate-image-stream') {
            const body = Buffer.alloc(1024 * 1024 + 1, 0x78);
            res.writeHead(422, {
                'Content-Length': body.length,
                'Content-Type': 'text/plain',
            });
            res.end(body);
            return;
        }
        req.resume();
        if (req.url === '/redirect/ai/generate-image') {
            res.writeHead(307, { 'Location': '/image/ai/generate-image' });
            res.end();
            return;
        }
        if (req.url === '/cross-origin/ai/generate-image') {
            res.writeHead(307, { 'Location': crossOriginTarget });
            res.end();
            return;
        }
        if (req.url === '/redirect-loop/ai/generate-image') {
            res.writeHead(307, { 'Location': '/redirect-loop/ai/generate-image' });
            res.end();
            return;
        }
        if (req.url === '/slow/ai/generate-image') {
            slowRequestHooks?.started();
            res.once('close', () => slowRequestHooks?.closed());
            return;
        }
        if (req.url === '/gzip/ai/generate-image') {
            const compressed = zlib.gzipSync(PNG);
            res.writeHead(200, {
                'Content-Encoding': 'gzip',
                'Content-Length': compressed.length,
                'Content-Type': 'image/png',
            });
            res.end(compressed);
            return;
        }
        if (req.url === '/deflate/ai/generate-image') {
            const compressed = zlib.deflateSync(PNG);
            res.writeHead(200, {
                'Content-Encoding': 'deflate',
                'Content-Length': compressed.length,
                'Content-Type': 'image/png',
            });
            res.end(compressed);
            return;
        }
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(PNG);
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
});

async function whitePng(width, height) {
    const { default: encodePng, init: initPng } = await import('@jsquash/png/encode.js');
    const { loadDecoderAsset } = await import('../../../modules/draw/server/providers/image-decoder-assets.mjs');
    await initPng(await WebAssembly.compile(await loadDecoderAsset('image/png')));
    const data = new Uint8Array(width * height * 4).fill(255);
    return Buffer.from(await encodePng({ width, height, data }));
}

async function sentReference() {
    const form = await new Response(lastStreamRequest.bytes, {
        headers: { 'Content-Type': lastStreamRequest.contentType },
    }).formData();
    return Buffer.from(await form.get('director_ref_0').arrayBuffer());
}

// Acceptance: only this account's valid PNG reaches the paid provider, in the
// model's required format. Cost: private-file leakage or a charged bad request.
test('the selected account file reaches V4.5 JSON or V5 as a PNG part; missing or truncated files never send upstream', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'lwb-novel-reference-'));
    const filename = 'lwb-novel-character-ref-0b2cde11-542d-474d-8bea-962ac6745011.png';
    const file = join(directory, filename);
    const context = { key: 'test-key' };
    registerReferenceDirectory({ profile: { handle: 'reference-owner' }, directories: { files: directory } });
    const run = (transport, path, owner = 'reference-owner', name = filename) => novelAdapter.execute({ context, owner,
        item: { request: { transport, url: origin + path, payload: { parameters: {} }, characterReferenceFile: name } } });
    try {
        for (const [w, h, width, height] of [[1024, 1536, 832, 1216], [1536, 1024, 1216, 832], [1472, 1472, 1024, 1024]]) {
            const source = await whitePng(w, h);
            await writeFile(file, source);
            const v5 = await run('msgpack-stream', '/v5/ai/generate-image-stream');
            assert.deepEqual(v5.buffer, PNG);
            const sentPng = await sentReference();
            assert.deepEqual([sentPng.readUInt32BE(16), sentPng.readUInt32BE(20)], [width, height]);
            const { default: decodePng } = await import('@jsquash/png/decode.js');
            const { data } = await decodePng(sentPng);
            const pixel = (x, y) => [...data.slice((y * width + x) * 4, (y * width + x + 1) * 4)];
            assert.deepEqual(pixel(0, 0), w === h ? [255, 255, 255, 255] : [0, 0, 0, 255]);
            assert.deepEqual(pixel(width / 2, height / 2), [255, 255, 255, 255]);
            await run('legacy-image', '/reference/ai/generate-image');
            assert.equal(lastLegacyRequest.parameters.director_reference_images_cached[0].data, source.toString('base64'));
            assert.deepEqual(await readFile(file), source);
        }
        assert.match(lastStreamRequest.body, /"data":"director_ref_0"/);
        assert.match(lastStreamRequest.body, /name="director_ref_0"; filename="blob"/);
        const sent = upstreamRequests;
        await writeFile(file, Buffer.concat([PNG.subarray(0, 33), PNG.subarray(-12)]));
        await assert.rejects(run('msgpack-stream', '/v5/ai/generate-image-stream'), { code: 'character_reference_unreadable' });
        await assert.rejects(run('legacy-image', '/reference/ai/generate-image', 'other-owner'), { code: 'character_reference_unreadable' });
        await assert.rejects(run('legacy-image', '/reference/ai/generate-image', 'reference-owner', '../' + filename), { code: 'character_reference_unreadable' });
        await writeFile(file, PNG.subarray(0, 42));
        await assert.rejects(run('legacy-image', '/reference/ai/generate-image'), { code: 'character_reference_unreadable' });
        await rm(file);
        await assert.rejects(run('msgpack-stream', '/v5/ai/generate-image-stream'), { code: 'character_reference_unreadable' });
        assert.equal(upstreamRequests, sent);
    } finally {
        await rm(file, { force: true });
        await rmdir(directory);
    }
});

// Acceptance: proxying must retain valid V5 buckets and stop before a paid
// request if a reference cannot be converted, even when retries are enabled.
test('V5 proxy preserves an already bucketed reference and rejects a broken one locally', async () => {
    const routes = new Map();
    registerTransportRoutes({ post: (path, handler) => routes.set(path, handler) });
    const request = data => ({
        url: origin + '/v5/ai/generate-image-stream', key: 'test-key', timeout: 5000, retryDelayMs: 10,
        payload: { model: 'nai-diffusion-5-full', parameters: {
            director_reference_images_cached: [{ cache_secret_key: 'ref', data }],
        } },
    });
    const source = await whitePng(896, 1152);
    const result = await openImageStream(request(source.toString('base64')));
    result.response.resume();
    assert.deepEqual(await sentReference(), source);
    const sent = upstreamRequests;
    const failure = await invokeRoute(routes.get('/v1/generate-image-stream'), request('AQID'));
    assert.equal(failure.statusCode, 422);
    assert.equal(upstreamRequests, sent);
});

// Acceptance: expiry or cancellation during conversion must prevent even the
// first paid POST, including when the timer callback has not fired yet.
test('V5 preparation respects relay timeout, cancellation and elapsed deadlines before sending', async t => {
    const routes = new Map();
    registerTransportRoutes({ post: (path, handler) => routes.set(path, handler) });
    const source = await whitePng(1472, 1472);
    const request = {
        url: origin + '/v5/ai/generate-image-stream', key: 'test-key', timeout: 25,
        payload: { model: 'nai-diffusion-5-full', parameters: {
            director_reference_images_cached: [{ cache_secret_key: 'ref', data: source.toString('base64') }],
        } },
    };
    const post = t.mock.method(http, 'request');
    const timedOut = await invokeRoute(routes.get('/v1/generate-image-stream'), request);
    assert.equal(timedOut.statusCode, 504);
    const controller = new AbortController();
    const running = openImageStream({ ...request, signal: controller.signal });
    setImmediate(() => controller.abort());
    await assert.rejects(running, { name: 'AbortError' });
    await assert.rejects(openImageStream({ ...request, deadline: performance.now() }), { code: 'timeout' });
    assert.equal(post.mock.callCount(), 0);
});

// Acceptance: the unchanged installed host loads the extension's new signed
// runtime; queued images retain their selected file and later work uses the new
// one. Cost: unusable generation after an extension-only update or wrong images.
test('unchanged host loads built runtime and queued jobs use immutable old/new reference files', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'lwb-novel-queued-reference-'));
    const oldName = 'lwb-novel-character-ref-0b2cde11-542d-474d-8bea-962ac6745011.png';
    const newName = 'lwb-novel-character-ref-0b2cde11-542d-474d-8bea-962ac6745012.png';
    const routes = new Map();
    await init(Object.fromEntries(['get', 'post', 'delete'].map(method => [method, (path, handler) => routes.set(method + path, handler)])));
    const user = { profile: { handle: 'queued-reference-owner' }, directories: { files: directory } };
    const call = (method, path, body, params) => invokeRoute(routes.get(method + path), body, user, params);
    const admit = async (requestId, name, url = origin + '/reference/ai/generate-image', transport = 'legacy-image') => {
        const result = await call('post', '/v1/jobs', {
            provider: 'novelai', requestId, context: { key: 'test-key' }, delay: { min: 1, max: 1 },
            items: [{ request: { transport, url, payload: { parameters: {} },
                ...(name ? { characterReferenceFile: name } : {}) }, timeout: 5000 }],
        });
        assert.equal(result.statusCode, 202, JSON.stringify(result.body));
    };
    const waitFor = async check => {
        const deadline = Date.now() + 5000;
        while (!(await check())) {
            assert.ok(Date.now() < deadline, 'queued work must settle');
            await new Promise(resolve => setTimeout(resolve, 5));
        }
    };
    try {
        await writeFile(join(directory, oldName), PNG);
        const prepared = await call('post', '/v2/generate-image', { operation: 'prepare-character-references' });
        assert.equal(prepared.body.ok, true, JSON.stringify(prepared.body));
        await admit('queue-blocker', null, origin + '/queue-gate');
        await waitFor(() => queuedRequest);
        await admit('queued-old-file', oldName);
        const newer = Buffer.from(PNG);
        newer[28] ^= 1;
        await writeFile(join(directory, newName), newer);
        await admit('queued-new-file', newName);
        const start = referenceRequests.length;
        queuedRequest();
        queuedRequest = null;
        await waitFor(async () => (await call('get', '/v1/jobs/:jobId', null, { jobId: 'queued-new-file' })).body.job.state === 'completed');
        assert.deepEqual(referenceRequests.slice(start), [PNG.toString('base64'), newer.toString('base64')]);
        // The signed runtime must include the PNG codec and resize before a paid V5 job.
        await writeFile(join(directory, newName), await whitePng(1024, 1536));
        lastStreamRequest = null;
        await admit('queued-v5-file', newName, origin + '/v5/ai/generate-image-stream', 'msgpack-stream');
        await waitFor(async () => (await call('get', '/v1/jobs/:jobId', null, { jobId: 'queued-v5-file' })).body.job.state === 'completed');
        const png = await sentReference();
        assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [832, 1216]);
    } finally {
        queuedRequest?.();
        queuedRequest = null;
        await rm(join(directory, oldName), { force: true });
        await rm(join(directory, newName), { force: true });
        await rmdir(directory);
    }
});

after(async () => {
    await exit();
    await new Promise(resolve => server.close(resolve));
});

test('follows bounded same-origin redirects and preserves image MIME', async () => {
    const result = await generateImage({
        url: `${origin}/redirect/ai/generate-image`,
        key: 'key',
        payload: {},
        insecure: false,
    });

    assert.equal(result.ok, true);
    assert.equal(result.mime, 'image/png');
    assert.equal(result.base64, PNG.toString('base64'));
});

test('decodes gzip responses from non-compliant upstreams', async () => {
    const result = await generateImage({
        url: `${origin}/gzip/ai/generate-image`,
        key: 'key',
        payload: {},
        insecure: false,
    });

    assert.equal(result.ok, true);
    assert.equal(result.mime, 'image/png');
    assert.equal(result.base64, PNG.toString('base64'));
});

test('decodes deflate responses from non-compliant upstreams', async () => {
    const result = await generateImage({
        url: `${origin}/deflate/ai/generate-image`,
        key: 'key',
        payload: {},
        insecure: false,
    });

    assert.equal(result.ok, true);
    assert.equal(result.mime, 'image/png');
    assert.equal(result.base64, PNG.toString('base64'));
});

test('exposes decoded legacy images as buffers for background jobs', async () => {
    const result = await generateImageBuffer({
        url: `${origin}/image/ai/generate-image`,
        key: 'key',
        payload: {},
        insecure: false,
    });

    assert.equal(result.ok, true);
    assert.equal(result.mime, 'image/png');
    assert.deepEqual(result.buffer, PNG);
});

test('sends V5 as multipart request JSON and exposes the upstream stream unchanged', async () => {
    const payload = {
        input: '1girl, happy',
        model: 'nai-diffusion-5-full',
        parameters: { params_version: 4, stream: 'msgpack' },
    };
    const result = await openImageStream({
        url: `${origin}/v5/ai/generate-image-stream`,
        key: 'v5-key',
        payload,
        insecure: false,
    });
    assert.equal(result.ok, true);
    const chunks = [];
    for await (const chunk of result.response) chunks.push(Buffer.from(chunk));

    assert.equal(lastStreamRequest.authorization, 'Bearer v5-key');
    const boundary = /boundary=([^;]+)/i.exec(lastStreamRequest.contentType)?.[1];
    assert.ok(boundary);
    assert.match(lastStreamRequest.body, /name="request"; filename="blob"/);
    assert.match(lastStreamRequest.body, /Content-Type: application\/json/);
    assert.match(lastStreamRequest.body, new RegExp(`--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}--`));
    assert.ok(lastStreamRequest.body.includes(JSON.stringify(payload)));
    assert.deepEqual(Buffer.concat(chunks), V5_STREAM);
});

test('extracts the final V5 PNG on the server for background jobs', async () => {
    const result = await generateV5ImageBuffer({
        url: `${origin}/v5/ai/generate-image-stream`,
        key: 'v5-key',
        payload: { input: 'test', model: 'nai-diffusion-5-full' },
        insecure: false,
    });

    assert.equal(result.ok, true);
    assert.equal(result.mime, 'image/png');
    assert.deepEqual(result.buffer, PNG);
});

test('tests the selected V5 transport instead of falling back to the V3 JSON endpoint', async () => {
    const payload = {
        input: 'test',
        model: 'nai-diffusion-5-curated',
        parameters: { params_version: 4, stream: 'msgpack' },
    };
    const result = await testConnection({
        url: `${origin}/v5/ai/generate-image-stream`,
        key: 'v5-test-key',
        insecure: false,
        payload,
        multipart: true,
    });

    assert.equal(result.ok, true);
    assert.equal(lastStreamRequest.authorization, 'Bearer v5-test-key');
    assert.match(lastStreamRequest.contentType, /^multipart\/form-data; boundary=/);
    assert.match(lastStreamRequest.body, /"model":"nai-diffusion-5-curated"/);
    assert.match(lastStreamRequest.body, /"params_version":4/);
});

test('bounds upstream V5 error bodies to 1 MiB', async () => {
    const result = await openImageStream({
        url: `${origin}/huge-error/ai/generate-image-stream`,
        key: 'v5-key',
        payload: { model: 'nai-diffusion-5-full' },
        insecure: false,
    });

    assert.equal(result.ok, false);
    assert.equal(result.status, 422);
    // 超限的错误体不得被原样带出：摘要必须短小，并说明是读取失败而不是真实的上游文案。
    assert.ok(result.error.length < 1024);
    assert.match(result.error, /1048576/);
});

// Cost: repeat a paid POST after an ambiguous disconnect, or discard a successful
// retry instead of returning it as the original request's result.
test('NovelAI relay and background jobs retry eligible upstream failures only within the original request', async () => {
    const routes = new Map();
    registerTransportRoutes({ post: (path, handler) => routes.set(path, handler) });
    const scenarios = [
        ['relay', [410, 200], true, 2],
        ['relay', [410, 200], false, 1],
        ['relay', ['disconnect', 200], true, 1],
        ['background', [503, 200], true, 2],
        ['background', [503, 502, 200], true, 2],
        ['background', [429, 429, 200], true, 3],
        ['background', [401, 200], true, 1],
        ['background', [410, 200], false, 1],
    ];
    for (const [index, [mode, replies, retry, count]] of scenarios.entries()) {
        const path = `/retry-probe/${index}`;
        const probe = { replies: [...replies], requests: [] };
        retryProbes.set(path, probe);
        const url = origin + path, key = 'test-key', payload = { parameters: { seed: 123 } };
        const retryDelayMs = retry ? 10 : undefined;
        const final = replies[count - 1];
        try {
            if (mode === 'relay') {
                const reply = await invokeRoute(routes.get('/v2/generate-image'), { url, key, payload, retryDelayMs, timeout: 5000 });
                if (final === 200) assert.equal(reply.body.base64, PNG.toString('base64'));
                else {
                    assert.equal(reply.body.ok, false);
                    if (final !== 'disconnect') assert.equal(reply.body.status, final);
                }
            } else {
                const normalized = novelAdapter.normalize({ key, retryDelayMs }, [
                    { request: { transport: 'legacy-image', url, payload }, timeout: 5000 },
                ], { parseTimeout: Number, parseUrl: String });
                const generate = novelAdapter.execute({ context: normalized.context, item: normalized.items[0] });
                if (final === 200) assert.deepEqual((await generate).buffer, PNG);
                else await assert.rejects(generate, { status: final, message: `upstream ${final}` });
            }
            assert.equal(probe.requests.length, count, `${mode}: ${replies}`);
            for (const body of probe.requests) assert.deepEqual(JSON.parse(body.toString('utf8')), payload);
        } finally {
            retryProbes.delete(path);
        }
    }
});

test('cancelling a NovelAI backend retry during rate-limit backoff prevents the next purchase', async () => {
    const controller = new AbortController();
    const path = '/cancel-retry/ai/generate-image';
    const probe = { replies: [429, 200], requests: [], onRefusalClosed: () => controller.abort() };
    retryProbes.set(path, probe);
    try {
        await assert.rejects(generateImage({
            url: origin + path, key: 'test-key', payload: {}, retryDelayMs: 1000, signal: controller.signal,
        }), { name: 'AbortError' });
        assert.equal(probe.requests.length, 1);
    } finally {
        retryProbes.delete(path);
    }
});

test('the installed runtime retries a V5 upstream refusal and forwards the successful stream unchanged', async t => {
    const {
        DRAW_RUN_PLANNER_LAYOUT_CAPABILITY,
        DRAW_RUN_PLANNER_RETRY_CAPABILITY,
        DRAW_RUN_RUNTIME_CAPABILITY,
    } = await import('../../../modules/draw/shared/draw-run-client.js');
    const { SERVER_PLUGIN_VERSION } = await import('../../../shared/server-plugin/identity.js');
    let statusHandler;
    let streamHandler;
    await init({
        get(path, routeHandler) {
            if (path === '/status') statusHandler = routeHandler;
        },
        post(path, routeHandler) {
            if (path === '/v1/generate-image-stream') streamHandler = routeHandler;
        },
        delete() {},
    });

    const statusResponse = {
        status(code) {
            this.statusCode = code;
            return this;
        },
        send(body) {
            this.body = body;
            return this;
        },
    };
    statusHandler({}, statusResponse);
    assert.equal(statusResponse.statusCode, 200);
    assert.equal(statusResponse.body.version, SERVER_PLUGIN_VERSION);
    for (const capability of [
        'v5-msgpack-stream',
        'image-batch-jobs-v1',
        'novelai-v5-final-image-v1',
        'draw-runs-v1',
        DRAW_RUN_RUNTIME_CAPABILITY,
        DRAW_RUN_PLANNER_LAYOUT_CAPABILITY,
        DRAW_RUN_PLANNER_RETRY_CAPABILITY,
        'draw-work-cancellation-v1',
    ]) assert.equal(statusResponse.body.capabilities.includes(capability), true);

    const req = new EventEmitter();
    const path = '/retry-v5/ai/generate-image-stream';
    const probe = { replies: [410, 200], requests: [], stream: true };
    retryProbes.set(path, probe);
    t.after(() => retryProbes.delete(path));
    req.user = { directories: { extensions: require('node:path').resolve(__dirname, '../../../..') } };
    req.aborted = false;
    req.destroyed = false;
    req.body = {
        url: origin + path,
        key: 'v5-key',
        payload: { input: 'test', model: 'nai-diffusion-5-full' },
        timeout: 1000,
        retryDelayMs: 10,
    };
    const res = new PassThrough();
    const output = [];
    const headers = new Map();
    res.on('data', chunk => output.push(Buffer.from(chunk)));
    res.setHeader = (name, value) => headers.set(String(name).toLowerCase(), value);
    res.getHeader = name => headers.get(String(name).toLowerCase());
    res.status = code => {
        res.statusCode = code;
        return res;
    };
    res.type = value => {
        res.setHeader('Content-Type', value);
        return res;
    };
    res.send = body => {
        res.end(body);
        return res;
    };

    await streamHandler(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.getHeader('Content-Type'), 'application/octet-stream');
    assert.deepEqual(Buffer.concat(output), V5_STREAM);
    assert.equal(probe.requests.length, 2);
    assert.deepEqual(probe.requests[0], probe.requests[1]);
});

test('does not forward the API key across origins', async () => {
    let authorization = null;
    const target = http.createServer((req, res) => {
        authorization = req.headers.authorization || '';
        req.resume();
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(PNG);
    });
    await new Promise(resolve => target.listen(0, '127.0.0.1', resolve));
    crossOriginTarget = `http://127.0.0.1:${target.address().port}/ai/generate-image`;

    try {
        const result = await generateImage({
            url: `${origin}/cross-origin/ai/generate-image`,
            key: 'secret-key',
            payload: {},
            insecure: false,
        });
        assert.equal(result.ok, true);
        assert.equal(authorization, '');
    } finally {
        crossOriginTarget = '';
        await new Promise(resolve => target.close(resolve));
    }
});

test('rejects redirect loops after five hops', async () => {
    await assert.rejects(
        generateImage({
            url: `${origin}/redirect-loop/ai/generate-image`,
            key: 'key',
            payload: {},
            insecure: false,
        }),
        /exceeded 5 redirects/,
    );
});

test('does not start an upstream request after the client already disconnected', async () => {
    let handler;
    await init({
        get() {},
        post(path, routeHandler) {
            if (path === '/v1/generate-image') handler = routeHandler;
        },
        delete() {},
    });

    const req = new EventEmitter();
    req.user = { directories: { extensions: require('node:path').resolve(__dirname, '../../../..') } };
    req.aborted = true;
    req.destroyed = true;
    req.body = { url: origin, key: 'key', payload: {} };
    const res = new EventEmitter();
    res.destroyed = true;
    res.writableEnded = false;
    res.status = () => res;
    res.send = () => res;
    const beforeCount = upstreamRequests;

    await handler(req, res);

    assert.equal(upstreamRequests, beforeCount);
});

test('responds after SillyTavern middleware destroys an already complete request body', async () => {
    let handler;
    await init({
        get() {},
        post(path, routeHandler) {
            if (path === '/v2/test') handler = routeHandler;
        },
        delete() {},
    });

    const req = new EventEmitter();
    req.user = { directories: { extensions: require('node:path').resolve(__dirname, '../../../..') } };
    req.aborted = false;
    req.complete = true;
    req.destroyed = true;
    req.body = {
        url: `${origin}/image/ai/generate-image`,
        key: 'key',
        payload: { input: 'test' },
        timeout: 1000,
    };
    const res = new EventEmitter();
    res.destroyed = false;
    res.writableEnded = false;
    res.status = status => {
        res.statusCode = status;
        return res;
    };
    res.send = body => {
        res.writableEnded = true;
        res.body = body;
        return res;
    };

    await handler(req, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { ok: true });
});

test('keeps the v1.0.1 validation order ahead of legacy URL resolution', async () => {
    let generateHandler;
    let testHandler;
    await init({
        get() {},
        post(path, routeHandler) {
            if (path === '/v1/generate-image') generateHandler = routeHandler;
            if (path === '/v1/test') testHandler = routeHandler;
        },
        delete() {},
    });

    const missingKey = await invokeRoute(generateHandler, {
        url: 'not a url',
        payload: {},
        timeout: 1000,
    });
    assert.equal(missingKey.statusCode, 400);
    assert.equal(missingKey.body.error, 'API key is required');

    const missingPayload = await invokeRoute(generateHandler, {
        url: 'not a url',
        key: 'key',
        timeout: 1000,
    });
    assert.equal(missingPayload.statusCode, 400);
    assert.equal(missingPayload.body.error, 'payload is required');

    const invalidTimeout = await invokeRoute(generateHandler, {
        url: 'not a url',
        key: 'key',
        payload: {},
        timeout: 0,
    });
    assert.equal(invalidTimeout.statusCode, 400);
    assert.equal(invalidTimeout.body.error, 'timeout must be a positive number');

    const testMissingKey = await invokeRoute(testHandler, {
        url: 'not a url',
        timeout: 1000,
    });
    assert.equal(testMissingKey.statusCode, 400);
    assert.equal(testMissingKey.body.error, 'API key is required');
});

test('rejects unresolved backend URLs before starting an upstream request', async () => {
    let handler;
    await init({
        get() {},
        post(path, routeHandler) {
            if (path === '/v2/generate-image') handler = routeHandler;
        },
        delete() {},
    });

    const req = new EventEmitter();
    req.user = { directories: { extensions: require('node:path').resolve(__dirname, '../../../..') } };
    req.aborted = false;
    req.destroyed = false;
    req.body = { url: '/relative/ai/generate-image', key: 'key', payload: {}, timeout: 1000 };
    const res = new EventEmitter();
    res.destroyed = false;
    res.writableEnded = false;
    res.status = status => {
        res.statusCode = status;
        return res;
    };
    res.send = body => {
        res.writableEnded = true;
        res.body = body;
        return res;
    };
    const beforeCount = upstreamRequests;

    await handler(req, res);

    assert.equal(res.statusCode, 400);
    assert.match(res.body.error, /complete HTTP\(S\) url/);
    assert.equal(upstreamRequests, beforeCount);
});

test('aborts an active upstream request', async () => {
    let markStarted;
    let markClosed;
    const started = new Promise(resolve => { markStarted = resolve; });
    const closed = new Promise(resolve => { markClosed = resolve; });
    slowRequestHooks = { started: markStarted, closed: markClosed };
    const controller = new AbortController();
    const pending = generateImage({
        url: `${origin}/slow/ai/generate-image`,
        key: 'key',
        payload: {},
        insecure: false,
        signal: controller.signal,
    });

    await started;
    controller.abort();
    await assert.rejects(pending, error => error.name === 'AbortError');
    await closed;
    slowRequestHooks = null;
});

test('enforces the request timeout inside the backend plugin', async () => {
    let handler;
    await init({
        get() {},
        post(path, routeHandler) {
            if (path === '/v1/generate-image') handler = routeHandler;
        },
        delete() {},
    });

    const req = new EventEmitter();
    req.user = { directories: { extensions: require('node:path').resolve(__dirname, '../../../..') } };
    req.aborted = false;
    req.destroyed = false;
    req.body = { url: `${origin}/slow`, key: 'key', payload: {}, timeout: 20 };
    const res = new EventEmitter();
    res.destroyed = false;
    res.writableEnded = false;
    res.status = status => {
        res.statusCode = status;
        return res;
    };
    res.send = body => {
        res.writableEnded = true;
        res.body = body;
        return res;
    };

    await handler(req, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { ok: false, code: 'timeout', error: 'NovelAI request timed out' });
});
