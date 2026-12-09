import { buildEntryUrl, reportBuildFailure } from "./core/build-assets.js";
import { extension_settings } from "../../../extensions.js";
import { saveSettingsDebounced } from "../../../../script.js";
import { SlashCommandParser } from "../../../slash-commands/SlashCommandParser.js";
import { SlashCommand } from "../../../slash-commands/SlashCommand.js";
import { EXT_ID, extensionFolderPath } from "./core/constants.js";
import { executeSlashCommand } from "./core/slash-command.js";
import { EventCenter } from "./core/event-manager.js";
import { initPluginUpdate } from "./modules/plugin-update/plugin-update.js";
import { initTasks, initTaskSettings } from "./modules/scheduled-tasks/scheduled-tasks.js";
import { initMessagePreview, addHistoryButtonsDebounced, removeOwnedHistoryButtons } from "./modules/message-preview.js";
import { mountReplyProgressSettings } from './modules/reply-progress/index.js';
import { createReplyProgressHostRuntime } from './modules/reply-progress/host.js';
import {
    cleanupChatMessageImages,
    initChatMessageImages,
    refreshChatMessageImages,
    mountChatMessageImages,
} from './modules/draw/shared/chat-message-images.js';
import { initImmersiveMode } from "./modules/immersive-mode.js";
import { createDefaultTemplateSettings, hasActiveCustomTemplate, hasCustomTemplateForMessage, initTemplateEditor } from "./modules/template-editor/template-editor.js";
import {
    cleanupXiaobaiOs,
    createDefaultXiaobaiOsSettings,
    initXiaobaiOs,
    isDiceContinuationPending,
    prepareXiaobaiOsSettings,
    setXiaobaiOsEnabled,
} from "./modules/xiaobai-os/index.js";
import { initButtonCollapse } from "./widgets/button-collapse.js";
import { initVariablesPanel, cleanupVariablesPanel } from "./modules/variables/variables-panel.js";
import { initStreamingGeneration } from "./modules/streaming-generation.js";
import { initVariablesCore as initLegacyVariablesCore, cleanupVariablesCore as cleanupLegacyVariablesCore } from "./modules/variables/variables-core.js";
import { initState3, cleanupState3, openState3, syncState3Mode } from './modules/variables/state3/index.js';
import { initContextCapture, cleanupContextCapture } from './modules/variables/shared/context-capture.js';

function initVariablesCore() { initContextCapture(); initLegacyVariablesCore(); initState3(); }
function cleanupVariablesCore() { cleanupState3(); cleanupLegacyVariablesCore(); cleanupContextCapture(); }
import { openVariableSettings } from './modules/variables/updater/host.js';
import { initControlAudio } from "./modules/control-audio.js";
import {
    initRenderer,
    cleanupRenderer,
    processExistingMessages,
    clearBlobCaches,
    renderHtmlInIframe,
    shrinkRenderedWindowFull,
} from "./modules/iframe-renderer.js";
import { initVarCommands, cleanupVarCommands } from "./modules/variables/var-commands.js";
import { initVareventEditor, cleanupVareventEditor } from "./modules/variables/varevent-editor.js";
import {
    applyNovelDrawRunAutoLearn,
    cleanupNovelDraw,
    decodeNovelBackendJobResult,
    initNovelDraw,
    novelPublicGeneration,
} from "./modules/draw/providers/novelai/novel-draw.js";
import { initSdDraw, cleanupSdDraw, sdPublicGeneration } from "./modules/draw/providers/sd-webui/sd-draw.js";
import { initComfyDraw, cleanupComfyDraw, comfyPublicGeneration } from "./modules/draw/providers/comfyui/comfy-draw.js";
import { multimodalProviders } from './modules/draw/providers/multimodal/runtime.js';
import { createDrawPublicApi } from './modules/draw/shared/public-api.js';
import { capturePublicGallery } from './modules/draw/shared/public-gallery.js';
import { setupDrawGenerateInterceptor } from "./modules/draw/shared/draw-common.js";
import { startGroupPresetWatcher, stopGroupPresetWatcher } from "./modules/draw/shared/character-group-presets-runtime.js";
import { initSelectionDraw, cleanupSelectionDraw } from "./modules/draw/shared/selection-draw.js";
import { startImageJobRecovery, stopImageJobRecovery } from "./modules/draw/shared/image-job-recovery-runtime.js";
import {
    checkGeneratedImageCache as checkGeneratedImageCacheRuntime,
    clearExpiredGeneratedImageCache as clearExpiredGeneratedImageCacheRuntime,
    clearSharedImageRequests as clearSharedImageRequestsRuntime,
    generateSharedImage as generateSharedImageRuntime,
} from "./modules/draw/shared/generated-image-runtime.js";
// Preserve feature startup side effects in their original order; TT only configures them.
import "./modules/story-summary/story-summary.js";
import { STORY_SUMMARY_TOGGLE_EVENT } from './modules/story-summary/runtime-events.js';
import { configureL0ContinuationCheck } from './modules/story-summary/vector/pipeline/l0-eligibility.js';
import "./modules/story-outline/story-outline.js";
import { initTts, cleanupTts, installTtsPublicApi } from "./modules/tts/tts.js";
import { initEnaPlanner, cleanupEnaPlanner } from "./modules/ena-planner/ena-planner.js";
import { initAssistant, cleanupAssistant, syncAssistantWorkspaceDirectory } from "./modules/assistant/assistant.js";
import { watchCardLifecycle } from "./modules/card-workspace/lifecycle.js";
import { rootFor as cardWorkspaceRoot } from "./modules/card-workspace/paths.js";
import { createPublicAgentApi } from './modules/agent-core/public-api.js';
import { loadSharedAgentSettings } from './modules/agent-core/settings-repository.js';
import { setHostRequestHeadersProvider } from './shared/host-request-headers.js';
import { docsUrl } from './shared/docs-url.js';
import { initEbook, cleanupEbook } from "./modules/ebook/ebook.js";
import {
    activateTauriTavernChatSurface,
    configureTauriTavernRuntime,
    isTauriTavernChatSurfaceManaged,
    lockTauriTavernChatSurfaceSettings,
    syncTauriTavernEnabledState,
    syncTauriTavernMessageDecorators,
    isTauriTavernControlLocked,
} from "./integrations/tauritavern/index.js";
import { observeAsyncCallback, observeBackgroundTask } from './shared/common/async-errors.js';


extension_settings[EXT_ID] = extension_settings[EXT_ID] || {
    enabled: true,
    recorded: { enabled: true },
    templateEditor: createDefaultTemplateSettings(),
    tasks: { enabled: true, globalTasks: [], processedMessages: [] },
    preview: { enabled: false },
    immersive: { enabled: false },
    xiaobaiOs: createDefaultXiaobaiOsSettings(),
    audio: { enabled: true },
    variablesPanel: { enabled: false },
    variablesCore: { enabled: true },
    variablesMode: '3.0',
    storySummary: { enabled: true },
    storyOutline: { enabled: false },
    drawProvider: 'disabled',
    selectionDrawEnabled: true,
    novelDraw: { enabled: false },
    tts: { enabled: false },
    enaPlanner: { enabled: false },
    assistant: { enabled: false },
    useBlob: false,
    wrapperIframe: true,
    renderEnabled: true,
    maxRenderedMessages: 5,
};

