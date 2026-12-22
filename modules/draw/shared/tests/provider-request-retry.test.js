import assert from 'node:assert/strict';
import test from 'node:test';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { fixture } from './helpers/draw-journey.js';
import { SERVER_PLUGIN_BASE } from '../../../../shared/server-plugin/identity.js';

// Acceptance contracts (cost: duplicate charges / discarded paid results):
// - The browser retries only direct NovelAI. For backend sends it opts into server-side retries without resubmitting.
// - Removal or cancellation before either submission prevents that submission.
// - A successful retry is delivered once; final failure keeps its actual cause on the card.
// - Compatible installed hosts must accept redraws regardless of release number (protocol mismatch).
// - A failed check must retain its cause, leave the saved picture selected and never submit a paid request.
// - Losing the response after a POST must preserve an unknown outcome and never resubmit.
const host = {};
globalThis.__providerRetryTest = host;
const { window, document } = parseHTML('<html><body></body></html>');
Object.assign(globalThis, { window, document });
const stubs = {
    'runtime-headers.js': 'exports.serverRuntimeHeaders=()=>({});',
    'extensions.js': 'exports.getContext=()=>({chat:[],characters:[]});',
    '../../../../../variables.js': 'exports.getLocalVariable=exports.setLocalVariable=()=>{throw Error("Unexpected host variable access");};',
    'script.js': 'exports.getRequestHeaders=()=>({});',
    'utils.js': 'exports.uuidv4=()=>"retry-fixture";',
    'user.js': 'exports.getCurrentUserHandle=()=>"retry-user";',
    'event-manager.js': 'exports.createModuleEvents=()=>({});exports.event_types={};',
    'server-storage.js': 'exports.NovelDrawStorage={};exports.SdDrawStorage={};exports.ComfyDrawStorage={};',
    'scene-planner.js': 'module.exports={};',
    'worldbook-processor.js': 'module.exports={};',
    'draw-agent.js': 'module.exports={};',
    'draw-common.js': 'exports.DEFAULT_MESSAGE_FILTER_RULES=[];',
    'after-ai-gate.js': 'module.exports={};',
    'serial-image-request-queue.js': 'exports.createSerialImageRequestQueue=()=>({enqueue:run=>run()});',
    'recoverable-image-jobs.js': 'exports.submitRecoverableImageJob=input=>globalThis.__providerRetryTest.backendJob(input);',
};
const bundle = await build({
    stdin: { contents: `export {runNovelImageBatch} from '../../providers/novelai/novel-draw.js';
        export {generateSdImage} from '../../providers/sd-webui/sd-draw.js';
        export {generateComfyImage} from '../../providers/comfyui/comfy-draw.js';`,
    resolveDir: fileURLToPath(new URL('.', import.meta.url)) },
    bundle: true, write: false, platform: 'node', format: 'esm',
    plugins: [{ name: 'retry-host-boundaries', setup(builder) {
        builder.onResolve({ filter: /\.js$/ }, ({ path }) => {
            const name = Object.hasOwn(stubs, path) ? path : path.split('/').at(-1);
            return Object.hasOwn(stubs, name) ? { path: name, namespace: 'host' } : null;
        });
        builder.onLoad({ filter: /.*/, namespace: 'host' }, ({ path }) => ({ contents: stubs[path] }));
        builder.onLoad({ filter: /[\\/]novel-draw\.js$/ }, async ({ path }) => ({
            contents: `${await readFile(path, 'utf8')}
                getRuntimeSettings=()=>globalThis.__providerRetryTest.settings;
                export {runNovelImageBatch};`,
        }));
    } }],
});
// eslint-disable-next-line no-unsanitized/method -- Only local source and fixed offline host stubs enter this bundle.
const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=provider-request-retry-fixture.mjs').toString('base64'));
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN3sAAAAASUVORK5CYII=', 'base64');
const compiledBatch = { items: [{ request: { url: 'https://novelai.invalid/ai/generate-image', transport: 'legacy-image', payload: {} } }] };
const v5Batch = { items: [{ request: { ...compiledBatch.items[0].request, transport: 'msgpack-stream' } }] };
const installedHost = { ok: true, version: '3.1.0', runtimeHostAbi: 1 };
async function novel(sendMode = 'frontend', handlers = {}, useImageBackendJobs = false, status = () => Response.json(installedHost)) {
    host.settings = { apiKey: 'offline-fixture', sendMode, timeout: 30000, requestDelay: { min: 1, max: 1 }, useImageBackendJobs };
    const transport = globalThis.fetch;
    if (sendMode === 'backend') {
        globalThis.fetch = async (url, options) => url === `${SERVER_PLUGIN_BASE}/status` && options.method === 'GET'
            ? status() : transport(url, options);
    }
    try { return await api.runNovelImageBatch({ requests: [{}], compiledBatch, ...handlers }); }
    finally { globalThis.fetch = transport; }
}

