import assert from 'node:assert/strict';
import test from 'node:test';
import { AnthropicAdapter } from '../adapters/anthropic.js';

const config = { apiKey: 'fixture-key', baseUrl: 'https://fixture.invalid', model: 'claude-opus-4-6' };
const tool = { type: 'function', function: {
    name: 'Read', description: 'Fixture tool.', parameters: { type: 'object', properties: {} },
} };
const cacheControl = { type: 'ephemeral' };
const endBlock = body => body.messages.at(-1).content.at(-1);
const blockMarkers = body => body.messages.flatMap(message => message.content).flatMap((block, index) => block.cache_control ? [index + 1] : []);

function fixtureDispatch(adapter) {
    const bodies = [];
    let status = 200;
    adapter.client = adapter.client.withOptions({ fetch: async (_url, init) => {
        bodies.push(JSON.parse(init.body));
        if (status !== 200) return Response.json({ error: { message: 'Unavailable' } }, { status });
        return Response.json({ id: 'msg_fixture', type: 'message', role: 'assistant', model: adapter.config.model,
            stop_reason: 'end_turn', content: [{ type: 'text', text: 'OK' }], usage: { input_tokens: 16, output_tokens: 1 } });
    } });
    return { send: async task => {
        const result = await adapter.chat(task);
        assert.deepEqual(blockMarkers(result.requestInspection.request.body), blockMarkers(bodies.at(-1)));
        return bodies.at(-1);
    }, fail: () => { status = 503; }, recover: () => { status = 200; } };
}

test('native Claude marks stable prefixes and advances the conversation breakpoint without changing input history', async t => {
    t.mock.method(console, 'info', () => {});
    const adapter = new AnthropicAdapter(config);
    const { send } = fixtureDispatch(adapter);
    const anthropicPromptCache = {};
    const task = {
        systemPrompt: 'Stable system.',
        tools: [tool],
        messages: [{ role: 'user', content: 'First turn.' }],
    };
    const original = structuredClone(task);
    const first = await send({ ...task, anthropicPromptCache });
    assert.deepEqual(first.system, [{ type: 'text', text: task.systemPrompt, cache_control: cacheControl }]);
    assert.deepEqual(first.tools[0], {
        name: tool.function.name, description: tool.function.description,
        input_schema: tool.function.parameters, cache_control: cacheControl,
    });
    assert.deepEqual(first.messages[0].content, [{ type: 'text', text: task.messages[0].content, cache_control: cacheControl }]);
    assert.deepEqual(task, original);

    const signedThinking = { type: 'thinking', thinking: 'Fixture reasoning.', signature: 'fixture-signature' };
    const nativeToolUse = { type: 'tool_use', id: 'call_1', name: 'Read', input: {} };
    const nextTask = { ...task, messages: [...task.messages,
        { role: 'assistant', providerPayload: { anthropicContent: [signedThinking,
            { ...nativeToolUse, cache_control: cacheControl },
        ] } },
        { role: 'tool', tool_call_id: 'call_1', content: '{"ok":true}' },
    ] };
    const nextOriginal = structuredClone(nextTask);
    const preview = adapter.inspectRequest({ ...nextTask, anthropicPromptCache }).request.body;
    assert.deepEqual(blockMarkers(preview), [4], 'An unsent preview does not hash or apply a historical breakpoint');
    const next = await send({ ...nextTask, anthropicPromptCache });
    assert.deepEqual(next.tools, first.tools);
    assert.deepEqual(next.system, first.system);
    // The previous request ended at the first user turn; it keeps its breakpoint.
    assert.deepEqual(next.messages[0].content[0].cache_control, cacheControl);
    assert.deepEqual(next.messages[1].content, [signedThinking, nativeToolUse]);
    assert.equal([next.tools[0], next.system[0], ...next.messages.flatMap(message => message.content)]
        .filter(block => block.cache_control).length, 4);
    assert.deepEqual(next.messages[2].content, [{
        type: 'tool_result', tool_use_id: 'call_1', content: '{"ok":true}', cache_control: cacheControl,
    }]);
    assert.deepEqual(nextTask, nextOriginal);
});

