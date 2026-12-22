import assert from 'node:assert/strict';
import test from 'node:test';
import { OpenAIResponsesAdapter } from '../adapters/openai-responses.js';
import { estimateConversationTokens, estimateMessageTokenCosts } from '../runtime/context-tokens.js';

// Exercise the SDK's actual decoder and accumulator. Mocking responses.stream
// would bypass the unknown-event failure that occurs before listeners run.
const response = { id: 'resp_1', object: 'response', model: 'fixture', status: 'in_progress', output: [] };
const metadata = { type: 'response.metadata', response_id: response.id, metadata: { note: 'relay-only' } };
const call = { id: 'fc_1', type: 'function_call', call_id: 'call_1', name: 'Read', arguments: '{"path":"local/"}', status: 'completed' };
const part = { type: 'output_text', text: '收到', annotations: [] };
const message = { id: 'msg_1', type: 'message', role: 'assistant', status: 'completed', content: [part] };
const complete = item => ({ type: 'response.completed', response: { ...response, status: 'completed', output: [item] } });
const failed = { type: 'response.failed', response: { ...response, status: 'failed', error: { message: 'generation failed' } } };

const task = { systemPrompt: 'Keep the system rules.', messages: [{ role: 'user', content: 'test' }] };
const toolEvents = [
    { type: 'response.output_item.added', output_index: 0, item: { ...call, arguments: '' } },
    { type: 'response.function_call_arguments.delta', item_id: call.id, output_index: 0, delta: call.arguments },
    { type: 'response.function_call_arguments.done', item_id: call.id, output_index: 0, arguments: call.arguments },
    { type: 'response.output_item.done', output_index: 0, item: call },
];
const relay = () => new OpenAIResponsesAdapter({ baseUrl: 'https://relay.invalid/v1', model: 'fixture', apiKey: 'test' });

// Cache misses and needless compaction cost money; removing the encrypted item on the wire breaks replay.
test('Responses keeps one routing key across transports and replays ciphertext without counting it as prose', async () => {
    const adapter = relay();
    const providerConfig = { provider: 'openai-responses' };
    const reasoning = { type: 'reasoning', id: 'rs_1', summary: [], encrypted_content: 'x'.repeat(33500) };
    const messages = [...task.messages, { role: 'assistant', providerPayload: { openAIResponseOutput: [reasoning, message] } }];
    const count = () => [estimateConversationTokens({ messages, providerConfig }), ...estimateMessageTokenCosts(messages, [], providerConfig)];
    const initial = count();
    reasoning.encrypted_content = 'y'.repeat(335000);
    assert.deepEqual(count(), initial);
    const sent = [];
    adapter.client.fetch = async (_url, init) => {
        const body = JSON.parse(init.body);
        sent.push(body);
        return body.stream ? eventStream([complete(message)]) : Response.json(complete(message).response);
    };
    for (const onStreamProgress of [() => {}, undefined]) {
        await adapter.chat({ ...task, messages, promptCacheKey: 'session-a', onStreamProgress });
    }
    for (const body of sent) {
        assert.equal(body.prompt_cache_key, 'session-a');
        assert.deepEqual(body.input.slice(-2), [reasoning, message]);
    }
    assert.equal(adapter.buildRequestBody(task).prompt_cache_key, undefined);
});

function eventStream(events) {
    const bytes = new TextEncoder().encode([{ type: 'response.created', response }, ...events].map((event, sequence_number) =>
        `event: ${event.type}\r\ndata: ${JSON.stringify({ ...event, sequence_number })}\r\n\r\n`).join(''));
    return new Response(new ReadableStream({ start(controller) {
        for (let i = 0; i < bytes.length; i += 11) controller.enqueue(bytes.slice(i, i + 11));
        controller.close();
    } }), { headers: { 'content-type': 'text/event-stream' } });
}

async function replay(events, updates = [], options = {}) {
    const adapter = relay();
    let requests = 0;
    adapter.client.fetch = async () => {
        requests++;
        return eventStream(events);
    };
    try {
        return await adapter.chat({ ...task, onStreamProgress: snapshot => updates.push(snapshot), ...options });
    } finally {
        assert.equal(requests, 1);
    }
}