test('compatible NovelAI hosts admit redraws without legacy capability flags', async t => {
    let sends = 0, jobs = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        sends++;
        return Response.json({ ok: true, mime: 'image/png', base64: image.toString('base64') });
    });
    host.backendJob = async () => { jobs++; return {}; };
    for (const version of ['3.1.0', '3.2.0']) {
        const status = () => Response.json({ ...installedHost, version });
        const draw = await novel('backend', {}, false, status);
        assert.equal(draw.outcomes[0].state, 'ready');
        await novel('backend', { compiledBatch: v5Batch, recoverable: { plan: {} } }, true, status);
    }
    assert.equal(sends, 2);
    assert.equal(jobs, 2);
});

test('backend failures stop NovelAI before submission and preserve distinct causes', async t => {
    const posts = t.mock.method(globalThis, 'fetch', async () => Response.error());
    host.backendJob = t.mock.fn(async () => ({}));
    for (const [reason, status] of [
        ['notInstalled', () => new Response(null, { status: 404 })],
        ['httpError', () => new Response(null, { status: 403 })],
        ['badResponse', () => new Response('<html>')],
        ['unreachable', () => { throw new TypeError('offline'); }],
        ['outdated', () => Response.json({ ok: true, version: '3.0.0' })],
        ['outdated', () => Response.json({ ...installedHost, version: '3.2.0', runtimeHostAbi: 0 })],
    ]) {
        await assert.rejects(novel('backend', {}, false, status), { backendReason: reason, imageRequestOutcome: 'not-submitted' });
    }
    await assert.rejects(novel('backend', { recoverable: { plan: {} } }, true,
        () => new Response(null, { status: 404 })), { backendReason: 'notInstalled' });
    assert.equal(posts.mock.callCount(), 0);
    assert.equal(host.backendJob.mock.callCount(), 0);
});

test('a rejected redraw leaves the previous image selected and its chat reference intact on reload', async t => {
    const h = await fixture(['[image:probe]']);
    t.after(h.stop);
    const saved = { imgId: 'original', savedUrl: '/images/original.png', tags: 'sunset' };
    await h.api.setDrawSavedEntry(0, 'probe', saved);
    await h.api.setSlotSelection('probe', saved.imgId);
    const before = h.persisted();
    for (const backend of [false, true]) {
        await assert.rejects(h.api.submitPreparedChatImages({
            ctx: h.ctx, message: h.messages[0], messageId: 0, sourceText: h.messages[0].mes,
            tasks: [{ scene: saved.tags, placement: { mode: 'existing', slotId: 'probe' } }],
            metadata: [{ tags: saved.tags }], backend,
            run: handlers => novel('backend', handlers, backend, () => new Response(null, { status: 404 })),
        }), { backendReason: 'notInstalled' });
        assert.equal(await h.api.getSlotSelection('probe'), saved.imgId);
        assert.deepEqual((await h.api.getPreviewsBySlot('probe')).map(item => item.imgId), [saved.imgId]);
        assert.equal(h.api.getDrawSavedEntry(h.messages[0], 'probe').savedUrl, saved.savedUrl);
        assert.deepEqual(h.persisted(), before);
    }
    h.ctx.chat = structuredClone(h.persisted());
    assert.equal(h.api.getDrawSavedEntry(h.ctx.chat[0], 'probe').savedUrl, saved.savedUrl);
});

