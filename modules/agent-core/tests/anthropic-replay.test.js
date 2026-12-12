import assert from 'node:assert/strict';
import test from 'node:test';
import { AnthropicAdapter, buildAnthropicMessages } from '../adapters/anthropic.js';
import { buildProviderAssistantToolCallMessage, buildProviderToolResultMessage } from '../runtime/protocol.js';

const tool = (id, input = {}) => ({ type: 'tool_use', id, name: 'Read', input });
const signed = signature => ({ type: 'thinking', thinking: '', signature });
const failed = '{"ok":false,"error":"missing"}';
const complete = '{"ok":true,"content":"OK"}';
const result = (id, content) => buildProviderToolResultMessage({ toolCallId: id, content });

// A missing thinking block rejects the whole update; altering a native block breaks replay.
test('DeepSeek Anthropic supplies intent only for caller-built tool history and preserves signed continuations', () => {
    const adapter = new AnthropicAdapter({ model: 'relay/deepseek-v4-pro', apiKey: 'fixture' });
    const native = [{ type: 'thinking', thinking: 'original', signature: 'signed' }, tool('b')];
    const built = { role: 'assistant', content: 'Read the guide.', tool_calls: [
        { id: 'a', function: { name: 'Read', arguments: '{}' } },
    ] };
    const messages = [built, result('a', complete),
        { role: 'assistant', providerPayload: { anthropicContent: native, anthropicReplayVersion: 1 } }, result('b', complete)];
    const original = structuredClone(messages);
    const tools = [{ function: { name: 'Read', parameters: { type: 'object' } } }];
    const plain = [{ type: 'text', text: built.content }, tool('a')];
    for (const mode of ['inherit', 'on', 'off']) {
        const body = adapter.buildRequestBody({ messages, tools, reasoning: { mode, effort: 'high' } });
        assert.deepEqual(body.messages[0].content, mode === 'off' ? plain : [
            { type: 'thinking', thinking: built.content }, ...plain,
        ]);
        assert.deepEqual(body.messages[2].content, native);
        for (const [choice, forced] of [['required', { type: 'any' }], ['Read', { type: 'tool', name: 'Read' }]]) {
            const request = adapter.buildRequestBody({ messages, tools, reasoning: { mode, effort: 'high' }, toolChoice: choice });
            assert.deepEqual(request.tool_choice, mode === 'off' ? forced : { type: 'auto' });
            assert.deepEqual(request.tools, body.tools);
        }
        assert.deepEqual(adapter.buildRequestBody({ messages, tools, reasoning: { mode }, toolChoice: 'none' }).tool_choice, { type: 'none' });
    }
    assert.deepEqual(adapter.buildRequestBody({ messages }).messages[0].content, plain);
    const claude = new AnthropicAdapter({ model: 'claude-sonnet-4-6', apiKey: 'fixture' });
    assert.deepEqual(claude.buildRequestBody({ messages, tools }).messages[0].content, plain);
    assert.deepEqual(messages, original);
    assert.throws(() => adapter.buildRequestBody({ messages: [{ ...built, content: '' }], tools }),
        { code: 'AGENT_TOOL_HISTORY_REASONING_MISSING' });
});

// A reordered signed block or a mismatched result can make the next request fail.
test('Claude replays the saved native turn in wire order and marks only failed tool results', async t => {
    t.mock.method(console, 'info', () => {});
    const adapter = new AnthropicAdapter({ model: 'offline', apiKey: 'fixture', baseUrl: 'https://fixture.invalid' });
    const content = [signed('original'), tool('a'), { type: 'text', text: 'between' },
        { type: 'redacted_thinking', data: 'opaque' }, tool('b'), tool('c')];
    const sent = [];
    adapter.client = adapter.client.withOptions({ fetch: async (_url, init) => {
        sent.push(JSON.parse(init.body));
        return Response.json({ id: 'fixture', type: 'message', role: 'assistant',
            stop_reason: sent.length === 1 ? 'tool_use' : 'end_turn',
            content: sent.length === 1 ? content : [signed('continuation'), { type: 'text', text: 'OK' }] });
    } });
    const user = { role: 'user', content: 'Read these.' };
    const reply = await adapter.chat({ messages: [user] });
    const assistant = buildProviderAssistantToolCallMessage(reply, reply.toolCalls);
    // Same provider reply after saving/reopening, with caller-maintained tool state.
    const history = JSON.parse(JSON.stringify([user, assistant, result('a', failed), result('b', complete), result('c', 'plain text')]));
    const continuation = await adapter.chat({ messages: history });
    assert.deepEqual(sent[1].messages[1].content, content);
    assert.deepEqual(sent[1].messages[2].content, [
        { type: 'tool_result', tool_use_id: 'a', content: failed, is_error: true },
        { type: 'tool_result', tool_use_id: 'b', content: complete },
        { type: 'tool_result', tool_use_id: 'c', content: 'plain text' },
    ]);
    const reopened = JSON.parse(JSON.stringify([...history,
        buildProviderAssistantToolCallMessage(continuation), { role: 'user', content: 'Next.' }]));
    await adapter.chat({ messages: reopened });
    assert.deepEqual(sent[2].messages.slice(0, sent[1].messages.length), sent[1].messages);
});

// Upgrade must not change bytes another saved thinking signature depends on.
test('Claude keeps the already-sent prefix of an older signed chat and upgrades its continuation', () => {
    const older = {
        role: 'assistant',
        tool_calls: [{ id: 'a', function: { name: 'Read', arguments: '{"path":"actual"}' } }],
        providerPayload: { anthropicContent: [signed('old'), tool('a'), { type: 'text', text: 'after' }] },
    };
    const last = {
        role: 'assistant',
        tool_calls: [{ id: 'b', function: { name: 'Read', arguments: '{}' } }],
        providerPayload: { anthropicContent: [signed('bound-to-old-prefix'), tool('b'), { type: 'text', text: 'after' }] },
    };
    const saved = JSON.parse(JSON.stringify([older, result('a', failed), last, result('b', failed)]));
    const before = structuredClone(saved);
    const next = buildAnthropicMessages(saved);
    assert.deepEqual(next[0].content, [signed('old'), { type: 'text', text: 'after' }, tool('a', { path: 'actual' })]);
    assert.deepEqual(next[1].content, [{ type: 'tool_result', tool_use_id: 'a', content: failed }]);
    assert.deepEqual(next[2].content, last.providerPayload.anthropicContent);
    assert.deepEqual(next[3].content, [{ type: 'tool_result', tool_use_id: 'b', content: failed, is_error: true }]);
    assert.deepEqual(saved, before);
});
