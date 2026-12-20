import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { parse } from 'acorn';
import { DREAM_RECEIPT_KEY } from '../../dream/save-proof.js';
import { createDreamRuntime } from '../../dream/runtime.js';
import { createDreamHostView } from '../../dream/host-view.js';
import { DREAM_FRAME } from '../../dream/protocol.js';
import { DREAM_MESSAGE_SOURCE_KEY } from '../../dream/message-source.js';
import { captureDreamEventSource, DREAM_EVENT_SOURCE_KEY } from '../../dream/event-source.js';

const base = 'http://127.0.0.1:8931';
const root = new URL('../../../../../../../../../', import.meta.url);
const host = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
assert.equal(host.version, '1.19.1');
const script = await readFile(new URL('public/script.js', root), 'utf8');
const groupScript = await readFile(new URL('public/scripts/group-chats.js', root), 'utf8');
const names = ['saveReply', 'saveChat', 'saveChatConditional', 'syncMesToSwipe', 'syncSwipeToMes', 'StreamingProcessor'];
const actual = parse(script, { ecmaVersion: 'latest', sourceType: 'module' }).body
    .map(node => node.declaration ?? node).filter(node => names.includes(node.id?.name));
assert.equal(actual.length, names.length);
const swipe = parse(script, { ecmaVersion: 'latest', sourceType: 'module' }).body
    .map(node => node.declaration ?? node).find(node => node.id?.name === 'swipe');
const clearMessageData = swipe?.body.body.find(node => node.id?.name === 'clearMessageData');
assert.ok(clearMessageData);
const groupSave = parse(groupScript, { ecmaVersion: 'latest', sourceType: 'module' }).body
    .find(node => node.id?.name === 'saveGroupChat');
assert.ok(groupSave);

const response = await fetch(base + '/csrf-token');
assert.equal(response.status, 200);
const cookie = response.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
const headers = { cookie, 'x-csrf-token': (await response.json()).token, 'Content-Type': 'application/json' };
const post = (path, body) => fetch(base + path, { method: 'POST', headers, body: JSON.stringify(body) });
const avatar = 'dream-fixture.png';
const filename = `dream-b-${randomUUID()}`;
const groupId = 'dream-group';
const groupFilename = `${filename}-group`;
const target = { filename, avatar, characterName: 'Dream fixture', groupId: null };
const getDisk = async (file = filename) => {
    const result = await post('/api/chats/get', { avatar_url: avatar, file_name: file });
    assert.ok(result.ok, await result.clone().text());
    return await result.json();
};
await getDisk();

const chat = [{ is_user: true, name: 'User', mes: 'Question', extra: {} }];
const input = { chat, chatId: filename, hostChatId: filename, chatMetadata: { integrity: filename, tainted: true } };
const errors = [];
let generation;
let stream;
let serverReject = false;
const events = { MESSAGE_RECEIVED: 'received', CHARACTER_MESSAGE_RENDERED: 'rendered' };
const char = { avatar, name: target.characterName, chat: filename };
Object.assign(input, { characters: [char], characterId: 0 });
const dream = createDreamRuntime({ getContext: () => input, getStream: () => stream,
    onConfirmed: owner => view.changed(owner),
    bindEvents: () => assert.fail('fixture names are already resolved'), onError: error => errors.push(error) });
const updates = [];
const first = { id: 'first', title: '初次相遇', [DREAM_EVENT_SOURCE_KEY]: 'first' };
const view = createDreamHostView({ getContext: () => input, getIdentity: context => context.chatId,
    getMemory: () => ({ events: [first] }), read: dream.read, send: data => updates.push(data),
    report: assert.fail, fullScreen() {} });
const query = action => view.request({ session: 1, identity: filename, requestId: 1, action });
const nativeFetch = globalThis.fetch;
globalThis.fetch = (path, init) => typeof path === 'string' && path.startsWith('/api/chats/')
    ? nativeFetch(base + path, serverReject ? { ...init, headers: { ...init.headers, 'x-csrf-token': 'rejected' } } : init)
    : nativeFetch(path, init);