test('a lost backend POST response stays unknown for both legacy and V5 images', async t => {
    let respond;
    const posts = t.mock.method(globalThis, 'fetch', async () => respond());
    for (const failure of [
        () => { throw new TypeError('offline'); },
        () => new Response(new ReadableStream({ start(controller) { controller.error(new TypeError('interrupted')); } })),
    ]) {
        respond = failure;
        for (const batch of [compiledBatch, v5Batch]) {
            const before = posts.mock.callCount();
            const { outcomes } = await novel('backend', { compiledBatch: batch });
            assert.equal(outcomes[0].error.backendReason, 'connectionLost');
            assert.equal(outcomes[0].error.imageRequestOutcome, 'unknown');
            assert.equal(posts.mock.callCount(), before + 1);
        }
    }
});

test('the browser retries HTTP 410 and 5xx only for direct NovelAI, at most once', async t => {
    const originalFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = originalFetch; });
    for (const status of [410, 500, 501, 502, 503, 504, 599]) {
        for (const mode of ['frontend', 'frontend-v5', 'backend', 'sd', 'comfy-proxy', 'comfy-direct']) {
            let requests = 0;
            globalThis.fetch = async () => { requests++; return new Response('upstream failure', { status }); };
            if (mode === 'frontend' || mode === 'frontend-v5' || mode === 'backend') {
                const result = mode === 'frontend-v5' ? await novel('frontend', {
                    compiledBatch: { items: [{ request: { ...compiledBatch.items[0].request, transport: 'msgpack-stream' } }] },
                }) : await novel(mode);
                assert.equal(result.outcomes[0].state, 'failed');
                assert.equal(result.outcomes[0].error.status, status);
            } else if (mode === 'sd') {
                await assert.rejects(api.generateSdImage({ payload: {}, generationConfig: { host: 'https://sd.invalid', prepared: true } }));
            } else {
                await assert.rejects(api.generateComfyImage({ prepared: { workflow: {} },
                    generationConfig: { host: 'https://comfy.invalid', prepared: true,
                        connectionMode: mode === 'comfy-direct' ? 'direct' : 'proxy' } }));
            }
            assert.equal(requests, mode.startsWith('frontend') ? 2 : 1, `${mode}: HTTP ${status}`);
        }
    }
    let submissions = 0;
    host.backendJob = async handlers => {
        submissions++;
        await handlers.onItemSettled({ index: 0, state: 'failed', error: { status: 503, message: 'upstream failure' } });
        return {};
    };
    globalThis.fetch = async () => { throw Error('Background failure must not fall back to another request'); };
    const result = await novel('backend', { recoverable: { plan: {} } }, true);
    assert.equal(submissions, 1);
    assert.equal(result.outcomes[0].state, 'failed');
    assert.equal(result.outcomes[0].error.status, 503);
});

test('the browser retries direct 429 but sends backend requests only once with server retry enabled', async t => {
    const originalFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = originalFetch; });
    for (const [mode, forwarded, count] of [['frontend', false, 3], ['backend', true, 1], ['backend', false, 1], ['stream', false, 1]]) {
        let sent = 0;
        globalThis.fetch = async (_url, { body }) => {
            sent++;
            if (mode !== 'frontend') assert.equal(JSON.parse(body).retryDelayMs, 1);
            return forwarded ? Response.json({ ok: false, status: 429 }) : new Response('busy', { status: 429 });
        };
        const result = mode === 'stream' ? await novel('backend', {
            compiledBatch: { items: [{ request: { ...compiledBatch.items[0].request, transport: 'msgpack-stream' } }] },
        }) : await novel(mode);
        assert.equal(result.outcomes[0].error.status, 429);
        assert.equal(result.outcomes[0].error.imageRequestOutcome, mode === 'frontend' || forwarded ? 'rejected' : 'unknown');
        assert.equal(sent, count);
    }
});

test('direct NovelAI never retries rejection, disconnection, timeout or a broken success body', async t => {
    const originalFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = originalFetch; });
    const failures = [
        ...[400, 401, 402].map(status => () => new Response('rejected', { status })),
        () => { throw new TypeError('Failed to fetch'); },
        () => { throw new DOMException('timeout', 'AbortError'); },
        () => new Response(new ReadableStream({ start(controller) { controller.error(new TypeError('stream lost')); } }),
            { headers: { 'Content-Type': 'image/png' } }),
    ];
    for (const failure of failures) {
        let requests = 0;
        globalThis.fetch = async () => { requests++; return failure(); };
        const result = await novel();
        assert.equal(requests, 1);
        assert.equal(result.outcomes[0].state, 'failed');
    }
});

