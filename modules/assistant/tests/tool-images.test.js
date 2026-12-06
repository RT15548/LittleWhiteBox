import test from 'node:test';
import assert from 'node:assert/strict';
import { createEncodedCopyCache, createRequestImageProjection, hasImageToolMessages, imageDataUrl, MODEL_IMAGE_LIMITS, needsImageReplay } from '../app-src/runtime/request-images.js';
import { createAgentAdapter } from '../../agent-core/provider-config.js';
import { createAttachmentsManager, uploadPartSources } from '../app-src/attachments.js';
import { buildNativeMessages } from '../../agent-core/adapters/openai-compatible.js';
import { buildAnthropicMessages } from '../../agent-core/adapters/anthropic.js';
import { estimateConversationTokens, estimateMessageTokenCosts, IMAGE_PART_TOKEN_ESTIMATE } from '../../agent-core/runtime/context-tokens.js';
import { createAssistantRuntime } from '../app-src/runtime.js';
import { TOOL_NAMES, getAssistantToolDefinitions, formatToolResultDisplay } from '../app-src/tooling.js';

// Browser canvas normalization is outside Node; these tests use the byte-preserving encoder.
const encode = async blob => ({ url: await imageDataUrl(blob) });
const file = { path: 'local/images/cat.png', name: 'cat.png', kind: 'image', mimeType: 'image/png', sizeBytes: 4, blobId: 'immutable-picture' };
const result = { ok: true, images: [file] };
const history = [{ role: 'user', content: 'Look at the generated picture' }, { role: 'assistant', content: '', tool_calls: [
    { id: 'a', type: 'function', function: { name: 'DrawImage', arguments: '{}' } }, { id: 'b', type: 'function', function: { name: 'Read', arguments: '{}' } },
] }, { role: 'tool', tool_call_id: 'a', content: JSON.stringify(result) }, { role: 'tool', tool_call_id: 'b', content: '{"ok":true}' }];
const imageParts = messages => messages.flatMap(message => Array.isArray(message.content) ? message.content : []).filter(part => part.type === 'image_url');

test('a screenshot reaches the next vision request; a replay with no live capture cannot reuse its pixels', async () => {
    const url = 'data:image/jpeg;base64,dGVzdA==';
    const receipt = [{ role: 'tool', toolName: 'InspectPage', tool_call_id: 'view',
        content: JSON.stringify({ ok: true, action: 'screenshot', screenshot: { id: 'capture-a', label: 'local/ui.html' } }) }];
    const session = new Map([['capture-a', { url, length: url.length }]]);
    const projection = createRequestImageProjection({ readScreenshot: id => session.get(id) });
    await projection.load(receipt);
    assert.deepEqual(imageParts(projection.project(receipt)).map(part => part.image_url.url), [url]);
    assert.ok(!JSON.stringify(receipt).includes(url));
    session.clear();
    await projection.load(receipt);
    const unavailable = projection.project(receipt);
    assert.deepEqual(imageParts(unavailable), []);
    assert.equal(needsImageReplay(unavailable, [{ id: 'view' }]), true);
    assert.equal(needsImageReplay(unavailable, [{ id: 'later' }]), false);
});

