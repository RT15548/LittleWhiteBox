import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { setImmediate } from 'node:timers';
import { build } from 'esbuild';

// Exercise the frame handlers and real templates; isolate only host and model I/O.
const entry = new URL('../story-outline.js', import.meta.url);
const stubs = {
    'host.js': 'export const resolveTextApi = () => f.preset, generateFeatureText = f.generate, handleTextApiRequest = null;',
    'repository.js': 'export const getTextApiRepository = null;',
    'model.js': "export const HOST_PROVIDER = 'sillytavern-current';",
    'script.js': 'export const chat_metadata=f.metadata, getMaxContextSize=()=>8192, getRequestHeaders=()=>({}), eventSource={emit:async ()=>{}}, event_types={}, processCommands=async cmd=>f.commands.push(cmd);',
    'group-chats.js': 'export const saveGroupChat=async id=>{f.groupId=id}, editGroup=async id=>{f.groups=[{id,chat_id:f.context.chatId,chat_metadata:structuredClone(f.metadata)}]};',
    'slash-commands.js': 'export const sendMessageAs=async (args,text)=>f.commands.push(text);',
    'st-context.js': 'export const getContext=()=>f.context;',
    'authors-note.js': 'export const NOTE_MODULE_NAME="note";',
    'world-info.js': `export const world_info_include_names=true, world_names=["book","extra"], world_info={charLore:[{name:"Rin",extraBooks:["extra"]}]},
        createWorldInfoEntry=null, worldInfoCache=f.cache=new Map(), world_info_position={atDepth:4},
        newWorldInfoEntryTemplate={role:0,displayIndex:null,characterFilter:null}, setWIOriginalDataValue=()=>{},
        loadWorldInfo=async key=>structuredClone(worldInfoCache.get(key) ?? f.books[key]);`,
    'extensions.js': 'export const extension_settings={box:{enabled:true,storyOutline:{enabled:true}}};',
    'constants.js': 'export const EXT_ID="box", extensionFolderPath="box";',
    'event-manager.js': 'export const createModuleEvents=()=>({}), event_types={};',
    'message-button-ownership.js': 'export const createMessageButtonOwnership=()=>({});',
    'server-storage.js': 'export const StoryOutlineStorage={getStrict:async k=>f.config[k],updateAndSave:async fn=>fn(f.config)};',
    'openai.js': 'export const promptManager=null;',
    'iframe-messaging.js': 'export const postToIframe=(_,msg)=>f.replies.push(msg), isTrustedMessage=()=>true;',
};
const bundle = await build({
    stdin: { contents: readFileSync(entry, 'utf8') + '\nframeReady=true; startSession(); export { dispatch, getOutlineStore as testStore };',
        resolveDir: fileURLToPath(new URL('.', entry)) },
    bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent',
    plugins: [{ name: 'outline-host', setup(api) {
        api.onResolve({ filter: /\.js$/ }, ({ path }) => {
            const name = path.split('/').at(-1);
            if (Object.hasOwn(stubs, name)) return { path: name, namespace: 'host' };
        });
        api.onLoad({ filter: /.*/, namespace: 'host' }, ({ path }) => ({ contents: stubs[path] }));
    } }],
});

