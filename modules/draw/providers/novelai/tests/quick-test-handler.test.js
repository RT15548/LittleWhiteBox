import assert from 'node:assert/strict';
import test from 'node:test';
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { deleteGalleryImages } from '../../../shared/gallery-batch.js';

// Acceptance: the actual iframe handler must retain paid output across write /
// history-read failures, reopen, retry and concurrent messages, without resubmit.
const host = { overview: async () => ({ stats: { count: 1 }, summary: {} }) };
globalThis.__quickTestHandler = host;
const stubs = {
    'novel-prompts.js': 'exports.DEFAULT_PROMPT_CONFIG={topSystem:"fixture",topSystemPov:"fixture",sceneRules:"fixture"};exports.PROMPT_TEMPLATE_VERSION=1;exports.normalizeNovelPromptGuideOverrides=()=>({});',
    'extensions.js': 'exports.getContext=()=>({chat:[],characters:[]});',
    'script.js': 'exports.getRequestHeaders=()=>({});',
    'utils.js': 'exports.uuidv4=()=>"fixture-id";',
    'user.js': 'exports.getCurrentUserHandle=()=>"fixture-user";',
    'event-manager.js': 'exports.createModuleEvents=()=>({});exports.event_types={};',
    'server-storage.js': 'exports.NovelDrawStorage={getStrict:(...args)=>globalThis.__quickTestHandler.storage.getStrict(...args),updateAndSave:(...args)=>globalThis.__quickTestHandler.storage.updateAndSave(...args)};',
    'gallery-cache.js': 'exports.storePreview=record=>globalThis.__quickTestHandler.store(record);exports.getSlotPreviewPage=(...args)=>globalThis.__quickTestHandler.page(...args);exports.deleteGallerySelection=ids=>globalThis.__quickTestHandler.removeSelected(ids);exports.getPreview=id=>globalThis.__quickTestHandler.read(id);exports.getGalleryOverview=()=>globalThis.__quickTestHandler.overview();',
    'scene-planner.js': 'module.exports={};',
    'worldbook-processor.js': 'module.exports={};',
    'draw-agent.js': 'module.exports={};',
    'draw-common.js': 'exports.DEFAULT_MESSAGE_FILTER_RULES=[];',
    'after-ai-gate.js': 'module.exports={};',
    'iframe-messaging.js': 'exports.isTrustedMessage=()=>true;exports.postToIframe=(_,message)=>globalThis.__quickTestHandler.messages.push(message);',
};
const bundle = await build({
    entryPoints: [fileURLToPath(new URL('../novel-draw.js', import.meta.url))],
    bundle: true, write: false, platform: 'node', format: 'esm',
    plugins: [{ name: 'quick-test-io', setup(builder) {
        builder.onResolve({ filter: /\.js$/ }, ({ path }) => {
            const name = path.split('/').at(-1);
            return Object.hasOwn(stubs, name) ? { path: name, namespace: 'host' } : null;
        });
        builder.onLoad({ filter: /.*/, namespace: 'host' }, ({ path }) => ({ contents: stubs[path] }));
        builder.onLoad({ filter: /[\\/]novel-draw\.js$/ }, async ({ path }) => ({
            contents: `${await readFile(path, 'utf8')}\ngenerateNovelImage = (...args) => globalThis.__quickTestHandler.generate(...args); export { handleFrameMessage, pushTestHistory, saveCharacterReference, executePreparedNovelRequest }; export {loadSharedDrawSettings, getSharedDrawSettings, mergeNovelDrawProviderSettingsIntoStorageRoot, updateSharedDrawSettingsPersistent} from '../../shared/draw-settings.js';`,
        }));
    } }],
});

