import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { appendHostDraft, createSendWorkflow } from '../app-src/runtime/send-workflow.js';
import { closeAssistantWorkspace } from '../app-src/workspace/workspace-lifecycle.js';
import { captureHandoff, commitUserTurn } from '../app-src/context/handoff.js';
import { createAttachmentsManager } from '../app-src/attachments.js';

const { createSessionStore } = await import('../app-src/state/session-store.js');
const { default: db, messagesTable } = await import('../shared/session-db.js');
const image = name => ({ kind: 'image', name, type: 'image/png', dataUrl: 'data:image/png;base64,YQ==', size: 1 });
const handoff = id => ({ id, context: { filePath: `local/${id}.txt` } });

async function setup(t, { fail = false, finishHostFlush = async () => {}, messages = [], prepareRun = () => ({}) } = {}) {
    await db.delete();
    await db.open();
    const state = { messages: [], draftAttachments: [image('first')], pendingHandoff: handoff('A') };
    const input = { value: 'First message' };
    const events = [], dispatched = [], toHost = [];
    let hostHandoff = state.pendingHandoff, connected = true;
    const normalizeAttachments = files => files ?? [];
    const store = createSessionStore({ state, createRequestId: () => 'restored', normalizeAttachments,
        normalizeThoughtBlocks: () => [], getActiveContextMessages: () => state.messages });
    await store.restoreSession();
    if (messages.length) {
        state.messages.push(...messages);
        assert.equal((await store.persistSession()).ok, true);
    }
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    t.after(() => release.resolve());
    const bulkPut = messagesTable.bulkPut.bind(messagesTable);
    let attempts = 0;
    t.mock.method(messagesTable, 'bulkPut', async (...args) => {
        if (++attempts === 1) {
            entered.resolve();
            await db.constructor.waitFor(release.promise);
            if (fail) throw new DOMException('fixture transaction failed', 'QuotaExceededError');
        }
        return bulkPut(...args);
    });
    const post = (type, payload) => toHost.push(() => {
        assert.equal(connected, true);
        assert.equal(type, 'xb-assistant:handoff-stored');
        events.push(['ack', payload.id]);
        if (hostHandoff?.id === payload.id) hostHandoff = null;
    });
    const commit = args => commitUserTurn({ ...args, state, post, pushMessage(message) {
        state.messages.push(message);
        return store.persistSession();
    } });
    const flow = createSendWorkflow({ state, normalizeAttachments, commit, freezeHandoff: () => captureHandoff(state),
        prepareRun, cancelRun: () => events.push(['stop']), executeRun: async () => { dispatched.push(state.messages.at(-1).content); },
        render() {}, describeError: String, reportFailure: error => { events.push(['failed', !!error]); } });
    const attachmentNotices = [];
    const { appendDraftImageFiles } = createAttachmentsManager({ state, render() {}, showToast: note => attachmentNotices.push(note),
        acceptedImageMimeTypes: ['image/png'], maxImageAttachments: 3, maxImageFileBytes: 1024,
        getReservedAttachmentSlots: flow.reservedAttachmentSlots });
    const flushHostWrites = async () => {
        for (const message of toHost.splice(0)) message();
        events.push(['flush']);
        await finishHostFlush();
    };
    const close = () => flow.closeWith(() => closeAssistantWorkspace({ state, waitForPendingSend: flow.waitForPendingSend, cancelRun() {},
        flushEditorChanges: async () => true, flushHostWrites,
        workspaceStore: { flushWorkspace: async () => ({ ok: true }) }, hasPendingChanges: () => false,
        close: () => { connected = false; events.push(['close']); }, render() {}, showToast() {}, describeError: String }));
    const deliveries = {
        compose(text) { appendHostDraft(input, text); },
        context(id) { state.pendingHandoff = hostHandoff = handoff(id); },
    };
    const rows = () => messagesTable.where('sessionId').equals(state.assistantSessionId).toArray();
    const send = () => flow.submit(input, () => {});
    return { state, input, preview: () => flow.previewDraft(input), entered: entered.promise, release: release.resolve,
        events, dispatched, deliveries, close, send, resume: flow.continueFromNotice, reroll: flow.reroll, flushHostWrites, rows, hostHandoff: () => hostHandoff,
        appendDraftImageFiles, attachmentNotices };
}

// 删除模型后，新请求不能消耗草稿或覆盖旧回答，正在计费的请求仍能停止。
test('a missing model leaves the original reply and draft intact and never blocks stop', async t => {
    const messages = [{ role: 'user', content: 'Question' }, { role: 'assistant', content: 'Original reply' }];
    const prepareRun = t.mock.fn(() => undefined);
    const h = await setup(t, { messages, prepareRun });
    h.release();
    await h.reroll(assert.fail);
    await h.send();
    assert.deepEqual(h.state.messages, messages);
    assert.deepEqual((await h.rows()).sort((a, b) => a.order - b.order).map(row => row.content), messages.map(m => m.content));
    assert.equal(h.input.value, 'First message');
    assert.equal(h.state.pendingHandoff.id, 'A');
    h.state.messages.push({ role: 'notice', content: 'Interrupted' });
    await h.resume();
    h.state.isBusy = true;
    await h.send();
    assert.equal(prepareRun.mock.callCount(), 3);
    assert.deepEqual(h.events, [['stop']]);
    assert.deepEqual(h.dispatched, []);
});

