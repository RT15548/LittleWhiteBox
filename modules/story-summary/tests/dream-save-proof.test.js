import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers';
import { Buffer } from 'node:buffer';
import { createDreamReceipt, observeDreamHttpSave, DREAM_RECEIPT_KEY } from '../dream/save-proof.js';
import { createDreamRuntime } from '../dream/runtime.js';
import { observeTauriDreamSave } from '../../../integrations/tauritavern/features/story-summary/dream-save.js';
import { captureDreamReplyTarget } from '../dream/reply-target.js';
import { captureDreamMessageSource, readDreamMessageExcerpt } from '../dream/message-source.js';
import { bindDreamEventSource, captureDreamEventSource, readDreamEventSource } from '../dream/event-source.js';

test('only a successful write containing the staged receipt in the correct chat can be confirmed', async t => {
    const alpha = createDreamReceipt([{ kind: 'event', id: 'a' }]);
    const beta = createDreamReceipt([]);
    let result, status;
    t.mock.method(globalThis, 'fetch', async () => Response.json(result, { status }));
    for (const groupId of [null, 'group']) {
        const target = { groupId, filename: 'dream-sandbox', characterName: 'Test', avatar: 'test.png' };
        const confirmations = [];
        const stop = observeDreamHttpSave(target, () => new Set([alpha.writeId]), ids => confirmations.push([...ids]));
        const path = groupId ? '/api/chats/group/save' : '/api/chats/save';
        const body = (receipt, filename = target.filename, avatar = target.avatar, legacy = false) => JSON.stringify({
            ...(groupId ? { id: filename } : { ch_name: target.characterName, file_name: filename }),
            chat: [{ chat_metadata: {} }, { mes: 'Reply', extra: { [DREAM_RECEIPT_KEY]: receipt } }],
            ...(!groupId && { avatar_url: avatar }),
            ...(!legacy && { force: false }),
        });
        const save = async (payload, response = { ok: true }, code = 200) => {
            result = response;
            status = code;
            await fetch(path, { method: 'POST', body: payload });
            await new Promise(resolve => setImmediate(resolve));
        };
        try {
            await save(body(beta));
            await save(body(alpha, 'other-chat'));
            if (!groupId) await save(body(alpha, target.filename, 'other.png'));
            await save(body(alpha), { ok: true }, 500);
            await save(body(alpha), {});
            await save(new TextEncoder().encode(body(alpha)));
            assert.deepEqual(confirmations, []);
            await save(body(alpha));
            await save(body(alpha, target.filename, target.avatar, !!groupId), groupId ? { ok: true } : { result: 'ok' });
            assert.deepEqual(confirmations, [[alpha.writeId], [alpha.writeId]]);
        } finally { stop(); }
    }
});

test('a later successful full save publishes both replies after the first save was rejected', async t => {
    const chat = [];
    const context = { chat, chatId: 'chat', hostChatId: 'chat', chatMetadata: {},
        characters: [{ name: 'Test', chat: 'chat', avatar: 'test.png' }], characterId: 0 };
    const changes = [];
    const runtime = createDreamRuntime({ getContext: () => context, getStream: () => null, onError: assert.fail,
        onConfirmed: owner => changes.push(owner) });
    let reject = true;
    t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: !reject }, { status: reject ? 500 : 200 }));
    try {
        const reply = async id => {
            const message = { mes: id, gen_started: new Date() };
            chat.push({ is_user: true });
            runtime.begin('normal');
            runtime.adopt('normal', null, () => [{ id }]);
            chat.push(message);
            runtime.receive(chat.length - 1, 'normal');
            await fetch('/api/chats/save', { method: 'POST', body: JSON.stringify({
                ch_name: 'Test', file_name: 'chat', chat, avatar_url: 'test.png', force: false,
            }) });
            await new Promise(resolve => setImmediate(resolve));
            return message;
        };
        const a = await reply('a');
        assert.equal(runtime.read(context, a), null);
        assert.deepEqual(changes, []);
        reject = false;
        const b = await reply('b');
        assert.equal(runtime.read(context, a).sources[0].id, 'a');
        assert.equal(runtime.read(context, b).sources[0].id, 'b');
        assert.deepEqual(changes, [context.chatId]);
    } finally { runtime.clear(); }
});

test('native commit proves only IDs carried by the successful target session, across byte frames', async () => {
    const receipt = createDreamReceipt([]);
    const seen = [];
    let fail = false;
    const core = { async invoke(command, args) {
        if (command === 'begin_chat_commit') return { sessionId: args.target.kind };
        if (command === 'finish_chat_commit' && fail) throw new Error('disk write failed');
    } };
    const stop = observeTauriDreamSave({ filename: 'chat', avatar: 'test.png' },
        () => new Set([receipt.writeId]), ids => seen.push([...ids]), core);
    const target = { kind: 'character', characterId: 'test', fileName: 'chat' };
    try {
        const send = async (destination, base64) => {
            const { sessionId } = await core.invoke('begin_chat_commit', { target: destination, operation: { kind: 'payload' } });
            const text = JSON.stringify({ mes: '原句', extra: { [DREAM_RECEIPT_KEY]: receipt } });
            const bytes = new TextEncoder().encode(text);
            for (let i = 0; i < bytes.length; i += 17) {
                const chunk = bytes.subarray(i, i + 17);
                const headers = { 'session-id': sessionId };
                if (base64) headers['chunk-encoding'] = 'base64';
                await core.invoke('append_chat_commit_chunk', base64 ? { data: Buffer.from(chunk).toString('base64') } : chunk, { headers });
            }
            return core.invoke('finish_chat_commit', { sessionId });
        };
        await send({ ...target, fileName: 'other' }, false);
        fail = true;
        await assert.rejects(send(target, false), /disk write failed/);
        assert.deepEqual(seen, []);
        fail = false;
        await send(target, true);
        assert.deepEqual(seen, [[receipt.writeId]]);
    } finally { stop(); }
});

