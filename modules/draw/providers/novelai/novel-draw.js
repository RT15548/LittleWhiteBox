import { drawNotify } from '../../shared/draw-toast.js';
import { createVibeEncodingService } from './vibe-encoding.js';
import { projectGalleryPrompt } from '../../shared/gallery-prompt.js';
import { createIdentifier } from '../../../../shared/common/identifier.js';
import { clampVibeInfoExtracted, normalizeVibeEncodings, resolvePresetVibes } from './vibe.js';
import novelBackendTransport from './backend-transport-contract.cjs';
// novel-draw.js

// ═══════════════════════════════════════════════════════════════════════════
// 导入
// ═══════════════════════════════════════════════════════════════════════════

import { getContext } from "../../../../../../../extensions.js";
import { getRequestHeaders, syncMesToSwipe } from "../../../../../../../../script.js";
import { extensionFolderPath } from "../../../../core/constants.js";
import { exportGalleryZipPart } from '../../shared/gallery-batch.js';
import { GALLERY_JPEG_COPY } from '../../shared/gallery-image-codec.js';
import { DRAW_LAYERS } from '../../shared/draw-visuals.js';
import { bindImageCardEvents } from '../../shared/image-card-events.js';
import {
    applyContinuityEdits,
    buildContinuityBlockForRequest,
    DEFAULT_MAX_ENTRIES,
    DEFAULT_MAX_FLOORS,
    buildContinuityEntries,
    buildContinuityMemoryView,
    createContinuityNameResolver,
    getContinuityEditAnchor,
    normalizeContinuityEdits,
    normalizeContinuityLimits,
    stripEmptyCostumeText,
    updateContinuityEdits,
} from '../../shared/character-continuity.js';
import { expandCharacterForms, normalizeForms } from '../../shared/character-forms.js';
import { isGenericCharacterName as isGenericCharName } from '../../shared/generic-char-name.js';
import { SERVER_PLUGIN_BASE, SERVER_PLUGIN_VERSION } from '../../../../shared/server-plugin/identity.js';
import { drawingRuntimeHeaders, DRAWING_RUNTIME_ABI } from '../../shared/drawing-runtime-client.js';
import { SERVER_PLUGIN_COPY } from '../../../../shared/server-plugin/copy.js';
import { DRAW_BACKEND_COPY, createDrawBackendStatusCopy } from '../../shared/draw-backend-copy.js';
import { createModuleEvents, event_types } from "../../../../core/event-manager.js";
import { NovelDrawStorage } from "../../../../core/server-storage.js";
import characterReferenceContract from './character-reference-contract.cjs';
import { CHARACTER_REFERENCE_COPY, encodeReferenceBytes, loadCharacterReference } from './character-reference-files.js';
import { holdNovelReferenceFiles, queueNovelReferenceCleanup, cancelNovelReferenceCleanup } from './character-reference-lifecycle.js';
import { prepareNovelReferenceBackend } from './character-reference-backend.js';
import { initAfterAiGate, notifyAfterAiHint, registerAfterAiHandler } from "../../../../core/after-ai-gate.js";
import {
    openDB,
    storePreview,
    getPreview,
    getPreviewsBySlot,
    getDisplayPreviewForSlot,
    storeFailedPlaceholder,
    setSlotSelection,
    updatePreviewSavedUrl,
    captureGalleryDeletion,
    deleteGallerySelection,
    getCacheStats,
    clearExpiredCache,
    clearAllCache,
    getGalleryOverview,
    getCharacterSlotsPage,
    getSlotVersions,
    openGallery,
    closeGallery,
    destroyGalleryCache,
    getPreviewDisplayUrl,
    getBase64ImagePayload,
    preloadPreviewDisplayUrl,
    warmSlotPreviewNeighbors,
    getThumbnailCandidates,
    getRecentEasterEggTitles,
} from "../../shared/gallery-cache.js";
import { getContinuityImageRecords } from '../../shared/draw-common.js';
import { ScenePlannerError, generateAndParseScenePlan, prepareScenePlannerInput } from "../../shared/scene-planner.js";
import { classifyScenePlannerErrorForUi } from "../../shared/scene-planner-error-ui.js";
import {
    loadSharedDrawSettings,
    getSharedDrawSettings,
    updateSharedDrawSettingsPersistent,
    normalizeSharedCacheDays,
    normalizeImageTitleMode,
    mergeNovelDrawProviderSettingsIntoStorageRoot,
    updateDrawSettingsRootPersistent,
} from "../../shared/draw-settings.js";
import { normalizeMaxImagesOverride, resolveEffectiveMaxImages } from "../../shared/max-images-override.js";
import { getDrawAgentDiagnosticHistory } from "../../shared/draw-agent.js";
import {
    applyGroupPresetForCurrentChat,
    getActiveCharacterAvatars,
    listHostCharacters,
    onGroupPresetApplied,
    onGroupPresetContextChanged,
    saveGroupPresets,
} from "../../shared/character-group-presets-runtime.js";
import { attachDrawAgentSettingsSurface } from "../../shared/agent-settings-surface.js";
import { createSerialImageRequestQueue } from "../../shared/serial-image-request-queue.js";
import { runSequentialImageBatch } from '../../shared/sequential-image-batch.js';
import { characterLibraryFromSettings, selectEnabledCharacters } from "../../shared/character-library.js";
import { markNewGroupsOff, restoreGroupPresetReferences } from "../../shared/character-group-presets.js";
import {
    findApiPreset,
    pickApiConfig,
    syncActiveApiPreset,
} from "../../shared/api-presets.js";
import { API_PRESET_COPY } from '../../shared/api-presets-copy.js';
import { normalizeMessageFilterRules } from '../../shared/message-filter-rules.js';
import { NOVEL_API_FIELDS, NOVEL_API_PRESET_OPTIONS, normalizeNovelApiConfig, normalizeNovelApiPresets } from './novel-api-config.js';
import { createQuickTestSession, QUICK_TEST_SLOT_ID as TEST_SLOT_ID, QUICK_TEST_PAGE_SIZE, QUICK_TEST_COPY } from './quick-test-session.js';
import { getSlotPreviewPage } from '../../shared/gallery-cache.js';
import { resolveImageTaskOrientations } from '../../shared/image-orientation.js';
import { detectPresentCharacters } from "../../shared/present-characters.js";
import { normalizeNamedTagList } from "../../shared/named-tag-items.js";
import { joinTags } from "../../shared/character-prompts.js";
import { resolveAutoLearnCharacter } from "./novel-character-learning.js";
import {
    mergeAutoLearnOps,
    snapshotAutoLearnFields,
    buildAutoLearnCreateOp,
    buildAutoLearnUpdateOp,
} from "../../shared/auto-learn-merge.js";
import {
    NovelImageResponseError,
    extractImageFromResponse,
    formatImageBase64,
    readImageResponse,
} from "./novel-image-response.js";
import {
    buildNovelAIConnectionProbe,
    isNovelImageBackendJobEnabled,
    resolveNovelImageTransport,
    resolveNovelAIBackendImageApi,
    resolveNovelAIEncodeVibeApi,
    snapshotNovelRequestConfig,
} from "./novel-request-config.js";
import {
    loadTagGuide,
    loadPromptTemplates,
    DEFAULT_PROMPT_CONFIG,
    PROMPT_TEMPLATE_VERSION,
    getEffectiveNovelModelGuide,
    getNovelPlannerProfile,
    getLoadedTagGuideById,
    getPromptChainPreview,
    normalizeNovelPromptGuideOverrides,
} from "./novel-prompts.js";
import { parseNovelPromptPresetImport } from "./novel-prompt-import.js";
import { layoutForStorage, normalizeLayout } from "../../shared/scene-planner-layout.js";
import { collectToolBlocks } from "../../shared/custom-tools.js";
import { createSandboxToolHost } from "../../shared/custom-tool-sandbox.js";
import { createScenePlannerDefaultPresets, isPovPromptPreset, SCENE_PLANNER_PRESET_INSTALL_NOTICE } from "../../shared/scene-planner-presets.js";
import {
    getNovelModelCapability,
    getNovelModelCapabilitiesForUi,
    isNovelV5Model,
    NOVEL_PROMPT_GUIDES,
} from "./novel-model-capabilities.js";
import { NovelV5RequestError, V5_QUALITY_IDS, V5_UC_IDS } from "./novel-v5-request.js";
import { compile as compileNovelScenePlan, compileNovelImageRequest, getNovelVibeNames, getPotentialNovelReferenceFiles, getSelectedNovelReferenceFiles } from "./compiler.js";
import { readNovelV5ErrorText, readNovelV5FinalImage, NovelV5StreamError } from "./novel-v5-stream.js";
import { isNovelFixedDrawSize } from '../../shared/draw-size.js';
import { validateDrawInput } from '../../shared/public-api.js';
import { imageBlob } from '../../shared/image-collection.js';
import { runPublicImageJob } from '../../shared/public-image-job.js';
import { MediaApiError } from '../../../../shared/media-api.js';
import { decodeNovelBackendJobResult } from "./novel-backend-job-result.js";
import {
    createImageBackendJobMonitorRegistry,
    createImageBackendJobsClient,
    hasImageBackendJobsCapability,
    IMAGE_JOBS_UNAVAILABLE_MESSAGE,
    ImageBackendJobsError,
    reportImageBackendJobState,
} from "../../shared/backend-image-jobs.js";
import { submitRecoverableImageJob } from "../../shared/recoverable-image-jobs.js";
import { submitProviderDrawRun } from "../../shared/draw-run-browser.js";
import { cancelFloorDrawWork, captureDrawCancellationTarget } from "../../shared/draw-run-controls.js";
import { migrateLegacyNovelPromptSettings } from "./novel-prompt-migration.js";
import { WorldbookProcessor } from "../../shared/worldbook-processor.js";
import {
    openCloudPresetsModal,
    downloadPresetAsFile,
    parsePresetData,
    destroyCloudPresets,
    setVibeLibraryProvider,
} from "./cloud-presets.js";
import { postToIframe, isTrustedMessage } from "../../../../core/iframe-messaging.js";

// 导出云端预设时从宿主取全局 Vibe 库（被勾选项/整组会内联进分享文件）
setVibeLibraryProvider(() => {
    const settings = getRuntimeSettings();
    return settings.vibeLibrary || null;
});
import {
    loadLocalDanbooruDB,
    unloadLocalDanbooruDB,
    searchLocalDanbooru,
    isDanbooruDBLoaded,
} from "../../shared/danbooru-local-db.js";
import {
    clearDrawSavedEntry,
    syncDrawSavedFromPreview,
    startSharedDrawPreviewRuntime,
    stopSharedDrawPreviewRuntime,
    renderAllDrawPreviews,
    renderPreviewsForMessage as renderSharedPreviewsForMessage,
    buildDrawSlotSelector,
    toScenePlannerProgress,
    isMessageBeingEdited,
    DEFAULT_MESSAGE_FILTER_RULES,
    buildImageHtml,
    ensureDrawImageStyles,
    showDrawTagEditor,
    appendTagEditGroup,
    syncImageTitleElements,
    syncCollapseTitleWidths,
    invalidateDrawPreviews,
} from "../../shared/draw-common.js";
import * as drawCommonModule from "../../shared/draw-common.js";
// 注入标题模式读取：渲染时按共享设置决定 overlay/collapse/none。
// namespace + 存在性守卫，兼容测试环境对 draw-common 的精简 mock。
if (typeof drawCommonModule.setImageTitleSettingsProvider === 'function') {
    drawCommonModule.setImageTitleSettingsProvider(() => getSharedDrawSettings());
}
import { IMAGE_SAVE_BUTTON_HTML, IMAGE_SAVING_INDICATOR_HTML } from '../../shared/image-save-ui.js';
import { openImageFolder, saveImageToServer } from '../../shared/image-save.js';
import { IMAGE_SAVE_COPY, setAutoSaveImages } from '../../shared/image-save-core.js';
import { autoSaveDeliveredImage, imageFilePrefix } from '../../shared/image-autosave.js';
import { replaceSceneSlotElements } from "../../shared/scene-slot-dom.js";
import { createSceneSource, normalizeMessageSceneSourceText } from "../../shared/scene-source.js";
import { createDrawImageSlotRegex, stripDrawImageSlots } from "../../shared/image-marker-syntax.js";
import { ScenePlacementError, bindScenePlanSource, assertSceneSourceUnchanged } from "../../shared/scene-placement.js";
import { retryScenePlanning } from "../../shared/planner-retry.js";
import { pickNeighborAfterRemoval, reorderPresetsByIds } from "../../shared/preset-order.js";
import { submitPreparedChatImages, registerPreparedImageProvider } from "../../shared/prepared-chat-images.js";
import { EASTER_EGG_TASK_KIND } from "../../shared/scene-plan-contract.js";
import { prepareImageInput } from '../../shared/prepared-image-input.js';
import { acquireFloorImageJob, getFloorImageJob, getFloorImageJobs, getFloorImagePhase, getFloorImageState, releaseFloorImageJob, observeFloorImageJob, failFloorImageJob, clearFloorImageJobs, resolveFloorImageJobTarget, rebaseFloorImageJobsAfterSwipeDeletion } from '../../shared/floor-image-job.js';
import { createImageRequestAttempt, imageHttpFailure, withImageRequestOutcome, ImageRequestOutcome } from '../../shared/image-request-outcome.js';
import { requestNovelImageWithRetry } from './novel-request-retry.js';
import { createImageCardRedrawProvider } from "../../shared/image-card-redraw-provider.js";
import { deleteImageFromCard, redrawImageCard, removeChatImageSlot, removeFloorFailedImageCards, restoreImageCard, retryFloorFailedImageCards } from "../../shared/image-card-actions.js";
import { toggleImageCardControls } from '../../shared/image-card-controls.js';
import { withDrawActionFeedback } from "../../shared/draw-action-feedback.js";
import { getCharacterTagEditGroups, persistCardTagEdits, readCardTagEditor } from "../../shared/card-tag-editor.js";
import { getCurrentUserHandle } from "../../../../../../../user.js";
import { hasPreviewImage, DRAW_SLOT_COPY } from "../../shared/image-record.js";
import { installHostPanelEscape } from "../../shared/panel-escape.js";
import { observeAsyncCallback, observeBackgroundTask } from '../../../../shared/common/async-errors.js';

const handleDelegatedClickEvent = observeAsyncCallback(handleDelegatedClick, { source: import.meta.url, operation: "handleDelegatedClick" });
const handleFrameMessageEvent = observeAsyncCallback(handleFrameMessage, { source: import.meta.url, operation: "handleFrameMessage" });

// ═══════════════════════════════════════════════════════════════════════════
// 常量
// ═══════════════════════════════════════════════════════════════════════════

const MODULE_KEY = 'novelDraw';
const DRAW_RUN_PROVIDER = 'novelai';
const SERVER_FILE_KEY = 'settings';
const HTML_PATH = `${extensionFolderPath}/modules/draw/providers/novelai/novel-draw.html`;
// Provider requests share the unified server plugin installation.
const NAI_BACKEND_BASE = SERVER_PLUGIN_BASE;
const NAI_BACKEND_GENERATE = `${NAI_BACKEND_BASE}/v1/generate-image`;
const NAI_BACKEND_GENERATE_V2 = `${NAI_BACKEND_BASE}${novelBackendTransport.path}`;
const NAI_BACKEND_GENERATE_STREAM = `${NAI_BACKEND_BASE}/v1/generate-image-stream`;
const NAI_BACKEND_TEST = `${NAI_BACKEND_BASE}/v1/test`;
const NAI_BACKEND_TEST_V2 = `${NAI_BACKEND_BASE}/v2/test`;
const NAI_BACKEND_STATUS = `${NAI_BACKEND_BASE}/status`;
const NAI_BACKEND_MIN_VERSION = SERVER_PLUGIN_VERSION;
const NAI_BACKEND_STATUS_TIMEOUT = 5000;
const NAI_BACKEND_STATUS_ATTEMPTS = 2;
const NAI_BACKEND_STATUS_RETRY_DELAY_MS = 1000;
const CONFIG_VERSION = 8;

function isVersionAtLeast(version, minimum) {
    const parse = value => String(value || '').split('.').map(part => Number.parseInt(part, 10) || 0);
    const current = parse(version);
    const required = parse(minimum);
    for (let index = 0; index < Math.max(current.length, required.length); index++) {
        if ((current[index] || 0) !== (required[index] || 0)) {
            return (current[index] || 0) > (required[index] || 0);
        }
    }
    return true;
}

async function fetchBackendPluginStatus(signal) {
    if (signal?.aborted) {
        const error = new Error('The operation was aborted');
        error.name = 'AbortError';
        throw error;
    }
    const controller = new AbortController();
    const forwardAbort = () => controller.abort();
    const timeoutId = setTimeout(() => controller.abort(), NAI_BACKEND_STATUS_TIMEOUT);
    signal?.addEventListener('abort', forwardAbort, { once: true });
    try {
        const res = await fetch(NAI_BACKEND_STATUS, {
            method: 'GET',
            headers: getRequestHeaders(),
            signal: controller.signal,
        });
        if (res.status === 404) return { ready: false, reason: 'not_installed' };
        if (!res.ok) return { ready: false, reason: `http_${res.status}` };
        const data = await res.json().catch(() => null);
        if (data && data.ok === true) {
            const version = String(data.version || '');
            if (!isVersionAtLeast(version, NAI_BACKEND_MIN_VERSION)) {
                return { ready: false, version, reason: 'outdated', minimumVersion: NAI_BACKEND_MIN_VERSION };
            }
            return {
                ready: true,
                version,
                runtimeHostAbi: data.runtimeHostAbi,
                capabilities: Array.isArray(data.capabilities) ? data.capabilities.map(String) : [],
            };
        }
        return { ready: false, reason: 'bad_response' };
    } catch (e) {
        if (signal?.aborted) throw e;
        return { ready: false, reason: 'unreachable' };
    } finally {
        clearTimeout(timeoutId);
        signal?.removeEventListener('abort', forwardAbort);
    }
}

// 探测后端 server plugin 是否已安装并就绪。短暂故障重试，调用方取消则立即退出。
function waitBeforeStatusRetry(signal, duration) {
    return new Promise((resolve) => {
        const finish = () => {
            clearTimeout(timer);
            signal?.removeEventListener('abort', finish);
            resolve();
        };
        const timer = setTimeout(finish, duration);
        signal?.addEventListener('abort', finish, { once: true });
        if (signal?.aborted) finish();
    });
}

async function checkBackendPluginStatus({ signal } = {}) {
    let status;
    for (let attempt = 0; attempt < NAI_BACKEND_STATUS_ATTEMPTS; attempt++) {
        if (attempt > 0) await waitBeforeStatusRetry(signal, NAI_BACKEND_STATUS_RETRY_DELAY_MS);
        status = await fetchBackendPluginStatus(signal);
        const transient = status.reason === 'unreachable' || /^http_5\d\d$/.test(status.reason);
        if (!transient) return status;
    }
    return status;
}

function holdNovelPlanningReferences(settings, preset, cast) {
    const knownCharacters = selectEnabledCharacters(characterLibraryFromSettings(settings));
    return holdNovelReferenceFiles(getCurrentUserHandle(), getPotentialNovelReferenceFiles(cast, {
        knownCharacters, params: preset?.params,
        vibeReferences: resolvePresetVibes(preset, settings.vibeLibrary).references,
        preferCharacterReference: preset?.vibe?.preferCharacterReference,
    }));
}

async function assertDrawingRuntimeHost(signal) {
    const status = await checkBackendPluginStatus({ signal });
    if (!status.ready) {
        const reason = status.reason === 'not_installed'
            ? '未安装'
            : status.reason === 'outdated'
                ? `版本过旧（当前 v${status.version || '未知'}）`
                : '未就绪';
        throw new NovelDrawError(
            `绘图后端插件${reason}。${SERVER_PLUGIN_COPY.install}`,
            ErrorType.NETWORK,
        );
    }
    if (status.runtimeHostAbi !== DRAWING_RUNTIME_ABI) {
        throw new NovelDrawError(
            `请完成这一次后台升级，以后绘图功能随扩展更新。${SERVER_PLUGIN_COPY.update}`,
            ErrorType.NETWORK,
        );
    }
    return status;
}

const MAX_SEED = 0xFFFFFFFF;
const PLACEHOLDER_REGEX = createDrawImageSlotRegex();

const events = createModuleEvents(MODULE_KEY);

const ImageState = { PREVIEW: 'preview', SAVING: 'saving', SAVED: 'saved', REFRESHING: 'refreshing', FAILED: 'failed' };

const ErrorType = {
    INPUT: { code: 'input', label: '正文输入', desc: '正文没有可用的配图内容' },
    NETWORK: { code: 'network', label: '网络', desc: '连接超时或网络不稳定' },
    AUTH: { code: 'auth', label: '认证', desc: 'API Key 无效或过期' },
    QUOTA: { code: 'quota', label: '额度', desc: 'Anlas 点数不足' },
    BUSY: { code: 'busy', label: '繁忙', desc: '当前并发繁忙，请稍后重试' },
    PARSE: { code: 'parse', label: '解析失败', desc: 'LLM 输出未解析为图片任务' },
    LLM: { code: 'llm', label: 'LLM失败', desc: '场景分析失败' },
    LLM_EMPTY: { code: 'llm_empty', label: '空回', desc: 'LLM 未返回内容' },
    TIMEOUT: { code: 'timeout', label: '超时', desc: '请求超时' },
    AGENT_CONFIG: { code: 'agent_config', label: 'Agent 配置', desc: '共享 Agent 主预设不可用' },
    PROMPT_EXPANSION: { code: 'prompt_expansion', label: 'Prompt 展开', desc: 'Prompt 宏展开失败，请检查提示词中的变量宏' },
    TOOL_PROTOCOL: { code: 'tool_protocol', label: 'Tool 协议', desc: '模型没有按要求调用场景规划 Tool' },
    SCENE_SCHEMA: { code: 'scene_schema', label: '计划校验', desc: '模型提交的场景计划不符合契约' },
    PROVIDER: { code: 'provider', label: 'Provider', desc: '模型 Provider 请求失败' },
    REQUEST_CONFIG: { code: 'request_config', label: '生图参数', desc: 'NovelAI 请求参数无效' },
    SCENE_PLACEMENT: { code: 'scene_placement', label: '插图位置', desc: '正文位置已变化，未写入图片' },
    ABORTED: { code: 'aborted', label: '已取消', desc: '请求已取消' },
    UNKNOWN: { code: 'unknown', label: '错误', desc: '未知错误' },
};

const DEFAULT_PARAMS_PRESET = {
    id: '', name: '默认 (V4.5 Full)',
    positivePrefix: 'best quality, amazing quality, very aesthetic, absurdres,',
    negativePrefix: 'lowres, bad anatomy, bad hands, missing fingers, extra digits, fewer digits, cropped, worst quality, low quality, normal quality, jpeg artifacts, signature, watermark, username, blurry',
    maxImages: 2,
    maxCharactersPerImage: 0,
    params: {
        model: 'nai-diffusion-4-5-full', sampler: 'k_euler_ancestral', scheduler: 'karras',
        steps: 28, scale: 6, width: 1216, height: 832, seed: -1,
        qualityToggle: true, autoSmea: false, ucPreset: 0, cfg_rescale: 0,
        variety_boost: false, sm: false, sm_dyn: false, decrisper: false,
    },
};

const DEFAULT_PARAMS_PRESET_2 = {
    id: '', name: '3D 风格 (V4.5 Full)',
    positivePrefix: '3::3D::artist :ningen_mame,:meion, artist:nixeu, year 2025, artist:cc_lin, artist:kuroida, artist:mame_(hyeon5117), artist:nihnfinite8, artist:laevan, 4k, 10::best quality, absurdres, very aesthetic, detailed, masterpiece::,',
    negativePrefix: 'easynegative, bad, bad anatomy, bad composition, bad feet, bad hands, blurry, cropped, deformed, digit, error, extra digit, extra limb, extra missing fingers, fewer digits, imperfect eyes, inaccurate eyes, inaccurate limb, jpeg artifacts, low quality, lowres, negative_hand, missing limbs, normal quality, painting by bad-artist, signature, skewed eyes, text, ugly, ugly body, unnatural body, unnatural face, username, watermark, worst quality, missing fingers',
    maxImages: 2,
    maxCharactersPerImage: 0,
    params: {
        model: 'nai-diffusion-4-5-full', sampler: 'k_euler_ancestral', scheduler: 'karras',
        steps: 28, scale: 6, width: 1216, height: 832, seed: -1,
        qualityToggle: true, autoSmea: false, ucPreset: 0, cfg_rescale: 0,
        variety_boost: false, sm: false, sm_dyn: false, decrisper: false,
    },
};

const DEFAULT_SETTINGS = {
    configVersion: CONFIG_VERSION,
    updatedAt: 0,
    mode: 'manual',
    ...normalizeNovelApiConfig(),
    apiPresets: [],
    activeApiPresetId: null,
    selectedParamsPresetId: null,
    paramsPresets: [],
    vibeLibrary: { singles: [], groups: [] },
    useWorldInfo: false,    
    characterTags: [],
    autoLearnCharacters: false,
    autoLearnMode: 'new_only',
    autoLearnGroupId: '',
    overrideSize: 'default',
    overrideMaxImages: null,
    showFloorButton: true,
    showFloatingButton: false,
    advancedMode: true,
    promptPresets: [],
    selectedPromptPresetId: null,
    worldbooks: { enabled: false, uploadedBooks: [], keywordFilterMode: 'auto' },
    danbooruLocalDB: false,
    messageFilterRules: [],
    continuityEnabled: true,
    continuityMaxFloors: DEFAULT_MAX_FLOORS,
    continuityMaxEntries: DEFAULT_MAX_ENTRIES,
};

// ═══════════════════════════════════════════════════════════════════════════
// 状态
// ═══════════════════════════════════════════════════════════════════════════

let autoBusy = false;
let overlayCreated = false;
let frameReady = false;
let galleryExportAbort = null;
let jsZipLoaded = false;
let messagePackDecoderPromise = null;
let moduleInitialized = false;
let moduleLifecycleGeneration = 0;
let touchState = null;
let settingsCache = null;
let settingsLoaded = false;
let generationJobs = new Map();
const generationJobSignals = new WeakMap();
const backendJobMonitors = createImageBackendJobMonitorRegistry({ active: false });
const novelImageRequestQueue = createSerialImageRequestQueue({
    createAbortError: () => new NovelDrawError('已取消', ErrorType.ABORTED),
    getCooldownMs: () => getNovelImageRequestDelay(),
});
const imageBackendJobsClient = createImageBackendJobsClient({ getHeaders: getRequestHeaders, getOwner: getCurrentUserHandle });
let ensureNovelDrawPanelRef = null;
let overlayResizeHandler = null;
let hostEscapeDispose = null; // 宿主页面里的 Esc 监听（shared/panel-escape.js），随面板创建 / 关闭
let afterAiGateDispose = null;
let agentSettingsSurface = null;

// ═══════════════════════════════════════════════════════════════════════════
// 样式
// ═══════════════════════════════════════════════════════════════════════════

function ensureStyles() {
    ensureDrawImageStyles();
    if (document.getElementById('xiaobaix-novel-draw-style')) return;
    const style = document.createElement('style');
    style.id = 'xiaobaix-novel-draw-style';
    style.textContent = `
#xiaobaix-novel-draw-overlay .nd-backdrop{position:absolute;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.7)}
#xiaobaix-novel-draw-overlay .nd-frame-wrap{position:absolute;z-index:1}
#xiaobaix-novel-draw-iframe{width:100%;height:100%;border:none;background:#0d1117}
@media(min-width:769px){#xiaobaix-novel-draw-overlay .nd-frame-wrap{top:12px;left:12px;right:12px;bottom:12px}#xiaobaix-novel-draw-iframe{border-radius:12px}}
@media(max-width:768px){#xiaobaix-novel-draw-overlay .nd-frame-wrap{top:0;left:0;right:0;bottom:0}#xiaobaix-novel-draw-iframe{border-radius:0}}
`;
    document.head.appendChild(style);
}

function syncOverlayHeight() {
    const overlay = document.getElementById('xiaobaix-novel-draw-overlay');
    if (!overlay) return;
    overlay.style.height = `${window.innerHeight}px`;
    syncOverlayFrameLayout();
}

function syncOverlayFrameLayout() {
    const frameWrap = document.querySelector('#xiaobaix-novel-draw-overlay .nd-frame-wrap');
    if (!frameWrap) return;
    const inset = window.matchMedia?.('(max-width: 768px)')?.matches ? 0 : 12;
    frameWrap.style.top = `${inset}px`;
    frameWrap.style.left = `${inset}px`;
    frameWrap.style.right = `${inset}px`;
    frameWrap.style.bottom = `${inset}px`;
}

// ═══════════════════════════════════════════════════════════════════════════
// 工具函数
// ═══════════════════════════════════════════════════════════════════════════

function createPlaceholder(slotId) { return `[image:${slotId}]`; }


async function clearNovelDrawSavedEntry(messageId, slotId) {
    return clearDrawSavedEntry(messageId, slotId);
}

async function syncNovelDrawSavedFromPreview(messageId, preview, overrides = {}) {
    return syncDrawSavedFromPreview(messageId, preview, overrides);
}

function extractSlotIds(mes) {
    const ids = new Set();
    if (!mes) return ids;
    let match;
    const regex = new RegExp(PLACEHOLDER_REGEX.source, 'gi');
    while ((match = regex.exec(mes)) !== null) ids.add(match[1]);
    return ids;
}

function isModuleEnabled() { return moduleInitialized; }

function generateSlotId() { return `slot-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`; }

function generateImgId() { return `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`; }

