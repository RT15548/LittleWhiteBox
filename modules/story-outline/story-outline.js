import { tryParseJson } from '../../shared/common/json-candidate.js';
import { generateFeatureText, handleTextApiRequest, resolveTextApi } from '../text-api/host.js';
import { TEXT_API_COPY } from '../text-api/copy.js';
import { snapshotContext } from './outline-context.js';
import { createOutlineInjection } from './outline-injection.js';
import { newBoard, readBoard, visibleLayers, checkField } from './outline-world.js';
import { contactLocation, currentScene, meetingName, unlocated } from './outline-map.js';
import { checkEditBase, checkMeetings, editMaps, restoreMaps } from './outline-map-edit.js';
import { booksFor } from './outline-contacts.js';
import { runAction } from './outline-actions.js';
import { createTemplates, readTemplates, changeTemplate, buildOverlayHtml, MOBILE_LAYOUT_STYLE, DESKTOP_LAYOUT_STYLE } from './story-outline-prompt.js';
import { extension_settings } from '../../../../../extensions.js';
import { boardSource, prepareSave } from './outline-save.js';
import { chat_metadata, processCommands, eventSource, event_types as st_event_types } from '../../../../../../script.js';
import { sendMessageAs } from '../../../../../slash-commands.js';
import { getContext } from "../../../../../st-context.js";
import { getStringHash } from '../../../../../utils.js';
import { EXT_ID, extensionFolderPath } from "../../core/constants.js";
import { createModuleEvents, event_types } from "../../core/event-manager.js";
import { createMessageButtonOwnership } from "../../core/message-button-ownership.js";
import { StoryOutlineStorage } from "../../core/server-storage.js";
import { promptManager } from "../../../../../openai.js";
import { postToIframe, isTrustedMessage } from "../../core/iframe-messaging.js";
import { observeBackgroundTask } from '../../shared/common/async-errors.js';


const events = createModuleEvents('storyOutline');
const IFRAME_PATH = `${extensionFolderPath}/modules/story-outline/story-outline.html`;
const STORAGE_KEYS = { global: 'LittleWhiteBox_StoryOutline_GlobalSettings', comm: 'LittleWhiteBox_StoryOutline_CommSettings' };
const OVERLAY_LAYOUT_KEY = 'LittleWhiteBox_StoryOutline_OverlayLayout';
const CHANGED = '聊天已切换，请在当前聊天重新操作。';
const CONFIG_KEY = 'promptConfig';
let overlayCreated = false, frameReady = false;
const messageButtonOwnership = createMessageButtonOwnership();

/** 移动端检测 */
const isMobile = () => window.innerWidth < 550;

/** 安全执行函数 */
const safe = fn => { try { return fn(); } catch { return null; } };

/** localStorage读写 */
const getStore = (k, def) => safe(() => JSON.parse(localStorage.getItem(k))) || def;
const setStore = (k, v) => safe(() => localStorage.setItem(k, JSON.stringify(v)));

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function readOverlayLayout() {
    const layout = getStore(OVERLAY_LAYOUT_KEY, null);
    if (!layout || typeof layout !== 'object' || Array.isArray(layout)) {
        return { mobile: {}, desktop: {} };
    }
    return {
        mobile: layout.mobile && typeof layout.mobile === 'object' && !Array.isArray(layout.mobile) ? layout.mobile : {},
        desktop: layout.desktop && typeof layout.desktop === 'object' && !Array.isArray(layout.desktop) ? layout.desktop : {}
    };
}

function writeOverlayLayout(layout) {
    setStore(OVERLAY_LAYOUT_KEY, layout);
}

function getDesktopLayoutBounds(overlay) {
    const overlayWidth = overlay?.clientWidth || window.innerWidth;
    const overlayHeight = overlay?.clientHeight || window.innerHeight;
    return {
        maxWidth: Math.max(400, Math.floor(Math.min(window.innerWidth * 0.95, overlayWidth))),
        maxHeight: Math.max(300, Math.floor(Math.min(window.innerHeight * 0.9, overlayHeight))),
        overlayWidth,
        overlayHeight
    };
}

