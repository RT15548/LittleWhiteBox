import assert from 'node:assert/strict';
import test from 'node:test';
import { projectModelHistory } from '../app-src/state/message-history.js';
import { buildProviderMessagesFromHistory } from '../../agent-core/runtime/protocol.js';
import { createAgentAdapter } from '../../agent-core/provider-config.js';

// A partial batch must retain its genuine receipt and close only the missing call
// before the next user message, including after reopening (invalid request / repeated work).
function transcript() {
    const parts = ['one', 'two'].map((key, i) => ({
        ...(!i && { thoughtSignature: 'original-signature' }), functionCall: { name: 'Read', args: { key } },
    }));
    return [{ role: 'user', content: 'read both' }, {
        role: 'assistant', content: '', providerPayload: { googleContent: { role: 'model', parts } },
        toolCalls: parts.map(({ functionCall: c }) => ({ id: c.args.key, providerId: '', name: c.name, arguments: JSON.stringify(c.args) })),
    }, { role: 'tool', toolCallId: 'one', toolName: 'Read', content: '{"found":42}' },
    { role: 'user', content: 'another question' }];
}
const replay = saved => buildProviderMessagesFromHistory(projectModelHistory(saved));
const adapter = provider => createAgentAdapter({ provider, apiKey: 'offline', model: 'offline-model', baseUrl: 'https://offline.invalid', vertex: { authMode: 'relay' } });

for (const provider of ['google', 'google-vertex']) {
    test(provider + ' sends one signed batch followed by both matching results and the new question', async t => {
        const saved = transcript(), native = saved[1].providerPayload.googleContent;
        let body;
        t.mock.method(globalThis, 'fetch', async (url, init) => {
            const request = new Request(url, init);
            assert.equal(new URL(request.url).hostname, 'offline.invalid');
            body = await request.json();
            return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: 'ok' }] }, finishReason: 'STOP' }] });
        });
        await adapter(provider).chat({ messages: replay(saved) });
        assert.deepEqual(body.contents.map(c => c.role), ['user', 'model', 'user', 'user']);
        assert.deepEqual(body.contents[1], native);
        const results = body.contents[2].parts.map(p => p.functionResponse);
        assert.deepEqual(results.map(r => [r.name, r.id]), [['Read', undefined], ['Read', undefined]]);
        assert.deepEqual(results[0].response, { found: 42 });
        assert.equal(results[1].response.status, 'unconfirmed');
        assert.deepEqual(body.contents.at(-1).parts, [{ text: saved.at(-1).content }]);
    });
}

test('OpenAI and Anthropic encode the missing result with its original call ID', () => {
    const task = { messages: replay(transcript()) };
    const chat = adapter('openai-compatible').buildRequestBody(task).messages;
    const responses = adapter('openai-responses').buildRequestBody(task).input;
    const claude = adapter('anthropic').buildRequestBody(task).messages.flatMap(m => m.content);
    for (const rows of [
        chat.filter(r => r.role === 'tool').map(r => [r.tool_call_id, r.content]),
        responses.filter(r => r.type === 'function_call_output').map(r => [r.call_id, r.output]),
        claude.filter(r => r.type === 'tool_result').map(r => [r.tool_use_id, r.content]),
    ]) {
        assert.deepEqual(rows.map(([id]) => id), ['one', 'two']);
        assert.deepEqual(JSON.parse(rows[0][1]), { found: 42 });
        assert.equal(JSON.parse(rows[1][1]).status, 'unconfirmed');
    }
});

test('reused IDs in a later completed batch cannot supply a receipt for an earlier interruption', () => {
    const saved = transcript(), later = transcript().slice(1, 3);
    later.push({ role: 'tool', toolName: 'Read', toolCallId: 'two', content: '{"found":43}' });
    const rows = replay([...saved, ...later]).filter(m => m.role === 'tool');
    assert.deepEqual(rows.map(m => m.tool_call_id), ['one', 'two', 'one', 'two']);
    assert.equal(JSON.parse(rows[1].content).status, 'unconfirmed');
    assert.equal(rows.at(-1).content, later.at(-1).content);
});
