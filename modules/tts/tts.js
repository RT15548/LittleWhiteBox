// ============ 导入 ============

import { event_types } from "../../../../../../script.js";
import { extension_settings, getContext } from "../../../../../extensions.js";
import { EXT_ID, extensionFolderPath } from "../../core/constants.js";
import { createModuleEvents } from "../../core/event-manager.js";
import { TtsStorage } from "../../core/server-storage.js";
import { initAfterAiGate, notifyAfterAiHint, registerAfterAiHandler } from "../../core/after-ai-gate.js";
import { extractSpeakText, parseTtsSegments } from "./tts-text.js";
import { TtsPlayer } from "./tts-player.js";
import { createTtsPlaybackOwnership } from './tts-playback-ownership.js';
import { createTtsExternalSynthesis } from './tts-external.js';
import { createSettingsPreview } from './settings/host-preview.js';
import { getTtsProvider, ttsSettingsPath, unconfiguredTtsVoices } from './providers/registry.js';
import { readTtsConfig, mergeTtsConfig, settingsView, replyAction } from './tts-config.js';
import { MediaApiError } from '../../shared/media-api.js';
import { playTransientVoice } from "./tts-playback-runtime.js";
import {
    cleanupMessageVoiceUi,
    enhanceMessageVoiceTextNodes,
    hasMessageVoiceMarker,
    hydrateMessageVoiceBubbles,
    initMessageVoiceUi,
    releaseMessageVoiceBubbles,
    stopMessageVoicePlayback,
} from './tts-message-voice.js';
import { 
    ensureTtsPanel, 
    mountTtsPanel,
    updateTtsPanel, 
    removeAllTtsPanels, 
    initTtsPanelStyles, 
    setPanelConfigHandlers,
    clearPanelConfigHandlers,
    updateAutoSpeakAll,
    updateSpeedAll,
    updateVoiceAll,
    initFloatingPanel,
    destroyFloatingPanel,
    resetFloatingState,
    updateButtonVisibility,
} from "./tts-panel.js";
import { getCacheEntry, setCacheEntry, updateCacheEntry, getCacheStats, clearExpiredCache, clearAllCache, pruneCache } from './tts-cache.js';
import { postToIframe, isTrustedIframeEvent } from "../../core/iframe-messaging.js";
import { createConfigSaveQueue } from "./config-save-queue.js";
import { directivePattern, parseMarker, stripCues } from './studio/script.js';
import { createStudio } from './studio/index.js';
import { observeAsyncCallback, observeBackgroundTask } from '../../shared/common/async-errors.js';

const handleIframeMessageEvent = observeAsyncCallback(handleIframeMessage, { source: import.meta.url, operation: "handleIframeMessage" });


// ============ 常量 ============

const MODULE_ID = 'tts';
const OVERLAY_ID = 'xiaobaix-tts-overlay';
let backend = null;
let studio = null;
let frameBackend = null;
let pendingInit = null;
let playbackOwnership = null;
let externalSpeech = null;
let runtimeOptions = { ownsMessageDom: true, onUiChanged: null };

export function configureTtsRuntime({ ownsMessageDom = true, onUiChanged = null } = {}) {
    runtimeOptions = { ownsMessageDom, onUiChanged };
}

export function mountTtsMessagePanel(element, messageId) {
    if (!isModuleEnabled()) return;
    const message = getMessageData(messageId);
    if (!message || message.is_user || message.is_system) return;
    const release = mountTtsPanel(element, messageId, handleMessagePlayClick);
    updateTtsPanel(messageId, ensureMessageState(messageId));
    studio?.syncFloor(messageId);
    return release;
}

export function mountTtsMessageContent(content) {
    if (!isModuleEnabled()) return;
    enhanceTtsMessageContent(content);
    // Draw can replace inline text after the content commit. Observe only this
    // content lease, never the whole host-owned chat projection.
    const observer = new MutationObserver(records => {
        for (const record of records) {
            for (const node of record.removedNodes) {
                if (!content.contains(node)) releaseMessageVoiceBubbles(node);
            }
        }
        if (isModuleEnabled() && hasTtsMessageMarkup(content)) enhanceTtsMessageContent(content);
    });
    observer.observe(content, { childList: true, subtree: true });
    return () => {
        observer.disconnect();
        releaseMessageVoiceBubbles(content);
    };
}

// ============ NovelDraw 兼容 ============

let ndImageObserver = null;
let ndRenderPending = new Set();
let ndRenderTimer = null;

function scheduleNdRerender(mesText) {
    ndRenderPending.add(mesText);
    if (ndRenderTimer) return;
    
    ndRenderTimer = setTimeout(() => {
        ndRenderTimer = null;
        const pending = Array.from(ndRenderPending);
        ndRenderPending.clear();
        
        if (!isModuleEnabled()) return;
        
        for (const el of pending) {
            if (!el.isConnected) continue;
            if (hasTtsMessageMarkup(el)) {
                enhanceTtsMessageContent(el);
            }
        }
    }, 50);
}