function normalizeDesktopOverlayLayout(layout, overlay) {
    if (!layout || typeof layout !== 'object') return null;
    const widthValue = Number(layout.width);
    const heightValue = Number(layout.height);
    const leftValue = Number(layout.left);
    const topValue = Number(layout.top);
    if (![widthValue, heightValue, leftValue, topValue].every(Number.isFinite)) return null;

    const bounds = getDesktopLayoutBounds(overlay);
    const width = clamp(Math.round(widthValue), 400, bounds.maxWidth);
    const height = clamp(Math.round(heightValue), 300, bounds.maxHeight);

    return {
        width,
        height,
        left: clamp(Math.round(leftValue), 0, Math.max(0, bounds.overlayWidth - width)),
        top: clamp(Math.round(topValue), 0, Math.max(0, bounds.overlayHeight - height))
    };
}

function applySavedOverlayLayout(wrap, overlay) {
    if (!wrap || !overlay) return;

    if (isMobile()) {
        const { mobile } = readOverlayLayout();
        const fallbackHeight = Math.round(window.innerHeight * 0.4);
        const height = clamp(Math.round(Number(mobile?.height) || fallbackHeight), 44, Math.round(window.innerHeight * 0.9));
        wrap.style.setProperty('height', `${height}px`, 'important');
        wrap.style.setProperty('top', '0px', 'important');
        return;
    }

    const { desktop } = readOverlayLayout();
    const normalized = normalizeDesktopOverlayLayout(desktop, overlay);
    if (!normalized) return;

    wrap.style.setProperty('left', `${normalized.left}px`, 'important');
    wrap.style.setProperty('top', `${normalized.top}px`, 'important');
    wrap.style.setProperty('width', `${normalized.width}px`, 'important');
    wrap.style.setProperty('height', `${normalized.height}px`, 'important');
    wrap.style.setProperty('transform', 'none', 'important');
}

function saveCurrentOutlineOverlayLayout() {
    const overlay = document.getElementById("xiaobaix-story-outline-overlay");
    const wrap = overlay?.querySelector(".xb-so-frame-wrap");
    if (!overlay || !wrap) return;

    const layout = readOverlayLayout();
    const overlayRect = overlay.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();

    if (isMobile()) {
        layout.mobile = {
            height: clamp(Math.round(wrapRect.height), 44, Math.round(window.innerHeight * 0.9))
        };
    } else {
        layout.desktop = normalizeDesktopOverlayLayout({
            width: wrapRect.width,
            height: wrapRect.height,
            left: wrapRect.left - overlayRect.left,
            top: wrapRect.top - overlayRect.top
        }, overlay) || layout.desktop || {};
    }

    writeOverlayLayout(layout);
}

// Only accept a complete reply. A nested object in an unfinished outline
// can itself look like a valid draft and incorrectly start a second request.
export function extractJson(input, isArray = false) {
    const text = input.trim();
    const fenced = text.match(/^`{3}(?:json)?\s*([\s\S]*?)\s*`{3}$/i);
    const result = tryParseJson(fenced?.[1] ?? text);
    if (!result.ok || !result.value || typeof result.value !== 'object') return null;
    return Array.isArray(result.value) === isArray ? result.value : null;
}

// ==================== 4. 存储管理 ====================

/** 获取扩展设置 */
const enabled = () => {
    const settings = extension_settings[EXT_ID];
    return settings?.enabled === true && settings.storyOutline?.enabled === true;
};

function storedBoard() {
    const root = (chat_metadata.extensions ||= {})[EXT_ID] ||= {};
    return root.storyOutline ||= newBoard();
}

function getOutlineStore(original = storedBoard()) {
    return readBoard(original, source => {
        const { groupId, chatId } = getContext();
        return getStringHash(JSON.stringify([groupId, cardKey(), chatId, source]));
    });
}

function getCharSmsHistory() {
    return chat_metadata.LittleWhiteBox_StoryOutline?.characterContactSmsHistory ??
        { messages: [], summarizedCount: 0, summaries: {} };
}

function identity() {
    const ctx = getContext();
    return JSON.stringify([ctx.groupId, ctx.characters?.[ctx.characterId]?.avatar, ctx.chatId]);
}

function cardKey() {
    const ctx = getContext();
    return !ctx.groupId && ctx.characters?.[ctx.characterId]?.avatar || '';
}

// The card contact belongs to the chat. A group's current speaker can be
// empty or change while an invitation or a trip is in progress.
function cardContactName(ctx) {
    const char = ctx.groupId == null ? ctx.characters?.[ctx.characterId] : null;
    return char?.name || char?.data?.name || char?.avatar || '角色卡';
}

