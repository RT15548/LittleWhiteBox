import { CARD, arrive, checkNews, parseDraft, replaceWorld, simulate, worldSnapshot } from './outline-world.js';
import {
    addScene, checkInside, currentScene, generateScene, mapDirectory, mapErrors, placeScene, refreshScene,
    resolveTarget, siteById, siteSuggestion, unlocated, validPosition,
} from './outline-map.js';
import { addNpc, attachContact, booksFor, conversation, lookup } from './outline-contacts.js';

const invalid = '模型返回的数据不完整，请检查高级模板后重试。';
const empty = '请先生成世界数据。';

async function generate(job, data, send) {
    const { owner, store } = job;
    const status = message => send({ type: 'GENERATE_WORLD_STATUS', requestId: data.requestId, message });
    const playerRequests = data.playerRequests || '';
    if (data.type === 'GENERATE_WORLD') {
        owner.draft = null;
        if (owner.mode === 'story') {
            status('正在构思世界大纲（1/2）…');
            const step1Data = parseDraft(await job.ask('worldGenStep1', { playerRequests }));
            owner.draft = { step1Data, playerRequests, ask: job.ask };
        }
    } else if (!owner.draft) throw new Error('当前聊天没有可继续使用的大纲，请重新生成。');
    const draft = owner.draft;
    if (draft) status('正在构建世界细节（2/2）…');
    const raw = await (draft?.ask ?? job.ask)('worldGenStep2', {
        step1Data: draft?.step1Data, playerRequests: draft?.playerRequests ?? playerRequests,
    });
    replaceWorld(store, raw, draft?.step1Data);
    return { worldData: { meta: draft?.step1Data?.meta, ...raw } };
}

function actionTaken(job) {
    const previous = job.store.simulationTarget;
    job.store.simulationTarget--;
    if (previous === 1) job.remind = true;
}

function narrate(job, value) {
    job.narration = value.replace(/\s+/g, ' ').trim();
}

async function travel(job, { destination, playerAction }) {
    const { store } = job;
    const maps = store.outlineData;
    const prev = currentScene(store);
    const target = resolveTarget(maps, destination);
    if (!target || target.id === store.playerLocation) throw new Error(mapErrors.changed);
    let arrival = target.id;
    let delta = 0;
    if (!target.map) {
        const result = await job.ask('sceneSwitch', {
            prevLocationName: prev?.label ?? unlocated, prevLocationInfo: prev?.map?.description || prev?.node?.info,
            targetLocationName: target.name, targetLocationType: target.node.type, targetLocationInfo: target.node.info, playerAction,
        });
        const localMap = result.local_map ?? result.scene_setup?.local_map;
        delta = result.review?.deviation?.score_delta;
        if (!localMap || !Number.isFinite(delta)) throw new Error(invalid);
        // Travel generates the confirmed site's own map, not a room with
        // a model-chosen title that might already belong to a saved scene.
        arrival = addScene(maps, checkInside({ ...localMap, name: target.name }), target.node.id, 'site').id;
    }
    const waiting = arrive(store, arrival, delta, job.cardName);
    actionTaken(job);
    narrate(job, `{{user}}${prev ? '离开了' + prev.label + '，' : ''}来到${target.label}。${playerAction ? '意图：' + playerAction : ''}` +
        (waiting.length ? waiting.join('、') + '已经在这里等你了。' : ''));
    return { sceneData: { scoreDelta: delta, newScore: store.deviationScore } };
}

