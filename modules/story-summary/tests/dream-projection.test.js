import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindDreamEventSource, captureDreamEventSource } from '../dream/event-source.js';
import { captureDreamMessageSource } from '../dream/message-source.js';
import { chooseDreamInscription, createDreamLettering, dreamSentenceCandidates } from '../dream/inscription.js';
import { isolateDreamCopy } from '../dream/native-copy.js';
import { createDreamReceipt, DREAM_RECEIPT_KEY } from '../dream/save-proof.js';
import { indexDream } from '../dream/projection.js';
import { createDreamHostView } from '../dream/host-view.js';
import { captureDreamAdmission } from '../dream/admission.js';
import { createDreamSourcePlan } from '../dream/source-plan.js';

const original = '旅人想说请别走，却说不出口。';
const later = '天已经亮了。';
const chunkAt = (message, chunk) => (message.mes.split('\n')[chunk] == null ? null : { text: message.mes.split('\n')[chunk] });
const current = () => true;

function fixture() {
    const old = { is_user: true, name: '旅人', mes: original + '\n' + later, extra: {} };
    const sources = [original, later].map((text, index) => captureDreamMessageSource(old, { index, text }, chunkAt).bind());
    const card = { id: 'evt-1', title: '红山争吵', summary: '旅人没有留下。', participants: ['旅人'] };
    const event = bindDreamEventSource(captureDreamEventSource(card), card, card);
    const A = { kind: 'event', ...event, evidence: [sources[0]], anchors: [], causal: [] };
    const B = { kind: 'message', ...sources[0] };
    const E = { ...A, evidence: [sources[1]] };
    const reply = sources => ({ mes: '回复', receipt: { sources } });
    const untracked = { mes: '回复' };
    const chat = [old, untracked, reply([A, A, B]), reply([E]), reply([])];
    const view = () => indexDream({ chat, events: [card], read: msg => msg.receipt, chunkAt, isCurrent: current });
    return { old, card, A, B, E, reply, chat, view };
}

test('history counts a saved floor once, and can only read evidence known at that floor', async () => {
    const { A, B, chat, reply, view } = fixture();
    const event = `event:${A.id}`, message = `message:${B.id}`;
    let index = await view();
    const facts = view => view.rows.map(({ id, count, marked }) => [id, count, marked]);
    assert.deepEqual(facts(index.view(null, 0)), [[event, 2, false], [message, 1, false]]);
    assert.deepEqual(facts(index.view(2, 0)), [[event, 1, true], [message, 1, true]]);
    assert.deepEqual(facts(index.view(3, 0)), [[event, 2, true], [message, 1, false]]);
    assert.deepEqual(facts(index.view(4, 0)), [[event, 2, false], [message, 1, false]]);
    assert.deepEqual(index.detail(event, 2).parts.map(part => part.text), [original]);
    assert.deepEqual(index.detail(event, 4).parts.map(part => part.text), [later, original]);
    assert.equal(index.history(1).recorded, false);
    assert.equal(index.history(4).recorded, true);
    assert.deepEqual(index.history(4).members, []);
    Object.assign(chat[2], { is_system: true, xb_summary_hidden: true });
    index = await view();
    assert.deepEqual(facts(index.view(null, 0)), [[event, 2, false], [message, 1, false]]);
    assert.equal(index.history(2).recorded, true);
    const prior = chat[2];
    chat[2] = reply([B]);
    index = await view();
    assert.deepEqual(facts(index.view(null, 0)), [[message, 1, false], [event, 1, false]]);
    chat[2] = prior;
    chat.splice(3, 1);
    index = await view();
    assert.deepEqual(facts(index.view(null, 0)), [[event, 1, false], [message, 1, false]]);
});

test('the source version does not borrow a changed or replacement text at that floor', async () => {
    const { A, B, old, chat, view } = fixture();
    const id = `message:${B.id}`;
    old.mes = '我说过了。';
    let index = await view();
    assert.deepEqual(index.detail(id, 4).parts, [{ status: 'changed' }]);
    chat[0] = { ...old, extra: {} };
    index = await view();
    assert.deepEqual(index.detail(id, 4).parts, [{ status: 'removed' }]);
    assert.equal(index.view(null, 0).rows[1].count, 1);
    assert.ok(index.detail(`event:${A.id}`, 4).parts.every(part => !part.text));
    const line = '旅人想说「请别走！」，却说不出口。';
    assert.deepEqual(dreamSentenceCandidates(line), [line]);
    assert.equal(chooseDreamInscription({ lines: dreamSentenceCandidates(line), title: '红山争吵' }, s => s.length <= 8), '红山争吵');
    assert.equal(chooseDreamInscription({ lines: dreamSentenceCandidates(line) }, s => s.length <= 8), '');
});