function formatOutlinePrompt() {
    const store = getOutlineStore();
    if (!store?.outlineData) return "";

    const { outlineData: d, dataChecked: c } = store, stage = store.stage ?? 0;
    let text = "## Story Outline (剧情数据)\n\n", has = false;

    // 世界真相
    if (c?.meta && d.meta?.truth) {
        has = true;
        text += "### 世界真相 (World Truth)\n> 注意：以下信息仅供生成逻辑参考，不可告知玩家。\n";
        if (d.meta.truth.background) text += `* 背景真相: ${d.meta.truth.background}\n`;
        const dr = d.meta.truth.driver;
        if (dr) { if (dr.source) text += `* 驱动: ${dr.source}\n`; if (dr.target_end) text += `* 目的: ${dr.target_end}\n`; if (dr.tactic) text += `* 当前手段: ${dr.tactic}\n`; }

        // 当前气氛
        const atm = d.meta.atmosphere?.current;
        if (atm) {
            if (atm.environmental) text += `* 当前气氛: ${atm.environmental}\n`;
            if (atm.npc_attitudes) text += `* NPC态度: ${atm.npc_attitudes}\n`;
        }

        const onion = d.meta.onion_layers || d.meta.truth.onion_layers;
        if (onion) {
            text += "* 当前可见层级:\n";
            visibleLayers(stage).forEach(k => {
                const l = onion[k]; if (!l || !Array.isArray(l) || !l.length) return;
                const name = k.replace(/_/g, ' - ');
                for (const item of l) {
                    if (item?.desc) text += `  - [${name}] ${item.desc}${item.logic ? ': ' + item.logic : ''}\n`;
                }
            });
        }
        text += "\n";
    }

    // 世界资讯
    if (c?.world && d.world?.news?.length) { has = true; text += "### 世界资讯 (News)\n"; d.world.news.forEach(n => { text += `* ${n.title}: ${n.content}\n`; }); text += "\n"; }

    // 环境信息
    const current = currentScene(store);
    let mapC = c?.outdoor && d.outdoor?.description ? `> 大地图环境: ${d.outdoor.description}\n` : '';
    const local = c?.indoor && current?.map;
    const area = c?.outdoor && current?.node;
    const location = local ? (area ? current.label : current.name) : area?.name;
    if (location) mapC += `\n> 当前地点 (${location}):\n${local?.description || area?.info || ''}\n`;
    if (mapC) { has = true; text += `### 环境信息 (Environment)\n${mapC}\n`; }

    // 周边人物
    let charC = "";
    if (c?.contacts && d.contacts?.length) {
        charC += '* 联络人:\n';
        for (const contact of d.contacts) {
            const location = contactLocation(d, contact);
            charC += `  - ${contact.name}${location ? ' @ ' + location : ''}: ${contact.info || ''}\n`;
        }
    }
    if (c?.strangers && d.strangers?.length) { charC += "* 陌路人:\n"; d.strangers.forEach(p => charC += `  - ${p.name}${p.location ? ` @ ${p.location}` : ''}: ${p.info || ''}\n`); }
    if (charC) { has = true; text += `### 周边人物 (Characters)\n${charC}\n`; }

    // 当前剧情
    if (c?.sceneSetup && d.sceneSetup) {
        const ss = d.sceneSetup.sideStory || d.sceneSetup.side_story || d.sceneSetup;
        if (ss && (ss.Facade || ss.Undercurrent)) {
            has = true;
            text += "### 当前剧情 (Current Scene)\n";
            if (ss.Facade) text += `* 表现: ${ss.Facade}\n`;
            if (ss.Undercurrent) text += `* 暗流: ${ss.Undercurrent}\n`;
            text += "\n";
        }
    }

    // 角色卡短信
    if (c?.characterContactSms) {
        const charName = cardContactName(getContext()), hist = getCharSmsHistory();
        const sums = hist?.summaries || {}, sumKeys = Object.keys(sums).filter(k => k !== '_count').sort((a, b) => a - b);
        const msgs = hist?.messages || [], sc = hist?.summarizedCount || 0, rem = msgs.slice(sc);
        if (sumKeys.length || rem.length) {
            has = true; text += `### ${charName}短信记录\n`;
            if (sumKeys.length) text += `[摘要] ${sumKeys.map(k => sums[k]).join('；')}\n`;
            if (rem.length) text += rem.map(m => `${m.type === 'sent' ? getContext().name1 : charName}：${m.text}`).join('\n') + "\n";
            text += "\n";
        }
    }

    return has ? text.trim() : "";
}