test('a visual tool call sends pixels through the model loop and keeps only its receipt in chat', async t => {
    t.mock.method(console, 'info', () => {});
    const prior = globalThis.createImageBitmap;
    globalThis.createImageBitmap = async () => ({ width: 2, height: 2, close() {} });
    t.after(() => { if (prior) globalThis.createImageBitmap = prior; else delete globalThis.createImageBitmap; });
    const run = { id: 'visual', controller: new AbortController(), toolRequestIds: new Set() };
    const state = { activeRun: run, messages: [{ role: 'user', content: '看页面' }], archivedSkillIds: ['builtin-live-page'] };
    const pendingToolCalls = new Map(), requests = [];
    const runtime = createAssistantRuntime({
        state, TOOL_NAMES, pendingToolCalls, pendingApprovals: new Map(), getToolDefinitions: getAssistantToolDefinitions,
        render() {}, persistSession() {}, createRequestId: prefix => prefix + '-test', describeError: e => e.message, formatToolResultDisplay,
        normalizeAttachments: () => [], normalizeThoughtBlocks: () => [], buildUserContentParts: m => m.content,
        getActiveProviderConfig: () => ({ provider: 'openai-compatible' }), normalizeSlashSkillTrigger: () => '',
        SYSTEM_PROMPT: 'Fixture', MAX_CONTEXT_TOKENS: 100000, SUMMARY_TRIGGER_TOKENS: 90000, REQUEST_TIMEOUT_MS: 1000,
        post(type, payload) {
            if (type === 'xb-assistant:tool-call') pendingToolCalls.get(payload.requestId).resolve({
                ok: true, action: 'screenshot', label: 'local/page.html', blob: new Blob(['test'], { type: 'image/jpeg' }),
            });
        },
        createAdapter: () => ({ supportsSessionToolLoop: true, async chat(task) {
            requests.push(buildNativeMessages(task, 'offline'));
            return requests.length === 1 ? { toolCalls: [{ id: 'visual-tool', name: 'InspectPage', arguments: '{"action":"screenshot","path":"local/page.html"}' }] } : { text: '完成' };
        } }),
    });
    await runtime.runAssistantLoop(run);
    assert.deepEqual(imageParts(requests[1]).map(p => p.image_url.url), ['data:image/jpeg;base64,dGVzdA==']);
    assert.equal(JSON.stringify(state.messages).includes('dGVzdA=='), false);
    assert.equal(run.screenshots, undefined);
});

test('image results enter model input after all tool responses without persisting payloads or changing the user turn', async () => {
    const projection = createRequestImageProjection({ encode, readBlob: async id => { assert.equal(id, file.blobId); return new Blob(['test'], { type: 'image/png' }); } });
    const saved = JSON.stringify(history);
    await projection.load(history);
    await projection.load(history);
    const messages = projection.project(history);
    assert.equal(JSON.stringify(history), saved);
    assert.deepEqual(projection.collapseCosts(messages, [1, 2, 3, 4, 5]), [1, 2, 3, 9]);
    assert.deepEqual(messages.slice(0, 4), history);
    assert.equal(messages.at(-1).role, 'user');
    assert.equal(messages.at(-1).content.at(-1).type, 'image_url');
    assert.equal(messages.at(-1).content.at(-1).image_url.url, 'data:image/png;base64,dGVzdA==');
    const native = buildNativeMessages({ messages }, 'offline');
    assert.equal(native.at(-1).content.at(-1).type, 'image_url');
    const anthropic = buildAnthropicMessages(messages);
    assert.equal(anthropic.at(-1).content.some(part => part.type === 'image'), true);
    assert.equal(hasImageToolMessages(history), true);
    assert.equal(hasImageToolMessages([history[0]]), false);
});

// Contract: later runs reuse identical request copies (time, and a byte-stable cached prefix),
// while a workspace image deleted since still reaches the model as unavailable.
test('encoded copies carry across runs without re-encoding, and deletion is still checked', async () => {
    const copies = createEncodedCopyCache();
    let encoded = 0, deleted = false;
    const projectionForRun = () => createRequestImageProjection({ copies,
        encode: async blob => { encoded++; return encode(blob); },
        readBlob: async () => { if (deleted) throw new Error('workspace_image_blob_not_found'); return new Blob(['test'], { type: 'image/png' }); } });
    const first = projectionForRun();
    await first.load(history);
    const second = projectionForRun();
    await second.load(history);
    assert.equal(encoded, 1);
    assert.deepEqual(second.project(history), first.project(history));
    deleted = true;
    const third = projectionForRun();
    await third.load(history);
    assert.equal(imageParts(third.project(history)).length, 0);
    assert.equal(encoded, 1);
});