// Acceptance: the actual direct POST must carry the V5 PNG, not the saved
// V4.5 bytes. A failed canvas export must never start a paid request.
test('direct V5 sends the resized PNG part and stops on canvas failure', async t => {
    const { document, window } = parseHTML('<html><body></body></html>');
    Object.assign(globalThis, { document, window });
    const { encodePortraitPng, decodePortrait } = await import('../../../server/providers/image-decoder.mjs');
    const png = (width, height) => encodePortraitPng({ width, height, data: new Uint8ClampedArray(width * height * 4) });
    const bitmap = globalThis.createImageBitmap;
    t.after(() => { globalThis.createImageBitmap = bitmap; });
    globalThis.createImageBitmap = async blob => ({
        ...await decodePortrait(Buffer.from(await blob.arrayBuffer())), close() {},
    });
    const createElement = document.createElement.bind(document);
    let failed = false;
    t.mock.method(document, 'createElement', tag => tag === 'canvas' ? {
        getContext: () => ({ fillRect() {}, drawImage() {} }),
        async toBlob(done) {
            done(failed ? null : new Blob([await png(this.width, this.height)], { type: 'image/png' }));
        },
    } : createElement(tag));
    const posted = [];
    let saved;
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        if (url.startsWith('/user/files/')) return new Response(saved);
        posted.push(options.body);
        return new Response('fixture', { status: 400 });
    });
    // eslint-disable-next-line no-unsanitized/method -- Only the local handler bundle and offline stubs are loaded.
    const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=direct-reference-fixture.mjs').toString('base64'));
    const send = () => api.executePreparedNovelRequest({
        isV5: true, apiUrl: 'https://example.invalid', payload: { model: 'nai-diffusion-5-full', parameters: {} },
        characterReferenceFile: 'lwb-novel-character-ref-0b2cde11-542d-474d-8bea-962ac6745011.png',
    }, { sendMode: 'frontend', apiKey: 'test', timeout: 10000 });
    for (const [w, h, width, height] of [[1024, 1536, 832, 1216], [1536, 1024, 1216, 832], [1472, 1472, 1024, 1024]]) {
        saved = await png(w, h);
        await assert.rejects(send(), { status: 400 });
        const form = posted.shift();
        const { parameters } = JSON.parse(await form.get('request').text());
        const part = form.get(parameters.director_reference_images_cached[0].data);
        const image = await decodePortrait(Buffer.from(await part.arrayBuffer()));
        assert.deepEqual([image.width, image.height], [width, height]);
    }
    failed = true;
    await assert.rejects(send(), { imageRequestOutcome: 'not-submitted' });
    assert.equal(posted.length, 0);
});

// Acceptance: late checks must not overwrite the current host verdict or reach a reopened panel
// (protocol mismatch: a compatible installation could be reported as missing).
test('only the latest backend check for the still-open NovelAI panel is delivered', async t => {
    const { document, window } = parseHTML('<html><body><iframe id="xiaobaix-novel-draw-iframe"></iframe></body></html>');
    Object.assign(globalThis, { document, window });
    host.messages = [];
    const checks = [];
    t.mock.method(globalThis, 'fetch', () => new Promise(resolve => checks.push(resolve)));
    // eslint-disable-next-line no-unsanitized/method -- Only the local handler bundle and offline stubs are loaded.
    const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=backend-check-fixture.mjs').toString('base64'));
    const check = () => api.handleFrameMessage({ data: { type: 'CHECK_BACKEND_PLUGIN' } });
    const first = check();
    const latest = check();
    checks[1](Response.json({ ok: true, runtimeHostAbi: 1, version: '3.1.0' }));
    await latest;
    checks[0](new Response(null, { status: 404 }));
    await first;
    const closing = check();
    const frame = document.getElementById('xiaobaix-novel-draw-iframe');
    frame.replaceWith(frame.cloneNode());
    checks[2](new Response(null, { status: 403 }));
    await closing;
    assert.deepEqual(host.messages.filter(item => item.type === 'BACKEND_PLUGIN_STATUS').map(item => item.reason), [null]);
});