// Position contract: a batch does not move the older explicit breakpoint. Anthropic's
// lookback counts runs of tool_use and tool_result as one lookup position each.
for (const withImage of [false, true]) test(`native Claude keeps the previous request end marked after 11 parallel calls (${withImage ? 'image batch' : 'plain batch'})`, async t => {
    t.mock.method(console, 'info', () => {});
    const adapter = new AnthropicAdapter(config);
    const { send } = fixtureDispatch(adapter);
    const user = { role: 'user', content: 'Read everything.' };
    const task = { systemPrompt: 'Stable system.', tools: [tool], anthropicPromptCache: {} };
    await send({ ...task, messages: [user] });
    const calls = Array.from({ length: 11 }, (_, index) => ({ id: `call_${index}`, type: 'function', function: { name: 'Read', arguments: '{}' } }));
    const body = await send({ ...task, messages: [
        user,
        { role: 'assistant', content: '', tool_calls: calls },
        ...calls.map(call => ({ role: 'tool', tool_call_id: call.id, content: '{"ok":true}' })),
        ...(withImage ? [{ role: 'user', content: [{ type: 'text', text: 'Images:' }, { type: 'text', text: 'local/a.png' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }] }] : []),
    ] });
    assert.deepEqual(blockMarkers(body), [1, body.messages.flatMap(message => message.content).length]);
    assert.equal([body.tools.at(-1), body.system.at(-1)].every(block => block.cache_control), true);
});

// Cache boundaries: a failed attempt or out-of-band summary/inspection is not a
// confirmed main dispatch. Prefix edits must not turn stale coordinates into markers.
test('native Claude retains only the last confirmed conversation breakpoint and checks the full prefix', async t => {
    t.mock.method(console, 'info', () => {});
    const adapter = new AnthropicAdapter(config);
    const dispatch = fixtureDispatch(adapter);
    const anthropicPromptCache = {};
    const user = { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }] };
    const task = { anthropicPromptCache, systemPrompt: 'Old identity.', tools: [tool], messages: [user] };
    await dispatch.send(task);
    const next = { ...task, messages: [user, { role: 'assistant', content: 'Done.' }, { role: 'user', content: 'Next question.' }] };

    assert.deepEqual(blockMarkers(adapter.inspectRequest(next).request.body), [3]);
    dispatch.fail();
    await assert.rejects(dispatch.send(next), { status: 503 });
    dispatch.recover();
    await dispatch.send({ messages: [{ role: 'user', content: 'An independent compaction summary request.' }] });

    for (const modified of [
        { ...next, systemPrompt: 'New identity.' },
        { ...next, tools: [{ ...tool, function: { ...tool.function, description: 'New declaration.' } }] },
        { ...next, messages: [{ role: 'user', content: 'Compaction summary.' }, ...next.messages.slice(1)] },
        { ...next, messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AQ==' } }] }, ...next.messages.slice(1)] },
    ]) {
        const body = await dispatch.send({ ...modified, anthropicPromptCache: { ...anthropicPromptCache } });
        assert.deepEqual(blockMarkers(body), [3]);
        assert.deepEqual(endBlock(body).cache_control, cacheControl);
    }
    for (const changedConfig of [{ baseUrl: 'https://another.invalid' }, { model: 'claude-sonnet-4-6' }, { apiKey: 'another-key' }]) {
        const changedDispatch = fixtureDispatch(new AnthropicAdapter({ ...config, ...changedConfig }));
        assert.deepEqual(blockMarkers(await changedDispatch.send({ ...next, anthropicPromptCache: { ...anthropicPromptCache } })), [3]);
    }
    assert.deepEqual(blockMarkers(await dispatch.send(next)), [1, 3]);
    assert.deepEqual(blockMarkers(await dispatch.send({ ...next, messages: [...next.messages, { role: 'user', content: 'And another question.' }] })), [3, 4]);
});

// Plain HTTP SillyTavern has no SubtleCrypto. A formerly dispatched prefix still
// matches with the same digest, including text with multi-byte UTF-8 characters.
test('native Claude marks matching prefixes without secure-context crypto', async t => {
    t.mock.method(console, 'info', () => {});
    const { send } = fixtureDispatch(new AnthropicAdapter(config));
    const anthropicPromptCache = {};
    const user = { role: 'user', content: [{ type: 'text', text: '画像⏳🐈'.repeat(4096) },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }] };
    await send({ anthropicPromptCache, messages: [user] });
    t.mock.getter(globalThis, 'crypto', () => undefined);
    const body = await send({ anthropicPromptCache, messages: [user, { role: 'user', content: 'Next input.' }] });
    assert.deepEqual(blockMarkers(body), [2, 3]);
});