const settings = extension_settings[EXT_ID];
let replyProgressSettingsView = null;
const replyProgressRuntime = createReplyProgressHostRuntime();
let xiaobaiOsSettingsError = null;
const xiaobaiOsSettingsReady = prepareXiaobaiOsSettings().catch((error) => {
    xiaobaiOsSettingsError = error;
    console.error('[LittleWhiteBox] 准备小白 OS 设置失败:', error);
    return null;
});

settings.audio ||= {};
settings.audio.enabled = true;
settings.wrapperIframe = true;

const CHAT_SURFACE_MANAGED = isTauriTavernChatSurfaceManaged();
configureTauriTavernRuntime();
configureL0ContinuationCheck(isDiceContinuationPending);

const DRAW_PROVIDER_VALUES = new Set(['disabled', 'novelai', 'sdwebui', 'comfyui', ...Object.keys(multimodalProviders)]);
let tavernModulePromise = null;
let tavernModule = null;
let tavernLoadError = null;

async function loadTavernModule() {
    if (tavernModule) return tavernModule;
    if (tavernLoadError) throw tavernLoadError;
    tavernModulePromise ||= import("./modules/tavern/tavern.js")
        .then((module) => {
            tavernModule = module;
            return module;
        })
        .catch((error) => {
            tavernLoadError = error;
            throw error;
        });
    return tavernModulePromise;
}

function markTavernUnavailable(error) {
    tavernLoadError ||= error;
}

async function initTavernSafely() {
    try {
        const tavern = await loadTavernModule();
        if (!isXiaobaixEnabled) return;
        await tavern.initTavern?.();
    } catch (error) {
        markTavernUnavailable(error);
        console.warn("[LittleWhiteBox] 小白酒馆不可用，其他功能继续运行", error);
    }
}

function showTavernUnsupportedNotice(error) {
    markTavernUnavailable(error);
    console.warn("[LittleWhiteBox] 小白酒馆不可用", error);
    toastr.warning('小白酒馆需要 SillyTavern 1.14.0 或更高版本。当前版本过低，其他小白 X 功能仍可正常使用。');
}

async function openTavernSafely() {
    try {
        const tavern = await loadTavernModule();
        await tavern.initTavern?.();
        if (tavern.openTavern) {
            await tavern.openTavern();
            return;
        }
        if (window.xiaobaixTavern?.open) {
            await window.xiaobaixTavern.open();
            return;
        }
        throw new Error('tavern_open_unavailable');
    } catch (error) {
        showTavernUnsupportedNotice(error);
    }
}

async function cleanupTavernSafely() {
    try {
        const tavern = tavernModule;
        await tavern?.cleanupTavern?.();
    } catch (error) {
        console.warn("[LittleWhiteBox] 小白酒馆清理失败", error);
    }
}

function normalizeDrawProvider(provider) {
    return DRAW_PROVIDER_VALUES.has(provider) ? provider : 'disabled';
}

export function activate() {
    return activateTauriTavernChatSurface({
        settings,
        hasActiveCustomTemplate,
        hasCustomTemplateForMessage,
        isDrawProviderActive: () => normalizeDrawProvider(settings.drawProvider) !== 'disabled',
    });
}

function migrateDrawProviderSettings(targetSettings) {
    let changed = false;
    targetSettings.novelDraw ||= {};

    if (targetSettings.drawProvider === undefined) {
        targetSettings.drawProvider = targetSettings.novelDraw?.enabled ? 'novelai' : 'disabled';
        changed = true;
    }

    const normalized = normalizeDrawProvider(targetSettings.drawProvider);
    if (targetSettings.drawProvider !== normalized) {
        targetSettings.drawProvider = normalized;
        changed = true;
    }

    return changed;
}

function isSelectionDrawFeatureEnabled() {
    return isXiaobaixEnabled
        && normalizeDrawProvider(settings.drawProvider) !== 'disabled'
        && settings.selectionDrawEnabled !== false;
}

function syncSelectionDrawLifecycle() {
    if (!isSelectionDrawFeatureEnabled()) {
        cleanupSelectionDraw();
        return;
    }
    initSelectionDraw({
        isEnabled: isSelectionDrawFeatureEnabled,
        runSelectionDraw: async ({ messageId, selection }) => {
            const provider = normalizeDrawProvider(settings.drawProvider);
            const facade = getDrawProviderFacade(provider);
            if (!facade?.generateAndInsertImages) {
                throw new Error('当前画图后端尚未就绪，请稍后重试');
            }
            return facade.generateAndInsertImages({ messageId, selection });
        },
    });
}

async function cleanupDrawProvider(provider = settings.drawProvider) {
    if (!isXiaobaixEnabled || normalizeDrawProvider(settings.drawProvider) === 'disabled') publicDrawApi.cancelAll();
    clearSharedImageRequestsRuntime();
    // 分组预设的聊天监听是三个画图 provider 共享的，只在这里统一停；切换 provider 时 init 会重新启动。
    try { stopGroupPresetWatcher(); } catch (e) { console.warn({ source: import.meta.url, operation: "cleanupDrawProvider" }, e); }
    try { cleanupSelectionDraw(); } catch (e) { console.warn({ source: import.meta.url, operation: "cleanupDrawProvider" }, e); }
    const normalized = normalizeDrawProvider(provider);
    if (normalized === 'novelai') {
        try { await cleanupNovelDraw(); } catch (e) { console.warn({ source: import.meta.url, operation: "cleanupDrawProvider" }, e); }
    } else if (normalized === 'sdwebui') {
        try { await cleanupSdDraw(); } catch (e) { console.warn({ source: import.meta.url, operation: "cleanupDrawProvider" }, e); }
    } else if (normalized === 'comfyui') {
        try { await cleanupComfyDraw(); } catch (e) { console.warn({ source: import.meta.url, operation: "cleanupDrawProvider" }, e); }
    } else if (Object.hasOwn(multimodalProviders, normalized)) {
        multimodalProviders[normalized].cleanup();
    }
}

async function initActiveDrawProvider() {
    migrateDrawProviderSettings(settings);
    if (!isXiaobaixEnabled) return;
    const provider = settings.drawProvider;
    try {
        if (provider === 'novelai') {
            await initNovelDraw();
        } else if (provider === 'sdwebui') {
            await initSdDraw();
        } else if (provider === 'comfyui') {
            await initComfyDraw();
        } else if (Object.hasOwn(multimodalProviders, provider)) {
            await multimodalProviders[provider].init();
        }
    } finally {
        // 分组预设不依赖画图设置页能否初始化；切换完成后只为当前后端监听。
        if (isXiaobaixEnabled && provider === settings.drawProvider && provider !== 'disabled') {
            try { startGroupPresetWatcher(); } catch (e) { console.error('[LittleWhiteBox] 启动分组预设监听失败:', e); }
            try { syncSelectionDrawLifecycle(); } catch (e) { console.error('[LittleWhiteBox] 启动划词补图失败:', e); }
        }
    }
}

function notifyTavernDrawStatusChanged() {
    try {
        window.xiaobaixTavern?.refreshDrawStatus?.();
    } catch (caughtError) { console.warn({ source: import.meta.url, operation: "notifyTavernDrawStatusChanged" }, caughtError); }
}

const publicDrawApi = createDrawPublicApi({
    captureGallery: capturePublicGallery,
    isEnabled: () => isXiaobaixEnabled && normalizeDrawProvider(settings.drawProvider) !== 'disabled',
    getProvider: () => normalizeDrawProvider(settings.drawProvider),
    providers: { novelai: novelPublicGeneration, sdwebui: sdPublicGeneration, comfyui: comfyPublicGeneration,
        ...Object.fromEntries(Object.entries(multimodalProviders).map(([provider, { publicGeneration }]) => [provider, publicGeneration])) },
});