test('handler restores an unsaved result after iframe close and retries storage without generating', async () => {
    const { document, window } = parseHTML('<html><body><iframe id="xiaobaix-novel-draw-iframe"></iframe></body></html>');
    Object.assign(globalThis, { document, window });
    host.messages = [];
    let requests = 0, writes = 0, fail = true, release;
    const persisted = [];
    host.generate = async () => { requests++; await new Promise(resolve => { release = resolve; }); return 'aGVsbG8='; };
    host.store = async record => { writes++; if (fail) throw new Error('quota'); persisted.push({ ...record, persistence: undefined }); };
    host.page = async () => { if (fail) throw new Error('read failed'); return { items: persisted, hasMore: false }; };
    // eslint-disable-next-line no-unsanitized/method -- Only local source and fixed offline I/O stubs enter this test bundle.
    const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=quick-test-handler-fixture.mjs').toString('base64'));
    const message = data => api.handleFrameMessage({ data });
    const first = message({ type: 'TEST_SINGLE' });
    await Promise.resolve();
    await message({ type: 'TEST_SINGLE' });
    document.getElementById('xiaobaix-novel-draw-iframe').remove();
    release();
    await first;
    const frame = document.createElement('iframe'); frame.id = 'xiaobaix-novel-draw-iframe'; document.body.append(frame);
    await message({ type: 'TEST_HISTORY' });
    const restored = host.messages.findLast(event => event.type === 'TEST_RESULT');
    assert.equal(restored.items[0].base64, 'aGVsbG8=');
    assert.equal(restored.items[0].persistence, 'unsaved');
    assert.equal(host.messages.at(-1).type, 'TEST_HISTORY_FAILED');
    const warning = new window.Event('beforeunload', { cancelable: true });
    window.dispatchEvent(warning);
    assert.equal(warning.defaultPrevented, true);
    fail = false;
    await message({ type: 'TEST_RETRY_SAVE', imgId: restored.items[0].imgId });
    assert.equal(requests, 1);
    assert.equal(writes, 2);
    assert.equal(host.messages.findLast(event => event.type === 'TEST_RESULT').items[0].imgId, restored.items[0].imgId);
    assert.equal(host.messages.at(-1).state, 'success');
    const settled = new window.Event('beforeunload', { cancelable: true });
    window.dispatchEvent(settled);
    assert.equal(settled.defaultPrevented, false);

    const reads = [];
    host.page = async (_slotId, options) => new Promise(resolve => reads.push({ options, resolve }));
    const oldPage = api.pushTestHistory(undefined, 0);
    const latestPage = api.pushTestHistory(undefined, 24);
    reads[1].resolve({ items: [{ imgId: 'page-two', savedUrl: '/image.png' }], hasMore: true });
    await latestPage;
    reads[0].resolve({ items: [{ imgId: 'page-one', savedUrl: '/image.png' }], hasMore: true });
    await oldPage;
    assert.equal(host.messages.at(-1).items[0].imgId, 'page-two');
    assert.equal(host.messages.at(-1).offset, 24);
});

