import references from './reference-image-contract.cjs';
import { drawNotify } from './draw-toast.js';
// 共享画图设置与 NovelAI Provider 设置共用现行 settings 根对象；此模块只拥有通用字段。
import { normalizeGroupPresetState } from './character-group-presets.js';
import { normalizeCharacterLibrary } from './character-library.js';
import { hashStableValue } from './generation-fingerprint.js';
import { createIdentifier } from '../../../shared/common/identifier.js';
import { characterReference, characterReferenceFiles, setCharacterReference } from './character-reference.js';
import { normalizePlannerRetry } from './planner-retry.js';
import { API_PRESET_COPY } from './api-presets-copy.js';
import { DEFAULT_MESSAGE_FILTER_RULES, normalizeMessageFilterRules } from './message-filter-rules.js';
import { holdNovelReferenceFiles, queueNovelReferenceCleanup, resumeNovelReferenceCleanup } from '../providers/novelai/character-reference-lifecycle.js';
import { hasPendingNovelReferenceWork } from '../providers/novelai/character-reference-backend.js';

const SERVER_FILE_KEY = 'settings';
const SHARED_REVISION_KEY = 'lwb:draw:shared-revision';
export const DEFAULT_SHARED_GALLERY_CACHE_DAYS = 3;

// 图片标题显示模式：none 不显示 / overlay 图顶幼细悬浮条 / collapse 可点击折叠。
// 二改默认改为 none：默认界面保持干净，想看的用户手动开启。
export const IMAGE_TITLE_MODES = Object.freeze(['none', 'overlay', 'collapse']);
export const DEFAULT_IMAGE_TITLE_MODE = 'none';

export function normalizeImageTitleMode(value, fallback = DEFAULT_IMAGE_TITLE_MODE) {
    const mode = String(value || '').trim();
    return IMAGE_TITLE_MODES.includes(mode) ? mode : fallback;
}

const DEFAULT_SHARED_DRAW_SETTINGS = {
    cacheDays: DEFAULT_SHARED_GALLERY_CACHE_DAYS,
    useWorldInfo: false,
    timeout: 120000,
    imageTitleMode: DEFAULT_IMAGE_TITLE_MODE,
    // 要求出图数（全局，不跟随预设）；0 = 不指定
    maxImages: 2,
    // 彩蛋图：在正文张数之外额外规划一张轻松向的赠图（不计入正文张数）
    easterEggEnabled: false,
    plannerMaxRetries: 3,
    // 彩蛋图专用画师串预设 id；空 = 跟随正文当前预设
    easterEggParamsPresetId: null,
    characterTags: [],
    characterGroups: [],
    characterGroupPresets: [],
    characterGroupPresetApplied: null,
    danbooruLocalDB: false,
    // NovelAI 回复中的绘图标签是否自动排队生图；关闭后改为楼层内手动点「生成」
    autoGenerateImages: true,
    messageFilterRules: [],
    saveAsJpeg: false,
    // 转 JPEG 时是否把源 PNG 的生成参数（NovelAI 元数据）写进 JPEG；只在 saveAsJpeg 打开时生效。
    // 默认开：丢了提示词和种子找不回来，而保留只占每张十几 KB。
    saveAsJpegMetadata: true,
    autoSaveImages: false,
    // 开启“自动保存新生成的图片”的时刻；只有此后生成的图片才会自动保存，旧缓存不处理。
    autoSaveImagesSince: 0,
    saveImagesByFolder: false,
    worldbooks: { enabled: false, uploadedBooks: [], keywordFilterMode: 'auto' },
    updatedAt: 0,
};

