import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequestFloorTracker } from '../generate/request-floors.js';
import { captureMemoryPlacement, createMemoryInjection } from '../generate/injection-placement.js';
import { getRecallPrefetchStartAction } from '../generate/recall-prefetch.js';
import { entry } from './helpers/story-summary-entry.js';

// Acceptance: identity must survive host copying without changing saved chat;
// cancellation, replacement and quiet previews must not contaminate another run.
// Failure costs: wrong model context, leaked runtime state into user data.
test('source IDs survive spread copies and structural refresh but never JSON or source cleanup', () => {
    const tracker = createRequestFloorTracker();
    const context = { chatId: 'chat', chat: Array.from({ length: 6 }, () => ({ mes: 'duplicate' })) };
    tracker.begin(context);
    context.chat.shift();
    context.chat.push({ mes: 'new user' });
    tracker.refresh(context);
    const saved = JSON.stringify(context.chat);
    const copies = context.chat.map(message => ({ ...message }));
    const floorOf = tracker.take();
    assert.deepEqual(copies.map(floorOf), [0, 1, 2, 3, 4, 5]);
    assert.equal(JSON.stringify(context.chat), saved);
    assert.deepEqual(JSON.parse(saved), context.chat);
    assert(context.chat.every(message => Object.getOwnPropertySymbols(message).length === 0));
    assert(copies.every(message => Object.getOwnPropertySymbols(structuredClone(message)).length === 0));
});

test('abort and supersession clean only their own source markers', () => {
    const tracker = createRequestFloorTracker();
    const first = { chatId: 'one', chat: [{ mes: 'first' }] };
    const second = { chatId: 'two', chat: [{ mes: 'second' }] };
    const old = new AbortController();
    tracker.begin(first, old.signal);
    const next = new AbortController();
    tracker.begin(second, next.signal);
    old.abort();
    assert.equal(Object.getOwnPropertySymbols(first.chat[0]).length, 0);
    assert.equal(Object.getOwnPropertySymbols(second.chat[0]).length, 1);
    next.abort();
    assert.equal(Object.getOwnPropertySymbols(second.chat[0]).length, 0);
});

test('quiet and dry-run events preserve the foreground source IDs; disabled generation adds none', () => {
    const tracker = createRequestFloorTracker();
    const context = { chatId: 'chat', chat: [{ mes: 'same' }] };
    let enabled = true;
    const host = entry(['handleGenerationAfterCommands'], {
        requestFloors: tracker, messageSources: { beginGeneration() {} }, getContext: () => context, getRecallPrefetchStartAction,
        cancelActiveRecall: () => tracker.clear(), recallSourceSignal: null,
        isStorySummaryEnabledForCurrentChat: () => enabled, getVectorConfig: () => ({ enabled: false }),
    });
    host.handleGenerationAfterCommands('normal', {}, false);
    const key = Object.getOwnPropertySymbols(context.chat[0])[0];
    host.handleGenerationAfterCommands('quiet', {}, false);
    host.handleGenerationAfterCommands('normal', {}, true);
    assert.equal(Object.getOwnPropertySymbols(context.chat[0])[0], key);
    const floorOf = tracker.take();
    assert.equal(floorOf({ [key]: 4 }), 4);
    enabled = false;
    host.handleGenerationAfterCommands('normal', {}, false);
    assert.equal(Object.getOwnPropertySymbols(context.chat[0]).length, 0);
});

test('text request cleanup restores its array method without touching the source or recomputing a cancelled prompt', () => {
    const chat = Array.from({ length: 10 }, (_, floor) => ({ floor }));
    const originalReverse = chat.reverse;
    const placement = captureMemoryPlacement({ mainApi: 'textgenerationwebui' }, chat, 'normal', 10000, { floorOf: message => message.floor });
    const memory = createMemoryInjection({ boundary: 3, text: 'memory' }, 1, placement);
    const originalDepth = memory.depth;
    chat.splice(5, 1);
    memory.dispose();
    assert.equal(chat.reverse, originalReverse);
    assert.equal(memory.depth, originalDepth);
    assert.equal(Object.hasOwn(chat, 'reverse'), false);
});