async function local(job, data) {
    const { store } = job;
    const maps = store.outlineData;
    const current = currentScene(store);
    if (data.type !== 'GENERATE_LOCAL_MAP' && (!current || data.sceneId !== current.id)) throw new Error(mapErrors.changed);
    const vars = {
        locationName: current?.label ?? unlocated, currentLocalMap: current?.map ?? null,
        outdoorDescription: maps.outdoor?.description,
        locationInfo: current?.map?.description || current?.node?.info,
    };
    if (data.type === 'GENERATE_LOCAL_SCENE') {
        const result = await job.ask('localSceneGen', vars);
        const { Incident, Facade, Undercurrent } = result.side_story ?? {};
        if (![Incident, Facade, Undercurrent].every(v => typeof v === 'string' && v.trim())) throw new Error(invalid);
        const sceneSetup = { sideStory: { Facade, Undercurrent }, review: result.review };
        store.outlineData.sceneSetup = sceneSetup;
        actionTaken(job);
        narrate(job, Incident.replace(/^\s*\/?\s*(?:sendas|as)\s+name\s*=\s*(?:"[^"]*"|'[^']*'|\S+)\s+/i, ''));
        return { sceneSetup };
    }
    if (data.type === 'REFRESH_LOCAL_MAP') {
        if (!current.map) throw new Error('当前区域没有局部地图，请先生成。');
        const { inside } = await job.ask('localMapRefresh', {
            ...vars, lastScene: current.label, locationName: current.name, playerLocation: current.name,
        });
        refreshScene(maps, current.id, inside);
        actionTaken(job);
        return { localMapData: inside };
    }
    const { inside, site, scope, newSite } = await job.ask('localMapGen', {
        ...vars, mapDirectory: mapDirectory(maps),
        lastScene: current?.label ?? null,
    });
    const scene = generateScene(maps, inside, newSite == null ? site : null, scope);
    const waiting = arrive(store, scene.id, 0, job.cardName);
    if (waiting.length) narrate(job, waiting.join('、') + '已经在这里等你了。');
    actionTaken(job);
    const owner = siteById(maps, scene.siteId);
    return { localMapData: scene.inside, needsPlacement: !validPosition(owner), suggestion: owner ? null : siteSuggestion(newSite) };
}

async function communicate(job, data) {
    const thread = await conversation(job, data);
    const { history, contact } = thread;
    let response = {};
    switch (data.type) {
        case 'LOAD_SMS_HISTORY':
            return { ...history, worldbookUid: data.worldbookUid, worldbook: data.worldbook };
        case 'COMPRESS_SMS':
            await thread.compress();
            break;
        case 'EDIT_SMS':
            if (data.clear) {
                Object.assign(history, { messages: [], summaries: {}, summarizedCount: 0 });
            } else {
                history.messages.pop();
                history.summarizedCount = Math.min(history.summarizedCount, history.messages.length);
            }
            break;
        case 'SEND_SMS': {
            const { reply } = await job.ask('sms', { ...thread.vars, userMessage: data.userMessage });
            if (typeof reply !== 'string' || !reply.trim()) throw new Error(invalid);
            thread.append(data.userMessage, reply);
            break;
        }
        case 'SEND_INVITE': {
            const site = siteById(job.store.outlineData, data.siteId);
            if (!site) throw new Error(mapErrors.changed);
            const targetLocation = site.name;
            const result = await job.ask('invite', { ...thread.vars, targetLocation });
            if (typeof result.invite !== 'boolean' || typeof result.reply !== 'string' || !result.reply.trim()) throw new Error(invalid);
            thread.append('我邀请你前往「' + targetLocation + '」', result.reply);
            if (result.invite) {
                if (site.id === currentScene(job.store)?.node?.id) {
                    contact.location = targetLocation;
                    delete contact.waitingAt;
                    narrate(job, contact.name + '过来了。');
                } else contact.waitingAt = site.id;
                if (contact.worldbookUid === CARD) {
                    if (contact.waitingAt) job.store.outlineData.cardWaitingAt = site.id;
                    else delete job.store.outlineData.cardWaitingAt;
                }
            }
            response = { inviteData: { accepted: result.invite, reply: result.reply, targetLocation } };
            break;
        }
    }
    thread.stage();
    return { ...response, history, worldbookUid: contact.worldbookUid, worldbook: contact.worldbook };
}

async function add(job, data) {
    const { strangerName, strangerInfo } = data;
    const found = await lookup(job, {}, strangerName);
    let contact, npcData;
    if (found) {
        contact = { name: strangerName, worldbookUid: found.worldbookUid, worldbook: found.worldbook };
    } else {
        const primary = job.ctx.characters?.[job.ctx.characterId]?.data?.extensions?.world;
        if (!primary || !booksFor(job.ctx).includes(primary)) throw new Error('请先给角色卡绑定世界书。');
        npcData = await job.ask(data.npcType === 'importantNpc' ? 'importantNpc' : 'npc', { strangerName, strangerInfo });
        if (!npcData.name?.trim() || !Array.isArray(npcData.aliases)) throw new Error(invalid);
        contact = await addNpc(job, data, npcData, job.owner.comm);
    }
    attachContact(job.store, contact, strangerName);
    return { npcData, ...contact };
}

export async function runAction(job, data, send) {
    const { store } = job;
    const d = store.outlineData;
    switch (data.type) {
        case 'GENERATE_WORLD':
        case 'RETRY_WORLD_GEN_STEP2':
            return generate(job, data, send);
        case 'SIMULATE_WORLD': {
            if (!d.outdoor?.nodes?.length && !d.world?.news?.length) throw new Error(empty);
            const story = job.owner.mode === 'story';
            const result = await job.ask(story ? 'worldSim' : 'worldSimAssist', { currentWorldData: worldSnapshot(store) });
            const notice = simulate(store, result, story);
            return { simData: result, notice };
        }
        case 'REFRESH_WORLD_NEWS': {
            if (!d.world && !d.outdoor) throw new Error(empty);
            const result = await job.ask('worldNewsRefresh', { currentWorldData: worldSnapshot(store) });
            const news = checkNews(result.news);
            d.world = { ...d.world, news };
            return { news };
        }
        case 'SCENE_SWITCH': return travel(job, data);
        case 'PLACE_LOCAL_MAP':
            placeScene(store, data);
            return { placedId: data.sceneId };
        case 'GENERATE_LOCAL_SCENE':
        case 'GENERATE_LOCAL_MAP':
        case 'REFRESH_LOCAL_MAP': return local(job, data);
        case 'LOAD_SMS_HISTORY':
        case 'SEND_INVITE':
        case 'COMPRESS_SMS':
        case 'EDIT_SMS':
        case 'SEND_SMS': return communicate(job, data);
        case 'CHECK_WORLDBOOK_UID':
        case 'ADD_CONTACT': {
            if (!/^\d+$/.test(data.uid)) throw new Error('请输入数字 UID。');
            const { entry, worldbook, worldbookUid } = await lookup(job, { worldbookUid: data.uid, worldbook: data.worldbook });
            if (!entry.key?.length) throw new Error('该条目没有主要关键字。');
            if (data.type === 'CHECK_WORLDBOOK_UID') return { primaryKeys: entry.key, worldbook };
            if (!entry.key.includes(data.name)) throw new Error('名称已变化，请重新选择。');
            attachContact(store, { worldbookUid, worldbook, name: data.name });
            return {};
        }
        case 'GENERATE_NPC': return add(job, data);
        case 'IGNORE_STRANGER':
            d.strangers = d.strangers.filter(p => p.name !== data.name);
            return {};
        case 'EXTRACT_STRANGERS': {
            const result = await job.ask('stranger');
            const names = new Set([...(d.contacts || []), ...(d.strangers || []), { name: job.cardName }].map(p => p.name));
            const strangers = [];
            for (const item of result) {
                if (!item?.name?.trim() || names.has(item.name)) continue;
                names.add(item.name);
                strangers.push({ name: item.name, avatar: item.name[0], color: '#555', location: item.location || '未知', info: item.info || '' });
            }
            d.strangers = [...(d.strangers ?? []), ...strangers];
            return { strangers };
        }
        default: throw new Error('小白板操作已更新，请重新打开面板。');
    }
}