function escapeHtml(str) { return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

function getChatCharacterName() {
    const ctx = getContext();
    if (ctx.groupId) return String(ctx.groups?.[ctx.groupId]?.id ?? 'group');
    return String(ctx.characters?.[ctx.characterId]?.name || 'character');
}

function findLastAIMessageId() {
    const ctx = getContext();
    const chat = ctx.chat || [];
    let id = chat.length - 1;
    while (id >= 0 && chat[id]?.is_user) id--;
    return id;
}

function randomDelay(min, max) {
    const configuredMin = Number(min);
    const configuredMax = Number(max);
    const safeMin = Number.isFinite(configuredMin) && configuredMin > 0
        ? configuredMin
        : DEFAULT_SETTINGS.requestDelay.min;
    const safeMax = Number.isFinite(configuredMax) && configuredMax > 0
        ? configuredMax
        : DEFAULT_SETTINGS.requestDelay.max;
    const lower = Math.min(safeMin, safeMax);
    const upper = Math.max(safeMin, safeMax);
    return lower + Math.random() * (upper - lower);
}

function getNovelImageRequestDelay() {
    const requestDelay = getSettings().requestDelay;
    return randomDelay(requestDelay?.min, requestDelay?.max);
}



function getMesTextElement(messageId) {
    if (!Number.isFinite(messageId)) return null;
    return document.querySelector(`#chat .mes[mesid="${messageId}"] .mes_text`);
}

function insertPreviewBatchIntoRenderedMessage({ messageId, patches }) {
    const mesTextEl = getMesTextElement(messageId);
    if (!mesTextEl || !Array.isArray(patches) || patches.length === 0) return false;

    const insertedSlotIds = replaceSceneSlotElements(mesTextEl, patches, {
        shouldReplaceExisting: element => element.dataset.state === 'pending',
    });
    let inserted = insertedSlotIds.size > 0;

    patches.forEach(patch => {
        if (!patch?.slotId || !patch?.html || insertedSlotIds.has(patch.slotId)) return;
        if (mesTextEl.querySelector(buildDrawSlotSelector(patch.slotId))) {
            inserted = true;
        }
    });

    if (inserted) syncCollapseTitleWidths(mesTextEl);
    return inserted;
}

function insertPreviewIntoRenderedMessage({ messageId, slotId, html }) {
    return insertPreviewBatchIntoRenderedMessage({
        messageId,
        patches: [{ slotId, html }],
    });

}

// ═══════════════════════════════════════════════════════════════════════════
// 中止控制
// ═══════════════════════════════════════════════════════════════════════════

// 中止分两种，绝不能混为一谈：
// - reason 'user'：用户明确取消图片任务。文字停止键和 Escape 不绑定图片取消；只有这一种才允许把取消
//   传导到后端，删掉一个已经付过钱的任务。
// - 其它 reason：模块卸载、聊天切换这类生命周期中止。前端必须停手，但后端任务要留着，
//   靠恢复记录在下次打开时接回——否则「重载一次扩展」就等于烧掉一批图。
function abortGeneration(messageId = null, { reason = 'user', target = captureDrawCancellationTarget(messageId) } = {}) {
    const jobs = messageId !== null && messageId !== undefined
        ? getFloorImageJobs(generationJobs, getContext(), messageId, target)
        : [...generationJobs.values()];
    if (reason === 'user') return cancelFloorDrawWork(messageId, { target, jobs });
    for (const job of jobs) {
        job.abortReason ||= reason;
        job.controller.abort();
    }
    return jobs.length > 0;
}

function isGenerating(messageId = null) {
    if (messageId !== null && messageId !== undefined) {
        const job = getFloorImageJob(generationJobs, getContext(), messageId);
        return Boolean(job);
    }
    return autoBusy || generationJobs.size > 0;
}

export function getGenerationPhase(messageId) {
    const job = getFloorImageJob(generationJobs, getContext(), messageId);
    return getFloorImagePhase(job);
}

export function getGenerationState(messageId) {
    return getFloorImageState(generationJobs, getContext(), messageId);
}

function hasGenerationJob(messageId) {
    return isGenerating(messageId);
}

function createGenerationJob(messageId, options) {
    const job = acquireFloorImageJob(generationJobs, getContext(), messageId, () => ({
        phase: 'starting',
        messageId,
        controller: new AbortController(),
        backendCancel: new AbortController(),
        abortReason: null,
        createdAt: Date.now(),
    }), options);
    generationJobSignals.set(job.controller.signal, job);
    return job;
}

function releaseGenerationJob(job) {
    releaseFloorImageJob(generationJobs, job);
}

function enqueueImageRequest(run, options = {}) {
    return novelImageRequestQueue.enqueue(run, options);
}

// ═══════════════════════════════════════════════════════════════════════════
// 错误处理
// ═══════════════════════════════════════════════════════════════════════════

class NovelDrawError extends Error {
    constructor(message, errorType = ErrorType.UNKNOWN) {
        super(message);
        this.name = 'NovelDrawError';
        this.errorType = errorType;
    }
}

function classifyLlmError(e) {
    return classifyScenePlannerErrorForUi(e, ErrorType);
}

function classifyError(e) {
    if (e instanceof ScenePlannerError) return classifyLlmError(e);
    if (e instanceof ScenePlacementError) {
        return { ...ErrorType.SCENE_PLACEMENT, desc: e.message || ErrorType.SCENE_PLACEMENT.desc };
    }
    if (e instanceof NovelDrawError && e.errorType) {
        return { ...e.errorType, desc: e.message || e.errorType.desc };
    }
    const msg = (e?.message || '').toLowerCase();
    if (msg.includes('network') || msg.includes('fetch') || msg.includes('failed to fetch')) return ErrorType.NETWORK;
    if (msg.includes('401') || msg.includes('key') || msg.includes('auth')) return ErrorType.AUTH;
    if (msg.includes('429') || msg.includes('too many requests') || msg.includes('rate limit') || msg.includes('请求频繁') || msg.includes('busy')) return ErrorType.BUSY;
    if (msg.includes('402') || msg.includes('anlas') || msg.includes('quota')) return ErrorType.QUOTA;
    if (msg.includes('timeout') || msg.includes('abort')) return ErrorType.TIMEOUT;
    if (msg.includes('输出为空') || msg.includes('empty_output') || msg.includes('未返回内容')) return ErrorType.LLM_EMPTY;
    if (msg.includes('parse') || msg.includes('json')) return ErrorType.PARSE;
    if (msg.includes('无法解析') || msg.includes('未解析到图片任务')) return ErrorType.PARSE;
    if (msg.includes('llm') || msg.includes('xbgenraw')) return ErrorType.LLM;
    return { ...ErrorType.UNKNOWN, desc: e?.message || '未知错误' };
}

function parseApiError(status, text, fallbackType = ErrorType.UNKNOWN) {
    return imageHttpFailure(describeApiError(status, text, fallbackType), status);
}

function backendTransportError(status, text, fallbackType) {
    const error = parseApiError(status, text, fallbackType);
    return status === 429 ? withImageRequestOutcome(error, ImageRequestOutcome.UNKNOWN) : error;
}

function describeApiError(status, text, fallbackType) {
    switch (status) {
        case 401: return new NovelDrawError('API Key 无效', ErrorType.AUTH);
        case 402: return new NovelDrawError('Anlas 不足', ErrorType.QUOTA);
        case 408:
        case 504: return new NovelDrawError('请求超时', ErrorType.TIMEOUT);
        case 429: return new NovelDrawError('当前并发繁忙，请稍后重试', ErrorType.BUSY);
        case 500: return new NovelDrawError('图片请求失败（HTTP 500）：服务器处理请求时发生内部错误。', ErrorType.UNKNOWN);
        case 502: return new NovelDrawError('图片请求失败（HTTP 502）：负责转发请求的网关或代理，从上游服务器收到无效响应。', ErrorType.UNKNOWN);
        case 503: return new NovelDrawError('图片请求失败（HTTP 503）：服务器暂时无法处理请求，可能正在维护或负载过高。', ErrorType.UNKNOWN);
        default: return new NovelDrawError(`失败: ${text || status}`, fallbackType);
    }
}

function handleFetchError(e) {
    const normalized = normalizeFetchError(e);
    if (e.imageRequestOutcome) normalized.imageRequestOutcome = e.imageRequestOutcome;
    return normalized;
}

function normalizeFetchError(e) {
    if (e.name === 'AbortError') return new NovelDrawError('超时', ErrorType.TIMEOUT);
    if (e instanceof NovelV5RequestError) return new NovelDrawError(e.message, ErrorType.REQUEST_CONFIG);
    if (e instanceof NovelImageResponseError) return new NovelDrawError(e.message, ErrorType.PARSE);
    if (e instanceof NovelV5StreamError) {
        const type = e.code === 'V5_PROVIDER_ERROR'
            ? ErrorType.PROVIDER
            : e.code === 'V5_STREAM_READ_FAILED'
                ? ErrorType.NETWORK
                : ErrorType.PARSE;
        const error = new NovelDrawError(e.message, type);
        return e.code === 'V5_PROVIDER_ERROR' ? withImageRequestOutcome(error, ImageRequestOutcome.REJECTED) : error;
    }
    if (e.message?.includes('Failed to fetch')) return new NovelDrawError('网络错误', ErrorType.NETWORK);
    if (e instanceof NovelDrawError) return e;
    return new NovelDrawError(e.message || '未知错误', ErrorType.UNKNOWN);
}

// ═══════════════════════════════════════════════════════════════════════════
// 设置管理
// ═══════════════════════════════════════════════════════════════════════════

function normalizeV5QualityPresetId(value, qualityToggle) {
    const id = String(value || '');
    if (V5_QUALITY_IDS.includes(id)) return id;
    return qualityToggle === false ? 'none' : 'standard';
}

function normalizeV5UcPresetId(value, legacyPreset) {
    const id = String(value || '');
    if (V5_UC_IDS.includes(id)) return id;
    return ({ 0: 'heavy', 1: 'light', 2: 'humanFocus', 3: 'none' })[Number(legacyPreset)] || 'heavy';
}

// ── Vibe 库条目：编码是花点数的昂贵资源，统一存全局库，供多个画师串预设引用 ──
function normalizeVibeLibItem(raw, index) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const infoExtracted = clampVibeInfoExtracted(source.infoExtracted);
    const encodings = normalizeVibeEncodings(source.encodings);
    return {
        id: String(source.id || `vibe-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`),
        name: String(source.name || '').slice(0, 60),
        image: String(source.image || ''),
        thumbnail: String(source.thumbnail || source.image || ''),
        // information_extracted（0~1）烘焙进编码，未编码过的数值需手动重新编码（已有该数值的编码则直接复用）
        infoExtracted,
        encodings,
    };
}

function normalizeVibeLibrary(raw) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const singles = (Array.isArray(source.singles) ? source.singles : [])
        .map((item, index) => normalizeVibeLibItem(item, index))
        .filter(item => item.image || Object.keys(item.encodings).length > 0);
    const validIds = new Set(singles.map(item => item.id));
    const groups = (Array.isArray(source.groups) ? source.groups : [])
        .map((group, index) => {
            const src = group && typeof group === 'object' && !Array.isArray(group) ? group : {};
            // 组是一份「勾选 + 强度」快照：members 只引用库里仍然存在的 single
            const seen = new Set();
            const members = (Array.isArray(src.members) ? src.members : [])
                .map((entry) => {
                    const m = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {};
                    const id = String(m.id || '');
                    if (!id || !validIds.has(id) || seen.has(id)) return null;
                    seen.add(id);
                    const strength = Number(m.strength);
                    return {
                        id,
                        enabled: m.enabled !== false,
                        strength: Number.isFinite(strength) && strength >= 0 && strength <= 1 ? strength : 0.6,
                    };
                })
                .filter(Boolean);
            return {
                id: String(src.id || `vibegroup-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 8)}`),
                name: String(src.name || '').slice(0, 60),
                members,
            };
        })
        .filter(group => group.members.length > 0);
    return { singles, groups };
}

// selections 是生成快照；groupId 只标记所套用的组。
function normalizePresetVibe(raw) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const seen = new Set();
    const selections = (Array.isArray(source.selections) ? source.selections : [])
        .map((entry) => {
            const src = entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : {};
            const id = String(src.id || '');
            if (!id || seen.has(id)) return null;
            seen.add(id);
            const strength = Number(src.strength);
            return {
                id,
                enabled: src.enabled !== false,
                strength: Number.isFinite(strength) && strength >= 0 && strength <= 1 ? strength : 0.6,
            };
        })
        .filter(Boolean);
    return { groupId: String(source.groupId || ''), selections, ...(source.preferCharacterReference === true ? { preferCharacterReference: true } : {}) };
}

function stripDataUrlPrefix(value) {
    const raw = String(value || '').trim();
    const comma = raw.indexOf(',');
    return raw.startsWith('data:') && comma >= 0 ? raw.slice(comma + 1) : raw;
}

function uint8ToBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
}


// 编码沿用图片 API 端点、Key 与发送模式；只有用户手动操作才调用。
async function encodeVibeReference({ apiKey, apiBaseUrl, imageBase64, model, informationExtracted, sendMode, insecureTLS, signal = undefined }) {
    if (!apiKey) throw new NovelDrawError('请先配置 API Key', ErrorType.AUTH);
    const url = resolveNovelAIEncodeVibeApi(apiBaseUrl);
    const payload = {
        image: stripDataUrlPrefix(imageBase64),
        information_extracted: clampVibeInfoExtracted(informationExtracted),
        model,
    };
    if (sendMode === 'backend') {
        await assertDrawingRuntimeHost(signal);
        const response = await fetch(NAI_BACKEND_GENERATE_V2, {
            method: 'POST',
            headers: { ...getRequestHeaders(), ...drawingRuntimeHeaders() },
            body: JSON.stringify({ operation: novelBackendTransport.encodeVibeOperation,
                url: new URL(url, location.href).href, key: apiKey,
                payload, insecure: insecureTLS === true, timeout: 55000 }),
            signal,
        });
        const result = await response.json();
        if (!response.ok || !result.ok || !result.encoding) throw new NovelDrawError(result.error || 'Vibe 编码失败', ErrorType.PROVIDER);
        return result.encoding;
    }
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
        signal,
    });
    if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        throw parseApiError(response.status, errorText, ErrorType.PROVIDER);
    }
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (!bytes.length || /(?:json|text|html)/i.test(response.headers.get('content-type') || '')) {
        throw new NovelDrawError(
            'Vibe 编码返回数据异常，该端点未返回二进制编码',
            ErrorType.PROVIDER,
        );
    }
    return uint8ToBase64(bytes);
}

const vibeEncoder = createVibeEncodingService({
    readItem: id => getSettings().vibeLibrary.singles.find(item => item.id === id),
    encode: input => {
        const settings = getSettings();
        return encodeVibeReference({
            apiKey: String(settings.apiKey || '').trim(), apiBaseUrl: String(settings.apiBaseUrl || '').trim(),
            imageBase64: input.image, model: input.model, informationExtracted: input.informationExtracted,
            sendMode: settings.sendMode, insecureTLS: settings.insecureTLS, signal: AbortSignal.timeout(55_000),
        });
    },
    save: async (input, key, encoding) => {
        const saved = await updateSettingsPersistent(settings => {
            const item = settings.vibeLibrary.singles.find(item => item.id === input.id && item.image === input.image);
            if (item) item.encodings[key] = encoding;
        }, '', { notify: false, silent: true });
        if (!saved) {
            // Retain the paid result for explicit retry/export in this session.
            const item = getSettings().vibeLibrary.singles.find(item => item.id === input.id && item.image === input.image);
            if (item) item.encodings[key] = encoding;
            drawNotify.error('Vibe 编码已返回但保存失败，请导出备份或重试保存；不要重复编码', undefined, { timeOut: 8000 });
        }
        return saved;
    },
});

// 生成前：以 preset.vibe.selections 的实际勾选为准（勾选即带、不勾即不带，即时生效）。
// 编码只允许用户在设置页手动发起（花点数），这里绝不自动补编：
// 缺当前模型编码的项直接跳过并提示，保证不会在生成时偷偷扣编码费。
// 返回本次实际注入用的 [{ encoding, strength }]（库中已删除 / 未启用 / 未编码的项自动跳过）。
async function ensurePresetVibeReady(settings, preset, { signal } = {}) {
    if (signal?.aborted) throw new NovelDrawError('已取消', ErrorType.ABORTED);
    const { references, unencoded } = resolvePresetVibes(preset, settings.vibeLibrary);
    if (unencoded.length) {
        drawNotify.warning(`以下 Vibe 尚未编码，本次未应用（不扣编码费）：${unencoded.join('、')}。请在画图设置中点「点击编码」后再生成`, undefined, { timeOut: 6000 });
    }
    return references;
}

function normalizeParamsPreset(preset, index) {
    const source = preset && typeof preset === 'object' && !Array.isArray(preset) ? preset : {};
    const params = source.params && typeof source.params === 'object' && !Array.isArray(source.params)
        ? source.params
        : {};
    const qualityToggle = params.qualityToggle !== false;
    const ucPreset = [0, 1, 2, 3].includes(Number(params.ucPreset)) ? Number(params.ucPreset) : 0;
    const rawSeed = params.seed;
    const seed = rawSeed == null || String(rawSeed).trim() === '' ? -1 : Number(rawSeed);
    return {
        id: String(source.id || `params-${Date.now()}-${index}`),
        name: String(source.name || `配置-${index + 1}`),
        positivePrefix: String(source.positivePrefix || ''),
        negativePrefix: String(source.negativePrefix || ''),
        thumbnail: String(source.thumbnail || ''),
        vibe: normalizePresetVibe(source.vibe),
        maxImages: source.maxImages == null
            ? 2
            : Math.max(0, Number(source.maxImages) || 0),
        maxCharactersPerImage: Math.max(0, Number(source.maxCharactersPerImage) || 0),
        overrideSize: source.overrideSize === 'auto' ? 'auto' : 'default',
        params: {
            model: String(params.model || DEFAULT_PARAMS_PRESET.params.model).trim(),
            sampler: String(params.sampler || DEFAULT_PARAMS_PRESET.params.sampler),
            scheduler: String(params.scheduler || DEFAULT_PARAMS_PRESET.params.scheduler),
            steps: Number(params.steps) > 0 ? Number(params.steps) : DEFAULT_PARAMS_PRESET.params.steps,
            scale: Number.isFinite(Number(params.scale)) ? Number(params.scale) : DEFAULT_PARAMS_PRESET.params.scale,
            width: Number(params.width) > 0 ? Number(params.width) : DEFAULT_PARAMS_PRESET.params.width,
            height: Number(params.height) > 0 ? Number(params.height) : DEFAULT_PARAMS_PRESET.params.height,
            seed: Number.isFinite(seed) ? seed : -1,
            qualityToggle,
            autoSmea: params.autoSmea === true,
            ucPreset,
            cfg_rescale: Number.isFinite(Number(params.cfg_rescale)) ? Number(params.cfg_rescale) : 0,
            v5QualityPresetId: normalizeV5QualityPresetId(params.v5QualityPresetId, qualityToggle),
            v5UcPresetId: normalizeV5UcPresetId(params.v5UcPresetId, ucPreset),
            transparentBackground: params.transparentBackground === true,
            variety_boost: params.variety_boost === true,
            sm: params.sm === true,
            sm_dyn: params.sm_dyn === true,
            decrisper: params.decrisper === true,
        },
    };
}

/** 当前生效的 API 配置（timeout 在共享设置里，所以取运行时视图）。 */
function getEffectiveNovelApiConfig() {
    return normalizeNovelApiConfig(getRuntimeSettings());
}

function normalizeSettings(saved = {}) {
    const source = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
    const rawWorldbooks = source.worldbooks && typeof source.worldbooks === 'object'
        && !Array.isArray(source.worldbooks)
        ? source.worldbooks
        : {};
    const merged = {
        configVersion: Number(source.configVersion) || 0,
        updatedAt: Number(source.updatedAt) || 0,
        mode: source.mode === 'auto' ? 'auto' : 'manual',
        ...normalizeNovelApiConfig(source),
        ...normalizeNovelApiPresets(source),
        selectedParamsPresetId: source.selectedParamsPresetId == null
            ? null
            : String(source.selectedParamsPresetId),
        paramsPresets: Array.isArray(source.paramsPresets)
            ? source.paramsPresets.map(normalizeParamsPreset)
            : [],
        vibeLibrary: normalizeVibeLibrary(source.vibeLibrary),
        cacheDays: normalizeSharedCacheDays(source.cacheDays),
        useWorldInfo: source.useWorldInfo === true,
        characterTags: Array.isArray(source.characterTags) ? source.characterTags : [],
        autoLearnCharacters: source.autoLearnCharacters === true,
        autoLearnMode: source.autoLearnMode,
        autoLearnGroupId: String(source.autoLearnGroupId || ''),
        continuityEnabled: source.continuityEnabled !== false,
        ...normalizeContinuityLimits(source),
        overrideSize: String(source.overrideSize || 'default'),
        overrideMaxImages: normalizeMaxImagesOverride(source.overrideMaxImages),
        showFloorButton: source.showFloorButton !== false,
        showFloatingButton: source.showFloatingButton === true,
        advancedMode: true,
        promptPresets: Array.isArray(source.promptPresets)
            ? source.promptPresets.filter((preset) => preset && typeof preset === 'object')
            : [],
        selectedPromptPresetId: source.selectedPromptPresetId == null
            ? null
            : String(source.selectedPromptPresetId),
        _promptTemplateVersion: Number(source._promptTemplateVersion) || 0,
        worldbooks: {
            enabled: rawWorldbooks.enabled === true,
            uploadedBooks: Array.isArray(rawWorldbooks.uploadedBooks) ? rawWorldbooks.uploadedBooks : [],
            keywordFilterMode: rawWorldbooks.keywordFilterMode === 'all_active' ? 'all_active' : 'auto',
        },
        danbooruLocalDB: source.danbooruLocalDB === true,
        messageFilterRules: Array.isArray(source.messageFilterRules) ? source.messageFilterRules : [],
        continuityEnabled: source.continuityEnabled !== false,
        ...normalizeContinuityLimits(source),
    };

    if (!merged.paramsPresets?.length) {
        const id1 = generateSlotId();
        const id2 = generateSlotId();
        merged.paramsPresets = [
            normalizeParamsPreset({ ...cloneSettingsObject(DEFAULT_PARAMS_PRESET), id: id1 }, 0),
            normalizeParamsPreset({ ...cloneSettingsObject(DEFAULT_PARAMS_PRESET_2), id: id2 }, 1),
        ];
        merged.selectedParamsPresetId = id1;
    }
    if (!merged.selectedParamsPresetId) merged.selectedParamsPresetId = merged.paramsPresets[0]?.id;
    if (!Number.isFinite(Number(merged.updatedAt))) merged.updatedAt = 0;

    merged.characterTags = (merged.characterTags || []).map(char => ({
        id: char.id || generateSlotId(),
        enabled: char.enabled !== false,
        name: char.name || '',
        aliases: char.aliases || [],
        type: char.type || 'girl',
        appearance: char.appearance || char.tags || '',
        negativeTags: char.negativeTags || '',
        danbooruTag: char.danbooruTag || '',
        outfits: normalizeNamedTagList(char.outfits || char.costumes || char.clothes || []),
        dynamicStates: normalizeNamedTagList(char.dynamicStates || []),
        // 形态（见 character-forms.js）：不丢弃，也不给没有形态的角色添加这两个键。
        ...(String(char.formName || '').trim() ? { formName: String(char.formName).trim() } : {}),
        ...(normalizeForms(char.forms).length ? { forms: normalizeForms(char.forms) } : {}),
        // 第一形态的停用标记（本机状态）：只在有额外形态时保留。
        ...(char.formDisabled === true && normalizeForms(char.forms).length ? { formDisabled: true } : {}),
    }));

    merged.autoLearnCharacters = !!merged.autoLearnCharacters;
    merged.danbooruLocalDB = !!merged.danbooruLocalDB;
    merged.autoLearnMode = ['new_only', 'auto_update'].includes(merged.autoLearnMode)
        ? merged.autoLearnMode : 'new_only';

    // 提示词预设存储实际值，不使用 null-means-default。
    if (!merged.promptPresets.length) {
        merged.promptPresets = createScenePlannerDefaultPresets(DEFAULT_PROMPT_CONFIG);
        merged.selectedPromptPresetId = merged.promptPresets[0].id;
    }
    merged.promptPresets = merged.promptPresets.map((preset, index) => {
        const isPov = isPovPromptPreset(preset.name);
        const normalized = {
            id: String(preset.id || `prompt-${Date.now()}-${index}`),
            name: String(preset.name || `提示词预设 ${index + 1}`),
            topSystem: typeof preset.topSystem === 'string'
                ? preset.topSystem
                : (isPov ? DEFAULT_PROMPT_CONFIG.topSystemPov : DEFAULT_PROMPT_CONFIG.topSystem),
            sceneRules: typeof preset.sceneRules === 'string'
                ? preset.sceneRules
                : DEFAULT_PROMPT_CONFIG.sceneRules,
            modelGuideOverrides: normalizeNovelPromptGuideOverrides(preset.modelGuideOverrides),
        };
        // 消息布局稀疏存储：只有偏离默认才带 layout，旧预设与默认布局的预设保持原样（字段缺席）。
        const layout = layoutForStorage(preset.layout);
        if (layout) normalized.layout = layout;
        return normalized;
    });
    if (!merged.selectedPromptPresetId
        || !merged.promptPresets.some(preset => preset.id === merged.selectedPromptPresetId)) {
        merged.selectedPromptPresetId = merged.promptPresets[0]?.id || null;
    }
    // ── 消息过滤规则规范化 ──
    merged.messageFilterRules = normalizeMessageFilterRules(merged.messageFilterRules);

    return merged;
}

async function loadSettings() {
    if (settingsLoaded && settingsCache) return settingsCache;

    try {
        const saved = await NovelDrawStorage.getStrict(SERVER_FILE_KEY, null);
        console.log('[NovelDraw] loadSettings from server: autoLearn=%s, advMode=%s',
            saved?.autoLearnCharacters, saved?.advancedMode);
        const promptUpgrade = migrateLegacyNovelPromptSettings(saved || {}, DEFAULT_PROMPT_CONFIG, PROMPT_TEMPLATE_VERSION);
        settingsCache = normalizeSettings(promptUpgrade.settings);

        if (!saved
            || saved.configVersion !== CONFIG_VERSION
            || Number(saved._promptTemplateVersion) !== PROMPT_TEMPLATE_VERSION
            || saved.activeApiPresetId !== settingsCache.activeApiPresetId
            || promptUpgrade.migrated) {
            settingsCache.configVersion = CONFIG_VERSION;
            settingsCache.updatedAt = Date.now();
            const storageValue = mergeNovelDrawProviderSettingsIntoStorageRoot(saved, settingsCache);
            const savedMigration = await NovelDrawStorage.setAndSave(SERVER_FILE_KEY, storageValue, { silent: true });
            if (!savedMigration) throw new Error(API_PRESET_COPY.saveFailed);
        }
        settingsLoaded = true;
        if (saved && promptUpgrade.installed) {
            drawNotify.info(SCENE_PLANNER_PRESET_INSTALL_NOTICE, undefined, { timeOut: 8000 });
        }
        if (promptUpgrade.upstreamPresetCount > 0) {
            const customNotice = promptUpgrade.customPresetCount > 0
                ? `；其中 ${promptUpgrade.customPresetCount} 个自定义预设的旧规则已保留，请在提示词设置中检查`
                : '';
            drawNotify.info(`已升级 ${promptUpgrade.upstreamPresetCount} 个旧版 NovelAI 提示词预设${customNotice}`, undefined, { timeOut: 7000 });
        }
        return settingsCache;
    } catch (e) {
        console.error('[NovelDraw] 加载设置失败:', e);
        settingsCache = null;
        settingsLoaded = false;
        drawNotify.error('无法读取 NovelAI 配置，已禁止保存，请稍后重试', undefined, { timeOut: 5000 });
        throw e;
    }
}

function getSettings() {
    if (!settingsCache) {
        console.warn('[NovelDraw] 设置未加载，使用默认值');
        settingsCache = normalizeSettings({});
    }
    // 防御性检查：确保提示词预设始终存在
    if (!settingsCache.promptPresets?.length) {
        console.warn('[NovelDraw] promptPresets 为空，重新创建');
        settingsCache.promptPresets = createScenePlannerDefaultPresets(DEFAULT_PROMPT_CONFIG);
        settingsCache.selectedPromptPresetId = settingsCache.promptPresets[0].id;
    }
    return settingsCache;
}

/**
 * NovelAI Provider 设置与共享画图设置共用同一存储根对象，但运行时所有共享字段
 * 必须从 draw-settings 的单一缓存读取，避免其他 Provider 保存后仍使用旧副本。
 */
function getRuntimeSettings() {
    const providerSettings = getSettings();
    const sharedSettings = getSharedDrawSettings();
    return {
        ...providerSettings,
        timeout: sharedSettings.timeout,
        cacheDays: sharedSettings.cacheDays,
        useWorldInfo: sharedSettings.useWorldInfo,
        plannerMaxRetries: sharedSettings.plannerMaxRetries,
        characterTags: sharedSettings.characterTags,
        characterGroups: sharedSettings.characterGroups,
        characterGroupPresets: sharedSettings.characterGroupPresets,
        characterGroupPresetApplied: sharedSettings.characterGroupPresetApplied,
        worldbooks: sharedSettings.worldbooks,
        danbooruLocalDB: sharedSettings.danbooruLocalDB,
        messageFilterRules: sharedSettings.messageFilterRules,
        imageTitleMode: sharedSettings.imageTitleMode,
        maxImages: sharedSettings.maxImages,
        easterEggEnabled: sharedSettings.easterEggEnabled,
        easterEggParamsPresetId: sharedSettings.easterEggParamsPresetId,
    };
}

function getGenerationSnapshot() {
    const settings = getSettings();
    const overrideSize = String(settings.overrideSize || 'default');
    return {
        fingerprint: {
            version: 1,
            overrideSize,
        },
        execution: Object.freeze({ overrideSize }),
    };
}

function cloneSettingsObject(obj) {
    if (typeof structuredClone === 'function') {
        return structuredClone(obj);
    }
    return JSON.parse(JSON.stringify(obj));
}

function saveSettings(s) {
    const next = normalizeSettings(s);
    next.updatedAt = Date.now();
    next.configVersion = CONFIG_VERSION;
    settingsCache = next;
    return next;
}

let settingsUpdateQueue = Promise.resolve();

