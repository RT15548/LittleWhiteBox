import assert from 'node:assert/strict';
import test from 'node:test';
import { OpenAICompatibleAdapter } from '../adapters/openai-compatible.js';

// Contract: Claude routed through an OpenAI-compatible relay receives explicit
// cache_control breakpoints; every other model family receives the request unchanged.
const cacheControl = { type: 'ephemeral' };
const tool = { type: 'function', function: { name: 'Read', description: 'Fixture tool.', parameters: { type: 'object', properties: {} } } };
const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } };
const build = (model, task, toolMode = 'native') => new OpenAICompatibleAdapter({ apiKey: 'fixture', model, toolMode }).buildRequestBody(task);

test('Claude marks the system prefix and the newest input, advancing without mutating history', () => {
    const task = { systemPrompt: 'Stable system.', tools: [tool], messages: [{ role: 'user', content: 'First turn.' }] };
    const original = structuredClone(task);
    const first = build('anthropic/claude-sonnet-4.5', task);
    assert.deepEqual(first.messages[0], { role: 'system', content: [{ type: 'text', text: 'Stable system.', cache_control: cacheControl }] });
    assert.deepEqual(first.messages[1].content, [{ type: 'text', text: 'First turn.', cache_control: cacheControl }]);
    assert.deepEqual(task, original);

    const next = { ...task, messages: [...task.messages,
        { role: 'assistant', content: '', tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'Read', arguments: '{}' } }] },
        { role: 'tool', tool_call_id: 'call_1', content: '{"ok":true}' },
    ] };
    const second = build('anthropic/claude-sonnet-4.5', next);
    assert.deepEqual(second.messages[0], first.messages[0]);
    assert.deepEqual(second.messages[1].content, [{ type: 'text', text: 'First turn.' }]);
    assert.deepEqual(second.messages.at(-1).content, [{ type: 'text', text: '{"ok":true}', cache_control: cacheControl }]);
});

// Contract: a relay can reuse Claude's prefix only if every message already sent is
// replayed with the same bytes; only the cache_control marker moves. This includes
// string tool results and the structured reasoning attached to a native tool call.
test('Claude replays every sent message unchanged apart from the moving marker', () => {
    const toolCall = { id: 'call_1', type: 'function', function: { name: 'Read', arguments: '{"path":"a.txt"}' } };
    const reasoning = [{ type: 'reasoning.encrypted', data: 'opaque-fixture', id: 'r1', format: 'anthropic-claude-v1', index: 0 }];
    const sent = [
        { role: 'user', content: [{ type: 'text', text: 'Look.' }, { ...image, name: 'photo.png' }] },
        { role: 'assistant', content: '', tool_calls: [toolCall],
            providerPayload: { openaiCompatibleMessage: { role: 'assistant', content: '', reasoning_details: reasoning, tool_calls: [toolCall] } } },
        { role: 'tool', tool_call_id: 'call_1', content: '{"ok":true}' },
    ];
    const task = messages => ({ systemPrompt: 'Stable system.', tools: [tool], messages });
    const first = build('anthropic/claude-sonnet-4.5', task(sent)).messages;
    const second = build('anthropic/claude-sonnet-4.5', task([...sent, { role: 'user', content: 'Next question.' }])).messages;
    const unmarked = value => JSON.stringify(value, (key, item) => key === 'cache_control' ? undefined : item);
    assert.equal(unmarked(second.slice(0, first.length)), unmarked(first));
    for (const body of [first, second]) {
        assert.deepEqual(body.find(message => message.role === 'assistant').reasoning_details, reasoning);
    }
});

// A mixed upload covers the final image without relocating or modifying the user's description.
test('Claude covers the trailing image while replaying mixed input unchanged', () => {
    const named = { ...image, name: 'photo.png' };
    const content = [{ type: 'text', text: 'Look.' }, named];
    const messages = [{ role: 'user', content }];
    const first = build('claude-opus-4-6', { messages }).messages[0].content;
    const replay = [...messages, { role: 'assistant', content: 'Seen.' }, { role: 'user', content: 'Next.' }];
    const old = build('claude-opus-4-6', { messages: replay }).messages[0].content;
    assert.deepEqual(first, [...content, { type: 'text', text: 'photo.png', cache_control: cacheControl }]);
    assert.deepEqual(old, [...content, { type: 'text', text: 'photo.png' }]);
    assert.equal(Object.hasOwn(content[0], 'cache_control'), false);
});

// Contract: an image-only input is cached like any other input, and its bytes do not change
// once the next turn moves the breakpoint (otherwise the prefix breaks at that message).
test('Claude image-only input carries a stable file-name text part that holds the breakpoint', () => {
    const named = { ...image, name: 'photo.png' };
    const first = build('claude-opus-4-6', { systemPrompt: 'Stable system.', messages: [
        { role: 'user', content: 'Hello.' }, { role: 'assistant', content: 'Hi.' }, { role: 'user', content: [named] }] });
    assert.deepEqual(first.messages.at(-1).content, [named, { type: 'text', text: 'photo.png', cache_control: cacheControl }]);
    const second = build('claude-opus-4-6', { systemPrompt: 'Stable system.', messages: [
        { role: 'user', content: 'Hello.' }, { role: 'assistant', content: 'Hi.' }, { role: 'user', content: [named] },
        { role: 'assistant', content: 'A photo.' }, { role: 'user', content: 'Thanks.' }] });
    const unmarked = content => JSON.parse(JSON.stringify(content, (key, value) => key === 'cache_control' ? undefined : value));
    assert.deepEqual(second.messages[3].content, unmarked(first.messages[3].content));
});

test('Claude tagged mode marks the same breakpoints', () => {
    const body = build('claude-opus-4-6', { systemPrompt: 'Stable system.', tools: [tool], messages: [{ role: 'user', content: 'Go.' }] }, 'tagged-json');
    assert.deepEqual(body.messages[0].content.at(-1).cache_control, cacheControl);
    assert.deepEqual(body.messages.at(-1).content.at(-1).cache_control, cacheControl);
});

test('non-Claude models keep the exact existing request', () => {
    const task = { systemPrompt: 'Stable system.', tools: [tool], messages: [{ role: 'user', content: [{ type: 'text', text: 'Look.' }, image] }] };
    for (const model of ['gpt-5', 'deepseek-chat', 'gemini-2.5-pro', 'custom-alias']) {
        const body = build(model, task);
        assert.equal(JSON.stringify(body).includes('cache_control'), false, model);
        assert.equal(body.messages[0].content, 'Stable system.', model);
    }
});
