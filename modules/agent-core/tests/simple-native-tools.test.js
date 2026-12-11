import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import test from 'node:test';
import { MEMORY_TOOLS } from '../../story-summary/maintenance/tools.js';
import { decodeSimpleNativeResult, prepareSimpleNativeTools } from '../adapters/simple-native-tools.js';
import { createAgentAdapter } from '../provider-config.js';
import { createPublicAgentApi } from '../public-api.js';
import { buildTokenCounterPayload } from '../runtime/context-tokens.js';
import { buildProviderAssistantToolCallMessage, buildProviderToolResultMessage, resolveResultToolCalls } from '../runtime/protocol.js';
import { NATIVE_SIMPLE } from '../provider-resolution.js';

const tool = (name, parameters) => ({ type: 'function', function: { name, parameters } });
const wrapped = args => JSON.stringify({ input_json: JSON.stringify(args) });
const call = (name, id, args) => ({ id, type: 'function', function: { name, arguments: args } });
const messages = [{ role: 'user', content: 'Inspect the fixture.' }];
const noArgs = tool('Status', { type: 'object', properties: {}, additionalProperties: false });
const editMemory = MEMORY_TOOLS.find(entry => entry.function.name === 'EditMemory');
const readMemory = MEMORY_TOOLS.find(entry => entry.function.name === 'ReadMemory');
const edits = { edits: [{ kind: 'edit', collection: 'events', key: 'event-1', patch: { summary: 'Door opened. (#1-2)' } }] };

// The gateway gets an object with one string. Losing native constraints must
// never widen what can reach the business executor (protocol / unintended writes).
const closed = properties => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const cases = [
    [closed({ count: { type: 'integer' } }), { count: 2 }, { count: 2, extra: true }],
    [closed({ choice: { enum: [1, 2] } }), { choice: 1 }, { choice: '1' }],
    [{ ...closed({ count: { $ref: '#/$defs/positive' } }), $defs: { positive: { type: 'integer', minimum: 1 } } },
        { count: 2 }, { count: 0 }],
    [{ oneOf: [closed({ x: { type: 'number' } }), closed({ y: { type: 'boolean' } })] }, { y: false }, { x: 0, y: false }],
    [closed({ value: { type: ['number', 'null'] } }), { value: null }, { value: 'null' }],
    [{ type: 'object', additionalProperties: { type: 'boolean' } }, { arbitrary: true }, { arbitrary: 1 }],
    [closed({ input_json: { type: 'array', items: { type: 'string' } } }), { input_json: ['a"b', '\n'] }, { input_json: 'a' }],
    [{ $schema: 'https://json-schema.org/draft/2020-12/schema', type: 'object',
        allOf: [{ properties: { n: { type: 'integer' } }, required: ['n'] }], unevaluatedProperties: false },
    { n: 1 }, { n: 1, extra: true }],
];
test('simplified declarations retain the original rules for model text and local validation', () => {
    for (const [schema, valid, invalid] of cases) {
        const definition = tool('Check', schema);
        const prepared = prepareSimpleNativeTools({ tools: [definition, noArgs] });
        const [projected, unchanged] = prepared.tools;
        assert.deepEqual(projected.function.parameters.required, ['input_json']);
        assert.deepEqual(Object.keys(projected.function.parameters.properties), ['input_json']);
        assert.equal(projected.function.parameters.properties.input_json.type, 'string');
        assert.deepEqual(JSON.parse(projected.function.description.split('\n').at(-1)), schema);
        assert.deepEqual(unchanged, noArgs);
        const decode = value => decodeSimpleNativeResult({
            toolCallsAreNative: true, toolCalls: [{ id: 'check', name: 'Check', arguments: wrapped(value) }],
        }, prepared).toolCalls[0].arguments;
        assert.deepEqual(JSON.parse(decode(valid)), valid);
        assert.throws(() => decode(invalid), { code: 'AGENT_TOOL_ARGUMENTS_INVALID', argumentIssue: 'invalid_schema' });
    }
});