const NOVEL_DRAW_PROVIDER_SETTING_KEYS = new Set([
    'configVersion',
    'mode',
    'apiKey',
    'apiBaseUrl',
    'sendMode',
    'useImageBackendJobs',
    'insecureTLS',
    'apiPresets',
    // novel-draw iframe 旧页用 selectedApiPresetId；新页（multimodal/public-api）用 activeApiPresetId
    'selectedApiPresetId',
    'activeApiPresetId',
    'selectedParamsPresetId',
    'paramsPresets',
    'vibeLibrary',
    'requestDelay',
    'autoLearnCharacters',
    'autoLearnMode',
    'autoLearnGroupId',
    'continuityEnabled',
    'continuityMaxFloors',
    'continuityMaxEntries',
    'overrideSize',
    'overrideMaxImages',
    'showFloorButton',
    'showFloatingButton',
    'advancedMode',
    'promptPresets',
    'selectedPromptPresetId',
    '_promptTemplateVersion',
    '_proPresetVersion',
    '_builtinPresetVersion',
]);

let settingsCache = null;
let settingsLoaded = false;
let storagePromise = null;
let loadedRevision;
let loadingSettings;

function sharedRevision() {
    try { return globalThis.localStorage?.getItem(SHARED_REVISION_KEY); }
    catch { return undefined; }
}

async function getStorage() {
    storagePromise ||= import('../../../core/server-storage.js')
        .then((module) => module.NovelDrawStorage);
    return storagePromise;
}

function cloneSettingsObject(obj) {
    if (typeof structuredClone === 'function') {
        return structuredClone(obj);
    }
    return JSON.parse(JSON.stringify(obj));
}

export function normalizeSharedCacheDays(value, fallback = DEFAULT_SHARED_GALLERY_CACHE_DAYS) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(30, Math.max(1, Math.round(number)));
}

export function normalizeSharedDrawSettings(saved = {}) {
    const source = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {};
    const rawWorldbooks = source.worldbooks && typeof source.worldbooks === 'object'
        && !Array.isArray(source.worldbooks)
        ? source.worldbooks
        : {};
    const messageFilterRules = normalizeMessageFilterRules(source.messageFilterRules);
    const characterLibrary = normalizeCharacterLibrary({
        characters: source.characterTags,
        groups: source.characterGroups,
    }, {
        // Loading and the first write independently normalize the same legacy rows.
        makeId: (prefix, row, attempt) => hashStableValue([row, attempt], prefix),
    });
    // 预设里指向已删除分组的键在这里清理；applied 记录指向不存在的预设时置空。
    const groupPresetState = normalizeGroupPresetState({
        presets: source.characterGroupPresets,
        applied: source.characterGroupPresetApplied,
    }, { groupIds: characterLibrary.groups.map(group => group.id) });
    const timeout = Number(source.timeout);

    return {
        cacheDays: normalizeSharedCacheDays(source.cacheDays),
        useWorldInfo: source.useWorldInfo === true,
        timeout: Number.isFinite(timeout) && timeout > 0
            ? Math.min(600000, Math.max(10000, Math.floor(timeout)))
            : DEFAULT_SHARED_DRAW_SETTINGS.timeout,
        // maxImages 允许 0（= 不指定数量，LLM 写多少是多少），不能走 `|| 默认值` 否则 0 会被吞回默认
        maxImages: Number.isFinite(Number(source.maxImages))
            ? Math.max(0, Math.min(20, Math.floor(Number(source.maxImages))))
            : DEFAULT_SHARED_DRAW_SETTINGS.maxImages,
        easterEggEnabled: source.easterEggEnabled === true,
        plannerMaxRetries: normalizePlannerRetry({ maxRetries: source.plannerMaxRetries }).maxRetries,
        easterEggParamsPresetId: source.easterEggParamsPresetId == null
            ? null
            : String(source.easterEggParamsPresetId),
        characterTags: characterLibrary.characters,
        characterGroups: characterLibrary.groups,
        characterGroupPresets: groupPresetState.presets,
        characterGroupPresetApplied: groupPresetState.applied,
        danbooruLocalDB: source.danbooruLocalDB === true,
        autoGenerateImages: source.autoGenerateImages !== false,
        messageFilterRules,
        imageTitleMode: normalizeImageTitleMode(source.imageTitleMode),
        saveAsJpeg: source.saveAsJpeg === true,
        // 老配置里没有这个键时按“保留”处理：升级后转 JPEG 不会悄悄丢元数据。
        saveAsJpegMetadata: source.saveAsJpegMetadata !== false,
        autoSaveImages: source.autoSaveImages === true,
        autoSaveImagesSince: Number.isFinite(Number(source.autoSaveImagesSince)) ? Math.max(0, Math.floor(Number(source.autoSaveImagesSince))) : 0,
        saveImagesByFolder: source.saveImagesByFolder === true,
        worldbooks: {
            enabled: rawWorldbooks.enabled === true,
            uploadedBooks: Array.isArray(rawWorldbooks.uploadedBooks) ? rawWorldbooks.uploadedBooks : [],
            keywordFilterMode: rawWorldbooks.keywordFilterMode === 'all_active' ? 'all_active' : 'auto',
        },
        updatedAt: Number(source.updatedAt) || 0,
    };
}

