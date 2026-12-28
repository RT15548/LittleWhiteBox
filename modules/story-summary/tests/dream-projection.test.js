import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindDreamEventSource, captureDreamEventSource } from '../dream/event-source.js';
import { captureDreamMessageSource } from '../dream/message-source.js';
import { chooseDreamInscription, dreamPassage } from '../dream/inscription.js';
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

test('one bubble per exact excerpt, across cards and floors, with no future fragments in history', async () => {
    const { A, B, E, chat, reply, view } = fixture();
    let index = await view();
    const facts = page => page.rows.map(({ caption, count, marked }) => [caption, count, marked]);
    const [first, second] = index.view(null, 0).rows;
    assert.notEqual(first.id, second.id);
    assert.deepEqual(facts(index.view(null, 0)), [[original, 1, false], [later, 1, false]]);
    assert.deepEqual(facts(index.view(2, 0)), [[original, 1, true]]);
    assert.deepEqual(facts(index.view(3, 0)), [[original, 1, false], [later, 1, true]]);
    assert.deepEqual(facts(index.view(4, 0)), [[original, 1, false], [later, 1, false]]);
    assert.equal(index.detail(first.id, 4).text, original);
    assert.equal(index.detail(second.id, 2), null);
    assert.equal(index.detail(second.id, 4).text, later);
    assert.equal(index.history(1).recorded, false);
    assert.equal(index.history(4).recorded, true);
    assert.deepEqual(index.history(4).members, []);
    assert.equal(index.latest, 3);
    assert.equal(index.history(3).previous, 2);
    assert.equal(index.history(2).next, 3);
    Object.assign(chat[2], { is_system: true, xb_summary_hidden: true });
    index = await view();
    assert.equal(index.history(2).members.length, 1);
    chat[2] = reply([E]);
    index = await view();
    assert.deepEqual(facts(index.view(null, 0)), [[later, 2, false]]);
    chat[2] = reply([{ ...A, evidence: [...A.evidence, ...E.evidence] }, B]);
    chat.splice(3, 1);
    index = await view();
    assert.deepEqual(facts(index.view(null, 0)), [[original, 1, false], [later, 1, false]]);
});

test('stale sources disappear without borrowing new text, other valid sources survive', async () => {
    const { card, old, chat, view } = fixture();
    let index = await view();
    const { id } = index.view(null, 0).rows[0];
    old.mes = '我说过了。';
    assert.equal(index.detail(id, 4), null);
    index = await view();
    assert.deepEqual(index.view(null, 0).rows.map(row => row.caption), [card.summary]);
    chat[0] = { ...old, extra: {} };
    card.summary = '被改过的总结。';
    index = await view();
    assert.deepEqual(index.view(null, 0).rows, []);
    assert.equal(index.latest, null);
    assert.deepEqual(index.history(2).members, []);
});

