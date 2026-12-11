import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMessageSourceTracker } from '../data/message-sources.js';
import { readMemorySources } from '../data/source-read.js';
import { observeDelname } from '../data/delname.js';

function fixture() {
    const context = { chatId: 'shared', characterId: 0, chatMetadata: {},
        chat: Array.from({ length: 6 }, (_, i) => ({ mes: 'same words', is_user: i % 2 === 0 })) };
    const tracker = createMessageSourceTracker(); tracker.reset(context);
    return { context, tracker };
}

test('moving the first message keeps unaffected recall available and later deletion uses the new order', () => {
    const { context, tracker } = fixture();
    const chat = context.chat;
    [chat[0], chat[1]] = [chat[1], chat[0]];
    chat.push({ mes: 'new reply' });
    const swap = tracker.retain(context, { kind: 'move', floor: 1 }).newest;
    assert.deepEqual(swap.swap, [0, 1]);
    assert.equal(tracker.isLoaded(context), true);
    const view = readMemorySources({ chat, store: { sourceOperations: [swap] }, atoms: [{ floor: 1 }, { floor: 5 }] });
    assert.deepEqual(view.atoms, [{ floor: 5 }]);
    assert.equal(view.allowsChunk('c-1-0'), false);
    assert.equal(view.allowsChunk('c-5-0'), true);
    chat.pop();
    assert.deepEqual(tracker.retain(context, { kind: 'delete', remaining: 6 }).newest.move.removed, [6]);
});

for (const persisted of [false, true]) test('delname accepts only the reloaded survivors: ' + persisted, async () => {
    const { context, tracker } = fixture();
    const old = structuredClone(context.chat);
    async function command() {
        context.chat.splice(2, 1);
        await Promise.resolve();
        context.chat = structuredClone(persisted ? context.chat : old);
        tracker.switchChat(context);
        return 'native return';
    }
    const cmd = { callback: command };
    const stop = observeDelname(cmd, () => tracker.watchCommandDelete(context), () => context,
        commandMove => tracker.retain(context, { kind: 'command-delete', commandMove }));
    assert.equal(await cmd.callback(), 'native return');
    assert.deepEqual(tracker.inspect(context)?.newest.move.removed, persisted ? [2] : undefined);
    stop(); assert.equal(cmd.callback, command);
});

// Consent to remove data comes only from matching native evidence. Losing
// the old observations on a reload, append, edit or render must cost nothing.
for (const remaining of [0, 1, 5]) test('partial reload cannot authorize deletion: ' + remaining, () => {
    const { context, tracker } = fixture();
    context.chat = structuredClone(context.chat.slice(0, remaining));
    assert.equal(tracker.retain(context), null);
    assert.equal(tracker.retain(context, { kind: 'delete', remaining, reloading: true }), null);
    if (remaining) assert.equal(tracker.retain(context, { kind: 'delete', remaining }), null);
    assert.equal(tracker.inspect(context), null);
});

test('same count, different deletions and an identical replacement use message identity', () => {
    for (const floor of [0, 2, 5]) {
        const { context, tracker } = fixture();
        context.chat.splice(floor, 1);
        assert.equal(tracker.retain(context, { kind: 'delete', remaining: 6 }), null);
        const change = tracker.retain(context, { kind: 'delete', remaining: 5 });
        assert.deepEqual(change.newest.move.removed, [floor]);
    }
});

test('ordinary edits and appends never retire memory, while in-flight results retain strict validation', () => {
    const { context, tracker } = fixture();
    const snapshot = tracker.capture(context);
    context.chat[1].mes += '.';
    assert.equal(tracker.retain(context, { kind: 'edit', floor: 1 }), null);
    assert.equal(tracker.isCurrent(snapshot, context), false);
    context.chat.push({ mes: 'another new message' });
    assert.equal(tracker.retain(context), null);
    tracker.switchChat({ ...context, chat: structuredClone(context.chat) });
    assert.equal(tracker.inspect(context), null);
});

// Looking up deleted positions in a long chat must never copy or parse the
// surviving prose; a second delete must still find the original survivors.
test('middle and tail deletions preserve the observation without reading surviving text', () => {
    const { context, tracker } = fixture();
    for (const message of context.chat) Object.defineProperty(message, 'mes', { get: () => assert.fail('read message text') });
    context.chat.splice(1, 1);
    context.chat.splice(3, 1);
    assert.deepEqual(tracker.retain(context, { kind: 'delete', remaining: 4 }).newest.move.removed, [1, 4]);
    context.chat.pop();
    assert.deepEqual(tracker.retain(context, { kind: 'delete', remaining: 3 }).newest.move.removed, [3]);
});

test('only a changed continuation or selected swipe starts a replacement', () => {
    for (const kind of ['continue', 'swipe']) {
        const { context, tracker } = fixture();
        const floor = context.chat.length - 1;
        tracker.beginGeneration(context, kind);
        context.chat[floor].swipe_id = 1;
        assert.equal(tracker.retain(context, { kind, floor }), null);
        context.chat[floor].mes += ' new paragraph';
        const before = kind === 'continue' ? tracker.takeContinuation(context, floor) : null;
        const change = tracker.retain(context, { kind, floor, before });
        assert.deepEqual(change.bodyFloors, [floor]);
        assert.equal(tracker.observeCompletion(context, floor), true);
        assert.equal(tracker.observeCompletion(context, floor), false);
    }
});

test('a pending tail deletion belongs only to the original character, even after reloading', async () => {
    const { context, tracker } = fixture();
    context.chat.pop();
    const change = tracker.retain(context, { kind: 'delete', remaining: 5 });
    for (const other of [{ ...context, characterId: 1 }, { ...context, groupId: '1' }]) {
        tracker.switchChat(other);
        assert.equal(tracker.inspect(other), null);
    }
    tracker.switchChat(context);
    const saved = structuredClone(context.chat);
    context.chat.length = 0;
    assert.equal((await tracker.synchronize(context, assert.fail)).status, 'deferred');
    context.chat.push(...saved); tracker.switchChat(context);
    const result = await tracker.synchronize(context, async work => {
        assert.equal(work, change);
        return { status: 'not_needed' };
    });
    assert.equal(result.status, 'synced');
    assert.equal(tracker.inspect(context), null);
});