function setupNovelDrawObserver() {
    if (!runtimeOptions.ownsMessageDom) return;
    if (ndImageObserver) return;
    
    const chatEl = document.getElementById('chat');
    if (!chatEl) return;
    
    ndImageObserver = new MutationObserver((mutations) => {
        if (!isModuleEnabled()) return;
        
        for (const mutation of mutations) {
            for (const node of mutation.addedNodes) {
                if (node.nodeType !== Node.ELEMENT_NODE) continue;
                
                const isNdImg = node.classList?.contains('xb-nd-img');
                const hasNdImg = isNdImg || node.querySelector?.('.xb-nd-img');
                if (!hasNdImg) continue;
                
                const mesText = node.closest('.mes_text');
                if (mesText) {
                    scheduleNdRerender(mesText);
                }
            }
        }
    });
    
    ndImageObserver.observe(chatEl, { childList: true, subtree: true });
}

function cleanupNovelDrawObserver() {
    ndImageObserver?.disconnect();
    ndImageObserver = null;
    if (ndRenderTimer) {
        clearTimeout(ndRenderTimer);
        ndRenderTimer = null;
    }
    ndRenderPending.clear();
}

// ============ 状态 ============

let player = null;
let moduleInitialized = false;
let overlay = null;
let settingsPreview = null;
let config = null;
let configLoaded = false;
let lifecycleEpoch = 0;
const messageStateMap = new Map();
const pendingBatches = new Map();
const cacheCounters = { hits: 0, misses: 0 };
let afterAiGateDispose = null;

const events = createModuleEvents(MODULE_ID);
const isCurrentLifecycle = (epoch) => epoch === lifecycleEpoch;

// ============ 指令块懒加载 ============

let directiveObserver = null;
const processedDirectives = new WeakSet();

function setupDirectiveObserver() {
    if (directiveObserver) return;
    
    directiveObserver = new IntersectionObserver((entries) => {
        if (!isModuleEnabled()) return;
        
        for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            
            const mesText = entry.target;
            if (processedDirectives.has(mesText)) {
                directiveObserver.unobserve(mesText);
                continue;
            }
            
            if (hasTtsMessageMarkup(mesText)) {
                enhanceTtsMessageContent(mesText);
            }
            processedDirectives.add(mesText);
            directiveObserver.unobserve(mesText);
        }
    }, { rootMargin: '300px' });
}

function observeDirective(mesText) {
    if (!mesText || processedDirectives.has(mesText)) return;
    
    setupDirectiveObserver();
    
    // 已在视口附近，立即处理
    const rect = mesText.getBoundingClientRect();
    if (rect.top < window.innerHeight + 300 && rect.bottom > -300) {
        if (hasTtsMessageMarkup(mesText)) {
            enhanceTtsMessageContent(mesText);
        }
        processedDirectives.add(mesText);
        return;
    }
    
    // 不在视口，加入观察队列
    directiveObserver.observe(mesText);
}

function cleanupDirectiveObserver() {
    directiveObserver?.disconnect();
    directiveObserver = null;
}

// ============ 模块状态检查 ============

function isModuleEnabled() {
    const settings = extension_settings[EXT_ID];
    return Boolean(moduleInitialized && settings?.enabled && getTtsProvider(settings.ttsProvider));
}

// ============ 工具函数 ============

function generateBatchId() {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}


// ============ 缓存管理 ============

async function getSettingsCacheStats() {
    const stats = await getCacheStats();
    return { ...stats, hits: cacheCounters.hits, misses: cacheCounters.misses };
}

async function tryLoadLocalCache(params, buildKey, { days }) {
    const key = buildKey(params);
    try {
        const entry = await getCacheEntry(key);
        if (entry?.blob) {
            const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
            if (entry.createdAt && entry.createdAt < cutoff) {
                await clearExpiredCache(days);
                cacheCounters.misses += 1;
                return null;
            }
            cacheCounters.hits += 1;
            return { key, entry };
        }
        cacheCounters.misses += 1;
        return null;
    } catch {
        cacheCounters.misses += 1;
        return null;
    }
}

function reportCacheWriteFailure(error) {
    console.warn({ source: import.meta.url, operation: 'storeLocalCache' }, error);
}

function cacheForCurrentRun(adapter = backend) {
    const policy = config.cache;
    const { buildCacheKey } = adapter;
    return {
        tryLoadLocalCache: params => tryLoadLocalCache(params, buildCacheKey, policy),
        storeLocalCache: (key, blob, meta) => storeLocalCache(key, blob, meta, policy),
        updateLocalCacheEntry: updateCacheEntry,
    };
}

// A settings preview can include a sentence drafted for this window; never save it as a recording.
const previewCache = Object.freeze({ tryLoadLocalCache: () => null, storeLocalCache: () => {} });

async function storeLocalCache(key, blob, meta, { maxEntries, maxMB }) {
    try {
        await setCacheEntry(key, blob, meta);
        await pruneCache({
            maxEntries,
            maxBytes: maxMB * 1024 * 1024,
        });
    } catch (error) { reportCacheWriteFailure(error); }
}

// ============ 消息状态管理 ============

function ensureMessageState(messageId) {
    if (!messageStateMap.has(messageId)) {
        messageStateMap.set(messageId, {
            messageId,
            status: 'idle',
            text: '',
            textLength: 0,
            cached: false,
            usage: null,
            duration: 0,
            progress: 0,
            error: '',
            audioBlob: null,
            cacheKey: '',
            updatedAt: 0,
            currentSegment: 0,
            totalSegments: 0,
        });
    }
    return messageStateMap.get(messageId);
}

function getMessageElement(messageId) {
    return document.querySelector(`.mes[mesid="${messageId}"]`);
}

function getMessageData(messageId) {
    const context = getContext();
    return (context.chat || [])[messageId] || null;
}