function getDrawProviderFacade(provider) {
    if (provider === 'novelai') return window.xiaobaixNovelDraw;
    if (provider === 'sdwebui') return window.xiaobaixSdDraw;
    if (provider === 'comfyui') return window.xiaobaixComfyDraw;
    if (Object.hasOwn(multimodalProviders, provider)) {
        const { facade } = multimodalProviders[provider];
        if (facade.isEnabled()) return facade;
    }
    return null;
}

function installDrawFacade() {
    function joinDrawTags(...parts) {
        return parts
            .filter(Boolean)
            .map(part => String(part).trim().replace(/[，、]/g, ',').replace(/^,+|,+$/g, ''))
            .filter(part => part.length > 0)
            .join(', ');
    }

    function getProviderGenerateImagesFromText(provider) {
        return getDrawProviderFacade(provider)?.generateImagesFromText;
    }

    function normalizeCharacterPrompts(value) {
        return Array.isArray(value)
            ? value.filter(item => item && typeof item === 'object')
            : [];
    }

    function cloneDrawGenerationValue(value) {
        if (typeof structuredClone === 'function') {
            try { return structuredClone(value); } catch (caughtError) { console.warn({ source: import.meta.url, operation: "cloneDrawGenerationValue" }, caughtError); }
        }
        return JSON.parse(JSON.stringify(value));
    }

    function buildDrawPromptData(input = {}) {
        const provider = normalizeDrawProvider(settings.drawProvider);
        const payload = typeof input === 'string' ? { prompt: input } : (input || {});
        const prompt = String(payload.prompt || payload.tags || '').trim();
        const negativePrompt = String(payload.negativePrompt || payload.negative || '').trim();
        const characterPrompts = normalizeCharacterPrompts(payload.characterPrompts);
        const charPositive = characterPrompts.map(item => item.prompt).filter(Boolean).join(', ');
        const charNegative = characterPrompts.map(item => item.uc).filter(Boolean).join(', ');

        if (provider === 'novelai') {
            const novelDraw = window.xiaobaixNovelDraw;
            const novelSettings = novelDraw?.getSettings?.();
            const preset = novelSettings?.paramsPresets?.find(p => p.id === novelSettings.selectedParamsPresetId)
                || novelSettings?.paramsPresets?.[0];
            return {
                tags: prompt,
                positive: joinDrawTags(preset?.positivePrefix, prompt),
                negativePrompt: negativePrompt || preset?.negativePrefix || '',
                characterPrompts,
                params: preset?.params || {},
                hasParamsPreset: !!preset,
            };
        }

        if (provider === 'sdwebui') {
            const sdDraw = window.xiaobaixSdDraw;
            const sdSettings = sdDraw?.getSettings?.() || {};
            const effective = sdDraw?.getEffectiveParams?.(sdSettings, payload.params || {}) || {};
            return {
                tags: prompt,
                positive: joinDrawTags(effective.positivePrefix || '', prompt, charPositive),
                negativePrompt: joinDrawTags(effective.negativePrefix || '', negativePrompt, charNegative),
                characterPrompts,
                params: effective,
            };
        }

        if (provider === 'comfyui') {
            const comfyDraw = window.xiaobaixComfyDraw;
            const comfySettings = comfyDraw?.getSettings?.() || {};
            const effective = comfyDraw?.getEffectiveParams?.(comfySettings, payload.params || {}) || {};
            return {
                tags: prompt,
                positive: joinDrawTags(effective.positivePrefix || '', prompt, charPositive),
                negativePrompt: joinDrawTags(effective.negativePrefix || '', negativePrompt, charNegative),
                characterPrompts,
                params: effective,
            };
        }

        if (Object.hasOwn(multimodalProviders, provider)) {
            return multimodalProviders[provider].facade.buildPromptData({ ...payload, prompt, negativePrompt,
                characterPrompts: payload.characterPrompts });
        }

        return {
            tags: prompt,
            positive: prompt,
            negativePrompt,
            characterPrompts,
            params: payload.params || {},
        };
    }

    async function prepareDrawGeneration(input = {}) {
        const provider = normalizeDrawProvider(settings.drawProvider);
        const payload = typeof input === 'string' ? { prompt: input } : (input || {});
        const promptData = cloneDrawGenerationValue(buildDrawPromptData(payload));
        const providerFacade = getDrawProviderFacade(provider);
        const providerSnapshot = await providerFacade?.getGenerationSnapshot?.(payload) || {};
        const providerConfig = cloneDrawGenerationValue(providerSnapshot.fingerprint || null);
        const generationConfig = providerSnapshot.execution || null;
        return {
            fingerprint: {
                version: 1,
                provider,
                promptData,
                providerConfig,
            },
            async execute({ signal, onQueueStateChange, onPromptData } = {}) {
                if (Object.hasOwn(multimodalProviders, provider) && providerFacade?.isEnabled()) {
                    return providerFacade.generateImage({ prompt: promptData.tags, positivePrefix: promptData.positivePrefix,
                        negativePrompt: promptData.negativePrompt, characterPrompts: promptData.characterPrompts,
                        params: promptData.params, referenceImages: promptData.referenceImages, overrideSize: promptData.overrideSize,
                        generationConfig, sceneConfig: providerSnapshot.sceneConfig, presentCharacters: providerSnapshot.presentCharacters,
                        signal, onQueueStateChange, onPromptData });
                }
                onPromptData?.(promptData);
                if (provider === 'novelai') {
                    const novelDraw = window.xiaobaixNovelDraw;
                    if (!novelDraw?.generateNovelImage) throw new Error('NovelAI 画图模块未初始化');
                    if (!promptData.hasParamsPreset) throw new Error('无可用的 NovelAI 参数预设');
                    return novelDraw.generateNovelImage({
                        scene: promptData.positive || promptData.tags || '',
                        characterPrompts: promptData.characterPrompts || [],
                        negativePrompt: promptData.negativePrompt || '',
                        params: promptData.params || {},
                        generationConfig,
                        signal,
                        onQueueStateChange,
                    });
                }

                if (provider === 'sdwebui') {
                    const sdDraw = window.xiaobaixSdDraw;
                    if (!sdDraw?.generateSdImage) throw new Error('SD WebUI 画图模块未初始化');
                    return sdDraw.generateSdImage({
                        prompt: promptData.positive || promptData.tags || '',
                        negativePrompt: promptData.negativePrompt || '',
                        params: promptData.params || {},
                        generationConfig,
                        signal,
                        onQueueStateChange,
                    });
                }

                if (provider === 'comfyui') {
                    const comfyDraw = window.xiaobaixComfyDraw;
                    if (!comfyDraw?.generateComfyImage) throw new Error('ComfyUI 画图模块未初始化');
                    return comfyDraw.generateComfyImage({
                        prompt: promptData.positive || promptData.tags || '',
                        negativePrompt: promptData.negativePrompt || '',
                        params: promptData.params || {},
                        generationConfig,
                        signal,
                        onQueueStateChange,
                    });
                }

                throw new Error('未启用画图后端');
            },
        };
    }

    window.xiaobaixDraw = {
        mountMessageImages: mountChatMessageImages,
        generate: publicDrawApi.generate,
        getPresets: publicDrawApi.getPresets,
        getProvider() {
            return normalizeDrawProvider(settings.drawProvider);
        },
        isEnabled() {
            return isXiaobaixEnabled && normalizeDrawProvider(settings.drawProvider) !== 'disabled';
        },
        getStatus() {
            const provider = normalizeDrawProvider(settings.drawProvider);
            const enabled = isXiaobaixEnabled && provider !== 'disabled';
            const generateImagesFromText = getProviderGenerateImagesFromText(provider);
            return {
                provider,
                enabled,
                ready: enabled && typeof generateImagesFromText === 'function',
            };
        },
        buildPromptData(input = {}) {
            return buildDrawPromptData(input);
        },
        getProviderSettingsFacade(provider = normalizeDrawProvider(settings.drawProvider)) {
            const facade = getDrawProviderFacade(provider);
            if (!facade) return undefined;
            const { openSettings, getQuickSettings, updateQuickSettings } = facade;
            return { openSettings, getQuickSettings, updateQuickSettings };
        },
        mountMessagePanel(element, messageId) {
            const mounted = getDrawProviderFacade(normalizeDrawProvider(settings.drawProvider));
            if (isXiaobaixEnabled) mounted?.mountMessagePanel?.(element, messageId, { force: true });
            return () => mounted?.releaseMessagePanel?.(element, messageId);
        },
        prepareGeneration(input = {}) {
            return prepareDrawGeneration(input);
        },
        async generateImage(input = {}) {
            const payload = typeof input === 'string' ? { prompt: input } : (input || {});
            const plan = await prepareDrawGeneration(payload);
            return await plan.execute({
                signal: payload.signal,
                onQueueStateChange: payload.onQueueStateChange,
                onPromptData: payload.onPromptData,
            });
        },
        generateSharedImage(input = {}) {
            return generateSharedImageRuntime(input);
        },
        checkGeneratedImageCache(input = {}) {
            return checkGeneratedImageCacheRuntime(input);
        },
        async generateImagesFromText(input = {}) {
            const provider = normalizeDrawProvider(settings.drawProvider);
            if (!isXiaobaixEnabled || provider === 'disabled') {
                throw new Error('未启用画图后端');
            }
            const generateImagesFromText = getProviderGenerateImagesFromText(provider);
            if (typeof generateImagesFromText !== 'function') {
                throw new Error('当前画图模块未初始化');
            }
            return generateImagesFromText(input || {});
        },
    };
    observeBackgroundTask(clearExpiredGeneratedImageCacheRuntime(), { source: import.meta.url, operation: "installDrawFacade" });
}

