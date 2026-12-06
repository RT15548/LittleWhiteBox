import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTokenCounterPayload, estimateConversationTokens, estimateMessageTokenCosts } from '../runtime/context-tokens.js';

// Acceptance: packet boundaries cannot bring forward compaction. Replayed thoughts,
// signatures, calls and results must still contribute to the budget, exactly once.
for (const provider of ['google', 'google-vertex']) {
    test(`${provider} budgets the same material equally across stream packet boundaries`, () => {
        const config = { provider };
        const texts = Array(64).fill('One paragraph. ');
        const signature = 'signed-tool-fixture';
        const call = { functionCall: { name: 'lookup', args: { query: 'query-fixture' } }, thoughtSignature: signature };
        const packed = [{ role: 'model', parts: [{ thought: true, text: 'think twice' }, { text: texts.join('') }, call] }];
        const split = [{ thought: true, text: 'think ' }, { thought: true, text: 'twice' },
            ...texts.map(text => ({ text })), call].map(part => ({ role: 'model', parts: [part] }));
        const messages = contents => [{ role: 'user', content: 'question' },
            { role: 'assistant', content: 'already counted in native history', providerPayload: {
                googleContents: contents, googleContent: contents.at(-1),
            } },
            { role: 'tool', tool_call_id: 'result-id', content: 'result-fixture' }];
        const budget = m => estimateConversationTokens({ messages: m, providerConfig: config });
        assert.equal(budget(messages(split)), budget(messages(packed)));
        assert.deepEqual(estimateMessageTokenCosts(messages(split), [], config), estimateMessageTokenCosts(messages(packed), [], config));
        const projected = JSON.stringify(buildTokenCounterPayload(messages(split), [], config));
        for (const item of [texts.join(''), 'think twice', 'lookup', 'query-fixture', signature, 'result-fixture']) {
            assert.equal(projected.split(item).length, 2, item);
        }
        assert.ok(!projected.includes('already counted'));
    });
}