test('an uploaded attachment is encoded once across runs, keyed by the chat attachment', async () => {
    const copies = createEncodedCopyCache();
    const attachment = { kind: 'image', name: 'up.png' };
    const upload = () => {
        const part = { type: 'image_url', name: 'up.png', image_url: { url: 'data:image/png;base64,dGVzdA==' } };
        uploadPartSources.set(part, attachment);
        return [{ role: 'user', content: [{ type: 'text', text: 'See.' }, part] }];
    };
    let encoded = 0;
    const counting = async blob => { encoded++; return encode(blob); };
    for (let run = 0; run < 3; run++) await createRequestImageProjection({ copies, encode: counting }).load(upload());
    assert.equal(encoded, 1);
});

test('upload and workspace copies share one byte budget; the least recently used leaves first', () => {
    const copies = createEncodedCopyCache();
    const third = Math.ceil(MODEL_IMAGE_LIMITS.maxRequestBytes * 2 / 3) + 1;
    const upload = {};
    copies.set(upload, { url: 'u', length: third });
    copies.set('workspace:a', { url: 'a', length: third });
    copies.get(upload);
    copies.set('workspace:b', { url: 'b', length: third });
    assert.equal(copies.get('workspace:a'), undefined);
    assert.ok(copies.get(upload));
    assert.ok(copies.get('workspace:b'));
});

// The shared cache must be the only reusable owner of old encoded copies, including
// across many preparations in one run. A fresh lookup of an evicted image encodes again.
test('later requests in one run do not resurrect encoded copies evicted from the shared budget', async () => {
    const copies = createEncodedCopyCache();
    const uploads = Array.from({ length: 17 }, (_, index) => {
        const part = uploadPart(`upload-${index}`);
        uploadPartSources.set(part, { index });
        return { role: 'user', content: [part] };
    });
    const messages = [...uploads, ...history];
    let encoded = 0;
    const url = `data:image/jpeg;base64,${'A'.repeat((4 << 20) - 23)}`;
    const projection = createRequestImageProjection({ copies,
        encode: async () => { encoded++; return { url }; }, readBlob: async () => new Blob(['tool']) });
    for (let index = 1; index <= uploads.length; index++) await projection.load(messages.slice(0, index));
    await projection.load(messages);
    assert.equal(encoded, uploads.length + 1);
    await projection.load([uploads[0]]);
    assert.equal(encoded, uploads.length + 2);
});

test('Claude-compatible replay reuses the workspace filename after the final tool image', async () => {
    const projection = createRequestImageProjection({ encode, readBlob: async () => new Blob(['test'], { type: 'image/png' }) });
    await projection.load(history);
    const messages = projection.project(history);
    const adapter = createAgentAdapter({ provider: 'openai-compatible', model: 'claude-opus-4-6', apiKey: 'offline' });
    const first = adapter.buildRequestBody({ messages }).messages.at(-1).content;
    const replay = [...messages, { role: 'assistant', content: 'Seen' }, { role: 'user', content: 'Next' }];
    const old = adapter.buildRequestBody({ messages: replay }).messages[messages.length - 1].content;
    const strip = parts => JSON.parse(JSON.stringify(parts, (key, value) => key === 'cache_control' ? undefined : value));
    assert.deepEqual(old, strip(first));
    assert.equal(first.at(-2).type, 'image_url');
    assert.equal(first.at(-1).text, file.path);
    assert.equal(first.at(-1).cache_control?.type, 'ephemeral');
    assert.equal(first.filter(part => part.text === file.path).length, 1);
});

test('each image costs the fixed estimate in the whole request and in its history cost', async () => {
    const projection = createRequestImageProjection({ encode, readBlob: async () => new Blob(['test'], { type: 'image/png' }) });
    await projection.load(history);
    const messages = projection.project(history);
    const withoutImage = messages.map(message => Array.isArray(message.content)
        ? { ...message, content: message.content.filter(part => part.type !== 'image_url') } : message);
    assert.ok(estimateConversationTokens({ messages }) - estimateConversationTokens({ messages: withoutImage }) >= IMAGE_PART_TOKEN_ESTIMATE);
    const costs = projection.collapseCosts(messages, estimateMessageTokenCosts(messages, [], {}));
    assert.ok(costs.at(-1) >= IMAGE_PART_TOKEN_ESTIMATE, 'Compaction attributes the image to the tool batch that returned it');
});

