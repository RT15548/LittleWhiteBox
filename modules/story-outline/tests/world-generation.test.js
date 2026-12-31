import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import { setImmediate } from 'node:timers';
import { build } from 'esbuild';
import { currentScene, editBase, entrance, mapBackup, sceneAt, sceneById, sceneTarget, siteById } from '../outline-map.js';
import { firstWrite340, mixed347, sparse340, visit340 } from './legacy-boards.js';

// Exercise the frame handlers and real templates; isolate only host and model I/O.
const entry = new URL('../story-outline.js', import.meta.url);
const stubs = {
    'host.js': 'export const resolveTextApi = () => f.preset, generateFeatureText = f.generate, handleTextApiRequest = null;',
    'repository.js': 'export const getTextApiRepository = null;',
    'model.js': "export const HOST_PROVIDER = 'sillytavern-current';",
    'script.js': 'export const isChatSaving=false, chat_metadata=f.metadata, getMaxContextSize=()=>8192, getRequestHeaders=()=>({}), eventSource={emit:async ()=>{}}, event_types={}, processCommands=async cmd=>f.commands.push(cmd);',
    'utils.js': 'export const getStringHash=s=>Array.from(s).reduce((hash,ch)=>(31*hash+ch.codePointAt(0))>>>0,0), waitUntilCondition=async condition=>{if(!condition())throw new Error("busy")};',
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
function fixture(mode = 'assist', count = 2, groupId, metadata = {}) {
    const f = {
        writes: [], replies: [], commands: [], config: {}, books: {}, requests: [], scans: [], saves: 0, metadata: structuredClone(metadata), preset: { provider: 'openai-compatible' },
        context: {
            reloadWorldInfoEditor: name => { if (f.editor?.name === name) f.editor.data = structuredClone(f.books[name]); },

            groupId, chatId: 'test', characters: [{ chat: 'test', avatar: 'Rin.png', name: 'Rin', data: { extensions: { world: 'book' } } }], characterId: groupId ? undefined : 0,
            name1: 'Player', name2: groupId ? '' : 'Rin', symbols: { ignore: Symbol() }, extensionPrompts: { note: { value: 'original' } },
            chat: [{ mes: 'outside' }, { is_system: true, mes: 'hidden' }, { mes: 'recent $& {{user}}' }],
            getCharacterCardFields: () => ({ description: 'captain $&', persona: 'navigator' }),
            async getWorldInfoPrompt(scan, max, dry, fields) {
                f.scans.push({ scan, dry, fields });
                this.extensionPrompts.note = { value: 'lore\noriginal' };
                return { worldInfoBefore: 'island', worldInfoAfter: 'lighthouse', worldInfoDepth: [{ entries: ['pier'] }],
                    worldInfoExamples: [], anBefore: ['lore'], anAfter: [] };
            },
        },
        async saveChat(request) {
            f.saves++;
            if (request) {
                assert.equal(request.file_name, f.context.chatId);
                assert.equal(request.avatar_url, f.context.characters[0].avatar);
                assert.equal(request.force, false);
                f.saved = request.chat[0].chat_metadata;
                f.rows = request.chat.slice(1);
            } else f.sync();
            if (f.dropReceipt) f.offline = true;
        },
        async generate(feature, { messages, prepared }, preset) {
            f.requests.push({ feature, messages, prepared, preset });
            if (f.response instanceof Error) throw f.response;
            return { text: await (f.response ?? JSON.stringify(valid)), truncated: f.truncated };
        },
    };
    const box = { f, structuredClone, AbortController, crypto: globalThis.crypto,
        fetch: async (url, options) => {
            if (url.startsWith('/api/chats/') && f.offline) throw new Error('offline');
            const request = JSON.parse(options.body);
            const { name, data } = request;
            if (url === '/api/chats/save') await f.saveChat(request);
            if (url === '/api/groups/edit') {
                f.groupId = request.id;
                f.groups = [request];
                f.saves++;
                if (f.dropReceipt) f.offline = true;
            }
            if (url === '/api/chats/group/save') {
                assert.equal(request.id, f.context.chatId);
                f.groupFile = request.chat;
                f.saves++;
                if (f.dropReceipt) f.offline = true;
            }
            if (url === '/api/worldinfo/edit') {
                f.writes.push(name);
                f.books[name] = data;
                if (f.lostReceipt) throw new Error('connection lost');
            }
            const body = {
                '/api/chats/get': [{ chat_metadata: f.saved }, ...f.rows],
                '/api/chats/save': { ok: true },
                '/api/chats/group/get': f.groupFile ?? f.rows,
                '/api/groups/all': f.groups,
                '/api/groups/edit': { ok: true },
                '/api/chats/group/save': { ok: true },
                '/api/worldinfo/get': f.books[name],
                '/api/worldinfo/edit': { ok: true },
            }[url];
            return { ok: true, json: async () => structuredClone(body) };
        }, module: { exports: {} }, console, $: () => ({ on() {}, hide() {} }), jQuery() {}, setTimeout: fn => fn(),
        document: { addEventListener() {}, getElementById: id => id.endsWith('-iframe') ? { contentWindow: {} } : null }, window: { addEventListener() {} },
        localStorage: { getItem: key => JSON.stringify(key.endsWith('GlobalSettings') ? { mode } : { historyCount: count }) } };
    runInNewContext(bundle.outputFiles[0].text, box);
    Object.defineProperty(f, 'store', { get: box.module.exports.testStore });
    f.prompt = box.module.exports.formatOutlinePrompt;
    f.sync = () => {
        f.saved = structuredClone(f.metadata);
        f.rows = structuredClone(f.context.chat);
    };
    f.run = async (type = 'GENERATE_WORLD', data = {}) => {
        if (!f.saved) f.sync();
        if (groupId && !f.groups) f.groups = [{ id: groupId, chat_id: f.context.chatId, chat_metadata: f.saved }];
        await box.module.exports.dispatch({ type, requestId: 'world', ...data });
        return f.replies.at(-1);
    };
    f.destination = key => sceneTarget(sceneAt(f.store.outlineData, key));
    f.travel = key => f.run('SCENE_SWITCH', { destination: f.destination(key) });
    f.base = key => editBase(key, f.store.outlineData, f.store.playerLocation);
    f.edit = (key, value, base = f.base(key)) =>
        f.run('EDIT_DATA', { key, value: structuredClone(value), base });
    f.restore = (value, base = f.base('mapBackup')) =>
        f.run('EDIT_DATA', { key: 'mapBackup', value: structuredClone(value), base, confirmRestore: true });
    f.refresh = () => f.run('REFRESH_LOCAL_MAP', { sceneId: f.store.playerLocation });
    return f;
}

function savedPier(f) {
    f.store.outlineData.outdoor = { nodes: [{ id: 'pier-site', name: 'pier' }] };
    f.store.outlineData.indoor = [{ id: 'pier-scene', siteId: 'pier-site', role: 'site',
        inside: { name: 'pier', description: 'port' } }];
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
    f.store.outlineData.outdoor.description = 'quiet harbor';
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
    f.store.outlineData.indoor = [{ id: 'port-scene', siteId: f.store.playerLocation, role: 'site',
        inside: { name: 'port', description: 'pier' } }];
    f.store.playerLocation = null;
    f.store.outlineData.sceneSetup = { sideStory: { Facade: 'old' } };
    f.sync();
    const before = f.store.simulationTarget;
    await f.travel('port-scene');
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

function legacy(board) {
    return fixture('assist', 2, null, { extensions: { box: { storyOutline: board } } });
}

// Lost chat data: one unfinished map must not disable prose, editing or
// communications. The original remains intact up to the first saved change.
test('old visits without descriptions keep their items, pin and meeting until repaired', async () => {
    const f = legacy(sparse340);
    const hospital = currentScene(f.store);
    assert.equal(hospital.name, '医院');
    assert.equal(hospital.node.distant, 2);
    assert.equal(hospital.map.nodes[0].info, '有锁');
    assert.match(f.prompt(), /找钥匙/);
    assert.match(f.prompt(), /护士/);
    assert.deepEqual(f.metadata.extensions.box.storyOutline, sparse340);
    assert.equal(f.saves, 0);
    const backup = structuredClone(mapBackup(f.store.outlineData));
    const rooms = structuredClone(f.store.outlineData.indoor);
    rooms.find(s => s.inside.name === '小径').inside.description = '林间';
    assert.equal((await f.edit('indoor', rooms)).success, true);
    const reopened = fixture('assist', 2, null, f.saved);
    assert.equal(currentScene(reopened.store).id, hospital.id);
    assert.equal(currentScene(reopened.store).map.nodes[0].info, '有锁');
    reopened.response = '{"inside":{"name":"医院","description":"配药室"}}';
    assert.equal((await reopened.refresh()).success, true);
    assert.equal(reopened.store.outlineData.contacts[0].waitingAt, hospital.node.id);
    assert.equal(reopened.store.outlineData.indoor.length, 3);
    const steps = reopened.store.outlineData.indoor.find(s => s.inside.name === '台阶');
    assert.equal(steps.siteId, null);
    assert.equal(steps.inside.description, '石阶上有脚印');
    assert.match(reopened.prompt(), /配药室/);
    assert.equal((await reopened.restore(backup)).success, true);
    const restored = currentScene(reopened.saved.extensions.box.storyOutline);
    assert.equal(restored.id, hospital.id);
    assert.deepEqual(restored.map.nodes, sparse340.outlineData.indoor.医院.nodes);
    assert.equal(reopened.requests.length, 1);
    assert.equal(reopened.commands.length, 0);
});

// Lost progress: the saved destination determines the entrance. Opening a
// chat must not write it, or let a new entrance overwrite the original.
test('old first writes and nameless travel maps stay accessible after generation and refresh', async () => {
    const f = legacy(firstWrite340);
    const gate = currentScene(f.store);
    assert.equal(gate.node.name, '学校');
    assert.equal(gate.name, '校门口');
    assert.equal(f.store.playerLocation, gate.id);
    assert.equal(f.saves, 0);
    assert.deepEqual(f.metadata.extensions.box.storyOutline, firstWrite340);
    f.store.outlineData.sceneSetup = { sideStory: { Facade: '值班' } };
    f.response = '{"site":"学校","inside":{"name":"学校","description":"操场"}}';
    assert.equal((await f.run('GENERATE_LOCAL_MAP')).success, true);
    const reopened = fixture('assist', 2, null, f.saved);
    const campus = currentScene(reopened.store);
    assert.equal(campus.node.id, gate.node.id);
    assert.equal(entrance(reopened.store.outlineData, campus.node).id, campus.id);
    assert.equal(reopened.store.outlineData.sceneSetup, null);
    assert.match(reopened.prompt(), /操场/);
    assert.equal((await reopened.travel(gate.id)).success, true);
    assert.match(reopened.prompt(), /升旗台/);
    assert.equal(reopened.requests.length, 0);

    const visit = legacy(visit340);
    const hospital = visit.store.playerLocation;
    assert.equal(currentScene(visit.store).name, '医院');
    visit.response = '{"inside":{"name":"医院","description":"新药房"}}';
    assert.equal((await visit.refresh()).success, true);
    assert.equal(visit.store.playerLocation, hospital);
    assert.match(visit.prompt(), /新药房/);
});

// A pasted map and later visits can share one old object. A failed first
// save must restore that exact object, including the unconverted meetings.
test('mixed 3.4.7 maps survive a failed first save, reload and placement without a trip', async () => {
    const f = legacy(mixed347);
    const data = f.store.outlineData;
    const gate = currentScene(f.store);
    const attic = data.indoor.find(scene => scene.inside.name === '阁楼');
    const clinic = data.outdoor.nodes.find(node => node.name === '医院');
    assert.equal(data.indoor.length, 4);
    assert.equal(gate.name, '校门口');
    assert.equal(attic.siteId, null);
    assert.equal(attic.inside.nodes[0].name, '箱子');
    assert.equal(f.saves, 0);
    const save = f.saveChat;
    f.saveChat = async () => {};
    f.response = '{"inside":{"name":"校门口","description":"新校门"}}';
    assert.equal((await f.refresh()).type, 'SAVE_PENDING');
    assert.deepEqual(f.metadata.extensions.box.storyOutline, mixed347);
    assert.equal(f.store.playerLocation, gate.id);
    f.saveChat = save;
    assert.equal((await f.run('RETRY_SAVE')).success, true);
    assert.equal(f.requests.length, 1);
    const reopened = fixture('assist', 2, null, f.saved);
    const place = { sceneId: attic.id, siteId: clinic.id };
    assert.equal((await reopened.run('PLACE_LOCAL_MAP', place)).success, true);
    assert.ok((await reopened.run('PLACE_LOCAL_MAP', place)).error);
    const saved = reopened.saved.extensions.box.storyOutline;
    assert.equal(saved.outlineData.indoor.length, 4);
    assert.equal(sceneAt(saved.outlineData, attic.id).map.description, '天窗');
    assert.equal(saved.playerLocation, gate.id);
    assert.equal(currentScene(saved).map.description, '新校门');
    assert.equal(saved.outlineData.cardWaitingAt, clinic.id);
    assert.equal(saved.outlineData.contacts[0].waitingAt, clinic.id);
    assert.deepEqual(saved.outlineData.sceneSetup, mixed347.outlineData.sceneSetup);
    assert.equal(saved.simulationTarget, mixed347.simulationTarget - 1);
    assert.equal(saved.stage, mixed347.stage);
    assert.equal(saved.deviationScore, mixed347.deviationScore);
    assert.equal(reopened.commands.length, 0);
    assert.equal((await reopened.travel(attic.id)).success, true);
    assert.equal(currentScene(reopened.store).node.id, clinic.id);
    assert.equal(reopened.store.outlineData.cardWaitingAt, undefined);
    assert.equal(reopened.store.outlineData.contacts[0].waitingAt, undefined);
    assert.equal(reopened.store.outlineData.contacts[0].location, clinic.name);
    assert.match(reopened.commands[0], /Rin/);
    assert.match(reopened.commands[0], /护士/);
    assert.equal(reopened.requests.length, 0);
});

// Wrong scene and repeated charges: changing the site name never promotes
// a room, including when the site's own map has not yet been generated.
test('a renamed site and its namesake room keep separate identities through repeated visits', async () => {
    for (const hasMain of [true, false]) {
        const f = fixture();
        await f.edit('outdoor', { nodes: [{ name: '学校', position: 'north', distant: 1 }] });
        const generate = (site, name, description, scope) => {
            f.response = JSON.stringify({ site, scope, inside: { name, description } });
            return f.run('GENERATE_LOCAL_MAP');
        };
        if (hasMain) await generate('学校', '学校', '原操场');
        const main = f.store.playerLocation;
        await generate('学校', '实验楼', '试管');
        const room = f.store.playerLocation;
        const outdoor = structuredClone(f.store.outlineData.outdoor);
        const site = outdoor.nodes[0];
        site.name = '实验楼';
        assert.equal((await f.edit('outdoor', outdoor)).success, true);
        assert.equal(entrance(f.store.outlineData, site).id, hasMain ? main : site.id);
        assert.equal((await generate('实验楼', '实验楼', '待核对')).needsPlacement, true);
        assert.equal(currentScene(f.store).node, undefined);
        await generate('实验楼', '实验楼', '操场', 'site');
        const campus = currentScene(f.store);
        if (hasMain) assert.equal(campus.id, main);
        assert.notEqual(campus.id, room);
        assert.equal(sceneAt(f.store.outlineData, room).map.description, '试管');
        await generate('实验楼', '实验楼', '显微镜', 'room');
        assert.equal(f.store.playerLocation, room);
        const reopened = fixture('assist', 2, null, f.saved);
        assert.equal(entrance(reopened.store.outlineData, site).id, campus.id);
        assert.equal((await reopened.travel(campus.id)).success, true);
        assert.equal(currentScene(reopened.store).map.description, '操场');
        assert.equal((await reopened.travel(room)).success, true);
        assert.equal(currentScene(reopened.store).map.description, '显微镜');
        assert.equal(reopened.requests.length, 0);
    }
});

// Data loss: first travel generates the selected site. A model-selected
// title must not overwrite an existing room there.
test('first travel to a site keeps an existing namesake room separate', async () => {
    const f = fixture();
    f.store.outlineData.outdoor = { nodes: [{ id: 's', name: 'school' }] };
    f.store.outlineData.indoor = [{ id: 'office', siteId: 's', role: 'room', inside: { name: 'office', description: 'desk' } }];
    f.response = JSON.stringify({
        review: { deviation: { score_delta: 3 } },
        local_map: { name: 'office', description: 'campus' },
    });
    assert.equal((await f.travel('s')).success, true);
    const saved = f.saved.extensions.box.storyOutline;
    const campus = currentScene(saved);
    assert.equal(campus.name, 'school');
    assert.equal(campus.map.description, 'campus');
    assert.equal(campus.node.id, 's');
    assert.equal((await f.travel('office')).success, true);
    assert.match(f.prompt(), /desk/);
    assert.equal((await f.travel(campus.id)).success, true);
    assert.match(f.prompt(), /campus/);
    assert.equal(f.requests.length, 1);
});

// Wrong-room overwrite, disclosure and repeat billing: two sites can have
// the same room name. A refresh and a later simulation must keep them apart.
test('local maps follow the parent site across refresh, simulation and a saved return trip', async () => {
    const f = fixture();
    const school = { id: 'school-id', name: 'school', position: 'north', distant: 2, info: 'campus' };
    const clinic = { id: 'clinic-id', name: 'clinic', position: 'east', distant: 1, info: 'infirmary' };
    f.store.outlineData.outdoor = { nodes: [school, clinic] };
    f.store.outlineData.cardWaitingAt = school.id;
    f.store.outlineData.contacts = [{ name: 'nurse', waitingAt: clinic.id }];
    f.store.simulationTarget = 10;
    const room = (site, description) => JSON.stringify({ site, inside: { name: 'office', description } });
    f.response = room('school', 'blackboard');
    assert.equal((await f.run('GENERATE_LOCAL_MAP')).needsPlacement, false);
    const firstId = f.store.playerLocation;
    assert.equal(f.requests.length, 1);
    assert.equal(f.store.outlineData.cardWaitingAt, undefined);
    assert.match(f.commands[0], /Rin/);
    assert.equal(f.store.outlineData.contacts[0].waitingAt, clinic.id);

    f.response = room('clinic', 'stethoscope');
    await f.run('GENERATE_LOCAL_MAP');
    const secondId = f.store.playerLocation;
    assert.notEqual(firstId, secondId);
    const request = f.requests.at(-1).messages[2].content;
    for (const value of [school.name, school.info, clinic.info, school.position, 'office']) assert.ok(request.includes(value));
    assert.match(f.commands[1], /nurse/);
    f.response = JSON.stringify({ inside: { name: 'office', description: 'medicine', parentLocation: 'school' } });
    assert.equal((await f.refresh()).success, true);
    assert.equal(f.store.playerLocation, secondId);
    assert.equal(currentScene(f.store).node.id, clinic.id);
    assert.equal(sceneAt(f.store.outlineData, firstId).map.description, 'blackboard');
    assert.match(f.prompt(), /medicine/);
    assert.doesNotMatch(f.prompt(), /blackboard/);
    f.store.dataChecked.indoor = false;
    assert.match(f.prompt(), /infirmary/);
    assert.doesNotMatch(f.prompt(), /medicine|office/);
    f.store.dataChecked.indoor = true;
    f.store.dataChecked.outdoor = false;
    assert.match(f.prompt(), /medicine/);
    assert.doesNotMatch(f.prompt(), /clinic/);
    f.store.dataChecked.outdoor = true;
    f.response = JSON.stringify({ maps: { outdoor: { nodes: [{ name: 'school', info: 'rain', position: 'wrong', distant: 0 }] } } });
    assert.equal((await f.run('SIMULATE_WORLD')).success, true);
    const snapshot = f.requests.at(-1).messages[2].content;
    assert.ok(snapshot.includes('blackboard') && snapshot.includes('medicine'));
    for (const id of [firstId, secondId, clinic.id, school.id]) assert.ok(!snapshot.includes(id));
    const merged = siteById(f.store.outlineData, school.id);
    assert.equal(merged.info, 'rain');
    assert.equal(merged.position, school.position);
    assert.equal(merged.distant, school.distant);
    assert.equal(f.requests.length, 4);
    assert.equal(f.commands.length, 2);
    const reopened = fixture('assist', 2, null, f.saved);
    for (const [key, description] of [[firstId, 'blackboard'], [secondId, 'medicine']]) {
        assert.equal((await reopened.travel(key)).success, true);
        assert.ok(reopened.prompt().includes(description));
        assert.doesNotMatch(reopened.commands.at(-1), /Rin|nurse/);
    }
    assert.equal(reopened.requests.length, 0);
    reopened.response = '{"invite":true,"reply":"ok"}';
    await reopened.run('SEND_INVITE', { worldbookUid: '__CHARACTER_CARD__', siteId: clinic.id });
    assert.equal(reopened.store.outlineData.cardWaitingAt, undefined);
    assert.match(reopened.commands.at(-1), /Rin/);
});

// Wrong destination / repeat billing: new namesakes do not invalidate a
// confirmation, but replacing the selected room must cancel it before I/O.
test('a pending trip follows a renamed room and never selects a replacement by name', async () => {
    const f = legacy(mixed347);
    let finish;
    f.response = new Promise(resolve => { finish = resolve; });
    const pending = f.run('SIMULATE_WORLD');
    await new Promise(resolve => setImmediate(resolve));
    const hidden = f.store.outlineData.indoor.find(s => s.inside.name === '密道');
    const destination = f.destination(hidden.id);
    finish('{"maps":{"outdoor":{"nodes":[{"name":"密道"}]}}}');
    assert.equal((await pending).success, true);
    const rooms = structuredClone(f.store.outlineData.indoor);
    rooms.find(s => s.id === hidden.id).inside.name = '隧道';
    assert.equal((await f.edit('indoor', rooms)).success, true);
    assert.equal((await f.run('SCENE_SWITCH', { destination })).success, true);
    assert.equal(currentScene(f.store).map.description, '铁门');
    assert.equal(currentScene(f.store).node, undefined);
    delete rooms.find(s => s.id === hidden.id).id;
    assert.equal((await f.edit('indoor', rooms)).success, true);
    const before = f.store.simulationTarget;
    const saves = f.saves;
    assert.ok((await f.run('SCENE_SWITCH', { destination })).error);
    assert.equal(f.store.simulationTarget, before);
    assert.equal(f.store.playerLocation, null);
    assert.equal(f.saves, saves);
    assert.equal(f.requests.length, 1);
});

// Lost paid result: saving the scene and accepting its proposed site can
// both lose their receipt; neither operation should buy the scene again.
test('new sites require confirmation and save retries only commit the requested placement once', async () => {
    const f = fixture();
    const inside = { name: 'tower', description: 'bells' };
    const newSite = { position: 'north', distant: 3, info: 'ruins' };
    f.response = JSON.stringify({ inside, newSite });
    f.dropReceipt = true;
    assert.equal((await f.run('GENERATE_LOCAL_MAP')).type, 'SAVE_PENDING');
    f.dropReceipt = f.offline = false;
    const result = await f.run('RETRY_SAVE');
    const board = f.saved.extensions.box.storyOutline;
    assert.equal(board.outlineData.outdoor, null);
    assert.equal(currentScene(board).map.description, 'bells');
    assert.equal(result.needsPlacement, true);
    assert.deepEqual(structuredClone(result.suggestion), newSite);
    const place = { sceneId: board.playerLocation, newSite: result.suggestion };
    assert.ok((await f.run('PLACE_LOCAL_MAP', { ...place, newSite: { ...newSite, position: 'unknown' } })).error);
    assert.equal(f.store.outlineData.outdoor, null);
    f.dropReceipt = true;
    assert.equal((await f.run('PLACE_LOCAL_MAP', place)).type, 'SAVE_PENDING');
    f.dropReceipt = f.offline = false;
    assert.equal((await f.run('RETRY_SAVE')).success, true);
    assert.equal(f.requests.length, 1);
    assert.equal(f.saves, 2);
    assert.equal(f.commands.length, 0);
    const reopened = fixture('assist', 2, null, f.saved);
    const placed = currentScene(reopened.store);
    assert.deepEqual(reopened.store.outlineData.outdoor.nodes, [{ id: placed.node.id, ...newSite, name: 'tower', type: 'sub' }]);
    assert.deepEqual(placed.map, inside);
    assert.equal(reopened.store.simulationTarget, board.simulationTarget);
    assert.equal(reopened.store.playerLocation, board.playerLocation);
    const renamed = structuredClone(reopened.store.outlineData.outdoor);
    renamed.nodes[0].name = 'belfry';
    assert.equal((await reopened.edit('outdoor', renamed)).success, true);
    const current = currentScene(reopened.saved.extensions.box.storyOutline);
    assert.equal(current.id, placed.id);
    assert.equal(current.node.id, placed.node.id);
    assert.equal(current.name, 'belfry');
    assert.equal(current.map.description, inside.description);
});

// Paid refresh: a saved template echoing the location must receive the
// same name as the map, without the parent label or a storage suffix.
test('custom refresh templates round-trip the room name after placement', async () => {
    const f = fixture();
    f.store.outlineData.outdoor = { nodes: [{ id: 'a', name: 'school' }, { id: 'b', name: 'clinic' }] };
    f.store.outlineData.indoor = [
        { id: 'first', siteId: 'a', role: 'room', inside: { name: 'office', description: 'desk' } },
        { id: 'second', siteId: null, role: null, inside: { name: 'office', description: 'medicine' } },
    ];
    f.store.playerLocation = 'second';
    await f.run('PLACE_LOCAL_MAP', { sceneId: 'second', siteId: 'b' });
    await f.run('SAVE_PROMPTS', {
        scope: 'character', key: 'localMapRefresh',
        prompt: { u1: '${v.locationName}', a1: '${v.playerLocation}' }, jsonTemplate: '{"inside":{}}',
    });
    Object.defineProperty(f, 'response', { get() {
        const [name, location] = f.requests.at(-1).messages;
        return JSON.stringify({ inside: { name: name.content, description: location.content } });
    } });
    assert.equal((await f.refresh()).success, true);
    const saved = f.saved.extensions.box.storyOutline;
    assert.deepEqual(currentScene(saved).map, { name: 'office', description: 'office' });
    assert.equal(currentScene(saved).node.id, 'b');
    assert.equal(sceneAt(saved.outlineData, 'first').map.description, 'desk');
    assert.equal(f.requests.length, 1);
});

// Custom template compatibility: unknown placement cannot discard a scene,
// seize a namesake site or merge two independent rooms.
test('unplaced custom results stay accessible when outdoor names change', async () => {
    const f = fixture();
    const key = 'localMapGen';
    const custom = { u1: 'preserved-template' };
    await f.run('SAVE_PROMPTS', { key, scope: 'global', prompt: custom, jsonTemplate: '{"inside":{}}' });
    f.response = '{"inside":{"name":"studio","description":"canvas"}}';
    assert.equal((await f.run('GENERATE_LOCAL_MAP')).needsPlacement, true);
    assert.equal(f.requests[0].messages[0].content, custom.u1);
    const nodes = [{ name: 'studio' }, { name: 'school' }];
    assert.equal((await f.edit('outdoor', { nodes })).success, true);
    const siteId = f.store.outlineData.outdoor.nodes[1].id;
    const hidden = f.store.playerLocation;
    assert.notEqual(hidden, 'studio');
    assert.match(f.prompt(), /canvas/);
    f.response = '{"site":"school","inside":{"name":"studio","description":"easel"}}';
    await f.run('GENERATE_LOCAL_MAP');
    const attached = f.store.playerLocation;
    assert.ok((await f.run('PLACE_LOCAL_MAP', { sceneId: hidden, siteId })).error);
    assert.ok((await f.run('PLACE_LOCAL_MAP', { sceneId: hidden, newSite: { position: 'east', distant: 1, info: '' } })).error);
    await f.run('PLACE_LOCAL_MAP', { sceneId: hidden, sceneName: 'art room', siteId });
    assert.equal(f.store.playerLocation, attached);
    const saved = f.saved.extensions.box.storyOutline.outlineData;
    assert.equal(sceneAt(saved, hidden).map.description, 'canvas');
    assert.equal(sceneById(saved, hidden).siteId, siteId);
    assert.equal(sceneAt(saved, attached).map.description, 'easel');
    assert.equal(f.requests.length, 2);
});

// Conflicting placement cannot seize an entrance. A hidden scene can be
// linked to an unpinned site and that pin repaired without a second trip.
test('manual placement resolves competing site hints without replacing the original room', async () => {
    const f = legacy(firstWrite340);
    const gate = currentScene(f.store);
    f.response = JSON.stringify({
        site: '学校', scope: 'room', newSite: { position: 'east', distant: 4 },
        inside: { name: '校门口', description: '另一扇门' },
    });
    assert.equal((await f.run('GENERATE_LOCAL_MAP')).needsPlacement, true);
    const sceneId = f.store.playerLocation;
    const siteId = gate.node.id;
    assert.equal(currentScene(f.store).node, undefined);
    assert.equal(entrance(f.store.outlineData, gate.node).map.description, '升旗台');
    const before = f.store.simulationTarget;
    assert.ok((await f.run('PLACE_LOCAL_MAP', { sceneId, siteId })).error);
    const choice = { sceneId, siteId, sceneName: '学校' };
    assert.ok((await f.run('PLACE_LOCAL_MAP', choice)).error);
    assert.equal((await f.run('PLACE_LOCAL_MAP', { ...choice, scope: 'room' })).success, true);
    assert.equal((await f.run('PLACE_LOCAL_MAP', { sceneId, siteId, coordinates: { position: 'west', distant: 2 } })).success, true);
    const reopened = fixture('assist', 2, null, f.saved);
    assert.equal(currentScene(reopened.store).map.description, '另一扇门');
    assert.equal(entrance(reopened.store.outlineData, gate.node).id, gate.id);
    assert.equal(sceneAt(reopened.store.outlineData, gate.id).node.position, 'west');
    assert.equal(reopened.store.simulationTarget, before);
    assert.equal(f.commands.length, 0);
    assert.equal(f.requests.length, 1);
});

// Lost map pin: a room shares its site's coordinates. Repair may only
// change the selected site, never spend an action or collect a meeting.
test('repairing the occupied room pins the whole site and survives reload', async () => {
    const f = legacy(firstWrite340);
    f.response = '{"site":"学校","inside":{"name":"琴房","description":"钢琴"}}';
    assert.equal((await f.run('GENERATE_LOCAL_MAP')).needsPlacement, true);
    const sceneId = f.store.playerLocation;
    f.response = '{"site":"学校","inside":{"name":"琴房","description":"钢琴和谱架"}}';
    assert.equal((await f.run('GENERATE_LOCAL_MAP')).needsPlacement, true);
    assert.equal(f.store.playerLocation, sceneId);
    const siteId = currentScene(f.store).node.id;
    const actions = f.store.simulationTarget;
    f.store.outlineData.cardWaitingAt = siteId;
    f.sync();
    const coordinates = { position: 'east', distant: 1.5 };
    const place = { sceneId, siteId, coordinates };
    assert.ok((await f.run('PLACE_LOCAL_MAP', { ...place, siteId: f.store.outlineData.outdoor.nodes[0].id })).error);
    for (const distant of [0, -1, '2', Infinity]) {
        assert.ok((await f.run('PLACE_LOCAL_MAP', { ...place, coordinates: { ...coordinates, distant } })).error);
    }
    assert.equal((await f.run('PLACE_LOCAL_MAP', place)).success, true);
    const reopened = fixture('assist', 2, null, f.saved);
    const active = currentScene(reopened.store);
    assert.equal(active.id, sceneId);
    assert.equal(active.map.description, '钢琴和谱架');
    assert.equal(active.node.position, coordinates.position);
    assert.equal(active.node.distant, coordinates.distant);
    assert.equal(reopened.store.outlineData.indoor.length, 2);
    assert.equal(entrance(reopened.store.outlineData, active.node).node.id, siteId);
    assert.equal(reopened.store.outlineData.cardWaitingAt, siteId);
    assert.equal(reopened.store.simulationTarget, actions);
    assert.equal(f.commands.length, 0);
    assert.equal(f.requests.length, 2);
});

// Data loss: old single maps edit just the current scene; malformed
// collections or stale drafts must not erase the last good generation.
test('the editor accepts one map or a collection and protects an intervening paid result', async () => {
    const f = fixture();
    f.store.outlineData.outdoor = { nodes: [{ id: 's', name: 'school' }] };
    f.store.playerLocation = 's';
    const edit = value => f.edit('indoor', value);
    const gate = { name: 'gate', description: 'entrance' };
    const office = { name: 'office', description: 'desk', parentLocation: 'school' };
    assert.equal((await edit(gate)).success, true);
    const gateId = f.store.playerLocation;
    assert.deepEqual(currentScene(f.saved.extensions.box.storyOutline).map, gate);
    assert.equal((await edit({ school: gate, room: office })).success, true);
    assert.equal(f.store.playerLocation, gateId);
    const room = f.store.outlineData.indoor.find(s => s.role === 'room');
    assert.equal((await f.travel(room.id)).success, true);
    const single = { name: 'office', description: 'new desk', nodes: [{ name: 'pen', info: 'ink' }] };
    assert.equal((await edit(single)).success, true);
    const expected = structuredClone(f.store.outlineData.indoor);
    const saves = f.saves;
    for (const bad of [gate, { name: 'office' }, { ...single, nodes: [null] }, { ...office, parentLocation: 'clinic' },
        { school: gate, room: 'desk' }, { room: office, duplicate: office }, [room, room]]) {
        assert.ok((await edit(bad)).error);
    }
    assert.equal(f.saves, saves);
    assert.deepEqual(structuredClone(f.store.outlineData.indoor), expected);
    assert.ok((await f.edit('outdoor', { description: 'cut off' })).error);
    assert.equal(f.saves, saves);
    const reopened = fixture('assist', 2, null, f.saved);
    assert.deepEqual(reopened.store.outlineData.indoor, expected);
    assert.equal(reopened.store.playerLocation, room.id);
    assert.match(reopened.prompt(), /new desk/);
    assert.equal(f.requests.length, 0);
    let finish;
    reopened.response = new Promise(resolve => { finish = resolve; });
    const pending = reopened.run('GENERATE_LOCAL_MAP');
    await new Promise(resolve => setImmediate(resolve));
    const base = reopened.base('indoor');
    finish('{"site":"school","inside":{"name":"library","description":"books"}}');
    assert.equal((await pending).success, true);
    assert.equal((await reopened.edit('indoor', expected, base)).mapConflict, true);
    assert.equal(currentScene(reopened.saved.extensions.box.storyOutline).map.description, 'books');
    assert.equal(reopened.saves, 1);
    assert.equal(reopened.requests.length, 1);
});

// Wrong meeting / lost progress: edits do not count as trips. Deleting a
// room returns to its site; removing a site preserves its rooms unassigned.
test('rename, deletion and reload keep the player and meetings on the right map', async () => {
    const f = legacy(mixed347);
    const maps = f.store.outlineData;
    const clinic = maps.outdoor.nodes.find(n => n.name === '医院');
    const lobby = entrance(maps, clinic);
    const tunnel = maps.indoor.find(scene => scene.inside.name === '密道');
    assert.equal((await f.travel(tunnel.id)).success, true);
    assert.equal((await f.run('PLACE_LOCAL_MAP', { sceneId: tunnel.id, siteId: clinic.id })).success, true);
    const commands = f.commands.length;
    const before = f.store.simulationTarget;
    f.store.outlineData.sceneSetup = { sideStory: { Facade: '铁门' } };
    f.store.dataChecked = { contacts: true };
    f.sync();
    const updated = structuredClone(maps.outdoor);
    updated.nodes.find(n => n.id === clinic.id).name = '诊所';
    assert.equal((await f.edit('outdoor', updated)).success, true);
    assert.equal(currentScene(f.store).node.name, '诊所');
    assert.equal(f.store.outlineData.cardWaitingAt, clinic.id);
    assert.match(f.prompt(), /诊所/);
    assert.doesNotMatch(f.prompt(), /医院/);
    assert.equal(f.store.outlineData.sceneSetup.sideStory.Facade, '铁门');
    f.store.dataChecked = { indoor: true };
    f.sync();
    assert.equal((await f.edit('indoor', f.store.outlineData.indoor.filter(s => s.id !== tunnel.id))).success, true);
    const after = f.saved.extensions.box.storyOutline;
    assert.equal(after.outlineData.sceneSetup, null);
    assert.equal(after.playerLocation, lobby.id);
    assert.equal(after.outlineData.cardWaitingAt, clinic.id);
    assert.equal(after.outlineData.contacts[0].waitingAt, clinic.id);
    f.store.outlineData.sceneSetup = { sideStory: { Facade: '取药' } };
    f.sync();
    const others = f.store.outlineData.outdoor.nodes.filter(n => n.id !== clinic.id);
    assert.equal((await f.edit('outdoor', { nodes: others })).success, true);
    const reopened = fixture('assist', 2, null, f.saved);
    assert.equal(reopened.store.playerLocation, lobby.id);
    assert.equal(currentScene(reopened.store).node, undefined);
    assert.match(reopened.prompt(), /挂号处/);
    assert.equal(reopened.store.outlineData.sceneSetup.sideStory.Facade, '取药');
    assert.equal(reopened.store.outlineData.contacts[0].waitingAt, undefined);
    assert.equal(reopened.store.outlineData.cardWaitingAt, undefined);
    const rest = reopened.store.outlineData.indoor.filter(s => s.id !== lobby.id);
    assert.equal((await reopened.edit('indoor', rest)).success, true);
    const saved = reopened.saved.extensions.box.storyOutline;
    assert.equal(saved.playerLocation, null);
    assert.equal(saved.outlineData.sceneSetup, null);
    assert.equal(saved.simulationTarget, before);
    assert.equal(f.commands.length, commands);
    assert.equal(reopened.commands.length, 0);
    assert.equal(f.requests.length + reopened.requests.length, 0);
});

// Lost appointments: copying before the first save and reopening the same
// legacy chat must not turn every original destination into a deleted site.
test('a backup taken during a read-only visit preserves links on a fresh import', async () => {
    const first = legacy(mixed347);
    const backup = JSON.parse(JSON.stringify(mapBackup(first.store.outlineData)));
    assert.equal(first.saves, 0);
    const f = fixture('assist', 2, null, first.metadata);
    const before = currentScene(f.store);
    const preview = await f.edit('mapBackup', backup);
    assert.equal(preview.impact.sites.removed, 0);
    assert.equal(preview.impact.scenes.removed, 0);
    assert.equal(preview.impact.cancelled, 0);
    assert.equal(preview.impact.clearsStory, false);
    assert.deepEqual(f.metadata.extensions.box.storyOutline, mixed347);
    assert.equal(f.saves, 0);
    assert.equal((await f.restore(backup)).success, true);
    assert.equal(f.store.playerLocation, before.id);
    const clinic = backup.outdoor.nodes[1];
    assert.equal(f.store.outlineData.cardWaitingAt, clinic.id);
    assert.equal(f.store.outlineData.contacts[0].waitingAt, clinic.id);
    assert.equal(f.commands.length, 0);
    assert.equal(f.requests.length, 0);
});

// Data loss: a pasted backup is separate from a stale editor. Preview is
// read-only and restore cannot move the player or buy a second map.
test('map backups recover deleted sites and rooms by identity after reload and a world replacement', async () => {
    const f = legacy(mixed347);
    const backup = JSON.parse(JSON.stringify(mapBackup(f.store.outlineData)));
    const { indoor, outdoor } = backup;
    const gate = currentScene(f.store);
    const clinic = outdoor.nodes.find(n => n.name === '医院');
    const lobby = entrance(backup, clinic);
    assert.equal((await f.edit('indoor', indoor.filter(s => s.id !== gate.id))).success, true);
    assert.equal(f.store.playerLocation, gate.node.id);
    assert.ok((await f.edit('indoor', indoor)).error);
    const reopened = fixture('assist', 2, null, f.saved);
    const preview = await reopened.edit('mapBackup', indoor);
    assert.equal(preview.impact.scenes.added, 1);
    assert.equal(reopened.saves, 0);
    assert.equal((await reopened.restore(indoor)).success, true);
    assert.equal(reopened.store.playerLocation, gate.id);
    const base = reopened.base('mapBackup');
    assert.equal((await reopened.edit('outdoor', { nodes: [gate.node] })).success, true);
    assert.equal(sceneAt(reopened.store.outlineData, lobby.id).node, undefined);
    assert.ok((await reopened.edit('outdoor', outdoor)).error);
    assert.equal((await reopened.restore(backup, base)).mapConflict, true);
    assert.equal((await reopened.restore(indoor)).success, true);
    assert.equal(sceneAt(reopened.store.outlineData, lobby.id).node, undefined);
    assert.equal((await reopened.restore(outdoor)).success, true);
    assert.equal((await reopened.restore(indoor)).success, true);
    assert.equal(sceneAt(reopened.store.outlineData, lobby.id).node.id, clinic.id);
    assert.equal(reopened.store.outlineData.cardWaitingAt, undefined);
    assert.equal(reopened.store.outlineData.contacts[0].waitingAt, undefined);
    assert.equal(reopened.store.simulationTarget, mixed347.simulationTarget);
    assert.equal(reopened.requests.length, 0);
    await reopened.run();
    const calls = reopened.saves;
    for (const invalid of [{ ...backup, indoor: null }, { ...backup, mapVersion: -1 }, [indoor[0], indoor[0]],
        { ...backup, indoor: [{ ...indoor[0], id: clinic.id }] }, { nodes: [{ name: '医院' }] }]) {
        assert.ok((await reopened.restore(invalid)).error);
    }
    assert.equal(reopened.saves, calls);
    assert.equal((await reopened.restore(backup)).success, true);
    const restored = fixture('assist', 2, null, reopened.saved);
    assert.equal(restored.store.playerLocation, null);
    assert.equal(entrance(restored.store.outlineData, clinic).id, lobby.id);
    assert.equal(restored.store.outlineData.indoor.length, indoor.length);
    assert.equal(restored.store.outlineData.world.news.length, 0);
    assert.equal(reopened.commands.length, 0);
    assert.equal(reopened.requests.length, 1);
    assert.equal((await restored.travel(lobby.id)).success, true);
    assert.equal(restored.requests.length, 0);
    assert.doesNotMatch(restored.commands[0], /护士|Rin/);
});

// A trip finishing under an open editor cannot revive the previous story
// or a fulfilled meeting. Changing another field does not invalidate it.
test('scene and contact drafts compare only the data they depend on', async () => {
    const f = legacy(mixed347);
    const maps = f.store.outlineData;
    let finish;
    f.response = new Promise(resolve => { finish = resolve; });
    const task = f.run('GENERATE_LOCAL_MAP');
    await new Promise(resolve => setImmediate(resolve));
    const sceneBase = f.base('sceneSetup');
    const contactsBase = f.base('contacts');
    finish('{"site":"医院","inside":{"name":"办公室","description":"病历"}}');
    assert.equal((await task).success, true);
    assert.equal((await f.edit('sceneSetup', maps.sceneSetup, sceneBase)).mapConflict, true);
    assert.equal((await f.edit('contacts', maps.contacts, contactsBase)).mapConflict, true);
    assert.ok((await f.edit('contacts', maps.contacts)).error);
    assert.equal(f.saved.extensions.box.storyOutline.outlineData.sceneSetup, null);
    assert.equal(f.saved.extensions.box.storyOutline.outlineData.contacts[0].waitingAt, undefined);
    const blank = f.base('sceneSetup');
    const contacts = f.base('contacts');
    await f.travel(entrance(maps, maps.outdoor.nodes[0]).id);
    assert.equal((await f.edit('sceneSetup', maps.sceneSetup, blank)).mapConflict, true);
    const edited = structuredClone(f.store.outlineData.contacts);
    edited[0].info = '值班';
    assert.equal((await f.edit('contacts', edited, contacts)).success, true);
    assert.equal(f.requests.length, 1);
});

// Name collisions must not transfer the player's position to another map.
test('placing another scene at the active room name preserves the occupied room', async () => {
    const f = fixture();
    f.store.outlineData.outdoor = { nodes: [{ id: 'inn-site', name: 'inn' }] };
    f.response = '{"inside":{"name":"hut","description":"hill"}}';
    await f.run('GENERATE_LOCAL_MAP');
    const key = f.store.playerLocation;
    f.response = '{"site":"inn","inside":{"name":"lobby","description":"desk"}}';
    await f.run('GENERATE_LOCAL_MAP');
    const data = { sceneId: key, sceneName: 'lobby', newSite: { position: 'west', distant: 1, info: 'stone' } };
    assert.equal((await f.run('PLACE_LOCAL_MAP', data)).success, true);
    const saved = f.saved.extensions.box.storyOutline;
    assert.equal(sceneAt(saved.outlineData, key).map.description, 'hill');
    assert.equal(currentScene(saved).map.description, 'desk');
    assert.equal(currentScene(saved).node.name, 'inn');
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
    savedPier(f);
    f.sync();
    const result = await f.run('SEND_INVITE', { ...target, siteId: 'pier-site' });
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
    savedPier(f);
    f.store.playerLocation = 'pier-scene';
    f.saveChat = async () => {};
    assert.ok((await f.run()).error);
    assert.equal(f.store.playerLocation, 'pier-scene');
    assert.equal(currentScene(f.store).map.description, 'port');
});

// Lost progress: the host may save during a missing receipt. No unconfirmed
// invitation or SMS can leak into that write. A retry uses the paid reply once.
test('a pending invitation stays out of host saves and is confirmed with its SMS as a unit', async () => {
    const f = fixture('assist', 2, null, { extensions: { neighbor: { enabled: true }, box: { notes: 'notes' } },
        LittleWhiteBox_StoryOutline: { other: 'keep' } });
    savedPier(f);
    f.response = '{"invite":true,"reply":"yes"}';
    const save = f.saveChat;
    let finish;
    f.saveChat = options => new Promise(resolve => {
        finish = async () => {
            await save(options);
            resolve();
        };
    });
    f.dropReceipt = true;
    const target = { worldbookUid: '__CHARACTER_CARD__', siteId: 'pier-site' };
    const pending = f.run('SEND_INVITE', target);
    await new Promise(resolve => setImmediate(resolve));
    const unconfirmed = () => {
        assert.equal(f.store.outlineData.cardWaitingAt, undefined);
        assert.equal(f.metadata.LittleWhiteBox_StoryOutline.characterContactSmsHistory, undefined);
        assert.equal(f.commands.length, 0);
    };
    unconfirmed();
    await finish();
    assert.equal((await pending).type, 'SAVE_PENDING');
    unconfirmed();
    f.saveChat = save;
    f.dropReceipt = f.offline = false;
    await save();
    assert.equal(f.saved.extensions.box.storyOutline.outlineData.cardWaitingAt, undefined);
    assert.equal((await f.run('RETRY_SAVE')).success, true);
    assert.equal(f.requests.length, 1);
    assert.equal(f.saved.extensions.box.notes, 'notes');
    assert.equal(f.saved.extensions.neighbor.enabled, true);
    assert.equal(f.saved.LittleWhiteBox_StoryOutline.other, 'keep');
    assert.equal(f.saved.LittleWhiteBox_StoryOutline.characterContactSmsHistory.messages.length, 2);
    const reopened = fixture('assist', 2, null, f.saved);
    assert.equal(reopened.store.outlineData.cardWaitingAt, 'pier-site');
    assert.equal((await reopened.travel('pier-scene')).success, true);
    assert.equal(reopened.commands.length, 1);
    assert.equal(reopened.store.outlineData.cardWaitingAt, undefined);
});

// Lost chat data: a retry must use the current file, including content
// another tab saved after generation. A replacement chat is never a target.
test('retry keeps later messages and other extensions and refuses a replacement chat', async () => {
    for (const replaced of [false, true]) {
        const f = fixture('assist', 2, null, { integrity: 'original', extensions: { box: { notes: 'old' } } });
        f.response = '{"inside":{"name":"shop","description":"counter"}}';
        const save = f.saveChat;
        f.saveChat = async () => {};
        assert.equal((await f.run('GENERATE_LOCAL_MAP')).type, 'SAVE_PENDING');
        f.saveChat = save;
        f.rows.push({ mes: 'new reply' });
        const messages = structuredClone(f.rows);
        f.saved.extensions.box.notes = 'updated';
        f.saved.extensions.sibling = { visible: true };
        if (replaced) f.saved.integrity = 'new file';
        const result = await f.run('RETRY_SAVE');
        if (replaced) {
            assert.equal(result.type, 'SAVE_PENDING');
            assert.equal((await f.run('DISCARD_SAVE')).discarded, true);
            assert.equal(f.saves, 0);
        } else {
            assert.equal(result.success, true);
            assert.equal(currentScene(f.saved.extensions.box.storyOutline).name, 'shop');
            assert.equal(f.saves, 1);
        }
        assert.equal(f.requests.length, 1);
        assert.equal(f.saved.extensions.box.notes, 'updated');
        assert.deepEqual(f.saved.extensions.sibling, { visible: true });
        assert.deepEqual(f.rows, messages);
    }
});

// A saved arrival can outlive its acknowledgement. The host's send-as
// command would save the entire stale tab on top of a newer conversation.
test('a confirmed trip is kept without sending from an outdated chat', async () => {
    for (const append of [true, false]) {
        const f = fixture();
        savedPier(f);
        f.dropReceipt = true;
        assert.equal((await f.travel('pier-scene')).type, 'SAVE_PENDING');
        f.dropReceipt = f.offline = false;
        if (append) f.rows.push({ mes: 'new reply' });
        else f.rows.at(-1).mes = 'edited reply';
        const messages = structuredClone(f.rows);
        assert.equal((await f.run('RETRY_SAVE')).type, 'NARRATION_SKIPPED');
        assert.ok(f.replies.some(reply => reply.type === 'SCENE_SWITCH_RESULT' && reply.success));
        assert.equal(f.store.playerLocation, 'pier-scene');
        assert.equal(f.saves, 1);
        assert.equal(f.commands.length, 0);
        assert.deepEqual(f.rows, messages);
    }
});

// A different writer can win before the saved trip is read back. Never
// overwrite the new chat or narrate the old arrival, even on discard.
test('retry refuses a different saved board and discard leaves that board alone', async () => {
    const f = fixture();
    savedPier(f);
    f.dropReceipt = true;
    assert.equal((await f.travel('pier-scene')).type, 'SAVE_PENDING');
    f.dropReceipt = f.offline = false;
    f.saved.extensions.box.storyOutline.outlineData.indoor[0].inside.description = 'external edit';
    const changed = structuredClone(f.saved);
    assert.equal((await f.run('RETRY_SAVE')).type, 'SAVE_PENDING');
    assert.equal((await f.run('DISCARD_SAVE')).discarded, true);
    assert.deepEqual(f.saved, changed);
    assert.equal(f.saves, 1);
    assert.equal(f.commands.length, 0);
    assert.equal(f.store.playerLocation, null);
});

// A character invitation must survive a reload and fire only on arrival.
test('the character card keeps one pending meeting until arrival', async () => {
    const f = fixture();
    savedPier(f);
    f.response = '{"invite":true,"reply":"ok"}';
    await f.run('SEND_INVITE', { worldbookUid: '__CHARACTER_CARD__', siteId: 'pier-site' });
    assert.equal(f.saved.extensions.box.storyOutline.outlineData.cardWaitingAt, 'pier-site');
    await f.travel('pier-scene');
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
    const save = f.saveChat;
    f.saveChat = async () => {};
    f.lostReceipt = true;
    savedPier(f);
    assert.equal((await f.run('SEND_INVITE', { ...bob, siteId: 'pier-site' })).type, 'SAVE_PENDING');
    f.lostReceipt = false;
    assert.equal((await f.run('RETRY_SAVE')).bookSaved, true);
    assert.equal(f.store.outlineData.contacts[0].waitingAt, undefined);
    f.saveChat = save;
    assert.equal((await f.run('RETRY_SAVE')).success, true);
    assert.equal(f.saved.extensions.box.storyOutline.outlineData.contacts[0].waitingAt, 'pier-site');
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
    const save = f.saveChat;
    f.saveChat = async () => {};
    assert.equal((await f.run()).type, 'SAVE_PENDING');
    assert.equal(f.store.outlineData.meta.truth.background, 'old');
    f.saveChat = save;
    await f.run('CLOSE_PANEL');
    assert.equal((await f.run('RETRY_SAVE')).success, true);
    assert.equal(f.saved.extensions.box.storyOutline.outlineData.meta.truth.background, 'done');
    assert.equal(f.requests.length, 3);
});

// Wrong map pin: two incomplete updates cannot combine into a move.
test('simulation takes coordinates as a pair while still applying unrelated information', async () => {
    const f = legacy(sparse340);
    for (const [patch, position, distant] of [
        [{ position: 'west' }, 'east', 2],
        [{ distant: 5 }, 'east', 2],
        [{ position: 'west', distant: '3' }, 'east', 2],
        [{ position: 'west', distant: 3 }, 'west', 3],
    ]) {
        const info = JSON.stringify(patch);
        f.response = JSON.stringify({ maps: { outdoor: { nodes: [{ name: '医院', ...patch, info }] } } });
        assert.equal((await f.run('SIMULATE_WORLD')).success, true);
        const node = currentScene(f.saved.extensions.box.storyOutline).node;
        assert.equal(node.position, position);
        assert.equal(node.distant, distant);
        assert.equal(node.info, info);
    }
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
    savedPier(f);
    assert.equal((await f.travel('pier-scene')).success, true);
    assert.equal(f.groupId, 'team');
    assert.equal(f.groups[0].chat_metadata.extensions.box.storyOutline.playerLocation, 'pier-scene');
    assert.equal(f.commands.length, 1);
});

// An uncertain receipt must not publish an arrival, consume a meeting,
// change any other extension, or buy a second generation on either format.
// Idle groups have no speaker: a consumed appointment must still identify
// both contacts in the chat history the next generation will read.
test('both group formats keep the pending trip private and confirm the same write on retry', async () => {
    for (const header of [true, false]) {
        const f = fixture('assist', 2, 'team', {
            extensions: { box: { storyOutline: mixed347, sibling: 'keep' }, neighbor: { value: 1 } },
        });
        const old = f.store.playerLocation;
        const rows = structuredClone(f.context.chat);
        if (header) f.groupFile = [{ chat_metadata: structuredClone(f.metadata) }, ...rows];
        const destination = f.store.outlineData.outdoor.nodes[1];
        f.dropReceipt = true;
        f.response = '{"site":"医院","inside":{"name":"门诊","description":"药柜"}}';
        assert.equal((await f.run('GENERATE_LOCAL_MAP')).type, 'SAVE_PENDING');
        assert.equal(f.store.playerLocation, old);
        assert.equal(f.store.outlineData.cardWaitingAt, destination.id);
        assert.deepEqual(f.metadata.extensions.box.storyOutline, mixed347);
        assert.equal(f.commands.length, 0);
        f.dropReceipt = f.offline = false;
        assert.equal((await f.run('RETRY_SAVE')).success, true);
        assert.equal(f.saves, 1);
        assert.equal(f.requests.length, 1);
        assert.equal(f.commands.length, 1);
        const { characterCardName } = f.replies.findLast(reply => reply.type === 'LOAD_SETTINGS');
        assert.ok(characterCardName && f.commands[0].includes(characterCardName));
        assert.ok(f.commands[0].includes(f.store.outlineData.contacts[0].name));
        assert.equal(f.store.outlineData.cardWaitingAt, undefined);
        const saved = header ? f.groupFile[0] : f.groups[0];
        if (header) assert.deepEqual(f.groupFile.slice(1), rows);
        assert.equal(saved.chat_metadata.extensions.box.sibling, 'keep');
        assert.equal(saved.chat_metadata.extensions.neighbor.value, 1);
        assert.equal(saved.chat_metadata.extensions.box.storyOutline.playerLocation, f.store.playerLocation);
    }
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
    f.sync();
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
        savedPier(f);
        f.store.outlineData.outdoor.nodes.push({ id: 'old', name: 'home' });
        f.store.playerLocation = 'old';
        const save = f.saveChat;
        await save();
        if (!committed) f.saveChat = async () => { f.offline = true; };
        f.dropReceipt = true;
        assert.equal((await f.travel('pier-scene')).type, 'SAVE_PENDING');
        assert.equal(f.store.playerLocation, 'old');
        assert.equal(f.metadata.extensions.box.storyOutline.playerLocation, 'old');
        assert.doesNotMatch(f.prompt(), /port/);
        assert.equal(f.commands.length, 0);
        assert.equal((await f.run('DISCARD_SAVE')).type, 'SAVE_PENDING');
        f.dropReceipt = f.offline = false;
        const result = await f.run('DISCARD_SAVE');
        assert.equal(committed ? result.success : result.discarded, true);
        assert.equal(f.saves, committed ? 2 : 1);
        await save();
        assert.equal(f.saved.extensions.box.storyOutline.playerLocation, committed ? 'pier-scene' : 'old');
        assert.equal(f.commands.length, committed ? 1 : 0);
    }
});
