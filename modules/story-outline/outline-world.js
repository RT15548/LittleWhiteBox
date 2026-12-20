const record = x => !!x && typeof x === 'object' && !Array.isArray(x);
const text = x => typeof x === 'string' && !!x.trim();
const layers = ['L1_The_Veil', 'L2_The_Distortion', 'L3_The_Law', 'L4_The_Agent', 'L5_The_Axiom'];
export const visibleLayers = stage => layers.slice(0, Math.min(Math.max(0, stage), 3) + 2);
export const countdown = () => Math.floor(Math.random() * 5) + 3;
export const CARD = '__CHARACTER_CARD__';

export function newBoard() {
    return {
        stage: 0, deviationScore: 0, simulationTarget: 5, playerLocation: '家',
        outlineData: { meta: null, world: null, outdoor: null, indoor: null, sceneSetup: null, strangers: [], contacts: [] },
        dataChecked: { meta: true, world: true, outdoor: true, indoor: true, sceneSetup: true, strangers: false, contacts: false, characterContactSms: false },
    };
}

function requireShape(condition, message) {
    if (!condition) throw new Error(message);
}

export function checkField(key, value) {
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
    if (key === 'outdoor' && value.nodes != null) checkNodes(value.nodes, false);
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

function checkNodes(nodes, required = true) {
    requireShape(Array.isArray(nodes) && (!required || nodes.length) && nodes.every(n => text(n?.name)),
        '地图缺少有效地点，请检查生成模板。');
}

export function checkNews(news, required = true) {
    requireShape(Array.isArray(news) && (!required || news.length) && news.every(item => text(item?.title) && text(item.content)),
        '世界资讯缺少有效新闻，请检查新闻标题和内容。');
    return news;
}

// The former first write stored a world reply before the frame flattened it.
// Convert that known shape only, without fabricating missing contacts or a map.
export function readBoard(store) {
    if (store.outlineData == null) store.outlineData = newBoard().outlineData;
    const d = store.outlineData;
    requireShape(record(d), '无法读取这个聊天的小白板存档，已保留原数据。');
    const maps = d.maps ?? d.world?.maps;
    if (maps || d.inside) {
        const { maps: nested, inside = nested?.inside ?? maps?.inside, playerLocation, ...next } = d;
        const outdoor = d.outdoor ?? maps?.outdoor;
        requireShape(record(outdoor), '旧存档中的地图无法识别，已保留原数据。');
        requireShape(!maps || Object.keys(maps).every(key => ['outdoor', 'inside', 'indoor'].includes(key)),
            '旧存档含有无法识别的地图数据，已保留原数据。');
        const loc = playerLocation || inferLocation(outdoor) || store.playerLocation;
        next.outdoor = outdoor;
        if (maps?.indoor) next.indoor = { ...maps.indoor, ...d.indoor };
        if (inside) next.indoor = { ...next.indoor, [loc]: inside };
        if (d.world?.maps) {
            next.world = { ...d.world };
            delete next.world.maps;
        }
        // An unrelated bad draft must remain accessible through the editor.
        for (const key of ['outdoor', 'indoor', 'world']) checkField(key, next[key]);
        store.outlineData = next;
        store.playerLocation = loc;
    }
    store.outlineData.contacts ??= [];
    store.outlineData.strangers ??= [];
    return store;
}

function inferLocation(outdoor) {
    return outdoor.nodes?.find?.(n => n?.type === 'home')?.name || outdoor.nodes?.[0]?.name;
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
    const playerLocation = raw.playerLocation || inferLocation(maps.outdoor);
    requireShape(maps.outdoor.nodes.some(node => node.name === playerLocation), '初始位置在地图上找不到，请检查地点名称。');
    if (maps.inside != null) checkInside(maps.inside);
    const d = store.outlineData;
    const contacts = (d.contacts ?? []).map(contact => {
        const copy = { ...contact };
        delete copy.waitingAt;
        return copy;
    });
    delete d.timeline;
    delete d.cardWaitingAt;
    Object.assign(store, { playerLocation, stage: 0, deviationScore: 0, simulationTarget: countdown(),
        outlineData: { ...d, contacts, meta: draft ? draft.meta : d.meta, world, outdoor: maps.outdoor,
            indoor: maps.inside ? { [playerLocation]: maps.inside } : {}, sceneSetup: null } });
}

export function checkInside(map) {
    requireShape(text(map?.name) && text(map?.description), '局部地图缺少地点名称或描述。');
    if (map.nodes != null) checkNodes(map.nodes, false);
    return map;
}

export function worldSnapshot(store) {
    const { meta, world, outdoor, indoor, timeline } = store.outlineData;
    return JSON.stringify({ meta, world, maps: { outdoor, indoor }, timeline, playerLocation: store.playerLocation });
}

export function simulate(store, update, story) {
    const d = store.outlineData;
    const next = { ...d };
    const outdoor = update.maps?.outdoor;
    if (update.world) {
        checkNews(update.world.news);
        next.world = { ...d.world, news: update.world.news };
    }
    if (outdoor && (text(outdoor.description) || outdoor.nodes?.length)) {
        const nodes = new Map((d.outdoor?.nodes || []).map(n => [n.name, n]));
        if (outdoor.nodes?.length) {
            checkNodes(outdoor.nodes);
            for (const node of outdoor.nodes) nodes.set(node.name, { ...nodes.get(node.name), ...node });
        }
        next.outdoor = { ...d.outdoor, description: outdoor.description || d.outdoor?.description, nodes: [...nodes.values()] };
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
    requireShape(JSON.stringify(d) !== JSON.stringify(next), '没有收到有效的世界变化，原进度已保留。');
    store.outlineData = next;
    store.stage = Math.min(10, store.stage + 1);
    store.simulationTarget = countdown();
}

export function arrive(store, location, map, delta = 0, cardName) {
    const d = store.outlineData;
    if (map) d.indoor = { ...d.indoor, [location]: checkInside(map) };
    if (location !== store.playerLocation) d.sceneSetup = null;
    store.playerLocation = location;
    store.deviationScore = Math.min(100, Math.max(0, store.deviationScore + (Number(delta) || 0)));
    const waiting = [];
    if (d.cardWaitingAt === location) {
        waiting.push(cardName);
        delete d.cardWaitingAt;
    }
    for (const contact of d.contacts ?? []) {
        if (contact.waitingAt !== location) continue;
        waiting.push(contact.name);
        delete contact.waitingAt;
    }
    return waiting;
}
