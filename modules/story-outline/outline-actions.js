import { CARD, arrive, checkNews, parseDraft, replaceWorld, simulate, worldSnapshot } from './outline-world.js';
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

async function travel(job, data) {
    const { store } = job;
    const { targetLocationName: location, playerAction } = data;
    const prev = store.playerLocation;
    const nodes = store.outlineData.outdoor?.nodes ?? [];
    const target = nodes.find(n => n.name === location);
    let localMap = store.outlineData.indoor?.[location], delta = 0;
    if (!localMap?.description) {
        if (!target) throw new Error('目标地点已变化，请重新选择。');
        const result = await job.ask('sceneSwitch', {
            prevLocationName: prev, prevLocationInfo: nodes.find(n => n.name === prev)?.info,
            targetLocationName: location, targetLocationType: target.type, targetLocationInfo: target.info, playerAction,
        });
        localMap = result.local_map ?? result.scene_setup?.local_map;
        delta = result.review?.deviation?.score_delta;
        if (!localMap || !Number.isFinite(delta)) throw new Error(invalid);
    }
    const waiting = arrive(store, location, localMap, delta, job.ctx.name2);
    actionTaken(job);
    narrate(job, `{{user}}离开了${prev}，来到${location}。${playerAction ? '意图：' + playerAction : ''}` +
        (waiting.length ? waiting.join('、') + '已经在这里等你了。' : ''));
    return { sceneData: { scoreDelta: delta, newScore: store.deviationScore } };
}

async function local(job, data) {
    const { store } = job;
    const { indoor, outdoor } = store.outlineData;
    const locationName = store.playerLocation;
    const currentLocalMap = indoor?.[locationName];
    const vars = { locationName, currentLocalMap, outdoorDescription: outdoor?.description,
        locationInfo: currentLocalMap?.description || outdoor?.nodes?.find(n => n.name === locationName)?.info };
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
    const refresh = data.type === 'REFRESH_LOCAL_MAP';
    const { inside } = await job.ask(refresh ? 'localMapRefresh' : 'localMapGen', vars);
    if (!inside || (refresh && inside.name !== locationName)) throw new Error(invalid);
    const waiting = arrive(store, inside.name, inside, 0, job.ctx.name2);
    if (waiting.length) narrate(job, waiting.join('、') + '已经在这里等你了。');
    actionTaken(job);
    return { localMapData: inside };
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
            const { targetLocation } = data;
            const result = await job.ask('invite', { ...thread.vars, targetLocation });
            if (typeof result.invite !== 'boolean' || typeof result.reply !== 'string' || !result.reply.trim()) throw new Error(invalid);
            thread.append('我邀请你前往「' + targetLocation + '」', result.reply);
            if (result.invite) {
                contact.location = targetLocation;
                if (targetLocation === job.store.playerLocation) {
                    delete contact.waitingAt;
                    narrate(job, contact.name + '过来了。');
                } else contact.waitingAt = targetLocation;
                if (contact.worldbookUid === CARD) {
                    if (contact.waitingAt) job.store.outlineData.cardWaitingAt = targetLocation;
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
            simulate(store, result, story);
            return { simData: result };
        }
        case 'REFRESH_WORLD_NEWS': {
            if (!d.world && !d.outdoor) throw new Error(empty);
            const result = await job.ask('worldNewsRefresh', { currentWorldData: worldSnapshot(store) });
            const news = checkNews(result.news);
            d.world = { ...d.world, news };
            return { news };
        }
        case 'SCENE_SWITCH': return travel(job, data);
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
            const names = new Set([...(d.contacts || []), ...(d.strangers || []), { name: job.ctx.name2 }].map(p => p.name));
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