function getSpeakTextFromMessage(message) {
    if (!message || typeof message.mes !== 'string') return '';
    return extractSpeakText(message.mes, {
        skipRanges: config.skipRanges,
        readRanges: config.readRanges,
        readRangesEnabled: config.readRangesEnabled,
    });
}

// ============ 队列管理 ============

function clearMessageFromQueue(messageId) {
    if (studio?.transport.state?.messageId === messageId) studio.transport.stop();
    const state = messageStateMap.get(messageId);
    if (state) delete state.retry;
    pendingBatches.get(messageId)?.abort();
    pendingBatches.delete(messageId);
    backend?.clearMessage?.(messageId);
    if (!player) return;
    const prefix = `msg-${messageId}-`;
    player.queue = player.queue.filter(item => !item.id?.startsWith(prefix));
    if (player.currentItem?.messageId === messageId) {
        player._stopCurrent(true);
        player.currentItem = null;
        player.isPlaying = false;
        player._playNext();
    }
}

function abortBatches() {
    for (const controller of pendingBatches.values()) controller.abort();
    pendingBatches.clear();
}

// ============ 状态保护更新器 ============

function createProtectedStateUpdater(messageId) {
    return (updates) => {
        const st = ensureMessageState(messageId);
        
        // 如果播放器正在播放/暂停，保护这个状态不被队列状态覆盖
        const isPlayerActive = st.status === 'playing' || st.status === 'paused';
        const isQueueStatus = updates.status === 'sending' || 
                              updates.status === 'queued' || 
                              updates.status === 'cached';
        
        if (isPlayerActive && isQueueStatus) {
            // 只更新进度相关字段，不覆盖播放状态
            const rest = { ...updates };
            delete rest.status;
            Object.assign(st, rest);
        } else {
            Object.assign(st, updates);
        }
        
        updateTtsPanel(messageId, st);
    };
}

// ============ 主播放入口 ============

async function handleMessagePlayClick(messageId) {
    if (!isModuleEnabled()) return;
    if (studio?.enabled) return studio.transport.start(messageId);
    
    const state = ensureMessageState(messageId);
    
    if (state.status === 'sending' || state.status === 'queued') {
        clearMessageFromQueue(messageId);
        state.status = 'idle';
        state.currentSegment = 0;
        state.totalSegments = 0;
        updateTtsPanel(messageId, state);
        return;
    }
    
    if (player?.currentItem?.messageId === messageId && player?.currentAudio) {
        if (player.currentAudio.paused) {
            player.resume();
        } else {
            player.pause();
        }
        return;
    }
    await speakMessage(messageId, { mode: 'manual' });
}

async function speakMessage(messageId, { mode = 'manual' } = {}) {
    if (!isModuleEnabled()) return;
    if (studio?.enabled) return mode === 'auto' ? studio.afterReply(messageId) : studio.transport.start(messageId);
    
    const message = getMessageData(messageId);
    if (!message || message.is_user || message.is_system) return;

    const messageEl = getMessageElement(messageId);
    if (!messageEl) return;

    ensureTtsPanel(messageEl, messageId, handleMessagePlayClick);

    const speakText = getSpeakTextFromMessage(message);
    const state = ensureMessageState(messageId);
    const retry = mode === 'manual' && state.retry?.source === speakText ? state.retry.cursor : undefined;
    delete state.retry;
    if (!speakText.trim()) {
        state.status = 'idle';
        state.text = '';
        state.currentSegment = 0;
        state.totalSegments = 0;
        updateTtsPanel(messageId, state);
        return;
    }

    const segments = parseTtsSegments(speakText);
    if (!segments.length) {
        state.status = 'idle';
        state.currentSegment = 0;
        state.totalSegments = 0;
        updateTtsPanel(messageId, state);
        return;
    }

    const { playable, missing } = backend.prepareSegments(segments, config);
    if (missing.length) {
        const reason = missing.join('；');
        if (!playable.length) {
            Object.assign(state, { status: 'error', error: reason });
            updateTtsPanel(messageId, state);
            return;
        }
        toastr?.warning?.(`${reason}。将播放其余可用音色。`);
    }

    const batchId = generateBatchId();
    if (mode === 'manual') {
        clearMessageFromQueue(messageId);
        if (player.currentAudio) player.resume();
        else player.activate();
    }

    const controller = new AbortController();
    pendingBatches.get(messageId)?.abort();
    pendingBatches.set(messageId, controller);
    try {
        await backend.enqueueMessage({
            messageId, batchId, segments: playable, config, player, cache: cacheForCurrentRun(), signal: controller.signal, retry,
            updateQueueState: createProtectedStateUpdater(messageId),
            updateState: ({ retry: cursor, ...updates }) => {
                if (controller.signal.aborted) return;
                Object.assign(state, updates);
                if (cursor) state.retry = { source: speakText, cursor };
                updateTtsPanel(messageId, state);
            },
        });
    } finally {
        if (pendingBatches.get(messageId) === controller) pendingBatches.delete(messageId);
    }
}

// ============ 指令块增强 ============


