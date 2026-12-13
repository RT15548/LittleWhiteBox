import assert from 'node:assert/strict';
import test from 'node:test';
import { Buffer } from 'node:buffer';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import encodePng, { init as initPng } from '@jsquash/png/encode.js';
import { loadDecoderAsset } from '../../server/providers/image-decoder-assets.mjs';
import { createMultimodalFrontendTransport } from './frontend-transport.js';
import { createDefaultSettings } from './settings-model.js';
import { compileMultimodalBatch, createGenerationRecipe } from './compiler.js';
import contract from '../../shared/reference-image-contract.cjs';
import transport from '../novelai/backend-transport-contract.cjs';
import { decodeFixtureImage } from '../../shared/tests/helpers/image-decoder.js';

const require = createRequire(import.meta.url);
const runtime = require('../../../../server-plugin/littlewhitebox-server/tests/runtime-fixture.js').bundle.createRuntime();
const owner = 'portrait-owner';
const file = 'lwb-novel-character-ref-0b2cde11-542d-474d-8bea-962ac6745011.png';
const styleFile = file.replace('novel-character', 'style');
const stylePng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN3sAAAAASUVORK5CYII=';
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const manual = { mimeType: 'image/jpeg', data: '/9j/4A==' };

async function registerDirectory(t) {
    const directory = await mkdtemp(join(tmpdir(), 'draw-portraits-'));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const routes = new Map();
    runtime.registerTransportRoutes({ post: (path, handler) => routes.set(path, handler) });
    const req = Object.assign(new EventEmitter(), { body: { operation: transport.prepareReferencesOperation },
        user: { profile: { handle: owner }, directories: { files: directory } } });
    const res = Object.assign(new EventEmitter(), { status(code) { assert.equal(code, 200); return this; },
        send(data) { assert.equal(data.ok, true); } });
    await routes.get(transport.path)(req, res);
    return join(directory, file);
}

function prepare(api, referenceImages, style = false, extraFiles = []) {
    const provider = api === 'gemini' ? 'gemini' : 'openai';
    const settings = { ...createDefaultSettings(provider), apiKey: 'offline', characterReferences: [{ id: 'a', file }] };
    if (extraFiles.length) settings.characterReferences[0].extraFiles = extraFiles;
    if (style) Object.assign(settings.paramsPresets[0], { styleReferenceEnabled: true, styleReferenceFiles: [styleFile] });
    if (provider === 'openai') Object.assign(settings, { imageApi: api, responsesModel: 'caller' });
    const tasks = [{ scene: 'Morning.', resolvedForms: [{ name: 'Alice', libraryCharacterId: 'a' }] }];
    const { items, context, delay } = compileMultimodalBatch(provider, tasks, createGenerationRecipe(provider, settings, { referenceImages }));
    return { provider, requestId: 'portraits', context, delay, items };
}

async function backend(batch, user = owner) {
    const { provider, context, items } = runtime.normalizeImageJob(batch);
    return runtime.adapters[provider].execute({ owner: user, context, item: items[0], signal: new AbortController().signal });
}