test('a native copy cannot own the original recall or impersonate a removed source after save and reload', async () => {
    const { old, B } = fixture();
    const receipt = createDreamReceipt([B]);
    const extra = { ...old.extra, [DREAM_RECEIPT_KEY]: receipt, unrelated: 42 };
    const source = { mes: old.mes, extra, swipes: [old.mes], swipe_id: 0, swipe_info: [{ extra: structuredClone(extra) }] };
    const chat = [source];
    const read = m => m.extra[DREAM_RECEIPT_KEY];
    const view = () => indexDream({ chat: structuredClone(chat), events: [], read, chunkAt, isCurrent: current });
    const id = 'message:' + B.id;
    const cancel = isolateDreamCopy(chat, 0);
    cancel();
    assert.equal(Object.hasOwn(chat, 'splice'), false);
    isolateDreamCopy(chat, 0);
    const clone = structuredClone(source);
    chat.splice(1, 0, clone);
    clone.mes = '改副本，不改原文。';
    assert.deepEqual(clone.extra, { unrelated: 42 });
    assert.deepEqual(clone.swipe_info[0].extra, { unrelated: 42 });
    assert.equal(Object.hasOwn(chat, 'splice'), false);
    let detail = (await view()).detail(id, 1);
    assert.equal(detail.count, 1);
    assert.equal(detail.parts[0].text, original);
    // A legacy file may already contain the same receipt twice.
    chat.push({ ...structuredClone(source), mes: '旧版留下的副本。' });
    detail = (await view()).detail(id, 2);
    assert.equal(detail.count, 1);
    assert.equal(detail.parts[0].floor, 0);
    chat.pop();
    chat.splice(0, 1);
    assert.deepEqual((await view()).view(null, 0).rows, []);
});

test('membrane sentences retain their speaker and negation; two memories cannot claim the same line', () => {
    const spoken = '她说：“绳子断了。”';
    const unspoken = '她本想说：“绳子断了。”';
    assert.deepEqual(dreamSentenceCandidates('风停了。' + spoken), ['风停了。', spoken]);
    assert.deepEqual(dreamSentenceCandidates(unspoken), [unspoken]);
    const lettering = createDreamLettering(() => true);
    const a = { lines: dreamSentenceCandidates('别忘了我。桥头落了雪。') };
    const b = { lines: dreamSentenceCandidates('别忘了我。灯已经灭了。') };
    lettering.remember('a', a);
    lettering.remember('a', a);
    assert.equal(lettering.choose(a), '别忘了我。');
    lettering.remember('b', b);
    assert.equal(lettering.choose(a), '桥头落了雪。');
    assert.equal(lettering.choose(b), '灯已经灭了。');
    lettering.reset();
    lettering.remember('a', a);
    assert.equal(lettering.choose(a), '别忘了我。');
});

test('confirmed saves invalidate only the open chat and update its reader without reopening the view', async () => {
    const { chat, card, A } = fixture();
    const sent = [], layout = [];
    const bridge = createDreamHostView({ getContext: () => ({ chat }), getIdentity: () => 'here',
        getMemory: () => ({ events: [card] }), read: (_, m) => m.receipt, chunkAt,
        send: data => sent.push(data), report: assert.fail, fullScreen: value => layout.push(value) });
    const request = (action, values) => bridge.request({ session: 1, identity: 'here', requestId: 1, action, ...values });
    await request('open');
    chat.push({ receipt: createDreamReceipt([A]) });
    bridge.changed('elsewhere');
    assert.equal(sent.length, 1);
    bridge.changed('here');
    assert.equal(sent.at(-1).type, 'DREAM_CHANGED');
    await request('read', { id: 'event:' + A.id });
    assert.equal(sent.at(-1).result.count, 3);
    await request('read', { id: 'event:' + A.id, floor: 2 });
    assert.equal(sent.at(-1).result.count, 1);
    assert.deepEqual(layout, [true]);
    bridge.close();
    const messages = sent.length;
    bridge.changed('here');
    assert.equal(sent.length, messages);
});