function proseContent() {
    if (!chat_metadata.extensions?.[EXT_ID]?.storyOutline) return '';
    try { return formatOutlinePrompt(); }
    catch (error) {
        console.warn({ source: import.meta.url, operation: 'formatOutlinePrompt' }, error);
        return '';
    }
}

const injection = createOutlineInjection(() => promptManager, enabled, proseContent, identity);
let session;

function startSession() {
    session?.controller.abort();
    injection.clear();
    const next = { identity: identity(), card: cardKey(), controller: new AbortController(), busy: false, draft: null };
    session = next;
    next.ready = loadConfig(next);
    observeBackgroundTask(next.ready, { source: import.meta.url, operation: 'loadConfig' });
    return next;
}

async function loadConfig(owner) {
    const [settings, global, scoped] = await Promise.all([
        StoryOutlineStorage.getStrict('settings'),
        StoryOutlineStorage.getStrict(CONFIG_KEY),
        owner.card ? StoryOutlineStorage.getStrict(CONFIG_KEY + ':' + owner.card) : null,
    ]);
    if (owner !== session) return;
    owner.mode = settings?.globalSettings?.mode ?? getStore(STORAGE_KEYS.global, {}).mode ?? 'assist';
    owner.comm = { historyCount: 50, npcPosition: 0, npcOrder: 100,
        ...(settings?.commSettings ?? getStore(STORAGE_KEYS.comm, {})) };
    owner.templates = createTemplates(readTemplates(global), readTemplates(scoped));
}

function postFrame(payload) {
    const iframe = document.getElementById('xiaobaix-story-outline-iframe');
    if (frameReady && iframe?.contentWindow) postToIframe(iframe, payload, 'LittleWhiteBox');
}

function sendSettings() {
    const store = getOutlineStore();
    postFrame({
        type: 'LOAD_SETTINGS', globalSettings: { mode: session.mode }, commSettings: session.comm,
        stage: store.stage, deviationScore: store.deviationScore, simulationTarget: store.simulationTarget,
        playerLocation: store.playerLocation, dataChecked: store.dataChecked, outlineData: store.outlineData,
        promptConfig: session.templates.payload, characterCardName: cardContactName(getContext()),
        characterContactSmsHistory: getCharSmsHistory(), canSaveCharacter: !!session.card, books: booksFor(getContext()),
    });
}

async function saveTemplates(job, data) {
    const { owner } = job;
    const scoped = data.scope === 'character';
    if (scoped && !owner.card) throw new Error('请选择单独的角色卡再保存。');
    const stores = owner.templates.payload.stores;
    const target = changeTemplate(scoped ? stores.character : stores.global, data);
    const key = scoped ? CONFIG_KEY + ':' + owner.card : CONFIG_KEY;
    await StoryOutlineStorage.updateAndSave(draft => {
        if (Object.keys(target.promptSources).length || Object.keys(target.jsonTemplates).length) draft[key] = target;
        else delete draft[key];
    }, { silent: false, signal: job.signal });
    job.check();
    owner.templates = createTemplates(scoped ? stores.global : target, scoped ? target : stores.character);
    postFrame({ type: 'PROMPT_CONFIG_UPDATED', promptConfig: owner.templates.payload });
}

async function saveSettings(job, data) {
    const { globalSettings, commSettings, changes, dataChecked } = data;
    await StoryOutlineStorage.updateAndSave(draft => {
        draft.settings = { globalSettings, commSettings };
    }, { silent: false, signal: job.signal });
    job.check();
    job.owner.mode = globalSettings.mode;
    job.owner.comm = commSettings;
    job.store.dataChecked = dataChecked;
    for (const key of ['stage', 'deviationScore', 'simulationTarget']) {
        if (Object.hasOwn(changes, key)) job.store[key] = changes[key];
    }
}