if (migrateDrawProviderSettings(settings)) {
    saveSettingsDebounced();
}
installDrawFacade();
installTtsPublicApi();

const DEPRECATED_KEYS = [
    'characterUpdater',
    'promptSections',
    'promptPresets',
    'relationshipGuidelines',
    'scriptAssistant'
];

function cleanupDeprecatedData() {
    const s = extension_settings[EXT_ID];
    if (!s) return;

    let cleaned = false;
    for (const key of DEPRECATED_KEYS) {
        if (key in s) {
            delete s[key];
            cleaned = true;
            console.log(`[LittleWhiteBox] Cleaned deprecated data: ${key}`);
        }
    }

    if (cleaned) {
        saveSettingsDebounced();
        console.log('[LittleWhiteBox] Deprecated data cleanup complete');
    }
}

let isXiaobaixEnabled = settings.enabled;
setHostRequestHeadersProvider(() => window.SillyTavern.getContext().getRequestHeaders());
const publicAgentApi = createPublicAgentApi({
    isEnabled: () => isXiaobaixEnabled,
    loadSettings: loadSharedAgentSettings,
    loadCore: () => import('./modules/agent-core/browser-entry.js'),
});
window.xiaobaixAgent = publicAgentApi.api;
let drawProviderTransitionGeneration = 0;
let moduleCleanupFunctions = new Map();
const HOST_BRIDGES = {
    callGenerate: { id: 'xb-callgen', entry: 'runtime/call-generate' },
    worldbook: { id: 'xb-worldbook', entry: 'runtime/worldbook' },
    context: { id: 'xb-contextbridge', entry: 'runtime/context' },
};

async function ensureHostBridge({ id, entry }) {
    if (!isXiaobaixEnabled || document.getElementById(id)) return;
    const src = await buildEntryUrl(entry);
    // Manifest loading yields; recheck toggles and concurrent startup before attaching.
    if (!isXiaobaixEnabled || document.getElementById(id)) return;
    const script = Object.assign(document.createElement('script'), { id, type: 'module', src });
    script.addEventListener('error', () => {
        script.remove();
        reportBuildFailure(new Error(`Bridge script: ${entry}`));
    }, { once: true });
    document.head.appendChild(script);
}

window.isXiaobaixEnabled = isXiaobaixEnabled;
setupDrawGenerateInterceptor({ shouldStrip: () => isXiaobaixEnabled });

function registerModuleCleanup(moduleName, cleanupFunction) {
    moduleCleanupFunctions.set(moduleName, cleanupFunction);
}

function initImageJobRecoveryRuntime() {
    startImageJobRecovery({
        decoders: { novelai: decodeNovelBackendJobResult },
        providerAdoptionEffects: { novelai: applyNovelDrawRunAutoLearn },
    });
    registerModuleCleanup('imageJobRecovery', stopImageJobRecovery);
}

async function initDrawFeatures() {
    try {
        await initActiveDrawProvider();
    } catch (e) {
        console.error('[LittleWhiteBox] 初始化画图 provider 失败:', e);
    }
    initImageJobRecoveryRuntime();
    try {
        initChatMessageImages();
        registerModuleCleanup('chatMessageImages', cleanupChatMessageImages);
    } catch (e) {
        console.error('[LittleWhiteBox] 初始化聊天图片失败:', e);
    }
}

function removeSkeletonStyles() {
    try {
        document.querySelectorAll('.xiaobaix-skel').forEach(el => {
            try { el.remove(); } catch (e) { console.warn({ source: import.meta.url, operation: "removeSkeletonStyles" }, e); }
        });
        document.getElementById('xiaobaix-skeleton-style')?.remove();
    } catch (e) { console.warn({ source: import.meta.url, operation: "removeSkeletonStyles" }, e); }
}

function cleanupAllResources() {
    try {
        EventCenter.cleanupAll();
    } catch (e) { console.warn({ source: import.meta.url, operation: "cleanupAllResources" }, e); }
    try { window.xbDebugPanelClose?.(); } catch (e) { console.warn({ source: import.meta.url, operation: "cleanupAllResources" }, e); }
    moduleCleanupFunctions.forEach((cleanupFn) => {
        try {
            cleanupFn();
        } catch (e) { console.warn({ source: import.meta.url, operation: "cleanupAllResources" }, e); }
    });
    moduleCleanupFunctions.clear();
    if (!CHAT_SURFACE_MANAGED) {
        try { cleanupRenderer(); } catch (e) { console.warn({ source: import.meta.url, operation: "cleanupAllResources" }, e); }
    }
    document.querySelectorAll('.memory-button').forEach(btn => btn.remove());
    removeOwnedHistoryButtons();
    document.querySelectorAll('#message_preview_btn').forEach(btn => {
        if (btn instanceof HTMLElement) {
            btn.style.display = 'none';
        }
    });
    removeSkeletonStyles();
}

async function waitForElement(selector, root = document, timeout = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeout) {
        const element = root.querySelector(selector);
        if (element) return element;
        await new Promise(r => setTimeout(r, 100));
    }
    return null;
}