function pickNovelDrawProviderSettings(value) {
    const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
    return Object.fromEntries(
        Object.entries(source).filter(([key]) => NOVEL_DRAW_PROVIDER_SETTING_KEYS.has(key)),
    );
}

export function mergeSharedDrawSettingsIntoStorageRoot(storageValue, sharedSettings) {
    return {
        ...pickNovelDrawProviderSettings(storageValue),
        ...normalizeSharedDrawSettings(sharedSettings),
    };
}

export function mergeNovelDrawProviderSettingsIntoStorageRoot(storageValue, providerSettings) {
    return {
        ...pickNovelDrawProviderSettings(providerSettings),
        ...normalizeSharedDrawSettings(storageValue),
    };
}

export async function loadSharedDrawSettings() {
    if (loadingSettings) return loadingSettings;
    const revision = sharedRevision();
    if (settingsLoaded && settingsCache && revision === loadedRevision) return settingsCache;
    loadingSettings = readSharedDrawSettings(revision);
    try { return await loadingSettings; }
    finally { loadingSettings = null; }
}

async function readSharedDrawSettings(revision) {
    const refreshing = settingsLoaded;
    try {
        const storage = await getStorage();
        if (refreshing) {
            await storage.waitForQueuedWrites();
            storage.clearCache();
        }
        const saved = await storage.getStrict(SERVER_FILE_KEY, null);
        settingsCache = normalizeSharedDrawSettings(saved || {});
        loadedRevision = revision;
    } catch (error) {
        console.error('[DrawSettings] 加载共享画图设置失败:', error);
        settingsCache = null;
        settingsLoaded = false;
        drawNotify.error('无法读取共享画图配置，已禁止保存，请稍后重试');
        throw error;
    }

    settingsLoaded = true;
    if (!refreshing && typeof localStorage !== 'undefined') {
        startNovelReferenceCleanup().catch(error => console.warn('[DrawSettings] 无法恢复角色参考图清理', error));
    }
    return settingsCache;
}

export function getSharedDrawSettings() {
    if (!settingsCache) {
        settingsCache = normalizeSharedDrawSettings({});
    }
    return settingsCache;
}

export function getSharedMessageFilterRules() {
    const rules = getSharedDrawSettings().messageFilterRules;
    return rules.length ? rules : DEFAULT_MESSAGE_FILTER_RULES;
}

// 同一存储文件的跨所有者更新也只上传一次，存储确认后才发布共享运行时视图。
export async function updateDrawSettingsRootPersistent(mutator, { silent = true } = {}) {
    if (!settingsLoaded || !settingsCache) {
        throw Object.assign(new Error(API_PRESET_COPY.notLoaded), { code: 'DRAW_SETTINGS_NOT_LOADED' });
    }
    // 另一页已保存时，先刷新共用的文件缓存，再应用本次操作。
    await loadSharedDrawSettings();
    const storage = await getStorage();
    let committed;
    const ok = await storage.updateAndSave(async (storageRoot) => {
        committed = await mutator(storageRoot[SERVER_FILE_KEY] || {});
        storageRoot[SERVER_FILE_KEY] = committed;
    }, { silent });
    if (ok === false) return null;
    settingsCache = normalizeSharedDrawSettings(committed);
    // Other tabs refresh before their next draw or save.
    try {
        if (globalThis.localStorage) {
            const revision = createIdentifier();
            localStorage.setItem(SHARED_REVISION_KEY, revision);
            loadedRevision = revision;
        }
    } catch (error) { console.warn('[DrawSettings] 无法通知其他标签页刷新画图设置', error); }
    return committed;
}