async function persistSettingsNow(s, okText = '已保存', { notify = true, silent = false, target = '' } = {}) {
    if (!settingsLoaded) {
        console.error('[NovelDraw] 设置尚未成功加载，拒绝保存');
        if (notify) postStatus('error', '配置尚未成功加载，已禁止保存', target);
        return false;
    }
    const next = normalizeSettings(s);
    next.updatedAt = Date.now();
    next.configVersion = CONFIG_VERSION;
    const previous = settingsCache ? cloneSettingsObject(settingsCache) : null;

    console.log(
        '[NovelDraw] persistSettings:',
        okText,
        'autoLearn=%s advMode=%s mode=%s preset=%s size=%s',
        next.autoLearnCharacters,
        next.advancedMode,
        next.mode,
        next.selectedParamsPresetId,
        next.overrideSize,
    );

    try {
        // 先切到最新内存态，避免“刚保存立刻生成”仍读到旧 key / 旧参数。
        settingsCache = next;
        const ok = await NovelDrawStorage.updateAndSave((storageRoot) => {
            const latest = storageRoot[SERVER_FILE_KEY];
            storageRoot[SERVER_FILE_KEY] = mergeNovelDrawProviderSettingsIntoStorageRoot(latest, next);
        }, { silent });
        if (ok !== false) {
            if (notify) {
                postStatus('success', okText, target);
            }
            console.log('[NovelDraw] persistSettings: SUCCESS');
            return true;
        }

        if (notify) {
            postStatus('error', '保存失败', target);
        }
        settingsCache = previous;
        console.warn('[NovelDraw] persistSettings: FAILED without throw');
        return false;
    } catch (e) {
        console.error('[NovelDraw] persistSettings: FAILED', e);
        settingsCache = previous;
        if (notify) {
            postStatus('error', `保存失败：${e?.message || '网络异常'}`, target);
        }
        return false;
    }
}

function persistSettings(s, okText = '已保存', options = {}) {
    const update = () => persistSettingsNow(s, okText, options);
    const result = settingsUpdateQueue.then(update, update);
    settingsUpdateQueue = result.catch((caughtError) => { console.warn({ source: import.meta.url, operation: "persistSettings" }, caughtError); });
    return result;
}

async function runSettingsPersistentUpdate(mutator, okText, options) {
    if (!settingsLoaded) {
        console.error('[NovelDraw] 设置尚未成功加载，拒绝保存');
        if (options.notify !== false) postStatus('error', '配置尚未成功加载，已禁止保存', options.target || '');
        return false;
    }
    const { notify = true, silent = false, target = '' } = options;
    const previous = settingsCache ? cloneSettingsObject(settingsCache) : null;
    try {
        const ok = await NovelDrawStorage.updateAndSave(async (storageRoot) => {
            const latest = storageRoot[SERVER_FILE_KEY];
            const base = normalizeSettings(latest || getSettings());
            const draft = cloneSettingsObject(base);
            if (typeof mutator === 'function') {
                await mutator(draft);
            }
            const next = normalizeSettings(draft);
            next.updatedAt = Date.now();
            next.configVersion = CONFIG_VERSION;
            settingsCache = next;
            storageRoot[SERVER_FILE_KEY] = mergeNovelDrawProviderSettingsIntoStorageRoot(latest, next);
        }, { silent });
        if (ok !== false) {
            if (notify) postStatus('success', okText, target);
            return true;
        }
        settingsCache = previous;
        if (notify) postStatus('error', '保存失败', target);
        return false;
    } catch (error) {
        settingsCache = previous;
        console.error('[NovelDraw] 更新设置失败:', error);
        if (notify) postStatus('error', `保存失败：${error?.message || '配置写入失败'}`, target);
        return false;
    }
}

function updateSettingsPersistent(mutator, okText = '已保存', options = {}) {
    const update = () => runSettingsPersistentUpdate(mutator, okText, options);
    const result = settingsUpdateQueue.then(update, update);
    settingsUpdateQueue = result.catch((caughtError) => { console.warn({ source: import.meta.url, operation: "updateSettingsPersistent" }, caughtError); });
    return result;
}

// API 生效配置、选中预设与共享 timeout 在同一次存储事务中提交。
function updateApiSettingsPersistent({ config, presetState, syncApiPreset = false }) {
    const update = async () => {
        if (!settingsLoaded) return false;
        try {
            const committed = await updateDrawSettingsRootPersistent((root) => {
                const next = normalizeSettings(root);
                if (presetState) Object.assign(next, presetState);
                if (config) Object.assign(next, normalizeNovelApiConfig({ ...root, ...config }));
                if (syncApiPreset) {
                    next.apiPresets = syncActiveApiPreset(next.apiPresets, next.activeApiPresetId,
                        normalizeNovelApiConfig(next), NOVEL_API_PRESET_OPTIONS);
                }
                next.configVersion = CONFIG_VERSION;
                next.updatedAt = Date.now();
                const merged = mergeNovelDrawProviderSettingsIntoStorageRoot(root, next);
                if (config) merged.timeout = next.timeout;
                return { ...merged, updatedAt: next.updatedAt };
            }, { silent: false });
            if (!committed) return false;
            settingsCache = normalizeSettings(committed);
            return true;
        } catch (error) {
            console.error('[NovelDraw] API settings save failed:', error);
            return false;
        }
    };
    const result = settingsUpdateQueue.then(update, update);
    settingsUpdateQueue = result.catch((caughtError) => { console.warn({ source: import.meta.url, operation: "updateApiSettingsPersistent" }, caughtError); });
    return result;
}

async function updateSharedSettingsPersistent(mutator, okText = '已保存', options = {}) {
    const { notify = true, silent = false, target = '', editNovelReference = false } = options;
    const ok = await updateSharedDrawSettingsPersistent(mutator, okText, {
        notify: false,
        silent,
        editNovelReference,
    });
    if (notify) {
        postStatus(ok ? 'success' : 'error', ok ? okText : '保存失败', target);
    }
    return ok;
}

async function saveSettingsAndToast(s, okText = '已保存') {
    return persistSettings(s, okText);
}

function getActiveParamsPreset() {
    const s = getSettings();
    return s.paramsPresets.find(p => p.id === s.selectedParamsPresetId) || s.paramsPresets[0];
}

function getActivePromptPreset(s = getSettings()) {
    return s.promptPresets.find(p => p.id === s.selectedPromptPresetId) || s.promptPresets[0] || null;
}

function compactPromptGuideOverrides(value) {
    const overrides = normalizeNovelPromptGuideOverrides(value);
    for (const [guideId, content] of Object.entries(overrides)) {
        if (content === getLoadedTagGuideById(guideId)) delete overrides[guideId];
    }
    return overrides;
}

const NOVEL_QUICK_SIZE_OPTIONS = [
    { value: 'default', label: '跟随预设' },
    { value: 'auto', label: 'AI 自动（按构图）' },
    { value: '832x1216', label: '832 x 1216 竖图' },
    { value: '1216x832', label: '1216 x 832 横图' },
    { value: '1024x1024', label: '1024 x 1024 方图' },
    { value: '768x1280', label: '768 x 1280 大竖' },
    { value: '1280x768', label: '1280 x 768 大横' },
];

function getQuickSettings() {
    const settings = getSettings();
    const presets = (settings.paramsPresets || []).map((preset) => ({
        value: String(preset.id || ''),
        label: String(preset.name || '未命名'),
    })).filter((preset) => preset.value);
    return {
        provider: 'novelai',
        providerLabel: 'NovelAI',
        available: moduleInitialized,
        auto: settings.mode === 'auto',
        presets,
        selectedPresetId: String(settings.selectedParamsPresetId || presets[0]?.value || ''),
        sizeOptions: NOVEL_QUICK_SIZE_OPTIONS,
        selectedSize: String(settings.overrideSize || 'default'),
    };
}

async function updateQuickSettings(patch = {}) {
    const ok = await updateSettingsPersistent((settings) => {
        if (Object.prototype.hasOwnProperty.call(patch, 'selectedPresetId')) {
            settings.selectedParamsPresetId = String(patch.selectedPresetId || '');
        }
        if (Object.prototype.hasOwnProperty.call(patch, 'selectedSize')) {
            settings.overrideSize = String(patch.selectedSize || 'default');
        }
        if (Object.prototype.hasOwnProperty.call(patch, 'auto')) {
            settings.mode = patch.auto === true ? 'auto' : 'manual';
        }
    }, '快捷设置已保存', { notify: false, silent: false });
    if (!ok) {
        throw new Error('quick_settings_save_failed');
    }
    await notifySettingsUpdated();
    return getQuickSettings();
}

async function notifySettingsUpdated() {
    try {
        const { refreshPresetSelect, updateAllSizeSelects, updateAutoModeUI } = await import('./floating-panel.js');
        refreshPresetSelect?.();
        updateAllSizeSelects?.();
        updateAutoModeUI?.();
    } catch (caughtError) { console.warn({ source: import.meta.url, operation: "notifySettingsUpdated" }, caughtError); }

    if (overlayCreated && frameReady) {
        try { await sendInitData(); } catch (caughtError) { console.warn({ source: import.meta.url, operation: "notifySettingsUpdated" }, caughtError); }
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// JSZip
// ═══════════════════════════════════════════════════════════════════════════

async function loadMessagePackDecoder() {
    if (!messagePackDecoderPromise) {
        messagePackDecoderPromise = import('../../../../libs/msgpack.mjs')
            .then(module => {
                if (typeof module.decode !== 'function') {
                    throw new TypeError('MessagePack vendor 未导出 decode');
                }
                return module.decode;
            })
            .catch(error => {
                messagePackDecoderPromise = null;
                throw error;
            });
    }
    return messagePackDecoderPromise;
}

async function loadMessagePackDecoderForResponse(response, controller) {
    try {
        return await loadMessagePackDecoder();
    } catch (error) {
        await response.body?.cancel?.().catch((caughtError) => { console.debug({ source: import.meta.url, operation: "loadMessagePackDecoderForResponse" }, caughtError); });
        controller.abort();
        throw error;
    }
}

async function ensureJSZip() {
    if (window.JSZip) return window.JSZip;
    if (jsZipLoaded) {
        // 另一个调用者已发起加载 — 等待完成，但加超时防止无限挂起
        await new Promise((resolve, reject) => {
            let waited = 0;
            const c = setInterval(() => {
                if (window.JSZip) { clearInterval(c); resolve(); return; }
                waited += 50;
                if (waited > 15000) { clearInterval(c); reject(new NovelDrawError('JSZip 加载超时', ErrorType.NETWORK)); }
            }, 50);
        });
        return window.JSZip;
    }
    jsZipLoaded = true;
    return new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
        s.onload = () => resolve(window.JSZip);
        s.onerror = () => { jsZipLoaded = false; reject(new NovelDrawError('JSZip 加载失败', ErrorType.NETWORK)); };
        document.head.appendChild(s);
    });
}

// ═══════════════════════════════════════════════════════════════════════════
// 角色检测与标签组装
// ═══════════════════════════════════════════════════════════════════════════

// ── 角色自动学习 ─────────────────────────────────────────────

// 已有角色补字段的学习规则（auto_update 模式）：原样从 autoLearnFromTasks 抽出，
// 供学习阶段和“写回时合并到最新角色库”共用。对传入角色就地修改，返回是否有改动。
function fillExistingCharacterFromCandidate(found, char) {
    let updated = false;
    if (!found.appearance && char.appear) {
        found.appearance = char.appear;
        updated = true;
    }
    // 仅在外貌仍为空时更新 type（已有外貌说明角色已配置，不应覆盖 type）
    if (!found.appearance && char.type && found.type !== char.type) {
        found.type = char.type;
        updated = true;
    }
    if (!found.danbooruTag && char.danbooru) {
        found.danbooruTag = char.danbooru;
        updated = true;
    }
    // 本地 DB 自动匹配 danbooruTag（auto_update 模式）
    if (!found.danbooruTag && isDanbooruDBLoaded()) {
        const matches = searchLocalDanbooru(found.name, 1);
        if (matches.length) { found.danbooruTag = matches[0].name; updated = true; }
    }
    return updated;
}

// 学习结果除最终表（settings.characterTags）外还产出操作列表 ops，写回时在最新角色库上重放。
function autoLearnFromTasks(tasks, settings) {
    const result = { newChars: [], updatedChars: [], ops: [] };
    if (!tasks?.length) return result;

    // 收集所有有 type 或 appear 的角色（LLM 认定的未知角色）
    const charMap = new Map();
    for (const task of tasks) {
        for (const char of (task.chars || [])) {
            if (!char.name || (!char.type && !char.appear)) continue;
            if (isGenericCharName(char.name)) continue; // 跳过通用/匿名名字
            // 自动剔除 faceless 相关 tag，保留其余外貌（用户可手动添加 faceless）
            if (char.appear) char.appear = char.appear.replace(/\b\S*faceless\S*\b/gi, '').replace(/,\s*,/g, ',').replace(/^\s*,|,\s*$/g, '').trim();
            const key = char.name.toLowerCase();
            const existing = charMap.get(key);
            if (!existing || countFields(char) > countFields(existing)) {
                charMap.set(key, char);
            }
        }
    }

    if (!charMap.size) return result;

    const knownTags = settings.characterTags || [];
    const mode = settings.autoLearnMode || 'new_only';

    for (const [, char] of charMap) {
        const match = resolveAutoLearnCharacter(char, knownTags);
        if (match.action === 'skip') continue;
        const found = match.character;

        if (match.action === 'create') {
            const newChar = {
                id: generateSlotId(),
                enabled: true,
                name: char.name,
                aliases: [],
                type: char.type,
                appearance: char.appear || '',
                negativeTags: '',
                danbooruTag: char.danbooru || '',
                outfits: [],
                dynamicStates: [],
            };
            // 新角色进入设置的分组；分组不存在（被删除）时回落到未分组。
            const learnGroupId = String(settings.autoLearnGroupId || '');
            if (learnGroupId && (settings.characterGroups || []).some(group => group.id === learnGroupId)) {
                newChar.groupId = learnGroupId;
            }
            // 本地 DB 自动匹配 danbooruTag
            if (isDanbooruDBLoaded() && !newChar.danbooruTag) {
                const matches = searchLocalDanbooru(char.name, 1);
                if (matches.length) newChar.danbooruTag = matches[0].name;
            }
            knownTags.push(newChar);
            result.newChars.push(char.name);
            result.ops.push(buildAutoLearnCreateOp(newChar, {
                groupId: settings.autoLearnGroupId,
                candidate: char,
            }));
        } else if (mode === 'auto_update') {
            const before = snapshotAutoLearnFields(found);
            if (fillExistingCharacterFromCandidate(found, char)) {
                result.updatedChars.push(found.name);
                const op = buildAutoLearnUpdateOp(found, before);
                if (op) result.ops.push(op);
            }
        }
    }

    settings.characterTags = knownTags;
    return result;
}

function countFields(char) {
    return ['type', 'appear', 'costume', 'action', 'interact', 'danbooru']
        .filter(f => char[f]).length;
}

// ═══════════════════════════════════════════════════════════════════════════
// Danbooru 工具函数
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// NovelAI API
// ═══════════════════════════════════════════════════════════════════════════

// 后端发送：前端负责解析完整端点，ST server plugin 只代发并返回 base64。
async function generateViaBackend({ url, legacyBaseUrl, apiKey, insecure, payload, signal, timeout, attempt }) {
    let res;
    try {
        const request = endpoint => {
            const body = JSON.stringify({ url: endpoint === NAI_BACKEND_GENERATE ? legacyBaseUrl : url,
                key: apiKey, insecure: !!insecure, payload, timeout });
            attempt.submit(signal);
            return fetch(endpoint, {
                method: 'POST',
                headers: { ...getRequestHeaders(), ...drawingRuntimeHeaders() },
                signal,
                body,
            });
        };
        res = await request(NAI_BACKEND_GENERATE_V2);
        // Compatibility with the upstream-released v1.0.1 server plugin.
        // Remove this fallback when that public backend API is retired.
        if (res.status === 404) {
            await res.body?.cancel?.().catch((caughtError) => { console.debug({ source: import.meta.url, operation: "generateViaBackend" }, caughtError); });
            res = await request(NAI_BACKEND_GENERATE);
        }
    } catch (e) {
        if (e?.name === 'AbortError') throw e;
        throw new NovelDrawError(`后端代发失败。${SERVER_PLUGIN_COPY.install}`, ErrorType.NETWORK);
    }
    if (res.status === 404) {
        throw imageHttpFailure(new NovelDrawError(`后端端点不存在。${SERVER_PLUGIN_COPY.install}`, ErrorType.NETWORK), 404);
    }
    if (!res.ok) {
        throw backendTransportError(res.status, await res.text().catch(() => ''));
    }
    const data = await res.json().catch(() => null);
    if (!data || typeof data !== 'object' || data.ok !== true) {
        const status = data?.status;
        const msg = data?.error || '后端生图失败';
        if (data?.ok === false && Number.isInteger(status)) {
            const error = parseApiError(status, msg);
            error.upstreamResponse = true;
            throw error;
        }
        if (data?.code === 'timeout') throw new NovelDrawError('请求超时', ErrorType.TIMEOUT);
        throw new NovelDrawError(msg, ErrorType.UNKNOWN);
    }
    if (typeof data.base64 !== 'string' || data.base64.length === 0) {
        throw new NovelDrawError('后端返回的图片格式无效', ErrorType.PARSE);
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(data.mime)) {
        throw new NovelDrawError('后端返回的图片类型无效', ErrorType.PARSE);
    }
    return formatImageBase64(data.base64, data.mime);
}

async function generateV5ViaBackend({ url, apiKey, insecure, payload, signal, timeout, attempt }) {
    let response;
    try {
        const body = JSON.stringify({ url, key: apiKey, insecure: !!insecure, payload, timeout });
        attempt.submit(signal);
        response = await fetch(NAI_BACKEND_GENERATE_STREAM, {
            method: 'POST',
            headers: { ...getRequestHeaders(), ...drawingRuntimeHeaders() },
            signal,
            body,
        });
    } catch (error) {
        if (error?.name === 'AbortError') throw error;
        throw new NovelDrawError(`V5 后端代发失败。${SERVER_PLUGIN_COPY.install}`, ErrorType.NETWORK);
    }
    if (response.status === 404) {
        throw imageHttpFailure(new NovelDrawError(
            `V5 后端端点不存在。${SERVER_PLUGIN_COPY.install}`,
            ErrorType.NETWORK,
        ), 404);
    }
    if (!response.ok) {
        throw backendTransportError(response.status, await readNovelV5ErrorText(response), ErrorType.PROVIDER);
    }
    return response;
}

function imageBytesToBase64(bytes) {
    let binary = '';
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return formatImageBase64(btoa(binary), 'image/png');
}

async function testApiConnection(apiKey, baseUrl, opts = {}) {
    if (!apiKey) throw new NovelDrawError('请填写 API Key', ErrorType.AUTH);
    const settings = getRuntimeSettings();
    const sendMode = opts.sendMode || settings.sendMode || 'frontend';
    const insecure = opts.insecure ?? settings.insecureTLS === true;
    const resolvedBase = baseUrl ?? settings.apiBaseUrl;
    const timeout = (opts.timeout > 0)
        ? opts.timeout
        : (settings.timeout > 0 ? settings.timeout : DEFAULT_SETTINGS.timeout);
    const model = String(
        opts.model || getActiveParamsPreset()?.params?.model || DEFAULT_PARAMS_PRESET.params.model,
    ).trim();
    let probe;
    let apiUrl;
    try {
        probe = buildNovelAIConnectionProbe(resolvedBase, model);
        apiUrl = sendMode === 'backend'
            ? resolveNovelAIBackendImageApi(resolvedBase, probe.transport, globalThis.location?.href)
            : probe.url;
    } catch (error) {
        throw handleFetchError(error);
    }
    const controller = new AbortController();
    const tid = setTimeout(() => controller.abort(), timeout);

    try {
        // 后端发送模式：前端提供最终端点与探针报文，server plugin 只负责传输。
        if (sendMode === 'backend') {
            if (probe.multipart) {
                await assertDrawingRuntimeHost(controller.signal);
            }
            const request = endpoint => fetch(endpoint, {
                method: 'POST',
                headers: { ...getRequestHeaders(), ...drawingRuntimeHeaders() },
                signal: controller.signal,
                body: JSON.stringify({
                    url: endpoint === NAI_BACKEND_TEST ? (resolvedBase || '') : apiUrl,
                    key: apiKey,
                    insecure: !!insecure,
                    timeout,
                    payload: probe.payload,
                    multipart: probe.multipart,
                }),
            });
            let res = await request(NAI_BACKEND_TEST_V2);
            // V5 never falls back to the test-line v1.1 protocol. Legacy models retain
            // the released v1.0.1 connection probe until that backend API is retired.
            if (!probe.multipart && res.status === 404) {
                await res.body?.cancel?.().catch((caughtError) => { console.debug({ source: import.meta.url, operation: "testApiConnection" }, caughtError); });
                res = await request(NAI_BACKEND_TEST);
            }
            if (res.status === 404) throw new NovelDrawError(`后端端点不存在。${SERVER_PLUGIN_COPY.install}`, ErrorType.NETWORK);
            const data = await res.json().catch(() => null);
            if (data?.ok === true) return { success: true };
            if (data?.status === 401) throw new NovelDrawError('API Key 无效', ErrorType.AUTH);
            if (data?.code === 'timeout') throw new NovelDrawError('请求超时', ErrorType.TIMEOUT);
            throw new NovelDrawError(data?.error || `返回: ${res.status}`, ErrorType.NETWORK);
        }

        // 前端直连模式。
        const body = probe.multipart ? new FormData() : JSON.stringify(probe.payload);
        if (probe.multipart) {
            body.append('request', new Blob([JSON.stringify(probe.payload)], { type: 'application/json' }), 'blob');
        }
        const res = await fetch(apiUrl, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${apiKey}`,
                ...(!probe.multipart ? { 'Content-Type': 'application/json' } : {}),
            },
            body,
            signal: controller.signal,
        });
        if (res.status === 401) throw new NovelDrawError('API Key 无效', ErrorType.AUTH);
        if (res.status === 400 || res.status === 402 || res.ok) {
            await res.body?.cancel?.().catch((caughtError) => { console.debug({ source: import.meta.url, operation: "testApiConnection" }, caughtError); });
            return { success: true };
        }
        throw new NovelDrawError(`返回: ${res.status}`, ErrorType.NETWORK);
    } catch (error) {
        throw handleFetchError(error);
    } finally {
        clearTimeout(tid);
    }
}

function createNovelRequestSeed(params = {}) {
    const model = String(params.model ?? DEFAULT_PARAMS_PRESET.params.model).trim();
    const rawSeed = params.seed;
    if (isNovelV5Model(model)) {
        if (rawSeed !== undefined && Number(rawSeed) !== -1) return rawSeed;
    } else if (Number(rawSeed) >= 0) {
        return rawSeed;
    }
    return Math.floor(Math.random() * (MAX_SEED + 1));
}

// ═══════════════════════════════════════════════════════════════════════════
// 彩蛋专用画师串预设：彩蛋任务（kind = easter_egg）改用该预设的画师串/参数/Vibe
// ═══════════════════════════════════════════════════════════════════════════

function resolveEasterEggPreset(settings) {
    const id = String(settings.easterEggParamsPresetId || '').trim();
    if (!id) return null;
    return (settings.paramsPresets || []).find(p => p.id === id) || null;
}

// 返回彩蛋任务的专用预设覆盖（按任务 kind 匹配，不依赖位置，后端 Draw Run 同样生效）；
// 未配置专用预设 / 与正文同预设时返回空壳。tasks 缺省时（如后端模式规划前）仍返回覆盖块，
// 供规划完成后由编译层按 kind 命中；eggIndex 仅用于前端种子定位。
// skipVibes 对应手动槽位模式：与正文预设一样延迟到逐张生成时再取 Vibe。
async function buildEasterEggTaskOverrides({ settings, tasks = null, preset, signal, skipVibes = false }) {
    const empty = { eggIndex: -1, eggOverride: null, eggPreset: null, eggVibeNames: '', eggSeed: null };
    const eggIndex = Array.isArray(tasks)
        ? tasks.findIndex(task => task?.kind === EASTER_EGG_TASK_KIND)
        : -1;
    const eggPreset = resolveEasterEggPreset(settings);
    if (!eggPreset || eggPreset.id === preset?.id) return empty;

    const eggVibeReferences = skipVibes
        ? []
        : await ensurePresetVibeReady(settings, eggPreset, { signal });
    // 尺寸跟随逻辑与正文一致：悬浮窗显式选择优先，否则用彩蛋预设自身的尺寸模式
    const globalSizeOverride = String(settings.overrideSize || 'default');
    return {
        eggIndex,
        eggPreset,
        eggVibeNames: eggVibeReferences.map(v => v.name).filter(Boolean).join('、'),
        eggSeed: (() => {
            const raw = Number(eggPreset.params?.seed);
            return Number.isInteger(raw) && raw >= 0 ? raw : null;
        })(),
        eggOverride: {
            positivePrefix: eggPreset.positivePrefix || '',
            negativePrefix: eggPreset.negativePrefix || '',
            params: { ...DEFAULT_PARAMS_PRESET.params, ...(eggPreset.params || {}) },
            vibeReferences: eggVibeReferences,
            overrideSize: globalSizeOverride !== 'default'
                ? globalSizeOverride
                : (eggPreset.overrideSize === 'auto' ? 'auto' : 'default'),
        },
    };
}

// 把彩蛋覆盖写进 recipe：kind 匹配的覆盖块 + 独立种子（彩蛋预设固定种子时用它，否则随机）
function applyEasterEggOverridesToRecipe(recipe, eggExtras) {
    if (!recipe || eggExtras.eggIndex < 0 || !eggExtras.eggOverride) return recipe;
    recipe.easterEggOverride = eggExtras.eggOverride;
    if (Array.isArray(recipe.seeds) && eggExtras.eggIndex < recipe.seeds.length) {
        recipe.seeds[eggExtras.eggIndex] = eggExtras.eggSeed != null
            ? eggExtras.eggSeed
            : Math.floor(Math.random() * (MAX_SEED + 1));
    }
    return recipe;
}

export function createNovelGenerationRecipe({
    settings = getRuntimeSettings(),
    preset = getActiveParamsPreset(),
    itemCount = 0,
    vibeReferences = [],
    resolveForBackend,
} = {}) {
    if (typeof resolveForBackend !== 'boolean') {
        throw new TypeError('NovelAI generationRecipe 必须明确指定请求由浏览器还是后端发送');
    }
    const params = { ...DEFAULT_PARAMS_PRESET.params, ...(preset?.params || {}) };
    return {
        apiBaseUrl: String(settings.apiBaseUrl || '').trim(),
        apiKey: String(settings.apiKey || '').trim(),
        insecureTLS: settings.insecureTLS === true,
        timeout: Number(settings.timeout) || DEFAULT_SETTINGS.timeout,
        requestDelay: {
            min: Number(settings.requestDelay?.min) || DEFAULT_SETTINGS.requestDelay.min,
            max: Number(settings.requestDelay?.max) || DEFAULT_SETTINGS.requestDelay.max,
        },
        overrideSize: (() => {
            // 悬浮囊显式选择（含显式 AI 自动）优先；选「跟随预设」时回落预设自身的尺寸模式。
            const globalOverride = String(settings.overrideSize || 'default');
            if (globalOverride !== 'default') return globalOverride;
            return preset?.overrideSize === 'auto' ? 'auto' : 'default';
        })(),
        baseHref: globalThis.location?.href,
        resolveForBackend: resolveForBackend === true,
        params: cloneSettingsObject(params),
        presetId: String(preset?.id || ''),
        positivePrefix: preset?.positivePrefix || '',
        negativePrefix: preset?.negativePrefix || '',
        vibeReferences: Array.isArray(vibeReferences) ? cloneSettingsObject(vibeReferences) : [],
        ...(preset?.vibe?.preferCharacterReference === true ? { preferCharacterReference: true } : {}),
        // 只携带有效启用的角色（分组开着且角色自己开着），后台 500 条上限也按这个数计。
        knownCharacters: cloneSettingsObject(selectEnabledCharacters(characterLibraryFromSettings(settings))),
        autoLearnEnabled: settings.autoLearnCharacters === true,
        autoLearnMode: ['new_only', 'auto_update'].includes(settings.autoLearnMode)
            ? settings.autoLearnMode
            : 'new_only',
        seeds: Array.from(
            { length: Math.max(0, Math.floor(Number(itemCount) || 0)) },
            () => createNovelRequestSeed(params),
        ),
    };
}

function prepareNovelImageRequest(
    request,
    requestConfig,
    seed = createNovelRequestSeed(request.params),
    resolveForBackend = requestConfig.sendMode === 'backend',
) {
    try {
        return compileNovelImageRequest(request, {
            apiBaseUrl: requestConfig.apiBaseUrl,
            overrideSize: requestConfig.overrideSize,
            defaultParams: DEFAULT_PARAMS_PRESET.params,
            resolveForBackend,
            baseHref: globalThis.location?.href,
        }, seed);
    } catch (error) {
        throw handleFetchError(error);
    }
}

async function executePreparedNovelRequest(prepared, requestConfig, signal) {
    const attempt = createImageRequestAttempt();
    const controller = new AbortController();
    const forwardAbort = () => controller.abort();
    signal?.addEventListener('abort', forwardAbort, { once: true });
    if (signal?.aborted) forwardAbort();
    const timeoutId = setTimeout(() => controller.abort(), requestConfig.timeout);
    const startedAt = Date.now();

    try {
        if (signal?.aborted) throw new NovelDrawError('已取消', ErrorType.ABORTED);
        const payload = prepared.characterReferenceFile
            ? characterReferenceContract.withCharacterReference(prepared.payload,
                await loadCharacterReference(prepared.characterReferenceFile, controller.signal), createIdentifier())
            : prepared.payload;
        if (requestConfig.sendMode === 'backend') {
            if (prepared.isV5) {
                await assertDrawingRuntimeHost(controller.signal);
                const response = await generateV5ViaBackend({
                    attempt,
                    url: prepared.apiUrl,
                    apiKey: requestConfig.apiKey,
                    insecure: requestConfig.insecureTLS,
                    payload,
                    signal: controller.signal,
                    timeout: requestConfig.timeout,
                });
                const decodeMessagePack = await loadMessagePackDecoderForResponse(response, controller);
                const image = await readNovelV5FinalImage(response, {
                    decode: decodeMessagePack,
                    signal: controller.signal,
                });
                console.log(`[NovelDraw] V5 完成(后端) ${Date.now() - startedAt}ms`);
                return imageBytesToBase64(image);
            }
            const base64 = await generateViaBackend({
                attempt,
                url: prepared.apiUrl,
                legacyBaseUrl: prepared.legacyBaseUrl,
                apiKey: requestConfig.apiKey,
                insecure: requestConfig.insecureTLS,
                payload,
                signal: controller.signal,
                timeout: requestConfig.timeout,
            });
            console.log(`[NovelDraw] 完成(后端) ${Date.now() - startedAt}ms`);
            return base64;
        }

        const body = prepared.isV5 ? new FormData() : JSON.stringify(payload);
        if (prepared.isV5) {
            const multipart = characterReferenceContract.splitMultipartCharacterReference(payload);
            for (const { name, base64 } of multipart.parts) {
                const bytes = Uint8Array.from(atob(base64), value => value.charCodeAt(0));
                body.append(name, new Blob([bytes], { type: 'image/png' }), 'blob');
            }
            body.append('request', new Blob([JSON.stringify(multipart.payload)], { type: 'application/json' }), 'blob');
        }
        attempt.submit(controller.signal);
        const response = await fetch(prepared.apiUrl, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${requestConfig.apiKey}`,
                ...(!prepared.isV5 ? { 'Content-Type': 'application/json' } : {}),
            },
            signal: controller.signal,
            body,
        });
        if (!response.ok) {
            const errorText = prepared.isV5
                ? await readNovelV5ErrorText(response)
                : await response.text().catch(() => '');
            throw parseApiError(response.status, errorText, prepared.isV5 ? ErrorType.PROVIDER : ErrorType.UNKNOWN);
        }
        if (prepared.isV5) {
            const decodeMessagePack = await loadMessagePackDecoderForResponse(response, controller);
            const image = await readNovelV5FinalImage(response, {
                decode: decodeMessagePack,
                signal: controller.signal,
            });
            console.log(`[NovelDraw] V5 完成 ${Date.now() - startedAt}ms`);
            return imageBytesToBase64(image);
        }
        const responseData = await readImageResponse(response, controller.signal);
        const base64 = await extractImageFromResponse(responseData, ensureJSZip, controller.signal);
        console.log(`[NovelDraw] 完成 ${Date.now() - startedAt}ms`);
        return base64;
    } catch (error) {
        throw attempt.failure(handleFetchError(error));
    } finally {
        clearTimeout(timeoutId);
        signal?.removeEventListener('abort', forwardAbort);
    }
}