async function harness(t, { hosted, streaming, respond, events }) {
    const requests = [];
    const receive = body => { requests.push(body); return respond(requests.length); };
    const makeReply = toolCalls => ({ choices: [{ finish_reason: toolCalls.length ? 'tool_calls' : 'stop',
        message: { role: 'assistant', content: toolCalls.length ? '' : 'Done.', tool_calls: toolCalls } }] });
    const makeEvents = events ?? (toolCalls => [
        { choices: [{ delta: { role: 'assistant', ...(toolCalls.length ? { tool_calls: toolCalls.map((item, index) => ({
            ...item, index, function: { ...item.function, arguments: item.function.arguments.slice(0, 5) },
        })) } : { content: 'Done.' }) } }] },
        { choices: [{ delta: { tool_calls: toolCalls.map((item, index) => ({
            index, function: { arguments: item.function.arguments.slice(5) },
        })) }, finish_reason: toolCalls.length ? 'tool_calls' : 'stop' }] },
    ]);
    const hostClient = {
        buildHostChatCompletionGenerateRequest: async body => ({ body }),
        createHostChatCompletion: async body => makeReply(receive(body)),
        streamHostChatCompletion: async (body, accept) => { for (const event of makeEvents(receive(body))) accept(event); },
    };
    let baseUrl = 'https://offline.invalid/v1';
    if (!hosted) {
        const server = createServer((request, response) => {
            const reply = async () => {
                const chunks = [];
                for await (const chunk of request) chunks.push(chunk);
                const tools = receive(JSON.parse(Buffer.concat(chunks).toString()));
                response.writeHead(200, { 'content-type': streaming ? 'text/event-stream' : 'application/json' });
                response.end(streaming ? makeEvents(tools).map(event => `data: ${JSON.stringify(event)}\n\n`).join('')
                    + 'data: [DONE]\n\n' : JSON.stringify(makeReply(tools)));
            };
            reply().catch(error => response.destroy(error));
        });
        await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
        t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
        baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
    }
    const provider = hosted ? 'sillytavern-openai-compatible' : 'openai-compatible';
    const config = { provider, baseUrl, apiKey: 'offline-only', model: 'fixture', toolMode: NATIVE_SIMPLE, timeoutMs: 3000 };
    return { config, requests, adapter: createAgentAdapter(config, hosted ? { hostClient } : {}) };
}

// A continuation must replay the received wire strings, not the decoded edits
// seen by the executor. Preserve the entire batch if just one call is signed.
for (const hosted of [false, true]) {
    for (const streaming of [false, true]) {
        test(`simplified native ${hosted ? 'host' : 'direct'} ${streaming ? 'SSE' : 'JSON'} preserves receipts`, async t => {
            const batch = [call('EditMemory', 'edit-1', wrapped(edits)), call('ReadMemory', 'read-2', wrapped({ limit: 1 }))];
            if (streaming) batch[0].extra_content = { google: { thought_signature: 'fixture+/=' } };
            const { adapter, config, requests } = await harness(t, { hosted, streaming, respond: index => index === 1 ? batch : [] });
            const tools = [editMemory, readMemory, noArgs];
            const task = { messages, tools, ...(streaming ? { onStreamProgress() {} } : {}) };
            const before = structuredClone(tools);
            const { api } = createPublicAgentApi({ isEnabled: () => true,
                loadSettings: () => ({ currentPresetName: 'fixture', presets: { fixture: config } }),
                loadCore: async () => ({ createAgentAdapter: () => adapter }),
            });
            const preview = await api.previewWireTools(task);
            assert.equal(requests.length, 0);
            const result = await adapter.chat(task);
            const calls = resolveResultToolCalls(result, config);
            assert.deepEqual(calls.map(item => JSON.parse(item.arguments)), [edits, { limit: 1 }]);
            assert.equal(requests.length, 1);
            const sentTools = requests[0].tools;
            assert.deepEqual(preview, sentTools);
            assert.deepEqual(sentTools.map(item => item.function.name), ['EditMemory', 'ReadMemory', 'Status']);
            assert.deepEqual(sentTools[2], noArgs);
            assert.deepEqual(tools, before);
            assert.deepEqual(JSON.parse(buildTokenCounterPayload(messages, tools, config).at(-1).content.slice(6)), sentTools);
            const reply = JSON.parse(JSON.stringify(buildProviderAssistantToolCallMessage(result, calls)));
            const history = [...messages, reply, ...calls.map(item => buildProviderToolResultMessage({
                toolCallId: item.id, toolName: item.name, content: '{"ok":true}',
            })),
                { role: 'user', content: 'Continue.' }];
            await adapter.chat({ ...task, messages: history });
            const replay = requests[1].messages.find(message => message.tool_calls);
            assert.deepEqual(replay.tool_calls, batch);
            assert.deepEqual(requests[1].messages.filter(message => message.role === 'tool').map(message => message.tool_call_id),
                batch.map(item => item.id));
            assert.equal(requests.length, 2);
        });
        test(`simplified native ${hosted ? 'host' : 'direct'} ${streaming ? 'SSE' : 'JSON'} rejects the whole malformed batch`, async t => {
            const write = tool('write', closed({ state: { type: 'array' } }));
            const { adapter, requests } = await harness(t, { hosted, streaming, respond: () => [
                call('write', 'valid-write', wrapped({ state: [{ op: 'inc', path: ['hero', 'health'], delta: -7 }] })),
                call(undefined, 'broken', '{broken'),
            ] });
            await assert.rejects(adapter.chat({ messages, tools: [write], ...(streaming ? { onStreamProgress() {} } : {}) }), {
                code: 'AGENT_TOOL_ARGUMENTS_INVALID', toolCallId: 'broken', argumentIssue: 'invalid_call',
            });
            assert.equal(requests.length, 1);
        });
    }
}