function snapshotVars(store, owner) {
    return {
        storyOutline: formatOutlinePrompt(), historyCount: owner.comm.historyCount, mode: owner.mode,
        stage: store.stage, deviationScore: store.deviationScore, simulationTarget: store.simulationTarget,
        playerLocation: currentScene(store)?.label ?? unlocated,
        currentAtmosphere: store.outlineData.meta?.atmosphere?.current,
        existingContacts: (store.outlineData.contacts ?? []).map(contact => {
            if (!contact.waitingAt) return contact;
            const name = meetingName(store.outlineData, contact.waitingAt);
            return { ...contact, waitingAt: name, location: name };
        }),
        existingStrangers: store.outlineData.strangers ?? [],
    };
}

// Freeze the model, templates and context together; a retry owns the same
// snapshot as the paid first step, but never another chat's abort signal.
function createRequest(job) {
    const { owner, signal, ctx } = job;
    const templates = owner.templates;
    let preset, expand, vars;
    return async (key, extra = {}) => {
        job.check();
        vars ??= snapshotVars(job.store, owner);
        preset ??= await resolveTextApi('outline');
        job.check();
        const lore = templates.needsLore(key) || (key === 'worldGenStep1' && templates.needsLore('worldGenStep2'));
        expand ??= await snapshotContext(ctx, vars.historyCount, lore);
        job.check();
        const messages = templates.build(key, { ...vars, ...extra }, expand);
        let result;
        try {
            result = await generateFeatureText('outline', { messages, signal, prepared: true }, preset);
        } catch (error) {
            if (!error.status || error.message.includes(String(error.status))) throw error;
            throw new Error(`HTTP ${error.status}：${error.message}`, { cause: error });
        }
        job.check();
        if (result.truncated) throw new Error('模型回复已被截断，请提高最大输出长度后重试。');
        const text = String(result.text || '').trim();
        if (!text) throw new Error(TEXT_API_COPY.emptyResponse);
        const parsed = extractJson(text, key === 'stranger');
        if (!parsed) throw new Error('模型回复无法解析为所需的 JSON，请检查生成模板。');
        return parsed;
    };
}

function createJob(owner) {
    const ctx = getContext();
    if (!ctx.chatId) throw new Error('请先打开一个聊天，再使用小白板。');
    const original = storedBoard();
    const board = getOutlineStore(original);
    const cardSms = getCharSmsHistory();
    const job = {
        owner, ctx, signal: owner.controller.signal, source: boardSource(), store: structuredClone(board),
        cardName: cardContactName(ctx), cardSms: structuredClone(cardSms),
        current: () => owner === session && owner.identity === identity() && enabled() && original === storedBoard(),
        check() {
            if (!job.current()) throw new Error(CHANGED);
        },
        prepareSave: () => prepareSave(job, original, cardSms, board),
    };
    job.ask = createRequest(job);
    return job;
}

async function finishSave(owner, pending, discard = false) {
    const { job, reply } = pending;
    let saved;
    try {
        saved = await pending.save(discard);
    } catch (error) {
        if (!job.current()) {
            if (owner !== session) return;
            owner.pending = null;
            postFrame({ type: reply.requestId ? reply.type : 'BOARD_ERROR', requestId: reply.requestId,
                error: CHANGED, saveResolved: true });
            return;
        }
        owner.pending = pending;
        postFrame({ type: 'SAVE_PENDING', error: error.message, bookSaved: !!job.bookSaved });
        return;
    }
    reply.saveResolved = !!owner.pending;
    owner.pending = null;
    if (reply.type === 'GENERATE_WORLD_RESULT') owner.draft = null;
    injection.sync();
    sendSettings();
    if (!saved) {
        postFrame({ type: reply.requestId ? reply.type : 'BOARD_ERROR', requestId: reply.requestId, discarded: true,
            error: job.bookSaved ? '世界书已保存，已停止重试聊天存档。' : '已停止重试保存。' });
        return;
    }
    postFrame(reply);
    try {
        if (job.skipNarration) {
            postFrame({ type: 'NARRATION_SKIPPED', message: '聊天记录有变化，为保留原消息，已跳过剧情提示。请重新打开聊天。' });
        } else if (job.narration) await sendMessageAs({ name: '剧情任务' }, job.narration);
        job.check();
        if (job.remind) await processCommands('/echo 该进行世界推演啦！');
    } catch (error) {
        if (owner === session) postFrame({ type: 'BOARD_ERROR', error: '小白板已保存，但未能发送剧情提示：' + error.message });
    }
}