export { decodeNovelBackendJobResult };

function backendItemError(item) {
    // alreadyDelivered 的项是成功事实（早先已交付并 ACK 过），必须从画廊恢复而不是报错。
    if (item.alreadyDelivered === true) return null;
    if (item.state === 'cancelled') return new NovelDrawError('已取消', ErrorType.ABORTED);
    if (item.error?.code === 'timeout') return new NovelDrawError('请求超时', ErrorType.TIMEOUT);
    if (Number.isInteger(item.error?.status)) {
        return parseApiError(item.error.status, item.error.message || '');
    }
    return new NovelDrawError(item.error?.message || '后端生图失败', ErrorType.UNKNOWN);
}

async function runNovelImageBatch({
    requests,
    compiledBatch,
    generationConfig,
    signal,
    backendCancelSignal,
    recoverable,
    monitorGeneration,
    queueBatch,
    onStateChange,
    onItemReady,
    onItemSettled,
    onItemStarting,
}) {
    if (!Array.isArray(requests) || requests.length === 0) return { mode: 'empty', outcomes: [] };
    const settings = getRuntimeSettings();
    const requestConfig = snapshotNovelRequestConfig(settings, generationConfig, DEFAULT_SETTINGS.timeout);
    const transportMode = recoverable ? resolveNovelImageTransport(requestConfig) : requestConfig.sendMode;
    if (!requestConfig.apiKey) throw new NovelDrawError('请先配置 API Key', ErrorType.AUTH);
    if (signal?.aborted) throw new NovelDrawError('已取消', ErrorType.ABORTED);
    const prepared = compiledBatch
        ? compiledBatch.items.map(item => ({
            apiUrl: item.request.url,
            legacyBaseUrl: requestConfig.apiBaseUrl,
            payload: item.request.payload,
            characterReferenceFile: item.request.characterReferenceFile,
            transport: item.request.transport,
            isV5: item.request.transport === 'msgpack-stream',
        }))
        : requests.map(request => (
            prepareNovelImageRequest(
                request,
                requestConfig,
                request.seed,
                transportMode !== 'frontend',
            )
        ));
    const outcomes = new Array(prepared.length);
    const signalOwner = generationJobSignals.get(signal);
    const effectiveCancelSignal = backendCancelSignal || signalOwner?.backendCancel.signal || signal;
    const detachScope = transportMode === 'backend-job'
        ? backendJobMonitors.createScope(
            effectiveCancelSignal === signal ? null : signal,
            monitorGeneration ?? backendJobMonitors.captureGeneration(),
        )
        : null;

    if (transportMode !== 'frontend') {
        let backendStatus;
        try {
            backendStatus = await checkBackendPluginStatus({ signal });
        } catch (error) {
            detachScope?.dispose();
            if (signal?.aborted || error?.name === 'AbortError') {
                throw new NovelDrawError('已取消', ErrorType.ABORTED);
            }
            throw handleFetchError(error);
        }
        if (!backendStatus.ready) {
            detachScope?.dispose();
            throw new NovelDrawError('NovelAI 后端插件状态探测失败，请检查插件安装和网络连接', ErrorType.NETWORK);
        }
        if (transportMode === 'backend-job') {
            if (prepared.some(item => item.characterReferenceFile)) {
                try { await prepareNovelReferenceBackend(getRequestHeaders, signal); }
                catch (error) { detachScope.dispose(); throw error; }
            }
            if (!hasImageBackendJobsCapability(backendStatus)) {
                detachScope.dispose();
                throw new NovelDrawError(
                    IMAGE_JOBS_UNAVAILABLE_MESSAGE,
                    ErrorType.NETWORK,
                );
            }
            const backendRequest = compiledBatch
                ? {
                    provider: compiledBatch.provider,
                    context: compiledBatch.context,
                    delay: compiledBatch.delay,
                    items: compiledBatch.items,
                }
                : {
                    provider: 'novelai',
                    context: {
                        key: requestConfig.apiKey,
                        insecure: requestConfig.insecureTLS,
                    },
                    delay: {
                        min: Number(settings.requestDelay?.min) || DEFAULT_SETTINGS.requestDelay.min,
                        max: Number(settings.requestDelay?.max) || DEFAULT_SETTINGS.requestDelay.max,
                    },
                    items: prepared.map(item => ({
                        request: {
                            transport: item.transport,
                            url: item.apiUrl,
                            payload: item.payload,
                        },
                        timeout: requestConfig.timeout,
                    })),
                };
            const backendHandlers = {
                // 只有用户亲手取消才允许传导到后端；前端的其它停手理由都不能删掉
                // 一个已经在跑、已经付过钱的任务。没提供就退回本地信号（画廊等一次性调用）。
                cancelSignal: effectiveCancelSignal,
                detachSignal: detachScope.signal,
                onStateChange: (state, data) => reportImageBackendJobState(onStateChange, state, data),
                onItemReady: async ({ kind, response, ...details }) => {
                    const base64 = await decodeNovelBackendJobResult({ response, kind });
                    await onItemReady?.({ ...details, base64 });
                    outcomes[details.index] = { state: 'ready', base64 };
                },
                onItemSettled: async (item) => {
                    // 早先已交付并 ACK 过的项是成功事实，绝不能触发失败 UI；
                    // 它由恢复流程按记录的 imgId 从画廊还原。
                    if (item.alreadyDelivered === true) {
                        outcomes[item.index] = { state: 'consumed' };
                        return;
                    }
                    const error = item.source === 'frontend' ? item.error : backendItemError(item);
                    outcomes[item.index] = { state: item.state, error };
                    await onItemSettled?.({ ...item, error });
                },
            };
            let runResult;
            try {
                // 提供了恢复计划就走可恢复提交：先落交付日志、再 CAS 持久化占位符、
                // 复核租约、最后才 POST。缺了这套顺序，刷新回来就再也认不回这批图。
                runResult = await submitRecoverableImageJob({
                    client: imageBackendJobsClient,
                    provider: 'novelai',
                    request: backendRequest,
                    plan: recoverable.plan,
                    commitPlacements: recoverable.commitPlacements,
                    settlePlacements: recoverable.settlePlacements,
                    resolveSettlement: recoverable.resolveSettlement,
                    afterForget: recoverable.afterForget,
                    ...backendHandlers,
                });
            } catch (error) {
                if (error?.detached === true || error?.code === 'PENDING_JOB_LEASE_LOST') throw error;
                if (signal?.aborted) throw new NovelDrawError('已取消', ErrorType.ABORTED);
                if (error instanceof ImageBackendJobsError) {
                    const normalized = new NovelDrawError(
                        error.message,
                        error.status === 429 ? ErrorType.BUSY : ErrorType.NETWORK,
                    );
                    normalized.cause = error;
                    normalized.status = error.status;
                    normalized.code = error.code;
                    normalized.detached = error.detached === true;
                    throw normalized;
                }
                throw handleFetchError(error);
            } finally {
                detachScope.dispose();
            }
            return { mode: 'backend-job', outcomes, job: runResult.job, aborted: runResult.abortRequested };
        }

        const message = '当前使用逐张后端发送（后台批量任务未开启）';
        onStateChange?.('backend_legacy', { message });
    }

    await runSequentialImageBatch({
        count: requests.length, signal, onItemReady, onItemSettled,
        outcomes, normalizeError: handleFetchError,
        request: index => enqueueImageRequest(
            () => requestNovelImageWithRetry({
                request: () => executePreparedNovelRequest(prepared[index], requestConfig, signal),
                sendMode: requestConfig.sendMode,
                signal,
                // 429 是限速：等一个请求间隔再试，别把队列抖动直接报成失败。
                retryDelayMs: randomDelay(settings.requestDelay?.min, settings.requestDelay?.max),
                beforeRequest: () => onItemStarting?.({ index }),
            }),
            {
                signal,
                batchKey: queueBatch,
                onQueued: data => onStateChange?.('queued', { current: index + 1, total: prepared.length, ...data }),
                onStart: () => onStateChange?.('progress', { current: index + 1, total: prepared.length }),
                onCooldown: data => {
                    if (index + 1 >= prepared.length) return;
                    onStateChange?.('cooldown', {
                        duration: data.duration,
                        cooldownUntil: Date.now() + data.duration,
                        nextIndex: index + 2,
                        total: prepared.length,
                    });
                },
            },
        ),
    });
    return { mode: requestConfig.sendMode, outcomes, aborted: signal?.aborted === true };
}

async function generateNovelImage({ scene, characterPrompts, negativePrompt, params, vibeReferences, generationConfig, signal, queueBatch, onQueueStateChange }) {
    let image = null;
    let failure = null;
    const monitorGeneration = backendJobMonitors.captureGeneration();
    await runNovelImageBatch({
        requests: [{ scene, characterPrompts, negativePrompt, params, vibeReferences }],
        generationConfig,
        signal,
        monitorGeneration,
        queueBatch,
        onStateChange: (state, data) => {
            if (state === 'progress') onQueueStateChange?.('start', data);
            else onQueueStateChange?.(state, data);
        },
        onItemReady: ({ base64 }) => { image = base64; },
        onItemSettled: ({ error }) => { failure = error; },
    });
    if (image) return image;
    throw failure || new NovelDrawError('NovelAI 未返回图片', ErrorType.UNKNOWN);
}

export const novelPublicGeneration = {
    presetsKey: 'paramsPresets', selectedKey: 'selectedParamsPresetId',
    snapshot() {
        return settingsLoaded && settingsCache ? structuredClone(getRuntimeSettings())
            : NovelDrawStorage.getStrict(SERVER_FILE_KEY, null).then(saved => ({ ...normalizeSettings(saved || {}), timeout: getSharedDrawSettings().timeout }));
    },
    async generate(request, settings, { signal, onProgress, onPrepared }) {
        const preset = settings.paramsPresets.find(item => item.id === settings.selectedParamsPresetId) || settings.paramsPresets[0];
        if (!preset || !settings.apiKey) throw new MediaApiError('not_configured');
        const defaults = normalizeParamsPreset(DEFAULT_PARAMS_PRESET, 0).params;
        validateDrawInput(request, defaults, { isFixedSizeSupported: isNovelFixedDrawSize });
        const params = { ...DEFAULT_PARAMS_PRESET.params, ...preset.params, ...request.params };
        const model = String(params.model);
        const isV5 = isNovelV5Model(model);
        for (const [field, allowedIds] of [['v5QualityPresetId', V5_QUALITY_IDS], ['v5UcPresetId', V5_UC_IDS]]) {
            if (request.params?.[field] !== undefined && !allowedIds.includes(request.params[field])) throw new MediaApiError('invalid_request', { field: `params.${field}` });
        }
        const isV3 = model.includes('nai-diffusion-3') || model.includes('furry-3');
        const common = ['model', 'sampler', 'scheduler', 'steps', 'scale', 'width', 'height', 'seed'];
        const allowed = isV5 ? [...common, 'cfg_rescale', 'v5QualityPresetId', 'v5UcPresetId', 'transparentBackground']
            : isV3 ? [...common, 'ucPreset', 'sm', 'sm_dyn', 'decrisper']
                : [...common, 'ucPreset', 'qualityToggle', 'autoSmea', 'cfg_rescale', ...(model.includes('4-5') ? ['variety_boost'] : [])];
        for (const field of Object.keys(request.params || {})) {
            if (!allowed.includes(field)) throw new MediaApiError('unsupported_field', { field: `params.${field}` });
        }
        const requestConfig = snapshotNovelRequestConfig(settings, settings, DEFAULT_SETTINGS.timeout);
        const config = { ...requestConfig,
            overrideSize: request.params?.width !== undefined || request.params?.height !== undefined ? 'default' : requestConfig.overrideSize };
        let prepared, vibeReferences;
        try {
            // An explicit size belongs to this call, not the floating-panel size override.
            if (request.params?.width !== undefined || request.params?.height !== undefined) {
                const sized = prepareNovelImageRequest({ params }, requestConfig);
                params.width = request.params?.width ?? sized.payload.parameters.width;
                params.height = request.params?.height ?? sized.payload.parameters.height;
            }
            vibeReferences = await ensurePresetVibeReady(settings, { ...preset, params }, { signal });
            prepared = prepareNovelImageRequest({
                scene: joinTags(request.positivePrefix ?? preset.positivePrefix, request.prompt),
                negativePrompt: request.negativePrompt ?? preset.negativePrefix ?? '',
                characterPrompts: request.characterPrompts || [], params,
                vibeReferences,
            }, config);
        } catch (cause) { throw new MediaApiError('invalid_request', { cause }); }
        onPrepared?.({ presetId: preset.id, vibeNames: getNovelVibeNames(model, vibeReferences) });
        const cooldownMs = randomDelay(settings.requestDelay?.min, settings.requestDelay?.max);
        const result = await novelImageRequestQueue.enqueue(() => isNovelImageBackendJobEnabled(config)
            ? runPublicImageJob(imageBackendJobsClient, {
                provider: 'novelai', context: { key: config.apiKey, insecure: config.insecureTLS },
                delay: settings.requestDelay,
                items: [{ request: { transport: prepared.transport, url: prepared.apiUrl, payload: prepared.payload }, timeout: config.timeout }],
            }, { signal, onProgress })
            : executePreparedNovelRequest(prepared, config, signal), {
            signal, scope: 'public',
            cooldownMs,
            onQueued: data => onProgress?.({ state: 'queued', ...data }),
            onStart: () => onProgress?.({ state: 'generating' }),
        });
        return Array.isArray(result) ? result : [imageBlob(result)];
    },
};

// ═══════════════════════════════════════════════════════════════════════════
// 画师串预设缩略图候选
// ═══════════════════════════════════════════════════════════════════════════

// 把画廊记录压成小体积 JPEG dataURL，作为画师串预设缩略图候选项。
// 远程 savedUrl 跨域会污染画布导致导出失败，失败时返回空串由调用方跳过。
function createThumbnailDataUrlFromPreview(record, maxDim = 160) {
    return new Promise((resolve) => {
        const url = getPreviewDisplayUrl(record);
        if (!url || typeof Image === 'undefined') { resolve(''); return; }
        const img = new Image();
        img.onload = () => {
            try {
                const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
                const w = Math.max(1, Math.round(img.width * scale));
                const h = Math.max(1, Math.round(img.height * scale));
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                canvas.getContext('2d').drawImage(img, 0, 0, w, h);
                resolve(canvas.toDataURL('image/jpeg', 0.82));
            } catch {
                resolve('');
            }
        };
        img.onerror = () => resolve('');
        img.src = url;
    });
}

async function pushPresetThumbCandidates(iframe, { requestId, presetId, all }) {
    const { matched, others } = await getThumbnailCandidates(presetId);
    const limit = 60;
    const pool = (all ? [...matched, ...others] : matched).slice(0, limit);
    const images = [];
    for (const candidate of pool) {
        const record = await getPreview(candidate.imgId);
        if (!record) continue;
        const thumb = await createThumbnailDataUrlFromPreview(record);
        if (!thumb) continue;
        images.push({
            imgId: record.imgId,
            thumb,
            matched: Boolean(presetId) && record.presetId === String(presetId),
            timestamp: record.timestamp || 0,
            title: String(record.title || '').slice(0, 60),
            tags: String(record.tags || record.positive || '').slice(0, 120),
        });
    }
    postToIframe(iframe, {
        type: 'PRESET_THUMB_CANDIDATES_DATA',
        requestId,
        presetId: String(presetId || ''),
        images,
    }, 'LittleWhiteBox-NovelDraw');
}

// ═══════════════════════════════════════════════════════════════════════════
// 图片渲染
// ═══════════════════════════════════════════════════════════════════════════



function setImageState(container, state) {
    container.dataset.state = state;
    const imgEl = container.querySelector('img');
    const menuWrap = container.querySelector('.xb-nd-menu-wrap');
    const isBusy = state === ImageState.SAVING || state === ImageState.REFRESHING;

    if (imgEl) imgEl.style.opacity = isBusy ? '0.5' : '';
    if (menuWrap) {
        menuWrap.style.pointerEvents = isBusy ? 'none' : '';
        menuWrap.style.opacity = isBusy ? '0.3' : '';
    }
    container.style.border = state === ImageState.PREVIEW ? '1px dashed rgba(255,152,0,0.35)' : 'none';

    const dropdown = container.querySelector('.xb-nd-dropdown');
    if (dropdown) {
        const saveItem = dropdown.querySelector('[data-action="save-image"]');
        if (state === ImageState.PREVIEW && !saveItem) {
            // eslint-disable-next-line no-unsanitized/method -- Static draw-owned markup, without user input.
            dropdown.insertAdjacentHTML('afterbegin', IMAGE_SAVE_BUTTON_HTML);
        } else if (state !== ImageState.PREVIEW && saveItem) {
            saveItem.remove();
        }
    }

    container.querySelector('.xb-nd-indicator')?.remove();
    // eslint-disable-next-line no-unsanitized/method -- Static draw-owned markup, without user input.
    if (state === ImageState.SAVING) container.insertAdjacentHTML('afterbegin', IMAGE_SAVING_INDICATOR_HTML);
    else if (state === ImageState.REFRESHING) container.insertAdjacentHTML('afterbegin', '<div class="xb-nd-indicator"><i class="fa-solid fa-rotate" aria-hidden="true"></i> 生成中...</div>');
}

// ═══════════════════════════════════════════════════════════════════════════
// 图片导航
// ═══════════════════════════════════════════════════════════════════════════

async function navigateToImage(container, targetIndex) {
    const slotId = container.dataset.slotId;
    const historyCount = parseInt(container.dataset.historyCount) || 1;
    const currentIndex = parseInt(container.dataset.currentIndex) || 0;

    if (targetIndex < 0 || targetIndex >= historyCount || targetIndex === currentIndex) return;

    const previews = await getPreviewsBySlot(slotId);
    const successPreviews = previews.filter(hasPreviewImage);
    if (targetIndex >= successPreviews.length) return;

    const targetPreview = successPreviews[targetIndex];
    if (!targetPreview) return;

    const imgEl = container.querySelector('.xb-nd-img-wrap > img');
    if (!imgEl) return;

    const direction = targetIndex > currentIndex ? 'left' : 'right';
    imgEl.classList.add(`sliding-${direction}`);
    setTimeout(() => {
        void preloadPreviewDisplayUrl(targetPreview).catch(() => false);
    }, 0);

    await new Promise(r => setTimeout(r, 200));

    const newUrl = getPreviewDisplayUrl(targetPreview);
    imgEl.src = newUrl;
    container.dataset.imgId = targetPreview.imgId;
    container.dataset.tags = escapeHtml(targetPreview.tags || '');
    container.dataset.positive = escapeHtml(targetPreview.positive || '');
    container.dataset.title = escapeHtml(targetPreview.title || '');
    container.dataset.currentIndex = targetIndex;

    setImageState(container, targetPreview.savedUrl ? ImageState.SAVED : ImageState.PREVIEW);
    syncImageTitleElements(container, targetPreview.title);
    updateNavControls(container, targetIndex, historyCount);
    void warmSlotPreviewNeighbors(slotId, targetIndex).catch((caughtError) => { console.warn({ source: import.meta.url, operation: "navigateToImage" }, caughtError); });
    await setSlotSelection(slotId, targetPreview.imgId);
    if (targetPreview.savedUrl) {
        const messageId = parseInt(container.dataset.mesid);
        void syncNovelDrawSavedFromPreview(messageId, targetPreview, { slotId }).catch((caughtError) => { console.warn({ source: import.meta.url, operation: "navigateToImage" }, caughtError); });
    } else {
        const messageId = parseInt(container.dataset.mesid);
        void clearNovelDrawSavedEntry(messageId, slotId).catch((caughtError) => { console.warn({ source: import.meta.url, operation: "navigateToImage" }, caughtError); });
    }

    imgEl.classList.remove(`sliding-${direction}`);
    imgEl.classList.add(`sliding-in-${direction === 'left' ? 'left' : 'right'}`);

    await new Promise(r => setTimeout(r, 250));
    imgEl.classList.remove('sliding-in-left', 'sliding-in-right');
}

function updateNavControls(container, currentIndex, total) {
    const pill = container.querySelector('.xb-nd-nav-pill');
    if (pill) {
        pill.dataset.current = currentIndex;
        pill.dataset.total = total;
        const text = pill.querySelector('.xb-nd-nav-text');
        if (text) text.textContent = `${total - currentIndex} / ${total}`;
        const prevBtn = pill.querySelector('[data-action="nav-prev"]');
        const nextBtn = pill.querySelector('[data-action="nav-next"]');
        if (prevBtn) prevBtn.disabled = currentIndex >= total - 1;
        if (nextBtn) {
            nextBtn.disabled = false;
            nextBtn.title = currentIndex === 0 ? '重新生成' : '下一版本';
        }
    }
    const wrap = container.querySelector('.xb-nd-img-wrap');
    if (wrap) wrap.dataset.total = total;
}

// ═══════════════════════════════════════════════════════════════════════════
// 触摸滑动
// ═══════════════════════════════════════════════════════════════════════════

function handleTouchStart(e) {
    const wrap = e.target.closest('.xb-nd-img-wrap');
    if (!wrap) return;
    const total = parseInt(wrap.dataset.total) || 1;
    if (total <= 1) return;
    const touch = e.touches[0];
    touchState = {
        startX: touch.clientX,
        startY: touch.clientY,
        startTime: Date.now(),
        wrap,
        container: wrap.closest('.xb-nd-img'),
        moved: false
    };
}

function handleTouchMove(e) {
    if (!touchState) return;
    const touch = e.touches[0];
    const dx = touch.clientX - touchState.startX;
    const dy = touch.clientY - touchState.startY;
    if (!touchState.moved && Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        touchState.moved = true;
        e.preventDefault();
    }
    if (touchState.moved) e.preventDefault();
}

function handleTouchEnd(e) {
    if (!touchState || !touchState.moved) { touchState = null; return; }
    const touch = e.changedTouches[0];
    const dx = touch.clientX - touchState.startX;
    const dt = Date.now() - touchState.startTime;
    const { container } = touchState;
    const currentIndex = parseInt(container.dataset.currentIndex) || 0;
    const historyCount = parseInt(container.dataset.historyCount) || 1;
    const isSwipe = Math.abs(dx) > 50 || (Math.abs(dx) > 30 && dt < 300);
    if (isSwipe) {
        if (dx < 0 && currentIndex < historyCount - 1) observeBackgroundTask(navigateToImage(container, currentIndex + 1), { source: import.meta.url, operation: "handleTouchEnd" });
        else if (dx > 0 && currentIndex > 0) observeBackgroundTask(navigateToImage(container, currentIndex - 1), { source: import.meta.url, operation: "handleTouchEnd" });
    }
    touchState = null;
}

// ═══════════════════════════════════════════════════════════════════════════
// 事件委托与图片操作
// ═══════════════════════════════════════════════════════════════════════════

async function handleDelegatedClick(e) {
    const document = e.target.ownerDocument;
    const container = e.target.closest('.xb-nd-img');
    if (!container) {
        if (document.querySelector('.xb-nd-menu-wrap.open')) {
            const clickedMenuWrap = e.target.closest('.xb-nd-menu-wrap');
            if (!clickedMenuWrap) {
                document.querySelectorAll('.xb-nd-menu-wrap.open').forEach(w => w.classList.remove('open'));
            }
        }
        return;
    }

    const actionEl = e.target.closest('[data-action]');
    const action = actionEl?.dataset?.action;
    if (!action) return;

    e.preventDefault();
    e.stopImmediatePropagation();

    switch (action) {
        case 'toggle-controls':
            toggleImageCardControls(container);
            break;
        case 'toggle-menu': {
            const wrap = container.querySelector('.xb-nd-menu-wrap');
            if (!wrap) break;
            document.querySelectorAll('.xb-nd-menu-wrap.open').forEach(w => {
                if (w !== wrap) w.classList.remove('open');
            });
            wrap.classList.toggle('open');
            break;
        }
        case 'open-gallery':
            container.querySelector('.xb-nd-menu-wrap')?.classList.remove('open');
            await handleImageClick(container);
            break;
        case 'refresh-image':
            container.querySelector('.xb-nd-menu-wrap')?.classList.remove('open');
            await refreshSingleImage(container);
            break;
        case 'save-image':
            container.querySelector('.xb-nd-menu-wrap')?.classList.remove('open');
            await saveSingleImage(container);
            break;
        case 'edit-tags':
            container.querySelector('.xb-nd-menu-wrap')?.classList.remove('open');
            observeBackgroundTask(toggleEditPanel(container, true), { source: import.meta.url, operation: 'handleDelegatedClick' });
            break;
        case 'save-tags':
            await saveEditedTags(container);
            break;
        case 'cancel-edit':
            observeBackgroundTask(toggleEditPanel(container, false), { source: import.meta.url, operation: 'handleDelegatedClick' });
            break;
        case 'retry-image':
            await retryFailedImage(container);
            break;
        case 'retry-floor-failed':
            await retryFloorFailedImageCards("novelai", container, resolveNovelImageTransport(getRuntimeSettings()) !== 'backend-job');
            break;
        case 'restore-image':
            await restoreImageCard(container);
            break;
        case 'save-tags-retry':
            await saveTagsAndRetry(container);
            break;
        case 'remove-placeholder':
            await removePlaceholder(container);
            break;
        case 'remove-floor-failed':
            await removeFloorFailedImageCards(container);
            break;
        case 'delete-image':
            container.querySelector('.xb-nd-menu-wrap')?.classList.remove('open');
            await deleteImageFromCard(container);
            break;
        case 'nav-prev': {
            const i = parseInt(container.dataset.currentIndex) || 0;
            const t = parseInt(container.dataset.historyCount) || 1;
            if (i < t - 1) await navigateToImage(container, i + 1);
            break;
        }
        case 'nav-next': {
            const i = parseInt(container.dataset.currentIndex) || 0;
            if (i > 0) await navigateToImage(container, i - 1);
            else await refreshSingleImage(container);
            break;
        }
    }
}

let imageDelegationDispose = null;
function setupEventDelegation() {
    imageDelegationDispose ??= bindImageCardEvents([
        ['click', handleDelegatedClickEvent, { capture: true }],
        ['touchstart', handleTouchStart, { passive: true }],
        ['touchmove', handleTouchMove, { passive: false }],
        ['touchend', handleTouchEnd, { passive: true }],
    ]);
}

async function handleImageClick(container) {
    const slotId = container.dataset.slotId;
    const messageId = parseInt(container.dataset.mesid);
    await openGallery(slotId, messageId, {
        onUse: (sid, msgId, selected, historyCount) => {
            const cont = container.isConnected && container.dataset.slotId === sid ? container : null;
            if (cont) {
                cont.querySelector('img').src = getPreviewDisplayUrl(selected);
                cont.dataset.imgId = selected.imgId;
                cont.dataset.tags = escapeHtml(selected.tags || '');
                cont.dataset.positive = escapeHtml(selected.positive || '');
                setImageState(cont, selected.savedUrl ? ImageState.SAVED : ImageState.PREVIEW);
                updateNavControls(cont, 0, historyCount);
                cont.dataset.currentIndex = '0';
                cont.dataset.historyCount = String(historyCount);
            }
            if (selected?.savedUrl) {
                void syncNovelDrawSavedFromPreview(msgId, selected, { slotId: sid }).catch((caughtError) => { console.warn({ source: import.meta.url, operation: "onUse" }, caughtError); });
            } else {
                void clearNovelDrawSavedEntry(msgId, sid).catch((caughtError) => { console.warn({ source: import.meta.url, operation: "onUse" }, caughtError); });
            }
        },
        onSave: (imgId, url) => {
            const cont = container.isConnected && container.dataset.imgId === imgId ? container : null;
            if (cont) {
                setImageState(cont, ImageState.SAVED);
            }
            void getPreview(imgId)
                .then(preview => {
                    if (!preview) return;
                    if (cont) cont.querySelector('img').src = getPreviewDisplayUrl(preview);
                    return syncNovelDrawSavedFromPreview(messageId, preview, { savedUrl: url });
                })
                .catch(e => {
                    console.warn('[NovelDraw] 保存后的楼层持久化失败:', e);
                });
        },
    });
}