function enhanceTtsDirectives(container) {
    if (!container) return;

    const documentTarget = container.ownerDocument;
    if (!documentTarget?.createTreeWalker) return;
    const textNodes = [];
    const walker = documentTarget.createTreeWalker(container, 4);
    while (walker.nextNode()) textNodes.push(walker.currentNode);
    textNodes.forEach((node) => {
        if (node.parentElement?.closest('code, pre, script, style, textarea, .xb-tts-tag, .xb-voice-bubble')) return;
        const current = node.nodeValue || '';
        const replacement = documentTarget.createDocumentFragment();
        let cursor = 0;
        let engine;
        const append = text => {
            if (engine === 'fish' || engine === 'gemini') {
                const cues = [];
                text = stripCues(text, cue => cues.push(cue)).replace(/<\/?(?:sigh|whisper|laugh|breath|break)\s*\/?>/gi, '');
                if (cues.length && replacement.lastElementChild) replacement.lastElementChild.title += ' · ' + cues.join(' · ');
            }
            replacement.append(documentTarget.createTextNode(text));
        };
        for (const candidate of current.matchAll(directivePattern())) {
            append(current.slice(cursor, candidate.index));
            const params = candidate[2] ?? candidate[1] ?? '';
            const parsed = parseMarker(params, !!candidate[2]);
            engine = parsed.provider;
            const badge = documentTarget.createElement('span');
            badge.className = 'xb-tts-tag';
            badge.dataset.hasParams = 'true';
            badge.title = params;
            const id = parsed.ref || parsed.speaker || '';
            const label = engine === 'fish' && /^[\da-f]{32}$/i.test(id) ? 'Fish' : id;
            const caption = documentTarget.createElement('span');
            caption.textContent = '♪ ' + [label || engine, parsed.emotion, parsed.context].filter(Boolean).join(' · ');
            badge.append(caption);
            replacement.append(badge);
            cursor = candidate.index + candidate[0].length;
        }
        if (!cursor) return;
        append(current.slice(cursor));
        node.replaceWith(replacement);
    });
}

function hasTtsMessageMarkup(container) {
    return directivePattern().test(container?.textContent || '') || hasMessageVoiceMarker(container);
}

function enhanceTtsMessageContent(container) {
    enhanceTtsDirectives(container);
    enhanceMessageVoiceTextNodes(container, isModuleEnabled());
    hydrateMessageVoiceBubbles(container);
}

function enhanceAllTtsDirectives() {
    if (!runtimeOptions.ownsMessageDom) return;
    if (!isModuleEnabled()) return;
    document.querySelectorAll('#chat .mes .mes_text').forEach(mesText => {
        observeDirective(mesText);
    });
}


function handleDirectiveEnhance(data) {
    const messageId = typeof data === 'object'
        ? (data?.messageId ?? data?.id ?? data?.index ?? data?.mesId)
        : data;
    if (Number.isFinite(messageId)) studio?.syncFloor(messageId);
    else studio?.refresh();
    if (!runtimeOptions.ownsMessageDom) return;
    if (!isModuleEnabled()) return;
    setTimeout(() => {
        if (!isModuleEnabled()) return;
        if (!Number.isFinite(messageId)) {
            enhanceAllTtsDirectives();
            return;
        }
        const mesText = document.querySelector(`#chat .mes[mesid="${messageId}"] .mes_text`);
        if (mesText) {
            processedDirectives.delete(mesText);
            observeDirective(mesText);
        }
    }, 100);
}

function onGenerationEnd() {
    if (!runtimeOptions.ownsMessageDom) return;
    if (!isModuleEnabled()) return;
    setTimeout(enhanceAllTtsDirectives, 150);
}

// ============ 消息渲染处理 ============

function renderExistingMessageUIs() {
    if (!isModuleEnabled()) return;
    if (!runtimeOptions.ownsMessageDom) {
        runtimeOptions.onUiChanged?.();
        return;
    }

    document.querySelectorAll('#chat .mes .mes_text').forEach((mesText) => {
        enhanceMessageVoiceTextNodes(mesText, true);
        hydrateMessageVoiceBubbles(mesText);
    });
    
    const context = getContext();
    const chat = context.chat || [];
    document.querySelectorAll('#chat .mes[mesid]').forEach(messageEl => {
        const messageId = Number(messageEl.getAttribute('mesid'));
        const message = chat[messageId];
        if (!message || message.is_user || message.is_system) return;
        
        ensureTtsPanel(messageEl, messageId, handleMessagePlayClick);
        
        const mesText = messageEl.querySelector('.mes_text');
        if (mesText) observeDirective(mesText);
        
        const state = ensureMessageState(messageId);
        state.text = '';
        state.textLength = 0;
        updateTtsPanel(messageId, state);
    });
}

function prepareCharacterMessageUi(messageId) {
    const context = getContext();
    const chat = context.chat;
    const message = chat?.[messageId];
    if (!message || message.is_user || message.is_system) return false;
    if (!runtimeOptions.ownsMessageDom) return true;

    const messageEl = getMessageElement(messageId);
    if (!messageEl) return false;

    ensureTtsPanel(messageEl, messageId, handleMessagePlayClick);

    const mesText = messageEl.querySelector('.mes_text');
    if (mesText) {
        enhanceTtsMessageContent(mesText);
        processedDirectives.add(mesText);
    }

    updateTtsPanel(messageId, ensureMessageState(messageId));
    return true;
}

