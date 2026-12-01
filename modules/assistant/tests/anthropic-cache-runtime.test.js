import assert from 'node:assert/strict';
import test from 'node:test';
import { AnthropicAdapter } from '../../agent-core/adapters/anthropic.js';
import { createAssistantRuntime } from '../app-src/runtime.js';
import { createRequestImageProjection, imageDataUrl } from '../app-src/runtime/request-images.js';
import { TOOL_DEFINITIONS, TOOL_NAMES } from '../app-src/tooling.js';
import { TOOL_DELIVER } from '../plugins/delivery/protocol.js';

const claude = { provider: 'anthropic', apiKey: 'fixture-key', baseUrl: 'https://fixture.invalid', model: 'claude-opus-4-6' };
const image = index => ({ path: `local/read-${index}.png`, name: `read-${index}.png`, kind: 'image', mimeType: 'image/png', sizeBytes: 4, blobId: `image-${index}` });
const deliveryCall = (id, body) => ({ type: 'tool_use', id, name: TOOL_DELIVER, input: { body } });

function response(content) {
    const message = { id: 'msg_fixture', type: 'message', role: 'assistant', model: claude.model, content: [],
        stop_reason: null, stop_sequence: null, usage: { input_tokens: 32, output_tokens: 0 } };
    const events = [
        { type: 'message_start', message },
        ...content.flatMap(({ input, ...block }, index) => [
            { type: 'content_block_start', index, content_block: { ...block, input: {} } },
            { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } },
            { type: 'content_block_stop', index },
        ]),
        { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 8 } },
        { type: 'message_stop' },
    ];
    return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), {
        headers: { 'Content-Type': 'text/event-stream' },
    });
}

const flatten = body => body.messages.flatMap(message => message.content);

function textResponse(text) {
    const message = { id: 'msg_text', type: 'message', role: 'assistant', model: claude.model, content: [],
        stop_reason: null, stop_sequence: null, usage: { input_tokens: 8, output_tokens: 0 } };
    const events = [
        { type: 'message_start', message },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } },
        { type: 'message_stop' },
    ];
    return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), {
        headers: { 'Content-Type': 'text/event-stream' },
    });
}
const markAt = body => flatten(body).flatMap((block, index) => block.cache_control ? [index] : []);
const unmark = ({ cache_control: _marker, ...block }) => block;

// Native Claude's 20-position window counts each consecutive tool_use run and each
// consecutive tool_result run once, not once per serialized block.
function lookupPositions(blocks) {
    return blocks.filter((block, index) => !['tool_use', 'tool_result'].includes(block.type) || block.type !== blocks[index - 1]?.type).length;
}