const valid = { world: { news: [] }, maps: { outdoor: { nodes: [{ name: 'port' }] } } };
function fixture(mode = 'assist', count = 2, groupId) {
    const f = {
        writes: [], replies: [], commands: [], config: {}, books: {}, requests: [], scans: [], saves: 0, metadata: {}, preset: { provider: 'openai-compatible' },
        context: {
            reloadWorldInfoEditor: name => { if (f.editor?.name === name) f.editor.data = structuredClone(f.books[name]); },
            saveMetadata: async () => { f.saves++; f.saved = structuredClone(f.metadata); },
            groupId, chatId: 'test', characters: [{ chat: 'test', avatar: 'Rin.png', name: 'Rin', data: { extensions: { world: 'book' } } }], characterId: 0,
            name1: 'Player', name2: 'Rin', symbols: { ignore: Symbol() }, extensionPrompts: { note: { value: 'original' } },
            chat: [{ mes: 'outside' }, { is_system: true, mes: 'hidden' }, { mes: 'recent $& {{user}}' }],
            getCharacterCardFields: () => ({ description: 'captain $&', persona: 'navigator' }),
            async getWorldInfoPrompt(scan, max, dry, fields) {
                f.scans.push({ scan, dry, fields });
                this.extensionPrompts.note = { value: 'lore\noriginal' };
                return { worldInfoBefore: 'island', worldInfoAfter: 'lighthouse', worldInfoDepth: [{ entries: ['pier'] }],
                    worldInfoExamples: [], anBefore: ['lore'], anAfter: [] };
            },
        },
        async generate(feature, { messages, prepared }, preset) {
            f.requests.push({ feature, messages, prepared, preset });
            if (f.response instanceof Error) throw f.response;
            return { text: await (f.response ?? JSON.stringify(valid)), truncated: f.truncated };
        },
    };
    const box = { f, structuredClone, AbortController,
        fetch: async (url, options) => {
            if (url === '/api/chats/get' && f.offline) throw new Error('offline');
            const { name, data } = JSON.parse(options.body);
            if (url === '/api/worldinfo/edit') {
                f.writes.push(name);
                f.books[name] = data;
                if (f.lostReceipt) throw new Error('connection lost');
            }
            const body = {
                '/api/chats/get': [{ chat_metadata: f.saved }],
                '/api/chats/group/get': [{ mes: 'old group' }],
                '/api/groups/all': f.groups,
                '/api/worldinfo/get': f.books[name],
                '/api/worldinfo/edit': { ok: true },
            }[url];
            return { ok: true, json: async () => structuredClone(body) };
        }, module: { exports: {} }, console, $: () => ({ on() {}, hide() {} }), jQuery() {}, setTimeout: fn => fn(),
        document: { addEventListener() {}, getElementById: id => id.endsWith('-iframe') ? { contentWindow: {} } : null }, window: { addEventListener() {} },
        localStorage: { getItem: key => JSON.stringify(key.endsWith('GlobalSettings') ? { mode } : { historyCount: count }) } };
    runInNewContext(bundle.outputFiles[0].text, box);
    f.store = box.module.exports.testStore();
    f.prompt = box.module.exports.formatOutlinePrompt;
    f.run = async (type = 'GENERATE_WORLD', data = {}) => {
        await box.module.exports.dispatch({ type, requestId: 'world', ...data });
        return f.replies.at(-1);
    };
    return f;
}

