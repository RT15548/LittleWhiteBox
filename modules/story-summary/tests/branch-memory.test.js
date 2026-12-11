import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initializeBranchMemory } from '../data/branch-memory.js';
import { buildSummaryUndo } from '../data/summary-undo.js';

const ext = metadata => metadata.extensions.LittleWhiteBox;
test('opening an existing alternate-swipe branch preserves its own paid tip', async t => {
    const swipes = ['parent reply', 'child reply'];
    const messages = [{ mes: 'question' }, { mes: swipes[0], swipes, swipe_id: 0, extra: { branches: ['child'] } }];
    const snapshot = id => ({ extensions: { LittleWhiteBox: { storySummary: { json: { events: [{ id }] }, lastSummarizedMesId: 1 },
        stateAtoms: [{ atomId: 'atom-1-0', floor: 1, semantic: id }], l0Index: { byFloor: { 1: { floor: 1 } } } } } });
    const meta = { main_chat: 'parent', ...snapshot('child-only') };
    const chat = [messages[0], { mes: swipes[1], swipe_id: 1, swipes }];
    const ctx = { chatId: 'child', hostChatId: 'child', characterId: 0, characters: [{ avatar: 'fixture.png' }],
        chat, chatMetadata: meta, getRequestHeaders: () => ({}) };
    t.mock.method(globalThis, 'fetch', async () => Response.json([{ chat_metadata: meta }, ...chat]));
    await initializeBranchMemory(ctx, { messages, metadata: snapshot('parent-only') }, () => ctx);
    assert.equal(ext(meta).storySummary.branchParent, 'parent');
    assert.deepEqual(ext(meta).storySummary.json.events, [{ id: 'child-only' }]);
    assert.equal(ext(meta).stateAtoms[0].semantic, 'child-only');
});

// A checkpoint's saved prefix must survive the parent's next summary and a child reopen.
test('an advanced parent cannot inject its later events into a growing checkpoint', async t => {
    const messages = Array.from({ length: 7 }, (_, i) => ({ mes: 'parent ' + i, send_date: String(i) }));
    messages[2].extra = { bookmark_link: 'child' };
    const prefix = { events: [{ id: 'common' }] }, future = { events: [...prefix.events, { id: 'parent-future' }] };
    const meta = { main_chat: 'parent', extensions: { LittleWhiteBox: { storySummary: {
        json: future, lastSummarizedMesId: 4, summaryHistory: [{ endMesId: 1 }, { format: 2, kind: 'batch', previousEndMesId: 1,
            endMesId: 4, undo: buildSummaryUndo(prefix, future) }],
    } } } };
    const saved = structuredClone([{ chat_metadata: meta }, ...messages.slice(0, 3)]);
    const parent = { messages, metadata: structuredClone(meta) };
    ext(parent.metadata).storySummary.json.events.push({ id: 'parent-later' });
    const ctx = { chatId: 'child', hostChatId: 'child', characterId: 0, characters: [{ avatar: 'fixture.png' }],
        chatMetadata: meta, chat: structuredClone(saved.slice(1)), getRequestHeaders: () => ({}) };
    t.mock.method(globalThis, 'fetch', async () => Response.json(saved));
    await initializeBranchMemory(ctx, parent, () => ctx);
    assert.deepEqual(ext(meta).storySummary.json.events, prefix.events);
    assert.equal(ext(meta).storySummary.lastSummarizedMesId, 1);
    ctx.chat.push(...messages.slice(3).map(m => ({ ...m, mes: 'child ' + m.send_date })));
    ext(meta).storySummary.json.events.push({ id: 'child-only' });
    ctx.chatMetadata = structuredClone(meta);
    await initializeBranchMemory(ctx, parent, () => ctx);
    assert.deepEqual(ext(ctx.chatMetadata).storySummary.json.events.map(e => e.id), ['common', 'child-only']);
    assert.deepEqual(ext(parent.metadata).storySummary.json.events.map(e => e.id), ['common', 'parent-future', 'parent-later']);
});
for (const partial of [true, false]) test('a fork only inherits the parent through its marked message; partial load: ' + partial, async t => {
    const chat = Array.from({ length: 6 }, (_, i) => ({ mes: 'same text', send_date: String(i) }));
    chat[2].extra = { branches: ['child'] };
    const memory = { storySummary: { json: { events: [{ id: 'parent-only' }] }, lastSummarizedMesId: 5, summaryHistory: [] },
        stateAtoms: [{ floor: 1, atomId: 'kept' }, { floor: 4, atomId: 'future' }],
        l0Index: { version: 1, byFloor: { 1: { floor: 1 }, 4: { floor: 4 } } } };
    const parent = { messages: chat, metadata: { extensions: { LittleWhiteBox: memory } } };
    // Old group hosts can share exactly this object until the first save.
    const meta = { main_chat: 'parent', extensions: parent.metadata.extensions };
    const file = structuredClone([{ chat_metadata: meta }, ...chat.slice(0, 3)]);
    const ctx = { hostChatId: 'child', chatId: 'scoped-child', groupId: 'group', chatMetadata: meta,
        chat: file.slice(1, partial ? 2 : undefined), getRequestHeaders: () => ({}) };
    let reads = 0;
    t.mock.method(globalThis, 'fetch', async () => { reads++; return Response.json(file); });
    await initializeBranchMemory(ctx, parent, () => ctx);
    if (partial) {
        assert.deepEqual(ext(meta), memory);
        ctx.chat = file.slice(1);
        await initializeBranchMemory(ctx, parent, () => ctx);
    }
    assert.equal(ext(meta).storySummary.json, null);
    assert.deepEqual(ext(meta).stateAtoms, [memory.stateAtoms[0]]);
    assert.deepEqual(Object.keys(ext(meta).l0Index.byFloor), ['1']);
    assert.equal(ext(parent.metadata).storySummary.json.events.length, 1);
    ctx.chat.push(...structuredClone(chat.slice(3)));
    ext(meta).stateAtoms.push({ floor: 4, atomId: 'new-story' });
    ctx.chatMetadata = structuredClone(meta);
    const before = reads;
    await initializeBranchMemory(ctx, parent, () => ctx);
    assert.equal(reads, before);
    assert.deepEqual(ext(ctx.chatMetadata).stateAtoms.map(a => a.atomId), ['kept', 'new-story']);
});