async function startNovelReferenceCleanup() {
    const [{ getRequestHeaders }, { getCurrentUserHandle }] = await Promise.all([
        import('../../../../../../../script.js'),
        import('../../../../../../user.js'),
    ]);
    const storage = await getStorage();
    resumeNovelReferenceCleanup({
        getOwner: getCurrentUserHandle,
        getHeaders: getRequestHeaders,
        hasPendingWork: () => hasPendingNovelReferenceWork(getRequestHeaders),
        async readBindings(files) {
            const read = async filename => {
                const response = await fetch(`/user/files/${filename}`, {
                    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000), headers: getRequestHeaders(),
                });
                if (response.status === 404) return null;
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const saved = (await response.json())?.[SERVER_FILE_KEY];
                if (!saved) throw new Error('无法确认参考图绑定');
                return saved;
            };
            const bindings = new Set();
            if (files.some(file => !references.isStyleReferenceFile(file))) {
                const saved = await read(storage.filename);
                for (const character of saved?.characterTags ?? []) {
                    for (const file of characterReferenceFiles(characterReference(character))) bindings.add(file);
                }
            }
            if (files.some(references.isStyleReferenceFile)) {
                const settings = await Promise.all(['openai', 'gemini'].map(provider => read(`LittleWhiteBox_Draw_${provider}.json`)));
                for (const saved of settings) {
                    if (!saved) continue;
                    for (const preset of saved.paramsPresets) {
                        for (const file of references.validateStyleFiles(preset.styleReferenceFiles)) bindings.add(file);
                    }
                }
            }
            return bindings;
        },
    });
}

export async function updateSharedDrawSettingsPersistent(mutator, okText = '已保存', options = {}) {
    const { notify = false, silent = true, editNovelReference = false } = options;
    if (!settingsLoaded || !settingsCache) {
        console.error('[DrawSettings] 配置尚未成功加载，拒绝保存');
        drawNotify.error('共享画图配置尚未成功加载，已禁止保存');
        return false;
    }
    let releaseReferences;
    try {
        const committed = await updateDrawSettingsRootPersistent(async (saved) => {
            const current = normalizeSharedDrawSettings(saved);
            const draft = cloneSettingsObject(current);
            if (typeof mutator === 'function') {
                await mutator(draft);
            }
            const oldById = new Map(current.characterTags.map(character => [character.id, characterReference(character)]));
            if (!editNovelReference) {
                // Other drawing settings pages also save the whole shared library.
                for (const character of draft.characterTags) {
                    if (!oldById.has(character.id)) continue;
                    setCharacterReference(character, oldById.get(character.id));
                }
            }
            const next = normalizeSharedDrawSettings(draft);
            const retained = new Set(next.characterTags.flatMap(character => characterReferenceFiles(characterReference(character))));
            const original = new Set([...oldById.values()].flatMap(characterReferenceFiles));
            const retired = [...original].filter(file => !retained.has(file));
            const restored = [...retained].filter(file => !original.has(file));
            if (retired.length || restored.length) {
                const { getCurrentUserHandle } = await import('../../../../../../user.js');
                const owner = getCurrentUserHandle();
                releaseReferences = holdNovelReferenceFiles(owner, [...retired, ...restored]);
                // Record before the write, including requests whose outcome becomes uncertain.
                queueNovelReferenceCleanup(owner, retired);
            }
            next.updatedAt = Date.now();
            return mergeSharedDrawSettingsIntoStorageRoot(saved, next);
        }, { silent });
        if (committed) {
            if (notify) drawNotify.success(okText);
            return true;
        }
        if (notify) drawNotify.error('保存失败');
        return false;
    } catch (error) {
        console.error('[DrawSettings] 保存共享画图设置失败:', error);
        if (notify) drawNotify.error(`保存失败：${error?.message || '网络异常'}`);
        return false;
    } finally {
        releaseReferences?.();
    }
}