// 继续只提交一条独立 USER；保存失败可再点，双击不能多发、误发草稿或消耗附件和页面选区（聊天丢失、重复计费）。
test('continue retries a failed write, then commits exactly one user turn without consuming the composer', async t => {
    const previous = [{ role: 'user', content: 'Search' }, { role: 'assistant', content: '', toolCalls: [{ id: '1', name: 'Search' }] },
        { role: 'tool', toolCallId: '1', content: 'Evidence' }];
    const notice = { role: 'notice', content: 'Interrupted' };
    const h = await setup(t, { fail: true, messages: [...previous, notice] });
    const saving = h.resume();
    await h.entered;
    await h.resume();
    h.release();
    await saving;
    assert.deepEqual(h.dispatched, []);
    assert.deepEqual(h.state.messages, [...previous, notice]);
    assert.equal((await h.rows()).find(m => m.order === previous.length).role, 'notice');
    await Promise.all([h.resume(), h.resume()]);
    await h.resume();
    await h.flushHostWrites();
    assert.deepEqual(h.dispatched, ['基于已有结果继续']);
    assert.deepEqual(h.state.messages, [...previous, { role: 'user', content: h.dispatched[0], attachments: [] }]);
    assert.deepEqual((await h.rows()).sort((a, b) => a.order - b.order).map(m => [m.role, m.content]),
        h.state.messages.map(m => [m.role, m.content]));
    assert.equal(h.input.value, 'First message');
    assert.deepEqual(h.state.draftAttachments.map(a => a.name), ['first']);
    assert.equal(h.state.pendingHandoff.id, 'A');
    assert.deepEqual(h.events, [['failed', true], ['flush']]);
});

// Contract: the submitted input is independent of anything composed after clicking Send.
// Real failure: a slow IndexedDB write used to erase the live composer; storage-only tests see no draft.
// Exercise the production composer workflow and transaction with deferred writes, without starting a host.
test('saving one message keeps new typed text, host draft, attachment and handoff for the next turn', async t => {
    const h = await setup(t);
    const sending = h.send();
    await h.entered;
    h.input.value += 'New typed draft';
    h.deliveries.compose('New host draft');
    h.state.draftAttachments = [...h.state.draftAttachments, image('next')];
    h.deliveries.context('B');
    assert.deepEqual(h.dispatched, []);
    h.release();
    await sending;
    await h.flushHostWrites();
    const stored = await h.rows();
    assert.deepEqual(stored.map(row => [row.content, row.attachments.map(a => a.name)]), [['First message', ['first']]]);
    assert.match(stored[0].handoff, /A\.txt/);
    assert.equal(h.input.value, 'New typed draft\n\nNew host draft');
    assert.deepEqual(h.state.draftAttachments.map(a => a.name), ['next']);
    assert.equal(h.state.pendingHandoff.id, 'B');
    assert.equal(h.hostHandoff().id, 'B');
    assert.deepEqual(h.events, [['ack', 'A'], ['flush']]);
    assert.deepEqual(h.dispatched, ['First message']);
});

// Contract: closing cannot unload the sender before its committed handoff is acknowledged.
// Real failure: close used to wait only on workspace writes; ordinary send/close tests are serial.
// Use lifecycle and real session transaction with FIFO mock transport, no browser process required.
test('close waits for committed message and old ACK before detach, never dispatching the model', async t => {
    const h = await setup(t);
    const sending = h.send();
    await h.entered;
    const closing = h.close();
    const duplicateClose = h.close();
    // Drain already-queued continuations while leaving the transaction deliberately unresolved.
    for (let i = 0; i < 8; i++) await Promise.resolve();
    const beforeCommit = [...h.events];
    h.deliveries.context('B');
    h.release();
    await sending;
    assert.equal(await closing, true);
    assert.equal(await duplicateClose, true);
    assert.deepEqual(beforeCommit, []);
    assert.deepEqual(h.events, [['ack', 'A'], ['flush'], ['close']]);
    assert.equal(h.hostHandoff().id, 'B');
    assert.equal(h.state.pendingHandoff.id, 'B');
    assert.equal((await h.rows()).length, 1);
    assert.deepEqual(h.dispatched, []);
});

