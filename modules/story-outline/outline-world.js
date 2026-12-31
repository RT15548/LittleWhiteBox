import {
    MAP_VERSION, addScene, checkInside, checkNodes, createOutdoor, currentScene, hasText as text,
    initialRole, mapSnapshot, mergeSites, uniqueByName, unlocated,
} from './outline-map.js';
import { importBoard } from './outline-map-import.js';

const record = x => !!x && typeof x === 'object' && !Array.isArray(x);
const layers = ['L1_The_Veil', 'L2_The_Distortion', 'L3_The_Law', 'L4_The_Agent', 'L5_The_Axiom'];
export const visibleLayers = stage => layers.slice(0, Math.min(Math.max(0, stage), 3) + 2);
export const countdown = () => Math.floor(Math.random() * 5) + 3;
export const CARD = '__CHARACTER_CARD__';

export function newBoard() {
    return {
        stage: 0, deviationScore: 0, simulationTarget: 5, playerLocation: null,
        outlineData: { meta: null, world: null, outdoor: null, indoor: [], mapVersion: MAP_VERSION, sceneSetup: null, strangers: [], contacts: [] },
        dataChecked: { meta: true, world: true, outdoor: true, indoor: true, sceneSetup: true, strangers: false, contacts: false, characterContactSms: false },
    };
}

function requireShape(condition, message) {
    if (!condition) throw new Error(message);
}

export function checkField(key, value) {
    requireShape(['meta', 'world', 'sceneSetup', 'contacts', 'strangers', 'characterContactSms'].includes(key),
        '找不到这项数据，请重新打开小白板。');
    if (key === 'characterContactSms') {
        requireShape(Array.isArray(value?.messages) && value.messages.every(m =>
            ['sent', 'received'].includes(m?.type) && typeof m.text === 'string')
            && Number.isInteger(value.summarizedCount) && value.summarizedCount >= 0
            && value.summarizedCount <= value.messages.length && record(value.summaries),
        '角色短信需要包含消息列表、摘要和已总结的消息数。');
        return;
    }
    if (value == null) return;
    const valid = key === 'contacts' || key === 'strangers'
        ? Array.isArray(value) && value.every(p => text(p?.name) && (!p.messages || Array.isArray(p.messages)))
        : record(value);
    requireShape(valid, '数据格式不正确，请检查「' + key + '」的数据，原数据已保留。');
    if (key === 'world' && value.news != null) checkNews(value.news, false);
    if (key === 'meta') {
        if (value.user_guide?.guides != null) requireShape(Array.isArray(value.user_guide.guides), '行动指南需要是列表。');
        const onion = value.onion_layers ?? value.truth?.onion_layers;
        for (const key of layers) {
            const layer = onion?.[key];
            if (layer === undefined) continue;
            requireShape(Array.isArray(layer) && layer.every(item => text(item?.desc)), '大纲的剧情层次中缺少有效描述，请检查大纲数据。');
        }
    }
}

export function checkNews(news, required = true) {
    requireShape(Array.isArray(news) && (!required || news.length) && news.every(item => text(item?.title) && text(item.content)),
        '世界资讯缺少有效新闻，请检查新闻标题和内容。');
    return news;
}

// The legacy object is also the host's last saved value. Keep a stable
// projection while it is open, and let the normal confirmed save replace it.
const imports = new WeakMap();
export function readBoard(store, sourceId) {
    const data = store.outlineData;
    if (data == null) return { ...store, outlineData: newBoard().outlineData, playerLocation: null };
    requireShape(record(data), '无法读取这个聊天的小白板存档，已保留原数据。');
    if (data.mapVersion === MAP_VERSION) return store;
    requireShape(data.mapVersion == null, '请升级小白板后再打开这份地图，已保留原数据。');
    const source = sourceId(store);
    const loaded = imports.get(store);
    if (loaded?.source !== source) {
        const board = importBoard(store, source);
        if (data.maps || data.world?.maps || data.inside) checkField('world', board.outlineData.world);
        imports.set(store, { source, board });
    }
    return imports.get(store).board;
}

export function parseDraft(raw) {
    const meta = raw.meta ?? raw;
    const truth = meta.truth ?? (meta.background ? { background: meta.background, driver: meta.driver } : null);
    requireShape(text(truth?.background), '大纲缺少背景真相，请重新生成大纲。');
    const onion = { ...(meta.onion_layers ?? truth.onion_layers) };
    for (const key of layers) {
        if (record(onion[key])) onion[key] = [onion[key]];
    }
    const draft = { ...meta, truth, onion_layers: onion };
    checkField('meta', draft);
    return { meta: draft };
}