const sandbox = vm.createContext({
    structuredClone, chat, characters: [char], this_chid: 0, selected_group: null, name2: char.name,
    groups: [{ id: groupId, chat_id: groupFilename }], group_generation_id: 1,
    chat_metadata: input.chatMetadata, isChatSaving: false,
    DEFAULT_SAVE_EDIT_TIMEOUT: 1000, generation_started: new Date(),
    getGeneratingApi: () => 'mock', getGeneratingModel: () => 'mock',
    getMessageTimeStamp: () => new Date().toISOString(),
    power_user: { trim_spaces: false, message_token_count_enabled: false },
    processImageAttachment: async () => {}, addOneMessage() {}, statMesProcess() {},
    chatElement: { find: () => ({}) }, addCopyToCodeBlocks() {}, saveLogprobsForActiveMessage() {},
    updateSwipeCounter() {}, playMessageSound() {}, getThumbnailUrl: () => 'test.png', editGroup: async () => {},
    parseReasoningInSwipes() {}, getRequestHeaders: () => headers,
    waitUntilCondition: async predicate => assert.equal(predicate(), true),
    cancelDebouncedChatSave() {}, saveTokenCache() {}, saveItemizedPrompts() {},
    getCurrentChatId: () => filename, compressRequest: async request => request,
    console: { debug() {}, warn() {}, error: error => errors.push(error) },
    t: parts => parts.join(''), toastr: { error() {} },
    event_types: events, eventSource: {
        async emit(event, messageId, messageType) {
            if (event !== events.MESSAGE_RECEIVED) return;
            dream.receive(messageId, messageType);
        },
    },
    fetch: (...args) => globalThis.fetch(...args),
});
vm.runInContext([...actual, clearMessageData].map(node => script.slice(node.start, node.end)).join('\n'), sandbox);
vm.runInContext(groupScript.slice(groupSave.start, groupSave.end), sandbox);
const control = vm.runInContext('({ saveReply, saveChatConditional, syncMesToSwipe, syncSwipeToMes, clearMessageData, StreamingProcessor })', sandbox);

function arm(type, names) {
    generation = new AbortController();
    sandbox.generation_started = new Date();
    dream.begin(type);
    dream.adopt(type, generation.signal, () => [names].flat().map(id => ({ kind: 'event', id,
        digest: captureDreamEventSource(id === first.id ? first : { id, title: id }).digest, evidence: [], causal: [] })));
}

async function confirm() {
    const end = Date.now() + 1500;
    while (!dream.read(input, chat.at(-1)) && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 10));
    assert.ok(dream.read(input, chat.at(-1)), 'receipt was never published');
}

await query('open');
assert.equal(updates.at(-1).result.rows.length, 0);
arm('normal', 'first');
await control.saveReply({ type: 'normal', getMessage: 'First reply' });
const normal = chat.at(-1).extra[DREAM_RECEIPT_KEY];
assert.equal(updates.length, 1);
await control.saveChatConditional();
await confirm();
let saved = (await getDisk()).at(-1);
assert.deepEqual(saved.extra[DREAM_RECEIPT_KEY], normal);
assert.deepEqual(saved.swipe_info[0].extra[DREAM_RECEIPT_KEY], normal);
console.log('PASS normal reply: native save and server readback preserve the exact receipt');
assert.equal(updates.at(-1).type, DREAM_FRAME.changed);
await query('refresh');
assert.deepEqual(updates.at(-1).result.rows.map(row => [row.caption, row.count]), [[first.title, 1]]);
view.close();
console.log('PASS live dream: open empty, receive reply, then publish its bubble only after the native save succeeds');

const reply = chat.at(-1);
reply.extra[DREAM_MESSAGE_SOURCE_KEY] = 'previous-source';
control.syncMesToSwipe(null);
reply.swipe_id = 1;
control.clearMessageData(reply);
arm('swipe', 'second');
await control.saveReply({ type: 'swipe', getMessage: 'Second reply' });
const swipeReceipt = chat.at(-1).extra[DREAM_RECEIPT_KEY];
await control.saveChatConditional();
await confirm();
saved = (await getDisk()).at(-1);
assert.deepEqual(saved.swipe_info[0].extra[DREAM_RECEIPT_KEY], normal);
assert.deepEqual(saved.swipe_info[1].extra[DREAM_RECEIPT_KEY], swipeReceipt);
assert.equal(saved.swipe_info[1].extra[DREAM_MESSAGE_SOURCE_KEY], undefined);
assert.equal(saved.swipe_info[0].extra[DREAM_MESSAGE_SOURCE_KEY], 'previous-source');
assert.ok(control.syncSwipeToMes(null, 0, saved));
assert.deepEqual(saved.extra[DREAM_RECEIPT_KEY], normal);
assert.ok(control.syncSwipeToMes(null, 1, saved));
assert.deepEqual(saved.extra[DREAM_RECEIPT_KEY], swipeReceipt);
console.log('PASS swipe: both persisted versions restore their own receipt with the native function');

