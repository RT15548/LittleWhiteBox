import assert from 'node:assert/strict';
import test from 'node:test';
import { createEbookHistoryCompactionController } from '../app-src/history-compaction.js';

// Lost writing history / failed requests: only save a shorter history that fits the selected model.
function book(weights, saveOk = true) {
    const state = { messages: weights.map((tokens, index) => ({ role: 'user', content: String(index), tokens })) };
    const saves = [];
    const controller = createEbookHistoryCompactionController({
        state,
        countTokens: ({ messages }) => ({ tokens: messages.reduce((total, m) => total + m.tokens, 0) }),
        persistConversation() {
            if (!saveOk) return { ok: false, error: 'write failed' };
            saves.push(structuredClone(state.messages));
            return { ok: true };
        },
    });
    return { state, saves, run: contextWindow => controller.ensureContextBudget(
        { contextWindow, maxTokens: 8000 }, undefined, history => history, [],
    ) };
}

test('large windows retain earlier work; small windows account for output before saving a replay', async () => {
    const large = book([80000, 50000, 30000]);
    assert.equal((await large.run(1000000)).messages.length, 3);
    assert.equal(large.saves.length, 0);
    const small = book([10000, 30000, 30000]);
    const replay = await small.run(64000);
    assert.deepEqual(replay.messages.map(m => m.content), ['2']);
    assert.deepEqual(small.saves, [replay.messages]);
});

test('an oversized last turn or failed save stops dispatch without losing earlier turns', async () => {
    for (const h of [book([20000, 10000, 70000]), book([30000, 30000, 10000], false)]) {
        const original = structuredClone(h.state.messages);
        await assert.rejects(h.run(64000));
        assert.deepEqual(h.state.messages, original);
        assert.equal(h.saves.length, 0);
    }
});