function notifyTtsAfterAi(data, source) {
    const context = getContext();
    const chatId = String(context?.chatId || '');
    const chat = context?.chat || [];
    if (!chatId || !chat.length) return;

    const messageId = source === 'generation_ended'
        ? (chat.length - 1)
        : (typeof data === 'object' ? data?.messageId ?? data?.id ?? data?.index ?? data?.mesId : data);
    if (!Number.isFinite(messageId) || messageId < 0) return;

    const message = chat[messageId];
    if (!message || message.is_user || message.is_system) return;

    notifyAfterAiHint({
        chatId,
        messageId,
        source,
        kind: MODULE_ID,
    });
}

function onCharacterMessageRendered(data) {
    if (!isModuleEnabled()) return;

    try {
        const context = getContext();
        const chat = context.chat;
        const messageId = Number.isFinite(data) ? data : data?.messageId ?? (chat.length - 1);
        if (!Number.isFinite(messageId)) return;
        studio?.syncFloor(messageId);
        if (!prepareCharacterMessageUi(messageId)) return;
        notifyTtsAfterAi(data, 'character_message_rendered');
    } catch (caughtError) { console.warn({ source: import.meta.url, operation: "onCharacterMessageRendered" }, caughtError); }
}

function onChatChanged() {
    closeAdvanced();
    studio?.reset();
    const operationEpoch = lifecycleEpoch;
    abortBatches();
    backend?.clearQueues?.();
    if (player) player.clear();
    messageStateMap.clear();
    removeAllTtsPanels();
    resetFloatingState();
    stopMessageVoicePlayback();
    
    setTimeout(() => {
        if (!isCurrentLifecycle(operationEpoch)) return;
        renderExistingMessageUIs();
        studio?.refresh();
    }, 100);
}

// ============ 配置管理 ============

async function loadConfig(epoch = lifecycleEpoch) {
    try {
        const storedConfig = await TtsStorage.load({ strict: true });
        if (!isCurrentLifecycle(epoch)) return false;
        const { config: nextConfig, migrated } = readTtsConfig(storedConfig, backend);
        if (migrated) await TtsStorage.replaceAndSave(nextConfig, { silent: false });

        if (!isCurrentLifecycle(epoch)) return false;
        config = nextConfig;
        configLoaded = true;
        return config;
    } catch (error) {
        if (!isCurrentLifecycle(epoch)) return false;
        config = null;
        configLoaded = false;
        console.error('[TTS] 配置加载失败:', error);
        toastr?.error?.('无法读取 TTS 配置，已禁止保存，请稍后重试');
        throw error;
    }
}

/**
 * 保存配置。
 * @param {Object|Function} updates - 对象补丁，或 (currentConfig) => 补丁 的函数。
 *        需要基于当前值计算的改动（例如开关翻转）必须传函数：补丁会在保存队列内、
 *        针对最新已提交配置求值，否则连续两次操作会基于同一份旧配置算出相同结果。
 * @returns {Promise<boolean>}
 */
const configSaveQueue = createConfigSaveQueue({
    readConfig: () => config,
    isConfigLoaded: () => configLoaded,
    commitConfig: (next) => { config = next; },
    currentEpoch: () => lifecycleEpoch,
    persist: (next) => TtsStorage.replaceAndSave(next, { silent: false }),
    mergePatch: (current, patch) => mergeTtsConfig(current, patch, backend.settingsKey),
    onError: (error) => console.error('[TTS] 配置保存失败:', error),
});

async function saveConfig(updates) {
    return await configSaveQueue.save(updates);
}


// ============ 设置面板 ============

function openSettings() {
    return studio?.settings.open();
}

function refreshPanels(previous) {
    if (previous.studio?.mode === 'legacy' && studio.enabled) {
        abortBatches();
        backend?.clearQueues?.();
        player.clear();
        messageStateMap.clear();
    }
    updateButtonVisibility(config.showFloorButton, !studio?.enabled && config.showFloatingButton);
    if (config.showFloorButton) renderExistingMessageUIs();
    updateAutoSpeakAll();
    updateSpeedAll();
    updateVoiceAll();
}