// Contract: a failed chat transaction cannot acknowledge a handoff or launch the model, and close
// must leave the draft available for retry; verify at the real transaction boundary, not a result stub.
test('failed save races close, rolls back, and retries as one message and one model call', async t => {
    const h = await setup(t, { fail: true });
    const sending = h.send();
    await h.entered;
    const closing = h.close();
    h.input.value += 'Follow-up';
    h.deliveries.compose('Another host draft');
    h.state.draftAttachments = [...h.state.draftAttachments, image('next')];
    h.release();
    await sending;
    assert.equal(await closing, false);
    assert.equal(h.state.isClosingAssistant, false);
    assert.deepEqual(await h.rows(), []);
    assert.deepEqual(h.state.messages, []);
    assert.deepEqual(h.dispatched, []);
    assert.deepEqual(h.events, [['failed', true]]);
    assert.equal(h.state.pendingHandoff.id, 'A');
    assert.equal(h.input.value, 'First message\n\nFollow-up\n\nAnother host draft');
    assert.deepEqual(h.state.draftAttachments.map(a => a.name), ['first', 'next']);

    await h.send();
    await h.flushHostWrites();
    assert.equal((await h.rows()).length, 1);
    assert.equal(h.dispatched.length, 1);
    assert.deepEqual(h.events, [['failed', true], ['ack', 'A'], ['flush']]);
    assert.equal(h.hostHandoff(), null);
});

// Contract: a retried message keeps the position it was sent from. Real failure: a handoff
// arriving during the failed save replaced the single pending slot, pairing A's text with B.
test('retrying a failed message keeps its own handoff; one that arrived meanwhile stays for the next', async t => {
    const h = await setup(t, { fail: true });
    const original = h.preview();
    const sending = h.send();
    await h.entered;
    h.deliveries.context('B');
    h.release();
    await sending;
    assert.deepEqual(h.events, [['failed', true]]);

    assert.equal(h.preview().handoff, original.handoff);
    await h.send();
    await h.flushHostWrites();
    const [row] = await h.rows();
    assert.equal(row.content, 'First message');
    assert.equal(row.handoff, original.handoff);
    assert.match(row.handoff, /A\.txt/);
    assert.doesNotMatch(row.handoff, /B\.txt/);
    assert.deepEqual(h.events, [['failed', true], ['ack', 'A'], ['flush']]);
    assert.equal(h.state.pendingHandoff.id, 'B');
    assert.equal(h.hostHandoff().id, 'B');
});

// Contract: the retried position belongs to the failed text, not to whatever is sent next.
test('discarding a failed message lets the next message take the current position', async t => {
    const h = await setup(t, { fail: true });
    const sending = h.send();
    await h.entered;
    h.deliveries.context('B');
    h.release();
    await sending;
    h.input.value = 'Something unrelated';
    h.state.draftAttachments = [];
    await h.send();
    const [row] = await h.rows();
    assert.equal(row.content, 'Something unrelated');
    assert.match(row.handoff, /B\.txt/);
    assert.doesNotMatch(row.handoff, /A\.txt/);
});


// A committed send waits for a close outcome, not just for the initial close intent.
// Otherwise a failed workspace flush keeps the window open with a sent message and no reply.
test('a failed close after a successful send resumes one dispatch without re-acknowledging the handoff', async t => {
    const entered = Promise.withResolvers(), release = Promise.withResolvers();
    const h = await setup(t, { finishHostFlush: async () => {
        entered.resolve();
        await release.promise;
        throw new Error('fixture host flush failed');
    } });
    const sending = h.send();
    await h.entered;
    const closing = h.close();
    const duplicateClose = h.close();
    h.release();
    await entered.promise;
    h.deliveries.compose('Later draft');
    await h.send();
    assert.equal(h.input.value, 'Later draft');
    assert.deepEqual(h.dispatched, []);
    release.resolve();
    assert.equal(await closing, false);
    assert.equal(await duplicateClose, false);
    await sending;
    assert.equal(h.state.isClosingAssistant, false);
    assert.equal((await h.rows()).length, 1);
    assert.deepEqual(h.events, [['ack', 'A'], ['flush']]);
    assert.deepEqual(h.dispatched, ['First message']);
});

// Contract: an accepted asynchronous upload survives the save boundary and the retry total stays
// within the attachment limit. A simple draft test never crosses the FileReader completion edge.
test('reader completion across a failed save keeps admitted files within the attachment limit', async t => {
    const h = await setup(t, { fail: true });
    const readers = new Map();
    const originalReader = Object.getOwnPropertyDescriptor(globalThis, 'FileReader');
    Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: class {
        readAsDataURL(file) { readers.set(file.name, this); }
    } });
    t.after(() => {
        if (originalReader) Object.defineProperty(globalThis, 'FileReader', originalReader);
        else delete globalThis.FileReader;
    });
    const append = name => h.appendDraftImageFiles([image(name)]);
    const finish = name => {
        const reader = readers.get(name);
        reader.result = image(name).dataUrl;
        reader.onload();
    };
    const ongoing = append('reader before send');
    const sending = h.send();
    await h.entered;
    const newer = append('reader after send');
    const overflow = append('overflow');
    const admitted = [...readers.keys()];
    for (const name of admitted) finish(name);
    await Promise.all([ongoing, newer, overflow]);
    h.release();
    await sending;
    assert.deepEqual(admitted, ['reader before send', 'reader after send']);
    assert.equal(h.attachmentNotices.length, 1);
    assert.deepEqual(h.state.draftAttachments.map(a => a.name), ['first', 'reader before send', 'reader after send']);
    await h.send();
    const [row] = await h.rows();
    assert.deepEqual(row.attachments.map(a => a.name), ['first', 'reader before send', 'reader after send']);
});