function toggleSettingsControls(enabled) {
    replyProgressSettingsView?.syncEnabled();
    const controls = [
        'xiaobaix_recorded_enabled', 'xiaobaix_preview_enabled',
        'scheduled_tasks_enabled', 'xiaobaix_template_enabled',
        'xiaobaix_immersive_enabled', 'xiaobaix_os_enabled',
        'xiaobaix_variables_panel_enabled',
        'xiaobaix_use_blob', 'xiaobaix_variables_core_enabled', 'xiaobaix_variables_mode', 'xiaobaix_render_enabled',
        'xiaobaix_max_rendered', 'xiaobaix_story_outline_enabled', 'xiaobaix_story_summary_enabled',
        'xiaobaix_draw_provider', 'xiaobaix_draw_open_settings',
        'xiaobaix_tts_enabled', 'xiaobaix_tts_open_settings',
        'xiaobaix_ena_planner_enabled', 'xiaobaix_ena_planner_open_settings',
        'xiaobaix_tavern_open_settings'
    ];
    controls.forEach(id => {
        $(`#${id}`).prop('disabled', !enabled).toggleClass('disabled-control', !enabled);
    });
    document.getElementById('xiaobaix-disabled-style')?.remove();
    syncFeatureActionButtons();
}

function syncFeatureActionButtons() {
    const bindings = [
        { toggleId: 'xiaobaix_ena_planner_enabled', buttonId: 'xiaobaix_ena_planner_open_settings' }
    ];
    bindings.forEach(({ toggleId, buttonId }) => {
        const toggle = document.getElementById(toggleId);
        const button = document.getElementById(buttonId);
        if (!toggle || !button) return;
        const enabled = isXiaobaixEnabled && !!toggle.checked;
        button.disabled = !enabled;
        button.classList.toggle('disabled-action', !enabled);
    });
    const assistantButton = document.getElementById('xiaobaix_assistant_open_settings');
    if (assistantButton) {
        assistantButton.disabled = !isXiaobaixEnabled;
        assistantButton.classList.toggle('disabled-action', !isXiaobaixEnabled);
    }
    const ebookButton = document.getElementById('xiaobaix_ebook_open_settings');
    if (ebookButton) {
        ebookButton.disabled = !isXiaobaixEnabled;
        ebookButton.classList.toggle('disabled-action', !isXiaobaixEnabled);
    }
    const tavernButton = document.getElementById('xiaobaix_tavern_open_settings');
    if (tavernButton) {
        tavernButton.disabled = !isXiaobaixEnabled;
        tavernButton.classList.toggle('disabled-action', !isXiaobaixEnabled);
    }
    const drawButton = document.getElementById('xiaobaix_draw_open_settings');
    if (drawButton) {
        drawButton.disabled = !isXiaobaixEnabled;
        drawButton.classList.toggle('disabled-action', !isXiaobaixEnabled);
    }
    lockTauriTavernChatSurfaceSettings();
}

async function initEnabledXiaobaiOs() {
    if (xiaobaiOsSettingsError || !settings.xiaobaiOs?.enabled) return;
    await initXiaobaiOs();
    registerModuleCleanup('xiaobaiOs', cleanupXiaobaiOs);
}

async function setXiaobaiOsFeatureEnabled(enabled) {
    const previous = settings.xiaobaiOs?.enabled === true;
    settings.xiaobaiOs = await setXiaobaiOsEnabled(enabled);
    xiaobaiOsSettingsError = null;
    if (enabled && isXiaobaixEnabled) {
        try {
            const initialized = await initXiaobaiOs();
            if (!initialized) throw new Error('xiaobai_os_initialization_cancelled');
        } catch (error) {
            settings.xiaobaiOs = await setXiaobaiOsEnabled(previous);
            throw error;
        }
        registerModuleCleanup('xiaobaiOs', cleanupXiaobaiOs);
    } else {
        cleanupXiaobaiOs();
        moduleCleanupFunctions.delete('xiaobaiOs');
    }
}