async function toggleEditPanel(container, show) {
    const editPanel = container.querySelector('.xb-nd-edit');
    const btnsPanel = container.querySelector('.xb-nd-btns') || container.querySelector('.xb-nd-failed-btns');

    if (!editPanel) return;

    const origLabel = editPanel.querySelector('[data-draw-edit-label]');
    const origTextarea = Array.from(editPanel.children).find(el =>
        el.tagName === 'TEXTAREA' && !el.dataset.type
    );

    if (show) {
        let preview;
        try { preview = await readCardTagEditor(container); }
        catch (error) {
            console.error(DRAW_SLOT_COPY.tagReadFailed, error);
            drawNotify.error(error.message, undefined, { timeOut: 2500 });
            return;
        }
        const currentTags = preview?.tags ?? container.dataset.tags ?? '';

        if (origLabel) origLabel.style.display = 'none';
        if (origTextarea) origTextarea.style.display = 'none';

        let scrollWrap = editPanel.querySelector('.xb-nd-edit-scroll');
        if (!scrollWrap) {
            scrollWrap = document.createElement('div');
            scrollWrap.className = 'xb-nd-edit-scroll';
            editPanel.insertBefore(scrollWrap, editPanel.firstChild);
        }

        scrollWrap.replaceChildren();
        appendTagEditGroup(scrollWrap, { label: '场景', value: currentTags, type: 'scene' });
        for (const group of getCharacterTagEditGroups(preview?.characterPrompts)) appendTagEditGroup(scrollWrap, group);
        if (btnsPanel) {
            btnsPanel.style.opacity = '0.3';
            btnsPanel.style.pointerEvents = 'none';
        }

        showDrawTagEditor(editPanel);

    } else {
        const scrollWrap = editPanel.querySelector('.xb-nd-edit-scroll');
        if (scrollWrap) scrollWrap.remove();

        if (origLabel) origLabel.style.display = '';
        if (origTextarea) {
            origTextarea.style.display = '';
            origTextarea.value = container.dataset.tags || '';
        }

        editPanel.style.display = 'none';
        if (btnsPanel) {
            btnsPanel.style.opacity = '';
            btnsPanel.style.pointerEvents = '';
        }
    }
}

async function saveEditedTags(container) {
    try {
        const { notice } = await persistCardTagEdits(container, (tags, characters, record) => {
            const preset = getActiveParamsPreset();
            return { positive: joinTags(preset?.positivePrefix, tags),
                negativePrompt: record?.negativePrompt ?? preset?.negativePrefix ?? '' };
        });
        observeBackgroundTask(toggleEditPanel(container, false), { source: import.meta.url, operation: 'saveEditedTags' });
        drawNotify.success(notice, undefined, { timeOut: 2500 });
        return true;
    } catch (error) {
        console.error(DRAW_SLOT_COPY.tagSaveFailed, error);
        drawNotify.error(error.message, undefined, { timeOut: 2500 });
        return false;
    }
}

async function refreshSingleImage(container) {
    try { await withDrawActionFeedback(container, () => redrawImageCard("novelai", container)); }
    catch (error) { console.error(DRAW_SLOT_COPY.redrawFailed, error); drawNotify.error(error.message); }
}

async function saveSingleImage(container) {
    const imgId = container.dataset.imgId;
    const slotId = container.dataset.slotId;
    const currentState = container.dataset.state;
    if (currentState !== ImageState.PREVIEW) return;
    const messageId = parseInt(container.dataset.mesid);
    const preview = await getPreview(imgId);
    if (!preview?.base64) { alert('图片数据丢失，请刷新'); return; }
    setImageState(container, ImageState.SAVING);
    try {
        const charName = preview.characterName || getChatCharacterName();
        const image = getBase64ImagePayload(preview.base64);
        const url = await saveImageToServer({ base64: image.base64, charName, fileName: `novel_${imgId}`, format: image.format });
        preview.savedUrl = url;
        if (!await updatePreviewSavedUrl(imgId, url)) return;
        await setSlotSelection(slotId, imgId);
        await syncNovelDrawSavedFromPreview(messageId, preview, { slotId, savedUrl: url });
        container.querySelector('img').src = getPreviewDisplayUrl(preview);
        setImageState(container, ImageState.SAVED);
        container.dataset.imgId = preview.imgId;
        drawNotify.success(`已保存到: ${url}`, undefined, { timeOut: 5000 });
    } catch (e) {
        console.error('[NovelDraw] 保存失败:', e);
        alert('保存失败: ' + e.message);
        setImageState(container, ImageState.PREVIEW);
    }
}

async function retryFailedImage(container) {
    await refreshSingleImage(container);
}

async function saveTagsAndRetry(container) {
    await withDrawActionFeedback(container, async () => {
        if (await saveEditedTags(container)) await retryFailedImage(container);
    });
}

async function removePlaceholder(container) {
    if (!confirm(DRAW_SLOT_COPY.removeConfirm)) return;
    try { await removeChatImageSlot(container); }
    catch (error) { console.error(DRAW_SLOT_COPY.removeFailed, error); drawNotify.error(error.message); }
}

function notifyNovelDrawAfterAi(data, source) {
    const context = getContext();
    const chatId = String(context?.chatId || '');
    const chat = context?.chat || [];
    if (!chatId || !chat.length) return;

    const messageId = source === 'generation_ended'
        ? (chat.length - 1)
        : (typeof data === 'number' ? data : data?.messageId ?? data?.mesId);
    if (!Number.isFinite(messageId) || messageId < 0) return;

    const message = chat[messageId];
    if (!message || message.is_user) return;

    notifyAfterAiHint({
        chatId,
        messageId,
        source,
        kind: MODULE_KEY,
    });
}

// ═══════════════════════════════════════════════════════════════════════════
// 多图生成
// ═══════════════════════════════════════════════════════════════════════════

function buildTextSourceGalleryMeta(options = {}) {
    const source = String(options.source || '').trim();
    if (source === 'ebook') {
        const bookId = String(options.bookId || '').trim();
        const bookTitle = String(options.bookTitle || options.title || '未命名书稿').trim() || '未命名书稿';
        const chapterPath = String(options.chapterPath || '').trim();
        const chapterTitle = String(options.chapterTitle || options.title || chapterPath || '章节').trim() || '章节';
        return {
            source,
            bookId,
            bookTitle,
            chapterPath,
            chapterTitle,
            chatId: bookId ? `ebook:${bookId}` : 'ebook',
            characterName: `电纸书 / ${bookTitle}`,
            messageId: `ebook:${bookId || 'unknown'}:${chapterPath || chapterTitle}`,
        };
    }
    if (source === 'tavern') {
        const sessionId = String(options.sessionId || '').trim();
        const messageOrder = Number.isFinite(Number(options.messageOrder))
            ? Math.max(0, Math.floor(Number(options.messageOrder)))
            : null;
        const role = String(options.role || options.title || 'assistant').trim() || 'assistant';
        return {
            source,
            chatId: sessionId || 'tavern',
            characterName: String(options.characterName || '小白酒馆').trim() || '小白酒馆',
            messageId: sessionId
                ? `tavern:${sessionId}:${messageOrder ?? role}`
                : `tavern:${messageOrder ?? role}`,
        };
    }
    const context = getContext();
    return {
        chatId: String(options.chatId || context.chatId || context.characterId || 'unknown'),
        characterName: String(options.characterName || getChatCharacterName()),
    };
}

async function maybeAutoLearnFromTasks(tasks = [], settings = {}) {
    if (!settings.autoLearnCharacters) return;
    try {
        const tagsCopy = JSON.parse(JSON.stringify(settings.characterTags || []));
        const settingsCopy = { ...settings, characterTags: tagsCopy };
        const learnResult = autoLearnFromTasks(tasks, settingsCopy);
        if (!learnResult.ops.length) return;
        // 学习用的是任务开始时的快照；写回时把操作列表合并到保存时最新的角色库，
        // 任务期间用户的整理（分组、移动、复制、删除、导入、启停）原样保留。
        const mergeOptions = {
            mode: settings.autoLearnMode || 'new_only',
            resolve: resolveAutoLearnCharacter,
            fillExisting: fillExistingCharacterFromCandidate,
        };
        const probe = mergeAutoLearnOps(
            characterLibraryFromSettings(getSharedDrawSettings()),
            learnResult.ops,
            mergeOptions,
        );
        if (!probe.changed) return;
        const parts = [];
        if (probe.created.length) parts.push(`新角色: ${probe.created.join(', ')}`);
        if (probe.updated.length) parts.push(`更新: ${probe.updated.join(', ')}`);
        const msg = `已学习 ${parts.join(' | ')}`;
        const ok = await updateSharedSettingsPersistent((draft) => {
            const merged = mergeAutoLearnOps(characterLibraryFromSettings(draft), learnResult.ops, mergeOptions);
            if (merged.changed) draft.characterTags = merged.characters;
        }, msg);
        if (ok && overlayCreated && frameReady) observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'maybeAutoLearnFromTasks' });
    } catch (e) {
        console.warn('[NovelDraw] 自动学习角色失败:', e);
    }
}

// 后台 Planner 的角色事实随 handoff 进入短生命周期 journal。接管转 active 前
// 在浏览器侧复用原有学习逻辑；该逻辑只新增角色/补空字段，重复执行保持幂等。
export async function applyNovelDrawRunAutoLearn(record = {}) {
    const metadata = (Array.isArray(record.items) ? record.items : [])
        .map(item => item.previewMetadata?.providerMetadata)
        .find(value => Array.isArray(value?.autoLearnCharacters)
            && value.autoLearnCharacters.length > 0);
    if (!metadata) return;
    const tasks = (Array.isArray(record.items) ? record.items : []).map(item => ({
        chars: JSON.parse(JSON.stringify(
            Array.isArray(item.previewMetadata?.providerMetadata?.autoLearnCharacters)
                ? item.previewMetadata.providerMetadata.autoLearnCharacters
                : [],
        )),
    })).filter(task => task.chars.length > 0);
    if (tasks.length === 0) return;
    try {
        await loadSettings();
        await loadSharedDrawSettings();
        await maybeAutoLearnFromTasks(tasks, {
            ...getRuntimeSettings(),
            autoLearnCharacters: true,
            autoLearnMode: metadata.autoLearnMode,
        });
    } catch (error) {
        // 自动学习是已有的 best-effort 辅助行为，不能阻断已付费图片的接管。
        console.warn('[NovelDraw] 后台规划角色自动学习失败:', error);
    }
}


// 彩蛋防撞车：读取本聊天最近的彩蛋标题喂给规划器（未开彩蛋或读取失败都返回空数组，不挡主流程）。
async function collectEasterEggHistory({ chatId, beforeMessageId = null } = {}) {
    if (!chatId || getSharedDrawSettings()?.easterEggEnabled !== true) return [];
    try {
        return await getRecentEasterEggTitles({ chatId, beforeMessageId, limit: 10 });
    } catch (e) {
        console.warn('[NovelDraw] 读取彩蛋历史失败:', e);
        return [];
    }
}

async function buildNovelScenePlannerOptions({
    sceneSource,
    presentCharacters,
    settings,
    preset,
    signal,
    useWorldbook = true,
    onStateChange,
    continuityText = '',
    continuityRecords = null,
    easterEggHistory = null,
}) {
    let worldbookEntries = null;
    const customPrompts = getActivePromptPreset(settings) || DEFAULT_PROMPT_CONFIG;
    const model = preset.params?.model || DEFAULT_PARAMS_PRESET.params.model;
    const capability = getNovelModelCapability(model);
    if (useWorldbook && settings.worldbooks?.enabled && settings.worldbooks.uploadedBooks?.length) {
        const processor = new WorldbookProcessor();
        const charNames = presentCharacters.map(c => c.name).join(' ');
        const allEntries = settings.worldbooks.uploadedBooks.flatMap(b => b.entries || []);
        worldbookEntries = processor.processFromEntries({
            entries: allEntries,
            contextText: `${sceneSource.content} ${charNames}`,
            keywordFilterMode: settings.worldbooks.keywordFilterMode || 'auto',
        });
    }

    return {
        sceneSource,
        presentCharacters,
        continuityText,
        // 规划解析完之后的收尾（补没写的衣着、去重）：随规划数据一起送出，浏览器和后台 Draw Run 都在共用的执行函数里做。
        refine: {
            dedupe: true,
            ...(continuityRecords ? {
                continuity: {
                    entries: buildContinuityEntries({ records: continuityRecords, presentCharacters, maxEntries: settings.continuityMaxEntries }),
                    maxEntries: settings.continuityMaxEntries,
                },
            } : {}),
        },
        useWorldInfo: useWorldbook && settings.useWorldInfo,
        customPrompts,
        promptDefaults: DEFAULT_PROMPT_CONFIG,
        worldbookEntries,
        // 悬浮菜单“数目”覆盖优先于参数预设；覆盖为空时沿用预设（0 = 不指定）。
        maxImages: resolveEffectiveMaxImages(settings, preset),
        easterEgg: settings.easterEggEnabled === true,
        easterEggHistory: Array.isArray(easterEggHistory) ? easterEggHistory : [],
        maxCharactersPerImage: preset.maxCharactersPerImage || 0,
        absoluteMaxCharactersPerImage: capability.maxCharactersPerImage,
        modelGuide: getEffectiveNovelModelGuide(model, customPrompts),
        plannerProfile: getNovelPlannerProfile(model),
        plannerRetry: { maxRetries: settings.plannerMaxRetries },
        // 请求结构里有启用且附带工具的消息时，由浏览器沙盒执行工具代码；没有就不创建宿主。
        ...(typeof document !== 'undefined' && collectToolBlocks(normalizeLayout(customPrompts?.layout).layout).length
            ? { customToolHost: createSandboxToolHost({ document }) }
            : {}),
        onDiagnosticUpdate: diagnostic => onStateChange?.('llm', toScenePlannerProgress(diagnostic)),
        signal,
    };
}

async function buildTextSourceTasks(options) {
    const easterEggHistory = await collectEasterEggHistory({ chatId: buildTextSourceGalleryMeta(options).chatId });
    return generateAndParseScenePlan(await buildNovelScenePlannerOptions({ ...options, easterEggHistory }));
}

function detectNovelPresentCharacters(text, settings) {
    return detectPresentCharacters(text, characterLibraryFromSettings(settings), { includeLibraryIdentity: true });
}

async function generateImagesFromText(options = {}) {
    const monitorGeneration = backendJobMonitors.captureGeneration();
    const text = String(options.text || '');
    if (!text.trim()) throw new NovelDrawError('正文内容为空，无法配图', ErrorType.PARSE);
    const galleryMeta = buildTextSourceGalleryMeta(options);
    const messageId = String(options.messageId || galleryMeta.messageId || `text:${Date.now()}`);
    const job = createGenerationJob(messageId, { scope: 'text' });
    const forwardExternalAbort = () => {
        job.abortReason ||= 'user';
        job.backendCancel.abort();
        job.controller.abort();
    };
    options.signal?.addEventListener('abort', forwardExternalAbort, { once: true });
    if (options.signal?.aborted) forwardExternalAbort();

    let releaseReferences;
    try {
        await loadSettings();
        await loadSharedDrawSettings();
        ensureStyles();
        await openDB();

        const signal = job.controller.signal;
        const settings = cloneSettingsObject(getRuntimeSettings());
        const preset = cloneSettingsObject(getActiveParamsPreset());
        if (!preset) throw new NovelDrawError('无可用的 NovelAI 参数预设', ErrorType.PARSE);

        const filterRules = settings.messageFilterRules?.length
            ? settings.messageFilterRules
            : DEFAULT_MESSAGE_FILTER_RULES;
        const sceneSource = createSceneSource(text, { filterRules });
        if (!sceneSource.content) throw new NovelDrawError('正文内容为空（可能被过滤规则清空）', ErrorType.PARSE);

        const presentCharacters = detectNovelPresentCharacters(sceneSource.content, settings);
        releaseReferences = holdNovelPlanningReferences(settings, preset, presentCharacters);
        // 文本配图（书库/小白X 等入口）没有聊天归属，不读写酒馆聊天的上镜锚点，避免多来源记忆互相污染
        const continuityText = '';
        job.phase = 'llm';
        options.onStateChange?.('llm', toScenePlannerProgress());
        if (signal.aborted) throw new NovelDrawError('已取消', ErrorType.ABORTED);

        let tasks = [];
        try {
            tasks = await buildTextSourceTasks({
                sceneSource,
                presentCharacters,
                settings,
                preset,
                signal,
                useWorldbook: !!options.useWorldbook,
                onStateChange: options.onStateChange,
                continuityText,
            });
        } catch (e) {
            console.error('[NovelDraw] 文本配图场景分析失败:', e);
            if (signal.aborted) throw new NovelDrawError('已取消', ErrorType.ABORTED);
            throw e;
        }

        if (signal.aborted) throw new NovelDrawError('已取消', ErrorType.ABORTED);
        await maybeAutoLearnFromTasks(tasks, settings);

        const images = new Array(tasks.length);
        let successCount = 0;
        job.phase = 'gen';
        options.onStateChange?.('gen', { current: 0, total: tasks.length });

        const vibeReferences = await ensurePresetVibeReady(settings, preset, { signal });
        const vibeNamesForStore = vibeReferences.map(v => v.name).filter(Boolean).join('、');
        const eggExtras = await buildEasterEggTaskOverrides({ settings, tasks, preset, signal });
        const compiledBatch = compileNovelScenePlan(
            tasks,
            applyEasterEggOverridesToRecipe(createNovelGenerationRecipe({
                settings,
                preset,
                itemCount: tasks.length,
                resolveForBackend: settings.sendMode === 'backend',
                vibeReferences,
            }), eggExtras),
        );
        const batchItems = compiledBatch.artifacts.map(({ task, promptData }) => {
            const { scene, characterPrompts, negativePrompt } = promptData;
            const isEgg = task?.kind === EASTER_EGG_TASK_KIND && eggExtras.eggPreset;
            const itemPreset = isEgg ? eggExtras.eggPreset : preset;
            return {
                task,
                slotId: generateSlotId(),
                scene,
                characterPrompts,
                tagsForStore: task.scene || '',
                negativePrompt,
                presetId: itemPreset.id,
                presetName: itemPreset.name,
                vibeNames: isEgg ? eggExtras.eggVibeNames : vibeNamesForStore,
                isEasterEgg: isEgg,
                request: {
                    scene,
                    characterPrompts,
                    negativePrompt,
                    params: itemPreset.params || {},
                },
            };
        });
        const batchResult = await runNovelImageBatch({
            requests: batchItems.map(item => item.request),
            compiledBatch,
            signal,
            monitorGeneration,
            queueBatch: job,
            onStateChange: options.onStateChange,
            onItemReady: async ({ index, base64 }) => {
                const item = batchItems[index];
                const imgId = generateImgId();
                await storePreview({
                    ...galleryMeta,
                    imgId,
                    slotId: item.slotId,
                    messageId,
                    base64,
                    tags: item.tagsForStore,
                    positive: item.scene,
                    orientation: item.task.orientation ?? null,
                    title: item.task.title,
                    characterPrompts: item.characterPrompts,
                    negativePrompt: item.negativePrompt,
                    presetId: item.presetId,
                    presetName: item.presetName,
                    vibeNames: item.vibeNames,
                    easterEgg: item.isEasterEgg === true,
                });
                await setSlotSelection(item.slotId, imgId);
                observeBackgroundTask(autoSaveDeliveredImage({ imgId, slotId: item.slotId, filePrefix: imageFilePrefix("novelai") }), { source: import.meta.url, operation: "autoSaveDeliveredImage" });
                successCount++;
                images[index] = {
                    slotId: item.slotId,
                    imgId,
                    placement: item.task.placement,
                    tags: item.tagsForStore,
                    positive: item.scene,
                    negativePrompt: item.negativePrompt,
                    displayUrl: getPreviewDisplayUrl({ imgId, base64 }),
                    success: true,
                };
            },
            onItemSettled: async ({ index, state, error }) => {
                if (state === 'cancelled') return;
                const item = batchItems[index];
                console.error(`[NovelDraw] 文本配图 ${index + 1} 失败:`, error);
                const errorType = classifyError(error);
                await storeFailedPlaceholder({
                    ...galleryMeta,
                    slotId: item.slotId,
                    messageId,
                    tags: item.tagsForStore,
                    positive: item.scene,
                    errorType: errorType.code,
                    errorMessage: errorType.desc,
                    vibeNames: item.vibeNames,
                    characterPrompts: item.characterPrompts,
                    orientation: item.task.orientation ?? null,
                    title: item.task.title,
                    negativePrompt: item.negativePrompt,
                    presetId: item.presetId,
                    presetName: item.presetName,
                    easterEgg: item.isEasterEgg === true,
                });
                images[index] = {
                    slotId: item.slotId,
                    placement: item.task.placement,
                    tags: item.tagsForStore,
                    positive: item.scene,
                    negativePrompt: item.negativePrompt,
                    success: false,
                    error: errorType,
                };
            },
        });

        const aborted = signal.aborted || batchResult.aborted === true;
        options.onStateChange?.('success', { success: successCount, total: tasks.length, aborted });
        return {
            ok: true,
            source: options.source || 'text',
            success: successCount,
            total: tasks.length,
            images: images.filter(Boolean),
            sourceHash: sceneSource.sourceHash,
            aborted,
        };
    } finally {
        releaseReferences?.();
        options.signal?.removeEventListener('abort', forwardExternalAbort);
        releaseGenerationJob(job);
    }
}

let preparedImageDispose = null;

async function runPreparedNovelSlots(input) {
    const { ctx, message, messageId, sourceText, onStateChange } = input;
    const job = input.job || createGenerationJob(messageId);
    let releaseReferences;
    try {
        const settings = input.settings || cloneSettingsObject(getRuntimeSettings());
        const preset = input.preset || cloneSettingsObject(getActiveParamsPreset());
        const vibeReferences = await ensurePresetVibeReady(settings, preset, {
            signal: job.controller.signal,
        });
        const vibeNames = vibeReferences.map(v => v.name).filter(Boolean).join('、');
        // 彩蛋预设只按任务 kind 匹配，不需要先拿朝向，直接用 input.tasks 判定。
        const eggExtras = await buildEasterEggTaskOverrides({
            settings, tasks: input.tasks, preset, skipVibes: input.manual === true,
            signal: job.controller.signal,
        });
        const recipe = applyEasterEggOverridesToRecipe(createNovelGenerationRecipe({
            settings,
            preset,
            itemCount: input.tasks.length,
            vibeReferences,
            resolveForBackend: resolveNovelImageTransport(settings) !== 'frontend',
        }), eggExtras);
        if (!input.manual) releaseReferences = holdNovelReferenceFiles(getCurrentUserHandle(),
            getSelectedNovelReferenceFiles(input.tasks, recipe));
        const tasks = await resolveImageTaskOrientations(input.tasks, recipe.overrideSize, job.controller.signal);
        const prepared = prepareImageInput('novelai', tasks, recipe);
        const compiledBatch = prepared.compiledBatch;
        const requests = prepared.requests;
        // 原始角色快照随每张图入库：锚点只在图片实际生成成功后生效（含手动槽位逐张生成），
        // 失败/被丢弃的计划不进锚点
        const metadata = prepared.metadata.map((data, index) => ({
            ...data,
            continuityChars: tasks[index]?.kind === EASTER_EGG_TASK_KIND || !Array.isArray(tasks[index]?.chars)
                ? []
                : tasks[index].chars,
            ...(index === eggExtras.eggIndex && eggExtras.eggPreset ? {
                presetId: eggExtras.eggPreset.id,
                presetName: eggExtras.eggPreset.name,
                vibeNames: eggExtras.eggVibeNames,
            } : {}),
        }));
        job.phase = 'gen';
        const monitorGeneration = backendJobMonitors.captureGeneration();
        return await submitPreparedChatImages({
            ctx, message, messageId, sourceText, tasks, metadata, swipeIndex: input.swipeIndex,
            manual: input.manual === true,
            nativeMessage: input.nativeMessage, onPrepared: input.onPrepared, placementSource: input.placementSource, filePrefix: imageFilePrefix("novelai"),
            backend: resolveNovelImageTransport(settings) === 'backend-job',
            signal: job.controller.signal, onStateChange, onPlacement: input.onPlacement,
            run: handlers => runNovelImageBatch({
                ...handlers, requests, compiledBatch, generationConfig: settings,
                backendCancelSignal: job.backendCancel.signal, monitorGeneration, queueBatch: job,
            }),
        });
    } finally {
        releaseReferences?.();
        if (!input.job) releaseGenerationJob(job);
    }
}