const reads = new Set(['LOAD_SMS_HISTORY', 'CHECK_WORLDBOOK_UID']);
async function dispatch(data) {
    const owner = session;
    if (!owner || !enabled() || owner.identity !== identity()) return;
    const { type, requestId } = data;
    if (type === 'CLOSE_PANEL') return hideOverlay();
    if (type === 'FRAME_READY') frameReady = true;
    if (type === 'TEXT_API_REQUEST') {
        return handleTextApiRequest(data, 'outline', payload => { if (owner === session) postFrame(payload); });
    }
    const resultType = type === 'RETRY_WORLD_GEN_STEP2' ? 'GENERATE_WORLD_RESULT' : type + '_RESULT';
    let locked = false;
    try {
        owner.ready ??= loadConfig(owner);
        try { await owner.ready; }
        catch (error) { owner.ready = null; throw error; }
        if (owner !== session || owner.identity !== identity()) return;
        if (type === 'FRAME_READY' || type === 'GET_SETTINGS') return sendSettings();
        if (!reads.has(type)) {
            if (owner.busy) throw new Error('上一次操作仍在进行，请稍后再试。');
            owner.busy = locked = true;
        }
        if (type === 'RETRY_SAVE' || type === 'DISCARD_SAVE') {
            if (!owner.pending) return;
            return await finishSave(owner, owner.pending, type === 'DISCARD_SAVE');
        }
        if (owner.pending && locked) throw new Error('请先处理上次未完成的保存。');
        const job = createJob(owner);
        job.check();
        if (type === 'SAVE_PROMPTS') return await saveTemplates(job, data);
        let payload;
        if (type === 'SAVE_SETTINGS') await saveSettings(job, data);
        else if (type === 'EDIT_DATA') {
            checkEditBase(job.store, data);
            if (data.key === 'mapBackup') {
                const impact = restoreMaps(job.store, data.value);
                if (!data.confirmRestore) return postFrame({ type: resultType, requestId, impact });
            } else if (data.key === 'indoor' || data.key === 'outdoor') editMaps(job.store, data);
            else {
                checkField(data.key, data.value);
                if (data.key === 'contacts') checkMeetings(job.store.outlineData, data.value);
                if (data.key === 'characterContactSms') job.cardSms = data.value;
                else job.store.outlineData[data.key] = data.value;
            }
        } else payload = await runAction(job, data, postFrame);
        job.check();
        const reply = { type: resultType, requestId, success: true, ...payload };
        if (!locked) return postFrame(reply);
        await finishSave(owner, { job, reply, save: job.prepareSave() });
    } catch (error) {
        if (owner === session && error.mapConflict) sendSettings();
        if (owner === session) postFrame({
            type: requestId ? resultType : 'BOARD_ERROR', requestId, error: error.message,
            mapConflict: error.mapConflict,
            retryStep2: locked && resultType === 'GENERATE_WORLD_RESULT' && !!owner.draft,
        });
    } finally {
        if (locked) owner.busy = false;
    }
}

const handleMsg = event => {
    const iframe = document.getElementById('xiaobaix-story-outline-iframe');
    if (!isTrustedMessage(event, iframe, 'LittleWhiteBox-OutlineFrame')) return;
    observeBackgroundTask(dispatch(event.data), { source: import.meta.url, operation: event.data.type });
};

// ==================== 10. UI管理 ====================

/** 指针拖拽 */
function setupDrag(el, { onStart, onMove, onEnd, shouldHandle }) {
    if (!el) return;
    let state = null;
    el.addEventListener('pointerdown', e => { if (shouldHandle && !shouldHandle()) return; e.preventDefault(); e.stopPropagation(); state = onStart(e); state.pointerId = e.pointerId; el.setPointerCapture(e.pointerId); });
    el.addEventListener('pointermove', e => state && onMove(e, state));
    const end = () => { if (!state) return; onEnd?.(state); try { el.releasePointerCapture(state.pointerId); } catch (caughtError) { console.warn({ source: import.meta.url, operation: "end" }, caughtError); } state = null; };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(ev => el.addEventListener(ev, end));
}