// A lost fragment can execute a partial batch. Reused IDs can route one tool's
// result to another. Both transports must stop at the first response.
test('a broken SSE container or ambiguous call ID never delivers a partial batch', async t => {
    const first = call('Status', 'a', '{}'), second = call('ReadMemory', 'a', wrapped({ limit: 1 }));
    const frame = calls => ({ choices: [{ delta: { tool_calls: calls } }] });
    for (const hosted of [true, false]) {
        for (const [streaming, events, argumentIssue] of [
            [false, undefined, 'duplicate_id'],
            [true, () => [frame([{ ...first, index: 0 }]), frame({ ...second, index: 1 })], 'invalid_call'],
            [true, () => [frame([{ ...first, index: 0 }]), frame([{ ...second, index: 1 }])], 'duplicate_id'],
            [true, () => [frame([first, second])], 'duplicate_id'],
        ]) {
            const { adapter, requests } = await harness(t, { hosted, streaming, events, respond: () => [first, second] });
            await assert.rejects(adapter.chat({ messages, tools: [noArgs, readMemory], ...(streaming ? { onStreamProgress() {} } : {}) }),
                { code: 'AGENT_TOOL_ARGUMENTS_INVALID', argumentIssue });
            assert.equal(requests.length, 1);
        }
    }
});

test('unsupported tool rules stop before sending, even without an example', async t => {
    for (const hosted of [false, true]) {
        const { adapter, requests } = await harness(t, { hosted, respond: () => assert.fail('unexpected provider request') });
        for (const rule of [
            { $schema: 'https://example.invalid/schema' },
            { unevaluatedProperties: false }, // Undefined in the default draft-07 dialect.
            { $async: true },
        ]) {
            const tools = [tool('Update', { ...closed({ n: { type: 'integer' } }), ...rule })];
            await assert.rejects(adapter.chat({ messages, tools }), { code: 'AGENT_TOOL_SCHEMA_UNSUPPORTED', toolName: 'Update' });
        }
        assert.equal(requests.length, 0);
    }
});

test('broken envelopes stop without dispatch or a replacement request', async t => {
    const tools = [editMemory, noArgs];
    for (const [args, issue] of [
        ['{"input_json":', 'invalid_json'],
        ['{"input_json":"{bad json"}', 'invalid_json'],
        ['{"input_json":"[]"}', 'not_object'],
        ['{"input_json":{}}', 'invalid_envelope'],
        [wrapped({ edits: ['not an edit'] }), 'invalid_schema'],
    ]) {
        const { adapter, requests } = await harness(t, { hosted: true, streaming: true,
            respond: () => [call('Status', 'good', '{}'), call('EditMemory', 'bad', args)] });
        await assert.rejects(adapter.chat({ messages, tools, onStreamProgress() {} }), {
            code: 'AGENT_TOOL_ARGUMENTS_INVALID', toolCallId: 'bad', argumentIssue: issue,
        });
        assert.equal(requests.length, 1);
    }
});

test('simplified native keeps the original host failure without switching formats', async () => {
    const error = new Error("Cannot read properties of null (reading 'function')");
    const attempts = [];
    const adapter = createAgentAdapter({ provider: 'sillytavern-openai-compatible', model: 'fixture', toolMode: NATIVE_SIMPLE }, {
        hostClient: {
            buildHostChatCompletionGenerateRequest: async body => ({ body }),
            createHostChatCompletion: async body => { attempts.push(body); throw error; },
            streamHostChatCompletion: async () => { throw new Error('Unexpected stream'); },
        },
    });
    await assert.rejects(adapter.chat({ messages, tools: [editMemory] }), error);
    assert.equal(attempts.length, 1);
    assert.ok(attempts[0].tools.length);
});