test('Responses accepts relay metadata after a tool without replaying or changing its arguments', async () => {
    const updates = [];
    const result = await replay([...toolEvents, metadata, complete(call)], updates);
    assert.deepEqual(result.toolCalls, [{ id: call.call_id, name: call.name, arguments: call.arguments }]);
    assert.deepEqual(updates.at(-1).toolCalls, result.toolCalls);
    assert.deepEqual(result.providerPayload.openAIResponseOutput, [call]);
});

test('Responses preserves text deltas and completion status across metadata', async () => {
    const address = { item_id: message.id, output_index: 0, content_index: 0 };
    const text = [
        { type: 'response.output_item.added', output_index: 0, item: { ...message, content: [] } },
        { type: 'response.content_part.added', ...address, part: { ...part, text: '' } },
        { type: 'response.output_text.delta', ...address, delta: '收' }, metadata,
        { type: 'response.output_text.delta', ...address, delta: '到' },
        { type: 'response.output_text.done', ...address, text: part.text },
        { type: 'response.content_part.done', ...address, part },
        { type: 'response.output_item.done', output_index: 0, item: message },
    ];
    const updates = [];
    const result = await replay([...text, complete(message)], updates);
    assert.equal(result.text, part.text);
    assert.deepEqual(updates.map(update => update.text), ['收', '收到']);
    const partial = await replay([...text, { type: 'response.incomplete', response: { ...response, status: 'incomplete',
        output: [message], incomplete_details: { reason: 'max_output_tokens' } } }]);
    assert.equal(partial.truncated, true);
    assert.equal(partial.text, part.text);
});

test('Responses metadata never hides an error or allows a later completion to override failure', async () => {
    await assert.rejects(replay([metadata, { type: 'error', message: 'stream error' }]), /stream error/);
    await assert.rejects(replay([metadata, failed]), /generation failed/);
    await assert.rejects(replay([failed, metadata, complete(call)]), /generation failed/);
});

test('Responses rejects a failed event even when the relay omits or contradicts its failure details', async () => {
    for (const body of [{ id: response.id, object: 'response' }, { ...response, status: 'completed', output: [call] }, undefined]) {
        const updates = [];
        await assert.rejects(replay([...toolEvents, metadata, { type: 'response.failed', response: body }, complete(call)], updates), error => {
            assert.equal(error.code, 'OPENAI_RESPONSES_FAILED');
            assert.equal(error.requestInspection.requestCount, 1);
            return true;
        });
        assert.equal(updates.at(-1).toolCallDraft, true);
    }
});

test('Responses preserves failure diagnostics and usage when the relay omits the status', async () => {
    const usage = [];
    const failure = { type: 'response.failed', response: { id: response.id, usage: { total_tokens: 19 },
        error: { code: 'insufficient_user_quota', message: 'unsupported instructions for test' } } };
    await assert.rejects(replay([...toolEvents, failure], [], { onModelUsage: value => usage.push(value) }),
        { code: 'insufficient_user_quota', message: 'unsupported instructions for [redacted]' });
    assert.deepEqual(usage, [{ total_tokens: 19 }]);
});

test('Responses does not renegotiate a request after receiving a stream, even for instructions errors', async () => {
    for (const message of ['unsupported output format', 'Unknown parameter: instructions']) {
        await assert.rejects(replay([...toolEvents, metadata, { type: 'error', message }]), new RegExp(message));
    }
    await assert.rejects(replay([{ ...metadata, error: { message: 'unsupported instructions' } }]), /unsupported instructions/);
});

test('Responses reports empty output limits and refusals without another send', async () => {
    const limit = { ...response, status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } };
    const result = await replay([metadata, { type: 'response.incomplete', response: limit }]);
    assert.equal(result.truncated, true);
    assert.equal(result.finishReason, 'max_output_tokens');
    await assert.rejects(replay([{ type: 'response.incomplete', response: { ...limit, incomplete_details: { reason: 'content_filter' } } }]),
        { code: 'AGENT_RESPONSE_REFUSED' });
    const adapter = relay();
    adapter.client.fetch = async () => Response.json(limit);
    const json = await adapter.chat(task);
    assert.equal(json.truncated, true);
    assert.equal(json.requestInspection.requestCount, 1);
});