/** 创建Overlay */
function createOverlay() {
    if (overlayCreated) return;
    overlayCreated = true;
    document.body.appendChild($(buildOverlayHtml(IFRAME_PATH))[0]);
    const overlay = document.getElementById("xiaobaix-story-outline-overlay"), wrap = overlay.querySelector(".xb-so-frame-wrap"), iframe = overlay.querySelector("iframe");
    const setPtr = v => iframe && (iframe.style.pointerEvents = v);

    // 拖拽
    setupDrag(overlay.querySelector(".xb-so-drag-handle"), {
        shouldHandle: () => !isMobile(),
        onStart(e) { const r = wrap.getBoundingClientRect(), ro = overlay.getBoundingClientRect(); wrap.style.left = (r.left - ro.left) + 'px'; wrap.style.top = (r.top - ro.top) + 'px'; wrap.style.transform = ''; setPtr('none'); return { sx: e.clientX, sy: e.clientY, sl: parseFloat(wrap.style.left), st: parseFloat(wrap.style.top) }; },
        onMove(e, s) { wrap.style.left = Math.max(0, Math.min(overlay.clientWidth - wrap.offsetWidth, s.sl + e.clientX - s.sx)) + 'px'; wrap.style.top = Math.max(0, Math.min(overlay.clientHeight - wrap.offsetHeight, s.st + e.clientY - s.sy)) + 'px'; },
        onEnd: () => { setPtr(''); saveCurrentOutlineOverlayLayout(); }
    });

    // 缩放
    setupDrag(overlay.querySelector(".xb-so-resize-handle"), {
        shouldHandle: () => !isMobile(),
        onStart(e) { const r = wrap.getBoundingClientRect(), ro = overlay.getBoundingClientRect(); wrap.style.left = (r.left - ro.left) + 'px'; wrap.style.top = (r.top - ro.top) + 'px'; wrap.style.transform = ''; setPtr('none'); return { sx: e.clientX, sy: e.clientY, sw: wrap.offsetWidth, sh: wrap.offsetHeight, ratio: wrap.offsetWidth / wrap.offsetHeight }; },
        onMove(e, s) { const dx = e.clientX - s.sx, dy = e.clientY - s.sy, delta = Math.abs(dx) > Math.abs(dy) ? dx : dy * s.ratio; let w = Math.max(400, Math.min(window.innerWidth * 0.95, s.sw + delta)), h = w / s.ratio; if (h > window.innerHeight * 0.9) { h = window.innerHeight * 0.9; w = h * s.ratio; } if (h < 300) { h = 300; w = h * s.ratio; } wrap.style.width = w + 'px'; wrap.style.height = h + 'px'; },
        onEnd: () => { setPtr(''); saveCurrentOutlineOverlayLayout(); }
    });

    // 移动端
    setupDrag(overlay.querySelector(".xb-so-resize-mobile"), {
        shouldHandle: () => isMobile(),
        onStart(e) { setPtr('none'); return { sy: e.clientY, sh: wrap.offsetHeight }; },
        onMove(e, s) { wrap.style.height = Math.max(44, Math.min(window.innerHeight * 0.9, s.sh + e.clientY - s.sy)) + 'px'; },
        onEnd: () => { setPtr(''); saveCurrentOutlineOverlayLayout(); }
    });

    // eslint-disable-next-line no-restricted-syntax -- Guarded by isTrustedMessage (origin + source).
    window.addEventListener("message", handleMsg);
}

function updateLayout() {
    const wrap = document.querySelector(".xb-so-frame-wrap"); if (!wrap) return;
    const overlay = document.getElementById("xiaobaix-story-outline-overlay");
    const drag = document.querySelector(".xb-so-drag-handle"), resize = document.querySelector(".xb-so-resize-handle"), mobile = document.querySelector(".xb-so-resize-mobile");
    if (isMobile()) {
        if (drag) drag.style.display = 'none';
        if (resize) resize.style.display = 'none';
        if (mobile) mobile.style.display = 'flex';
        wrap.style.cssText = MOBILE_LAYOUT_STYLE;
        applySavedOverlayLayout(wrap, overlay);
    }
    else {
        if (drag) drag.style.display = 'block';
        if (resize) resize.style.display = 'block';
        if (mobile) mobile.style.display = 'none';
        wrap.style.cssText = DESKTOP_LAYOUT_STYLE;
        applySavedOverlayLayout(wrap, overlay);
    }
}