test('saved events show story text rather than source-floor markers in the dream', async () => {
    const long = '她在渡口等到天亮，' + '河上的雾一阵又一阵地漫过木栈桥，'.repeat(8) + '还是没等到那艘船。';
    const cases = [
        { summary: `${long} (#43)`, expected: '她在渡口等到天亮' },
        { summary: '她没拿走那封信。 (#120-123)', expected: '她没拿走那封信' },
        { summary: '她把伞 (#23) 递给了旅人。 (#63)', expected: '递给了旅人' },
        { summary: '(#43)', expected: '桥上的约定' },
    ];
    for (const { summary, expected } of cases) {
        const card = { id: 'evt-1', title: '桥上的约定', summary };
        const source = bindDreamEventSource(captureDreamEventSource(card), card, card);
        const receipt = createDreamReceipt([{ kind: 'event', ...source }]);
        const { chat, events } = structuredClone({ chat: [{ receipt }], events: [card] });
        const index = await indexDream({ chat, events, read: msg => msg.receipt, chunkAt, isCurrent: current });
        const rows = index.view(null, 0).rows;
        assert.equal(rows.length, 1);
        const [{ id, caption }] = rows;
        for (const shown of [caption, index.detail(id, 0).text, index.history(0).members[0].caption]) {
            assert.ok(shown.includes(expected), `Expected story text, got ${shown}`);
            assert.doesNotMatch(shown, /\(#/u);
        }
        assert.deepEqual(events, [card]);
    }
});

test('the dream preserves a number written in an original chat excerpt', async () => {
    const message = { is_user: true, mes: '她把编号 (#43) 记在纸上。', extra: {} };
    const source = captureDreamMessageSource(message, { index: 0, text: message.mes }, chunkAt).bind();
    const chat = [message, { receipt: createDreamReceipt([{ kind: 'message', ...source }]) }];
    const index = await indexDream({ chat, events: [], read: msg => msg.receipt, chunkAt, isCurrent: current });
    const [{ id }] = index.view(null, 0).rows;
    assert.equal(index.detail(id, 1).text, message.mes);
});

test('a native copy cannot own the original recall or impersonate a removed source after save and reload', async () => {
    const { old, B } = fixture();
    const receipt = createDreamReceipt([B]);
    const extra = { ...old.extra, [DREAM_RECEIPT_KEY]: receipt, unrelated: 42 };
    const source = { mes: old.mes, extra, swipes: [old.mes], swipe_id: 0, swipe_info: [{ extra: structuredClone(extra) }] };
    const chat = [source];
    const read = m => m.extra[DREAM_RECEIPT_KEY];
    const view = () => indexDream({ chat: structuredClone(chat), events: [], read, chunkAt, isCurrent: current });
    const [{ id }] = (await view()).view(null, 0).rows;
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
    assert.equal(detail.text, original);
    // A legacy file may already contain the same receipt twice.
    chat.push({ ...structuredClone(source), mes: '旧版留下的副本。' });
    detail = (await view()).detail(id, 2);
    assert.equal(detail.count, 1);
    assert.equal(detail.floor, 0);
    chat.pop();
    chat.splice(0, 1);
    assert.deepEqual((await view()).view(null, 0).rows, []);
});

test('short passages keep the context of a quoted line and have a stable nonempty inscription', () => {
    const spoken = '她说：“绳子断了。”';
    const unspoken = '她本想说：“绳子断了。”';
    assert.equal(dreamPassage('风停了。' + spoken).caption, spoken);
    assert.equal(dreamPassage(unspoken).caption, unspoken);
    assert.equal(dreamPassage('旅人想说「请别走！」，却说不出口。').text, '旅人想说「请别走！」，却说不出口。');
    for (const value of ['嗯', '我在', '没有句号的对白', '别忘了我。', '海风'.repeat(20000), '🌙'.repeat(120), 'a'.repeat(12000)]) {
        const passage = dreamPassage(value);
        assert.ok(passage.text.length <= 120 && passage.text.isWellFormed());
        const label = chooseDreamInscription(passage.caption, s => s.length <= 8);
        assert.ok(label && label.length <= 8 && label.isWellFormed());
        assert.ok(passage.text.includes(label.replace(/…$/u, '')));
    }
    assert.equal(dreamPassage('  ……  '), null);
    const long = dreamPassage('那年的冬天。'.repeat(3000) + spoken + '\n他转身离开。' + '雨又下了。'.repeat(3000));
    assert.equal(long.caption, spoken);
    assert.equal(long.text, ['那年的冬天。', spoken, '他转身离开。'].join('\n'));
});

test('closing a quote does not detach its attribution or spend the reading budget on the preceding sentence', () => {
    const previous = '风'.repeat(108) + '。';
    for (const quote of ['“我喜欢你！”', '「我喜欢你！」', '『我喜欢你！』', '"我喜欢你!"']) {
        const line = quote + '这句话她直到列车消失也没有说出口。';
        assert.deepEqual(dreamPassage(previous + line), { caption: line, text: line });
        assert.equal(dreamPassage(previous + line + '风停了。').text, line + '\n风停了。');
        const exact = '风'.repeat(120 - line.length - 2) + '。';
        assert.equal(dreamPassage(exact + line).text, exact + '\n' + line);
        const label = chooseDreamInscription(line, value => value.length <= 16);
        assert.equal(label, '…她直到列车消失也没有说出口。');
    }
    const attributed = '“别走！”那是她在梦里听见的声音。';
    assert.deepEqual(dreamPassage(attributed), { caption: attributed, text: attributed });
});

test('a long quoted sentence keeps its qualification through both inscription limits', () => {
    const line = '“我喜欢你！”这句话她直到最后一节车厢消失在铁轨尽头，直到站台上只剩她一个人，也没有说出口。';
    const { caption, text } = dreamPassage(line);
    assert.equal(text, line);
    assert.ok(caption.length <= 32 && caption.endsWith('也没有说出口。'));
    const label = chooseDreamInscription(caption, value => value.length <= 12);
    assert.ok(label.length <= 12 && label.endsWith('也没有说出口。'));
});

test('confirmed saves invalidate only the open chat and update its reader without reopening the view', async () => {
    const { chat, card, A } = fixture();
    const sent = [], layout = [];
    const bridge = createDreamHostView({ getContext: () => ({ chat }), getIdentity: () => 'here',
        getMemory: () => ({ events: [card] }), read: (_, m) => m.receipt, chunkAt,
        send: data => sent.push(data), report: assert.fail, fullScreen: value => layout.push(value) });
    const request = (action, values) => bridge.request({ session: 1, identity: 'here', requestId: 1, action, ...values });
    await request('open');
    const [{ id }] = sent.at(-1).result.rows;
    chat.push({ receipt: createDreamReceipt([A]) });
    bridge.changed('elsewhere');
    assert.equal(sent.length, 1);
    bridge.changed('here');
    assert.equal(sent.at(-1).type, 'DREAM_CHANGED');
    await request('read', { id });
    assert.equal(sent.at(-1).result.count, 2);
    await request('read', { id, floor: 2 });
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

test('a 30,000-floor overview pages 3,000 verified inscriptions without fetching unreferenced prose', async () => {
    const chat = Array.from({ length: 30000 }, () => ({
        get mes() { throw new Error('The overview must not read unreferenced prose'); },
    }));
    const events = Array.from({ length: 3000 }, (_, floor) => {
        const card = { id: 'original-' + floor, summary: '第' + floor + '段往事。' };
        const ref = bindDreamEventSource(captureDreamEventSource(card), card, card);
        chat[floor].receipt = { sources: [{ kind: 'event', ...ref }] };
        return card;
    });
    const index = await indexDream({
        chat, events, read: msg => msg.receipt, chunkAt, isCurrent: current, yieldTurn: async () => {},
    });
    const ids = new Set();
    let offset = 0;
    do {
        const page = index.view(null, offset);
        for (const row of page.rows) {
            ids.add(row.id);
            assert.ok(row.caption);
        }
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
    assert.deepEqual((await view([atom])).view(null, 0).rows.map(row => row.caption), [card.summary]);
    card.title = '已修改';
    assert.deepEqual((await view([atom])).view(null, 0).rows.map(row => row.caption), [atom.semantic]);
    assert.deepEqual((await view([{ ...atom, semantic: '换掉的内容。' }])).view(null, 0).rows, []);
});

test('30,000 recalls of one excerpt keep a single short body and verify it once for the overview', async () => {
    const long = '海风越过码头时他把围巾叠好放回了抽屉。天亮时他在渡口等了很久才看见第一班船。他一路跑到码头最尽头也没有再见到她。我会等你。';
    const message = { is_user: true, mes: long, extra: {} };
    const ref = captureDreamMessageSource(message, { index: 0, text: long }, chunkAt).bind();
    const chat = [message, ...Array.from({ length: 30_000 }, () => ({ receipt: { sources: [{ kind: 'message', ...ref }] } }))];
    let reads = 0;
    const index = await indexDream({ chat, events: [], read: msg => msg.receipt,
        chunkAt: (...args) => { reads++; return chunkAt(...args); }, isCurrent: current, yieldTurn: async () => {} });
    const [{ id, caption }] = index.view(null, 0).rows;
    assert.equal(reads, 1);
    assert.equal(caption, '我会等你。');
    const detail = index.detail(id, index.last);
    assert.equal(detail.count, 30_000);
    assert.ok(detail.text.length <= 120 && detail.text.includes(caption));
    assert.equal(Object.hasOwn(detail, 'parts'), false);
    assert.equal(index.history(index.last).previous, index.last - 1);
    assert.equal(index.history(1).next, 2);
    assert.equal(index.detail(id, 2).count, 2);
});