arm('continue', ['second', 'third']);
await control.saveReply({ type: 'appendFinal', getMessage: 'Second reply continued' });
await control.saveChatConditional();
await confirm();
saved = (await getDisk()).at(-1);
assert.deepEqual(saved.swipe_info[1].extra[DREAM_RECEIPT_KEY].sources.map(item => item.id), ['second', 'third']);
assert.deepEqual(saved.swipe_info[0].extra[DREAM_RECEIPT_KEY], normal);
const confirmedContinuation = saved.extra[DREAM_RECEIPT_KEY];
arm('continue', 'not-yet-saved');
await control.saveReply({ type: 'appendFinal', getMessage: 'Second reply continued again' });
assert.deepEqual(dream.read(input, reply), confirmedContinuation);
console.log('PASS continuation: only current version accumulates new sources, without duplicates');

control.syncMesToSwipe(null);
reply.swipe_id = reply.swipes.length;
control.clearMessageData(reply);
dream.begin('swipe');
await control.saveReply({ type: 'swipe', getMessage: 'Another version without story recall' });
await control.saveChatConditional();
saved = (await getDisk()).at(-1);
assert.equal(saved.extra[DREAM_RECEIPT_KEY], undefined);
assert.equal(saved.swipe_info[2].extra[DREAM_RECEIPT_KEY], undefined);
assert.deepEqual(saved.swipe_info[0].extra[DREAM_RECEIPT_KEY], normal);
console.log('PASS no-recall swipe: a new candidate does not inherit the previous receipt or erase the original version');

chat.push({ is_user: true, name: 'User', mes: 'Another question', extra: {} });
arm('normal', 'stream-error');
await control.saveReply({ type: 'normal', getMessage: 'Partial reply', fromStreaming: true });
stream = Object.assign(Object.create(control.StreamingProcessor.prototype), {
    messageId: chat.length - 1, type: 'normal', abortController: new AbortController(),
    isFinished: false, markUIGenStopped() {},
});
stream.onErrorStreaming();
assert.equal(chat.at(-1).extra[DREAM_RECEIPT_KEY], undefined);
await control.saveChatConditional();
assert.equal(dream.read(input, chat.at(-1)), null);
assert.equal((await getDisk()).at(-1).extra[DREAM_RECEIPT_KEY], undefined);
console.log('PASS interrupted stream: native error notification and a later save do not leave a receipt');
stream = null;

chat.push({ is_user: true, name: 'User', mes: 'Third question', extra: {} });
arm('normal', 'rejected-write');
await control.saveReply({ type: 'normal', getMessage: 'Unsaved reply' });
serverReject = true;
await control.saveChatConditional();
assert.equal(dream.read(input, chat.at(-1)), null);
assert.equal(errors.length, 1);
assert.equal((await getDisk()).at(-1).mes, 'Partial reply');
console.log('PASS rejected save: native save returns normally but no receipt is confirmed or read back');
serverReject = false;

dream.clear();
chat.length = 0;
chat.push({ is_user: true, name: 'User', mes: 'Group question', extra: {} });
Object.assign(input, { chatId: groupFilename, hostChatId: groupFilename, groupId,
    chatMetadata: { integrity: groupFilename, tainted: true } });
sandbox.chat_metadata = input.chatMetadata;
sandbox.selected_group = groupId;
arm('normal', 'group-event');
await control.saveReply({ type: 'normal', getMessage: '...', fromStreaming: true });
stream = Object.assign(Object.create(control.StreamingProcessor.prototype), {
    messageId: chat.length - 1, type: 'normal', abortController: new AbortController(),
    isFinished: true, markUIGenStopped() {}, swipes: ['Other group answer'], messageLogprobs: [],
    reasoningHandler: { finish: async () => {} },
    onProgressStreaming: async (floor, text) => { chat[floor].mes = text; },
});
await stream.onFinishStreaming(stream.messageId, 'Group answer');
await confirm();
const groupRead = await post('/api/chats/group/get', { id: groupFilename });
assert.ok(groupRead.ok);
saved = (await groupRead.json()).at(-1);
assert.equal(saved.extra[DREAM_RECEIPT_KEY].sources[0].id, 'group-event');
assert.equal(saved.swipe_info.length, 2);
assert.deepEqual(saved.swipe_info[0].extra[DREAM_RECEIPT_KEY], saved.extra[DREAM_RECEIPT_KEY]);
assert.deepEqual(saved.swipe_info[1].extra[DREAM_RECEIPT_KEY], saved.extra[DREAM_RECEIPT_KEY]);
console.log('PASS group streaming success: native save preserves the current and alternative receipts');
dream.clear();
globalThis.fetch = nativeFetch;