test('Responses retains complete tool arguments on truncation and clean EOF without a failure event', async () => {
    const limit = { type: 'response.incomplete', response: { ...response, status: 'incomplete', output: [call],
        incomplete_details: { reason: 'max_output_tokens' } } };
    for (const end of [[], [limit]]) {
        const result = await replay([...toolEvents, metadata, ...end]);
        assert.equal(result.completion, 'incomplete');
        assert.equal(result.toolCalls[0].arguments, call.arguments);
    }
});

test('Responses never switches instruction formats after an HTTP rejection', async () => {
    for (const [status, message] of [[400, 'unsupported output format'], [400, 'invalid input'],
        [400, 'Unknown parameter: tools'], [503, 'unsupported instructions'], [400, 'Unknown parameter: instructions'],
        [422, 'Unsupported role: developer']]) {
        const adapter = relay();
        const bodies = [];
        adapter.client.fetch = async (_url, init) => {
            bodies.push(JSON.parse(init.body));
            return Response.json({ error: { message } }, { status });
        };
        await assert.rejects(adapter.chat({ ...task, onStreamProgress() {} }), { status });
        assert.equal(bodies.length, 1, message);
        assert.equal(Object.hasOwn(bodies[0], 'instructions'), false);
    }
});

test('Responses sends one stable leading prompt across tool rounds, including an empty completion', async () => {
    const adapter = new OpenAIResponsesAdapter({ baseUrl: 'https://relay.invalid/v1', model: 'openai/gpt-6.3-astra', apiKey: 'test' });
    const bodies = [];
    const system = { role: 'system', content: task.systemPrompt };
    const messages = [system, { role: 'system', content: 'Delivery rules.' }, ...task.messages];
    const events = [complete(call), complete(message), { type: 'response.completed', response: { ...response, status: 'completed' } }];
    adapter.client.fetch = async (_url, init) => {
        bodies.push(JSON.parse(init.body));
        return eventStream([metadata, events[bodies.length - 1] ?? complete(message)]);
    };
    let dispatched = 0;
    for (let i = 0; i < events.length; i++) {
        const result = await adapter.chat({ ...task, messages, onStreamProgress() {}, onModelDispatch() { dispatched++; } });
        assert.equal(bodies.length, i + 1);
        assert.equal(dispatched, i + 1);
        assert.equal(Object.hasOwn(bodies[i], 'instructions'), false);
        assert.deepEqual(bodies[i].input[0], { role: 'developer', content: `${task.systemPrompt}\n\nDelivery rules.` });
        assert.equal(bodies[i].input[1].role, 'user');
        assert.deepEqual(result.requestInspection.request.body.input, bodies[i].input);
        assert.deepEqual(result.requestInspection.requests.map(attempt => attempt.reason), ['initial']);
        if (i === 0) {
            messages.push({ role: 'assistant', providerPayload: result.providerPayload },
                { role: 'tool', tool_call_id: call.call_id, content: 'tool result' });
        } else if (i === 1) {
            assert.deepEqual(bodies[i].input.slice(2), [call, { type: 'function_call_output', call_id: call.call_id, output: 'tool result' }]);
            messages.push({ role: 'assistant', content: result.text }, { role: 'user', content: 'continue' });
        } else {
            assert.equal(result.text, '');
            assert.equal(result.completion, 'complete');
        }
    }
    assert.equal(system.role, 'system');
    const empty = await replay([metadata]);
    assert.equal(empty.completion, 'incomplete');
});

test('Responses still rejects other events and reports only their type and sequence', async () => {
    await assert.rejects(replay([metadata, { type: 'response.unsupported', detail: 'private' }, complete(call)]), {
        code: 'OPENAI_RESPONSES_UNKNOWN_EVENT', message: 'Unhandled response stream event: response.unsupported (sequence_number=2)',
    });
});