test('one request keeps the newest images within the count and byte limits and describes the rest', async () => {
    const count = MODEL_IMAGE_LIMITS.maxRequestImages + 2;
    const files = Array.from({ length: count }, (_, index) => ({ ...file, path: `local/images/${index}.png`, name: `${index}.png`, blobId: `blob-${index}` }));
    const many = [{ role: 'user', content: 'Compare them' }, ...files.flatMap((item, index) => [
        { role: 'assistant', content: '', tool_calls: [{ id: `c${index}`, type: 'function', function: { name: 'ReadImage', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: `c${index}`, content: JSON.stringify({ ok: true, images: [item] }) },
    ])];
    let encoded = 0;
    const projection = createRequestImageProjection({ readBlob: async id => {
        if (['blob-0', 'blob-1'].includes(id)) throw new Error('old_corrupt_image');
        return new Blob([id], { type: 'image/png' });
    },
        encode: async blob => { encoded += 1; return { url: `data:image/png;base64,${await blob.text()}` }; } });
    await projection.load(many);
    await projection.load(many);
    assert.equal(encoded, MODEL_IMAGE_LIMITS.maxRequestImages, 'Older files outside the budget are never opened');
    const sent = imageParts(projection.project(many)).map(part => part.image_url.url);
    assert.equal(sent.length, MODEL_IMAGE_LIMITS.maxRequestImages);
    assert.deepEqual(sent, files.slice(-MODEL_IMAGE_LIMITS.maxRequestImages).map(item => `data:image/png;base64,${item.blobId}`));

    // Two such data URLs fit the request byte budget; a third does not.
    const half = 'x'.repeat(Math.floor(MODEL_IMAGE_LIMITS.maxRequestBytes / 2) - 64);
    const heavy = createRequestImageProjection({ readBlob: async id => new Blob([id], { type: 'image/png' }), encode: async () => ({ url: `data:image/png;base64,${half}` }) });
    const three = many.slice(0, 7);
    await heavy.load(three);
    const projected = heavy.project(three);
    assert.equal(imageParts(projected).length, 2);
    const firstBatch = projected[3];
    assert.equal(firstBatch.content.some(part => part.type === 'image_url'), false, 'The earliest image is the one left out');
    assert.equal(firstBatch.content.length, 2, 'The omitted image is still described by its path');
});

test('an image that cannot be reduced under the per-image cap is described, not sent', async () => {
    const projection = createRequestImageProjection({ readBlob: async () => new Blob(['huge'], { type: 'image/png' }), encode: async () => ({ tooLarge: true }) });
    await projection.load(history);
    const message = projection.project(history).at(-1);
    assert.equal(message.content.some(part => part.type === 'image_url'), false);
    assert.equal(message.content.length, 2);
});

for (const provider of ['google', 'google-vertex']) {
    test(`${provider} receives image bytes in full tool-history replay without an extra persisted user turn`, async t => {
        const sent = [];
        t.mock.method(globalThis, 'fetch', async (input, init) => {
            const request = new Request(input, init); assert.equal(new URL(request.url).hostname, 'offline.invalid');
            sent.push(await request.json());
            return new Response(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'Seen' }] }, finishReason: 'STOP' }] }), { headers: { 'Content-Type': 'application/json' } });
        });
        const messages = [{ role: 'user', content: [{ type: 'image_url', name: 'upload.gif', mimeType: 'image/gif',
            image_url: { url: 'data:image/gif;base64,Z2lm' } }] }, ...history.slice(1)];
        const projection = createRequestImageProjection({ encode: async () => ({ url: 'data:image/png;base64,dGVzdA==' }),
            readBlob: async () => new Blob(['test'], { type: 'image/png' }) });
        await projection.load(messages);
        const adapter = createAgentAdapter({ provider, model: 'offline-model', apiKey: 'offline', baseUrl: 'https://offline.invalid', vertex: { authMode: 'relay' } });
        await adapter.chat({ messages: projection.project(messages) });
        const parts = sent[0].contents.flatMap(message => message.parts);
        const images = parts.filter(part => part.inlineData);
        assert.equal(images.length, 2);
        assert.ok(images.every(part => part.inlineData.data === 'dGVzdA==' && part.inlineData.mimeType === 'image/png'));
        assert.equal(parts.filter(part => part.functionResponse).length, 2);
        assert.equal(history.length, 4);
    });
}