test('a cancelled or failed stream cannot leave a receipt on the next reply', () => {
    const user = { is_user: true };
    const context = { chat: [user], chatId: 'sandbox' };
    const controller = new AbortController();
    const target = captureDreamReplyTarget(context, 'normal', controller.signal);
    const stream = { messageId: 1, type: 'normal', isFinished: false, isStopped: true, abortController: new AbortController() };
    context.chat.push({ mes: 'Interrupted', gen_started: new Date() });
    assert.equal(target({ context, messageId: 1, messageType: 'normal', stream }), null);

    controller.abort();
    const nextUser = { is_user: true };
    context.chat.push(nextUser);
    const next = captureDreamReplyTarget(context, 'normal', new AbortController().signal);
    const answer = { mes: 'Next answer', gen_started: new Date() };
    context.chat.push(answer);
    const event = { context, messageId: 3, messageType: 'normal' };
    assert.equal(target({ ...event, messageId: 1, stream: null }), null);
    assert.equal(next({ ...event, context: { ...context, chatId: 'other' } }), null);
    assert.equal(next(event), answer);
    assert.equal(next(event), null);
});

test('a swipe can update only the target version chosen before generation', () => {
    const answer = { mes: '...', swipe_id: 1 };
    const context = { chat: [{ is_user: true }, answer], chatId: 'sandbox' };
    const target = captureDreamReplyTarget(context, 'swipe', new AbortController().signal);
    Object.assign(answer, { mes: 'Other version', swipe_id: 0, gen_started: new Date() });
    const event = { context, messageId: 1, messageType: 'swipe' };
    assert.equal(target(event), null);
    Object.assign(answer, { mes: 'New version', swipe_id: 1, gen_started: new Date() });
    assert.equal(target(event), answer);
});

test('an excerpt survives a version change and reload, but cannot read a replacement in the same slot', () => {
    const chunkAt = (message, index) => index === 0 ? { text: message.mes } : null;
    const old = '我没丢掉，是绳子断了。';
    const excerpt = { index: 0, text: old };
    const saved = { mes: old, extra: {}, swipe_id: 0, swipes: [old], swipe_info: [{ extra: {} }] };
    assert.equal(captureDreamMessageSource(saved, { ...excerpt, text: '未被召回。' }, chunkAt), null);
    const draft = captureDreamMessageSource(saved, excerpt, chunkAt);
    const source = draft.bind();
    const reloaded = JSON.parse(JSON.stringify(saved));
    const replacement = { mes: '同一个位置的新故事。', extra: {} };
    assert.equal(readDreamMessageExcerpt(reloaded, source, chunkAt), old);
    const other = { ...reloaded, ...replacement, swipe_id: 1 };
    assert.equal(readDreamMessageExcerpt(other, source, chunkAt), old);
    assert.equal(readDreamMessageExcerpt(replacement, source, chunkAt), null);
    assert.equal(readDreamMessageExcerpt({ ...reloaded, mes: replacement.mes }, source, chunkAt), null);
    assert.equal(readDreamMessageExcerpt({ ...other, swipes: [replacement.mes], swipe_info: [{ extra: {} }] }, source, chunkAt), null);

    saved.swipe_info[0] = { extra: {} };
    assert.equal(draft.bind(), null);
});

test('editing an event retains the instance without rewriting the past; remaking it starts another', () => {
    const card = { id: 'evt-1', title: '红山争吵', summary: '两人为了项链吵了一架。' };
    const draft = { ...card };
    const admission = captureDreamEventSource(card);
    const old = bindDreamEventSource(admission, card, draft);
    assert.deepEqual(readDreamEventSource(JSON.parse(JSON.stringify(draft)), old), draft);
    draft.summary = '两人已经找到项链。';
    assert.equal(readDreamEventSource(draft, old), null);
    assert.equal(bindDreamEventSource(admission, card, draft), null);
    const edited = bindDreamEventSource(captureDreamEventSource(draft), draft, draft);
    assert.equal(edited.id, old.id);
    const remake = { ...card };
    assert.equal(bindDreamEventSource(admission, remake, remake), null);
    const newSource = bindDreamEventSource(captureDreamEventSource(remake), remake, remake);
    assert.notEqual(newSource.id, old.id);
    assert.equal(readDreamEventSource(remake, old), null);
});