async function openAdvanced(id) {
    if (document.getElementById(OVERLAY_ID)) return;
    const epoch = lifecycleEpoch;
    const selected = getTtsProvider(id);
    const adapter = await selected.load();
    if (!isCurrentLifecycle(epoch) || overlay) return;
    frameBackend = adapter;
    const frameConfig = () => readTtsConfig(config, adapter).config;
    settingsPreview = createSettingsPreview({
        ownership: playbackOwnership,
        synthesize: (text, options, purpose, append) => adapter.synthesize(text, options, frameConfig(), previewCache, purpose, append),
        pcmSampleRate: adapter.previewPcmSampleRate,
        describeError: adapter.describeError,
        enqueueLegacy: audioBlob => player.playNow({ id: 'test-' + Date.now(), audioBlob }),
    });

    overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    
    // 使用动态高度而非100vh
    const updateOverlayHeight = () => {
        if (overlay && overlay.style.display !== 'none') {
            overlay.style.height = `${window.innerHeight}px`;
        }
    };
    
    overlay.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        width: 100vw;
        height: ${window.innerHeight}px;
        background: rgba(0,0,0,0.5);
        z-index: 99999;
        display: flex;
        align-items: center;
        justify-content: center;
        overflow: hidden;
    `;

    const iframe = document.createElement('iframe');
    iframe.src = `${extensionFolderPath}/${ttsSettingsPath(selected)}`;
    iframe.style.cssText = `
        width: min(1300px, 96vw); 
        height: min(1050px, 94vh);
        max-height: calc(100% - 24px);
        border: none;
        border-radius: 12px;
        background: #1a1a1a;
    `;

    overlay.appendChild(iframe);
    document.body.appendChild(overlay);
    
    // 监听视口变化
    window.addEventListener('resize', updateOverlayHeight);
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', updateOverlayHeight);
    }
    
    // 存储清理函数
    overlay._cleanup = () => {
        window.removeEventListener('resize', updateOverlayHeight);
        if (window.visualViewport) {
            window.visualViewport.removeEventListener('resize', updateOverlayHeight);
        }
    };
    
    // eslint-disable-next-line no-restricted-syntax -- Guarded by isTrustedIframeEvent (origin + source).
    window.addEventListener('message', handleIframeMessageEvent);
}

function closeSettings() {
    studio?.settings.close();
    closeAdvanced();
}

function closeAdvanced() {
    stopSettingsPreview();
    window.removeEventListener('message', handleIframeMessageEvent);
    const overlayEl = document.getElementById(OVERLAY_ID);
    if (overlayEl) {
        overlayEl._cleanup?.();
        overlayEl.remove();
    }
    overlay = null;
    frameBackend = null;
    settingsPreview = null;
}

async function handleIframeMessage(ev) {
    const iframe = overlay?.querySelector('iframe');
    if (!isTrustedIframeEvent(ev, iframe)) return;
    if (!ev.data?.type?.startsWith('xb-tts:')) return;
    const adapter = frameBackend;
    const key = adapter.settingsKey;
    const frameConfig = () => readTtsConfig(config, adapter).config;

    const messageEpoch = lifecycleEpoch;
    const { type, payload } = ev.data;

    switch (type) {
        case 'xb-tts:ready': {
            await configSaveQueue.whenIdle();
            const cacheStats = await getSettingsCacheStats().catch(error => {
                console.warn('[TTS] 读取缓存统计失败:', error);
                return null;
            });
            if (!isCurrentLifecycle(messageEpoch)) return;
            postToIframe(iframe, { type: 'xb-tts:config', payload: { ...settingsView(frameConfig(), key), cacheStats } });
            break;
        }
        case 'xb-tts:close':
            closeAdvanced();
            await studio?.settings.open('audio', { provider: key === 'volc' ? 'doubao' : key });
            break;
        case 'xb-tts:save-config': {
            const { requestId, patch } = payload;
            const filtered = settingsView(patch, key);
            const ok = await saveConfig(current => ({
                ...filtered, [key]: { ...current[key], ...filtered[key] },
            }));
            if (!isCurrentLifecycle(messageEpoch)) return;
            if (ok) {
                postToIframe(iframe, { type: 'xb-tts:config-saved', payload: { ...settingsView(frameConfig(), key), requestId } });
                studio?.refresh();
                updateAutoSpeakAll();
                updateSpeedAll();
                updateVoiceAll();
                if (Object.hasOwn(patch, 'showFloorButton') || Object.hasOwn(patch, 'showFloatingButton')) {
                    updateButtonVisibility(config.showFloorButton, !studio?.enabled && config.showFloatingButton);
                    if (config.showFloorButton) renderExistingMessageUIs();
                }
            } else {
                postToIframe(iframe, { type: 'xb-tts:config-save-error', payload: { message: '保存失败', requestId } });
            }
            break;
        }
        case 'xb-tts:toast':
            if (payload.type === 'error') toastr.error(payload.message);
            else if (payload.type === 'success') toastr.success(payload.message);
            else toastr.info(payload.message);
            break;
        case 'xb-tts:test-speak':
            await settingsPreview.start(payload, frameConfig(), (type, result) => {
                if (isCurrentLifecycle(messageEpoch)) postToIframe(iframe, { type: `xb-tts:${type}`, payload: result });
            });
            break;
        case 'xb-tts:test-cancel':
            stopSettingsPreview();
            break;
        case 'xb-tts:clear-queue':
            studio?.transport.stop();
            abortBatches();
            player.clear();
            break;
        case 'xb-tts:cache-action': {
            const action = payload?.action;
            if (!['refresh', 'clear-expired', 'clear-all'].includes(action)) return;
            const result = { action };
            try {
                if (action === 'clear-expired') result.removed = await clearExpiredCache(config.cache.days);
                if (action === 'clear-all') await clearAllCache();
            } catch (error) {
                console.error('[TTS] 清理缓存失败:', error);
                result.failed = true;
            }
            try { result.stats = await getSettingsCacheStats(); }
            catch (error) { console.warn('[TTS] 读取缓存统计失败:', error); }
            if (isCurrentLifecycle(messageEpoch)) postToIframe(iframe, { type: 'xb-tts:cache-result', payload: result });
            break;
        }
    }
}

function stopSettingsPreview() {
    settingsPreview?.stop();
}

// ============ 初始化与清理 ============

export function initTts() {
    const selected = getTtsProvider(extension_settings[EXT_ID]?.ttsProvider);
    if (moduleInitialized || !selected) return;
    if (!pendingInit) {
        const job = initializeTts(selected, lifecycleEpoch).finally(() => { if (pendingInit === job) pendingInit = null; });
        pendingInit = job;
    }
    return pendingInit;
}

async function initializeTts(selected, initEpoch) {
    const implementation = await selected.load();
    if (!isCurrentLifecycle(initEpoch)) return false;
    backend = { ...implementation, settingsPath: ttsSettingsPath(selected) };

    try {
        await configSaveQueue.whenIdle();
        await TtsStorage.waitForQueuedWrites();
        if (!isCurrentLifecycle(initEpoch)) return false;
        const loaded = await loadConfig(initEpoch);
        if (!loaded || !isCurrentLifecycle(initEpoch)) return false;
    } catch {
        return false;
    }
    const ownership = createTtsPlaybackOwnership();
    playbackOwnership = ownership;
    player = new TtsPlayer({ ownership });
    externalSpeech = createTtsExternalSynthesis({
        isEnabled: isModuleEnabled,
        synthesize: (text, options, purpose, onChunk) => implementation.synthesize(text, options, config,
            purpose === 'preview' ? previewCache : cacheForCurrentRun(), purpose, onChunk),
    });
    studio = createStudio({
        native: selected.id, getConfig: () => config, getContext, ownership, base: extensionFolderPath,
        getCache: cacheForCurrentRun, advanced: openAdvanced, changed: refreshPanels,
        saveConfig: patch => isCurrentLifecycle(initEpoch) && saveConfig(patch),
        panel: (id, updates) => {
            if (!isCurrentLifecycle(initEpoch)) return;
            updateTtsPanel(id, Object.assign(ensureMessageState(id), updates));
        },
    });
    initTtsPanelStyles();
    moduleInitialized = true;
    initMessageVoiceUi({ isEnabled: isModuleEnabled });
    initAfterAiGate();
    afterAiGateDispose?.();
    afterAiGateDispose = registerAfterAiHandler(MODULE_ID, ({ chatId, messageId }) => {
        if (!isModuleEnabled()) return;
        if (String(getContext()?.chatId || '') !== String(chatId || '')) return;
        if (runtimeOptions.ownsMessageDom) {
            const message = document.querySelector(`#chat .mes[mesid="${messageId}"] .mes_text`);
            if (message) enhanceTtsMessageContent(message);
        }
        if (replyAction(config?.studio) === 'manual') return;
        observeBackgroundTask(speakMessage(messageId, { mode: 'auto' }), { source: import.meta.url, operation: "callback" });
    });

    setPanelConfigHandlers({
        setAuto: enabled => studio?.setAuto(enabled),
        getConfig: () => config && ({ ...implementation.playbackPreferences(config), studio: studio?.enabled,
            replyAction: replyAction(config.studio), autoSpeak: replyAction(config.studio) !== 'manual',
            showFloorButton: config.showFloorButton, showFloatingButton: !studio?.enabled && config.showFloatingButton }),
        selectVoice: async speaker => {
            const notice = implementation.changeVoiceNotice?.(config, speaker);
            if (notice && !confirm(notice)) return false;
            return saveConfig(implementation.voicePatch(speaker));
        },
        setSpeed: speed => saveConfig(implementation.speedPatch(speed)),
        saveConfig: (updates) => isCurrentLifecycle(initEpoch) ? saveConfig(updates) : Promise.resolve(false),
        openSettings: openSettings,
        openQuick: (target, messageId) => studio?.quick(target, messageId),
        clearQueue: (messageId) => {
            clearMessageFromQueue(messageId);
            
            const state = ensureMessageState(messageId);
            state.status = 'idle';
            state.currentSegment = 0;
            state.totalSegments = 0;
            state.error = '';
            updateTtsPanel(messageId, state);
        },
        getLastAIMessageId: () => {
            const context = getContext();
            const chat = context.chat || [];
            for (let i = chat.length - 1; i >= 0; i--) {
                if (chat[i] && !chat[i].is_user && !chat[i].is_system) return i;
            }
            return -1;
        },
        speakMessage: (messageId) => handleMessagePlayClick(messageId),
        seekPlayback: (messageId, seconds) => {
            if (studio?.enabled) return studio.transport.state?.messageId === messageId && studio.transport.seek(seconds);
            const currentMessageId = player.currentItem?.messageId;
            if (currentMessageId !== messageId) return false;
            return player.seek(seconds);
        },
        setPlaybackRate: rate => { if (!studio?.enabled) implementation.setLiveSpeed?.(player, rate); },
    });

    if (!studio.enabled) initFloatingPanel();
    studio.refresh();

    player.onStateChange = (state, item, info) => {
        if (!isModuleEnabled()) return;
        const messageId = item?.messageId;
        if (typeof messageId !== 'number' || messageId < 0) return;
        const msgState = ensureMessageState(messageId);

        switch (state) {
            case 'metadata':
                msgState.duration = info?.duration || msgState.duration || 0;
                break;
                
            case 'progress':
                msgState.progress = info?.currentTime || 0;
                msgState.duration = info?.duration || msgState.duration || 0;
                break;
                
            case 'playing':
                msgState.status = 'playing';
                if (typeof item?.segmentIndex === 'number') {
                    msgState.currentSegment = item.segmentIndex + 1;
                }
                break;
                
            case 'paused':
                msgState.status = 'paused';
                break;
                
            case 'ended': {
                if (msgState.error) { msgState.status = 'error'; break; }
                // 检查是否是最后一个段落
                const segIdx = typeof item?.segmentIndex === 'number' ? item.segmentIndex : -1;
                const total = msgState.totalSegments || 1;
                
                // 判断是否为最后一个段落
                // segIdx 是 0-based，total 是总数
                // 如果 segIdx >= total - 1，说明是最后一个
                const isLastSegment = total <= 1 || segIdx >= total - 1;
                
                if (isLastSegment) {
                    // 真正播放完成
                    msgState.status = 'ended';
                    msgState.progress = msgState.duration;
                } else {
                    // 还有后续段落
                    // 检查队列中是否有该消息的待播放项
                    const prefix = `msg-${messageId}-`;
                    const hasQueued = player.queue.some(q => q.id?.startsWith(prefix));
                    
                    if (hasQueued) {
                        // 后续段落已在队列中，等待播放
                        msgState.status = 'queued';
                    } else {
                        // 后续段落还在请求中
                        msgState.status = 'sending';
                    }
                }
                break;
            }
            
            case 'blocked':
                msgState.status = 'blocked';
                break;
                
            case 'error':
                msgState.status = 'error';
                break;
                
            case 'enqueued':
                // 只在非播放/暂停状态时更新
                if (msgState.status !== 'playing' && msgState.status !== 'paused') {
                    msgState.status = 'queued';
                }
                break;
                
            case 'idle':
            case 'cleared':
                // 播放器空闲，但可能还有段落在请求
                // 不主动改变状态，让请求完成后的逻辑处理
                break;
        }
        updateTtsPanel(messageId, msgState);
    };

    events.on(event_types.CHARACTER_MESSAGE_RENDERED, onCharacterMessageRendered);
    events.on(event_types.MESSAGE_RECEIVED, data => notifyTtsAfterAi(data, 'message_received'));
    events.on(event_types.USER_MESSAGE_RENDERED, handleDirectiveEnhance);
    events.on(event_types.CHAT_CHANGED, onChatChanged);
    events.on(event_types.MESSAGE_EDITED, handleDirectiveEnhance);
    events.on(event_types.MESSAGE_UPDATED, handleDirectiveEnhance);
    events.on(event_types.MESSAGE_SWIPED, handleDirectiveEnhance);
    if (event_types.MESSAGE_DELETED) events.on(event_types.MESSAGE_DELETED, () => studio?.refresh());
    if (event_types.MORE_MESSAGES_LOADED) events.on(event_types.MORE_MESSAGES_LOADED, () => {
        renderExistingMessageUIs();
        studio?.refresh();
    });
    events.on(event_types.GENERATION_STOPPED, onGenerationEnd);
    events.on(event_types.GENERATION_ENDED, (data) => {
        notifyTtsAfterAi(data, 'generation_ended');
        onGenerationEnd();
    });

    renderExistingMessageUIs();
    setupNovelDrawObserver();

    window.registerModuleCleanup?.('tts', cleanupTts);

    window.xiaobaixTts = {
        ...publicTtsApi,
        isEnabled: isModuleEnabled,
        openSettings,
        closeSettings,
        player,
        createPlayer: () => {
            if (!isCurrentLifecycle(initEpoch) || !isModuleEnabled()) throw new Error('TTS 模块未启用');
            return new TtsPlayer({ ownership });
        },
        acquirePlayback: (interrupt) => {
            if (!isCurrentLifecycle(initEpoch) || !isModuleEnabled()) throw new Error('TTS 模块未启用');
            return ownership.register(interrupt);
        },
        playTransient: (text, emotion, callbacks) => playTransientVoice(text, implementation.normalizeEmotion(emotion), callbacks),
        speak: async (text, options = {}) => {
            if (!isCurrentLifecycle(initEpoch) || !isModuleEnabled()) return;
            try {
                const audioBlob = await externalSpeech.synthesize(text, options, 'manual');
                if (isCurrentLifecycle(initEpoch)) player.enqueue({ id: 'manual-' + Date.now(), audioBlob, text });
            } catch (error) {
                if (!isCurrentLifecycle(initEpoch)) return;
                if (error.code === 'not_configured') toastr?.error?.(error.message);
                else throw error;
            }
        },
    };
    return true;
}