// Contract: the 60 MiB budget bounds every encoded copy kept between requests. Real failure:
// Gemini's retained chat kept image bytes the shared cache had already evicted (60 + 28 MiB).
test('Gemini does not keep image bytes from a full replay alive after the request', async t => {
    t.mock.method(console, 'info', () => {});
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (input, init) => {
        sent.push(await new Request(input, init).json());
        return new Response(`data: ${JSON.stringify({
            candidates: [{ content: { role: 'model', parts: [{ text: 'Seen' }] }, finishReason: 'STOP' }] })}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } });
    });
    const state = { messages: [{ role: 'user', content: 'Look.', attachments: [{ kind: 'image', name: 'up.png', type: 'image/png', dataUrl: 'data:image/png;base64,dGVzdA==' }] }],
        compactions: [], archivedSkillIds: [] };
    const attachments = createAttachmentsManager({ state, acceptedImageMimeTypes: ['image/png'] });
    let adapter;
    const runtime = createAssistantRuntime({
        state, pendingToolCalls: new Map(), pendingApprovals: new Map(), TOOL_NAMES,
        render() {}, persistSession() {}, createRequestId: prefix => `${prefix}-1`,
        normalizeAttachments: attachments.normalizeAttachments, normalizeThoughtBlocks: () => [], buildUserContentParts: attachments.buildUserContentParts,
        normalizeSlashSkillTrigger: () => '', getActiveProviderConfig: () => ({ provider: 'google', model: 'gemini-2.5-flash', apiKey: 'offline', baseUrl: 'https://offline.invalid' }),
        getToolDefinitions: () => [], SYSTEM_PROMPT: 'Fixture.', MAX_CONTEXT_TOKENS: 100000, SUMMARY_TRIGGER_TOKENS: 90000, REQUEST_TIMEOUT_MS: 1000,
        createAdapter: config => (adapter = createAgentAdapter(config)),
        post() {},
    });
    state.activeRun = { id: 'run', controller: new AbortController(), toolRequestIds: new Set(),
        imageProjection: createRequestImageProjection({ encode }) };
    await runtime.runAssistantLoop(state.activeRun);
    const retained = adapter.activeChat?.getHistory().flatMap(content => content.parts).filter(part => part.inlineData) ?? [];
    assert.equal(sent.flatMap(body => body.contents.flatMap(content => content.parts)).filter(part => part.inlineData).length, 1);
    assert.equal(retained.length, 0);
});

test('an image result preserves the current native assistant tool envelope', async () => {
    const messages = structuredClone(history);
    const envelope = { ...messages[1], reasoning_content: 'native thought', custom_provider_field: { signature: 'original' } };
    messages[1].providerPayload = { openaiCompatibleMessage: envelope };
    const projection = createRequestImageProjection({ encode, readBlob: async () => new Blob(['test'], { type: 'image/png' }) });
    await projection.load(messages);
    const wire = buildNativeMessages({ messages: projection.project(messages) }, 'offline');
    assert.deepEqual(wire[1], envelope);
});

test('deleted image history explicitly reports unavailable bytes and never loads a path replacement', async () => {
    const projection = createRequestImageProjection({ encode, readBlob: async id => { assert.equal(id, file.blobId); throw new Error('workspace_image_blob_not_found'); } });
    await projection.load(history);
    const message = projection.project(history).at(-1);
    assert.equal(message.content.some(part => part.type === 'image_url'), false);
    assert.equal(message.content.length, 2);
    const broken = createRequestImageProjection({ encode, readBlob: async () => { throw new Error('storage_offline'); } });
    await assert.rejects(broken.load(history), error => error.cause?.message === 'storage_offline');
});

const uploadPart = (name, text = name, mimeType = 'image/png') => ({
    type: 'image_url', name, mimeType, image_url: { url: `data:${mimeType};base64,${btoa(text)}` },
});

test('uploads and tool images share the count limit, including repeated occurrences of one upload', async () => {
    const part = uploadPart('repeated.gif', 'animation', 'image/gif');
    const messages = [{ role: 'user', content: [
        { type: 'text', text: 'Compare these images.' },
        ...Array.from({ length: MODEL_IMAGE_LIMITS.maxRequestImages }, () => part),
    ] }, ...history.slice(1)];
    const original = structuredClone(messages);
    let encoded = 0;
    const projection = createRequestImageProjection({
        readBlob: async () => new Blob(['tool image'], { type: 'image/png' }),
        encode: async blob => { encoded++; return { url: await imageDataUrl(new Blob([await blob.arrayBuffer()], { type: 'image/png' })) }; },
    });
    await projection.load(messages);
    await projection.load(messages);
    const projected = projection.project(messages);
    assert.equal(encoded, 2, 'Repeated uploads and tool reads reuse normalized copies, not budget slots');
    assert.equal(imageParts(projected).length, MODEL_IMAGE_LIMITS.maxRequestImages);
    assert.equal(imageParts([projected[0]]).length, MODEL_IMAGE_LIMITS.maxRequestImages - 1);
    assert.equal(projected[0].content[0].text, messages[0].content[0].text);
    assert.equal(projected[0].content[1].type, 'text', 'Only the oldest occurrence is omitted');
    assert.ok(projected[0].content[1].text.includes(part.name));
    assert.equal(imageParts(projected).every(image => image.image_url.url.startsWith('data:image/png;') && image.mimeType !== 'image/gif'), true);
    assert.deepEqual(messages, original);
    assert.equal(projection.collapseCosts(projected, projected.map(() => 1)).length, messages.length);
});

test('one byte budget covers historical uploads, current uploads and tool images together', async () => {
    const earlier = uploadPart('earlier.png');
    const current = uploadPart('current.png');
    const second = { ...file, path: 'local/images/second.png', name: 'second.png', blobId: 'second' };
    const messages = [{ role: 'user', content: [earlier] }, { role: 'assistant', content: 'Earlier reply' },
        { role: 'user', content: [current] }, ...history.slice(1, 2),
        { ...history[2], content: JSON.stringify({ ok: true, images: [file, second] }) }, history[3]];
    const original = structuredClone(messages);
    // Sized so exactly three of the four images fit the request byte cap.
    const url = `data:image/png;base64,${'A'.repeat(Math.floor(MODEL_IMAGE_LIMITS.maxRequestBytes / 3.5))}`;
    const projection = createRequestImageProjection({ encode: async () => ({ url }),
        readBlob: async () => new Blob(['tool'], { type: 'image/png' }) });
    await projection.load(messages);
    const projected = projection.project(messages);
    const images = imageParts(projected);
    assert.deepEqual(images.map(image => image.name), [current.name, file.name, second.name]);
    assert.ok(images.reduce((bytes, image) => bytes + image.image_url.url.length, 0) <= MODEL_IMAGE_LIMITS.maxRequestBytes);
    assert.ok(projected[0].content.every(part => part.type === 'text'));
    assert.ok(projected[0].content.some(part => part.text.includes(earlier.name)));
    assert.deepEqual(messages, original);
    assert.deepEqual(projection.project(messages), projected, 'History stays visible on subsequent requests while it fits');
});

test('malformed uploads and decoder failures stop preparation with their original cause', async () => {
    const part = uploadPart('broken.png');
    const originalError = new Error('decoder_rejected_image');
    const projection = createRequestImageProjection({ encode: async () => { throw originalError; } });
    await assert.rejects(projection.load([{ role: 'user', content: [part] }]), error => error.cause === originalError);
    const malformed = { ...part, image_url: { url: 'data:image/png;base64,%%%' } };
    await assert.rejects(projection.load([{ role: 'user', content: [malformed] }]), error => error.cause?.name === 'InvalidCharacterError');
});