// Acceptance: iframe commands must reach storage/export and settle with a receipt.
// Cost: lost image records, an unusable export, or a silently discarded save policy.
test('gallery host handles JPEG persistence, partial deletion, ZIP export and cancellation', async () => {
    const { document, window } = parseHTML('<html><body><iframe id="xiaobaix-novel-draw-iframe"></iframe></body></html>');
    Object.assign(globalThis, { document, window });
    host.messages = [];
    let root = { settings: { imageTitleMode: 'collapse', saveAsJpeg: false } };
    let failSave = false;
    host.storage = {
        getStrict: async key => structuredClone(root[key]),
        updateAndSave: async mutate => {
            const draft = structuredClone(root);
            await mutate(draft);
            if (failSave) return false;
            root = draft;
            return true;
        },
    };
    // eslint-disable-next-line no-unsanitized/method -- Local source and offline I/O stubs only.
    const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=gallery-handler-fixture.mjs').toString('base64'));
    await api.loadSharedDrawSettings();
    const send = data => api.handleFrameMessage({ data });
    await send({ type: 'SAVE_JPEG', saveAsJpeg: true });
    assert.equal(root.settings.saveAsJpeg, true);
    assert.equal(root.settings.imageTitleMode, 'collapse');
    assert.equal(api.getSharedDrawSettings().saveAsJpeg, true);
    assert.equal(api.mergeNovelDrawProviderSettingsIntoStorageRoot(root.settings, { mode: 'nai' }).saveAsJpeg, true);
    assert.equal(host.messages.at(-1).target, 'jpeg');
    assert.equal(host.messages.at(-1).state, 'success');
    failSave = true;
    await send({ type: 'SAVE_JPEG', saveAsJpeg: false });
    assert.equal(root.settings.saveAsJpeg, true);
    assert.equal(host.messages.at(-1).saveAsJpeg, true);
    assert.equal(host.messages.at(-1).state, 'error');
    failSave = false;
    await send({ type: 'SAVE_JPEG', saveAsJpeg: false });
    assert.equal(root.settings.saveAsJpeg, false);

    // A failed refresh must acknowledge failure, never replace the gallery with
    // an empty success. The receipt belongs to the explicit refresh request.
    Object.defineProperty(document.getElementById('xiaobaix-novel-draw-iframe'), 'contentWindow', { value: {} });
    host.page = async () => ({ items: [], hasMore: false });
    await send({ type: 'REFRESH_CACHE_STATS', requestId: 'refresh-ok' });
    const refreshed = host.messages.find(event => event.requestId === 'refresh-ok');
    assert.equal(refreshed.ok, true);
    assert.equal(refreshed.cacheStats.count, 1);
    const overview = host.overview;
    host.overview = async () => { throw new Error('cache unavailable'); };
    await send({ type: 'REFRESH_CACHE_STATS', requestId: 'refresh-failed' });
    const failedRefresh = host.messages.find(event => event.requestId === 'refresh-failed');
    assert.equal(failedRefresh.ok, false);
    assert.equal(Object.hasOwn(failedRefresh, 'gallerySummary'), false);
    assert.equal(Object.hasOwn(failedRefresh, 'cacheStats'), false);
    host.overview = overview;

    // Prompt reads carry only the chosen saved inputs, never presets or payload.
    host.read = async id => ({ imgId: id, positive: 'original scene', base64: 'large image', apiKey: 'private' });
    await send({ type: 'LOAD_GALLERY_PROMPT', imgId: 'original', requestId: 'prompt-ok' });
    const promptReceipt = host.messages.find(event => event.requestId === 'prompt-ok');
    assert.equal(promptReceipt.type, 'GALLERY_PROMPT_LOADED');
    assert.equal(promptReceipt.prompt.imgId, 'original');
    assert.equal(promptReceipt.prompt.positive, 'original scene');
    assert.equal(Object.hasOwn(promptReceipt.prompt, 'base64'), false);
    assert.equal(Object.hasOwn(promptReceipt.prompt, 'apiKey'), false);
    host.read = async () => { throw new Error('read failed'); };
    await send({ type: 'LOAD_GALLERY_PROMPT', imgId: 'original', requestId: 'prompt-failed' });
    assert.equal(host.messages.find(event => event.requestId === 'prompt-failed').prompt, null);

    const removed = [];
    host.remove = async id => { if (id === 'blocked') throw new Error('write failed'); removed.push(id); };
    host.removeSelected = ids => deleteGalleryImages(ids, host.remove);
    await send({ type: 'BATCH_DELETE', ids: ['one', 'blocked', 'one'], requestId: 'delete-1' });
    const receipt = host.messages.find(event => event.type === 'BATCH_DELETED');
    assert.deepEqual(removed, ['one']);
    assert.equal(receipt.requestId, 'delete-1');
    assert.deepEqual(receipt.deletedIds, ['one']);
    assert.deepEqual(receipt.failures.map(item => item.id), ['blocked']);

    host.read = async id => ({ imgId: id, base64: 'data:image/png;base64,aGVsbG8=' });
    await send({ type: 'BATCH_DOWNLOAD', ids: ['one'], requestId: 'zip-1' });
    const zip = host.messages.find(event => event.type === 'BATCH_DOWNLOADED');
    assert.equal(zip.requestId, 'zip-1');
    assert.deepEqual(zip.exportedIds, ['one']);
    assert.equal(zip.blob.type, 'application/zip');
    assert.ok(zip.blob.size > 0);
    const reading = Promise.withResolvers(), release = Promise.withResolvers();
    host.read = async () => { reading.resolve(); await release.promise; return { base64: 'aGVsbG8=' }; };
    const pending = send({ type: 'BATCH_DOWNLOAD', ids: ['one'], requestId: 'zip-cancelled' });
    await reading.promise;
    await send({ type: 'BATCH_CANCEL_EXPORT' });
    release.resolve();
    await pending;
    assert.equal(host.messages.some(event => event.requestId === 'zip-cancelled'), false);
});