// Acceptance: both transports must deliver every required portrait to the
// selected endpoint or fail before any paid request, including after bundling.
test('manual edit input precedes the required portrait across Images, Responses and Gemini', async t => {
    const path = await registerDirectory(t);
    await writeFile(path, Buffer.from(png, 'base64'));
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, { body }) => {
        if (url === '/user/files/' + file) return new Response(await readFile(path));
        calls.push({ url: url.href, body });
        if (url.href.endsWith('/responses')) {
            const output = [{ type: 'image_generation_call', status: 'completed', result: png }];
            const event = { type: 'response.completed', response: { output } };
            return new Response(`event: response.completed\ndata: ${JSON.stringify(event)}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
        }
        if (url.href.endsWith('/images/edits')) return Response.json({ data: [{ b64_json: png }] });
        return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }] });
    });
    for (const api of ['images', 'responses', 'gemini']) {
        const batch = prepare(api, [manual]);
        const frontend = createMultimodalFrontendTransport(batch.provider, { decodeImage: decodeFixtureImage });
        const send = () => frontend.requestImage(batch.context, batch.items[0]);
        await send();
        await backend(batch);
        assert.equal(calls.length, 2);
        for (const { url, body } of calls.splice(0)) {
            if (api === 'responses') {
                assert.match(url, /\/responses$/);
                const { input, tools } = JSON.parse(body);
                assert.equal(tools[0].action, 'edit');
                assert.deepEqual(input[0].content.slice(1).map(part => part.image_url),
                    ['data:image/jpeg;base64,' + manual.data, 'data:image/png;base64,' + png]);
            } else if (api === 'images') {
                assert.match(url, /\/images\/edits$/);
                assert.deepEqual(body.getAll('image[]').map(image => image.type), ['image/jpeg', 'image/png']);
            } else {
                assert.deepEqual(JSON.parse(body).contents[0].parts.slice(1).map(part => part.inlineData),
                    [manual, { mimeType: 'image/png', data: png }]);
            }
        }
        await assert.rejects(backend(batch, 'other'), { code: 'character_reference_unreadable' });
        assert.equal(calls.length, 0);
    }
    await rm(path);
    const batch = prepare('responses', []);
    await assert.rejects(backend(batch), { code: 'character_reference_unreadable' });
    const browser = createMultimodalFrontendTransport('openai');
    await assert.rejects(browser.requestImage(batch.context, batch.items[0]), /角色参考图读取失败/);
    assert.equal(calls.length, 0);
});

test('styles follow temporary and identity inputs on both transports, and style-only calls still send images', async t => {
    const path = await registerDirectory(t);
    const side = file.replace('5011', '5012');
    const sidePng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAEElEQVR4AQEFAPr/AP8AAP8FAAH/+lyI0QAAAABJRU5ErkJggg==';
    const sample = path.replace(file, styleFile);
    await writeFile(path, Buffer.from(png, 'base64'));
    await writeFile(path.replace(file, side), Buffer.from(sidePng, 'base64'));
    await writeFile(sample, Buffer.from(stylePng, 'base64'));
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, { body }) => {
        if (url === '/user/files/' + file) return new Response(await readFile(path));
        if (url === '/user/files/' + side) return new Response(await readFile(path.replace(file, side)));
        if (url === '/user/files/' + styleFile) return new Response(await readFile(sample));
        if (url.href.endsWith('/responses')) {
            const { input, tools } = JSON.parse(body);
            assert.equal(tools[0].action, 'edit');
            calls.push(input[0].content.slice(1).map(part => part.image_url.split(',')[1]));
            const response = { output: [{ type: 'image_generation_call', status: 'completed', result: png }] };
            return new Response(`event: response.completed\ndata: ${JSON.stringify({ type: 'response.completed', response })}\n\n`,
                { headers: { 'Content-Type': 'text/event-stream' } });
        }
        if (url.href.endsWith('/images/edits')) {
            calls.push(await Promise.all(body.getAll('image[]').map(async image => Buffer.from(await image.arrayBuffer()).toString('base64'))));
            return Response.json({ data: [{ b64_json: png }] });
        }
        calls.push(JSON.parse(body).contents[0].parts.slice(1).map(part => part.inlineData.data));
        return Response.json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: png } }] } }] });
    });
    for (const api of ['images', 'responses', 'gemini']) {
        const batch = prepare(api, [manual], true, [side]);
        const frontend = createMultimodalFrontendTransport(batch.provider, { decodeImage: decodeFixtureImage });
        const send = () => frontend.requestImage(batch.context, batch.items[0]);
        await send();
        await backend(batch);
        assert.deepEqual(calls.splice(0), Array(2).fill([manual.data, png, sidePng, stylePng]));
        delete batch.items[0].request.characterReferenceFiles;
        delete batch.items[0].request.referenceImages;
        await send();
        await backend(batch);
        assert.deepEqual(calls.splice(0), [[stylePng], [stylePng]]);
        await assert.rejects(backend(batch, 'other'), { code: 'style_reference_unreadable' });
    }
    await rm(sample);
    const batch = prepare('images', [], true);
    await assert.rejects(backend(batch), /画风参考图读取失败/);
    await assert.rejects(createMultimodalFrontendTransport('openai').requestImage(batch.context, batch.items[0]), /画风参考图读取失败/);
    assert.equal(calls.length, 0);
});

test('signed runtime compresses the outgoing portrait within the remaining byte budget and retains the PNG', async t => {
    const path = await registerDirectory(t);
    await initPng(await WebAssembly.compile(await loadDecoderAsset('image/png')));
    const data = Uint8Array.from({ length: 512 * 512 * 4 }, (_, i) => (i * 17 + (i >> 7)) % 256);
    const original = Buffer.from(await encodePng({ data, width: 512, height: 512 }));
    await writeFile(path, original);
    const posted = [];
    t.mock.method(globalThis, 'fetch', async (_, { body }) => {
        posted.push(body);
        return Response.json({ data: [{ b64_json: png }] });
    });
    const nearLimit = bytes => {
        const input = Buffer.alloc(contract.MAX_REFERENCE_BYTES - bytes);
        Buffer.from(manual.data, 'base64').copy(input);
        return { ...manual, data: input.toString('base64') };
    };
    const budget = 32000;
    assert.ok(original.length > budget);
    await backend(prepare('images', [nearLimit(budget)]));
    const portrait = posted[0].getAll('image[]')[1];
    assert.equal(portrait.type, 'image/jpeg');
    assert.ok(portrait.size <= budget);
    await decodeFixtureImage(portrait);
    await assert.rejects(backend(prepare('images', [nearLimit(1)])), { code: 'character_reference_too_large' });
    assert.equal(posted.length, 1);
    assert.deepEqual(await readFile(path), original);
});