async function generateAndInsertImages({
    messageId,
    onStateChange,
    automatic = false,
}) {

    const job = createGenerationJob(messageId);
    onStateChange = observeFloorImageJob(job, { getCurrentContext: getContext, onStateChange, classifyError });

    let releaseReferences;
    try {
        await loadSettings();
        await loadSharedDrawSettings();
        const { ctx, message, messageId: liveId } = resolveFloorImageJobTarget(job, getContext());
        messageId = liveId;
        if (!message) throw new NovelDrawError('消息不存在', ErrorType.PARSE);

        const signal = job.controller.signal;
        const settings = cloneSettingsObject(getRuntimeSettings());
        const preset = cloneSettingsObject(getActiveParamsPreset());

        const filterRules = settings.messageFilterRules?.length
            ? settings.messageFilterRules
            : DEFAULT_MESSAGE_FILTER_RULES;
        const sceneSource = createSceneSource(
            normalizeMessageSceneSourceText(message.mes),
            { filterRules },
        );
        if (!sceneSource.content) throw new NovelDrawError('消息内容为空（可能被过滤规则清空）', ErrorType.PARSE);

        const presentCharacters = detectNovelPresentCharacters(sceneSource.content, settings);

        // 手动模式只落槽位，点击生图时才读取当时的参考图。
        const manualSlots = getSharedDrawSettings().autoGenerateImages === false;
        if (!manualSlots) releaseReferences = holdNovelPlanningReferences(settings, preset, presentCharacters);

        // 上镜锚点：从图片记录重建——只取本聊天、目标楼层之前、当前分支上成功生成的图，
        // 删楼/切分支/删图后锚点自然失效，不再单独维护历史账本。
        const continuityRecords = settings.continuityEnabled === false
            ? []
            : applyContinuityEdits(await getContinuityImageRecords({
                chat: ctx.chat,
                beforeMessageId: messageId,
                maxFloors: settings.continuityMaxFloors,
            }), readContinuityEdits(ctx), { beforeMessageId: messageId });
        const continuityText = settings.continuityEnabled === false
            ? ''
            : buildContinuityBlockForRequest({
                records: continuityRecords,
                presentCharacters,
                bodyText: sceneSource.content,
                maxEntries: settings.continuityMaxEntries,
            });
        // 彩蛋防撞车：本楼层之前的彩蛋标题，规划时要求避开重复题材。
        const easterEggHistory = await collectEasterEggHistory({ chatId: getContext().chatId, beforeMessageId: messageId });

        if (!manualSlots && isNovelImageBackendJobEnabled(settings)) {
            job.phase = 'submitting';
            // 只携带用户已手动取得的 Vibe 编码；生成任务不自动发起收费编码。
            const vibeReferences = await ensurePresetVibeReady(settings, preset, { signal });
            const possibleReferences = getPotentialNovelReferenceFiles(presentCharacters, {
                params: preset?.params,
                knownCharacters: selectEnabledCharacters(characterLibraryFromSettings(settings)),
                vibeReferences,
                preferCharacterReference: preset?.vibe?.preferCharacterReference,
            });
            // 彩蛋专用预设的 Vibe 同样在提交前备好；覆盖块随 recipe 提交，后端编译层按 kind 命中
            const eggExtras = await buildEasterEggTaskOverrides({ settings, preset, signal });
            return await submitProviderDrawRun({
                ctx,
                message,
                messageId,
                provider: DRAW_RUN_PROVIDER,
                signal,
                preparePlanner: async ({ maxPlanImages }) => {
                    if (possibleReferences.length) await prepareNovelReferenceBackend(getRequestHeaders, signal);
                    job.phase = 'llm';
                    return prepareScenePlannerInput({
                        executionTarget: 'server',
                        ...await buildNovelScenePlannerOptions({
                            sceneSource,
                            presentCharacters,
                            settings,
                            preset,
                            signal,
                            onStateChange,
                            continuityText,
                            continuityRecords,
                            easterEggHistory,
                        }),
                        maxPlanImages,
                    });
                },
                createGenerationRecipe: prepared => applyEasterEggOverridesToRecipe(createNovelGenerationRecipe({
                    settings,
                    preset,
                    itemCount: prepared.planner.validationContext.maxPlanImages,
                    vibeReferences,
                    resolveForBackend: true,
                }), eggExtras),
                automatic,
                getCurrentContext: getContext,
                syncActiveSwipe: syncMesToSwipe,
                isMessageBeingEdited,
                onStateChange,
            });
        }

        job.phase = 'llm';
        onStateChange?.('llm', toScenePlannerProgress());

        if (signal.aborted) throw new NovelDrawError('已取消', ErrorType.ABORTED);

        let tasks = [];
        try {
            // 规划期间正文若被改动，按最新正文重新规划（指数退避，次数同 Agent 重试设置）。
            tasks = await retryScenePlanning(async (retryNumber) => {
                let source = { sceneSource, presentCharacters };
                if (retryNumber) {
                    // 换了楼层/分支就不再重试：这里会抛出原有的“原文或分支已变化”。
                    resolveFloorImageJobTarget(job, getContext());
                    const refreshed = createSceneSource(normalizeMessageSceneSourceText(message.mes), { filterRules });
                    if (!refreshed.content) throw new NovelDrawError('消息内容为空（可能被过滤规则清空）', ErrorType.PARSE);
                    source = {
                        sceneSource: refreshed,
                        presentCharacters: detectNovelPresentCharacters(refreshed.content, settings),
                    };
                }
                job.phase = 'llm';
                // 补没写的衣着、去重都在共用的规划执行函数里做（见 refine），这里拿到的已经是收尾后的计划。
                const planned = await generateAndParseScenePlan(await buildNovelScenePlannerOptions({
                    ...source,
                    settings,
                    preset,
                    signal,
                    onStateChange,
                    continuityText,
                    continuityRecords,
                    easterEggHistory,
                }));
                if (signal.aborted) throw new NovelDrawError('已取消', ErrorType.ABORTED);
                await maybeAutoLearnFromTasks(planned, settings);
                return bindScenePlanSource(planned, source.sceneSource, normalizeMessageSceneSourceText(message.mes));
            }, { maxRetries: settings.plannerMaxRetries, signal, onStateChange });
        } catch (e) {
            console.error('[NovelDraw] 场景分析原始错误:', e);
            console.error('[NovelDraw] 错误详情:', { message: e?.message, code: e?.code, name: e?.name, stack: e?.stack });
            if (signal.aborted) throw new NovelDrawError('已取消', ErrorType.ABORTED);
            throw e;
        }

        if (signal.aborted) throw new NovelDrawError('已取消', ErrorType.ABORTED);

        if (manualSlots) {
            // 只把规划好的槽位和 TAG 落入正文与图库，不提交 NAI；每张由用户点击生成
            return await runPreparedNovelSlots({ ctx, message, messageId, sourceText: message.mes,
                tasks, settings, preset, job, onStateChange, manual: true });
        }
        return await runPreparedNovelSlots({ ctx, message, messageId, sourceText: message.mes,
            tasks, settings, preset, job, onStateChange });
    } catch (error) {
        failFloorImageJob(job, error);
        throw error;
    } finally {
        releaseReferences?.();
        releaseGenerationJob(job);
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 选段生图：选中一段文字 → 场景规划器扩写成单张 → 定点插入该段之后
// ═══════════════════════════════════════════════════════════════════════════

// DOM 选中文本与正文纯文本之间常有空白/Markdown 修饰差异，先用原文精确匹配，
// 失败再退到「去空白与装饰符」投影匹配，通过投影索引数组映射回原偏移。
function stripSelectionNoise(text) {
    return String(text || '').replace(/[\s*_~`]+/g, '');
}

function locateSelectionInContent(content, selectionText) {
    const needle = String(selectionText || '').trim();
    if (!needle) return -1;
    const exact = content.indexOf(needle);
    if (exact >= 0) return exact + needle.length;

    const projected = stripSelectionNoise(content);
    const projectedNeedle = stripSelectionNoise(needle);
    if (!projectedNeedle) return -1;
    const offsets = [];
    for (let index = 0; index < content.length; index += 1) {
        if (!/[\s*_~`]/.test(content[index])) offsets.push(index);
    }
    const projectedStart = projected.indexOf(projectedNeedle);
    if (projectedStart < 0) return -1;
    const startOffset = offsets[Math.min(projectedStart, offsets.length - 1)] ?? 0;
    const endOffset = offsets[Math.min(projectedStart + projectedNeedle.length - 1, offsets.length - 1)] ?? startOffset;
    return endOffset + 1;
}

// 插图点锚定选段结尾：取第一个位于选段末尾之后（含）的插图点，没有则退到最后一个点
function resolveSelectionAnchorPoint(points, selectionEnd) {
    if (!points.length) return null;
    return points.find(point => point.offset >= selectionEnd) || points[points.length - 1];
}

async function generateSelectionImages({
    messageId,
    selectionText,
    onStateChange,
}) {
    const job = createGenerationJob(messageId);
    onStateChange = observeFloorImageJob(job, { getCurrentContext: getContext, onStateChange, classifyError });

    try {
        await loadSettings();
        await loadSharedDrawSettings();
        const { ctx, message, messageId: liveId } = resolveFloorImageJobTarget(job, getContext());
        messageId = liveId;
        if (!message) throw new NovelDrawError('消息不存在', ErrorType.PARSE);
        if (message.is_user) throw new NovelDrawError('只能为 AI 消息生成选段配图', ErrorType.PARSE);

        const signal = job.controller.signal;
        const settings = cloneSettingsObject(getRuntimeSettings());
        const preset = cloneSettingsObject(getActiveParamsPreset());
        if (!preset) throw new NovelDrawError('无可用的 NovelAI 参数预设', ErrorType.PARSE);

        const fullText = normalizeMessageSceneSourceText(message.mes);
        const filterRules = settings.messageFilterRules?.length
            ? settings.messageFilterRules
            : DEFAULT_MESSAGE_FILTER_RULES;
        const fullSource = createSceneSource(fullText, { filterRules });
        if (!fullSource.content) throw new NovelDrawError('消息内容为空（可能被过滤规则清空）', ErrorType.PARSE);

        const selectionEnd = locateSelectionInContent(fullSource.content, selectionText);
        if (selectionEnd < 0) throw new NovelDrawError('无法在正文中定位所选段落', ErrorType.PARSE);
        const anchor = resolveSelectionAnchorPoint(fullSource.points, selectionEnd);
        if (!anchor) throw new NovelDrawError('正文中没有可用的插图点', ErrorType.PARSE);

        // 规划输入只用所选段落：正好 1 张、关闭彩蛋（末项彩蛋规则会把唯一一张标记为彩蛋）
        const selectionSource = createSceneSource(String(selectionText || '').trim(), { filterRules });
        if (!selectionSource.content) throw new NovelDrawError('所选段落内容为空', ErrorType.PARSE);

        const presentCharacters = detectPresentCharacters(fullSource.content, characterLibraryFromSettings(settings));
        // 上镜锚点：与正文生成一致，从图片记录重建本聊天、目标楼层之前、当前分支的图。
        const continuityRecords = settings.continuityEnabled === false
            ? []
            : applyContinuityEdits(await getContinuityImageRecords({
                chat: ctx.chat,
                beforeMessageId: messageId,
                maxFloors: settings.continuityMaxFloors,
            }), readContinuityEdits(ctx), { beforeMessageId: messageId });
        const continuityText = settings.continuityEnabled === false
            ? ''
            : buildContinuityBlockForRequest({
                records: continuityRecords,
                presentCharacters,
                bodyText: fullSource.content,
                maxEntries: settings.continuityMaxEntries,
            });

        job.phase = 'llm';
        onStateChange?.('llm', toScenePlannerProgress());
        if (signal.aborted) throw new NovelDrawError('已取消', ErrorType.ABORTED);

        let tasks = [];
        try {
            const plannerOptions = await buildNovelScenePlannerOptions({
                sceneSource: selectionSource,
                presentCharacters,
                settings,
                preset,
                signal,
                onStateChange,
                continuityText,
                continuityRecords,
            });
            plannerOptions.maxImages = 1;
            plannerOptions.easterEgg = false;
            tasks = await generateAndParseScenePlan(plannerOptions);
        } catch (e) {
            console.error('[NovelDraw] 选段配图场景分析失败:', e);
            if (signal.aborted) throw new NovelDrawError('已取消', ErrorType.ABORTED);
            throw e;
        }

        if (signal.aborted) throw new NovelDrawError('已取消', ErrorType.ABORTED);
        await maybeAutoLearnFromTasks(tasks, settings);
        // 规划期间正文可能变化：placement 哈希基于全消息正文，插入前统一校验
        assertSceneSourceUnchanged(fullText, fullSource.sourceHash);
        // 规划用的是选段文本，placement 要重锚到全消息正文的插图点上
        tasks = tasks.map(task => ({
            ...task,
            placement: {
                mode: 'source',
                insertAfter: anchor.number,
                offset: anchor.offset,
                sourceHash: fullSource.sourceHash,
                sourceLength: fullSource.sourceText.length,
            },
        }));

        return await runPreparedNovelSlots({ ctx, message, messageId, sourceText: message.mes,
            tasks, settings, preset, job, onStateChange });
    } catch (error) {
        failFloorImageJob(job, error);
        throw error;
    } finally {
        releaseGenerationJob(job);
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 自动模式
// ═══════════════════════════════════════════════════════════════════════════

async function autoGenerateForLastAI() {
    const s = getSettings();
    if (!isModuleEnabled() || s.mode !== 'auto') return;

    const ctx = getContext();
    const chat = ctx.chat || [];
    const lastIdx = chat.length - 1;
    if (lastIdx < 0) return;

    const lastMessage = chat[lastIdx];
    if (!lastMessage || lastMessage.is_user) return;

    const content = stripDrawImageSlots(lastMessage.mes).trim();
    if (content.length < 50) return;

    if (lastMessage.extra?.xb_novel_auto_done) return;

    if (autoBusy || hasGenerationJob(lastIdx)) {
        console.log('[NovelDraw] 自动模式：当前楼层已有任务进行中，跳过');
        return;
    }

    autoBusy = true;

    try {
        const { setStateForMessage, ensureNovelDrawPanel } = await import('./floating-panel.js');
        const floatingOn = s.showFloatingButton === true;
        const floorOn = s.showFloorButton !== false;
        const useFloatingOnly = floatingOn && floorOn;


        if (floorOn && !useFloatingOnly) {
            const messageEl = document.querySelector(`.mes[mesid="${lastIdx}"]`);
            if (messageEl) {
                ensureNovelDrawPanel(messageEl, lastIdx, { force: true });
            }
        }

        const result = await generateAndInsertImages({
            messageId: lastIdx,
            skipLock: true,
            automatic: true,
            onStateChange: (state, data, liveId) => {
                setStateForMessage(liveId, state, data);
            }
        });

        // 后台流程由 automatic marker 在成功 handoff 时原子转成 auto_done；
        // 浏览器流程仍沿用原有完成标记。
        if (!['accepted', 'uncertain'].includes(result?.status)) {
            lastMessage.extra ||= {};
            lastMessage.extra.xb_novel_auto_done = true;
        }

    } catch (error) {
        if (!error.drawTaskReported) {
            console.error(error);
            drawNotify.error(error.message);
        }
    } finally {
        autoBusy = false;
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// Overlay 设置面板
// ═══════════════════════════════════════════════════════════════════════════

function createOverlay(view = '') {
    if (overlayCreated) return;
    overlayCreated = true;
    ensureStyles();

    const overlay = document.createElement('div');
    overlay.id = 'xiaobaix-novel-draw-overlay';

    overlay.style.cssText = `position:fixed!important;top:0!important;left:0!important;width:100vw!important;height:${window.innerHeight}px!important;z-index:${DRAW_LAYERS.settings}!important;display:none;overflow:hidden!important;`;

    const updateHeight = () => {
        if (overlay.style.display !== 'none') {
            syncOverlayHeight();
        }
    };
    overlayResizeHandler = updateHeight;
    window.addEventListener('resize', updateHeight);
    if (window.visualViewport) {
        window.visualViewport.addEventListener('resize', updateHeight);
    }

    const backdrop = document.createElement('div');
    backdrop.className = 'nd-backdrop';
    backdrop.addEventListener('click', requestOverlayClose);

    const frameWrap = document.createElement('div');
    frameWrap.className = 'nd-frame-wrap';
    frameWrap.style.cssText = 'position:absolute;z-index:1;top:12px;left:12px;right:12px;bottom:12px;';

    const iframe = document.createElement('iframe');
    iframe.id = 'xiaobaix-novel-draw-iframe';
    iframe.src = `${HTML_PATH}?v=${Date.now()}${view ? `&view=${encodeURIComponent(view)}` : ''}`; // view：打开方指定的页签，优先于上次记住的
    iframe.style.cssText = 'width:100%;height:100%;border:none;background:#0d1117;display:block;';

    frameWrap.appendChild(iframe);
    overlay.appendChild(backdrop);
    overlay.appendChild(frameWrap);
    document.body.appendChild(overlay);
    hostEscapeDispose = installHostPanelEscape({ hostWindow: window, getOverlay: () => overlay, getFrame: () => iframe });
    syncOverlayFrameLayout();
    // eslint-disable-next-line no-restricted-syntax -- Guarded by isTrustedMessage (origin + source).
    window.addEventListener('message', handleFrameMessageEvent);
    subscribeGroupPresetRefresh();
}

function showOverlay(view = '') {
    if (!overlayCreated) createOverlay(view);
    const overlay = document.getElementById('xiaobaix-novel-draw-overlay');
    if (overlay) {
        overlay.style.display = 'block';
        syncOverlayHeight();
    }
    console.log('[NovelDraw] showOverlay: frameReady=%s', frameReady);
    if (frameReady) observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: "showOverlay" });
}

function hideOverlay() {
    galleryExportAbort?.abort();
    galleryExportAbort = null;
    agentSettingsSurface?.destroy();
    agentSettingsSurface = null;
    hostEscapeDispose?.();
    hostEscapeDispose = null;
    const overlay = document.getElementById('xiaobaix-novel-draw-overlay');
    if (overlay) overlay.remove();
    overlayCreated = false;
    frameReady = false;

    if (overlayResizeHandler) {
        window.removeEventListener('resize', overlayResizeHandler);
        window.visualViewport?.removeEventListener('resize', overlayResizeHandler);
        overlayResizeHandler = null;
    }

    window.removeEventListener('message', handleFrameMessageEvent);
    unsubscribeGroupPresetRefresh();
}

function requestOverlayClose() {
    const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
    if (!iframe?.contentWindow || !frameReady) {
        hideOverlay();
        return;
    }
    postToIframe(iframe, { type: 'REQUEST_CLOSE' }, 'LittleWhiteBox-NovelDraw');
}

async function sendInitData() {
    // 重开面板不能在上一页保存尚未完成时拿到旧 API，再用旧表单覆盖新预设。
    await settingsUpdateQueue;
    console.log('[NovelDraw] sendInitData called');
    const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
    if (!iframe?.contentWindow) { console.warn('[NovelDraw] sendInitData: no iframe'); return; }
    // Send the usable settings first; cache/gallery IndexedDB work can be slow for upgraded installs.
    const settings = getRuntimeSettings();
    console.log('[NovelDraw] sendInitData: autoLearn=%s, advancedMode=%s, promptPresets=%d',
        settings.autoLearnCharacters, settings.advancedMode, settings.promptPresets?.length);
    // 这条先行的 INIT_DATA 故意不带 cacheStats / gallerySummary：它们要等下面的 IndexedDB 统计算完，
    // 由随后的 CACHE_DATA 带真实数据。带上占位的空摘要会让页面清空预览缓存并把图片管理画成空的，已展开的分组就丢了。
    const buildPayload = () => ({
        type: 'INIT_DATA',
        backendCopy: DRAW_BACKEND_COPY,
        settings: {
            enabled: moduleInitialized,
            mode: settings.mode,
            apiKey: settings.apiKey,
            apiBaseUrl: settings.apiBaseUrl || '',
            sendMode: settings.sendMode || 'frontend',
            useImageBackendJobs: settings.useImageBackendJobs === true,
            insecureTLS: settings.insecureTLS === true,
            timeout: settings.timeout,
            requestDelay: settings.requestDelay,
            apiPresets: settings.apiPresets || [],
            activeApiPresetId: settings.activeApiPresetId || null,
            cacheDays: getSharedDrawSettings().cacheDays,
            imageTitleMode: getSharedDrawSettings().imageTitleMode,
            autoGenerateImages: getSharedDrawSettings().autoGenerateImages !== false,
            maxImages: getSharedDrawSettings().maxImages,
            easterEggEnabled: getSharedDrawSettings().easterEggEnabled === true,
            easterEggParamsPresetId: getSharedDrawSettings().easterEggParamsPresetId || null,
            saveAsJpeg: getSharedDrawSettings().saveAsJpeg === true,
            autoSaveImages: getSharedDrawSettings().autoSaveImages === true,
            saveImagesByFolder: getSharedDrawSettings().saveImagesByFolder === true,
            selectedParamsPresetId: settings.selectedParamsPresetId,
            paramsPresets: settings.paramsPresets,
            vibeLibrary: settings.vibeLibrary || { singles: [], groups: [] },
            vibeEncodingIds: vibeEncoder.activeIds(),
            useWorldInfo: settings.useWorldInfo,
            plannerMaxRetries: settings.plannerMaxRetries,
            characterTags: settings.characterTags,
            characterGroups: settings.characterGroups || [],
            // 分组预设：都是真实数据（不是占位），页面直接据此渲染预设行与“当前命中”徽标。
            characterGroupPresets: settings.characterGroupPresets || [],
            characterGroupPresetApplied: settings.characterGroupPresetApplied || null,
            hostCharacters: listHostCharacters(),
            activeAvatars: getActiveCharacterAvatars(),
            autoLearnCharacters: !!settings.autoLearnCharacters,
            autoLearnMode: settings.autoLearnMode || 'new_only',
            autoLearnGroupId: settings.autoLearnGroupId || '',
            danbooruLocalDB: !!settings.danbooruLocalDB,
            continuityEnabled: settings.continuityEnabled !== false,
            ...normalizeContinuityLimits(settings),
            overrideSize: settings.overrideSize,
            showFloorButton: settings.showFloorButton !== false,
            showFloatingButton: settings.showFloatingButton === true,
            advancedMode: !!settings.advancedMode,
            promptPresets: settings.promptPresets || [],
            selectedPromptPresetId: settings.selectedPromptPresetId || null,
            // 宿主认识预设里的 layout 字段：页面据此决定是否启用消息布局编辑器（旧宿主没有这个标记，页面提示刷新）。
            promptLayoutSupported: true,
            modelGuideDefaults: Object.fromEntries(
                Object.values(NOVEL_PROMPT_GUIDES)
                    .map(guideId => [guideId, getLoadedTagGuideById(guideId)]),
            ),
            modelCapabilities: getNovelModelCapabilitiesForUi(),
            worldbooks: settings.worldbooks || DEFAULT_SETTINGS.worldbooks,
            messageFilterRules: settings.messageFilterRules || [],
        },
        defaultPrompts: { ...DEFAULT_PROMPT_CONFIG },
    });
    postToIframe(iframe, buildPayload(), 'LittleWhiteBox-NovelDraw');
    await sendCacheData();
}

// 只发图片缓存统计（CACHE_DATA），不重发整份设置：画廊的保存 / 删除 / 刷新统计只改缓存，
// 整份 INIT_DATA 会让页面所有控件重新赋值、图片管理整页重绘。
async function sendCacheData({ requestId } = {}) {
    const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
    if (!iframe?.contentWindow) return;
    // 统计失败时对应字段干脆不带：页面收到缺省字段会保持原状，不会被占位的空值冲掉。
    const cacheData = { type: 'CACHE_DATA', requestId, ok: false };
    try {
        const overview = await getGalleryOverview();
        cacheData.cacheStats = overview.stats;
        cacheData.gallerySummary = overview.summary;
        cacheData.ok = true;
    } catch (e) { console.error('[NovelDraw] Gallery overview failed:', e); }
    const currentIframe = document.getElementById('xiaobaix-novel-draw-iframe');
    if (currentIframe?.contentWindow === iframe.contentWindow) {
        postToIframe(currentIframe, cacheData, 'LittleWhiteBox-NovelDraw');
        await pushTestHistory();
    }
}

function postStatus(state, text, target = '', extra = {}) {
    const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
    if (iframe) postToIframe(iframe, { type: 'STATUS', state, text, target, ...extra }, 'LittleWhiteBox-NovelDraw');
}

// ── 沿用角色着装：记忆清单与手动修改（修改按聊天存在 chatMetadata.LittleWhiteBox.continuityEdits）──
// 只在本次运行内排队，读图、写入和回传完成后才处理下一次操作（包括移除和重置）。
let continuityEditQueue = Promise.resolve();

function readContinuityEdits(ctx) {
    return normalizeContinuityEdits(ctx?.chatMetadata?.LittleWhiteBox?.continuityEdits);
}

async function writeContinuityEdits(ctx, edits) {
    const metadata = ctx?.chatMetadata;
    if (!metadata || typeof metadata !== 'object') return;
    const store = metadata.LittleWhiteBox && typeof metadata.LittleWhiteBox === 'object'
        ? metadata.LittleWhiteBox
        : (metadata.LittleWhiteBox = {});
    if (edits.length) store.continuityEdits = edits;
    else delete store.continuityEdits;
    await ctx.saveMetadata?.();
}

const hasChat = ctx => Array.isArray(ctx?.chat) && Boolean(ctx?.chatId);

// 服装记忆的读取范围（设置里的数字；没设或写错就用默认）。
function continuityLimits() {
    const { continuityMaxFloors, continuityMaxEntries } = normalizeContinuityLimits(getRuntimeSettings());
    return { maxFloors: continuityMaxFloors, maxEntries: continuityMaxEntries };
}

async function loadContinuityMemoryRecords(ctx, stats = null) {
    return getContinuityImageRecords({ chat: ctx.chat, beforeMessageId: ctx.chat.length, maxFloors: continuityLimits().maxFloors, stats });
}

function allContinuityCharacters() {
    return expandCharacterForms(selectEnabledCharacters(characterLibraryFromSettings(getRuntimeSettings())));
}

// scanned：编辑记忆时刚读过的 { records, scan, characters }（编辑只改聊天元数据，记录仍有效），带上就不用再读一遍。
async function postContinuityMemory(scanned = null) {
    const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
    if (!iframe) return;
    const ctx = getContext();
    const withChat = hasChat(ctx);
    const limits = continuityLimits();
    const scan = scanned?.scan ?? {};
    const entries = withChat
        ? buildContinuityMemoryView(scanned?.records ?? await loadContinuityMemoryRecords(ctx, scan), readContinuityEdits(ctx), {
            characters: scanned?.characters ?? allContinuityCharacters(),
            beforeMessageId: ctx.chat.length,
            maxEntries: limits.maxEntries,
        })
        : [];
    postToIframe(iframe, { type: 'CONTINUITY_MEMORY', hasChat: withChat, entries, scan: withChat ? { ...scan, maxFloors: limits.maxFloors } : null }, 'LittleWhiteBox-NovelDraw');
}

function enqueueContinuityMemoryEdit(ctx, data) {
    const chatId = ctx?.chatId;
    const chat = ctx?.chat;
    const isCurrentChat = () => {
        const current = getContext();
        return current?.chatId === chatId && current?.chat === chat;
    };
    continuityEditQueue = continuityEditQueue.then(async () => {
        try {
            let scanned = null;
            if (hasChat(ctx) && isCurrentChat()) {
                const characters = allContinuityCharacters();
                const resolver = createContinuityNameResolver(characters);
                const scan = {};
                const records = await loadContinuityMemoryRecords(ctx, scan);
                // 排队或读图期间已离开这份聊天，就只刷新当前聊天，不转移未完成的修改。
                if (isCurrentChat()) {
                    scanned = { records, scan, characters };
                    const next = updateContinuityEdits(readContinuityEdits(ctx), {
                        op: data.op,
                        name: data.name,
                        form: data.form,
                        appear: data.appear,
                        costume: stripEmptyCostumeText(data.costume),
                        afterSlotId: getContinuityEditAnchor(records),
                    }, { resolver });
                    await writeContinuityEdits(ctx, next);
                }
            }
            await postContinuityMemory(isCurrentChat() ? scanned : null);
        } catch (error) {
            console.warn('[NovelDraw] 修改沿用角色着装记忆失败:', error);
            postStatus('error', `修改服装记忆失败：${error.message || error}`);
        }
    });
    return continuityEditQueue;
}

function postGroupPresetContext() {
    const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
    if (!iframe?.contentWindow || !frameReady) return;
    postToIframe(iframe, {
        type: 'GROUP_PRESET_CONTEXT',
        activeAvatars: getActiveCharacterAvatars(),
        hostCharacters: listHostCharacters(),
    }, 'LittleWhiteBox-NovelDraw');
}

// 预设被自动应用 / 手动应用后，iframe 里可能持有旧的分组开关：整份重新下发（带最新 characterGroups）。
// 聊天切换但没发生应用时，只推轻量的 GROUP_PRESET_CONTEXT。订阅随设置面板建立、关闭时取消。
let groupPresetUnsubscribers = [];

function subscribeGroupPresetRefresh() {
    unsubscribeGroupPresetRefresh();
    groupPresetUnsubscribers = [
        onGroupPresetApplied(() => { if (frameReady) observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: "callback" }); }),
        onGroupPresetContextChanged(() => postGroupPresetContext()),
    ];
}

function unsubscribeGroupPresetRefresh() {
    groupPresetUnsubscribers.splice(0).forEach((off) => { try { off(); } catch (caughtError) { console.warn({ source: import.meta.url, operation: "unsubscribeGroupPresetRefresh" }, caughtError); } });
}

function describeGroupPresetApply(result) {
    if (result?.status === 'applied') {
        return result.changed ? `已应用“${result.presetName}”：${result.changedCount} 个分组开关变化` : `“${result.presetName}”的分组开关已是目标状态，无变化`;
    }
    if (result?.status === 'preset-missing') return '预设不存在，请刷新后重试';
    if (result?.status === 'no-presets') return '还没有可应用的预设';
    return `应用分组预设失败${result?.message ? `：${result.message}` : ''}`;
}

function getAgentSettingsSurfaceRoot() {
    return document.getElementById('xiaobaix-novel-draw-iframe')
        ?.contentDocument
        ?.getElementById('nd-agent-settings-surface') || null;
}

function ensureAgentSettingsSurface() {
    agentSettingsSurface = attachDrawAgentSettingsSurface({
        surface: agentSettingsSurface,
        getRoot: getAgentSettingsSurfaceRoot,
        showToast: (message) => drawNotify.info(String(message || ''), 'Agent API'),
        source: 'draw-novelai',
        logPrefix: 'NovelDraw',
    });
    return agentSettingsSurface;
}

let testHistoryOffset = 0;
let testHistoryRevision = 0;
function postTestMessage(message) {
    const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
    if (iframe) postToIframe(iframe, message, 'LittleWhiteBox-NovelDraw');
}
const quickTestSession = createQuickTestSession({
    store: storePreview,
    notify: record => {
        testHistoryRevision++;
        testHistoryOffset = 0;
        postTestMessage({ type: 'TEST_RETAINED', record });
    },
    stateChanged: busy => postTestMessage({ type: 'TEST_STATE', busy }),
});
window.addEventListener('beforeunload', event => {
    if (!quickTestSession.hasUnsaved) return;
    event.preventDefault();
    event.returnValue = '';
});

async function pushTestHistory(selectedImgId, offset = testHistoryOffset) {
    const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
    if (!iframe) return;
    const revision = ++testHistoryRevision;
    testHistoryOffset = Math.max(0, Math.trunc(Number(offset) || 0));
    postTestMessage({ type: 'TEST_STATE', busy: quickTestSession.busy });
    const pending = quickTestSession.records;
    // Restore unsaved output immediately even if IndexedDB is blocked/unreadable.
    if (pending.length) postTestMessage({ type: 'TEST_RESULT', items: pending.slice(testHistoryOffset, testHistoryOffset + QUICK_TEST_PAGE_SIZE),
        offset: testHistoryOffset, hasMore: pending.length > testHistoryOffset + QUICK_TEST_PAGE_SIZE, selectedImgId });
    try {
        const temporary = pending.slice(testHistoryOffset, testHistoryOffset + QUICK_TEST_PAGE_SIZE);
        const page = await getSlotPreviewPage(TEST_SLOT_ID, {
            offset: Math.max(0, testHistoryOffset - pending.length),
            limit: QUICK_TEST_PAGE_SIZE - temporary.length,
            exclude: pending.map(record => record.imgId),
        });
        if (!iframe.isConnected || revision !== testHistoryRevision) return;
        const items = [...temporary, ...page.items];
        if (!items.length && testHistoryOffset) return pushTestHistory(selectedImgId, 0);
        postTestMessage({ type: 'TEST_RESULT', items, offset: testHistoryOffset,
            hasMore: pending.length > testHistoryOffset + QUICK_TEST_PAGE_SIZE || page.hasMore, selectedImgId });
    } catch (error) {
        if (revision !== testHistoryRevision || !iframe.isConnected) return;
        console.error(QUICK_TEST_COPY.historyFailed, error);
        postTestMessage({ type: 'TEST_HISTORY_FAILED' });
    }
}

async function handleFrameMessage(event) {
    const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
    if (!isTrustedMessage(event, iframe, 'NovelDraw-Frame')) return;
    const data = event.data;
    console.log('[NovelDraw] handleFrameMessage:', data.type);

    switch (data.type) {
        case 'FRAME_READY':
            frameReady = true;
            observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            ensureAgentSettingsSurface();
            // 若本地 Danbooru DB 已启用，预加载（失败只警告，不修改用户设置）
            if (getSharedDrawSettings().danbooruLocalDB) {
                const datUrl = `${extensionFolderPath}/modules/draw/shared/data/danbooru-chars.dat`;
                loadLocalDanbooruDB(datUrl).catch(e => {
                    console.warn('[NovelDraw] Eager load of local Danbooru DB failed:', e);
                });
            }
            break;

        case 'CLOSE':
            hideOverlay();
            break;

        case 'SAVE_MODE': {
            await updateSettingsPersistent((settings) => {
                settings.mode = data.mode || settings.mode;
            }, '已保存');
            observeBackgroundTask(import('./floating-panel.js').then(m => m.updateAutoModeUI?.()), { source: import.meta.url, operation: "handleFrameMessage" });
            break;
        }

        case 'SAVE_BUTTON_MODE': {
            const ok = await updateSettingsPersistent((settings) => {
                if (typeof data.showFloorButton === 'boolean') settings.showFloorButton = data.showFloorButton;
                if (typeof data.showFloatingButton === 'boolean') settings.showFloatingButton = data.showFloatingButton;
            }, '已保存');
            if (ok) {
                const s = getSettings();
                try {
                    const fp = await import('./floating-panel.js');
                    fp.updateButtonVisibility?.(s.showFloorButton !== false, s.showFloatingButton === true);
                } catch (caughtError) { console.warn({ source: import.meta.url, operation: "handleFrameMessage" }, caughtError); }
                if (s.showFloorButton !== false && typeof ensureNovelDrawPanelRef === 'function') {
                    const context = getContext();
                    const chat = context.chat || [];
                    chat.forEach((message, messageId) => {
                        if (!message || message.is_user) return;
                        const messageEl = document.querySelector(`.mes[mesid="${messageId}"]`);
                        if (!messageEl) return;
                        ensureNovelDrawPanelRef?.(messageEl, messageId);
                    });
                }
                observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            }
            break;
        }

        case 'SAVE_API_KEY': {
            await updateSettingsPersistent((settings) => {
                settings.apiKey = typeof data.apiKey === 'string' ? data.apiKey : settings.apiKey;
            }, '已保存', { target: 'api' });
            break;
        }

        case 'SAVE_API_CONFIG': {
            const ok = await updateApiSettingsPersistent({
                config: pickApiConfig(data, NOVEL_API_FIELDS),
                syncApiPreset: data.syncApiPreset === true,
            });
            const active = data.syncApiPreset && findApiPreset(getSettings().apiPresets, getSettings().activeApiPresetId);
            postStatus(ok ? 'success' : 'error',
                ok ? (active ? API_PRESET_COPY.synced(active.name) : API_PRESET_COPY.saved) : API_PRESET_COPY.saveFailed,
                'api', {
                    requestId: data.requestId,
                    apiPresets: getSettings().apiPresets,
                    activeApiPresetId: getSettings().activeApiPresetId,
                    config: getEffectiveNovelApiConfig(),
                });
            break;
        }

        case 'SAVE_API_PRESETS': {
            const valid = Array.isArray(data.apiPresets);
            const ok = valid && await updateApiSettingsPersistent({
                presetState: normalizeNovelApiPresets(data),
                config: data.config ? normalizeNovelApiConfig(data.config) : null,
            });
            postStatus(ok ? 'success' : 'error',
                !valid ? API_PRESET_COPY.invalidData : ok ? API_PRESET_COPY.saved : API_PRESET_COPY.saveFailed,
                'api-presets', {
                    requestId: data.requestId,
                    apiPresets: getSettings().apiPresets,
                    activeApiPresetId: getSettings().activeApiPresetId,
                    config: getEffectiveNovelApiConfig(),
                });
            break;
        }

        case 'SAVE_TIMEOUT': {
            const nextTimeout = typeof data.timeout === 'number' && data.timeout > 0
                ? data.timeout
                : null;
            const providerOk = await updateSettingsPersistent((settings) => {
                if (data.requestDelay?.min > 0 && data.requestDelay?.max > 0) settings.requestDelay = data.requestDelay;
            }, '已保存', { notify: false, silent: false });
            const sharedOk = nextTimeout == null || await updateSharedSettingsPersistent((settings) => {
                settings.timeout = nextTimeout;
            }, '已保存', { notify: false, silent: false });
            postStatus(providerOk && sharedOk ? 'success' : 'error', providerOk && sharedOk ? '已保存' : '保存失败', 'api');
            break;
        }

        case 'SAVE_CACHE_DAYS': {
            const nextDays = normalizeSharedCacheDays(data.cacheDays, getSharedDrawSettings().cacheDays);
            const ok = await updateSharedDrawSettingsPersistent((settings) => {
                settings.cacheDays = nextDays;
            }, '已保存', { notify: false, silent: false });
            postStatus(ok ? 'success' : 'error', ok ? '已保存' : '保存失败', 'gallery');
            if (ok) observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;
        }

        case 'SAVE_IMAGE_TITLE_MODE': {
            const ok = await updateSharedDrawSettingsPersistent((settings) => {
                settings.imageTitleMode = normalizeImageTitleMode(data.imageTitleMode);
            }, '已保存', { notify: false, silent: false });
            postStatus(ok ? 'success' : 'error', ok ? '已保存' : '保存失败', 'params');
            if (ok) invalidateDrawPreviews();
            break;
        }

        case 'SAVE_JPEG': {
            const nextJpeg = data.saveAsJpeg === true;
            const ok = await updateSharedDrawSettingsPersistent((settings) => {
                settings.saveAsJpeg = nextJpeg;
            }, '已保存', { notify: false, silent: false });
            if (iframe.isConnected) postToIframe(iframe, {
                type: 'STATUS', state: ok ? 'success' : 'error', target: 'jpeg',
                text: ok ? GALLERY_JPEG_COPY.saved : GALLERY_JPEG_COPY.saveFailed,
                saveAsJpeg: getSharedDrawSettings().saveAsJpeg === true,
            }, 'LittleWhiteBox-NovelDraw');
            break;
        }

        // 自动保存与按日期保存两个开关一起提交，宿主回执后页面才恢复控件。
        case 'SAVE_IMAGE_SAVE_OPTIONS': {
            const autoSaveImages = data.autoSaveImages === true;
            const saveImagesByFolder = data.saveImagesByFolder === true;
            const ok = await updateSharedDrawSettingsPersistent((settings) => {
                setAutoSaveImages(settings, autoSaveImages);
                settings.saveImagesByFolder = saveImagesByFolder;
            }, '已保存', { notify: false, silent: false });
            if (iframe.isConnected) postToIframe(iframe, {
                type: 'STATUS', state: ok ? 'success' : 'error', target: 'image-save',
                text: ok ? IMAGE_SAVE_COPY.saved : IMAGE_SAVE_COPY.saveFailed,
                autoSaveImages: getSharedDrawSettings().autoSaveImages === true,
                saveImagesByFolder: getSharedDrawSettings().saveImagesByFolder === true,
            }, 'LittleWhiteBox-NovelDraw');
            break;
        }

        case 'OPEN_IMAGE_FOLDER': {
            const { state, text } = await openImageFolder();
            if (iframe.isConnected) postToIframe(iframe, { type: 'STATUS', state, text, target: 'image-folder' }, 'LittleWhiteBox-NovelDraw');
            break;
        }

        case 'BATCH_DELETE': {
            const result = await deleteGallerySelection(data.ids);
            if (iframe.isConnected) {
                postToIframe(iframe, { type: 'BATCH_DELETED', requestId: data.requestId, ...result }, 'LittleWhiteBox-NovelDraw');
                const overview = await getGalleryOverview();
                if (iframe.isConnected) postToIframe(iframe, { type: 'CACHE_DATA', cacheStats: overview.stats, gallerySummary: overview.summary }, 'LittleWhiteBox-NovelDraw');
            }
            break;
        }

        case 'BATCH_DOWNLOAD': {
            galleryExportAbort?.abort();
            const controller = new AbortController();
            galleryExportAbort = controller;
            try {
                const result = await exportGalleryZipPart(data.ids, { readPreview: getPreview, signal: controller.signal });
                if (iframe.isConnected && !controller.signal.aborted) {
                    postToIframe(iframe, { type: 'BATCH_DOWNLOADED', requestId: data.requestId, ...result }, 'LittleWhiteBox-NovelDraw');
                }
            } catch (error) {
                if (!controller.signal.aborted && iframe.isConnected) {
                    postToIframe(iframe, { type: 'BATCH_DOWNLOADED', requestId: data.requestId, error: error.message }, 'LittleWhiteBox-NovelDraw');
                }
            } finally {
                if (galleryExportAbort === controller) galleryExportAbort = null;
            }
            break;
        }

        case 'BATCH_CANCEL_EXPORT':
            galleryExportAbort?.abort();
            break;

        case 'SAVE_EASTER_EGG': {
            const nextEnabled = data.easterEggEnabled === true;
            const ok = await updateSharedDrawSettingsPersistent((settings) => {
                settings.easterEggEnabled = nextEnabled;
            }, '已保存', { notify: false, silent: false });
            if (ok) {
                const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
                if (iframe) postToIframe(iframe, { type: 'STATE_PATCH', patch: { easterEggEnabled: nextEnabled } }, 'LittleWhiteBox-NovelDraw');
            }
            postStatus(ok ? 'success' : 'error', ok ? (nextEnabled ? '已开启彩蛋图' : '已关闭彩蛋图') : '保存失败', 'api');
            break;
        }

        case 'SAVE_EASTER_EGG_PRESET': {
            const rawId = data.easterEggParamsPresetId;
            const nextId = rawId == null || String(rawId).trim() === '' ? null : String(rawId);
            const ok = await updateSharedDrawSettingsPersistent((settings) => {
                settings.easterEggParamsPresetId = nextId;
            }, '已保存', { notify: false, silent: false });
            if (ok) {
                const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
                if (iframe) postToIframe(iframe, { type: 'STATE_PATCH', patch: { easterEggParamsPresetId: nextId } }, 'LittleWhiteBox-NovelDraw');
            }
            postStatus(ok ? 'success' : 'error', ok ? '已保存彩蛋画师串预设' : '保存失败', 'api');
            break;
        }

        case 'TEST_API': {
            try {
                postStatus('loading', '测试中...', 'api');
                await testApiConnection(data.apiKey, data.apiBaseUrl, {
                    sendMode: data.sendMode,
                    insecure: data.insecureTLS,
                    timeout: data.timeout,
                    model: data.model,
                });
                postStatus('success', '连接成功', 'api');
            } catch (e) {
                postStatus('error', e?.message, 'api');
            }
            break;
        }

        case 'CHECK_BACKEND_PLUGIN': {
            const status = { ...await checkBackendPluginStatus(), minimumVersion: NAI_BACKEND_MIN_VERSION };
            const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
            if (iframe) postToIframe(iframe, {
                type: 'BACKEND_PLUGIN_STATUS', status, copy: createDrawBackendStatusCopy(status),
            }, 'LittleWhiteBox-NovelDraw');
            break;
        }


        case 'ENCODE_VIBE': {
            try {
                await settingsUpdateQueue;
                const result = await vibeEncoder.run(data);
                const encoding = result.encoding;
                const currentFrame = document.getElementById('xiaobaix-novel-draw-iframe');
                if (currentFrame) postToIframe(currentFrame, {
                    type: 'VIBE_ENCODING_UPDATED', ...result, image: data.image,
                }, 'LittleWhiteBox-NovelDraw');
                if (iframe) postToIframe(iframe, {
                    type: 'ENCODE_VIBE_RESULT',
                    requestId: data.requestId,
                    ok: true,
                    encoding,
                }, 'LittleWhiteBox-NovelDraw');
            } catch (error) {
                console.error('[NovelDraw] ENCODE_VIBE 失败:', error);
                postStatus('error', error?.message || 'Vibe 编码失败', 'vibe');
                if (iframe) postToIframe(iframe, {
                    type: 'ENCODE_VIBE_RESULT',
                    requestId: data.requestId,
                    ok: false,
                    message: error?.message || 'Vibe 编码失败',
                }, 'LittleWhiteBox-NovelDraw');
            } finally {
                const currentFrame = document.getElementById('xiaobaix-novel-draw-iframe');
                if (currentFrame) postToIframe(currentFrame, {
                    type: 'VIBE_ENCODING_STATE', ids: vibeEncoder.activeIds(),
                }, 'LittleWhiteBox-NovelDraw');
            }
            break;
        }

        case 'SAVE_PRESET_VIBE': {
            const ok = await updateSettingsPersistent((settings) => {
                const preset = settings.paramsPresets.find(p => p.id === data.presetId);
                if (preset) preset.vibe = normalizePresetVibe({
                    ...data.vibe, preferCharacterReference: preset.vibe?.preferCharacterReference,
                });
            }, '', { notify: false, silent: true });
            if (!ok) postStatus('error', 'Vibe 选择保存失败，请重试', 'vibe');
            break;
        }

        case 'SAVE_REFERENCE_PRIORITY': {
            let updated = false;
            const ok = await updateSettingsPersistent(settings => {
                const preset = settings.paramsPresets.find(item => item.id === data.presetId);
                if (!preset) return;
                preset.vibe = normalizePresetVibe({ ...preset.vibe, preferCharacterReference: data.preferCharacterReference === true });
                updated = true;
            }, '', { notify: false, silent: true });
            postStatus(ok && updated ? 'success' : 'error', '', 'reference-priority', {
                requestId: data.requestId, presetId: data.presetId,
            });
            break;
        }

        case 'SAVE_PARAMS_PRESET': {
            const ok = await updateSettingsPersistent((settings) => {
                if (data.selectedParamsPresetId) settings.selectedParamsPresetId = data.selectedParamsPresetId;
                if (Array.isArray(data.paramsPresets) && data.paramsPresets.length > 0) {
                    const previous = new Map(settings.paramsPresets.map(preset => [preset.id, preset]));
                    settings.paramsPresets = data.paramsPresets.map(preset => previous.has(preset.id) ? {
                        ...preset, vibe: normalizePresetVibe({
                            ...preset.vibe, preferCharacterReference: previous.get(preset.id).vibe?.preferCharacterReference,
                        }),
                    } : preset);
                }
            }, '已保存', { target: 'params', notify: data.silent !== true });
            if (!ok && data.silent) postStatus('error', '参数预设保存失败，请重试', 'params');
            if (ok) {
                if (!data.silent) observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
                try {
                    const { refreshPresetSelect } = await import('./floating-panel.js');
                    refreshPresetSelect?.();
                } catch (caughtError) { console.warn({ source: import.meta.url, operation: "handleFrameMessage" }, caughtError); }
            }
            break;
        }

        // Vibe 库是全局资源（编码花点数），UI 端在上传/编码完成/删除/导入/存组后整体回存。
        // 静默保存且不回推 INIT_DATA：编码是异步多步流程，回推会替换 UI 持有的对象引用导致丢编码。
        case 'SAVE_VIBE_LIBRARY': {
            const ok = await updateSettingsPersistent((settings) => {
                if (data.vibeLibrary && typeof data.vibeLibrary === 'object') {
                    const library = normalizeVibeLibrary(data.vibeLibrary);
                    for (const item of library.singles) {
                        const previous = settings.vibeLibrary.singles.find(entry => entry.id === item.id && entry.image === item.image);
                        item.encodings = { ...previous?.encodings, ...item.encodings };
                    }
                    settings.vibeLibrary = library;
                    const ids = new Set(library.singles.map(item => item.id));
                    for (const preset of settings.paramsPresets) {
                        preset.vibe.selections = preset.vibe.selections.filter(sel => ids.has(sel.id));
                        if (!library.groups.some(group => group.id === preset.vibe.groupId)) preset.vibe.groupId = '';
                    }
                }
            }, '', { notify: false, silent: true });
            if (!ok) postStatus('error', 'Vibe 库保存失败，请重试或导出备份', 'vibe');
            break;
        }

        case 'ADD_PARAMS_PRESET': {
            const id = generateSlotId();
            // 以页面当前显示的预设为底；页面只在“保存”时才把选中项告诉宿主，不能只信宿主记的选中项。
            const base = getSettings().paramsPresets.find(p => p.id === data.baseId) || getActiveParamsPreset() || DEFAULT_PARAMS_PRESET;
            const ok = await updateSettingsPersistent((settings) => {
                const copy = cloneSettingsObject(base);
                copy.id = id;
                copy.name = (typeof data.name === 'string' && data.name.trim()) ? data.name.trim() : `配置-${settings.paramsPresets.length + 1}`;
                settings.paramsPresets.push(copy);
                settings.selectedParamsPresetId = id;
            }, '已创建', { target: 'params' });
            if (ok) {
                observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
                try {
                    const { refreshPresetSelect } = await import('./floating-panel.js');
                    refreshPresetSelect?.();
                } catch (caughtError) { console.warn({ source: import.meta.url, operation: "handleFrameMessage" }, caughtError); }
            }
            break;
        }

        case 'DEL_PARAMS_PRESET': {
            // 删页面里正在看的那个：页面切换下拉框时不会通知宿主，宿主记的选中项可能还是旧的。
            const presetId = String(data.presetId || getSettings().selectedParamsPresetId || '');
            let deleteResult = 'missing';
            const ok = await updateSettingsPersistent((settings) => {
                if (settings.paramsPresets.length <= 1) {
                    deleteResult = 'last';
                    return;
                }
                const ids = settings.paramsPresets.map(p => p.id);
                if (!ids.includes(presetId)) return;
                settings.paramsPresets = settings.paramsPresets.filter(p => p.id !== presetId);
                if (settings.selectedParamsPresetId === presetId) {
                    settings.selectedParamsPresetId = pickNeighborAfterRemoval(ids, presetId);
                }
                deleteResult = 'deleted';
            }, '已删除', { target: 'params', notify: false });
            if (!ok) {
                postStatus('error', '保存失败', 'params');
            } else if (deleteResult === 'last') {
                postStatus('error', '至少保留一个预设', 'params');
            } else if (deleteResult === 'missing') {
                postStatus('error', '要删除的预设已不存在', 'params');
            } else {
                postStatus('success', '已删除', 'params');
            }
            if (ok) {
                observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
                try {
                    const { refreshPresetSelect } = await import('./floating-panel.js');
                    refreshPresetSelect?.();
                } catch (caughtError) { console.warn({ source: import.meta.url, operation: "handleFrameMessage" }, caughtError); }
            }
            break;
        }

        case 'REORDER_PARAMS_PRESETS': {
            // 只按 id 调整顺序，不碰预设内容；页面已自行更新，不回传 INIT_DATA，避免冲掉表单里未保存的编辑。
            const order = Array.isArray(data.order) ? data.order.map(String) : [];
            const ok = await updateSettingsPersistent((settings) => {
                settings.paramsPresets = reorderPresetsByIds(settings.paramsPresets, order);
            }, '已调整顺序', { target: 'params' });
            if (ok) {
                try {
                    const { refreshPresetSelect } = await import('./floating-panel.js');
                    refreshPresetSelect?.();
                } catch (error) { console.warn({ source: import.meta.url, operation: 'refreshPresetSelect' }, error); }
            }
            break;
        }

        // ═══════════════════════════════════════════════════════════════
        // 新增：云端预设
        // ═══════════════════════════════════════════════════════════════
        case 'OPEN_CLOUD_PRESETS': {
            observeBackgroundTask(openCloudPresetsModal(async (presetData) => {
                const generateVibeLibId = () => `vibe-${createIdentifier()}`;
                const {
                    preset: newPreset,
                    warnings: importWarnings,
                    vibeImports = [],
                    vibeGroup = null,
                } = parsePresetData(presetData, generateSlotId, generateVibeLibId);
                const ok = await updateSettingsPersistent((settings) => {
                    // 随云端预设内联的 Vibe 单项合入全局库：
                    // 同原图去重复用已有项并补齐其缺失的模型编码，引用 id 重写到合库结果
                    const library = settings.vibeLibrary || (settings.vibeLibrary = { singles: [], groups: [] });
                    if (!Array.isArray(library.singles)) library.singles = [];
                    if (!Array.isArray(library.groups)) library.groups = [];
                    const resolvedIdMap = new Map();
                    vibeImports.forEach((imported) => {
                        const existing = imported.image
                            ? library.singles.find(s => s.image === imported.image
                                && s.infoExtracted === imported.infoExtracted)
                            : null;
                        if (existing) {
                            if (!existing.encodings || typeof existing.encodings !== 'object') {
                                existing.encodings = {};
                            }
                            Object.entries(imported.encodings || {}).forEach(([key, value]) => {
                                if (!existing.encodings[key]) existing.encodings[key] = value;
                            });
                            resolvedIdMap.set(imported.id, existing.id);
                        } else {
                            library.singles.push(imported);
                            resolvedIdMap.set(imported.id, imported.id);
                        }
                    });

                    if (vibeGroup) {
                        // 组模式：成员 id 按去重结果重写，组随预设一起重建入库
                        vibeGroup.members = vibeGroup.members
                            .map(m => resolvedIdMap.has(m.id) ? { ...m, id: resolvedIdMap.get(m.id) } : m)
                            .filter(m => library.singles.some(s => s.id === m.id));
                        if (vibeGroup.members.length) {
                            library.groups.push(vibeGroup);
                            newPreset.vibe.selections = vibeGroup.members.map(member => ({ ...member }));
                        } else {
                            // 成员全部失效时退回无 Vibe（newPreset.vibe.groupId 指向的组不存在，
                            // ensurePresetVibeReady 会静默回退空 selections）
                            newPreset.vibe = { groupId: '', selections: [] };
                        }
                    } else if (Array.isArray(newPreset.vibe?.selections) && resolvedIdMap.size) {
                        newPreset.vibe.selections = newPreset.vibe.selections
                            .map(sel => resolvedIdMap.has(sel.id) ? { ...sel, id: resolvedIdMap.get(sel.id) } : sel)
                            .filter(sel => library.singles.some(s => s.id === sel.id));
                    }

                    settings.paramsPresets.push(newPreset);
                    settings.selectedParamsPresetId = newPreset.id;
                }, `已导入: ${newPreset.name}`, { target: 'params' });
                if (ok) {
                    await notifySettingsUpdated();
                    observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
                    if (importWarnings.length) drawNotify.info(importWarnings.join('；'), undefined, { timeOut: 5000 });
                }
            }), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;
        }
        case 'EXPORT_CURRENT_PRESET': {
            const s = getSettings();
            const presetId = data.presetId || s.selectedParamsPresetId;
            const preset = s.paramsPresets.find(p => p.id === presetId);
            if (!preset) {
                postStatus('error', '没有可导出的预设', 'params');
                break;
            }
            downloadPresetAsFile(preset);
            postStatus('success', '已导出', 'params');
            break;
        }
        case 'PRESET_THUMB_CANDIDATES': {
            if (!iframe?.isConnected) break;
            try {
                await pushPresetThumbCandidates(iframe, {
                    requestId: data.requestId,
                    presetId: String(data.presetId || ''),
                    all: data.all === true,
                });
            } catch (e) {
                console.error('[NovelDraw] 读取缩略图候选失败:', e);
                postToIframe(iframe, {
                    type: 'PRESET_THUMB_CANDIDATES_DATA',
                    requestId: data.requestId,
                    presetId: String(data.presetId || ''),
                    images: [],
                    error: e?.message || '读取画廊失败',
                }, 'LittleWhiteBox-NovelDraw');
            }
            break;
        }

        // ═══════════════════════════════════════════════════════════════
        // 提示词预设管理
        // ═══════════════════════════════════════════════════════════════

        case 'SELECT_PROMPT_PRESET': {
            if (data.id) {
                // 仅持久化，不回传 INIT_DATA — iframe 已在 change handler 中完成 UI 更新
                // 避免 sendInitData 的异步延迟导致下拉框 innerHTML 全量重建引起状态闪烁
                let presetFound = false;
                const ok = await updateSettingsPersistent((settings) => {
                    if (!settings.promptPresets.some(p => p.id === data.id)) return;
                    presetFound = true;
                    settings.selectedPromptPresetId = data.id;
                }, '已切换预设', { target: 'prompt-preset', notify: false });
                const selected = ok && presetFound;
                postStatus(
                    selected ? 'success' : 'error',
                    selected ? '已切换预设' : ok ? '目标提示词预设已不存在' : '保存失败',
                    'prompt-preset',
                );
                if (!selected) {
                    observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
                }
            }
            break;
        }

        case 'ADD_PROMPT_PRESET': {
            const id = generateSlotId();
            const sourcePresetId = String(data.sourcePresetId || getSettings().selectedPromptPresetId || '');
            let sourceFound = false;
            const ok = await updateSettingsPersistent((settings) => {
                const current = settings.promptPresets.find(p => p.id === sourcePresetId);
                if (!current) return;
                sourceFound = true;
                const newPreset = {
                    id,
                    name: (typeof data.name === 'string' && data.name.trim()) ? data.name.trim() : `提示词-${settings.promptPresets.length + 1}`,
                    topSystem: current?.topSystem ?? DEFAULT_PROMPT_CONFIG.topSystem,
                    sceneRules: current?.sceneRules ?? DEFAULT_PROMPT_CONFIG.sceneRules,
                    modelGuideOverrides: normalizeNovelPromptGuideOverrides(current?.modelGuideOverrides),
                };
                // layoutForStorage 返回规范化后的新副本：副本与源预设互不共享块对象，改一边不会牵动另一边。
                const layout = layoutForStorage(current?.layout);
                if (layout) newPreset.layout = layout;
                settings.promptPresets.push(newPreset);
                settings.selectedPromptPresetId = id;
            }, '已创建', { target: 'prompt-preset', notify: false });
            postStatus(
                ok && sourceFound ? 'success' : 'error',
                ok && sourceFound ? '已创建' : ok ? '源提示词预设已不存在' : '保存失败',
                'prompt-preset',
            );
            if (ok && sourceFound) observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;
        }

        case 'IMPORT_PROMPT_PRESET': {
            let imported;
            try {
                imported = parseNovelPromptPresetImport(data.payload, {
                    fallbackName: data.fallbackName,
                    // 页面确认过“启用工具代码”才会带这个标记；没有就一律先停用。
                    keepToolBlocks: data.keepToolBlocks === true,
                });
            } catch (error) {
                postStatus('error', `导入失败：${error?.message || '模板格式无效'}`, 'prompt-preset');
                break;
            }
            const id = generateSlotId();
            // layoutNotes 只是导入时的修复说明，不属于预设数据，不能随展开写进存储。
            const { layoutNotes = [], disabledToolBlocks = 0, ...presetFields } = imported;
            const importedText = [
                layoutNotes.length ? `布局已自动修复：${layoutNotes.join('；')}` : '',
                disabledToolBlocks ? `含 ${disabledToolBlocks} 条带自定义工具（代码）的消息，已先关闭：看过代码、确认可信再在“请求结构”里启用` : '',
            ].filter(Boolean).reduce((text, note) => `${text}（${note}）`, '已导入为新预设');
            const ok = await updateSettingsPersistent((settings) => {
                settings.promptPresets.push({
                    id,
                    ...presetFields,
                    modelGuideOverrides: compactPromptGuideOverrides(presetFields.modelGuideOverrides),
                });
                settings.selectedPromptPresetId = id;
            }, importedText, { target: 'prompt-preset' });
            if (ok) observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;
        }

        case 'DEL_PROMPT_PRESET': {
            const s = getSettings();
            const presetId = String(data.id || s.selectedPromptPresetId || '');
            let deleteResult = 'missing';
            const ok = await updateSettingsPersistent((settings) => {
                if (settings.promptPresets.length <= 1) {
                    deleteResult = 'last';
                    return;
                }
                const ids = settings.promptPresets.map(p => p.id);
                if (!ids.includes(presetId)) return;
                const wasSelected = settings.selectedPromptPresetId === presetId;
                settings.promptPresets = settings.promptPresets.filter(p => p.id !== presetId);
                // 列表里可以删任意一行：删的不是选中项就保持选中，免得页面正在编辑的预设被换掉；
                // 删的是选中项（或选中项本就失效）时，让原位置上顶上来的邻居接替，而不是总跳回第一个。
                if (wasSelected || !settings.promptPresets.some(p => p.id === settings.selectedPromptPresetId)) {
                    settings.selectedPromptPresetId = pickNeighborAfterRemoval(ids, presetId);
                }
                deleteResult = 'deleted';
            }, '已删除', { target: 'prompt-preset', notify: false });
            if (!ok) {
                postStatus('error', '保存失败', 'prompt-preset');
            } else if (deleteResult === 'last') {
                postStatus('error', '至少保留一个预设', 'prompt-preset');
            } else if (deleteResult === 'missing') {
                postStatus('error', '要删除的预设已不存在', 'prompt-preset');
            } else {
                postStatus('success', '已删除', 'prompt-preset');
            }
            if (ok) observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;
        }

        case 'REORDER_PROMPT_PRESETS': {
            // 只按 id 调整顺序，不碰预设内容；页面已自行更新，不回传 INIT_DATA，避免冲掉文本框里未保存的编辑。
            const order = Array.isArray(data.order) ? data.order.map(String) : [];
            await updateSettingsPersistent((settings) => {
                settings.promptPresets = reorderPresetsByIds(settings.promptPresets, order);
            }, '已调整顺序', { target: 'prompt-preset' });
            break;
        }

        case 'RENAME_PROMPT_PRESET': {
            const presetId = String(data.id || getSettings().selectedPromptPresetId || '');
            const active = getSettings().promptPresets.find(p => p.id === presetId);
            if (active && typeof data.name === 'string' && data.name.trim()) {
                let presetFound = false;
                const ok = await updateSettingsPersistent((settings) => {
                    const preset = settings.promptPresets.find(p => p.id === presetId);
                    if (!preset) return;
                    presetFound = true;
                    preset.name = data.name.trim();
                }, '已重命名', { target: 'prompt-preset', notify: false });
                postStatus(
                    ok && presetFound ? 'success' : 'error',
                    ok && presetFound ? '已重命名' : ok ? '目标提示词预设已不存在' : '保存失败',
                    'prompt-preset',
                );
                observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            }
            break;
        }

        case 'SAVE_PROMPT_PRESET': {
            const presetId = String(data.selectedPromptPresetId || getSettings().selectedPromptPresetId || '');
            if (data.promptDraft && typeof data.promptDraft === 'object') {
                const statusTarget = data.statusTarget === 'prompt-preset' ? 'prompt-preset' : 'prompts';
                let presetFound = false;
                const ok = await updateSettingsPersistent((settings) => {
                    const current = settings.promptPresets.find(p => p.id === presetId);
                    if (!current) return;
                    presetFound = true;
                    settings.selectedPromptPresetId = presetId;
                    const cp = data.promptDraft;
                    if ('topSystem' in cp) current.topSystem = cp.topSystem;
                    if ('sceneRules' in cp) current.sceneRules = cp.sceneRules;
                    if ('modelGuideOverrides' in cp) {
                        current.modelGuideOverrides = compactPromptGuideOverrides(cp.modelGuideOverrides);
                    }
                    // layout：null = 恢复默认（删字段）；对象 = 按稀疏规则存储；键缺席 = 不动（旧页面 / 编辑器未加载时不会误删）。
                    if ('layout' in cp) {
                        if (cp.layout === null) {
                            delete current.layout;
                        } else if (typeof cp.layout === 'object') {
                            const layout = layoutForStorage(cp.layout);
                            if (layout) current.layout = layout; else delete current.layout;
                        }
                    }
                }, '提示词预设已保存', { target: statusTarget, notify: false });
                const saved = ok && presetFound;
                postStatus(
                    saved ? 'success' : 'error',
                    saved ? '提示词预设已保存' : ok ? '目标提示词预设已不存在' : '保存失败',
                    statusTarget,
                );
            }
            observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;
        }

        case 'SAVE_WORLDBOOK_CONFIG': {
            const ok = await updateSharedSettingsPersistent((settings) => {
                if (typeof data.useWorldInfo === 'boolean') {
                    settings.useWorldInfo = data.useWorldInfo;
                }
                if (data.worldbooks && typeof data.worldbooks === 'object') {
                    const allowed = ['enabled', 'uploadedBooks', 'keywordFilterMode'];
                    const clean = Object.fromEntries(allowed.filter(k => k in data.worldbooks).map(k => [k, data.worldbooks[k]]));
                    settings.worldbooks = { ...settings.worldbooks, ...clean };
                    if (!Array.isArray(settings.worldbooks.uploadedBooks)) settings.worldbooks.uploadedBooks = [];
                }
            }, '世界书配置已保存', { notify: false });
            postStatus(ok ? 'success' : 'error', ok ? '世界书配置已保存' : '世界书配置保存失败', 'worldbook');
            observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;
        }

        case 'ENSURE_AGENT_SETTINGS': {
            ensureAgentSettingsSurface();
            break;
        }

        case 'SAVE_CHARACTER_TAGS': {
            let newGroupPresets = null;
            const ok = await updateSharedSettingsPersistent((settings) => {
                newGroupPresets = null;
                if (data.restorePresetReferences) {
                    settings.characterGroupPresets = restoreGroupPresetReferences(settings.characterGroupPresets, data.restorePresetReferences);
                }
                if (Array.isArray(data.characterTags)) settings.characterTags = data.characterTags;
                if (Array.isArray(data.characterGroups)) {
                    // 新建的分组在已有预设里默认是“关”，不是“不管”。
                    const marked = markNewGroupsOff(settings.characterGroupPresets, settings.characterGroups, data.characterGroups);
                    if (marked !== settings.characterGroupPresets) {
                        settings.characterGroupPresets = marked;
                        newGroupPresets = marked;
                    }
                    settings.characterGroups = data.characterGroups;
                }
            }, '角色标签已保存', data.requestId ? { notify: false } : undefined);
            // 页面持有预设的本地副本，之后保存会整份写回：先让它对齐，免得旧副本把新分组的“关”冲掉。
            if (ok && newGroupPresets) postStatus('success', '', 'group-presets', { presets: newGroupPresets });
            // 带 requestId 的是编辑区的自动保存：只回一条带 requestId 的回执（页面据此串行保存、更新状态栏），不占用全局状态栏。
            if (data.requestId) postStatus(ok ? 'success' : 'error', ok ? '已保存' : '保存失败', 'char-tags', { requestId: data.requestId });
            // 页面已按同一规则恢复预设引用。成功只发保存状态，不用旧快照覆盖后续编辑。
            if (!ok && !data.requestId) await sendInitData();
            break;
        }

        case 'SAVE_CHARACTER_REFERENCE': {
            const { characterId, requestId, bytes } = data;
            const owner = getCurrentUserHandle();
            let filename = '';
            let releaseReference;
            try {
                if (!getSharedDrawSettings().characterTags.some(character => character.id === characterId)) {
                    throw new Error(CHARACTER_REFERENCE_COPY.saveFailed);
                }
                if (bytes !== null) {
                    if (!characterReferenceContract.isCharacterReferencePng(bytes)) throw new Error(CHARACTER_REFERENCE_COPY.invalid);
                    filename = `lwb-novel-character-ref-${createIdentifier()}.png`;
                    releaseReference = holdNovelReferenceFiles(owner, [filename]);
                    queueNovelReferenceCleanup(owner, [filename]);
                    const response = await fetch('/api/files/upload', { method: 'POST', headers: getRequestHeaders(),
                        signal: AbortSignal.timeout(10000),
                        body: JSON.stringify({ name: filename, data: encodeReferenceBytes(bytes) }) });
                    if (!response.ok) throw new Error(CHARACTER_REFERENCE_COPY.saveFailed);
                }
                let updated = false;
                const ok = await updateSharedSettingsPersistent(settings => {
                    const character = settings.characterTags.find(item => item.id === characterId);
                    if (!character) return;
                    updated = true;
                    if (filename) character.novelReferenceFile = filename;
                    else delete character.novelReferenceFile;
                }, '', { notify: false, editNovelReference: true });
                if (!ok || !updated) throw new Error(CHARACTER_REFERENCE_COPY.saveFailed);
                if (filename) cancelNovelReferenceCleanup(owner, filename);
                postStatus('success', '', 'character-reference', { requestId, characterId, filename });
            } catch (error) {
                console.error('[NovelDraw] 保存角色参考图失败', error);
                postStatus('error', CHARACTER_REFERENCE_COPY.saveFailed, 'character-reference', { requestId, characterId });
            } finally {
                releaseReference?.();
            }
            break;
        }

        case 'SAVE_GROUP_PRESETS': {
            // 规范化（以保存时最新的分组为准）与持久化在 runtime.saveGroupPresets 里；成功后它会做一次非强制应用。
            // 页面带来的 seq 原样回给它，用于对账“已发出但还没回执”的保存。
            const seq = Number(data.seq) || 0;
            const result = await saveGroupPresets(data.presets);
            if (result.saved) {
                // 带上规范化后的预设：页面据此对齐本地显示（回执之前页面一直保留自己乐观更新的版本）。
                postStatus('success', '分组预设已保存', 'group-presets', { seq, presets: result.presets });
            } else {
                const reason = result.message || (result.status === 'invalid' ? '预设数据格式不正确' : '保存失败');
                postStatus('error', `分组预设保存失败：${reason}`, 'group-presets', { seq });
                // 页面已乐观更新：失败时回推以回滚显示（同 SAVE_CHARACTER_TAGS）。
                await sendInitData();
            }
            break;
        }

        case 'APPLY_GROUP_PRESET': {
            const requestId = typeof data.requestId === 'string' ? data.requestId : '';
            const result = await applyGroupPresetForCurrentChat({ force: true, presetId: String(data.presetId || '') });
            const applied = result?.status === 'applied';
            const text = describeGroupPresetApply(result);
            postStatus(applied ? 'success' : 'error', text, 'group-presets', {
                requestId,
                result: applied
                    ? { status: 'applied', changed: Boolean(result.changed), changedCount: result.changedCount || 0 }
                    : { status: 'error', message: result?.status === 'save-failed' || result?.status === 'error' ? (result.message || '') : text },
            });
            break;
        }

        case 'SAVE_PLANNER_RETRY': {
            const ok = await updateSharedSettingsPersistent((settings) => {
                settings.plannerMaxRetries = data.plannerMaxRetries;
            }, '重试次数已保存');
            // 页面已在本地更新：成功时不回推，避免用可能过期的角色表覆盖页面状态、丢掉卡片里未保存的编辑；
            // 仅保存失败时回推以回滚页面显示（同 SAVE_CHARACTER_TAGS）。
            if (!ok) await sendInitData();
            break;
        }

        case 'SAVE_AUTO_LEARN': {
            console.log('[NovelDraw] SAVE_AUTO_LEARN received:', data.autoLearnCharacters, data.autoLearnMode);
            const nextAutoLearnCharacters = !!data.autoLearnCharacters;
            await updateSettingsPersistent((settings) => {
                settings.autoLearnCharacters = nextAutoLearnCharacters;
                settings.autoLearnMode = ['new_only', 'auto_update'].includes(data.autoLearnMode)
                    ? data.autoLearnMode : 'new_only';
                if (typeof data.autoLearnGroupId === 'string') settings.autoLearnGroupId = data.autoLearnGroupId;
            }, nextAutoLearnCharacters ? '自动学习已开启' : '自动学习已关闭');
            observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;
        }

        case 'SAVE_DANBOORU_LOCAL_DB': {
            const enabled = !!data.enabled;
            if (enabled) {
                try {
                    const datUrl = `${extensionFolderPath}/modules/draw/shared/data/danbooru-chars.dat`;
                    const db = await loadLocalDanbooruDB(datUrl);
                    if (!db) break; // 被并发 OFF toggle 取消
                    const ok = await updateSharedSettingsPersistent((settings) => {
                        settings.danbooruLocalDB = true;
                    }, `Danbooru 本地库已加载 (${db.length} 条)`);
                    if (!ok) {
                        unloadLocalDanbooruDB();
                    }
                } catch (e) {
                    unloadLocalDanbooruDB();
                    await updateSharedSettingsPersistent((settings) => {
                        settings.danbooruLocalDB = false;
                    }, 'Danbooru 本地库加载失败');
                    console.warn('[NovelDraw] Failed to load local Danbooru DB:', e);
                }
            } else {
                unloadLocalDanbooruDB();
                await updateSharedSettingsPersistent((settings) => {
                    settings.danbooruLocalDB = false;
                }, 'Danbooru 本地库已关闭');
            }
            observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;
        }

        case 'SAVE_AUTO_GENERATE_IMAGES': {
            const nextAuto = data.autoGenerateImages === true;
            await updateSharedSettingsPersistent((settings) => {
                settings.autoGenerateImages = nextAuto;
            }, nextAuto ? '已开启自动排队' : '已关闭自动排队，需逐张手动生成');
            observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;
        }

        case 'SAVE_CONTINUITY_ENABLED': {
            const enabled = !!data.enabled;
            await updateSettingsPersistent((settings) => {
                settings.continuityEnabled = enabled;
            }, enabled ? '沿用角色着装已开启' : '沿用角色着装已关闭');
            observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;
        }

        case 'SAVE_CONTINUITY_LIMITS': {
            const limits = normalizeContinuityLimits({ continuityMaxFloors: data.maxFloors, continuityMaxEntries: data.maxEntries });
            await updateSettingsPersistent((settings) => {
                Object.assign(settings, limits);
            }, '服装记忆的读取范围已保存');
            observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            observeBackgroundTask(postContinuityMemory(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;
        }

        case 'CONTINUITY_MEMORY_REQUEST': {
            try { await postContinuityMemory(); } catch (error) {
                console.warn('[NovelDraw] 读取沿用角色着装记忆失败:', error);
                postStatus('error', `读取服装记忆失败：${error.message || error}`);
            }
            break;
        }

        case 'CONTINUITY_MEMORY_EDIT': {
            await enqueueContinuityMemoryEdit(getContext(), data);
            break;
        }

        case 'DANBOORU_LOCAL_SEARCH': {
            const results = searchLocalDanbooru(data.query || '', 10);
            const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
            if (iframe) postToIframe(iframe, {
                type: 'DANBOORU_LOCAL_SEARCH_RESULTS',
                query: data.query,
                charId: data.charId,
                results,
            }, 'LittleWhiteBox-NovelDraw');
            break;
        }

        case 'DANBOORU_SEARCH_CHARACTER':
        case 'DANBOORU_FETCH_TAGS':
            // 在线 CORS 代理搜索已移除，角色搜索统一使用本地 DB (DANBOORU_LOCAL_SEARCH)
            break;

        case 'SAVE_MESSAGE_FILTER_RULES': {
            await updateSharedSettingsPersistent((settings) => {
                settings.messageFilterRules = Array.isArray(data.rules) ? data.rules : [];
            }, '过滤规则已保存', { target: 'filter' });
            break;
        }

        case 'SYNC_SUMMARY_FILTER_RULES': {
            const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
            if (!iframe) break;
            let summaryRules = [];
            try {
                const raw = localStorage.getItem('summary_panel_config');
                if (raw) {
                    const cfg = JSON.parse(raw);
                    summaryRules = cfg?.textFilterRules || cfg?.vector?.textFilterRules || [];
                }
            } catch (caughtError) { console.warn({ source: import.meta.url, operation: "handleFrameMessage" }, caughtError); }
            postToIframe(iframe, {
                type: 'SYNC_SUMMARY_FILTER_RESULT',
                rules: Array.isArray(summaryRules) ? summaryRules : [],
            }, 'LittleWhiteBox-NovelDraw');
            break;
        }

        case 'CLEAR_EXPIRED_CACHE': {
            const n = await clearExpiredCache(getSharedDrawSettings().cacheDays);
            observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            postStatus('success', `已清理/瘦身 ${n} 条`, 'gallery');
            break;
        }

        case 'CLEAR_ALL_CACHE':
            await clearAllCache();
            observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            postStatus('success', '已清空', 'gallery');
            break;

        case 'CONVERT_LEGACY_JPEG': {
            const { convertLegacyPreviewsToJpeg } = await import('../../shared/gallery-cache.js');
            try {
                const stats = await convertLegacyPreviewsToJpeg({
                    onProgress: (done, total) => {
                        if (total > 10 && (done % 10 === 0 || done === total)) {
                            postStatus('info', `舊圖轉換中… ${done}/${total}`, 'gallery');
                        }
                    },
                });
                const savedMB = (stats.savedBytes / 1024 / 1024).toFixed(1);
                postStatus('success',
                    `已轉換 ${stats.converted} 張，節省 ${savedMB} MB${stats.failed ? `，失敗 ${stats.failed} 張` : ''}`,
                    'gallery');
                observeBackgroundTask(sendInitData(), { source: import.meta.url, operation: 'handleFrameMessage' });
            } catch (e) {
                console.error('[NovelDraw] legacy JPEG conversion failed:', e);
                postStatus('error', `轉換失敗：${e?.message || e}`, 'gallery');
            } finally {
                const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
                if (iframe) postToIframe(iframe, { type: 'CONVERT_LEGACY_DONE' }, 'LittleWhiteBox-NovelDraw');
            }
            break;
        }

        case 'GET_PROMPT_CHAIN': {
            const currentPrompts = getActivePromptPreset() || {};
            const model = String(data.model || getActiveParamsPreset()?.params?.model || '');
            const promptDraft = {
                layout: data.promptDraft?.layout ?? currentPrompts.layout,
                topSystem: data.promptDraft?.topSystem ?? currentPrompts.topSystem,
                sceneRules: data.promptDraft?.sceneRules ?? currentPrompts.sceneRules,
                modelGuideOverrides: normalizeNovelPromptGuideOverrides(
                    data.promptDraft?.modelGuideOverrides ?? currentPrompts.modelGuideOverrides,
                ),
            };
            if (iframe?.isConnected) postToIframe(iframe, {
                type: 'PROMPT_CHAIN_DATA',
                requestId: data.requestId,
                chain: getPromptChainPreview(promptDraft, model),
            }, 'LittleWhiteBox-NovelDraw');
            break;
        }

        case 'GET_LAST_LLM_REQUEST': {
            if (iframe) {
                postToIframe(iframe, {
                    type: 'LAST_LLM_REQUEST_DATA',
                    history: getDrawAgentDiagnosticHistory(),
                }, 'LittleWhiteBox-NovelDraw');
            }
            break;
        }

        case 'REFRESH_CACHE_STATS':
            await sendCacheData({ requestId: data.requestId });
            break;

        case 'USE_GALLERY_IMAGE':
            // 这里没有任何设置变化，只回一个状态提示；不需要整页刷新。
            observeBackgroundTask(sendCacheData(), { source: import.meta.url, operation: "handleFrameMessage" });
            postStatus('success', '已选择', 'gallery');
            break;

        case 'SAVE_GALLERY_IMAGE': {
            try {
                const preview = await getPreview(data.imgId);
                if (!preview?.base64) {
                    postStatus('error', '图片数据不存在');
                    break;
                }
                const charName = preview.characterName || getChatCharacterName();
                const image = getBase64ImagePayload(preview.base64);
                const url = await saveImageToServer({ base64: image.base64, charName, fileName: `novel_${data.imgId}`, format: image.format });
                preview.savedUrl = url;
                if (!await updatePreviewSavedUrl(data.imgId, url)) break;
                if (Number.isFinite(preview.messageId)) {
                    await syncNovelDrawSavedFromPreview(preview.messageId, preview, { savedUrl: url });
                    // The chat card may still show this version's blob URL. Re-read the
                    // record so the card moves to the saved file; a failed refresh must
                    // not turn a completed save into an error.
                    await renderSharedPreviewsForMessage(preview.messageId, { refreshSlotIds: [preview.slotId] })
                        .catch(e => console.warn('[NovelDraw] 保存后刷新楼层图片失败:', e));
                }
                {
                    const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
                    if (iframe) postToIframe(iframe, { type: 'GALLERY_IMAGE_SAVED', imgId: data.imgId, savedUrl: url }, 'LittleWhiteBox-NovelDraw');
                }
                observeBackgroundTask(sendCacheData(), { source: import.meta.url, operation: "handleFrameMessage" });
                drawNotify.success(`已保存: ${url}`, undefined, { timeOut: 5000 });
            } catch (e) {
                console.error('[NovelDraw] 保存失败:', e);
                postStatus('error', '保存失败: ' + e.message);
            }
            break;
        }

        // 图片管理分批加载：每次只取一页图组（每组最新一张），版本由 LOAD_SLOT_VERSIONS 按需再取。
        case 'LOAD_CHARACTER_PREVIEWS': {
            const { charName, requestId } = data;
            if (!charName) break;
            const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
            try {
                const page = await getCharacterSlotsPage(charName, { offset: data.offset, limit: data.limit });
                if (iframe) postToIframe(iframe, { type: 'CHARACTER_PREVIEWS_LOADED', charName, requestId, ...page }, 'LittleWhiteBox-NovelDraw');
            } catch (e) {
                console.error('[NovelDraw] 加载预览失败:', e);
                if (iframe) postToIframe(iframe, { type: 'CHARACTER_PREVIEWS_FAILED', charName, requestId }, 'LittleWhiteBox-NovelDraw');
            }
            break;
        }

        case 'LOAD_GALLERY_PROMPT': {
            const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
            let prompt = null;
            try { prompt = projectGalleryPrompt(await getPreview(data.imgId)); }
            catch (error) { console.error('[NovelDraw] Gallery prompt read failed:', error); }
            if (iframe?.isConnected) postToIframe(iframe, { type: 'GALLERY_PROMPT_LOADED', requestId: data.requestId, prompt }, 'LittleWhiteBox-NovelDraw');
            break;
        }

        case 'LOAD_GALLERY_IMAGE': {
            const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
            let image = null;
            try {
                const record = await getPreview(data.imgId);
                if (record) image = { imgId: record.imgId, savedUrl: record.savedUrl, base64: record.savedUrl ? null : record.base64 };
            } catch (error) { console.error('[NovelDraw] Gallery image read failed:', error); }
            if (iframe?.isConnected) postToIframe(iframe, { type: 'GALLERY_IMAGE_LOADED', requestId: data.requestId, image }, 'LittleWhiteBox-NovelDraw');
            break;
        }

        case 'LOAD_SLOT_VERSIONS': {
            const { charName, slotId, requestId } = data;
            if (!charName || !slotId) break;
            const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
            try {
                const images = await getSlotVersions(charName, slotId);
                if (iframe) postToIframe(iframe, { type: 'SLOT_VERSIONS_LOADED', charName, slotId, requestId, images }, 'LittleWhiteBox-NovelDraw');
            } catch (e) {
                console.error('[NovelDraw] 加载图组版本失败:', e);
                if (iframe) postToIframe(iframe, { type: 'SLOT_VERSIONS_FAILED', charName, slotId, requestId }, 'LittleWhiteBox-NovelDraw');
            }
            break;
        }

        case 'DELETE_GALLERY_IMAGE': {
            try {
                await captureGalleryDeletion()(data.imgId);
                {
                    const iframe = document.getElementById('xiaobaix-novel-draw-iframe');
                    if (iframe) postToIframe(iframe, { type: 'GALLERY_IMAGE_DELETED', imgId: data.imgId }, 'LittleWhiteBox-NovelDraw');
                }
                observeBackgroundTask(sendCacheData(), { source: import.meta.url, operation: "handleFrameMessage" });
                drawNotify.success('已删除', undefined, { timeOut: 2500 });
            } catch (e) {
                console.error('[NovelDraw] 删除失败:', e);
                postStatus('error', e.message, 'gallery-delete');
            }
            break;
        }

        case 'GENERATE_IMAGES': {
            try {
                const messageId = typeof data.messageId === 'number' ? data.messageId : findLastAIMessageId();
                if (messageId < 0) {
                    postStatus('error', '无AI消息');
                    break;
                }
                const result = await generateAndInsertImages({
                    messageId,
                    onStateChange: (state, d) => {
                        if (state === 'submitting') postStatus('loading', '提交后台...');
                        if (state === 'accepted') postStatus('loading', '提交后台完成，可关闭页面');
                        if (state === 'uncertain') postStatus('loading', '后台任务确认中...');
                        if (state === 'progress') postStatus('loading', `${d.current}/${d.total}`);
                        if (state === 'queued') postStatus('loading', d.ahead > 0 ? `排队中·前方 ${d.ahead}` : '排队中');
                        if (state === 'cooldown') postStatus('loading', `冷却中 ${Math.max(0, (Number(d.cooldownUntil) - Date.now()) / 1000).toFixed(1)}s`);
                        if (state === 'reconnecting') postStatus('loading', '后端重连中...');
                        if (state === 'cancelling') postStatus('loading', '取消中...');
                        if (state === 'backend_legacy') postStatus('loading', '后端兼容模式');
                    }
                });
                if (result?.status === 'accepted') {
                    postStatus('success', '提交后台完成，可关闭页面');
                } else if (result?.status === 'uncertain') {
                    postStatus('loading', '后台任务确认中，请勿重复提交');
                } else if (result?.manual) {
                    postStatus('success', `已规划 ${result.total} 张，逐张点击「生成」出图`);
                } else {
                    postStatus('success', `完成! ${result.success} 张`);
                }
            } catch (e) {
                postStatus('error', e?.message);
            }
            break;
        }

        case 'TEST_SINGLE': {
            if (quickTestSession.busy) break;
            try {
                postStatus('loading', QUICK_TEST_COPY.generating);
                const preset = cloneSettingsObject(getActiveParamsPreset());
                const settings = cloneSettingsObject(getRuntimeSettings());
                const vibeReferences = await ensurePresetVibeReady(settings, preset);
                const tags = (typeof data.tags === 'string' && data.tags.trim()) ? data.tags.trim() : '1girl, smile';
                const scene = joinTags(preset?.positivePrefix, tags);
                const imgId = await quickTestSession.generate(async () => ({
                    base64: await generateNovelImage({ scene, characterPrompts: [], negativePrompt: preset?.negativePrefix || '', params: preset?.params || {}, vibeReferences, generationConfig: settings }),
                    presetId: preset.id,
                    imgId: generateImgId(),
                    slotId: TEST_SLOT_ID,
                    tags,
                    positive: scene,
                    negativePrompt: preset?.negativePrefix || '',
                    source: 'quick-test',
                    vibeNames: getNovelVibeNames(preset?.params?.model, vibeReferences),
                }));
                await pushTestHistory(imgId, 0);
                postStatus('success', QUICK_TEST_COPY.generated);
            } catch (e) {
                postStatus('error', e?.message);
            }
            break;
        }

        case 'TEST_HISTORY':
            await pushTestHistory(undefined, data.offset ?? 0);
            break;

        case 'TEST_RETRY_SAVE':
            try {
                await quickTestSession.save(data.imgId);
                await pushTestHistory(data.imgId, 0);
                postStatus('success', QUICK_TEST_COPY.saved);
            } catch (error) {
                console.error(QUICK_TEST_COPY.unsaved, error);
                postStatus('error', error?.message);
            }
            break;

        case 'OPEN_TEST_GALLERY': {
            const refresh = () => observeBackgroundTask(sendCacheData(), { source: import.meta.url, operation: 'refreshTestGallery' });
            await openGallery(TEST_SLOT_ID, null, { onSave: refresh, onDelete: refresh, onBecameEmpty: refresh }, data.imgId);
            break;
        }
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 初始化与清理
// ═══════════════════════════════════════════════════════════════════════════

export async function openNovelDrawSettings({ view } = {}) {
    try {
        await loadSettings();
        await loadSharedDrawSettings();
    } catch {
        return false;
    }
    showOverlay(view);
    return true;
}

export async function initNovelDraw() {
    if (window?.isXiaobaixEnabled === false) return;
    if (moduleInitialized) return true;
    const initGeneration = ++moduleLifecycleGeneration;

    const [templatesOk, guidesOk] = await Promise.all([
        loadPromptTemplates(),
        loadTagGuide(),
    ]);
    if (initGeneration !== moduleLifecycleGeneration || window?.isXiaobaixEnabled === false) return false;
    if (!templatesOk || !guidesOk) {
        drawNotify.error('NovelAI 提示词资源加载失败，已停止初始化', undefined, { timeOut: 5000 });
        return false;
    }
    let sharedDrawSettings;
    try {
        await loadSettings();
        sharedDrawSettings = await loadSharedDrawSettings();
    } catch {
        return false;
    }
    const [floatingPanel] = await Promise.all([
        import('./floating-panel.js'),
        openDB().then(() => clearExpiredCache(sharedDrawSettings.cacheDays)).catch((caughtError) => { console.warn({ source: import.meta.url, operation: "initNovelDraw" }, caughtError); }),
    ]);
    if (initGeneration !== moduleLifecycleGeneration || window?.isXiaobaixEnabled === false) return false;

    moduleInitialized = true;
    backendJobMonitors.activate();
    initAfterAiGate();
    afterAiGateDispose?.();
    afterAiGateDispose = registerAfterAiHandler(MODULE_KEY, ({ chatId, messageId }) => {
        if (String(getContext()?.chatId || '') !== String(chatId || '')) return;
        void renderSharedPreviewsForMessage(messageId);
    });
    ensureStyles();

    setupEventDelegation();
    startSharedDrawPreviewRuntime();

    // ════════════════════════════════════════════════════════════════════
    // 动态导入 floating-panel（避免循环依赖）
    // ════════════════════════════════════════════════════════════════════

    ensureNovelDrawPanelRef = floatingPanel.ensureNovelDrawPanel;
    floatingPanel.initFloatingPanel?.();

    // 为现有消息创建画图面板
    const renderExistingPanels = () => {
        const context = getContext();
        const chat = context.chat || [];

        chat.forEach((message, messageId) => {
            if (!message || message.is_user) return;

            const messageEl = document.querySelector(`.mes[mesid="${messageId}"]`);
            if (!messageEl) return;

            ensureNovelDrawPanelRef?.(messageEl, messageId);
        });
    };

    // ════════════════════════════════════════════════════════════════════
    // 事件监听
    // ════════════════════════════════════════════════════════════════════

    // AI 消息渲染时创建画图按钮
    events.on(event_types.CHARACTER_MESSAGE_RENDERED, (data) => {
        const messageId = typeof data === 'number' ? data : data?.messageId ?? data?.mesId;
        if (messageId === undefined) return;

        // 悬浮按钮的目标是当前最后一条 AI 消息，不能依赖楼层按钮顺带刷新；
        // 用户关闭楼层按钮时，新消息也必须独立重读自己的 Draw Run 事实。
        if (Number(messageId) === findLastAIMessageId()) {
            floatingPanel.refreshDrawRunUiState?.();
        }

        const messageEl = document.querySelector(`.mes[mesid="${messageId}"]`);
        if (!messageEl) return;

        const context = getContext();
        const message = context.chat?.[messageId];
        if (message?.is_user) return;

        ensureNovelDrawPanelRef?.(messageEl, messageId);
    });

    events.on(event_types.CHARACTER_MESSAGE_RENDERED, (data) => {
        notifyNovelDrawAfterAi(data, 'character_message_rendered');
    });
    events.on(event_types.GENERATION_ENDED, async () => {
        notifyNovelDrawAfterAi(null, 'generation_ended');
        try {
            await autoGenerateForLastAI();
        } catch (e) {
            console.error('[NovelDraw]', e);
        }
    });


    // 聊天切换时重新创建面板
    events.on(event_types.CHAT_CHANGED, () => {
        floatingPanel.refreshDrawRunUiState?.();
        setTimeout(renderExistingPanels, 200);
    });
    events.on(event_types.MESSAGE_SWIPED, () => {
        floatingPanel.refreshDrawRunUiState?.();
    });
    events.on(event_types.MESSAGE_SWIPE_DELETED, detail => {
        rebaseFloorImageJobsAfterSwipeDeletion(generationJobs, getContext(), detail);
        floatingPanel.refreshDrawRunUiState?.();
    });

    // ════════════════════════════════════════════════════════════════════
    // 初始渲染
    // ════════════════════════════════════════════════════════════════════

    renderExistingPanels();

    // ════════════════════════════════════════════════════════════════════
    // 全局 API
    // ════════════════════════════════════════════════════════════════════

    preparedImageDispose?.();
    preparedImageDispose = registerPreparedImageProvider("novelai", runPreparedNovelSlots, createImageCardRedrawProvider({
        createJob: createGenerationJob,
        releaseJob: releaseGenerationJob,
        getCurrentContext: getContext,
        setStateForMessage: floatingPanel.setStateForMessage,
        classifyError,
    }));
    window.xiaobaixNovelDraw = {
        mountMessagePanel: floatingPanel.ensureNovelDrawPanel,
        releaseMessagePanel: floatingPanel.releaseNovelDrawPanel,
        getSettings,
        getGenerationSnapshot,
        saveSettings,
        getQuickSettings,
        updateQuickSettings,
        generateNovelImage,
        generateImagesFromText,
        generateAndInsertImages,
        generateSelectionImages,
        refreshSingleImage,
        saveSingleImage,
        testApiConnection,
        openSettings: openNovelDrawSettings,
        createPlaceholder,
        extractSlotIds,
        PLACEHOLDER_REGEX,
        renderAllPreviews: renderAllDrawPreviews,
        renderPreviewsForMessage: renderSharedPreviewsForMessage,
        getCacheStats,
        clearExpiredCache,
        clearAllCache,
        detectPresentCharacters,
        getPreviewsBySlot,
        getDisplayPreviewForSlot,
        openGallery,
        closeGallery,
        isEnabled: () => moduleInitialized,
        loadSettings,
    };

    window.registerModuleCleanup?.(MODULE_KEY, cleanupNovelDraw);
    console.log('[NovelDraw] 模块已初始化');
    return true;
}

export async function cleanupNovelDraw() {
    preparedImageDispose?.();
    preparedImageDispose = null;
    const cleanupGeneration = ++moduleLifecycleGeneration;
    moduleInitialized = false;
    settingsCache = null;
    settingsLoaded = false;
    events.cleanup();
    stopSharedDrawPreviewRuntime();
    afterAiGateDispose?.();
    afterAiGateDispose = null;
    hideOverlay();
    destroyGalleryCache();
    destroyCloudPresets();
    overlayCreated = false;
    frameReady = false;

    backendJobMonitors.deactivate();
    observeBackgroundTask(abortGeneration(null, { reason: 'teardown' }), { source: import.meta.url, operation: 'cleanupNovelDraw' });
    clearFloorImageJobs(generationJobs);
    novelImageRequestQueue.clear({ scope: 'default' });

    window.removeEventListener('message', handleFrameMessageEvent);
    // 移除事件委托监听器（防止累积泄漏）
    imageDelegationDispose?.();
    imageDelegationDispose = null;
    // 移除 overlay resize 监听器
    if (overlayResizeHandler) {
        window.removeEventListener('resize', overlayResizeHandler);
        window.visualViewport?.removeEventListener('resize', overlayResizeHandler);
        overlayResizeHandler = null;
    }
    document.getElementById('xiaobaix-novel-draw-overlay')?.remove();
    delete window.xiaobaixNovelDraw;

    // 动态导入并清理
    try {
        const { destroyFloatingPanel } = await import('./floating-panel.js');
        if (cleanupGeneration === moduleLifecycleGeneration) destroyFloatingPanel();
    } catch (caughtError) { console.warn({ source: import.meta.url, operation: "cleanupNovelDraw" }, caughtError); }
}

// ═══════════════════════════════════════════════════════════════════════════
// 导出
// ═══════════════════════════════════════════════════════════════════════════

export {
    getSettings,
    saveSettings,
    saveSettingsAndToast,
    persistSettings,
    updateSettingsPersistent,
    getQuickSettings,
    updateQuickSettings,
    loadSettings,
    getActiveParamsPreset,
    getActivePromptPreset,
    isModuleEnabled,
    findLastAIMessageId,
    generateImagesFromText,
    generateAndInsertImages,
    generateNovelImage,
    createPlaceholder,
    renderSharedPreviewsForMessage as renderPreviewsForMessage,
    buildImageHtml,
    insertPreviewIntoRenderedMessage,
    detectPresentCharacters,
    joinTags,
    ensureStyles as ensureNovelDrawStyles,
    classifyError,
    ErrorType,
    abortGeneration,
    isGenerating,
};