// Delivery can end a turn before one final tool batch has been sent upstream. Only
// the actual prior request is a useful anchor. Exercise that runtime branch, image
// projection, new adapter per run and the SDK's actual wire serialization offline.
test('Claude anchors across runs to the last sent block instead of the new delivery prelude', async t => {
    t.mock.method(console, 'info', () => {});
    const calls = Array.from({ length: 8 }, (_, index) => ({ type: 'tool_use', id: `read_${index}`, name: TOOL_NAMES.READ_IMAGE, input: { path: image(index).path } }));
    const replies = [[...calls, deliveryCall('deliver_first', 'First answer.')], [deliveryCall('deliver_second', 'Second answer.')]];
    const requests = [], pendingToolCalls = new Map();
    const state = { messages: [], compactions: [], archivedSkillIds: [] };
    let id = 0;
    const runtime = createAssistantRuntime({
        state, pendingToolCalls, pendingApprovals: new Map(), TOOL_NAMES,
        render() {}, persistSession() {}, createRequestId: prefix => `${prefix}-${++id}`,
        normalizeAttachments: () => [], normalizeThoughtBlocks: () => [], buildUserContentParts: message => message.content,
        normalizeSlashSkillTrigger: () => '', getActiveProviderConfig: () => claude,
        getToolDefinitions: () => TOOL_DEFINITIONS.filter(tool => tool.function.name === TOOL_NAMES.READ_IMAGE),
        SYSTEM_PROMPT: 'Assistant fixture.', MAX_CONTEXT_TOKENS: 100000, SUMMARY_TRIGGER_TOKENS: 90000, REQUEST_TIMEOUT_MS: 1000,
        createAdapter(config) {
            const adapter = new AnthropicAdapter(config);
            adapter.client = adapter.client.withOptions({ fetch: async (url, init) => {
                assert.equal(String(url), `${claude.baseUrl}/v1/messages`);
                assert.ok(replies.length, 'Delivery must not request another reply after completing the first batch.');
                requests.push(JSON.parse(init.body));
                return response(replies.shift());
            } });
            return adapter;
        },
        post(type, payload) {
            assert.equal(type, 'xb-assistant:tool-call');
            assert.equal(payload.name, TOOL_NAMES.READ_IMAGE);
            const file = calls.findIndex(call => call.input.path === payload.arguments.path);
            assert.ok(file >= 0);
            queueMicrotask(() => pendingToolCalls.get(payload.requestId).resolve({ ok: true, images: [image(file)] }));
        },
    });
    const run = async content => {
        state.messages.push({ role: 'user', content });
        state.activeRun = { id: `run-${++id}`, controller: new AbortController(), toolRequestIds: new Set(), deliverySettings: { enabled: true },
            imageProjection: createRequestImageProjection({ encode: async blob => ({ url: await imageDataUrl(blob) }),
                readBlob: async id => new Blob([id], { type: 'image/png' }) }) };
        await runtime.runAssistantLoop(state.activeRun);
    };
    await run('Read eight images and deliver the answer.');
    await run('Next question, with no new images.');
    assert.equal(requests.length, 2);
    const [first, second] = requests;
    const oldEnd = markAt(first).at(-1);
    const secondBlocks = flatten(second);
    assert.deepEqual(secondBlocks.slice(0, oldEnd + 1).map(unmark), flatten(first).map(unmark));
    assert.equal(secondBlocks.filter(block => block.type === 'image').length, 8);
    const newPreludeFirstResult = secondBlocks.length - 4;
    assert.ok(lookupPositions(secondBlocks.slice(oldEnd, newPreludeFirstResult + 1)) > 20);
    assert.deepEqual(markAt(second), [oldEnd, secondBlocks.length - 1]);
});

// Data boundary: turning image input off must stop images from leaving the page, even
// while the native adapter is still computing the cache digest before dispatch.
test('Claude rebuilds a request when image input is turned off during the pre-dispatch digest', async t => {
    t.mock.method(console, 'info', () => {});
    const imageInput = { enabled: true };
    const requests = [];
    const state = { messages: [{ role: 'user', content: [{ type: 'text', text: 'Look.' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' }, name: 'up.png' }] }], compactions: [], archivedSkillIds: [] };
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    let paused = false;
    t.mock.method(crypto.subtle, 'digest', async (...args) => {
        if (!paused) { paused = true; imageInput.enabled = false; }
        return digest(...args);
    });
    let id = 0;
    const runtime = createAssistantRuntime({
        state, pendingToolCalls: new Map(), pendingApprovals: new Map(), TOOL_NAMES,
        render() {}, persistSession() {}, createRequestId: prefix => `${prefix}-${++id}`,
        normalizeAttachments: () => [], normalizeThoughtBlocks: () => [], buildUserContentParts: message => message.content,
        normalizeSlashSkillTrigger: () => '', getActiveProviderConfig: () => claude,
        getToolDefinitions: ({ imageInput: enabled }) => TOOL_DEFINITIONS.filter(tool => tool.function.name === TOOL_NAMES.READ
            || (enabled && tool.function.name === TOOL_NAMES.READ_IMAGE)),
        isImageInputEnabled: () => imageInput.enabled,
        SYSTEM_PROMPT: 'Assistant fixture.', MAX_CONTEXT_TOKENS: 100000, SUMMARY_TRIGGER_TOKENS: 90000, REQUEST_TIMEOUT_MS: 1000,
        createAdapter(config) {
            const adapter = new AnthropicAdapter(config);
            adapter.client = adapter.client.withOptions({ fetch: async (_url, init) => {
                requests.push(JSON.parse(init.body));
                return textResponse('Done.');
            } });
            return adapter;
        },
        post() {},
    });
    state.activeRun = { id: 'run-image-off', controller: new AbortController(), toolRequestIds: new Set(),
        imageProjection: createRequestImageProjection({ encode: async blob => ({ url: await imageDataUrl(blob) }) }) };
    await runtime.runAssistantLoop(state.activeRun);
    assert.equal(requests.length, 1);
    assert.equal(flatten(requests[0]).filter(block => block.type === 'image').length, 0);
    assert.equal(requests[0].tools.some(tool => tool.name === TOOL_NAMES.READ_IMAGE), false);
});
