import assert from 'node:assert/strict';
import test from 'node:test';
import { entry } from './helpers/story-summary-entry.js';

// A swipe still has the answer being replaced at the end of chat while the
// host builds a prompt without it. The memory must land after the same floor
// as in the original request, so the swiped prompt matches the original.
function prepare(chatLength, reusedMemory = null) {
    const chat = Array.from({ length: chatLength }, (_, i) => ({ mes: `floor ${i}`, is_user: i % 2 === 1 }));
    return entry(['prepareMemoryPrompt'], {
        performance, MODULE_ID: 'test', xbLog: { info() {}, warn() {} }, MIN_INJECTION_DEPTH: 2,
        getContext: () => ({ chat, chatId: 'depth-chat' }),
        createRecallDiagnostics: () => ({}),
        recallReuse: { prepare: () => ({ ticket: null, memory: reusedMemory }) },
        getVectorConfig: () => ({ enabled: false }),
        getPublishedSummaryStore: () => ({ lastSummarizedMesId: 3, json: {} }),
        buildNonVectorPromptText: () => 'memory',
        getSummaryPanelConfig: () => ({}),
        ROLE_MAP: {}, extension_prompt_roles: { SYSTEM: 0 },
    }).prepareMemoryPrompt;
}

test('swipe injects memory at the same depth as the request it replaces', async () => {
    // floors 0-3 summarized, 4-5 not; the original answer is floor 6
    const original = await prepare(6)('normal');
    const swiped = await prepare(7)('swipe');
    assert.equal(original.depth, 2);
    assert.equal(swiped.depth, original.depth);
});

test('reused memory on swipe keeps the original depth', async () => {
    const memory = { text: 'memory', boundary: 3, role: 0 };
    const original = await prepare(7, memory)('normal');
    const swiped = await prepare(8, memory)('swipe');
    assert.equal(swiped.depth, original.depth);
});