// ============ External synthesis API (no enqueue) ============

const publicTtsApi = {
    isEnabled: isModuleEnabled,
    getVoices: () => getTtsProvider(extension_settings[EXT_ID]?.ttsProvider)?.publicVoices(config) ?? unconfiguredTtsVoices(),
    async synthesize(text, options) {
        if (!externalSpeech || !isModuleEnabled()) throw new MediaApiError('disabled');
        return externalSpeech.synthesize(text, options);
    },
};

export function installTtsPublicApi() {
    window.xiaobaixTts = publicTtsApi;
}

export function cleanupTts() {
    lifecycleEpoch++;
    pendingInit = null;
    abortBatches();
    studio?.dispose();
    studio = null;
    moduleInitialized = false;
    externalSpeech?.dispose();
    externalSpeech = null;
    playbackOwnership?.dispose();
    playbackOwnership = null;
    configLoaded = false;
    config = null;
    
    events.cleanup();
    afterAiGateDispose?.();
    afterAiGateDispose = null;
    backend?.clearQueues?.();
    backend = null;
    cleanupMessageVoiceUi();
    cleanupNovelDrawObserver();
    cleanupDirectiveObserver();
    if (player) {
        player.dispose();
        player.onStateChange = null;
        player = null;
    }

    closeSettings();
    settingsPreview = null;
    removeAllTtsPanels();
    destroyFloatingPanel();

    clearPanelConfigHandlers();

    messageStateMap.clear();
    cacheCounters.hits = 0;
    cacheCounters.misses = 0;
    installTtsPublicApi();
}
