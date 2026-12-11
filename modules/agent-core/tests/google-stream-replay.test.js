import assert from 'node:assert/strict';
import test from 'node:test';
import { GoogleAdapter } from '../adapters/google.js';
import { buildProviderAssistantToolCallMessage, buildProviderToolResultMessage } from '../runtime/protocol.js';

// A finish-only chunk makes the SDK discard the turn. Both the immediate
// tool continuation and a reopened chat must send the same signed calls.
test('Gemini live continuation and saved replay retain streamed calls when the SDK discards a turn', async t => {
    const adapter = new GoogleAdapter({ model: 'gemini-fixture', apiKey: 'offline', baseUrl: 'https://fixture.invalid' });
    const call = (id, args) => ({ functionCall: { id, name: 'Read', args } });
    const first = { ...call('a', { path: 'one' }), thoughtSignature: 'signed-a' };
    const signedText = { text: '', thoughtSignature: 'signed-empty' };
    const middle = { text: 'between' };
    const second = call('b', { path: 'two' });
    const chunks = [[first], [signedText, middle], [second], [call('a', { mode: 'all' })]];
    async function* stream() {
        for (const parts of chunks) yield { candidates: [{ content: { role: 'model', parts } }] };
        yield { candidates: [{ finishReason: 'STOP' }] };
    }
    t.mock.method(adapter.client.models, 'generateContentStream', async () => stream());
    let live;
    t.mock.method(adapter.client.models, 'generateContent', async request => {
        live = request.contents;
        return { candidates: [{ content: { role: 'model', parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] };
    });
    const earlier = [{ role: 'user', content: 'Hello.' }, { role: 'assistant', content: 'Hello!' }];
    const user = { role: 'user', content: 'Read these.' };
    const reply = await adapter.chat({ messages: [...earlier, user], onStreamProgress() {} });
    await adapter.chat({ toolResponses: reply.toolCalls.map(({ id, name }) => ({ id, name, response: { ok: true } })) });
    const history = JSON.parse(JSON.stringify([...earlier, user, buildProviderAssistantToolCallMessage(reply, reply.toolCalls),
        ...reply.toolCalls.map(item => buildProviderToolResultMessage({ toolCallId: item.id, content: '{"ok":true}' }))]));
    const replay = adapter.buildChatPayload({ messages: history });
    assert.deepEqual(replay.createPayload.history.at(-1).parts, [
        { ...call('a', { path: 'one', mode: 'all' }), thoughtSignature: first.thoughtSignature },
        signedText, middle, second,
    ]);
    assert.deepEqual(replay.sendPayload.message.map(part => part.functionResponse.id), ['a', 'b']);
    assert.deepEqual(live, [...replay.createPayload.history, { role: 'user', parts: replay.sendPayload.message }]);
});