// Acceptance: uploading/removing a character photo commits without rereading
// server settings or waiting for housekeeping. A failed binding save leaves the
// old photo intact and retry works. Cost: silently lost user settings/photos.
test('character photo save ignores cleanup-storage failure and retains the old binding on failed save', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    t.mock.method(console, 'warn', () => {});
    t.mock.method(console, 'error', () => {});
    const { document, window } = parseHTML('<html><body><iframe id="xiaobaix-novel-draw-iframe"></iframe></body></html>');
    Object.assign(globalThis, { document, window });
    const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const cleared = [];
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
        setItem() { throw new Error('full'); }, getItem() { return null; }, removeItem(key) { cleared.push(key); },
    } });
    t.after(() => {
        if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
        else delete globalThis.localStorage;
    });
    const old = 'lwb-novel-character-ref-0b2cde11-542d-474d-8bea-962ac6745011.png';
    let root = { settings: { characterTags: [{ id: 'alice', name: 'Alice', novelReferenceFile: old }] } };
    let reads = 0, writes = 0, failSave = false;
    host.messages = [];
    host.storage = {
        getStrict: async key => { reads++; return structuredClone(root[key]); },
        updateAndSave: async mutate => {
            writes++;
            const draft = structuredClone(root);
            await mutate(draft);
            if (failSave) return false;
            root = draft;
            return true;
        },
    };
    const uploads = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url, '/api/files/upload');
        uploads.push(JSON.parse(options.body).name);
        return Response.json({ ok: true });
    });
    // eslint-disable-next-line no-unsanitized/method -- Local source and offline I/O stubs only.
    const api = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text + '\n//# sourceURL=reference-handler-fixture.mjs').toString('base64'));
    await api.loadSharedDrawSettings();
    const bytes = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
    const send = bytes => api.handleFrameMessage({ data: { type: 'SAVE_CHARACTER_REFERENCE', characterId: 'alice', requestId: 'save-photo', bytes } });
    await send(bytes);
    assert.equal(host.messages.at(-1).state, 'success');
    assert.equal(root.settings.characterTags[0].novelReferenceFile, uploads[0]);
    assert.equal(reads, 1);
    assert.equal(writes, 1);
    assert.deepEqual(cleared, ['lwb:novel-reference-cleanup:fixture-user:' + uploads[0]]);
    failSave = true;
    await send(bytes);
    assert.equal(host.messages.at(-1).state, 'error');
    assert.equal(root.settings.characterTags[0].novelReferenceFile, uploads[0]);
    assert.equal(cleared.some(key => key.endsWith(uploads[1])), false, 'failed binding still needs orphan cleanup');
    failSave = false;
    const toggle = (provider, enabled, expectedFile = uploads[0]) => api.handleFrameMessage({ data: {
        type: 'SAVE_CHARACTER_REFERENCE', characterId: 'alice', requestId: 'toggle', expectedFile, toggle: { provider, enabled },
    } });
    await toggle('novelai', false);
    assert.equal(root.settings.characterTags[0].novelReferenceFile, undefined);
    assert.deepEqual(root.settings.characterTags[0].characterReference, { file: uploads[0], providers: [] });
    await toggle('openai', true);
    await toggle('gemini', true);
    await send(bytes);
    await toggle('novelai', true);
    assert.equal(host.messages.at(-1).state, 'success', 'the latest save applies to the current photo even when the editor had an older photo');
    assert.equal(root.settings.characterTags[0].novelReferenceFile, uploads[2]);
    assert.deepEqual(root.settings.characterTags[0].characterReference, { file: uploads[2], providers: ['openai', 'gemini', 'novelai'] });
    await send(null);
    assert.equal(host.messages.at(-1).state, 'success');
    assert.equal(root.settings.characterTags[0].characterReference, undefined);
    assert.equal(root.settings.characterTags[0].novelReferenceFile, undefined);
    assert.equal(api.getSharedDrawSettings().characterTags[0].novelReferenceFile, undefined);
    const edit = async change => {
        await api.handleFrameMessage({ data: { type: 'SAVE_CHARACTER_REFERENCE', characterId: 'alice', requestId: 'edit', ...change } });
        assert.equal(host.messages.at(-1).state, 'success');
        return root.settings.characterTags[0];
    };
    const beforeBatch = writes;
    await edit({ operation: 'add', images: [bytes, bytes] });
    assert.equal(writes, beforeBatch + 1);
    const [main, side] = uploads.slice(-2);
    await toggle('gemini', true, main);
    assert.deepEqual(root.settings.characterTags[0].characterReference, { file: main, extraFiles: [side], providers: ['gemini', 'novelai'] });
    const promoted = await edit({ operation: 'promote', targetFile: side, expectedFile: main });
    assert.equal(promoted.novelReferenceFile, side);
    assert.deepEqual(promoted.characterReference.extraFiles, [main]);
    const replaced = await edit({ bytes, targetFile: main, expectedFile: side });
    assert.equal(replaced.novelReferenceFile, side);
    assert.deepEqual(replaced.characterReference.extraFiles, [uploads.at(-1)]);
    const removed = await edit({ bytes: null, targetFile: side, expectedFile: side });
    assert.equal(removed.novelReferenceFile, uploads.at(-1));
    assert.deepEqual(removed.characterReference, { file: uploads.at(-1), providers: ['gemini', 'novelai'] });
    await toggle('novelai', false, removed.novelReferenceFile);
    const added = await edit({ operation: 'add', images: [bytes] });
    assert.equal(added.novelReferenceFile, undefined);
    const last = await edit({ bytes: null, targetFile: uploads.at(-1) });
    assert.equal(last.novelReferenceFile, undefined);
    assert.deepEqual(last.characterReference, { file: removed.novelReferenceFile, providers: ['gemini'] });
    await send(null);
    for (const provider of ['openai', 'gemini']) {
        const stale = structuredClone(root.settings.characterTags);
        const change = { characterId: 'alice', bytes, expectedFile: null };
        const saved = await api.saveCharacterReference(provider, change, 'fixture-user', () => ({}));
        assert.deepEqual(saved, { file: uploads.at(-1), providers: [provider] });
        await api.updateSharedDrawSettingsPersistent(settings => { settings.characterTags = stale; });
        assert.deepEqual(root.settings.characterTags[0].characterReference, saved);
        assert.equal(root.settings.characterTags[0].novelReferenceFile, undefined);
        await send(null);
    }
    assert.equal(reads, 1);
});