async function toggleAllFeatures(enabled) {
    replyProgressSettingsView?.syncEnabled();
    if (enabled) {
        await xiaobaiOsSettingsReady;
        toggleSettingsControls(true);
        try { window.XB_applyPrevStates && window.XB_applyPrevStates(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        saveSettingsDebounced();
        if (!CHAT_SURFACE_MANAGED) initRenderer();
        try { initVarCommands(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        try { initVareventEditor(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        if (extension_settings[EXT_ID].tasks?.enabled) {
            await initTasks();
        }
        const moduleInits = [
            { condition: !CHAT_SURFACE_MANAGED && extension_settings[EXT_ID].immersive?.enabled, init: initImmersiveMode },
            { condition: !CHAT_SURFACE_MANAGED && extension_settings[EXT_ID].templateEditor?.enabled, init: initTemplateEditor },
            { condition: true, init: initControlAudio },
            { condition: extension_settings[EXT_ID].variablesPanel?.enabled, init: initVariablesPanel },
            { condition: extension_settings[EXT_ID].variablesCore?.enabled, init: initVariablesCore },
            { condition: extension_settings[EXT_ID].tts?.enabled, init: initTts },
            { condition: extension_settings[EXT_ID].enaPlanner?.enabled, init: initEnaPlanner },
            { condition: true, init: initEbook },
            { condition: true, init: initTavernSafely },
            { condition: true, init: initStreamingGeneration },
            { condition: !CHAT_SURFACE_MANAGED, init: initButtonCollapse }
        ];
        for (const { condition, init } of moduleInits) {
            if (condition) { observeBackgroundTask(init(), { source: import.meta.url, operation: init.name }); }
        }
        await initDrawFeatures();
        await initEnabledXiaobaiOs();
        if (extension_settings[EXT_ID].preview?.enabled || extension_settings[EXT_ID].recorded?.enabled) {
            setTimeout(initMessagePreview, 200);
        }
        if (extension_settings[EXT_ID].preview?.enabled)
            setTimeout(() => { document.querySelectorAll('#message_preview_btn').forEach(btn => btn.style.display = ''); }, 500);
        if (extension_settings[EXT_ID].recorded?.enabled)
            setTimeout(() => addHistoryButtonsDebounced(), 600);
        try {
            await ensureHostBridge(HOST_BRIDGES.callGenerate);
        } catch (error) { reportBuildFailure(error); }
        try {
            await ensureHostBridge(HOST_BRIDGES.worldbook);
        } catch (error) { reportBuildFailure(error); }
        if (extension_settings[EXT_ID].storySummary?.enabled) {
            $(document).trigger(STORY_SUMMARY_TOGGLE_EVENT, [true]);
        }
        document.dispatchEvent(new CustomEvent('xiaobaixEnabledChanged', { detail: { enabled: true } }));
        $(document).trigger('xiaobaix:enabled:toggle', [true]);
    } else {
        publicAgentApi.cancelAll();
        try { window.XB_captureAndStoreStates && window.XB_captureAndStoreStates(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        cleanupXiaobaiOs();
        cleanupChatMessageImages();
        cleanupAllResources();
        if (window.messagePreviewCleanup) try { window.messagePreviewCleanup({ detachFetch: false }); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        if (window.buttonCollapseCleanup) try { window.buttonCollapseCleanup(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        try { cleanupVariablesPanel(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        try { cleanupVariablesCore(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        try { cleanupVarCommands(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        try { cleanupVareventEditor(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        drawProviderTransitionGeneration++;
        await cleanupDrawProvider(settings.drawProvider);
        try { cleanupTts(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        try { cleanupEnaPlanner(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        try { cleanupAssistant(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        try { cleanupEbook(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        await cleanupTavernSafely();
        try { clearBlobCaches(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        toggleSettingsControls(false);
        try { window.cleanupWorldbookHostBridge && window.cleanupWorldbookHostBridge(); document.getElementById(HOST_BRIDGES.worldbook.id)?.remove(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        try { window.cleanupCallGenerateHostBridge && window.cleanupCallGenerateHostBridge(); document.getElementById(HOST_BRIDGES.callGenerate.id)?.remove(); } catch (e) { console.warn({ source: import.meta.url, operation: "toggleAllFeatures" }, e); }
        if (extension_settings[EXT_ID].storySummary?.enabled) {
            $(document).trigger(STORY_SUMMARY_TOGGLE_EVENT, [false]);
        }
        document.dispatchEvent(new CustomEvent('xiaobaixEnabledChanged', { detail: { enabled: false } }));
        $(document).trigger('xiaobaix:enabled:toggle', [false]);
    }
    syncTauriTavernEnabledState();
}

async function setupSettings() {
    try {
        const settingsContainer = await waitForElement("#extensions_settings");
        if (!settingsContainer) return;
        const response = await fetch(`${extensionFolderPath}/settings.html`);
        const settingsHtml = await response.text();
        $(settingsContainer).append(settingsHtml);
        $("#xiaobaix_docs_link").attr("href", docsUrl());
        initTaskSettings();

        replyProgressSettingsView?.destroy();
        replyProgressSettingsView = mountReplyProgressSettings({
            anchor: settingsContainer.querySelector('.littlewhitebox-log-toggle-row'),
            settings,
            saveSettings: saveSettingsDebounced,
            runtime: replyProgressRuntime,
        });

        setupDebugButtonInSettings();

        $("#xiaobaix_enabled").prop("checked", settings.enabled).on("change", observeAsyncCallback(async function () {
            const wasEnabled = settings.enabled;
            settings.enabled = $(this).prop("checked");
            isXiaobaixEnabled = settings.enabled;
            window.isXiaobaixEnabled = isXiaobaixEnabled;
            saveSettingsDebounced();
            if (settings.enabled !== wasEnabled) {
                await toggleAllFeatures(settings.enabled);
            }
        }, { source: import.meta.url, operation: "callback" }));

        if (!settings.enabled) toggleSettingsControls(false);

        $("#xiaobaix_os_enabled").prop("checked", settings.xiaobaiOs?.enabled === true).on("change", observeAsyncCallback(async function () {
            if (!isXiaobaixEnabled) return;
            const enabled = $(this).prop('checked') === true;
            this.disabled = true;
            try {
                await setXiaobaiOsFeatureEnabled(enabled);
            } catch (error) {
                $(this).prop('checked', settings.xiaobaiOs?.enabled === true);
                console.error('[LittleWhiteBox] 切换小白 OS 失败:', error);
                toastr.error(`切换小白 OS 失败：${error?.message || error}`);
            } finally {
                this.disabled = !isXiaobaixEnabled;
                syncFeatureActionButtons();
            }
        }, { source: import.meta.url, operation: "callback" }));

        const moduleConfigs = [
            { id: 'xiaobaix_recorded_enabled', key: 'recorded', init: initMessagePreview },
            { id: 'xiaobaix_immersive_enabled', key: 'immersive', init: initImmersiveMode },
            { id: 'xiaobaix_preview_enabled', key: 'preview', init: initMessagePreview },
            { id: 'scheduled_tasks_enabled', key: 'tasks', init: initTasks },
            { id: 'xiaobaix_template_enabled', key: 'templateEditor', init: initTemplateEditor },
            { id: 'xiaobaix_variables_panel_enabled', key: 'variablesPanel', init: initVariablesPanel, cleanup: cleanupVariablesPanel },
            { id: 'xiaobaix_variables_core_enabled', key: 'variablesCore', init: initVariablesCore, cleanup: cleanupVariablesCore },
            { id: 'xiaobaix_story_summary_enabled', key: 'storySummary' },
            { id: 'xiaobaix_story_outline_enabled', key: 'storyOutline' },
            { id: 'xiaobaix_tts_enabled', key: 'tts', init: initTts },
            { id: 'xiaobaix_ena_planner_enabled', key: 'enaPlanner', init: initEnaPlanner },
        ];

        moduleConfigs.forEach(({ id, key, init, cleanup }) => {
            $(`#${id}`).prop("checked", settings[key]?.enabled || false).on("change", observeAsyncCallback(async function () {
                if (!isXiaobaixEnabled) return;
                if (isTauriTavernControlLocked(id)) return;
                const enabled = $(this).prop('checked');
                if (!enabled && key === 'tts') {
                    try { cleanupTts(); } catch (e) { console.warn({ source: import.meta.url, operation: "setupSettings" }, e); }
                }
                if (!enabled && key === 'enaPlanner') {
                    try { cleanupEnaPlanner(); } catch (e) { console.warn({ source: import.meta.url, operation: "setupSettings" }, e); }
                }
                settings[key] = extension_settings[EXT_ID][key] || {};
                settings[key].enabled = enabled;
                extension_settings[EXT_ID][key] = settings[key];
                saveSettingsDebounced();
                if (moduleCleanupFunctions.has(key)) {
                    moduleCleanupFunctions.get(key)();
                    moduleCleanupFunctions.delete(key);
                }
                if (!enabled && cleanup) cleanup();
                if (enabled && init) await init();
                if (key === 'storySummary') {
                    $(document).trigger(STORY_SUMMARY_TOGGLE_EVENT, [enabled]);
                }
                if (key === 'storyOutline') {
                    $(document).trigger('xiaobaix:storyOutline:toggle', [enabled]);
                }
                syncFeatureActionButtons();
                if (key === 'tts') syncTauriTavernEnabledState();
                else syncTauriTavernMessageDecorators();
            }, { source: import.meta.url, operation: "callback" }));
        });

        $('#xiaobaix_xposition_btn').on('click', () => {
            if (CHAT_SURFACE_MANAGED) queueMicrotask(syncTauriTavernMessageDecorators);
        });

        $("#xiaobaix_draw_provider")
            .val(normalizeDrawProvider(settings.drawProvider))
            .on("change", observeAsyncCallback(async function () {
                if (!isXiaobaixEnabled) return;
                const prev = normalizeDrawProvider(settings.drawProvider);
                const next = normalizeDrawProvider(String($(this).val() || 'disabled'));
                if (next !== $(this).val()) $(this).val(next);
                if (prev === next) return;

                const transitionGeneration = ++drawProviderTransitionGeneration;
                settings.drawProvider = next;
                extension_settings[EXT_ID].drawProvider = next;
                saveSettingsDebounced();
                await cleanupDrawProvider(prev);
                if (transitionGeneration !== drawProviderTransitionGeneration) return;

                try {
                    await initActiveDrawProvider();
                } finally {
                    notifyTavernDrawStatusChanged();
                }
                try { refreshChatMessageImages(); } catch (caughtError) { console.warn({ source: import.meta.url, operation: "setupSettings" }, caughtError); }
                syncFeatureActionButtons();
                syncTauriTavernEnabledState();
            }, { source: import.meta.url, operation: "callback" }));

        $("#xiaobaix_selection_draw_enabled")
            .prop("checked", settings.selectionDrawEnabled !== false)
            .on("change", function () {
                settings.selectionDrawEnabled = $(this).prop("checked");
                extension_settings[EXT_ID].selectionDrawEnabled = settings.selectionDrawEnabled;
                saveSettingsDebounced();
                syncSelectionDrawLifecycle();
            });
        syncFeatureActionButtons();

        // variables mode selector
        $("#xiaobaix_variables_open_settings").on('click', () => {
            if (!isXiaobaixEnabled) return;
            if (settings.variablesMode === '3.0') {
                observeBackgroundTask(openState3(), { source: import.meta.url, operation: 'openState3' });
            } else {
                try { openVariableSettings(); } catch (error) { toastr.warning(error.message); }
            }
        });
        const syncVariablesSettingsButton = () => $("#xiaobaix_variables_open_settings").toggle(settings.variablesMode === '2.0' || settings.variablesMode === '3.0');
        syncVariablesSettingsButton();
        $("#xiaobaix_variables_mode")
            .val(settings.variablesMode || "1.0")
            .on("change", function () {
                settings.variablesMode = String($(this).val() || "1.0");
                syncState3Mode();
                syncVariablesSettingsButton();
                saveSettingsDebounced();
                toastr.info(`变量系统已切换为 ${settings.variablesMode}`);
            });

        $("#xiaobaix_draw_open_settings").on("click", function () {
            if (!isXiaobaixEnabled) return;
            const provider = normalizeDrawProvider(settings.drawProvider);
            const facade = getDrawProviderFacade(provider);
            if (facade?.openSettings) {
                observeBackgroundTask(facade.openSettings(), { source: import.meta.url, operation: 'openDrawSettings' });
            } else if (provider === 'disabled') {
                toastr.warning('请先选择画图后端');
            } else {
                toastr.warning('画图模块还没有初始化完成');
            }
        });

        $("#xiaobaix_tts_open_settings").on("click", function () {
            if (!isXiaobaixEnabled) return;
            if (settings.tts?.enabled && window.xiaobaixTts?.openSettings) {
                window.xiaobaixTts.openSettings();
            } else {
                toastr.warning('请先启用 TTS 语音模块');
            }
        });

        $("#xiaobaix_ena_planner_open_settings").on("click", function () {
            if (!isXiaobaixEnabled) return;
            if (settings.enaPlanner?.enabled && window.xiaobaixEnaPlanner?.openSettings) {
                window.xiaobaixEnaPlanner.openSettings();
            } else {
                toastr.warning('请先启用剧情规划模块');
            }
        });

        $("#xiaobaix_assistant_open_settings").on("click", observeAsyncCallback(async function () {
            await openAssistantPanel();
        }, { source: import.meta.url, operation: "callback" }));

        $("#xiaobaix_ebook_open_settings").on("click", observeAsyncCallback(async function () {
            if (!isXiaobaixEnabled) return;
            if (!window.xiaobaixEbook?.open) {
                await initEbook();
            }
            if (window.xiaobaixEbook?.open) {
                window.xiaobaixEbook.open();
            } else {
                toastr.warning('电纸书初始化失败');
            }
        }, { source: import.meta.url, operation: "callback" }));

        $("#xiaobaix_tavern_open_settings").on("click", observeAsyncCallback(async function () {
            if (!isXiaobaixEnabled) return;
            await openTavernSafely();
        }, { source: import.meta.url, operation: "callback" }));

        $("#xiaobaix_use_blob").prop("checked", !!settings.useBlob).on("change", function () {
            if (!isXiaobaixEnabled) return;
            settings.useBlob = $(this).prop("checked");
            saveSettingsDebounced();
        });

        $("#xiaobaix_render_enabled").prop("checked", settings.renderEnabled !== false).on("change", function () {
            if (!isXiaobaixEnabled) return;
            const wasEnabled = settings.renderEnabled !== false;
            settings.renderEnabled = $(this).prop("checked");
            saveSettingsDebounced();
            if (CHAT_SURFACE_MANAGED) {
                syncTauriTavernEnabledState();
            } else if (!settings.renderEnabled && wasEnabled) {
                cleanupRenderer();
            } else if (settings.renderEnabled && !wasEnabled) {
                initRenderer();
                setTimeout(() => processExistingMessages(), 100);
            }
            try {
                window.xiaobaixTavern?.refreshRenderSettings?.();
            } catch (e) { console.warn({ source: import.meta.url, operation: "setupSettings" }, e); }
        });

        const normalizeMaxRendered = (raw) => {
            let v = parseInt(raw, 10);
            if (!Number.isFinite(v) || v < 1) v = 1;
            if (v > 9999) v = 9999;
            return v;
        };

        $("#xiaobaix_max_rendered")
            .val(Number.isFinite(settings.maxRenderedMessages) ? settings.maxRenderedMessages : 5)
            .on("input change", function () {
                if (!isXiaobaixEnabled) return;
                const v = normalizeMaxRendered($(this).val());
                $(this).val(v);
                settings.maxRenderedMessages = v;
                saveSettingsDebounced();
                if (CHAT_SURFACE_MANAGED) syncTauriTavernEnabledState();
                else { try { shrinkRenderedWindowFull(); } catch (e) { console.warn({ source: import.meta.url, operation: "setupSettings" }, e); } }
            });

        $(document).off('click.xbreset', '#xiaobaix_reset_btn').on('click.xbreset', '#xiaobaix_reset_btn', observeAsyncCallback(async function (e) {
            e.preventDefault();
            e.stopPropagation();
            const MAP = {
                recorded: 'xiaobaix_recorded_enabled',
                immersive: 'xiaobaix_immersive_enabled',
                preview: 'xiaobaix_preview_enabled',
                scriptAssistant: 'xiaobaix_script_assistant',
                tasks: 'scheduled_tasks_enabled',
                templateEditor: 'xiaobaix_template_enabled',
                variablesPanel: 'xiaobaix_variables_panel_enabled',
                variablesCore: 'xiaobaix_variables_core_enabled',
                storySummary: 'xiaobaix_story_summary_enabled',
                storyOutline: 'xiaobaix_story_outline_enabled',
                tts: 'xiaobaix_tts_enabled',
                enaPlanner: 'xiaobaix_ena_planner_enabled'
            };
            const ON = ['tasks', 'variablesCore', 'storySummary', 'recorded'];
            const OFF = ['preview', 'immersive', 'variablesPanel', 'storyOutline', 'tts', 'enaPlanner'];
            function setChecked(id, val) {
                if (isTauriTavernControlLocked(id)) return;
                const el = document.getElementById(id);
                if (el) {
                    el.checked = !!val;
                    try { $(el).trigger('change'); } catch (caughtError) { console.warn({ source: import.meta.url, operation: "setChecked" }, caughtError); }
                }
            }
            ON.forEach(k => setChecked(MAP[k], true));
            OFF.forEach(k => setChecked(MAP[k], false));
            setChecked(MAP.templateEditor, createDefaultTemplateSettings().enabled);
            replyProgressSettingsView?.resetDefaults();
            const osToggle = document.getElementById('xiaobaix_os_enabled');
            if (osToggle) osToggle.disabled = true;
            try {
                await setXiaobaiOsFeatureEnabled(createDefaultXiaobaiOsSettings().enabled);
            } catch (error) {
                console.error('[LittleWhiteBox] 重置小白 OS 失败:', error);
                toastr.error(`重置小白 OS 失败：${error?.message || error}`);
            } finally {
                if (osToggle) {
                    osToggle.checked = settings.xiaobaiOs?.enabled === true;
                    osToggle.disabled = !isXiaobaixEnabled;
                }
            }
            const previousDrawProvider = settings.drawProvider;
            drawProviderTransitionGeneration++;
            settings.drawProvider = 'disabled';
            extension_settings[EXT_ID].drawProvider = 'disabled';
            $('#xiaobaix_draw_provider').val('disabled');
            await cleanupDrawProvider(previousDrawProvider);
            refreshChatMessageImages();
            notifyTavernDrawStatusChanged();
            syncFeatureActionButtons();
            syncTauriTavernEnabledState();
            setChecked('xiaobaix_use_blob', false);
            settings.wrapperIframe = true;
            settings.audio ||= {};
            settings.audio.enabled = true;
            try { saveSettingsDebounced(); } catch (e) { console.warn({ source: import.meta.url, operation: "setupSettings" }, e); }
        }, { source: import.meta.url, operation: "callback" }));
        lockTauriTavernChatSurfaceSettings();
    } catch (err) { console.warn({ source: import.meta.url, operation: "setupSettings" }, err); }
}

function setupDebugButtonInSettings() {
    try {
        if (document.getElementById('xiaobaix-debug-btn')) return;
        const enableCheckbox = document.getElementById('xiaobaix_enabled');
        if (!enableCheckbox) {
            setTimeout(setupDebugButtonInSettings, 800);
            return;
        }
        const row = enableCheckbox.closest('.flex-container') || enableCheckbox.parentElement;
        if (!row) return;
        const actionGroup = row;

        const btn = document.createElement('div');
        btn.id = 'xiaobaix-debug-btn';
        btn.className = 'menu_button menu_button_icon littlewhitebox-inline-action-button';
        btn.title = '切换调试监控';
        btn.tabIndex = 0;
        btn.innerHTML = '<span class="dbg-light"></span><span>监控</span>';

        const onActivate = async () => {
            try {
                const mod = await import('./modules/debug-panel/debug-panel.js');
                if (mod?.toggleDebugPanel) await mod.toggleDebugPanel();
            } catch (e) { console.warn({ source: import.meta.url, operation: "onActivate" }, e); }
        };
        btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); observeBackgroundTask(onActivate(), { source: import.meta.url, operation: "callback" }); });
        btn.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); observeBackgroundTask(onActivate(), { source: import.meta.url, operation: "callback" }); }
        });

        actionGroup.appendChild(btn);
    } catch (e) { console.warn({ source: import.meta.url, operation: "setupDebugButtonInSettings" }, e); }
}

function setupMenuTabs() {
    $(document).off('click.xiaobaixMenuTabs', '.menu-tab').on('click.xiaobaixMenuTabs', '.menu-tab', function () {
        const targetId = $(this).attr('data-target');
        $('.menu-tab').removeClass('active');
        $('.settings-section').hide();
        $(this).addClass('active');
        $('.' + targetId).show();
    });
    setTimeout(() => {
        $('.js-memory').show();
        $('.task, .instructions').hide();
        $('.menu-tab[data-target="js-memory"]').addClass('active');
        $('.menu-tab[data-target="task"], .menu-tab[data-target="instructions"]').removeClass('active');
    }, 300);
}

if (!CHAT_SURFACE_MANAGED) {
    window.processExistingMessages = processExistingMessages;
    window.renderHtmlInIframe = renderHtmlInIframe;
}
window.registerModuleCleanup = registerModuleCleanup;

jQuery(observeAsyncCallback(async () => {
    try {
        cleanupDeprecatedData();
        await xiaobaiOsSettingsReady;
        isXiaobaixEnabled = settings.enabled;
        window.isXiaobaixEnabled = isXiaobaixEnabled;

        if (!document.getElementById('xiaobaix-skeleton-style')) {
            const skelStyle = document.createElement('style');
            skelStyle.id = 'xiaobaix-skeleton-style';
            skelStyle.textContent = `.xiaobaix-iframe-wrapper{position:relative}`;
            document.head.appendChild(skelStyle);
        }

        const response = await fetch(`${extensionFolderPath}/style.css`);
        const styleElement = document.createElement('style');
        styleElement.textContent = await response.text();
        document.head.appendChild(styleElement);

        await setupSettings();
        observeBackgroundTask(watchCardLifecycle(window.SillyTavern.getContext(), (from, to) => syncAssistantWorkspaceDirectory(cardWorkspaceRoot(from), to ? cardWorkspaceRoot(to) : null)),
            { source: import.meta.url, operation: 'restoreCardWorkspace' });
        initPluginUpdate();
        setupMenuTabs();

        try { initControlAudio(); } catch (e) { console.warn({ source: import.meta.url, operation: "module" }, e); }

        if (isXiaobaixEnabled && !CHAT_SURFACE_MANAGED) {
            initRenderer();
        }

        try {
            await ensureHostBridge(HOST_BRIDGES.callGenerate);
        } catch (error) { reportBuildFailure(error); }

        try {
            await ensureHostBridge(HOST_BRIDGES.worldbook);
        } catch (error) { reportBuildFailure(error); }

        try {
            await ensureHostBridge(HOST_BRIDGES.context);
        } catch (error) { reportBuildFailure(error); }

        if (isXiaobaixEnabled) {
            try { initVarCommands(); } catch (e) { console.warn({ source: import.meta.url, operation: "module" }, e); }
            try { initVareventEditor(); } catch (e) { console.warn({ source: import.meta.url, operation: "module" }, e); }

            if (settings.tasks?.enabled) {
                try { await initTasks(); } catch (e) { console.error('[Tasks] Init failed:', e); }
            }

            const moduleInits = [
                { condition: !CHAT_SURFACE_MANAGED && settings.immersive?.enabled, init: initImmersiveMode },
                { condition: !CHAT_SURFACE_MANAGED && settings.templateEditor?.enabled, init: initTemplateEditor },
                { condition: settings.variablesPanel?.enabled, init: initVariablesPanel },
                { condition: settings.variablesCore?.enabled, init: initVariablesCore },
                { condition: settings.tts?.enabled, init: initTts },
                { condition: settings.enaPlanner?.enabled, init: initEnaPlanner },
                { condition: true, init: initEbook },
                { condition: true, init: initTavernSafely },
                { condition: true, init: initStreamingGeneration },
                { condition: !CHAT_SURFACE_MANAGED, init: initButtonCollapse }
            ];
            for (const { condition, init } of moduleInits) {
                if (condition) { observeBackgroundTask(init(), { source: import.meta.url, operation: init.name }); }
            }
            await initDrawFeatures();
            await initEnabledXiaobaiOs();

            if (settings.preview?.enabled || settings.recorded?.enabled) {
                setTimeout(initMessagePreview, 1500);
            }
        }

        setTimeout(setupMenuTabs, 500);

        setTimeout(() => {
            if (window.messagePreviewCleanup) {
                registerModuleCleanup('messagePreview', window.messagePreviewCleanup);
            }
        }, 2000);

        if (!CHAT_SURFACE_MANAGED) {
            setInterval(() => {
                if (isXiaobaixEnabled) processExistingMessages();
            }, 30000);
        }
    } catch (err) {
        console.error('[LittleWhiteBox] 初始化失败:', err);
    }
}, { source: import.meta.url, operation: "callback" }));

export { executeSlashCommand };

async function openAssistantPanel() {
    if (!isXiaobaixEnabled) return '';
    if (!window.xiaobaixAssistant?.open) await initAssistant();
    if (window.xiaobaixAssistant?.open) {
        window.xiaobaixAssistant.open();
    } else {
        toastr.warning('小白助手初始化失败');
    }
    return '';
}

SlashCommandParser.addCommandObject(SlashCommand.fromProps({
    name: 'xiaobaix',
    aliases: ['助手'],
    callback: openAssistantPanel,
    helpString: '打开小白助手面板',
}));