test('native Claude skips non-cacheable thinking and empty text without manufacturing system or tools', () => {
    const adapter = new AnthropicAdapter(config);
    const thinking = { type: 'redacted_thinking', data: 'fixture-data' };
    const body = adapter.buildRequestBody({ messages: [
        { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } }] },
        { role: 'assistant', providerPayload: { anthropicContent: [thinking, { type: 'text', text: '' }] } },
    ] });
    assert.equal(Object.hasOwn(body, 'system'), false);
    assert.equal(Object.hasOwn(body, 'tools'), false);
    assert.deepEqual(body.messages[0].content[0].cache_control, cacheControl);
    assert.deepEqual(body.messages[1].content, [thinking, { type: 'text', text: '' }]);
    const empty = adapter.buildRequestBody({ messages: [{ role: 'user', content: '' }] });
    assert.equal(Object.hasOwn(empty.messages[0].content[0], 'cache_control'), false);
});

test('Anthropic-compatible non-Claude models and unknown aliases keep their existing request contract', () => {
    for (const model of ['deepseek-chat', 'custom-alias']) {
        const body = new AnthropicAdapter({ ...config, model }).buildRequestBody({
            systemPrompt: 'Fixture system.', tools: [tool], messages: [{ role: 'user', content: 'Fixture input.' }],
        });
        assert.equal(body.system, 'Fixture system.');
        assert.equal(Object.hasOwn(body.tools[0], 'cache_control'), false);
        assert.equal(Object.hasOwn(body.messages[0].content[0], 'cache_control'), false);
    }
});

// These are synthetic provider receipts: they verify JSON/SSE protocol transport,
// not a real cache hit or any claim about upstream billing.
for (const stream of [false, true]) {
    for (const [kind, cacheUsage] of [
        ['write', { cache_creation_input_tokens: 4096, cache_read_input_tokens: 0,
            cache_creation: { ephemeral_5m_input_tokens: 4096, ephemeral_1h_input_tokens: 0 } }],
        ['read', { cache_creation_input_tokens: 0, cache_read_input_tokens: 4096 }],
        ['zero', { cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }],
        ['absent', {}],
    ]) {
        test(`native Claude preserves ${kind} usage through actual SDK ${stream ? 'SSE' : 'JSON'} handling`, async t => {
            const usage = { input_tokens: 17, output_tokens: 2, ...cacheUsage };
            const content = [{ type: 'text', text: 'OK' }];
            const message = { id: 'msg_fixture', type: 'message', role: 'assistant', model: config.model,
                content, stop_reason: 'end_turn', stop_sequence: null, usage };
            const requests = [];
            const transport = async (url, init) => {
                assert.equal(String(url), `${config.baseUrl}/v1/messages`);
                requests.push(JSON.parse(init.body));
                if (!stream) return Response.json(message);
                const events = [
                    { type: 'message_start', message: { ...message, content: [], stop_reason: null,
                        usage: { ...usage, output_tokens: 0 } } },
                    { type: 'content_block_start', index: 0, content_block: content[0] },
                    { type: 'content_block_stop', index: 0 },
                    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: usage.output_tokens } },
                    { type: 'message_stop' },
                ];
                return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''),
                    { headers: { 'content-type': 'text/event-stream' } });
            };
            const logs = t.mock.method(console, 'info', () => {});
            const adapter = new AnthropicAdapter(config);
            adapter.client = adapter.client.withOptions({ fetch: transport });
            const result = await adapter.chat({
                systemPrompt: 'Fixture system.', tools: [tool],
                messages: [{ role: 'user', content: 'Fixture input.' }], maxTokens: 16,
                ...(stream ? { onStreamProgress() {} } : {}),
            });
            assert.equal(requests.length, 1);
            for (const block of [requests[0].system[0], requests[0].tools[0], requests[0].messages[0].content[0]]) {
                assert.deepEqual(block.cache_control, cacheControl);
            }
            assert.deepEqual(result.usage, usage);
            assert.equal(result.text, 'OK');
            assert.equal(logs.mock.calls.length, 1);
            assert.deepEqual(logs.mock.calls[0].arguments[1], { messageId: message.id, model: config.model, usage });
        });
    }
}