export function replaceWorld(store, raw, draft) {
    const maps = raw.maps ?? raw.world?.maps ?? raw;
    requireShape(record(maps.outdoor), '模型没有返回有效的大地图，请检查生成模板。');
    checkNodes(maps.outdoor.nodes);
    requireShape(record(raw.world), '模型没有返回世界资讯，请检查生成模板。');
    checkNews(raw.world.news, false);
    const world = { ...raw.world };
    delete world.maps;
    const outdoor = createOutdoor(maps.outdoor);
    const name = raw.playerLocation || outdoor.nodes.find(node => node.type === 'home')?.name || outdoor.nodes[0].name;
    const site = uniqueByName(outdoor.nodes, name);
    requireShape(site, '初始位置需要对应大地图上唯一的地点，请检查地点名称。');
    const fresh = { outdoor, indoor: [], mapVersion: MAP_VERSION };
    const playerLocation = maps.inside == null ? site.id
        : addScene(fresh, checkInside(maps.inside), site.id, initialRole(site, maps.inside.name)).id;
    const d = store.outlineData;
    const contacts = (d.contacts ?? []).map(contact => {
        const copy = { ...contact };
        delete copy.waitingAt;
        return copy;
    });
    delete d.timeline;
    delete d.cardWaitingAt;
    Object.assign(store, { playerLocation, stage: 0, deviationScore: 0, simulationTarget: countdown(),
        outlineData: { ...d, contacts, meta: draft ? draft.meta : d.meta, world, ...fresh, sceneSetup: null } });
}

export function worldSnapshot(store) {
    const { meta, world, timeline } = store.outlineData;
    const maps = mapSnapshot(store.outlineData);
    return JSON.stringify({ meta, world, maps, timeline, playerLocation: currentScene(store)?.label ?? unlocated });
}

export function simulate(store, update, story) {
    const d = store.outlineData;
    const next = { ...d };
    const outdoor = update.maps?.outdoor;
    let notice;
    if (update.world) {
        checkNews(update.world.news);
        next.world = { ...d.world, news: update.world.news };
    }
    if (outdoor && (text(outdoor.description) || outdoor.nodes?.length)) {
        ({ outdoor: next.outdoor, notice } = mergeSites(d, outdoor));
    }
    if (story) {
        const meta = structuredClone(d.meta || {});
        const changes = update.meta ?? update;
        if (text(changes.truth?.driver?.tactic)) {
            meta.truth = { ...meta.truth, driver: { ...meta.truth?.driver, tactic: changes.truth.driver.tactic } };
        }
        for (const key of layers.slice(0, 4)) {
            const layer = changes.onion_layers?.[key];
            if (Array.isArray(layer) && layer.length && layer.every(item => text(item?.desc))) {
                meta.onion_layers = { ...meta.onion_layers, [key]: layer };
            }
        }
        for (const key of ['user_guide', 'atmosphere', 'trajectory']) {
            const patch = changes[key];
            if (!record(patch) || !Object.keys(patch).length) continue;
            const previous = meta[key];
            meta[key] = { ...previous, ...patch };
            if (key === 'atmosphere' && record(patch.current)) {
                meta[key].current = { ...previous?.current, ...patch.current };
            }
        }
        checkField('meta', meta);
        if (Object.keys(meta).length) next.meta = meta;
    }
    requireShape(JSON.stringify(d) !== JSON.stringify(next), notice || '没有收到有效的世界变化，原进度已保留。');
    store.outlineData = next;
    store.stage = Math.min(10, store.stage + 1);
    store.simulationTarget = countdown();
    return notice;
}

export function arrive(store, location, delta, cardName) {
    const d = store.outlineData;
    if (location !== store.playerLocation) d.sceneSetup = null;
    store.playerLocation = location;
    store.deviationScore = Math.min(100, Math.max(0, store.deviationScore + (Number(delta) || 0)));
    const waiting = [];
    const meeting = currentScene(store)?.node;
    if (!meeting) return waiting;
    if (d.cardWaitingAt === meeting.id) {
        waiting.push(cardName);
        delete d.cardWaitingAt;
    }
    for (const contact of d.contacts ?? []) {
        if (contact.waitingAt !== meeting.id) continue;
        waiting.push(contact.name);
        contact.location = meeting.name;
        delete contact.waitingAt;
    }
    return waiting;
}