test('the view bridge drops an in-flight old-chat lookup and restores the archive layout', async () => {
    const sent = [], layout = [];
    const a = { identity: 'owner-A', chat: Array.from({ length: 30000 }, () => ({ extra: {} })) };
    const b = { identity: 'owner-B', chat: [] };
    let current = a;
    const bridge = createDreamHostView({
        getContext: () => current, getIdentity: context => context.identity,
        getMemory: () => ({ events: [] }), read: () => null, chunkAt, send: data => sent.push(data),
        report: error => assert.fail(error), fullScreen: state => layout.push(state),
    });
    const pending = bridge.request({ session: 1, identity: a.identity, requestId: 1, action: 'open' });
    current = b;
    bridge.close(true);
    await pending;
    assert.deepEqual(sent.map(x => x.type), ['DREAM_RESET']);
    await bridge.request({ session: 2, identity: b.identity, requestId: 2, action: 'open' });
    assert.deepEqual(sent.at(-1).result.rows, []);
    bridge.closeFromFrame({ session: 1 });
    assert.deepEqual(layout, [true, false, true]);
    bridge.closeFromFrame({ session: 2 });
    assert.deepEqual(layout, [true, false, true, false]);
});

test('a 30,000-floor overview can page through 3,000 memories without fetching chat prose', async () => {
    const chat = Array.from({ length: 30000 }, (_, floor) => ({
        receipt: floor < 3000 ? { sources: [{ kind: 'message', id: 'source-' + floor }] } : null,
        get mes() { throw new Error('The overview must not read unreferenced prose'); },
    }));
    const index = await indexDream({
        chat, events: [], read: msg => msg.receipt, chunkAt, isCurrent: current, yieldTurn: async () => {},
    });
    const ids = new Set();
    let offset = 0;
    do {
        const page = index.view(null, offset);
        for (const row of page.rows) ids.add(row.id);
        offset = page.next;
    } while (offset !== null);
    assert.equal(ids.size, 3000);
    assert.equal(index.view(1, 0).rows.length, 2);
});

test('a stale excerpt does not discard the event or attach a changed scene overview', async () => {
    const { card } = fixture();
    const atom = { atomId: 'a1', semantic: '断绳留在山路上。' };
    const chapter = { mes: '原话被改过。', is_user: true };
    const chat = [chapter];
    const context = { chat, chatId: 'chat' };
    const chunk = { chunkIdx: 0, chunkId: 'c-0-0', floor: 0, text: '起初的原话。' };
    const admission = captureDreamAdmission([{ event: card, evidenceGroups: [{ l0Atoms: [{ atom }], l1Chunks: [chunk] }] }],
        [], new Map(), new Map());
    const plan = createDreamSourcePlan(admission, context, (_, msg) => [{ chunkIdx: 0, text: msg.mes }]);
    const sources = plan(context, items => items.map(item => bindDreamEventSource(item, card, card)));
    assert.deepEqual(sources.map(s => s.kind), ['event']);
    assert.deepEqual(sources[0].evidence, []);
    chat.push({ receipt: { sources } });
    const view = atoms => indexDream({ chat, events: [card], atoms, read: msg => msg.receipt, chunkAt, isCurrent: current });
    assert.deepEqual((await view([atom])).detail(`event:${sources[0].id}`, 1).parts, [{ anchor: true, text: atom.semantic }]);
    assert.deepEqual((await view([{ ...atom, semantic: '换掉的内容。' }])).detail(`event:${sources[0].id}`, 1).parts,
        [{ anchor: true, status: 'changed' }]);
});

test('a single frequent memory exposes a bounded newest-first list even at 30,000 replies', async () => {
    const long = '海风越过码头时他把围巾叠好放回了抽屉。天亮时他在渡口等了很久才看见第一班船。他一路跑到码头最尽头也没有再见到她。我会等你。';
    const message = { is_user: true, mes: long, extra: {} };
    const ref = captureDreamMessageSource(message, { index: 0, text: long }, chunkAt).bind();
    const chat = [message, ...Array.from({ length: 30_000 }, () => ({ receipt: { sources: [{ kind: 'message', ...ref }] } }))];
    const index = await indexDream({ chat, events: [], read: msg => msg.receipt, chunkAt, isCurrent: current, yieldTurn: async () => {} });
    const id = `message:${ref.id}`;
    assert.equal(chooseDreamInscription(index.caption(id, index.last), s => s.length <= 8), '我会等你。');
    assert.equal(index.detail(id, index.last).count, 30_000);
    const page = index.recalls(id, index.last, 0);
    assert.equal(page.floors[0], index.last);
    assert.equal(index.recalls(id, index.last, page.next).floors[0], page.floors.at(-1) - 1);
    assert.deepEqual(index.recalls(id, 2, 0), { floors: [2, 1], next: null, previous: null });
});