test('a malformed proxy envelope with a status field cannot authorize a retry', async t => {
    const originalFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = originalFetch; });
    let sent = 0;
    globalThis.fetch = async () => { sent++; return Response.json({ status: 429 }); };
    const result = await novel('backend');
    assert.equal(sent, 1);
    assert.equal(result.outcomes[0].error.imageRequestOutcome, 'unknown');
});

test('a NovelAI 410 retry sends the same request and delivers the image once', async t => {
    const originalFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = originalFetch; });
    const requests = [];
    let starts = 0, deliveries = 0;
    globalThis.fetch = async (url, { body }) => {
        requests.push({ url, body });
        return requests.length === 1 ? new Response('gone', { status: 410 })
            : new Response(image, { headers: { 'Content-Type': 'image/png' } });
    };
    const result = await novel('frontend', {
        onItemStarting: () => { starts++; }, onItemReady: () => { deliveries++; },
    });
    assert.equal(result.outcomes[0].state, 'ready');
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1], requests[0]);
    assert.equal(starts, 2);
    assert.equal(deliveries, 1);
});

test('cancellation during either admission or the first HTTP failure cannot resubmit', async t => {
    const originalFetch = globalThis.fetch;
    t.after(() => { globalThis.fetch = originalFetch; });
    for (const cancelAt of ['first-admission', 'http-failure', 'retry-admission']) {
        const controller = new AbortController();
        let requests = 0, starts = 0;
        globalThis.fetch = async () => {
            requests++;
            if (cancelAt === 'http-failure') controller.abort();
            return new Response('unavailable', { status: 503 });
        };
        const result = await novel('frontend', { signal: controller.signal, onItemStarting: async () => {
            starts++;
            if (cancelAt === 'first-admission' || cancelAt === 'retry-admission' && starts === 2) controller.abort();
        } });
        assert.equal(requests, cancelAt === 'first-admission' ? 0 : 1);
        assert.equal(result.outcomes[0].error.imageRequestOutcome, requests === 0 ? 'not-submitted' : 'unknown');
    }
});

test('removing an actual in-flight card prevents a NovelAI retry and leaves no image record', async t => {
    const h = await fixture(['body']); t.after(h.stop);
    h.start(); await h.pump(3);
    let requests = 0, release;
    globalThis.fetch = async () => {
        requests++;
        if (requests === 1) return new Promise(resolve => { release = resolve; });
        return new Response(image, { headers: { 'Content-Type': 'image/png' } });
    };
    const completed = h.api.submitPreparedChatImages({ ctx: h.ctx, message: h.ctx.chat[0], messageId: 0,
        sourceText: 'body', tasks: [{ scene: 'image', placement: { mode: 'tail' } }], metadata: [{ tags: 'image' }],
        backend: false, run: handlers => novel('frontend', handlers) });
    await h.pump(8);
    assert.equal(requests, 1);
    await h.api.removeChatImageSlot(h.body(0).querySelector('.xb-nd-img'));
    release(new Response('unavailable', { status: 503 }));
    const output = await completed;
    assert.equal(requests, 1);
    assert.equal(output.results[0].discarded, true);
    assert.deepEqual(await h.api.getPreviewsForMessage(h.ctx.chatId, 0), []);
});

test('the final backend 410 reaches the saved card with its status and original reason', async t => {
    const h = await fixture(['body']); t.after(h.stop);
    let lastError;
    globalThis.fetch = async () => Response.json({ ok: false, status: 410, error: 'upstream resource gone' });
    await h.api.submitPreparedChatImages({ ctx: h.ctx, message: h.ctx.chat[0], messageId: 0,
        sourceText: 'body', tasks: [{ scene: 'image', placement: { mode: 'tail' } }], metadata: [{ tags: 'image' }],
        backend: false, run: handlers => novel('backend', { ...handlers, onItemSettled: async details => {
            lastError = details.error;
            await handlers.onItemSettled(details);
        } }) });
    const [record] = await h.api.getPreviewsForMessage(h.ctx.chatId, 0);
    assert.equal(lastError.status, 410);
    assert.match(lastError.message, /HTTP 410.*upstream resource gone/);
    assert.equal(record.errorMessage, lastError.message);
    assert.ok(h.body(0).textContent.includes(lastError.message));
    assert.deepEqual(h.counters.warnings, []);
});