function showOverlay() {
    if (!session || session.identity !== identity()) switchChat();
    if (!overlayCreated) createOverlay();
    $('#xiaobaix-story-outline-overlay').show();
    updateLayout();
    if (frameReady) observeBackgroundTask(dispatch({ type: 'GET_SETTINGS' }), { source: import.meta.url, operation: 'reopen' });
}

function hideOverlay() {
    saveCurrentOutlineOverlayLayout();
    $('#xiaobaix-story-outline-overlay').hide();
}

function destroyOverlay() {
    document.getElementById('xiaobaix-story-outline-overlay')?.remove();
    overlayCreated = frameReady = false;
    window.removeEventListener('message', handleMsg);
}

function switchChat() {
    destroyOverlay();
    startSession();
    injection.sync();
    setTimeout(initBtns, 80);
}

let lastIsMobile = isMobile();
window.addEventListener('resize', () => {
    const nowIsMobile = isMobile();
    if (nowIsMobile !== lastIsMobile) {
        lastIsMobile = nowIsMobile;
        updateLayout();
    }
});


// ==================== 11. 事件与初始化 ====================



function addBtnToMsg(mesId) {
    if (!messageButtonOwnership.ownsButtons()) return;
    const msg = document.querySelector(`#chat .mes[mesid="${mesId}"]`);
    if (msg) mountStoryOutlineButton(msg, mesId);
}

export function mountStoryOutlineButton(msg, mesId) {
    if (!enabled()) return;
    if (!msg || msg.querySelector('.xiaobaix-story-outline-btn')) return;
    const btn = document.createElement('div');
    btn.className = 'mes_btn xiaobaix-story-outline-btn';
    btn.title = '小白板';
    btn.dataset.mesid = mesId;
    btn.innerHTML = '<i class="fa-regular fa-map"></i>';
    btn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); if (!enabled()) return; showOverlay(); });
    if (!window.registerButtonToSubContainer?.(mesId, btn)) {
        msg.querySelector('.flex-container.flex1.alignitemscenter')?.appendChild(btn);
    }
    return () => btn.remove();
}

function initBtns() {
    if (!messageButtonOwnership.ownsButtons()) return;
    if (!enabled()) return;
    $("#chat .mes").each((_, el) => { const id = el.getAttribute("mesid"); if (id != null) addBtnToMsg(id); });
}

function start() {
    if (!enabled()) return cleanup();
    if (session) return;
    startSession();
    initBtns();
    injection.sync();
    events.on(event_types.CHAT_CHANGED, switchChat);
    events.on(event_types.GENERATION_STARTED, injection.prepare);
    events.onMany([event_types.GENERATION_ENDED, event_types.GENERATION_STOPPED], injection.clear);
    const handler = d => setTimeout(() => {
        const id = d?.element ? $(d.element).attr("mesid") : d?.messageId;
        id == null ? initBtns() : addBtnToMsg(id);
    }, 50);

    events.onMany([
        event_types.USER_MESSAGE_RENDERED,
        event_types.CHARACTER_MESSAGE_RENDERED,
        event_types.MESSAGE_RECEIVED,
        event_types.MESSAGE_UPDATED,
        event_types.MESSAGE_SWIPED,
        event_types.MESSAGE_EDITED
    ], handler);

}

function cleanup() {
    session?.controller.abort();
    session = null;
    events.cleanup();
    messageButtonOwnership.runOwnedCleanup(() => $('.xiaobaix-story-outline-btn').remove());
    destroyOverlay();
    injection.stop();
}

$(document).on('xiaobaix:storyOutline:toggle', start);
document.addEventListener('xiaobaixEnabledChanged', e => e.detail?.enabled ? start() : cleanup());

function configureStoryOutlineRuntime({ ownsMessageButtons = true } = {}) {
    messageButtonOwnership.configure(ownsMessageButtons);
}

// Legacy preset cleanup must also run when the board itself is off.
jQuery(() => {
    eventSource.on(st_event_types.OAI_PRESET_CHANGED_BEFORE, ({ preset }) => injection.sanitize(preset));
    eventSource.on(st_event_types.OAI_PRESET_CHANGED_AFTER, injection.sync);
    eventSource.on(st_event_types.OAI_PRESET_EXPORT_READY, injection.sanitize);
    eventSource.on(st_event_types.OAI_PRESET_IMPORT_READY, ({ data }) => injection.sanitize(data));
    start();
});

export { cleanup, configureStoryOutlineRuntime, formatOutlinePrompt };