// Wrong story or unintended chat disclosure: independent requests use only the
// selected context; pre-expanded messages are identical on the host route.
test('world generation binds the selected preset and expands card, lore and history once', async () => {
    const f = fixture();
    assert.equal((await f.run()).success, true);
    const request = f.requests[0];
    assert.equal(request.preset, f.preset);
    const text = request.messages.map(m => m.content).join('\n');
    for (const part of ['captain $&', 'navigator', 'Player', 'island', 'pier', 'lighthouse', 'recent $& {{user}}']) {
        assert.ok(text.includes(part), part);
    }
    assert.doesNotMatch(text, /outside|hidden|undefined|\{\$history|\{\$worldInfo/);
    assert.equal(f.scans.length, 1);
    assert.equal(f.scans[0].dry, true);
    assert.equal(f.scans[0].fields.characterDescription, 'captain $&');
    assert.equal(f.context.extensionPrompts.note.value, 'original');
    const empty = fixture('assist', 0);
    await empty.run();
    assert.equal(empty.scans[0].scan.length, 0);
    assert.doesNotMatch(JSON.stringify(empty.requests), /recent|\{\$history/);
    f.preset = { provider: 'sillytavern-current' };
    await f.run();
    assert.equal(f.scans.length, 2);
    assert.equal(f.requests[1].prepared, true);
    assert.equal(JSON.stringify(f.requests[1].messages[2]), JSON.stringify(request.messages[2]));
});

// Paid retry and data loss: distinguish provider, malformed and incomplete
// replies, preserve the old world, and retry only the missing second step.
test('failed world requests keep the actual reason and never replace stored data', async () => {
    const f = fixture();
    const reasons = new Set();
    const limited = Object.assign(new Error('quota exceeded'), { status: 429 });
    for (const response of [limited, '', 'invalid', '{"world":{}}', '{"world":{},"maps":{"outdoor":{}}}']) {
        f.response = response;
        const result = await f.run();
        assert.ok(result.error);
        if (response instanceof Error) {
            assert.match(result.error, /429/);
            assert.ok(result.error.includes(limited.message));
        }
        assert.ok(!result.retryStep2);
        reasons.add(result.error);
    }
    assert.equal(reasons.size, 5);
    assert.equal(f.saves, 0);
    assert.equal(f.requests.length, 5);
});

test('story mode can reuse its paid outline after a second-step request failure', async () => {
    const f = fixture('story');
    const answers = ['{"meta":{"truth":{"background":"island-origin"}}}', new Error('HTTP 429'), JSON.stringify(valid)];
    Object.defineProperty(f, 'response', { get: () => answers[f.requests.length - 1] });
    assert.equal((await f.run()).retryStep2, true);
    assert.equal(f.saves, 0);
    const result = await f.run('RETRY_WORLD_GEN_STEP2');
    assert.equal(result.worldData.meta.truth.background, 'island-origin');
    assert.equal(f.requests.length, 3);
    assert.match(JSON.stringify(f.requests[2]), /island-origin/);
    assert.equal(f.saves, 1);
});

// Unchecked map data must stay out of the main chat without losing the board's map.
test('the outdoor checkbox controls inclusion in prose independently of world generation', async () => {
    const f = fixture();
    f.store.dataChecked.outdoor = false;
    const { worldData } = await f.run();
    assert.equal(worldData.maps.outdoor.nodes[0].name, 'port');
    f.store.outlineData = { outdoor: { ...worldData.maps.outdoor, description: 'quiet harbor' } };
    assert.doesNotMatch(f.prompt(), /quiet harbor/);
    f.store.dataChecked.outdoor = true;
    assert.match(f.prompt(), /quiet harbor/);
});

// A chat switch during lore lookup must not send another chat's details to the model.
test('switching chats during context preparation cancels the pending request', async () => {
    const f = fixture();
    const scan = f.context.getWorldInfoPrompt.bind(f.context);
    f.context.getWorldInfoPrompt = async (...args) => {
        f.metadata.extensions = {};
        return scan(...args);
    };
    assert.ok((await f.run()).error);
    assert.equal(f.requests.length, 0);
    assert.equal(f.saves, 0);
});

// Paying twice / losing a previous world: incomplete steps cannot commit.
test('truncated or empty drafts do not start a second call; invalid maps preserve the old board', async () => {
    const f = fixture('story');
    f.store.outlineData.world = { news: [{ title: 'old', content: 'retained' }] };
    for (const [response, truncated] of [['{}', false], ['{"meta":{"truth":{"background":"x"}},', true]]) {
        f.truncated = truncated;
        f.response = response;
        assert.ok((await f.run()).error);
    }
    assert.equal(f.requests.length, 2);
    f.truncated = false;
    Object.defineProperty(f, 'response', { get: () => f.requests.length === 3
        ? '{"meta":{"truth":{"background":"valid"}}}' : '{"world":{"news":[]},"maps":{"outdoor":{"nodes":[]}}}' });
    assert.ok((await f.run()).retryStep2);
    assert.equal(f.saves, 0);
    assert.equal(f.store.outlineData.world.news[0].title, 'old');
});

test('closing mid-flight does not lose contacts, a second click does not send another request', async () => {
    const f = fixture();
    f.store.outlineData.contacts = [{ name: 'Alice', waitingAt: 'old' }];
    f.store.outlineData.sceneSetup = { sideStory: { Facade: 'stale' } };
    let finish;
    f.response = new Promise(resolve => { finish = resolve; });
    const pending = f.run();
    await new Promise(resolve => setImmediate(resolve));
    await f.run('CLOSE_PANEL');
    assert.ok((await f.run()).error);
    finish(JSON.stringify(valid));
    await pending;
    assert.equal(f.requests.length, 1);
    const saved = f.saved.extensions.box.storyOutline.outlineData;
    assert.equal(saved.contacts[0].name, 'Alice');
    assert.equal(saved.contacts[0].waitingAt, undefined);
    assert.equal(saved.sceneSetup, null);
    assert.equal(saved.outdoor.nodes[0].name, 'port');
    assert.equal(f.saves, 1);
});

// Incorrect state after an action changes subsequent context and saves.
test('news, simulation and travel update only the fields each action owns', async () => {
    const f = fixture();
    await f.run();
    f.store.outlineData.indoor = { port: { name: 'port', description: 'pier' } };
    f.store.playerLocation = 'island';
    f.store.outlineData.sceneSetup = { sideStory: { Facade: 'old' } };
    const before = f.store.simulationTarget;
    await f.run('SCENE_SWITCH', { targetLocationName: 'port' });
    assert.equal(f.store.simulationTarget, before - 1);
    assert.equal(f.store.outlineData.sceneSetup, null);
    assert.equal(f.requests.length, 1);
    f.response = '{"news":[{"title":"fresh","content":"weather"}]}';
    await f.run('REFRESH_WORLD_NEWS');
    assert.match(f.prompt(), /fresh/);
    assert.equal(f.store.outlineData.outdoor.nodes[0].name, 'port');
    f.response = '{}';
    assert.ok((await f.run('SIMULATE_WORLD')).error);
    assert.equal(f.store.stage, 0);
    f.response = '{"world":{"news":[{"title":"new","content":"article"}]}}';
    await f.run('SIMULATE_WORLD');
    assert.equal(f.store.stage, 1);
    assert.equal(f.saved.extensions.box.storyOutline.stage, 1);
});

// Contact isolation: an invitation cannot replace history and errors never enter lore.
test('same UID in two books requires explicit selection, then updates only the chosen book', async () => {
    const f = fixture();
    const contact = { worldbookUid: '1', name: 'Bob' };
    f.store.outlineData.contacts = [contact];
    f.books.book = { entries: { 1: { key: ['Alice'], content: 'Alice' } } };
    f.books.extra = { entries: { 1: { key: ['Bob'], content: 'Bob\n[SMS_HISTORY_START]\n["Bob:old"]\n[SMS_HISTORY_END]' } } };
    assert.ok((await f.run('LOAD_SMS_HISTORY', contact)).error);
    const target = { ...contact, worldbook: 'extra' };
    await f.run('ADD_CONTACT', { uid: '1', ...target });
    f.response = '{"invite":false,"reply":"later"}';
    const result = await f.run('SEND_INVITE', { ...target, targetLocation: 'port' });
    assert.equal(result.history.messages[0].text, 'old');
    assert.equal(f.books.book.entries[1].content, 'Alice');
    assert.match(f.books.extra.entries[1].content, /Bob:later/);
    const content = f.books.extra.entries[1].content;
    f.response = new Error('HTTP 429');
    assert.ok((await f.run('SEND_SMS', { ...target, userMessage: 'hello' })).error);
    assert.equal(f.books.extra.entries[1].content, content);
});

test('SMS compression excludes the main chat and retains the latest uncompressed messages', async () => {
    const f = fixture();
    const target = { worldbookUid: '__CHARACTER_CARD__' };
    const messages = Array.from({ length: 26 }, (_, i) => ({ type: 'sent', text: i ? 'sms-' + i : '{$history2}' }));
    f.metadata.LittleWhiteBox_StoryOutline = { characterContactSmsHistory: { messages, summaries: {}, summarizedCount: 0 } };
    f.response = '{"summary":"prior"}';
    await f.run('COMPRESS_SMS', target);
    assert.doesNotMatch(JSON.stringify(f.requests[0]), /recent/);
    assert.match(JSON.stringify(f.requests[0]), /\{\$history2\}/);
    f.response = '{"reply":"ok"}';
    await f.run('SEND_SMS', { ...target, userMessage: 'hi' });
    const payload = JSON.stringify(f.requests[1]);
    for (const part of ['prior', 'sms-22', 'sms-25']) assert.ok(payload.includes(part));
    assert.doesNotMatch(payload, /sms-21/);
    assert.equal(f.saved.LittleWhiteBox_StoryOutline.characterContactSmsHistory.messages.length, 28);
});

// A swallowed host save failure cannot replace the active board or signal success.
test('a successful return from the host still requires the saved board to match', async () => {
    const f = fixture();
    f.store.playerLocation = 'old';
    f.context.saveMetadata = async () => { f.saved = {}; };
    assert.ok((await f.run()).error);
    assert.equal(f.store.playerLocation, 'old');
    assert.equal(f.store.outlineData.outdoor, null);
});

// A character invitation must survive a reload and fire only on arrival.
test('the character card keeps one pending meeting until arrival', async () => {
    const f = fixture();
    f.store.outlineData.indoor = { pier: { name: 'pier', description: 'port' } };
    f.response = '{"invite":true,"reply":"ok"}';
    await f.run('SEND_INVITE', { worldbookUid: '__CHARACTER_CARD__', targetLocation: 'pier' });
    assert.equal(f.saved.extensions.box.storyOutline.outlineData.cardWaitingAt, 'pier');
    await f.run('SCENE_SWITCH', { targetLocationName: 'pier' });
    assert.equal(f.saved.extensions.box.storyOutline.outlineData.cardWaitingAt, undefined);
    assert.match(f.commands.at(-1), /Rin/);
});

// A legacy UID is not an identity. Never copy Alice's history to Bob's entry.
test('adding a different person with a legacy UID keeps the two histories separate', async () => {
    const f = fixture();
    const alice = { name: 'Alice', worldbookUid: '1', messages: [{ type: 'sent', text: 'private' }] };
    f.store.outlineData.contacts = [alice];
    f.books.book = { entries: { 1: { key: ['Alice'], content: 'Alice' } } };
    f.books.extra = { entries: { 1: { key: ['Bob'], content: 'Bob' } } };
    const bob = { name: 'Bob', worldbookUid: '1', worldbook: 'extra' };
    await f.run('ADD_CONTACT', { uid: '1', ...bob });
    f.response = '{"reply":"ok"}';
    await f.run('SEND_SMS', { ...bob, userMessage: 'hi' });
    assert.equal(f.store.outlineData.contacts.length, 2);
    assert.equal(f.store.outlineData.contacts[0].messages[0].text, 'private');
    assert.doesNotMatch(f.books.extra.entries[1].content, /Alice|private/);
    assert.match(f.books.extra.entries[1].content, /Bob:ok/);
    assert.deepEqual(f.writes, ['extra']);
    assert.equal(f.saves, 1);
});

// A lost receipt or partial commit must not repeat the paid request or append another invite.
test('retry verifies the written book and saves only the missing chat state', async () => {
    const f = fixture();
    const bob = { name: 'Bob', worldbookUid: '1', worldbook: 'book' };
    f.store.outlineData.contacts = [bob];
    f.books.book = { entries: { 1: { key: ['Bob'], content: 'Bob' } } };
    f.response = '{"invite":true,"reply":"ok"}';
    const save = f.context.saveMetadata;
    f.context.saveMetadata = async () => { f.saved = {}; };
    f.lostReceipt = true;
    assert.equal((await f.run('SEND_INVITE', { ...bob, targetLocation: 'pier' })).type, 'SAVE_PENDING');
    f.lostReceipt = false;
    assert.equal((await f.run('RETRY_SAVE')).bookSaved, true);
    assert.equal(f.store.outlineData.contacts[0].waitingAt, undefined);
    f.context.saveMetadata = save;
    assert.equal((await f.run('RETRY_SAVE')).success, true);
    assert.equal(f.saved.extensions.box.storyOutline.outlineData.contacts[0].waitingAt, 'pier');
    assert.equal(f.requests.length, 1);
    assert.deepEqual(f.writes, ['book']);
    assert.equal(f.books.book.entries[1].content.match(/Bob:ok/g).length, 1);
});

// A nested object inside a cut-off reply cannot buy step two or overwrite the old board.
test('host replies require a complete document; retrying storage reuses both paid steps', async () => {
    const f = fixture('story');
    f.store.outlineData.meta = { truth: { background: 'old' } };
    f.preset = { provider: 'sillytavern-current' };
    const answers = ['{"meta":{"truth":{"background":"cut"},"user_guide":{"guides":["inc',
        '{"meta":{"truth":{"background":"done"}}}', JSON.stringify(valid)];
    Object.defineProperty(f, 'response', { get: () => answers[f.requests.length - 1] });
    assert.ok((await f.run()).error);
    assert.equal(f.requests.length, 1);
    const save = f.context.saveMetadata;
    f.context.saveMetadata = async () => { f.saved = {}; };
    assert.equal((await f.run()).type, 'SAVE_PENDING');
    assert.equal(f.store.outlineData.meta.truth.background, 'old');
    f.context.saveMetadata = save;
    await f.run('CLOSE_PANEL');
    assert.equal((await f.run('RETRY_SAVE')).success, true);
    assert.equal(f.saved.extensions.box.storyOutline.outlineData.meta.truth.background, 'done');
    assert.equal(f.requests.length, 3);
});

// A partial simulation must not erase guidance or unrelated scene state.
test('story simulation updates individual nested fields', async () => {
    const f = fixture('story');
    f.store.outlineData.world = { news: [{ title: 'old', content: 'retained' }] };
    f.store.outlineData.meta = { user_guide: { guides: ['keep'] }, atmosphere: { current: { npc_attitudes: 'calm' } } };
    f.response = '{"meta":{"user_guide":{"current_state":"new"},"atmosphere":{"current":{"environmental":"rain"}}}}';
    assert.equal((await f.run('SIMULATE_WORLD')).success, true);
    const meta = f.saved.extensions.box.storyOutline.outlineData.meta;
    assert.equal(meta.user_guide.guides[0], 'keep');
    assert.equal(meta.user_guide.current_state, 'new');
    assert.equal(meta.atmosphere.current.npc_attitudes, 'calm');
    assert.equal(meta.atmosphere.current.environmental, 'rain');
});

// 1.14 group files hold messages only. Verify the matching group's metadata before narrating.
test('legacy group confirmation uses the captured group and chat', async () => {
    const f = fixture('assist', 2, 'team');
    f.store.outlineData.indoor = { pier: { name: 'pier', description: 'port' } };
    assert.equal((await f.run('SCENE_SWITCH', { targetLocationName: 'pier' })).success, true);
    assert.equal(f.groupId, 'team');
    assert.equal(f.groups[0].chat_metadata.extensions.box.storyOutline.playerLocation, 'pier');
    assert.equal(f.commands.length, 1);
});

// A recycled entry must never receive someone else's messages, including clear and invite.
test('a bound contact must still match the selected book entry', async () => {
    const f = fixture();
    const alice = { name: 'Alice', worldbookUid: '1', worldbook: 'book' };
    f.store.outlineData.contacts = [alice];
    f.books.book = { entries: { 1: { key: ['Bob'], comment: 'Alice', content: 'Bob' } } };
    for (const type of ['LOAD_SMS_HISTORY', 'EDIT_SMS', 'SEND_SMS', 'SEND_INVITE']) {
        assert.ok((await f.run(type, { ...alice, clear: true, userMessage: 'private' })).error);
    }
    assert.equal(f.requests.length, 0);
    assert.deepEqual(f.writes, []);
});

// A later whole-book edit from the host must not erase confirmed messages.
test('the selected editor sees a confirmed SMS even after a lost receipt', async () => {
    const f = fixture();
    const bob = { name: 'Bob', worldbookUid: '1', worldbook: 'book' };
    f.store.outlineData.contacts = [bob];
    f.books.book = { entries: { 1: { uid: 1, key: ['Bob'], content: 'bio' }, 2: { uid: 2, content: 'old' } } };
    f.editor = { name: 'book', data: structuredClone(f.books.book) };
    for (const entry of Object.values(f.editor.data.entries)) {
        Object.assign(entry, { role: null, displayIndex: entry.uid, characterFilter: { isExclude: false, names: [], tags: [] } });
    }
    f.cache.set('book', f.editor.data);
    f.lostReceipt = true;
    f.response = '{"reply":"ok"}';
    assert.equal((await f.run('SEND_SMS', { ...bob, userMessage: 'hi' })).type, 'SAVE_PENDING');
    assert.equal((await f.run('DISCARD_SAVE')).success, true);
    f.editor.data.entries[2].content = 'new';
    f.books.book = structuredClone(f.editor.data);
    f.cache.clear();
    assert.equal((await f.run('LOAD_SMS_HISTORY', bob)).messages[1].text, 'ok');
    assert.deepEqual(f.writes, ['book']);
});

// No second charge for an unusable draft; previously broken boards must remain repairable.
test('invalid layers cannot enter a board or prevent editing an old one', async () => {
    const f = fixture('story');
    const bad = { truth: { background: 'bg' }, onion_layers: { L1_The_Veil: [null] } };
    f.response = JSON.stringify({ meta: bad });
    assert.ok((await f.run()).error);
    assert.equal(f.requests.length, 1);
    assert.ok((await f.run('EDIT_DATA', { key: 'meta', value: bad })).error);
    assert.equal(f.saves, 0);
    f.store.outlineData.meta = bad;
    assert.equal((await f.run('EDIT_DATA', { key: 'meta', value: null })).success, true);
    assert.equal(f.saved.extensions.box.storyOutline.outlineData.meta, null);
});

// Ignore editor defaults, never an unsaved change to a different entry in the same book.
test('retry merges a completed editor save without reissuing the SMS', async () => {
    const f = fixture();
    const bob = { name: 'Bob', worldbookUid: '1', worldbook: 'book' };
    f.store.outlineData.contacts = [bob];
    f.books.book = { entries: { 1: { uid: 1, key: ['Bob'], content: 'bio' }, 2: { uid: 2, content: 'before' } } };
    const edited = structuredClone(f.books.book);
    edited.entries[2].content = 'after';
    f.cache.set('book', edited);
    f.response = '{"reply":"ok"}';
    assert.equal((await f.run('SEND_SMS', { ...bob, userMessage: 'hi' })).type, 'SAVE_PENDING');
    assert.deepEqual(f.writes, []);
    f.books.book = structuredClone(edited);
    assert.equal((await f.run('RETRY_SAVE')).success, true);
    assert.equal(f.books.book.entries[2].content, 'after');
    assert.equal(f.requests.length, 1);
    assert.deepEqual(f.writes, ['book']);
});

// A lost read must not turn a discarded trip into a later autosave, or reverse a saved one.
test('discard checks the original trip receipt and narrates only confirmed arrivals', async () => {
    for (const committed of [false, true]) {
        const f = fixture();
        f.store.playerLocation = 'old';
        f.store.outlineData.indoor = { pier: { name: 'pier', description: 'port' } };
        const save = f.context.saveMetadata;
        await save();
        if (!committed) f.context.saveMetadata = async () => {};
        f.offline = true;
        assert.equal((await f.run('SCENE_SWITCH', { targetLocationName: 'pier' })).type, 'SAVE_PENDING');
        assert.equal((await f.run('DISCARD_SAVE')).type, 'SAVE_PENDING');
        f.offline = false;
        const result = await f.run('DISCARD_SAVE');
        assert.equal(committed ? result.success : result.discarded, true);
        assert.equal(f.saves, committed ? 2 : 1);
        await save();
        assert.equal(f.saved.extensions.box.storyOutline.playerLocation, committed ? 'pier' : 'old');
        assert.equal(f.commands.length, committed ? 1 : 0);
    }
});
