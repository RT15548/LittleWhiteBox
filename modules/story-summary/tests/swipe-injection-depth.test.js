import assert from 'node:assert/strict';
import test from 'node:test';
import { entry } from './helpers/story-summary-entry.js';
import { captureMemoryPlacement, createMemoryInjection } from '../generate/injection-placement.js';

// A swipe still has the answer being replaced at the end of chat while the
// host builds a prompt without it. The memory must land after the same floor
// as in the original request, so the swiped prompt matches the original.
function prepare(chat, reusedMemory = null) {
    const storySummary = { lastSummarizedMesId: 3, json: {} };
    return entry(['prepareMemoryPrompt'], {
        performance, MODULE_ID: 'test', xbLog: { info() {}, warn() {} },
        getContext: () => ({ chat, chatId: 'depth-chat' }),
        createRecallDiagnostics: () => ({}),
        recallReuse: { prepare: () => ({ ticket: null, memory: reusedMemory }) },
        getVectorConfig: () => ({ enabled: false }),
        messageSources: { isLoaded: () => true, captureRead: () => () => true, movedFloors: () => [] },
        getSummaryStore: () => storySummary,
        getPublishedSummaryMemory: () => ({ storySummary, stateAtoms: [], l0Index: { byFloor: {} } }),
        getAllChunks: async () => [],
        readMemorySources: ({ store }) => ({ store }),
        buildNonVectorPromptText: () => 'memory',
        getSummaryPanelConfig: () => ({}),
        ROLE_MAP: {}, extension_prompt_roles: { SYSTEM: 0 },
    }).prepareMemoryPrompt;
}

test('a missing first vector does not suppress confirmed anchors in an unsummarized chat', async () => {
    const chat = Array.from({ length: 6 }, () => ({ mes: 'message' }));
    const store = {}, atoms = [{ floor: 4, atomId: 'known' }];
    const prepared = await entry(['prepareMemoryPrompt'], {
        performance, MODULE_ID: 'test', xbLog: { info() {} }, getContext: () => ({ chat, chatId: 'gap' }),
        createRecallDiagnostics: () => ({}), recallReuse: { prepare: () => ({}) },
        getVectorConfig: () => ({ enabled: true }), getMeta: async () => ({ lastChunkFloor: -1 }),
        messageSources: { isLoaded: () => true, captureRead: () => () => true, movedFloors: () => [] },
        getSummaryStore: () => store, getPublishedSummaryMemory: () => ({ storySummary: store, stateAtoms: atoms }),
        readMemorySources: () => ({ store, atoms }), isTokenizerReady: () => true, ensureHideOwnership: async () => {},
        buildVectorPromptText: (_flag, options) => ({ text: options.sourceRead.atoms[0].atomId }),
        getSummaryPanelConfig: () => ({}), ROLE_MAP: {}, extension_prompt_roles: { SYSTEM: 0 },
    }).prepareMemoryPrompt('normal');
    assert.equal(prepared.text, 'known'); assert.equal(prepared.boundary, 4);
});

// The host's index is the ordinal after filtering, not the original floor.
// Duplicate prose deliberately prevents using message text as identity.
function published({ chat, included, type, api = 'openai', prefill = false, tools = false, reused, max = 10000 }) {
    const context = { chat, mainApi: api, chatCompletionSettings: { continue_prefill: prefill },
        isToolCallingSupported: () => tools };
    const projected = included.map((floor, index) => ({ ...chat[floor], floor, index }));
    if (type === 'swipe') projected.pop();
    const depthAt = captureMemoryPlacement(context, projected, type, max, { floorOf: message => message.floor });
    return prepare(chat, reused)(type).then(result => ({
        projected, memory: createMemoryInjection(result, 1, depthAt),
    }));
}

test('fresh and reused memory land after the same visible summary boundary for normal, regenerate and swipe', async () => {
    const chat = Array.from({ length: 9 }, () => ({ mes: 'same' }));
    chat[0].is_system = chat[5].is_system = true;
    const included = [1, 2, 3, 4, 6, 7];
    for (const reused of [null, { text: 'memory', boundary: 3, role: 0 }]) {
        for (const type of ['normal', 'regenerate', 'swipe']) {
            const { projected, memory } = await published(type === 'swipe'
                ? { chat, included: [...included, 8], type, reused }
                : { chat: chat.slice(0, -1), included, type, reused });
            assert.equal(projected.at(-memory.depth - 1).floor, 3);
        }
    }
});

test('continuation keeps its boundary with and without prefill, including a tool floor and a later interceptor removal', async () => {
    for (const api of ['openai', 'textgenerationwebui']) {
        for (const prefill of [true, false]) {
            const chat = Array.from({ length: 12 }, () => ({ mes: 'same' }));
            chat[0].is_system = chat[2].is_system = chat[6].is_system = true;
            chat[2].extra = { tool_invocations: [] };
            const { projected, memory } = await published({ chat, included: [1, 2, 3, 4, 5, 7, 8, 9, 10, 11],
                type: 'continue', api, prefill, tools: true });
            const inspectedDepth = memory.depth;
            projected.splice(4, 1); // A later native interceptor removes an unsummarized message.
            const input = projected.slice();
            if (api === 'openai' && prefill) input.pop();
            if (api !== 'openai') projected.reverse(); // Native text assembly reverses in place.
            assert.equal(input.at(-memory.depth - 1).floor, 3);
            assert.equal(memory.depth, inspectedDepth - 1);
        }
    }
});

test('short history retains the two-message gap; a deep boundary still injects at the host limit', async () => {
    const chat = Array.from({ length: 8 }, () => ({ mes: 'same' }));
    const short = await published({ chat: chat.slice(0, 5), included: [0, 1, 2, 3, 4], type: 'normal' });
    const capped = await published({ chat, included: [0, 1, 2, 3, 4, 5, 6, 7], type: 'normal', max: 3 });
    assert.equal(short.memory.depth, 2);
    assert.equal(capped.memory.depth, 3);
});

// Acceptance: host assembly must retain the summary boundary across visibility
// changes and interceptor edits. Wrong placement silently changes model context.
test('a hide after the host copied its messages cannot change this request boundary', () => {
    const chat = Array.from({ length: 12 }, (_, floor) => ({ mes: 'same', floor }));
    const projected = chat.map((message, index) => ({ ...message, index }));
    chat[2].is_system = true;
    const context = { chat, mainApi: 'openai', chatCompletionSettings: {}, isToolCallingSupported: () => false };
    const placement = captureMemoryPlacement(context, projected, 'normal', 10000, { floorOf: message => message.floor });
    const memory = createMemoryInjection({ boundary: 5, text: 'memory', role: 0 }, 1, placement);
    assert.equal(projected.at(-memory.depth - 1).floor, 5);
});

test('temporary interceptor messages count by position, including equal-length replacements', () => {
    for (const replacement of [false, true]) {
        const chat = Array.from({ length: 12 }, (_, floor) => ({ mes: 'same', floor }));
        const projected = chat.map((message, index) => ({ ...message, index }));
        const context = { chat, mainApi: 'openai', chatCompletionSettings: {}, isToolCallingSupported: () => false };
        const placement = captureMemoryPlacement(context, projected, 'normal', 10000, { floorOf: message => message.floor });
        const memory = createMemoryInjection({ boundary: 5, text: 'memory', role: 0 }, 1, placement);
        assert.equal(memory.depth, 6); // Another extension may inspect it first.
        if (replacement) projected.splice(1, 1);
        projected.splice(8, 0, { mes: 'temporary' });
        assert.equal(projected.at(-memory.depth - 1).floor, 5);
    }
});
