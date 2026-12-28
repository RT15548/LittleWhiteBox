import { TOOL_RESULT_PAGE_CHARS } from '../agent-core/runtime/tool-result-pages.js';
import { tryParseJson } from '../../shared/common/json-candidate.js';
import { getRequestHeaders } from "../../../../../../script.js";
import * as scriptModule from "../../../../../../script.js";
import { getContext } from "../../../../../extensions.js";
import * as extensionsModule from "../../../../../extensions.js";
import * as slashCommandsModule from "../../../../../slash-commands.js";
import { SlashCommand } from "../../../../../slash-commands/SlashCommand.js";
import { ARGUMENT_TYPE, SlashCommandArgument, SlashCommandNamedArgument } from "../../../../../slash-commands/SlashCommandArgument.js";
import { SlashCommandParser } from "../../../../../slash-commands/SlashCommandParser.js";
import { extensionFolderPath } from "../../core/constants.js";
import { isTrustedIframeEvent, postToIframe } from "../../core/iframe-messaging.js";
import { AssistantPermissionStorage, AssistantStorage } from "../../core/server-storage.js";
import { createAssistantPermissionPreference } from './shared/permission-settings.js';
import { createAssistantHostWindow } from "./assistant-host-window.js";
import { shouldAutoRevealWorkspace } from './shared/window-layout.js';
import { TOOL_NAMES } from "./app-src/tooling.js";
import { BUILTIN_SKILLS, skillCatalogLine } from './shared/skill-tools.js';
import { CARD_SKILL, FRONTEND_SKILL, cardSkillContent, frontendSkillContent } from '../card-workspace/assistant-contract.js';
import { hasLiteralCardSegments, readableCardWorkspacePath, readableCardWorkspaceRelativePath } from '../card-workspace/paths.js';
import { cardMoveOriginal } from '../card-workspace/files.js';
import { STATE3_SKILL, state3SkillContent, cardWorkspaceRequest } from '../variables/state3/skill/contract.js';
import { STATE2_SKILL, state2SkillContent } from '../variables/state2/skill/contract.js';
import { LIVE_PAGE_SKILL, livePageSkillContent } from '../live-page-inspection/tool-contract.ts';
import { stopPageCapture } from '../live-page-inspection/element-capture.js';
import { captureInspectionPage } from '../live-page-inspection/screenshot.js';
import { PREVIEW_SURFACE, STOP_PAGE_CAPTURE } from '../live-page-inspection/preview-api.js';
import { createModuleEvents, event_types } from '../../core/event-manager.js';
import { state3JsApiNamespace } from '../variables/state3/skill/public-api.js';
import { withAssistantJsApiManifest } from './shared/extension-jsapi-manifest.ts';
import { WORKSPACE_SCRIPT_SURFACE } from './shared/authoring-jsapi.js';
import { itemDocumentValue } from '../card-workspace/item-document.js';
import { runRegexScript } from '../../../../regex/engine.js';
import { checkJavaScriptSyntax } from '../../shared/common/script-syntax.js';
import { iframeRendererJsApiNamespace } from '../iframe-renderer/assistant-api.ts';
import { processMessageById } from '../iframe-renderer.js';
import { isTauriTavernChatSurfaceManaged } from '../../integrations/tauritavern/environment.js';
import { normalizeSlashSkillTrigger } from "./app-src/slash-command-policy.js";
import { parseApplyPatch } from "../agent-core/tools/apply-patch.js";
import { buildPatchFailureResult, runPatchValidationAndApply } from "../agent-core/tools/apply-patch-execution.js";
import { hostToolErrorFacts } from './shared/host-tool-error.js';
import { createLocalSourcesToolRuntime } from "./shared/local-sources-tool-runtime.js";
import { workspaceRepository } from './shared/workspace-repository.js';
import { ADD_GALLERY_IMAGE } from './shared/image-tools.js';
import { MAX_READ_RETURN_CHARS, MAX_READ_LINE_CHARS, MAX_READ_LINES, headPreviewLines, sliceLinesWithBudget, splitSourceLines, truncateReadLine, workspaceLineFragment } from './shared/read-window.js';
import { readTextPreview } from '../agent-core/runtime/text-preview.js';
import { orderedConcurrentRead } from '../agent-core/runtime/ordered-concurrent-read.js';
import {
    LOOKUP_SCOPE_PROJECT,
    LOOKUP_SCOPE_LOCAL,
    assertLookupScopePath,
    assertLookupScopePattern,
    filterLookupFilesByPath,
    isLocalLookupTarget,
    normalizeLookupScope,
} from "./shared/lookup-scope.js";
import {
    normalizeAssistantSettings, READ_SAVED_CONFIG,
} from './shared/config.js';
import {
    loadSharedAgentSettings,
    onSharedAgentSettingsSaved,
    saveSharedAgentSettings,
    SHARED_AGENT_SETTINGS_KEY,
} from "../agent-core/settings-repository.js";
import {
    findLocalDirectoryByPath as kernelFindLocalDirectoryByPath,
    findLocalSourceFileByPath as kernelFindLocalSourceFileByPath,
    flattenLocalSourceFiles as kernelGetLocalSourceFiles,
    getWritableLocalPathError as kernelGetWritableLocalPathError,
    moveLocalSourceFile as kernelMoveLocalSourceFile,
    moveLocalSourcePath as kernelMoveLocalSourcePath,
    normalizeLocalDirectoryPath as kernelNormalizeLocalDirectoryPath,
    normalizeLocalSourcesSnapshot as kernelNormalizeLocalSourcesSnapshot,
    normalizeWritableLocalPath as kernelNormalizeWritableLocalPath,
    removeLocalSourceFile as kernelRemoveLocalSourceFile,
    removeLocalSourcePath as kernelRemoveLocalSourcePath,
    upsertLocalSourceDirectory as kernelUpsertLocalSourceDirectory,
    upsertLocalSourceFile as kernelUpsertLocalSourceFile,
} from "./shared/local-workspace-kernel.js";
import {
    INTERNAL_WORKSPACE_TOOL_NAMES,
    WORKSPACE_KERNEL_VERSION,
    WORKSPACE_MESSAGE_TYPES,
    WORKSPACE_SOURCES,
    buildWorkspaceOpMeta,
    isWorkspaceMutationTool,
} from "./shared/workspace-protocol.js";
import { observeAsyncCallback, observeBackgroundTask } from '../../shared/common/async-errors.js';

const handleIframeMessageEvent = observeAsyncCallback(handleIframeMessage, { source: import.meta.url, operation: "handleIframeMessage" });


const MODULE_ID = 'assistant';
const OVERLAY_ID = 'xiaobaix-assistant-overlay';
const MINIMIZED_STYLE_ID = 'xiaobaix-assistant-minimized-style';
const HTML_PATH = `${extensionFolderPath}/modules/assistant/assistant-overlay.html`;
const MANIFEST_PATH = `${extensionFolderPath}/modules/assistant/assistant-file-manifest.json`;
const JSAPI_MANIFEST_PATH = `${extensionFolderPath}/modules/assistant/st-jsapi-manifest.json`;
const TOOL_RESULT = 'xb-assistant:tool-result';
const TOOL_ERROR = 'xb-assistant:tool-error';
const CONFIG_SAVED = 'xb-assistant:config-saved';
const CONFIG_SAVE_ERROR = 'xb-assistant:config-save-error';
const SKILLS_UPDATED = 'xb-assistant:skills-updated';
const LOCAL_SOURCES_UPDATED = WORKSPACE_MESSAGE_TYPES.UPDATED;
const EDITOR_CONTEXT_UPDATED = 'xb-assistant:editor-context';
const HANDOFF_STORED = 'xb-assistant:handoff-stored';
const WORKSPACE_PREFIX = 'LittleWhiteBox_Assistant_';
const DEFAULT_WORKSPACE_FILE = `${WORKSPACE_PREFIX}Worklog.md`;
const DEFAULT_IDENTITY_FILE = `${WORKSPACE_PREFIX}Identity.md`;
const DEFAULT_SKILLS_FILE = `${WORKSPACE_PREFIX}Skills.json`;
const SKILL_FILE_PREFIX = `${WORKSPACE_PREFIX}Skill_`;
const MEMORY_WORKSPACE_PREFIX = 'memory/';
const MEMORY_SKILLS_PREFIX = `${MEMORY_WORKSPACE_PREFIX}skills/`;
const MEMORY_NOTES_PREFIX = `${MEMORY_WORKSPACE_PREFIX}notes/`;
const DEFAULT_IDENTITY_CONTENT = '你默认叫“小白助手”，这里是你的身份设定，用于保持长期工作习惯和创作风格，请尽快引导用户设定你的身份';
const DEFAULT_WORKLOG_CONTENT = '这里是你的工作记录，用于记录长期结论、经验、待办和用户特别交代的事项。';
const EMPTY_SKILLS_CATALOG = Object.freeze({
    version: 1,
    skills: [],
});
const MAX_SKILL_PROMPT_ITEMS = 20;
const MAX_READ_FILE_BYTES = 100 * 1024;
const MAX_JSAPI_RETURN_CHARS = 50 * 1024;
const READ_STREAM_HEAD_EXTRA_LINES = 8;
const READ_STREAM_HEAD_EXTRA_CHARS = MAX_READ_LINE_CHARS * 2;
const MAX_PATH_SUGGESTIONS = 3;

let hostWindow = null;
let manifestCache = null;
let jsApiManifestCache = null;
let jsApiRuntimeModulePromise = null;
const activeToolControllers = new Map();
const activeSkillProposalTokens = new Map();
let settingsCache = null;
let settingsLoaded = false;
let localSourcesCache = [];
let editorContextCache = null;
let editorContextSequence = 0;
let pendingCardReload = null;
const assistantPermission = createAssistantPermissionPreference(AssistantPermissionStorage, () => AssistantStorage.getStrict(SHARED_AGENT_SETTINGS_KEY));
let localSourcesToolRuntime = null;
let assistantFrameReady = false;
let pendingOpenSettingsReveal = false;
let pendingCardWorkspace = null;
let pendingDraftMessage = '';

function summarizeLocalSourcesForDebug(localSources) {
    const normalizedSources = normalizeLocalSourcesSnapshot(localSources);
    const files = normalizedSources.flatMap((source) => Array.isArray(source?.files) ? source.files : []);
    return {
        sourceCount: normalizedSources.length,
        fileCount: files.length,
        samplePaths: files.slice(0, 6).map((file) => String(file?.publicPath || file?.path || '')).filter(Boolean),
    };
}

// Selected code is whitespace-sensitive: blank input is dropped, other text stays verbatim.
function trimEditorContextText(text = '', limit = 1200) {
    const value = String(text || '');
    if (!value.trim()) return '';
    if (value.length <= limit) return value;
    return `${value.slice(0, limit)}...`;
}

function normalizeEditorContextPayload(payload = null) {
    if (!payload || typeof payload !== 'object') return null;
    const filePath = String(payload.filePath || payload.path || '').trim();
    const note = String(payload.note || '').trim();
    const selectionText = trimEditorContextText(payload.selectionText || payload.selectedText || '', 1200);
    const lineStart = Number.isFinite(Number(payload.lineStart || payload.startLine))
        ? Number(payload.lineStart || payload.startLine)
        : '';
    const lineEnd = Number.isFinite(Number(payload.lineEnd || payload.endLine))
        ? Number(payload.lineEnd || payload.endLine)
        : '';
    const source = String(payload.source || 'external-editor').trim() || 'external-editor';
    if (!filePath && !note && !selectionText) return null;
    return {
        source,
        filePath,
        note,
        selectionText,
        lineStart,
        lineEnd,
    };
}

// The handoff stays here until the assistant reports it stored in a sent user message,
// so closing the window before sending keeps it, and a stored one is never sent again.
function postEditorContextToIframe() {
    const iframe = getAssistantHostWindow().getIframe();
    if (!assistantFrameReady || !iframe) return false;
    postToIframe(iframe, {
        type: EDITOR_CONTEXT_UPDATED,
        payload: editorContextCache,
    });
    return true;
}

function setAssistantEditorContext(payload = null) {
    const context = normalizeEditorContextPayload(payload);
    editorContextCache = context && { ...context, id: ++editorContextSequence };
    postEditorContextToIframe();
    return editorContextCache;
}

function clearAssistantEditorContext() {
    editorContextCache = null;
    postEditorContextToIframe();
}

function handleAssistantEditorContextEvent(event) {
    const detail = event?.detail;
    if (!detail) {
        clearAssistantEditorContext();
        return;
    }
    setAssistantEditorContext(detail);
}

async function persistAssistantSettings(patch, { silent = true } = {}) {
    const result = await saveSharedAgentSettings(patch, {
        source: 'assistant',
        storage: AssistantStorage,
        silent,
        normalizeOptions: {
            defaultWorkspaceFileName: DEFAULT_WORKSPACE_FILE,
            normalizeWorkspaceName,
        },
    });
    if (result.unconfirmed) settingsLoaded = false;
    if (result.ok && result.config) {
        settingsCache = result.config;
        settingsLoaded = true;
    }
    return result;
}

async function loadAssistantSettings(options = {}) {
    if (!options.verify && options.force !== true && settingsLoaded && settingsCache) return settingsCache;

    const loaded = await loadSharedAgentSettings({
        storage: AssistantStorage,
        verify: options.verify,
        normalizeOptions: {
            defaultWorkspaceFileName: DEFAULT_WORKSPACE_FILE,
            normalizeWorkspaceName,
        },
    });
    settingsCache = loaded;
    settingsLoaded = true;
    return settingsCache;
}

function getAssistantSettings() {
    return settingsCache || normalizeAssistantSettings({}, {
        defaultWorkspaceFileName: DEFAULT_WORKSPACE_FILE,
        normalizeWorkspaceName,
    });
}

function buildRuntimeConfig() {
    const settings = getAssistantSettings();
    return {
        ...settings,
        workspaceFileName: settings.workspaceFileName || DEFAULT_WORKSPACE_FILE,
        toolInfo: {
            readableSources: ['littlewhitebox', 'sillytavern-public', 'session-local-source'],
            writableSources: ['session-local-source'],
            writableTemporaryRoot: 'local/',
            writableWorkspacePrefix: WORKSPACE_PREFIX,
        },
        workspace: {
            kernelVersion: WORKSPACE_KERNEL_VERSION,
        },
    };
}

async function buildAssistantRuntimePayload(signal) {
    let fileIndex;
    try {
        fileIndex = await loadManifest(signal);
    } catch (error) {
        console.warn('[Assistant] Failed to load the reference index:', error);
    }

    let identityContent = DEFAULT_IDENTITY_CONTENT;
    try {
        const identityFile = await ensureUserFile(DEFAULT_IDENTITY_FILE, DEFAULT_IDENTITY_CONTENT, { signal });
        identityContent = String(identityFile.content || '').trim() || DEFAULT_IDENTITY_CONTENT;
    } catch {
        identityContent = DEFAULT_IDENTITY_CONTENT;
    }

    try {
        await ensureUserFile(getAssistantSettings().workspaceFileName || DEFAULT_WORKSPACE_FILE, DEFAULT_WORKLOG_CONTENT, { signal });
    } catch (caughtError) {
        console.warn({ source: import.meta.url, operation: "buildAssistantRuntimePayload" }, caughtError);
    }

    const skillsRuntime = await readSkillsRuntimeData({ signal });
    return {
        moduleId: MODULE_ID,
        extensionPath: extensionFolderPath,
        indexedFileCount: fileIndex?.files?.length || 0,
        hostVersion: scriptModule.CLIENT_VERSION?.split(':')[1],
        referenceVersion: fileIndex?.referenceVersion,
        identityContent,
        workspace: {
            kernelVersion: WORKSPACE_KERNEL_VERSION,
            version: getLocalSourcesToolRuntime().getWorkspaceState().version,
        },
        ...skillsRuntime,
    };
}

function normalizeLocalSourcesSnapshot(localSources) {
    return kernelNormalizeLocalSourcesSnapshot(localSources);
}

function getLocalSourceFiles(localSources = localSourcesCache) {
    return kernelGetLocalSourceFiles(localSources).map(({ sourceId, sourceLabel, ...file }) => file);
}

function getLookupIndexedFiles(manifest, localSources = localSourcesCache, scope = LOOKUP_SCOPE_PROJECT) {
    if (scope === LOOKUP_SCOPE_LOCAL) {
        return getLocalSourceFiles(localSources);
    }
    return Array.isArray(manifest?.files) ? manifest.files : [];
}

function findLocalSourceFileByPath(publicPath, localSources = localSourcesCache) {
    const normalizedPath = String(publicPath || '').trim();
    if (!normalizedPath.startsWith('local/')) return null;
    const matched = kernelFindLocalSourceFileByPath(normalizedPath, localSources);
    if (!matched) {
        console.info('[Assistant][LocalSourcesLookup] findLocalSourceFileByPath:miss', {
            path: normalizedPath,
            snapshot: summarizeLocalSourcesForDebug(localSources),
        });
    }
    return matched;
}

function normalizeLocalDirectoryPath(rawPath) {
    return kernelNormalizeLocalDirectoryPath(rawPath);
}

function findLocalDirectoryByPath(publicPath, localSources = localSourcesCache) {
    const match = kernelFindLocalDirectoryByPath(localSources, publicPath);
    if (!match) return null;
    return {
        path: match.directoryPath,
        files: match.files.map((file) => ({ ...file, publicPath: file.publicPath || file.path })),
        directories: match.directories,
        source: match.source,
    };
}

function getWritableLocalPathError(rawPath) {
    return kernelGetWritableLocalPathError(rawPath);
}

function normalizeWritableLocalPath(rawPath) {
    return kernelNormalizeWritableLocalPath(rawPath);
}

function upsertLocalSourceDirectory(localSources, directoryPath = '') {
    return kernelUpsertLocalSourceDirectory(localSources, directoryPath);
}

function upsertLocalSourceFile(localSources, publicPath, content) {
    return kernelUpsertLocalSourceFile(localSources, publicPath, content);
}

function removeLocalSourceFile(localSources, publicPath) {
    return kernelRemoveLocalSourceFile(localSources, publicPath);
}

function removeLocalSourcePath(localSources, publicPath) {
    try {
        return kernelRemoveLocalSourcePath(localSources, publicPath);
    } catch (error) {
        if (String(error?.message || '') === 'local_path_not_found') {
            throw new Error('local_file_not_found');
        }
        throw error;
    }
}

function moveLocalSourceFile(localSources, fromPath, toPath, options = {}) {
    return kernelMoveLocalSourceFile(localSources, fromPath, toPath, { ...options, moveOriginal: cardMoveOriginal });
}

function moveLocalSourcePath(localSources, fromPath, toPath, options = {}) {
    try {
        return kernelMoveLocalSourcePath(localSources, fromPath, toPath, { ...options, moveOriginal: cardMoveOriginal });
    } catch (error) {
        if (String(error?.message || '') === 'local_path_not_found') {
            throw new Error('local_file_not_found');
        }
        throw error;
    }
}

async function loadManifest(signal) {
    if (manifestCache) return manifestCache;
    const response = await fetch(MANIFEST_PATH, {
        cache: 'no-cache',
        signal,
    });
    if (!response.ok) {
        throw new Error(`manifest_load_failed:${response.status}`);
    }
    manifestCache = await response.json();
    return manifestCache;
}

async function loadJsApiManifest(signal) {
    if (jsApiManifestCache) return jsApiManifestCache;
    const response = await fetch(JSAPI_MANIFEST_PATH, {
        cache: 'no-cache',
        signal,
    });
    if (!response.ok) {
        throw new Error(`jsapi_manifest_load_failed:${response.status}`);
    }
    jsApiManifestCache = withAssistantJsApiManifest(await response.json());
    return jsApiManifestCache;
}

async function loadJsApiRuntimeModule() {
    if (!jsApiRuntimeModulePromise) {
        jsApiRuntimeModulePromise = import('./runtime-src/jsapi-runtime.js');
    }
    return jsApiRuntimeModulePromise;
}

function createAllowedPathTree(paths = [], prefix = '') {
    const root = { allowSelf: false, children: new Map() };
    paths.forEach((item) => {
        const pathText = String(item || '').trim();
        if (!pathText.startsWith(prefix)) return;
        const remainder = pathText.slice(prefix.length);
        const segments = remainder.split('.').filter(Boolean);
        if (!segments.length) return;

        let current = root;
        segments.forEach((segment, index) => {
            if (!current.children.has(segment)) {
                current.children.set(segment, { allowSelf: false, children: new Map() });
            }
            current = current.children.get(segment);
            if (index === segments.length - 1) {
                current.allowSelf = true;
            }
        });
    });
    return root;
}

function cloneDocumentedValue(sourceValue, treeNode) {
    if (!treeNode) return undefined;
    const hasChildren = treeNode.children.size > 0;

    if (!hasChildren) {
        return sourceValue;
    }

    return cloneDocumentedNamespace(sourceValue, treeNode);
}

function cloneDocumentedNamespace(sourceNamespace, tree) {
    const target = Object.create(null);
    tree.children.forEach((childNode, key) => {
        if (sourceNamespace == null || !(key in sourceNamespace)) return;
        const clonedChild = cloneDocumentedValue(sourceNamespace[key], childNode);
        target[key] = clonedChild;
    });
    return Object.freeze(target);
}

function buildDocumentedJsApiContext(rawContext, manifest = {}) {
    const ctxTree = createAllowedPathTree(Array.isArray(manifest.allowedPaths) ? manifest.allowedPaths : [], 'ctx.');
    return cloneDocumentedNamespace(rawContext, ctxTree);
}

function buildDocumentedJsApiNamespace(manifest = {}, signal) {
    let workspace;
    const slashRuntimeNamespace = {
        ...slashCommandsModule,
        SlashCommandParser,
        SlashCommand,
        ARGUMENT_TYPE,
        SlashCommandArgument,
        SlashCommandNamedArgument,
    };

    return Object.freeze({
        state3: state3JsApiNamespace(globalThis.LWB_StateV3, signal),
        get workspace() { return workspace ??= getAssistantHostWindow().getIframe().contentWindow[WORKSPACE_SCRIPT_SURFACE](signal); },
        javascript: Object.freeze({ check: checkJavaScriptSyntax }),
        cardFiles: Object.freeze({ testRegex: (documentText, sample) => runRegexScript(itemDocumentValue('regex', documentText), sample) }),
        workspacePreview: Object.freeze({ click: (path, selector) => getAssistantHostWindow().getIframe().contentWindow[PREVIEW_SURFACE].click(path, selector) }),
        iframeRenderer: iframeRendererJsApiNamespace(processMessageById, isTauriTavernChatSurfaceManaged()),
        script: cloneDocumentedNamespace(
            scriptModule,
            createAllowedPathTree(Array.isArray(manifest.allowedPaths) ? manifest.allowedPaths : [], 'st.script.'),
        ),
        extensions: cloneDocumentedNamespace(
            extensionsModule,
            createAllowedPathTree(Array.isArray(manifest.allowedPaths) ? manifest.allowedPaths : [], 'st.extensions.'),
        ),
        slash: cloneDocumentedNamespace(
            slashRuntimeNamespace,
            createAllowedPathTree(Array.isArray(manifest.allowedPaths) ? manifest.allowedPaths : [], 'st.slash.'),
        ),
    });
}

function normalizeWorkspaceName(input) {
    const raw = String(input || DEFAULT_WORKSPACE_FILE).trim() || DEFAULT_WORKSPACE_FILE;
    const sanitized = raw.replace(/[^a-zA-Z0-9_.-]/g, '_').replace(/^_+/, '');
    const prefixed = sanitized.startsWith(WORKSPACE_PREFIX) ? sanitized : `${WORKSPACE_PREFIX}${sanitized}`;
    return prefixed || DEFAULT_WORKSPACE_FILE;
}

function normalizeSkillSlug(input) {
    return String(input || '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 64);
}

function normalizeSkillFileName(input) {
    const raw = String(input || '').trim();
    if (!raw) return '';
    const sanitized = raw.replace(/[^a-zA-Z0-9_.-]/g, '_').replace(/^_+/, '');
    if (!sanitized) return '';
    const withoutExtension = sanitized.replace(/\.md$/i, '');
    const withPrefix = withoutExtension.startsWith(SKILL_FILE_PREFIX)
        ? withoutExtension
        : `${SKILL_FILE_PREFIX}${withoutExtension.replace(/^LittleWhiteBox_Assistant_/, '')}`;
    return `${withPrefix}.md`;
}

function safeJsonString(value) {
    return JSON.stringify(String(value ?? ''));
}

function getMissingGenerateSkillSaveFields(args = {}) {
    const requiredRequestFields = ['triggers', 'slashTriggers'];

    return requiredRequestFields.filter((field) => !Object.prototype.hasOwnProperty.call(args, field));
}

function normalizeSkillCatalogEntry(entry = {}) {
    if (!entry || typeof entry !== 'object') return null;
    const id = String(entry.id || '').trim();
    const title = String(entry.title || '').trim();
    const filename = normalizeSkillFileName(entry.filename || '');
    if (!id || !title || !filename) return null;
    const seenTriggers = new Set();
    const triggers = Array.isArray(entry.triggers)
        ? entry.triggers
            .map((item) => String(item || '').trim())
            .filter(Boolean)
            .filter((item) => {
                const lowered = item.toLowerCase();
                if (seenTriggers.has(lowered)) return false;
                seenTriggers.add(lowered);
                return true;
            })
        : [];
    const seenSlashTriggers = new Set();
    const slashTriggers = Array.isArray(entry.slashTriggers)
        ? entry.slashTriggers
            .map((item) => normalizeSlashSkillTrigger(item))
            .filter(Boolean)
            .filter((item) => {
                if (seenSlashTriggers.has(item)) return false;
                seenSlashTriggers.add(item);
                return true;
            })
        : [];
    return {
        id,
        title,
        summary: String(entry.summary || '').trim(),
        filename,
        triggers,
        slashTriggers,
        enabled: entry.enabled !== false,
        updatedAt: String(entry.updatedAt || '').trim() || new Date().toISOString(),
    };
}

function normalizeSkillsCatalog(catalog = {}) {
    const skills = Array.isArray(catalog.skills)
        ? catalog.skills.map(normalizeSkillCatalogEntry).filter(Boolean)
        : [];
    return {
        version: 1,
        skills,
    };
}

function serializeSkillsCatalog(catalog = EMPTY_SKILLS_CATALOG) {
    return `${JSON.stringify(normalizeSkillsCatalog(catalog), null, 2)}\n`;
}

function parseSkillsCatalog(text = '') {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)
        || parsed.version !== 1 || !Array.isArray(parsed.skills)) {
        throw new Error('技能目录需要 version: 1 和 skills 数组；原文件未修改。');
    }
    const ids = new Set();
    const filenames = new Set();
    const skills = [];
    for (const [index, entry] of parsed.skills.entries()) {
        const valid = entry && typeof entry === 'object' && !Array.isArray(entry)
            && ['id', 'title', 'filename'].every(key => typeof entry[key] === 'string' && entry[key].trim())
            && ['summary', 'updatedAt'].every(key => entry[key] === undefined || typeof entry[key] === 'string')
            && ['triggers', 'slashTriggers'].every(key => entry[key] === undefined
                || (Array.isArray(entry[key]) && entry[key].every(value => typeof value === 'string')))
            && (entry.enabled === undefined || typeof entry.enabled === 'boolean');
        const normalized = valid ? normalizeSkillCatalogEntry(entry) : null;
        if (!normalized || ids.has(normalized.id) || filenames.has(normalized.filename)) {
            throw new Error(`技能目录第 ${index + 1} 项格式错误，或 id、filename 重复；原文件未修改。`);
        }
        ids.add(normalized.id);
        filenames.add(normalized.filename);
        skills.push(normalized);
    }
    return { version: 1, skills };
}

function buildSkillsPromptSummary(catalog = EMPTY_SKILLS_CATALOG) {
    const enabledSkills = (catalog.skills || []).filter((item) => item.enabled !== false);
    if (!enabledSkills.length) return '';
    const visibleSkills = enabledSkills.slice(0, MAX_SKILL_PROMPT_ITEMS);
    const lines = [
        '技能目录摘要：这里只列出技能简介，正文由 ReadSkill 返回。用条目中的 id 直接读取所需技能；查找未列出的技能或完整条目信息时使用 ReadSkillsCatalog。',
    ];
    visibleSkills.forEach((skill) => {
        lines.push(`- ${skill.title}｜${skill.summary || '无摘要'}｜id: ${skill.id}｜触发词: ${(skill.triggers || []).join(', ') || '无'}｜文件: ${skill.filename}`);
    });
    if (enabledSkills.length > visibleSkills.length) {
        lines.push(`- 其余 ${enabledSkills.length - visibleSkills.length} 条技能未注入；如需查看，请调用 ReadSkillsCatalog。`);
    }
    return lines.join('\n');
}

function buildSkillWorkspacePath(filename = '') {
    const normalized = normalizeSkillFileName(filename);
    if (!normalized) return '';
    return `${MEMORY_SKILLS_PREFIX}${normalized}`;
}

function normalizeSkillWorkspacePath(pathText = '') {
    const normalized = String(pathText || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (normalized.startsWith(MEMORY_SKILLS_PREFIX)) {
        return buildSkillWorkspacePath(normalized.slice(MEMORY_SKILLS_PREFIX.length));
    }
    if (normalized.startsWith('skills/')) {
        return buildSkillWorkspacePath(normalized.slice('skills/'.length));
    }
    return '';
}

function getFilenameFromSkillWorkspacePath(pathText = '') {
    const normalized = normalizeSkillWorkspacePath(pathText);
    if (!normalized) return '';
    return normalizeSkillFileName(normalized.slice(MEMORY_SKILLS_PREFIX.length));
}

function getMemoryNoteDisplayName(kind = '', options = {}) {
    if (kind === 'identity') return 'Identity.md';
    if (kind === 'worklog') {
        const configuredName = normalizeWorkspaceName(options.workspaceFileName || getAssistantSettings().workspaceFileName || DEFAULT_WORKSPACE_FILE);
        return configuredName.startsWith(WORKSPACE_PREFIX)
            ? configuredName.slice(WORKSPACE_PREFIX.length)
            : configuredName;
    }
    return '';
}

function buildMemoryNoteWorkspacePath(kind = '', options = {}) {
    const displayName = getMemoryNoteDisplayName(kind, options);
    if (!displayName) return '';
    return `${MEMORY_NOTES_PREFIX}${displayName}`;
}

function buildSkillFileContent({
    id,
    title,
    summary,
    triggers,
    slashTriggers,
    whenToUse,
    enabled,
    createdAt,
    updatedAt,
    body,
}) {
    const triggerLines = Array.isArray(triggers) && triggers.length
        ? triggers.map((item) => `  - ${safeJsonString(item)}`).join('\n')
        : '  - "skill"';
    const slashTriggerLines = Array.isArray(slashTriggers) && slashTriggers.length
        ? slashTriggers.map((item) => `  - ${safeJsonString(item)}`).join('\n')
        : '';
    const normalizedBody = String(body || '').trim();
    return [
        '---',
        `id: ${safeJsonString(id)}`,
        `title: ${safeJsonString(title)}`,
        `summary: ${safeJsonString(summary)}`,
        'triggers:',
        triggerLines,
        ...(slashTriggerLines ? ['slash_triggers:', slashTriggerLines] : []),
        `when_to_use: ${safeJsonString(whenToUse)}`,
        `enabled: ${enabled !== false ? 'true' : 'false'}`,
        `created_at: ${safeJsonString(createdAt)}`,
        `updated_at: ${safeJsonString(updatedAt)}`,
        '---',
        '',
        normalizedBody,
        '',
    ].join('\n');
}

function parseSkillFrontmatterListValue(rawValue = '') {
    const value = String(rawValue ?? '').trim();
    if (!value) return '';
    const candidate = tryParseJson(value);
    if (candidate.ok && typeof candidate.value === 'string') return candidate.value;
    return value.replace(/^"([\s\S]*)"$/, '$1').replace(/^'([\s\S]*)'$/, '$1');
}

function parseStructuredSkillFile(content = '') {
    const text = String(content || '');
    const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
    if (!match) return null;

    const frontmatter = match[1];
    const body = String(match[2] || '').replace(/\s+$/, '');
    const parsed = {
        body,
        triggers: [],
        slashTriggers: [],
    };

    const lines = frontmatter.split(/\r?\n/);
    let index = 0;
    while (index < lines.length) {
        const line = lines[index];
        if (!line) {
            index += 1;
            continue;
        }

        if (line.startsWith('triggers:') || line.startsWith('slash_triggers:')) {
            const targetKey = line.startsWith('slash_triggers:') ? 'slashTriggers' : 'triggers';
            index += 1;
            while (index < lines.length && /^\s*-\s+/.test(lines[index])) {
                const triggerValue = lines[index].replace(/^\s*-\s+/, '').trim();
                parsed[targetKey].push(parseSkillFrontmatterListValue(triggerValue));
                index += 1;
            }
            continue;
        }

        const separatorIndex = line.indexOf(':');
        if (separatorIndex <= 0) {
            index += 1;
            continue;
        }

        const key = line.slice(0, separatorIndex).trim();
        const rawValue = line.slice(separatorIndex + 1).trim();
        if (!key) {
            index += 1;
            continue;
        }

        if (rawValue === 'true' || rawValue === 'false') {
            parsed[key] = rawValue === 'true';
        } else if (rawValue) {
            try {
                parsed[key] = JSON.parse(rawValue);
            } catch {
                parsed[key] = rawValue.replace(/^"+|"+$/g, '');
            }
        } else {
            parsed[key] = '';
        }
        index += 1;
    }

    return parsed;
}

function validateSkillBody(content = '') {
    const requiredSections = [
        '# Goal',
        '# When to Use',
        '# Inputs',
        '# Workflow',
        '# Pitfalls',
        '# Examples',
        '# References',
    ];
    const normalized = String(content || '');
    const missing = requiredSections.filter((section) => !normalized.includes(section));
    return {
        ok: missing.length === 0,
        missing,
    };
}

function createSkillProposalToken(payload = {}) {
    const token = `skill-proposal-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    activeSkillProposalTokens.set(token, {
        ...payload,
        createdAt: Date.now(),
    });
    return token;
}

function getSkillProposalToken(token) {
    const normalized = String(token || '').trim();
    if (!normalized) return null;
    return activeSkillProposalTokens.get(normalized) || null;
}

function deleteSkillProposalToken(token) {
    const normalized = String(token || '').trim();
    if (!normalized) return;
    activeSkillProposalTokens.delete(normalized);
}

function ensureNotAborted(signal) {
    if (signal?.aborted) {
        throw new Error('tool_aborted');
    }
}

async function fetchTextResponse(publicPath, options = {}) {
    const cacheKey = String(publicPath || '').trim();
    if (!cacheKey) throw new Error('empty_path');

    const response = await fetch(`/${cacheKey}`, {
        cache: 'no-cache',
        signal: options.signal,
    });
    if (!response.ok) {
        throw new Error(`file_read_failed:${response.status}`);
    }
    return response;
}

async function readRemoteTextPreview(publicPath, options, lineLimit, tail) {
    const response = await fetchTextResponse(publicPath, options);
    return readTextPreview(response, {
        lineLimit,
        extraLines: READ_STREAM_HEAD_EXTRA_LINES,
        charLimit: MAX_READ_RETURN_CHARS + READ_STREAM_HEAD_EXTRA_CHARS,
        lineChars: MAX_READ_LINE_CHARS,
        tail,
        assertCurrent: () => ensureNotAborted(options.signal),
    });
}

async function readTextFile(publicPath, options = {}) {
    const cacheKey = String(publicPath || '').trim();
    if (!cacheKey) throw new Error('empty_path');
    const localEntry = findLocalSourceFileByPath(cacheKey, options.localSources);
    if (localEntry) {
        console.info('[Assistant][Read] readTextFile:local-hit', {
            path: cacheKey,
            snapshot: summarizeLocalSourcesForDebug(options.localSources),
        });
        return localEntry.content;
    }
    if (cacheKey.startsWith('local/')) {
        throw new Error('local_file_not_found');
    }

    console.info('[Assistant][Read] readTextFile:fetch', {
        path: cacheKey,
        snapshot: summarizeLocalSourcesForDebug(options.localSources),
    });
    const response = await fetch(`/${cacheKey}`, {
        cache: 'no-cache',
        signal: options.signal,
    });
    if (!response.ok) {
        throw new Error(`file_read_failed:${response.status}`);
    }
    const text = await response.text();
    return text;
}

function escapeRegExp(text) {
    return String(text || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizePathForMatch(value) {
    return String(value || '').replace(/\\/g, '/');
}

function escapeCharClass(text) {
    return String(text || '').replace(/\\/g, '\\\\').replace(/\]/g, '\\]');
}

function findMatchingToken(text, startIndex, openChar, closeChar) {
    let depth = 0;
    for (let index = startIndex; index < text.length; index += 1) {
        const char = text[index];
        if (char === '\\') {
            index += 1;
            continue;
        }
        if (char === openChar) depth += 1;
        if (char === closeChar) {
            depth -= 1;
            if (depth === 0) return index;
        }
    }
    return -1;
}

function splitTopLevel(text, separator = ',') {
    const parts = [];
    let depth = 0;
    let current = '';
    for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        if (char === '\\') {
            current += char;
            if (index + 1 < text.length) {
                current += text[index + 1];
                index += 1;
            }
            continue;
        }
        if (char === '{' || char === '[' || char === '(') depth += 1;
        if (char === '}' || char === ']' || char === ')') depth = Math.max(0, depth - 1);
        if (char === separator && depth === 0) {
            parts.push(current);
            current = '';
            continue;
        }
        current += char;
    }
    parts.push(current);
    return parts;
}

function globFragmentToRegex(pattern) {
    let regexText = '';
    for (let index = 0; index < pattern.length; index += 1) {
        const char = pattern[index];
        const nextChar = pattern[index + 1];

        if (char === '\\') {
            if (index + 1 < pattern.length) {
                regexText += escapeRegExp(pattern[index + 1]);
                index += 1;
            } else {
                regexText += '\\\\';
            }
            continue;
        }

        if (char === '*') {
            if (nextChar === '*') {
                const afterNext = pattern[index + 2];
                if (afterNext === '/') {
                    regexText += '(?:.*\\/)?';
                    index += 2;
                } else {
                    regexText += '.*';
                    index += 1;
                }
            } else {
                regexText += '[^/]*';
            }
            continue;
        }

        if (char === '?') {
            regexText += '[^/]';
            continue;
        }

        if (char === '[') {
            const closingIndex = pattern.indexOf(']', index + 1);
            if (closingIndex === -1) {
                regexText += '\\[';
                continue;
            }
            const rawClass = pattern.slice(index + 1, closingIndex);
            const negated = rawClass.startsWith('!');
            const classBody = negated ? rawClass.slice(1) : rawClass;
            regexText += `[${negated ? '^' : ''}${escapeCharClass(classBody)}]`;
            index = closingIndex;
            continue;
        }

        if (char === '{') {
            const closingIndex = findMatchingToken(pattern, index, '{', '}');
            if (closingIndex === -1) {
                regexText += '\\{';
                continue;
            }
            const rawGroup = pattern.slice(index + 1, closingIndex);
            const alternatives = splitTopLevel(rawGroup).filter(Boolean);
            if (alternatives.length > 1) {
                regexText += `(?:${alternatives.map((item) => globFragmentToRegex(item)).join('|')})`;
            } else {
                regexText += `\\{${escapeRegExp(rawGroup)}\\}`;
            }
            index = closingIndex;
            continue;
        }

        regexText += escapeRegExp(char);
    }
    return regexText;
}

function compileGlobPattern(pattern) {
    const normalized = normalizePathForMatch(pattern).trim();
    if (!normalized) {
        throw new Error('glob_pattern_required');
    }

    const regex = new RegExp(`^${globFragmentToRegex(normalized)}$`, 'i');
    const basenameRegex = normalized.includes('/')
        ? null
        : new RegExp(`^${globFragmentToRegex(normalized)}$`, 'i');

    return {
        pattern: normalized,
        regex,
        basenameRegex,
    };
}

function matchesGlob(publicPath, relativePath, matcher) {
    const readable = readableCardWorkspacePath(publicPath);
    const fullPath = normalizePathForMatch(readable);
    const shortPath = normalizePathForMatch(readableCardWorkspaceRelativePath(publicPath, relativePath));
    if (matcher.regex.test(fullPath) || matcher.regex.test(shortPath)
        || (!hasLiteralCardSegments(readable) && (matcher.regex.test(normalizePathForMatch(publicPath)) || matcher.regex.test(normalizePathForMatch(relativePath))))) {
        return true;
    }
    if (matcher.basenameRegex) {
        const fullName = fullPath.split('/').pop() || '';
        const shortName = shortPath.split('/').pop() || '';
        return matcher.basenameRegex.test(fullName) || matcher.basenameRegex.test(shortName);
    }
    return false;
}

function normalizeIndexedDirectoryPath(rawPath = '') {
    const normalized = String(rawPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!normalized) return '';
    return normalized.endsWith('/') ? normalized : `${normalized}/`;
}

function buildDirectoryItems(files, directoryPath, localSources = localSourcesCache) {
    const normalizedPrefix = directoryPath.toLowerCase();
    const entryMap = new Map();

    const registerChild = (publicPath, source, type, descendantIncrement = 0) => {
        const normalizedPath = String(publicPath || '').toLowerCase();
        if (!normalizedPath.startsWith(normalizedPrefix)) return;

        const remainder = String(publicPath || '').slice(directoryPath.length);
        if (!remainder) return;

        const slashIndex = remainder.indexOf('/');
        const childName = slashIndex === -1 ? remainder : remainder.slice(0, slashIndex);
        const isDirectory = type === 'directory' || slashIndex !== -1;
        const childPath = isDirectory ? `${directoryPath}${childName}/` : `${directoryPath}${childName}`;
        const existing = entryMap.get(childPath);

        if (existing) {
            existing.descendantFileCount += descendantIncrement;
            if (isDirectory) existing.type = 'directory';
            return;
        }

        entryMap.set(childPath, {
            publicPath: childPath,
            source,
            type: isDirectory ? 'directory' : 'file',
            descendantFileCount: descendantIncrement,
        });
    };

    files.forEach((entry) => {
        registerChild(entry.publicPath, entry.source, 'file', 1);
    });

    normalizeLocalSourcesSnapshot(localSources).forEach((source) => {
        source.directories.forEach((directory) => {
            registerChild(`${source.rootPath}${directory}/`, 'session-local-source', 'directory', 0);
        });
    });

    return Array.from(entryMap.values()).sort((a, b) => a.publicPath.localeCompare(b.publicPath, 'zh-CN'));
}

function directoryExistsAtPath(directoryPath, files, localSources = localSourcesCache) {
    const normalizedDirectoryPath = normalizeIndexedDirectoryPath(directoryPath);
    if (!normalizedDirectoryPath) return false;
    if (normalizedDirectoryPath === 'local/') return true;
    if (files.some((entry) => String(entry.publicPath || '').startsWith(normalizedDirectoryPath))) {
        return true;
    }
    if (normalizedDirectoryPath.startsWith('local/')) {
        return !!findLocalDirectoryByPath(normalizedDirectoryPath, localSources);
    }
    return false;
}

function truncateSearchLine(line = '') {
    return truncateReadLine(line);
}

function rankPathSuggestion(entry, targetPath = '') {
    const target = String(targetPath || '').toLowerCase();
    const publicPath = String(entry?.publicPath || '').toLowerCase();
    const relativePath = String(entry?.relativePath || '').toLowerCase();
    const basename = publicPath.split('/').pop() || '';
    const targetBasename = target.split('/').pop() || '';
    if (!target) return 0;
    if (publicPath === target) return 100;
    if (relativePath === target) return 95;
    if (basename && basename === targetBasename) return 90;
    if (publicPath.endsWith(`/${target}`) || relativePath.endsWith(`/${target}`)) return 80;
    if (publicPath.includes(target) || relativePath.includes(target)) return 70;
    if (target.includes(basename) && basename) return 60;
    if (targetBasename && basename.includes(targetBasename)) return 50;
    return 0;
}

function findPathSuggestions(targetPath = '', indexedFiles = [], limit = MAX_PATH_SUGGESTIONS) {
    const ranked = indexedFiles
        .map((entry) => ({ entry, score: rankPathSuggestion(entry, targetPath) }))
        .filter((item) => item.score > 0)
        .sort((left, right) => right.score - left.score || String(left.entry.publicPath || '').localeCompare(String(right.entry.publicPath || ''), 'zh-CN'));
    const seen = new Set();
    const suggestions = [];
    ranked.forEach((item) => {
        const publicPath = String(item.entry.publicPath || '').trim();
        if (!publicPath || seen.has(publicPath) || suggestions.length >= limit) return;
        seen.add(publicPath);
        suggestions.push(publicPath);
    });
    return suggestions;
}

function buildPathSuggestionMessage(suggestions = [], noun = '路径') {
    if (!Array.isArray(suggestions) || !suggestions.length) return '';
    return `可尝试这些${noun}：${suggestions.join('、')}`;
}

function buildReadErrorResult(error, targetPath, extras = {}) {
    const suggestions = Array.isArray(extras.suggestions) ? extras.suggestions : [];
    return {
        ok: false,
        error,
        path: targetPath,
        message: String(extras.message || '').trim() || error,
        suggestion: String(extras.suggestion || '').trim() || buildPathSuggestionMessage(suggestions),
        suggestions,
        ...(Number.isFinite(extras.lineCount) ? { lineCount: extras.lineCount } : {}),
        ...(Number.isFinite(extras.entryCount) ? { entryCount: extras.entryCount } : {}),
        ...(Number.isFinite(extras.offset) ? { offset: extras.offset } : {}),
    };
}

function buildReadDirectoryContent(items = []) {
    return items.map((item) => item.type === 'directory'
        ? `${item.publicPath.split('/').slice(-2, -1)[0]}/`
        : item.publicPath.split('/').pop() || '').join('\n');
}

function resolveReadLimit(value, fallback = MAX_READ_LINES) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return fallback;
    return Math.max(1, Math.min(Math.trunc(numeric), MAX_READ_LINES));
}

function resolveReadTail(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric <= 0) return null;
    return Math.max(1, Math.min(Math.trunc(numeric), MAX_READ_LINES));
}

async function globFiles(args = {}, options = {}) {
    const manifest = await loadManifest(options.signal);
    const scope = normalizeLookupScope(args.scope);
    const pattern = String(args.pattern || '').trim();
    const matcher = compileGlobPattern(pattern);
    const searchPath = String(args.path || '').trim();
    const limit = Math.max(1, Math.min(Number(args.limit) || 100, 100));
    assertLookupScopePattern(pattern, scope);
    assertLookupScopePath(searchPath, scope);
    const files = getLookupIndexedFiles(manifest, options.localSources, scope);
    const matched = filterLookupFilesByPath(files, searchPath)
        .filter((entry) => matchesGlob(entry.publicPath, entry.relativePath, matcher))
        .sort((a, b) => String(a.publicPath || '').localeCompare(String(b.publicPath || ''), 'zh-CN'));

    return {
        pattern,
        scope,
        searchPath: searchPath || '',
        total: matched.length,
        items: matched.slice(0, limit),
        truncated: matched.length > limit,
    };
}

async function listDirectory(args = {}, options = {}) {
    const manifest = await loadManifest(options.signal);
    const scope = normalizeLookupScope(args.scope);
    const rawPath = String(args.path || '').trim();
    if (!rawPath) {
        throw new Error('directory_path_required');
    }
    assertLookupScopePath(rawPath, scope);

    const directoryPath = rawPath.endsWith('/') ? rawPath : `${rawPath}/`;
    const offset = Math.max(1, Math.trunc(Number(args.offset) || 1));
    const limit = Math.max(1, Math.min(Number(args.limit) || 100, 300));
    const files = getLookupIndexedFiles(manifest, options.localSources, scope);
    const directoryExists = directoryExistsAtPath(directoryPath, files, options.localSources);
    const items = buildDirectoryItems(files, directoryPath, options.localSources);
    if (!items.length && !directoryExists) {
        return {
            ok: false,
            error: 'directory_not_found',
            path: directoryPath,
            message: `找不到目录：${directoryPath}`,
            suggestions: findPathSuggestions(directoryPath, files),
        };
    }
    if ((items.length ? offset > items.length : offset > 1)) {
        return {
            ok: false,
            error: 'list_offset_out_of_range',
            path: directoryPath,
            message: `offset ${offset} 超出目录范围；当前目录共有 ${items.length} 项。`,
            entryCount: items.length,
            offset,
        };
    }

    const startEntry = items.length ? offset : 0;
    const endEntry = items.length ? Math.min(items.length, startEntry + limit - 1) : 0;
    const pagedItems = items.slice(Math.max(0, offset - 1), Math.max(0, endEntry));
    return {
        directoryPath,
        scope,
        total: items.length,
        offset,
        limit,
        startEntry,
        endEntry,
        items: pagedItems,
        returned: pagedItems.length,
        hasMoreAfter: endEntry < items.length,
        nextOffset: endEntry < items.length ? endEntry + 1 : null,
        truncated: endEntry < items.length,
    };
}

function clampLineNumber(value, fallback, totalLines) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return fallback;
    return Math.min(Math.max(1, Math.trunc(numeric)), Math.max(totalLines, 1));
}

async function readFile(args = {}, options = {}) {
    const manifest = await loadManifest(options.signal);
    const scope = normalizeLookupScope(args.scope);
    const targetPath = String(args.filePath || args.path || '').trim();
    if (!targetPath) {
        throw new Error('file_not_indexed');
    }
    assertLookupScopePath(targetPath, scope);
    const indexedFiles = getLookupIndexedFiles(manifest, options.localSources, scope);
    const directoryPath = normalizeIndexedDirectoryPath(targetPath);
    const directoryItems = buildDirectoryItems(indexedFiles, directoryPath || targetPath, options.localSources);
    const directoryExists = directoryExistsAtPath(directoryPath || targetPath, indexedFiles, options.localSources);
    const requestedOffset = Math.max(1, Math.trunc(Number(args.offset ?? args.startLine) || 1));
    const requestedLimit = resolveReadLimit(args.limit);
    const requestedTail = resolveReadTail(args.tail);
    // The manifest is the project-read authorization boundary. Never fetch an unindexed public path directly.
    const entry = indexedFiles.find((item) => item.publicPath === targetPath) || null;
    const workspace = scope === LOOKUP_SCOPE_LOCAL;
    if (args.charOffset !== undefined && (!workspace || !entry || entry.kind === 'image' || requestedTail !== null)) {
        return buildReadErrorResult('read_char_offset_not_supported', targetPath, {
            message: 'charOffset 仅适用于工作区文本文件的正向续读，请使用 offset 指定行号。',
        });
    }
    const requestedEndAlias = Number(args.endLine);
    const hasTailConflictRange = Number.isFinite(Number(args.offset))
        || Number.isFinite(Number(args.limit))
        || Number.isFinite(Number(args.startLine))
        || Number.isFinite(requestedEndAlias);
    if (requestedTail !== null && hasTailConflictRange) {
        return buildReadErrorResult('read_tail_range_conflict', targetPath, {
            message: 'tail 只能单独用于读取文件末尾，不能和 offset/limit/startLine/endLine 同时使用。',
        });
    }
    if (!entry && directoryExists) {
        if (requestedTail !== null) {
            return buildReadErrorResult('read_tail_not_supported_for_directory', directoryPath || normalizeIndexedDirectoryPath(targetPath), {
                message: 'tail 只支持文件，不支持目录；目录请继续使用 offset/limit 翻页。',
            });
        }
        if ((directoryItems.length ? requestedOffset > directoryItems.length : requestedOffset > 1)) {
            return buildReadErrorResult('read_offset_out_of_range', directoryPath || normalizeIndexedDirectoryPath(targetPath), {
                message: `offset ${requestedOffset} 超出目录范围；当前目录共有 ${directoryItems.length} 项。`,
                entryCount: directoryItems.length,
                offset: requestedOffset,
            });
        }
        const startEntry = directoryItems.length ? Math.min(requestedOffset, directoryItems.length) : 0;
        const endEntry = directoryItems.length ? Math.min(directoryItems.length, startEntry + requestedLimit - 1) : 0;
        const items = directoryItems.slice(startEntry > 0 ? (startEntry - 1) : 0, endEntry);
        return {
            path: directoryPath || normalizeIndexedDirectoryPath(targetPath),
            scope,
            entryType: 'directory',
            totalEntries: directoryItems.length,
            startEntry,
            endEntry,
            returnedEntries: items.length,
            hasMoreAfter: endEntry < directoryItems.length,
            nextOffset: endEntry < directoryItems.length ? endEntry + 1 : null,
            truncated: endEntry < directoryItems.length,
            contentFormat: 'directory_entries',
            content: buildReadDirectoryContent(items),
        };
    }
    if (!entry) {
        const suggestions = findPathSuggestions(targetPath, indexedFiles);
        if (directoryPath && isLocalLookupTarget(targetPath)) {
            return buildReadErrorResult('directory_not_found', directoryPath, {
                message: `找不到目录：${directoryPath}`,
                suggestions,
            });
        }
        if (isLocalLookupTarget(targetPath)) {
            return buildReadErrorResult('local_file_not_found', targetPath, {
                message: `找不到工作区文件：${targetPath}`,
                suggestions,
            });
        }
        return buildReadErrorResult('file_not_found', targetPath, {
            message: `找不到路径：${targetPath}`,
            suggestions,
        });
    }
    if (entry.kind === 'image') return { ok: true, path: targetPath, name: entry.name, kind: 'image', mimeType: entry.mimeType, sizeBytes: entry.sizeBytes };
    const hasExplicitOffsetRange = Number.isFinite(Number(args.offset))
        || Number.isFinite(Number(args.startLine))
        || Number.isFinite(requestedEndAlias);
    const indexedSizeBytes = Number.isFinite(Number(entry?.sizeBytes))
        ? Number(entry.sizeBytes)
        : null;
    const shouldUseLightRead = scope !== LOOKUP_SCOPE_LOCAL
        && !String(entry.publicPath || '').startsWith('local/')
        && (indexedSizeBytes === null || indexedSizeBytes > MAX_READ_FILE_BYTES);
    const shouldStreamHeadPreview = shouldUseLightRead
        && requestedTail === null
        && !hasExplicitOffsetRange
        && requestedOffset <= 1;
    const shouldStreamTailPreview = shouldUseLightRead
        && requestedTail !== null;

    if (shouldStreamHeadPreview) {
        const preview = await readRemoteTextPreview(entry.publicPath, options, requestedLimit, false);
        const previewLines = headPreviewLines(preview);
        const previewSizeBytes = indexedSizeBytes ?? preview.sizeBytes;

        if (previewLines.length === 0) {
            return {
                path: entry.publicPath,
                scope,
                source: entry.source,
                ...(Number.isFinite(previewSizeBytes) ? { sizeBytes: previewSizeBytes } : {}),
                totalLines: 0,
                totalLinesKnown: !preview.truncated,
                startLine: 1,
                endLine: 0,
                returnedLines: 0,
                hasMoreBefore: false,
                hasMoreAfter: false,
                nextOffset: null,
                truncated: false,
                autoChunked: false,
                charLimited: false,
                limitReason: null,
                contentFormat: 'numbered_lines',
                content: '',
            };
        }

        const previewRequestedEndLine = Math.min(previewLines.length, requestedLimit);
        const slice = sliceLinesWithBudget(previewLines, 1, previewRequestedEndLine);
        const endLine = slice.endLine || previewRequestedEndLine;
        const totalLines = preview.truncated ? null : previewLines.length;
        const hasMoreAfter = preview.truncated || endLine < previewLines.length;
        const autoChunked = hasMoreAfter || (!preview.truncated && previewLines.length > requestedLimit);

        return {
            path: entry.publicPath,
            scope,
            source: entry.source,
            ...(Number.isFinite(previewSizeBytes) ? { sizeBytes: previewSizeBytes } : {}),
            ...(Number.isFinite(totalLines) ? { totalLines } : {}),
            totalLinesKnown: !preview.truncated,
            startLine: 1,
            endLine,
            returnedLines: endLine >= 1 ? endLine : 0,
            hasMoreBefore: false,
            hasMoreAfter,
            nextOffset: hasMoreAfter ? endLine + 1 : null,
            truncated: hasMoreAfter || slice.charLimited,
            autoChunked,
            charLimited: slice.charLimited,
            limitReason: autoChunked
                ? 'auto_chunked'
                : slice.charLimited
                    ? 'output_budget'
                    : null,
            contentFormat: 'numbered_lines',
            content: slice.content,
        };
    }

    if (shouldStreamTailPreview) {
        const preview = await readRemoteTextPreview(entry.publicPath, options, requestedTail, true);
        const tailLines = preview.text === '' ? [] : splitSourceLines(preview.text).slice(-requestedTail);
        const previewSizeBytes = indexedSizeBytes ?? preview.sizeBytes;
        const slice = sliceLinesWithBudget(tailLines, 1, tailLines.length, { numbered: false, fromEnd: true });

        return {
            path: entry.publicPath,
            scope,
            source: entry.source,
            ...(Number.isFinite(previewSizeBytes) ? { sizeBytes: previewSizeBytes } : {}),
            totalLinesKnown: false,
            tailLines: requestedTail,
            startLine: null,
            endLine: null,
            returnedLines: slice.returnedLines,
            hasMoreBefore: preview.hasMoreBefore === true || preview.truncated || slice.charLimited,
            hasMoreAfter: false,
            nextOffset: null,
            truncated: preview.truncated || slice.charLimited,
            autoChunked: preview.truncated,
            charLimited: slice.charLimited,
            limitReason: preview.truncated
                ? 'tail_window'
                : slice.charLimited
                    ? 'output_budget'
                    : 'tail',
            contentFormat: 'numbered_lines',
            content: slice.content,
        };
    }

    const hasExplicitRange = Number.isFinite(Number(args.offset))
        || Number.isFinite(Number(args.limit))
        || Number.isFinite(Number(args.startLine))
        || Number.isFinite(requestedEndAlias)
        || args.charOffset !== undefined
        || requestedTail !== null;

    const content = await readTextFile(entry.publicPath, options);
    const lines = content === '' ? [] : splitSourceLines(content);
    const totalLines = lines.length;
    const sizeBytes = new TextEncoder().encode(content).length;
    const charOffset = args.charOffset ?? 0;
    if (charOffset !== 0) {
        const line = lines[requestedOffset - 1];
        if (!Number.isSafeInteger(charOffset) || charOffset < 0 || !line || charOffset >= line.length
            || line.codePointAt(charOffset - 1) > 0xffff) {
            return buildReadErrorResult('read_char_offset_out_of_range', targetPath, {
                message: '行内续读位置无效，请从该行开头重新读取。', offset: requestedOffset,
            });
        }
    }

    if (totalLines === 0) {
        return {
            path: entry.publicPath,
            scope,
            source: entry.source,
            sizeBytes,
            totalLines: 0,
            startLine: 1,
            endLine: 0,
        returnedLines: 0,
        hasMoreBefore: false,
        hasMoreAfter: false,
        nextOffset: null,
        truncated: false,
        autoChunked: false,
        charLimited: false,
        limitReason: null,
        contentFormat: 'numbered_lines',
        content: '',
    };
}

    if (requestedOffset > totalLines) {
        return buildReadErrorResult('read_offset_out_of_range', entry.publicPath, {
            message: `offset ${requestedOffset} 超出文件范围；当前文件共有 ${totalLines} 行。`,
            lineCount: totalLines,
            offset: requestedOffset,
        });
    }

    const requestedStartLine = requestedTail !== null
        ? Math.max(1, totalLines - requestedTail + 1)
        : clampLineNumber(args.offset ?? args.startLine, 1, totalLines);
    const requestedEndLine = requestedTail !== null
        ? totalLines
        : Number.isFinite(requestedEndAlias)
            ? clampLineNumber(requestedEndAlias, Math.min(totalLines, requestedStartLine + requestedLimit - 1), totalLines)
            : Math.min(totalLines, requestedStartLine + requestedLimit - 1);
    const fromEnd = requestedTail !== null;
    const first = fromEnd ? requestedEndLine : requestedStartLine;
    const fragment = workspace && workspaceLineFragment(lines[first - 1], first, charOffset, fromEnd);
    const slice = fragment || sliceLinesWithBudget(lines, requestedStartLine, requestedEndLine, { fromEnd, workspace });
    const startLine = slice.startLine;
    const endLine = slice.endLine || requestedEndLine;
    const hasMoreBefore = startLine > 1 || slice.charOffset > 0;
    const hasMoreAfter = endLine < totalLines || slice.nextCharOffset != null;
    const autoChunked = !hasExplicitRange && (sizeBytes > MAX_READ_FILE_BYTES || totalLines > MAX_READ_LINES || slice.charLimited);

    return {
        path: entry.publicPath,
        scope,
        source: entry.source,
        sizeBytes,
        totalLines,
        startLine,
        endLine,
        returnedLines: endLine >= startLine ? (endLine - startLine + 1) : 0,
        hasMoreBefore,
        hasMoreAfter,
        nextOffset: slice.nextCharOffset != null ? endLine : hasMoreAfter ? endLine + 1 : null,
        ...(fragment && { charOffset: fragment.charOffset, nextCharOffset: fragment.nextCharOffset }),
        truncated: hasMoreBefore || hasMoreAfter || slice.charLimited || autoChunked,
        autoChunked,
        charLimited: slice.charLimited,
        limitReason: autoChunked
            ? 'auto_chunked'
            : slice.charLimited
                ? 'output_budget'
                : (hasMoreBefore || hasMoreAfter)
                    ? 'requested_range'
                    : null,
        contentFormat: slice.contentFormat ?? 'numbered_lines',
        content: slice.content,
    };
}

async function writeLocalFile(args = {}, options = {}) {
    ensureNotAborted(options.signal);
    const rawPath = typeof args.path === 'string' ? args.path : args.filePath;
    const targetPath = normalizeWritableLocalPath(rawPath);
    if (!targetPath) {
        throw new Error(getWritableLocalPathError(rawPath));
    }

    const { content } = args;
    if (typeof content !== 'string') throw new TypeError('Write requires a string content field.');
    const existingEntry = findLocalSourceFileByPath(targetPath, options.localSources);
    const update = upsertLocalSourceFile(options.localSources, targetPath, content);
    console.info('[Assistant][Write] writeLocalFile', {
        path: targetPath,
        mode: existingEntry ? 'overwrite' : 'create',
        before: summarizeLocalSourcesForDebug(options.localSources),
        after: summarizeLocalSourcesForDebug(update.nextSources),
    });
    ensureNotAborted(options.signal);
    options.onLocalSourcesUpdated?.(update.nextSources);

    return {
        ok: true,
        path: update.file.publicPath,
        source: update.file.source,
        mode: existingEntry ? 'overwrite' : 'create',
        created: !existingEntry,
        overwritten: !!existingEntry,
        sizeBytes: update.file.sizeBytes,
        totalLines: content === '' ? 0 : splitSourceLines(content).length,
    };
}

async function batchWriteLocalFiles(args = {}, options = {}) {
    ensureNotAborted(options.signal);
    const rawFiles = Array.isArray(args.files) ? args.files : [];
    if (!rawFiles.length) {
        throw new Error('workspace_batch_files_required');
    }

    const seenPaths = new Set();
    let nextSources = options.localSources;
    const writtenFiles = [];

    rawFiles.forEach((entry) => {
        const targetPath = normalizeWritableLocalPath(entry?.path);
        if (!targetPath) {
            throw new Error(getWritableLocalPathError(entry?.path) || 'local_path_required');
        }
        if (seenPaths.has(targetPath)) {
            throw new Error(`local_destination_exists:${targetPath}`);
        }
        seenPaths.add(targetPath);
        const content = typeof entry?.content === 'string'
            ? entry.content
            : String(entry?.content ?? '');
        const update = upsertLocalSourceFile(nextSources, targetPath, content);
        nextSources = update.nextSources;
        writtenFiles.push(update.file);
    });

    ensureNotAborted(options.signal);
    options.onLocalSourcesUpdated?.(nextSources);

    return {
        ok: true,
        mode: 'batch_write',
        fileCount: writtenFiles.length,
        paths: writtenFiles.map((file) => file.publicPath),
    };
}

async function applyLocalPatch(args = {}, options = {}) {
    ensureNotAborted(options.signal);
    try {
        const parsed = parseApplyPatch(args);
        const { nextState, ...result } = runPatchValidationAndApply(
            parsed,
            normalizeLocalSourcesSnapshot(options.localSources),
            {
                normalizePath: normalizeWritableLocalPath,
                getPathError: getWritableLocalPathError,
                findFile: (localSources, publicPath) => findLocalSourceFileByPath(publicPath, localSources),
                addFile: upsertLocalSourceFile,
                removeFile: removeLocalSourceFile,
                moveFile: moveLocalSourceFile,
                writeFile: upsertLocalSourceFile,
            },
        );
        ensureNotAborted(options.signal);
        if (result.filesChanged) options.onLocalSourcesUpdated?.(nextState);
        return result;
    } catch (error) {
        ensureNotAborted(options.signal);
        return buildPatchFailureResult(error);
    }
}

async function deleteLocalFile(args = {}, options = {}) {
    ensureNotAborted(options.signal);
    const rawPath = String(args.path || '').trim();
    const targetFilePath = normalizeWritableLocalPath(rawPath);
    const targetDirectoryPath = normalizeLocalDirectoryPath(rawPath);
    if (!targetFilePath && !targetDirectoryPath) {
        throw new Error(getWritableLocalPathError(args.path) || 'local_path_required');
    }

    if (targetDirectoryPath === 'local/') {
        const removedCount = kernelGetLocalSourceFiles(options.localSources).length;
        ensureNotAborted(options.signal);
        options.onLocalSourcesUpdated?.([]);
        return {
            ok: true,
            path: targetDirectoryPath,
            source: 'session-local-source',
            mode: 'directory',
            removedCount,
        };
    }

    const removal = removeLocalSourcePath(options.localSources, rawPath);
    ensureNotAborted(options.signal);
    options.onLocalSourcesUpdated?.(removal.nextSources);

    return {
        ok: true,
        path: removal.mode === 'directory'
            ? targetDirectoryPath
            : removal.removedFiles[0]?.publicPath || targetFilePath,
        source: removal.removedFiles[0]?.source || 'session-local-source',
        mode: removal.mode,
        removedCount: removal.removedFiles.length,
    };
}

async function createLocalDirectoryTool(args = {}, options = {}) {
    ensureNotAborted(options.signal);
    const rawPath = String(args.path || '').trim();
    const targetDirectoryPath = normalizeLocalDirectoryPath(rawPath);
    if (!targetDirectoryPath) {
        throw new Error('local_path_required');
    }
    const upsert = upsertLocalSourceDirectory(options.localSources, targetDirectoryPath);
    ensureNotAborted(options.signal);
    options.onLocalSourcesUpdated?.(upsert.nextSources);
    return {
        ok: true,
        mode: 'directory',
        path: upsert.directoryPath,
        source: 'session-local-source',
    };
}

async function moveLocalFile(args = {}, options = {}) {
    ensureNotAborted(options.signal);
    const rawFromPath = String(args.fromPath || '').trim();
    const rawToPath = String(args.toPath || '').trim();
    const fromFilePath = normalizeWritableLocalPath(rawFromPath);
    const fromDirectoryPath = normalizeLocalDirectoryPath(rawFromPath);
    const toFilePath = normalizeWritableLocalPath(rawToPath);
    const toDirectoryPath = normalizeLocalDirectoryPath(rawToPath);
    if (!fromFilePath && !fromDirectoryPath) {
        throw new Error(getWritableLocalPathError(args.fromPath) || 'local_path_required');
    }
    if (!(fromFilePath ? (toFilePath || toDirectoryPath) : toDirectoryPath)) {
        throw new Error(getWritableLocalPathError(args.toPath) || 'local_path_required');
    }

    const overwrite = !!args.overwrite;
    const move = moveLocalSourcePath(options.localSources, rawFromPath, rawToPath, { overwrite });
    ensureNotAborted(options.signal);
    if (!move.noOp) {
        options.onLocalSourcesUpdated?.(move.nextSources);
    }

    return {
        ok: true,
        fromPath: move.fromPath,
        toPath: move.toPath,
        source: move.movedFiles[0]?.source || 'session-local-source',
        overwritten: move.overwritten,
        mode: move.mode,
        movedCount: move.movedFiles.length,
        noOp: !!move.noOp,
    };
}

async function grepFiles(args = {}, options = {}) {
    const manifest = await loadManifest(options.signal);
    const scope = normalizeLookupScope(args.scope);
    const pattern = String(args.pattern || '').trim();
    if (!pattern) throw new Error('empty_query');

    const useRegex = 'useRegex' in args ? !!args.useRegex : true;
    const outputMode = ['content', 'files_with_matches', 'count'].includes(String(args.outputMode || ''))
        ? String(args.outputMode)
        : 'content';
    const limit = Math.max(1, Math.min(Number(args.limit) || 100, 100));
    const offset = Math.max(0, Math.trunc(Number(args.offset) || 0));
    const contextLines = Math.max(0, Math.min(Number(args.contextLines) || 0, 5));
    const searchPath = String(args.path || '').trim();
    const include = String(args.include || args.glob || '').trim();
    assertLookupScopePath(searchPath, scope);
    assertLookupScopePattern(include, scope);
    const files = getLookupIndexedFiles(manifest, options.localSources, scope);
    const scopedFiles = filterLookupFilesByPath(files, searchPath);
    const fileMatcher = include ? compileGlobPattern(include) : null;
    const candidateFiles = fileMatcher
        ? scopedFiles.filter((entry) => matchesGlob(entry.publicPath, entry.relativePath, fileMatcher))
        : scopedFiles;

    let regex = null;
    if (useRegex) {
        try {
            regex = new RegExp(pattern, 'i');
        } catch (error) {
            throw new Error(`invalid_regex:${error.message}`);
        }
    }
    const loweredPattern = useRegex ? null : pattern.toLowerCase();

    const results = [];
    let scannedFiles = 0;
    let truncated = false;
    let matchedFiles = 0;
    let totalMatches = 0;
    let seenContentMatches = 0;
    let skippedFiles = 0;
    const readErrors = [];
    const reads = orderedConcurrentRead(candidateFiles,
        (entry, signal) => readTextFile(entry.publicPath, { ...options, signal }), options.signal);
    for await (const read of reads) {
        ensureNotAborted(options.signal);
        const entry = read.item;
        scannedFiles += 1;
        if (!read.ok) {
            if (read.error?.name === 'AbortError') throw read.error;
            skippedFiles += 1;
            if (readErrors.length < MAX_PATH_SUGGESTIONS) {
                readErrors.push({ path: entry.publicPath, cause: String(read.error?.message || read.error) });
            }
            continue;
        }
        const lines = splitSourceLines(read.value);
        const matches = [];

        lines.forEach((line, lineIndex) => {
            const isMatch = useRegex
                ? regex.test(line)
                : line.toLowerCase().includes(loweredPattern);

            if (!isMatch) return;

            const lineNumber = lineIndex + 1;
            const contextStart = Math.max(0, lineIndex - contextLines);
            const contextEnd = Math.min(lines.length, lineIndex + contextLines + 1);
            const contextText = lines.slice(contextStart, contextEnd)
                .map((contextLine, contextIndex) => {
                    const num = contextStart + contextIndex + 1;
                    const prefix = num === lineNumber ? '>' : ' ';
                    return `${prefix} ${num}: ${truncateSearchLine(contextLine)}`;
                })
                .join('\n');

            matches.push({
                line: lineNumber,
                text: truncateSearchLine(line),
                context: contextLines > 0 ? contextText : null,
            });
        });

        if (!matches.length) continue;
        matchedFiles += 1;
        totalMatches += matches.length;

        if (outputMode === 'count') {
            if (matchedFiles <= offset) continue;
            results.push({
                path: entry.publicPath,
                source: entry.source,
                matchCount: matches.length,
            });
        } else if (outputMode === 'files_with_matches') {
            if (matchedFiles <= offset) continue;
            results.push({
                path: entry.publicPath,
                source: entry.source,
                matchCount: matches.length,
            });
        } else {
            matches.forEach((match) => {
                seenContentMatches += 1;
                if (seenContentMatches <= offset) return;
                if (results.length >= limit) return;
                results.push({
                    path: entry.publicPath,
                    source: entry.source,
                    line: match.line,
                    text: match.text,
                    context: match.context,
                });
            });
        }
        if (results.length >= limit) {
            truncated = outputMode === 'content'
                ? totalMatches > offset + results.length || scannedFiles < candidateFiles.length
                : matchedFiles < candidateFiles.length || scannedFiles < candidateFiles.length;
            break;
        }
    }

    ensureNotAborted(options.signal);
    const searchComplete = !truncated && scannedFiles >= candidateFiles.length && skippedFiles === 0;
    const matchesFound = totalMatches;

    return {
        pattern,
        scope,
        useRegex,
        outputMode,
        glob: include || '',
        include: include || '',
        searchPath: searchPath || '',
        limit,
        offset,
        contextLines,
        matchesFound,
        returned: results.length,
        matchedFilesSeen: matchedFiles,
        items: results,
        truncated,
        scannedFiles,
        skippedFiles,
        skippedPaths: readErrors.map(error => error.path),
        readErrors,
        candidateFiles: candidateFiles.length,
        indexedFiles: files.length,
        searchComplete,
        nextOffset: offset + results.length,
        ...(searchComplete ? {
            totalMatches,
            matchedFiles,
        } : {}),
    };
}

function encodeBase64Utf8(value) {
    return btoa(String.fromCharCode(...new TextEncoder().encode(value)));
}

async function writeUserFile(name, content, options = {}) {
    const response = await fetch('/api/files/upload', {
        method: 'POST',
        signal: options.signal,
        headers: {
            ...getRequestHeaders(),
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            name,
            data: encodeBase64Utf8(content),
        }),
    });

    if (!response.ok) {
        const message = await response.text().catch(() => '');
        throw new Error(`workspace_write_failed:${response.status}:${message}`);
    }

    const data = await response.json();
    return {
        name,
        path: data.path || `user/files/${name}`,
    };
}

async function deleteUserFile(name, options = {}) {
    const response = await fetch('/api/files/delete', {
        method: 'POST',
        signal: options.signal,
        headers: {
            ...getRequestHeaders(),
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            path: `user/files/${name}`,
        }),
    });

    if (response.status === 404) {
        return {
            name,
            deleted: false,
            exists: false,
            path: `user/files/${name}`,
        };
    }

    if (!response.ok) {
        const message = await response.text().catch(() => '');
        throw new Error(`workspace_delete_failed:${response.status}:${message}`);
    }

    return {
        name,
        deleted: true,
        exists: true,
        path: `user/files/${name}`,
    };
}

async function readUserFile(name, options = {}) {
    const response = await fetch(`/user/files/${encodeURIComponent(name)}`, {
        cache: 'no-cache',
        signal: options.signal,
        headers: {
            ...getRequestHeaders(),
        },
    });

    if (response.status === 404) {
        return {
            name,
            exists: false,
            content: '',
        };
    }

    if (!response.ok) {
        throw new Error(`workspace_read_failed:${response.status}`);
    }

    return {
        name,
        exists: true,
        content: await response.text(),
    };
}

async function ensureUserFile(name, defaultContent = '', options = {}) {
    const existing = await readUserFile(name, options);
    if (existing.exists) {
        return {
            ...existing,
            created: false,
        };
    }

    await writeUserFile(name, defaultContent, options);
    return {
        name,
        exists: true,
        content: defaultContent,
        created: true,
    };
}

async function ensureSkillsCatalogFile(options = {}) {
    return ensureUserFile(DEFAULT_SKILLS_FILE, serializeSkillsCatalog(EMPTY_SKILLS_CATALOG), options);
}

async function readSkillsCatalogData(options = {}) {
    const file = await ensureSkillsCatalogFile(options);
    try {
        const catalog = parseSkillsCatalog(file.content || '');
        return {
            ok: true,
            name: file.name,
            catalog,
            summaryText: buildSkillsPromptSummary(catalog),
            content: serializeSkillsCatalog(catalog),
        };
    } catch (error) {
        return {
            ok: false,
            name: file.name,
            error: 'skills_catalog_invalid',
            message: error instanceof Error ? error.message : String(error || 'invalid_json'),
            catalog: normalizeSkillsCatalog(EMPTY_SKILLS_CATALOG),
            summaryText: '',
            content: String(file.content || ''),
        };
    }
}

async function writeSkillsCatalogData(catalog, options = {}) {
    const normalized = normalizeSkillsCatalog(catalog);
    const content = serializeSkillsCatalog(normalized);
    const file = await writeUserFile(DEFAULT_SKILLS_FILE, content, options);
    return {
        name: file.name,
        path: file.path,
        catalog: normalized,
        content,
        summaryText: buildSkillsPromptSummary(normalized),
    };
}

function createUniqueSkillIdentity(title, catalog = EMPTY_SKILLS_CATALOG) {
    const baseSlug = normalizeSkillSlug(title) || `skill-${Date.now()}`;
    const existingIds = new Set((catalog.skills || []).map((item) => item.id));
    const existingFiles = new Set((catalog.skills || []).map((item) => item.filename));
    let slug = baseSlug;
    let suffix = 1;
    let id = `skill-${slug}`;
    let filename = `${SKILL_FILE_PREFIX}${slug}.md`;
    while (existingIds.has(id) || existingFiles.has(filename)) {
        slug = `${baseSlug}-${suffix}`;
        id = `skill-${slug}`;
        filename = `${SKILL_FILE_PREFIX}${slug}.md`;
        suffix += 1;
    }
    return { id, filename, slug };
}

async function readSkillsCatalogTool(_args = {}, options = {}) {
    const result = await readSkillsCatalogData(options);
    if (!result.ok) {
        return {
            ok: false,
            name: result.name,
            error: result.error,
            message: `Skills.json 解析失败：${result.message}`,
            details: String(result.content || ''),
        };
    }
    const builtins = BUILTIN_SKILLS.map(skill => ({ ...skill, content: undefined, builtin: true }));
    const skills = [...result.catalog.skills, ...builtins];
    return {
        ok: true,
        name: result.name,
        version: result.catalog.version,
        total: result.catalog.skills.length + builtins.length,
        enabledCount: result.catalog.skills.filter((item) => item.enabled !== false).length + builtins.length,
        skills,
        summaryText: [result.summaryText, ...builtins.map(skillCatalogLine)].filter(Boolean).join('\n'),
        content: JSON.stringify({ ...result.catalog, skills }, null, 2),
    };
}

async function readSkillTool(args = {}, options = {}) {
    const byId = String(args.id || '').trim();
    const builtin = BUILTIN_SKILLS.find(skill => byId === skill.id || (!byId && args.filename === `${extensionFolderPath}/${skill.path}`));
    if (builtin) {
        const filename = `${extensionFolderPath}/${builtin.path}`;
        const body = await readTextFile(filename, options);
        const render = { [CARD_SKILL.id]: cardSkillContent, [FRONTEND_SKILL.id]: frontendSkillContent, [STATE3_SKILL.id]: state3SkillContent, [STATE2_SKILL.id]: state2SkillContent, [LIVE_PAGE_SKILL.id]: livePageSkillContent }[builtin.id];
        return { ok: true, ...builtin, filename, content: render ? render(body, extensionFolderPath) : body.trim(), builtin: true };
    }
    const byFilename = normalizeSkillFileName(args.filename || '');
    if (!byId && !byFilename) {
        return {
            ok: false,
            error: 'skill_identifier_required',
            message: '必须提供 id 或 filename 其中之一。',
        };
    }

    const catalogResult = await readSkillsCatalogData(options);
    if (!catalogResult.ok) {
        return {
            ok: false,
            error: catalogResult.error,
            message: `Skills.json 解析失败：${catalogResult.message}`,
        };
    }

    const skill = byId
        ? catalogResult.catalog.skills.find((item) => item.id === byId)
        : catalogResult.catalog.skills.find((item) => item.filename === byFilename);

    if (!skill) {
        return {
            ok: false,
            error: 'skill_not_found',
            message: byId ? `目录里找不到 id 为 ${byId} 的 skill。` : `目录里找不到文件 ${byFilename} 对应的 skill。`,
        };
    }

    const file = await readUserFile(skill.filename, options);
    if (!file.exists) {
        return {
            ok: false,
            error: 'skill_file_not_found',
            message: `skill 文件不存在：${skill.filename}`,
            id: skill.id,
            filename: skill.filename,
        };
    }

    return {
        ok: true,
        id: skill.id,
        title: skill.title,
        summary: skill.summary,
        filename: skill.filename,
        triggers: skill.triggers,
        slashTriggers: skill.slashTriggers,
        enabled: skill.enabled,
        updatedAt: skill.updatedAt,
        content: String(file.content || ''),
    };
}

async function updateSkillTool(args = {}, options = {}) {
    const byId = String(args.id || '').trim();
    const byFilename = normalizeSkillFileName(args.filename || '');
    if (!byId && !byFilename) {
        return {
            ok: false,
            error: 'skill_identifier_required',
            message: '必须提供 id 或 filename 其中之一。',
        };
    }

    const catalogResult = await readSkillsCatalogData(options);
    if (!catalogResult.ok) {
        return {
            ok: false,
            error: catalogResult.error,
            message: `Skills.json 解析失败：${catalogResult.message}`,
        };
    }

    const skill = byId
        ? catalogResult.catalog.skills.find((item) => item.id === byId)
        : catalogResult.catalog.skills.find((item) => item.filename === byFilename);

    if (!skill) {
        return {
            ok: false,
            error: 'skill_not_found',
            message: byId ? `目录里找不到 id 为 ${byId} 的 skill。` : `目录里找不到文件 ${byFilename} 对应的 skill。`,
        };
    }

    const file = await readUserFile(skill.filename, options);
    if (!file.exists) {
        return {
            ok: false,
            error: 'skill_file_not_found',
            message: `skill 文件不存在：${skill.filename}`,
            id: skill.id,
            filename: skill.filename,
        };
    }

    const parsedFile = parseStructuredSkillFile(file.content || '');
    if (!parsedFile) {
        return {
            ok: false,
            error: 'skill_file_invalid',
            message: `skill 文件格式无效，无法更新：${skill.filename}`,
            id: skill.id,
            filename: skill.filename,
        };
    }

    const title = String(args.title || '').trim() || skill.title;
    const summary = String(args.summary || '').trim() || skill.summary;
    const whenToUse = String(args.when_to_use || '').trim() || String(parsedFile.when_to_use || '').trim();
    const content = String(args.content || '').trim() || String(parsedFile.body || '').trim();
    const enabled = typeof args.enabled === 'boolean' ? args.enabled : skill.enabled !== false;
    const createdAt = String(parsedFile.created_at || '').trim() || new Date().toISOString();
    const seenTriggers = new Set();
    const rawTriggers = Array.isArray(args.triggers)
        ? args.triggers
        : (Array.isArray(parsedFile.triggers) && parsedFile.triggers.length ? parsedFile.triggers : skill.triggers);
    const triggers = rawTriggers
        .map((item) => String(item || '').trim())
        .filter(Boolean)
        .filter((item) => {
            const lowered = item.toLowerCase();
            if (seenTriggers.has(lowered)) return false;
            seenTriggers.add(lowered);
            return true;
        });
    const seenSlashTriggers = new Set();
    const rawSlashTriggers = Array.isArray(args.slashTriggers)
        ? args.slashTriggers
        : (Array.isArray(parsedFile.slashTriggers) && parsedFile.slashTriggers.length ? parsedFile.slashTriggers : skill.slashTriggers);
    const slashTriggers = rawSlashTriggers
        .map((item) => normalizeSlashSkillTrigger(item))
        .filter(Boolean)
        .filter((item) => {
            if (seenSlashTriggers.has(item)) return false;
            seenSlashTriggers.add(item);
            return true;
        });

    if (!title) {
        return {
            ok: false,
            error: 'skill_title_required',
            message: '更新 skill 时 title 不能为空。',
        };
    }
    if (!summary) {
        return {
            ok: false,
            error: 'skill_summary_required',
            message: '更新 skill 时 summary 不能为空。',
        };
    }
    if (!whenToUse) {
        return {
            ok: false,
            error: 'skill_when_to_use_required',
            message: '更新 skill 时 when_to_use 不能为空。',
        };
    }
    if (!content) {
        return {
            ok: false,
            error: 'skill_content_required',
            message: '更新 skill 时正文不能为空。',
        };
    }

    const validation = validateSkillBody(content);
    if (!validation.ok) {
        return {
            ok: false,
            error: 'skill_sections_missing',
            message: `skill 正文缺少必填章节：${validation.missing.join('、')}`,
        };
    }

    const now = new Date().toISOString();
    const fileContent = buildSkillFileContent({
        id: skill.id,
        title,
        summary,
        triggers,
        slashTriggers,
        whenToUse,
        enabled,
        createdAt,
        updatedAt: now,
        body: content,
    });
    await writeUserFile(skill.filename, fileContent, options);

    const nextCatalog = normalizeSkillsCatalog({
        ...catalogResult.catalog,
        skills: catalogResult.catalog.skills.map((item) => item.id === skill.id
            ? {
                ...item,
                title,
                summary,
                triggers,
                slashTriggers,
                enabled,
                updatedAt: now,
            }
            : item),
    });
    await writeSkillsCatalogData(nextCatalog, options);

    return {
        ok: true,
        id: skill.id,
        title,
        filename: skill.filename,
        enabled,
        updatedAt: now,
        note: '技能正文和 Skills.json 已更新，当前会话技能目录会立即刷新。',
    };
}

async function saveSkillWorkspaceFile(args = {}, options = {}) {
    const memorySection = String(args.memorySection || '').trim();
    const noteKind = String(args.noteKind || '').trim();
    if (memorySection === 'notes' || noteKind) {
        const content = String(args.content || '');
        if (noteKind === 'identity') {
            const result = await writeIdentityNote({ content }, options);
            return {
                ...result,
                ok: result?.ok !== false,
                path: buildMemoryNoteWorkspacePath('identity', options),
                filename: getMemoryNoteDisplayName('identity', options),
                title: '身份设定',
                noteKind: 'identity',
            };
        }
        if (noteKind === 'worklog') {
            const result = await writeWorkspaceNote({ content }, options);
            return {
                ...result,
                ok: result?.ok !== false,
                path: buildMemoryNoteWorkspacePath('worklog', options),
                filename: getMemoryNoteDisplayName('worklog', options),
                title: '工作记录',
                noteKind: 'worklog',
            };
        }
        return {
            ok: false,
            error: 'memory_note_kind_required',
            message: '记忆笔记保存失败：缺少 noteKind。',
        };
    }

    const filename = normalizeSkillFileName(args.filename || getFilenameFromSkillWorkspacePath(args.path || ''));
    if (!filename) {
        return {
            ok: false,
            error: 'skill_identifier_required',
            message: '必须提供技能文件名。',
        };
    }

    const catalogResult = await readSkillsCatalogData(options);
    if (!catalogResult.ok) {
        return {
            ok: false,
            error: catalogResult.error,
            message: `Skills.json 解析失败：${catalogResult.message}`,
        };
    }

    const skill = catalogResult.catalog.skills.find((item) => item.filename === filename);
    if (!skill) {
        return {
            ok: false,
            error: 'skill_not_found',
            message: `目录里找不到文件 ${filename} 对应的 skill。`,
        };
    }

    const fullContent = String(args.content || '');
    const parsedFile = parseStructuredSkillFile(fullContent);
    if (!parsedFile) {
        return {
            ok: false,
            error: 'skill_file_invalid',
            message: `skill 文件格式无效，无法更新：${filename}`,
            id: skill.id,
            filename,
        };
    }

    const result = await updateSkillTool({
        id: skill.id,
        filename,
        title: String(parsedFile.title || '').trim(),
        summary: String(parsedFile.summary || '').trim(),
        triggers: Array.isArray(parsedFile.triggers) ? parsedFile.triggers : [],
        slashTriggers: Array.isArray(parsedFile.slashTriggers) ? parsedFile.slashTriggers : [],
        when_to_use: String(parsedFile.when_to_use || '').trim(),
        enabled: typeof parsedFile.enabled === 'boolean' ? parsedFile.enabled : skill.enabled !== false,
        content: String(parsedFile.body || ''),
    }, options);
    return {
        ...result,
        path: buildSkillWorkspacePath(filename),
    };
}

async function generateSkillTool(args = {}, options = {}) {
    const action = String(args.action || '').trim();
    if (action !== 'propose' && action !== 'save') {
        return {
            ok: false,
            error: 'skill_action_required',
            message: 'GenerateSkill 必须提供 action=propose 或 action=save。',
        };
    }

    const catalogResult = await readSkillsCatalogData(options);
    if (!catalogResult.ok) {
        return {
            ok: false,
            error: catalogResult.error,
            message: `Skills.json 解析失败：${catalogResult.message}`,
        };
    }

    if (action === 'propose') {
        const title = String(args.title || '').trim();
        const reason = String(args.reason || '').trim();
        const sourceSummary = String(args.sourceSummary || '').trim();
        if (!title) {
            return {
                ok: false,
                error: 'skill_title_required',
                message: 'propose 阶段必须提供 title。',
            };
        }
        if (!reason) {
            return {
                ok: false,
                error: 'skill_reason_required',
                message: 'propose 阶段必须提供 reason。',
            };
        }
        if (!sourceSummary) {
            return {
                ok: false,
                error: 'skill_source_summary_required',
                message: 'propose 阶段必须提供 sourceSummary。',
            };
        }
        const suggestion = createUniqueSkillIdentity(title, catalogResult.catalog);
        const approvalToken = createSkillProposalToken({
            id: suggestion.id,
            filename: suggestion.filename,
            title,
        });
        return {
            ok: true,
            action: 'propose',
            approved: true,
            approvalToken,
            id: suggestion.id,
            filename: suggestion.filename,
            title,
            reason,
            sourceSummary,
            instructions: [
                '请把刚才完成的任务过程沉淀成一条可复用 skill。',
                '重点总结：关键步骤、分支判断、踩坑与恢复方式、适用边界。',
                '正文不要包含 frontmatter；只提交 markdown 正文，并严格包含这些章节：# Goal、# When to Use、# Inputs、# Workflow、# Pitfalls、# Examples、# References。',
                '准备好后，再调用 GenerateSkill action="save" 写入 skill。',
            ].join('\n'),
            template: {
                requiredSections: ['# Goal', '# When to Use', '# Inputs', '# Workflow', '# Pitfalls', '# Examples', '# References'],
            },
        };
    }

    const approvalToken = String(args.approvalToken || '').trim();
    const proposal = getSkillProposalToken(approvalToken);
    if (!proposal) {
        return {
            ok: false,
            error: 'skill_approval_token_invalid',
            message: 'approvalToken 无效、已过期，或已经被使用过。',
        };
    }

    const id = String(args.id || '').trim();
    if (id !== proposal.id) {
        return {
            ok: false,
            error: 'skill_id_mismatch',
            message: `save 阶段必须使用 propose 返回的 id：${proposal.id}`,
        };
    }

    const title = String(args.title || '').trim() || proposal.title;
    const summary = String(args.summary || '').trim();
    const whenToUse = String(args.when_to_use || '').trim();
    const content = String(args.content || '');
    const enabled = args.enabled !== false;
    const seenTriggers = new Set();
    const triggers = Array.isArray(args.triggers)
        ? args.triggers
            .map((item) => String(item || '').trim())
            .filter(Boolean)
            .filter((item) => {
                const lowered = item.toLowerCase();
                if (seenTriggers.has(lowered)) return false;
                seenTriggers.add(lowered);
                return true;
            })
        : [];
    const seenSlashTriggers = new Set();
    const slashTriggers = Array.isArray(args.slashTriggers)
        ? args.slashTriggers
            .map((item) => normalizeSlashSkillTrigger(item))
            .filter(Boolean)
            .filter((item) => {
                if (seenSlashTriggers.has(item)) return false;
                seenSlashTriggers.add(item);
                return true;
            })
        : [];

    if (!title) {
        return {
            ok: false,
            error: 'skill_title_required',
            message: 'save 阶段必须提供 title。',
        };
    }
    if (!summary) {
        return {
            ok: false,
            error: 'skill_summary_required',
            message: 'save 阶段必须提供 summary。',
        };
    }
    if (!whenToUse) {
        return {
            ok: false,
            error: 'skill_when_to_use_required',
            message: 'save 阶段必须提供 when_to_use。',
        };
    }
    if (!content.trim()) {
        return {
            ok: false,
            error: 'skill_content_required',
            message: 'save 阶段必须提供 skill 正文。',
        };
    }

    const validation = validateSkillBody(content);
    if (!validation.ok) {
        return {
            ok: false,
            error: 'skill_sections_missing',
            message: `skill 正文缺少必填章节：${validation.missing.join('、')}`,
        };
    }

    if (catalogResult.catalog.skills.some((item) => item.id === id || item.filename === proposal.filename)) {
        return {
            ok: false,
            error: 'skill_already_exists',
            message: `技能已存在：${id}`,
        };
    }

    const now = new Date().toISOString();
    const fileContent = buildSkillFileContent({
        id,
        title,
        summary,
        triggers,
        slashTriggers,
        whenToUse,
        enabled,
        createdAt: now,
        updatedAt: now,
        body: content,
    });
    await writeUserFile(proposal.filename, fileContent, options);

    const nextCatalog = normalizeSkillsCatalog({
        ...catalogResult.catalog,
        skills: [
            ...catalogResult.catalog.skills,
            {
                id,
                title,
                summary,
                filename: proposal.filename,
                triggers,
                slashTriggers,
                enabled,
                updatedAt: now,
            },
        ],
    });
    await writeSkillsCatalogData(nextCatalog, options);
    deleteSkillProposalToken(approvalToken);

    const missingFields = getMissingGenerateSkillSaveFields(args);
    const missingFieldsNotice = missingFields.length
        ? `本次未传关键字段：${missingFields.join('、')}。必须继续调用 UpdateSkill 补齐。`
        : '';

    return {
        ok: true,
        action: 'save',
        id,
        title,
        summary,
        filename: proposal.filename,
        triggers,
        slashTriggers,
        when_to_use: whenToUse,
        enabled,
        updatedAt: now,
        note: '技能正文和 Skills.json 已写入，当前会话技能目录会立即刷新。',
        ...(missingFields.length
            ? {
                missingFields,
                followUpRequired: true,
                followUpTool: TOOL_NAMES.UPDATE_SKILL,
                warning: missingFieldsNotice,
            }
            : {}),
    };
}

async function deleteSkillTool(args = {}, options = {}) {
    const byId = String(args.id || '').trim();
    const byFilename = normalizeSkillFileName(args.filename || '');
    if (!byId && !byFilename) {
        return {
            ok: false,
            error: 'skill_identifier_required',
            message: '必须提供 id 或 filename 其中之一。',
        };
    }

    const catalogResult = await readSkillsCatalogData(options);
    if (!catalogResult.ok) {
        return {
            ok: false,
            error: catalogResult.error,
            message: `Skills.json 解析失败：${catalogResult.message}`,
        };
    }

    const skill = byId
        ? catalogResult.catalog.skills.find((item) => item.id === byId)
        : catalogResult.catalog.skills.find((item) => item.filename === byFilename);

    if (!skill) {
        return {
            ok: false,
            error: 'skill_not_found',
            message: byId ? `目录里找不到 id 为 ${byId} 的 skill。` : `目录里找不到文件 ${byFilename} 对应的 skill。`,
        };
    }

    const deleteResult = await deleteUserFile(skill.filename, options);
    const nextCatalog = normalizeSkillsCatalog({
        ...catalogResult.catalog,
        skills: catalogResult.catalog.skills.filter((item) => item.id !== skill.id),
    });
    await writeSkillsCatalogData(nextCatalog, options);

    return {
        ok: true,
        id: skill.id,
        title: skill.title,
        filename: skill.filename,
        fileDeleted: deleteResult.deleted === true,
        note: deleteResult.deleted === true
            ? '技能正文文件和 Skills.json 已删除，当前会话技能目录会立即刷新。'
            : '技能目录项已删除；原 skill 文件本就不存在，当前会话技能目录会立即刷新。',
    };
}

async function readSkillsRuntimeData(options = {}) {
    const catalogResult = await readSkillsCatalogData(options);
    if (!catalogResult.ok) {
        return {
            skillsCatalog: normalizeSkillsCatalog(EMPTY_SKILLS_CATALOG),
            skillsPromptSummary: BUILTIN_SKILLS.map(skillCatalogLine).join('\n'),
            skillsCatalogError: catalogResult.message,
            skillFiles: [],
        };
    }

    const skillFiles = [];
    for (const skill of catalogResult.catalog.skills) {
        const filename = normalizeSkillFileName(skill?.filename || '');
        if (!filename) continue;
        try {
            const file = await readUserFile(filename, options);
            if (!file.exists) continue;
            const content = String(file.content || '');
            skillFiles.push({
                path: buildSkillWorkspacePath(filename),
                relativePath: `skills/${filename}`,
                name: filename,
                filename,
                id: skill.id,
                title: skill.title,
                summary: skill.summary,
                triggers: Array.isArray(skill.triggers) ? skill.triggers : [],
                slashTriggers: Array.isArray(skill.slashTriggers) ? skill.slashTriggers : [],
                enabled: skill.enabled !== false,
                updatedAt: skill.updatedAt,
                content,
                originalContent: content,
                source: 'assistant-skill-file',
                memorySection: 'skills',
                noteKind: '',
            });
        } catch (caughtError) {
            console.warn({ source: import.meta.url, operation: "readSkillsRuntimeData" }, caughtError);
        }
    }

    const identityPath = buildMemoryNoteWorkspacePath('identity', options);
    if (identityPath) {
        try {
            const identityFile = await ensureUserFile(DEFAULT_IDENTITY_FILE, DEFAULT_IDENTITY_CONTENT, options);
            const content = String(identityFile.content || '').trim() || DEFAULT_IDENTITY_CONTENT;
            skillFiles.push({
                path: identityPath,
                relativePath: `notes/${getMemoryNoteDisplayName('identity', options)}`,
                name: getMemoryNoteDisplayName('identity', options),
                filename: getMemoryNoteDisplayName('identity', options),
                id: 'assistant-identity-note',
                title: '身份设定',
                summary: '助手长期身份、风格与协作方式。',
                triggers: [],
                slashTriggers: [],
                enabled: true,
                updatedAt: '',
                content,
                originalContent: content,
                source: 'assistant-memory-file',
                memorySection: 'notes',
                noteKind: 'identity',
            });
        } catch (caughtError) {
            console.warn({ source: import.meta.url, operation: "readSkillsRuntimeData" }, caughtError);
        }
    }

    const worklogPath = buildMemoryNoteWorkspacePath('worklog', options);
    if (worklogPath) {
        try {
            const worklogName = normalizeWorkspaceName(getAssistantSettings().workspaceFileName || DEFAULT_WORKSPACE_FILE);
            const worklogFile = await ensureUserFile(worklogName, DEFAULT_WORKLOG_CONTENT, options);
            skillFiles.push({
                path: worklogPath,
                relativePath: `notes/${getMemoryNoteDisplayName('worklog', options)}`,
                name: getMemoryNoteDisplayName('worklog', options),
                filename: getMemoryNoteDisplayName('worklog', options),
                id: 'assistant-worklog-note',
                title: '工作记录',
                summary: '助手长期结论、偏好与过程记录。',
                triggers: [],
                slashTriggers: [],
                enabled: true,
                updatedAt: '',
                content: String(worklogFile.content || ''),
                originalContent: String(worklogFile.content || ''),
                source: 'assistant-memory-file',
                memorySection: 'notes',
                noteKind: 'worklog',
            });
        } catch (caughtError) {
            console.warn({ source: import.meta.url, operation: "readSkillsRuntimeData" }, caughtError);
        }
    }

    return {
        skillsCatalog: catalogResult.catalog,
        skillsPromptSummary: [catalogResult.summaryText, ...BUILTIN_SKILLS.map(skillCatalogLine)].filter(Boolean).join('\n'),
        skillsCatalogError: '',
        skillFiles,
    };
}

async function readIdentityNote(_args = {}, options = {}) {
    return readUserFile(DEFAULT_IDENTITY_FILE, options);
}

async function writeIdentityNote(args = {}, options = {}) {
    const content = String(args.content || '');
    return writeUserFile(DEFAULT_IDENTITY_FILE, content, options);
}

async function writeWorkspaceNote(args = {}, options = {}) {
    const settings = getAssistantSettings();
    const name = normalizeWorkspaceName(args.name || settings.workspaceFileName || DEFAULT_WORKSPACE_FILE);
    const content = String(args.content || '');
    return writeUserFile(name, content, options);
}

async function readWorkspaceNote(_args = {}, options = {}) {
    const settings = getAssistantSettings();
    const name = normalizeWorkspaceName(settings.workspaceFileName || DEFAULT_WORKSPACE_FILE);
    return readUserFile(name, options);
}

function buildSlashExecutionState(overrides = {}) {
    return {
        interrupt: false,
        isBreak: false,
        isAborted: false,
        isQuietlyAborted: false,
        abortReason: '',
        isError: false,
        errorMessage: '',
        ...overrides,
    };
}

function normalizeSlashPipeValue(pipe) {
    if (pipe === undefined) return '';
    return pipe;
}

function buildJsApiExecutionState(overrides = {}) {
    return {
        isError: false,
        errorCode: '',
        errorMessage: '',
        isAborted: false,
        abortReason: '',
        unavailableApis: [],
        validationErrors: [],
        ...overrides,
    };
}

function buildJavaScriptApiToolResult({
    code = '',
    ok = false,
    executed,
    output = '',
    execution = {},
    note = '',
    requestKind = 'unknown',
    usedApis = [],
    calledApis = [],
    calledApiSemantics = {},
    truncated = false,
    charLimited = false,
    limitReason = null,
    outputFormat = '',
    skipped = false,
} = {}) {
    return {
        ok: ok === true,
        ...(executed === false ? { executed: false } : {}),
        note: String(note || ''),
        output,
        execution: buildJsApiExecutionState(execution),
        requestKind: String(requestKind || 'unknown'),
        usedApis: Array.isArray(usedApis) ? usedApis.map((item) => String(item || '')).filter(Boolean) : [],
        calledApis: Array.isArray(calledApis) ? calledApis.map((item) => String(item || '')).filter(Boolean) : [],
        calledApiSemantics: calledApiSemantics && typeof calledApiSemantics === 'object'
            ? Object.fromEntries(
                Object.entries(calledApiSemantics)
                    .map(([key, value]) => [String(key || '').trim(), String(value || '').trim()])
                    .filter(([key, value]) => key && value),
            )
            : {},
        truncated: truncated === true,
        charLimited: charLimited === true,
        limitReason: limitReason ? String(limitReason) : null,
        outputFormat: outputFormat ? String(outputFormat) : '',
        ...(skipped ? { skipped: true } : {}),
        // The original call already carries the script; a long failed one must not fill the diagnostic.
        ...(ok || code.length <= TOOL_RESULT_PAGE_CHARS ? { code: String(code || '') } : {}),
    };
}

function shapeJavaScriptApiOutputForTransport(output) {
    if (output === undefined || output === '') {
        return {
            output: '',
            truncated: false,
            charLimited: false,
            limitReason: null,
            outputFormat: 'text',
        };
    }

    const outputFormat = typeof output === 'string' ? 'text' : 'json';
    const serializedOutput = typeof output === 'string'
        ? output
        : JSON.stringify(output, null, 2);

    if (serializedOutput.length <= MAX_JSAPI_RETURN_CHARS) {
        return {
            output,
            truncated: false,
            charLimited: false,
            limitReason: null,
            outputFormat,
        };
    }

    return {
        output: serializedOutput.slice(0, MAX_JSAPI_RETURN_CHARS),
        truncated: true,
        charLimited: true,
        limitReason: 'output_budget',
        outputFormat,
    };
}

async function runSlashCommand(args = {}, options = {}) {
    ensureNotAborted(options.signal);

    let command = String(args.command || '').trim();
    if (!command) {
        return {
            command: '',
            ok: false,
            pipe: '',
            execution: buildSlashExecutionState({
                isError: true,
                errorMessage: 'slash_command_required',
            }),
            note: '必须提供要执行的斜杠命令。',
        };
    }

    if (!command.startsWith('/')) {
        command = `/${command}`;
    }

    try {
        const context = getContext();
        if (typeof context.executeSlashCommandsWithOptions !== 'function') {
            throw new Error('executeSlashCommandsWithOptions 函数不可用');
        }

        const substitutedCommand = typeof context.substituteParams === 'function'
            ? context.substituteParams(command)
            : command;
        command = String(substitutedCommand || command || '').trim() || command;

        const result = await context.executeSlashCommandsWithOptions(command, {
            handleParserErrors: false,
            handleExecutionErrors: false,
            source: 'littlewhitebox-assistant',
        });
        ensureNotAborted(options.signal);

        const execution = buildSlashExecutionState(result && typeof result === 'object'
            ? {
                interrupt: result.interrupt === true,
                isBreak: result.isBreak === true,
                isAborted: result.isAborted === true,
                isQuietlyAborted: result.isQuietlyAborted === true,
                abortReason: String(result.abortReason || ''),
                isError: result.isError === true,
                errorMessage: String(result.errorMessage || ''),
            }
            : {});

        return {
            command,
            ok: execution.isError !== true && execution.isAborted !== true,
            pipe: normalizeSlashPipeValue(result?.pipe),
            execution,
            note: '',
        };
    } catch (error) {
        ensureNotAborted(options.signal);
        return {
            command,
            ok: false,
            pipe: '',
            execution: buildSlashExecutionState({
                isError: true,
                errorMessage: error instanceof Error ? error.message : String(error || 'unknown_error'),
            }),
            note: '',
        };
    }
}

async function runJavaScriptApi(args = {}, options = {}) {
    ensureNotAborted(options.signal);

    const code = String(args.code || '').trim();
    const purpose = String(args.purpose || '').trim();

    try {
        const [manifest, runtimeModule] = await Promise.all([
            loadJsApiManifest(options.signal),
            loadJsApiRuntimeModule(),
        ]);
        ensureNotAborted(options.signal);

        const rawContext = getContext();
        const documentedContext = buildDocumentedJsApiContext(rawContext, manifest);
        const st = buildDocumentedJsApiNamespace(manifest, options.signal);
        const result = await runtimeModule.runJavaScriptApi({
            code,
            purpose,
            manifest,
            ctx: documentedContext,
            st,
            signal: options.signal,
        });
        const shapedOutput = shapeJavaScriptApiOutputForTransport(result?.output);
        const shapedNote = shapedOutput.charLimited
            ? [
                String(result?.note || '').trim(),
                '输出已截断：优先只读需要的字段，先用 Object.keys() 看结构，避免整对象 JSON.stringify。',
            ].filter(Boolean).join(' ')
            : result?.note;
        return buildJavaScriptApiToolResult({
            ...result,
            ...shapedOutput,
            truncated: result?.truncated === true || shapedOutput.truncated,
            note: shapedNote,
        });
    } catch (error) {
        ensureNotAborted(options.signal);
        return buildJavaScriptApiToolResult({
            code,
            ok: false,
            output: '',
            execution: {
                isError: true,
                errorCode: 'jsapi_runtime_unavailable',
                errorMessage: error instanceof Error ? error.message : String(error || 'jsapi_runtime_unavailable'),
                isAborted: false,
                abortReason: '',
                unavailableApis: [],
                validationErrors: [],
            },
            requestKind: 'unknown',
            usedApis: [],
            calledApis: [],
        });
    }
}

async function executeToolCall(name, args, options = {}) {
    switch (name) {
        case TOOL_NAMES.READ_LOGS: {
            const { readLogs } = await import('../debug-panel/log-tool.js');
            return readLogs();
        }
        case TOOL_NAMES.INSPECT_PAGE: {
            const { runLivePageInspection, startLivePageInspection } = await import('../live-page-inspection/service.ts');
            if (args.action === 'screenshot') {
                return captureInspectionPage(args, { app: getAssistantHostWindow().getIframe(), inspection: startLivePageInspection, getContext, signal: options.signal });
            }
            return runLivePageInspection(args);
        }
        case TOOL_NAMES.CARD_GALLERY: {
            const { runGallery } = await import('../card-gallery/assistant.js');
            const result = await runGallery(args, options);
            if (result.images?.length) {
                const { localSources } = await workspaceRepository.readWorkspace();
                await getLocalSourcesToolRuntime().hydrateLocalSources(localSources);
                options.onLocalSourcesUpdated?.(localSources, getLocalSourcesToolRuntime().getWorkspaceState());
            }
            return result;
        }
        case TOOL_NAMES.CARD_FILES:
        case TOOL_NAMES.CARD_ASSETS: {
            const { runCardFiles, handleAssistantCardAssets } = await import('../card-workspace/service.js');
            const result = await (name === TOOL_NAMES.CARD_FILES ? runCardFiles : handleAssistantCardAssets)(args, options);
            const { localSources } = await workspaceRepository.readWorkspace();
            await getLocalSourcesToolRuntime().hydrateLocalSources(localSources);
            options.onLocalSourcesUpdated?.(localSources, getLocalSourcesToolRuntime().getWorkspaceState());
            return result;
        }
        case TOOL_NAMES.DRAW_IMAGE:
        case TOOL_NAMES.DRAW_PRESETS:
        case TOOL_NAMES.SAVE_DRAW_IMAGES: {
            const { runAssistantDrawing, workspaceImageObservations } = await import('../draw/assistant/host.js');
            const result = await runAssistantDrawing(name, args, options);
            const { finishDrawingResult, showLateDrawingResult } = await import('../draw/assistant/recovery.js');
            const { DRAW_COPY } = await import('../draw/assistant/contract.js');
            return finishDrawingResult(result, {
                refresh: async () => {
                    if (result.images?.length) options.onWorkspaceObserved?.(workspaceImageObservations(result.images));
                    const { localSources } = await workspaceRepository.readWorkspace();
                    await getLocalSourcesToolRuntime().hydrateLocalSources(localSources);
                    options.onLocalSourcesUpdated?.(localSources, getLocalSourcesToolRuntime().getWorkspaceState());
                },
                isDetached: () => options.signal?.aborted || options.isRecipientActive?.() === false,
                onRefreshError: error => {
                    console.warn('[Assistant] Drawing workspace refresh failed', error);
                    toastr.warning(DRAW_COPY.refreshFailed, '', { escapeHtml: true });
                },
                notifyLate: value => showLateDrawingResult(value, {
                    toast: toastr,
                    save: args => executeToolCall(TOOL_NAMES.SAVE_DRAW_IMAGES, args, { onLocalSourcesUpdated: options.onLocalSourcesUpdated }),
                    describeError: error => { console.warn('[Assistant] Image recovery failed', error); return DRAW_COPY.saveFailed; },
                }),
            });
        }
        case TOOL_NAMES.READ_IMAGE: {
            const { readWorkspaceImage, workspaceImageObservations } = await import('./shared/workspace-images.js');
            const { file } = await readWorkspaceImage(args.path);
            options.onWorkspaceObserved?.(workspaceImageObservations([file]));
            return { ok: true, images: [file] };
        }
        case TOOL_NAMES.LS:
            return await listDirectory(args, options);
        case TOOL_NAMES.GLOB:
            return await globFiles(args, options);
        case TOOL_NAMES.GREP:
            return await grepFiles(args, options);
        case TOOL_NAMES.READ:
            return await readFile(args, options);
        case TOOL_NAMES.WRITE:
            return await writeLocalFile(args, options);
        case TOOL_NAMES.APPLY_PATCH:
            return await applyLocalPatch(args, options);
        case TOOL_NAMES.DELETE:
            return await deleteLocalFile(args, options);
        case TOOL_NAMES.MOVE:
            return await moveLocalFile(args, options);
        case INTERNAL_WORKSPACE_TOOL_NAMES.CREATE_DIRECTORY:
            return await createLocalDirectoryTool(args, options);
        case INTERNAL_WORKSPACE_TOOL_NAMES.BATCH_WRITE_FILES:
            return await batchWriteLocalFiles(args, options);
        case TOOL_NAMES.RUN_SLASH_COMMAND:
            return await runSlashCommand(args, options);
        case TOOL_NAMES.RUN_JAVASCRIPT_API:
            return await runJavaScriptApi(args, options);
        case TOOL_NAMES.READ_IDENTITY:
            return await readIdentityNote(args, options);
        case TOOL_NAMES.WRITE_IDENTITY:
            return await writeIdentityNote(args, options);
        case TOOL_NAMES.READ_WORKLOG:
            return await readWorkspaceNote(args, options);
        case TOOL_NAMES.WRITE_WORKLOG:
            return await writeWorkspaceNote(args, options);
        case TOOL_NAMES.READ_SKILLS_CATALOG:
            return await readSkillsCatalogTool(args, options);
        case TOOL_NAMES.READ_SKILL:
            return await readSkillTool(args, options);
        case TOOL_NAMES.UPDATE_SKILL:
            return await updateSkillTool(args, options);
        case TOOL_NAMES.SAVE_SKILL_FILE:
            return await saveSkillWorkspaceFile(args, options);
        case TOOL_NAMES.GENERATE_SKILL:
            return await generateSkillTool(args, options);
        case TOOL_NAMES.DELETE_SKILL:
            return await deleteSkillTool(args, options);
        default:
            throw new Error(`unsupported_tool:${name}`);
    }
}

function getLocalSourcesToolRuntime() {
    if (!localSourcesToolRuntime) {
        localSourcesToolRuntime = createLocalSourcesToolRuntime({
            getLocalSources: () => localSourcesCache,
            setLocalSources: (nextSources) => {
                localSourcesCache = normalizeLocalSourcesSnapshot(nextSources);
            },
            normalizeLocalSourcesSnapshot,
            executeToolCall,
            repository: workspaceRepository,
        });
    }
    return localSourcesToolRuntime;
}

function getAssistantHostWindow() {
    if (!hostWindow) {
        hostWindow = createAssistantHostWindow({
            overlayId: OVERLAY_ID,
            minimizedStyleId: MINIMIZED_STYLE_ID,
            htmlPath: HTML_PATH,
            onCloseRequest: requestAssistantClose,
        });
    }
    return hostWindow;
}

// The draft stays here until a window reports taking it; a closing window defers it,
// so the draft reaches the next window instead of being discarded with the old one.
function revealDraftMessage() {
    if (!pendingDraftMessage || !assistantFrameReady) return;
    postToIframe(getAssistantHostWindow().getIframe(), { type: 'xb-assistant:compose', payload: { text: pendingDraftMessage } });
}

export async function syncAssistantWorkspaceDirectory(fromPath, toPath) {
    const { localSources } = await workspaceRepository.readWorkspace();
    await getLocalSourcesToolRuntime().hydrateLocalSources(localSources);
    if (assistantFrameReady) postToIframe(getAssistantHostWindow().getIframe(), {
        type: WORKSPACE_MESSAGE_TYPES.DIRECTORY_CHANGED,
        payload: { fromPath, toPath, localSources },
    });
}

/**
 * @param {{ variables?: boolean, version?: string, path?: string, message?: string, context?: string, reveal?: boolean,
 * assertWorkspace?: (card: {root:string, avatar:string, name:string}, files: ReturnType<typeof kernelGetLocalSourceFiles>) => void }} [options]
 */
export async function openCardWorkspace({ variables = false, version, path, message, context, reveal = false, assertWorkspace } = {}) {
    if (!window.xiaobaixAssistant) await initAssistant();
    const card = await executeToolCall(TOOL_NAMES.CARD_FILES, { action: 'open' });
    if (card.warnings?.length) toastr.warning(card.warnings.map(item => item.message).join('\n'), '', { escapeHtml: true });
    const request = cardWorkspaceRequest(card, { variables, version, variablesMode: extensionsModule.extension_settings?.LittleWhiteBox?.variablesMode });
    if (path?.startsWith(card.root)) request.selectedFilePath = path;
    if (message) request.draftMessage = message;
    const note = [
        `角色卡：${card.name}。工作区：${readableCardWorkspacePath(card.root)}。ReadSkill id: ${request.skillId}`,
        `Selected file: ${readableCardWorkspacePath(request.selectedFilePath)}`,
        request.designPath && `Card design: ${readableCardWorkspacePath(request.designPath)}`,
        request.workPath && `Work notes: ${readableCardWorkspacePath(request.workPath)}`,
        request.checksPath && `Saved trials: ${readableCardWorkspacePath(request.checksPath)}`,
        ...((card.warnings ?? []).map(({ path, message }) => `${readableCardWorkspacePath(path)}: ${message}`)),
        context,
    ].filter(Boolean).join('\n');
    const workspace = await workspaceRepository.readWorkspace();
    assertWorkspace?.(card, kernelGetLocalSourceFiles(workspace.localSources));
    await workspaceRepository.saveWorkspaceUiState({ ...workspace, isWorkspaceOpen: reveal || shouldAutoRevealWorkspace(), workspacePanelMode: 'workspace',
        selectedFilePath: request.selectedFilePath,
        fileSearchQuery: '', showModifiedOnly: false });
    // Guard the exact files handed off, including edits made while saving the UI selection.
    const { localSources } = assertWorkspace ? await workspaceRepository.readWorkspace() : workspace;
    assertWorkspace?.(card, kernelGetLocalSourceFiles(localSources));
    setAssistantEditorContext({ source: 'card-files', note });
    pendingCardWorkspace = { path: request.selectedFilePath, reveal, localSources };
    openAssistant({ draftMessage: request.draftMessage });
    revealCardWorkspace();
    return card;
}

function revealCardWorkspace() {
    if (!pendingCardWorkspace || !assistantFrameReady) return;
    postToIframe(getAssistantHostWindow().getIframe(), { type: 'xb-assistant:card-workspace', payload: pendingCardWorkspace });
    pendingCardWorkspace = null;
}

function openAssistant(options = {}) {
    if (typeof options.draftMessage === 'string') pendingDraftMessage = options.draftMessage;
    if (!getAssistantHostWindow().open()) { revealDraftMessage(); return; }
    settingsLoaded = false;

    // eslint-disable-next-line no-restricted-syntax -- Guarded inside handleIframeMessage via isTrustedIframeEvent.
    window.addEventListener('message', handleIframeMessageEvent);
    revealDraftMessage();
}

async function pushAssistantConfigToIframe(options = {}) {
    if (!assistantFrameReady) return false;
    const iframe = getAssistantHostWindow().getIframe();
    if (!iframe?.contentWindow) return false;
    let config = null;
    let configLoadError = '';
    try {
        await loadAssistantSettings({ force: options.force === true });
        config = buildRuntimeConfig();
    } catch (error) {
        configLoadError = `共享 Agent API 配置读取失败：${error instanceof Error ? error.message : String(error || 'unknown_error')}`;
    }
    const runtimePayload = await buildAssistantRuntimePayload();
    const workspaceState = getLocalSourcesToolRuntime().getWorkspaceState();
    postToIframe(iframe, {
        type: 'xb-assistant:config',
        payload: {
            hostRequestHeaders: getRequestHeaders(),
            ...(config ? { config } : {}),
            configLoadError,
            runtime: {
                ...runtimePayload,
                workspace: {
                    ...(runtimePayload.workspace || {}),
                    version: workspaceState.version,
                    kernelVersion: workspaceState.kernelVersion,
                },
            },
        },
    });
    return true;
}

function replyAssistantHostResult(requestId = '', payload = {}) {
    const iframe = getAssistantHostWindow().getIframe();
    if (!iframe?.contentWindow) return false;
    postToIframe(iframe, {
        type: 'xb-assistant:host-result',
        payload: {
            requestId,
            ...payload,
        },
    });
    return true;
}

function revealAssistantSettings() {
    if (!assistantFrameReady) return false;
    const iframe = getAssistantHostWindow().getIframe();
    if (!iframe?.contentWindow) return false;
    postToIframe(iframe, {
        type: 'xb-assistant:open-settings',
        payload: pendingOpenSettingsReveal,
    });
    pendingOpenSettingsReveal = false;
    return true;
}

export function openAssistantSettings() {
    pendingOpenSettingsReveal = {};
    openAssistant();
    if (assistantFrameReady) {
        revealAssistantSettings();
    }
}

function requestAssistantClose() {
    const iframe = getAssistantHostWindow().getIframe();
    if (assistantFrameReady && postToIframe(iframe, { type: 'xb-assistant:prepare-close' })) return;
    closeAssistant();
}

function closeAssistant() {
    stopPageCapture();
    window.removeEventListener('message', handleIframeMessageEvent);
    getAssistantHostWindow().close();
    getLocalSourcesToolRuntime().clearLocalSources();
    assistantFrameReady = false;
    pendingOpenSettingsReveal = false;
    pendingCardReload = null;
    pendingCardWorkspace = null;
}

async function reloadCardFromComposer(iframe, args, requestId, options) {
    const { prepareCardReload, applyCardReload } = await import('../card-workspace/service.js');
    const { signal, onLocalSourcesUpdated } = options;
    if (args.action === 'prepare') {
        pendingCardReload = null;
        const plan = await prepareCardReload(signal);
        signal.throwIfAborted();
        if (!iframe.isConnected) throw new Error('tool_aborted');
        pendingCardReload = { iframe, id: requestId, plan };
        return { id: requestId, name: plan.selected.name, loaded: plan.loaded, drafts: plan.drafts };
    }
    const pending = pendingCardReload;
    if (args.action !== 'apply' || pending?.iframe !== iframe || pending.id !== args.id) throw new Error('tool_aborted');
    pendingCardReload = null;
    const card = await applyCardReload(pending.plan, signal);
    const { localSources } = await workspaceRepository.readWorkspace();
    const workspace = getLocalSourcesToolRuntime();
    await workspace.hydrateLocalSources(localSources);
    onLocalSourcesUpdated(localSources, workspace.getWorkspaceState());
    // A handoff about the previous card no longer describes this workspace.
    if (editorContextCache?.source === 'card-files') clearAssistantEditorContext();
    return card;
}

async function handleIframeMessage(event) {
    const iframe = getAssistantHostWindow().getIframe();
    if (!isTrustedIframeEvent(event, iframe)) return;
    if (!event.data?.type?.startsWith('xb-assistant:')) return;

    const { type, payload } = event.data;

    switch (type) {
        case STOP_PAGE_CAPTURE:
            stopPageCapture();
            break;
        case 'xb-assistant:ready': {
            assistantFrameReady = true;
            observeBackgroundTask(assistantPermission.read().then(permissionMode => {
                if (iframe.isConnected) postToIframe(iframe, { type: 'xb-assistant:permission', payload: { permissionMode } });
            }), { source: import.meta.url, operation: 'loadAssistantPermission' });
            await pushAssistantConfigToIframe();
            revealCardWorkspace();
            postEditorContextToIframe();
            revealDraftMessage();
            if (pendingOpenSettingsReveal) {
                revealAssistantSettings();
            }
            break;
        }
        case 'xb-assistant:close':
            closeAssistant();
            break;
        case HANDOFF_STORED:
            if (editorContextCache && editorContextCache.id === payload?.id) editorContextCache = null;
            break;
        case 'xb-assistant:compose-taken':
            if (pendingDraftMessage === payload?.text) pendingDraftMessage = '';
            break;
        case 'xb-assistant:minimize':
            getAssistantHostWindow().minimize();
            break;
        case ADD_GALLERY_IMAGE: {
            try {
                const { addAssistantImage } = await import('../card-gallery/drawing-entry.js');
                await addAssistantImage(payload);
                replyAssistantHostResult(payload.requestId, { ok: true });
            } catch (error) {
                replyAssistantHostResult(payload.requestId, { ok: false, error: error.message });
            }
            break;
        }
        case 'xb-assistant:state3-workbench': {
            const { currentCard } = await import('../card-workspace/host.js');
            const { rootFor } = await import('../card-workspace/paths.js');
            const root = rootFor(currentCard().avatar);
            if (typeof payload?.path !== 'string' || !payload.path.startsWith(root + 'variables/')) break;
            if (payload.tab === 'test') {
                const { COPY } = await import('../card-workspace/copy.js');
                await openCardWorkspace({ variables: true, version: '3.0', path: payload.path, message: COPY.testRequest });
                break;
            }
            const { openState3 } = await import('../variables/state3/index.ts');
            await openState3('author', payload.tab === 'extensions' ? 'extensions' : 'rules', payload.path);
            getAssistantHostWindow().minimize();
            break;
        }
        case READ_SAVED_CONFIG: {
            const requestId = payload.requestId;
            try {
                const config = await loadAssistantSettings({ verify: true });
                postToIframe(iframe, { type: 'xb-assistant:host-result', payload: { requestId, ok: true, config } });
            } catch (error) {
                postToIframe(iframe, { type: 'xb-assistant:host-result', payload: { requestId, ok: false, error: error.message } });
            }
            break;
        }
        case 'xb-assistant:save-config': {
            const { requestId, ...patch } = payload ?? {};
            const result = await persistAssistantSettings(patch, { silent: false });
            // An upload deadline gives no receipt. Leave the original request pending
            // so the assistant checks storage instead of offering a second write.
            if (result.unconfirmed) break;
            if (result.ok) {
                postToIframe(iframe, {
                    type: CONFIG_SAVED,
                    payload: {
                        requestId,
                        config: buildRuntimeConfig(),
                    },
                });
            } else {
                postToIframe(iframe, {
                    type: CONFIG_SAVE_ERROR,
                    payload: {
                        requestId,
                        error: result.error || '保存失败',
                    },
                });
            }
            break;
        }
        case 'xb-assistant:set-permission': {
            await assistantPermission.select(payload?.permissionMode);
            break;
        }
        case 'xb-assistant:discard-card-reload':
            if (pendingCardReload?.iframe === iframe && pendingCardReload.id === payload?.id) pendingCardReload = null;
            break;
        case 'xb-assistant:get-host-request-headers':
            replyAssistantHostResult(String(payload?.requestId || ''), {
                ok: true,
                hostRequestHeaders: getRequestHeaders(),
            });
            break;
        case WORKSPACE_MESSAGE_TYPES.HYDRATE:
            console.info('[Assistant][HostBridge] workspace-hydrate:received', summarizeLocalSourcesForDebug(payload?.localSources));
            await getLocalSourcesToolRuntime().hydrateLocalSources(payload?.localSources);
            break;
        case WORKSPACE_MESSAGE_TYPES.FLUSH:
            await getLocalSourcesToolRuntime().flush();
            replyAssistantHostResult(String(payload?.requestId || ''), { ok: true });
            break;
        case WORKSPACE_MESSAGE_TYPES.CARD_RELOAD:
        case 'xb-assistant:tool-call': {
            const requestId = payload?.requestId || '';
            const toolName = payload?.name || '';
            const args = payload?.arguments || {};
            const workspaceMeta = buildWorkspaceOpMeta(payload?.workspaceMeta, {
                source: isWorkspaceMutationTool(toolName) ? WORKSPACE_SOURCES.TOOL : WORKSPACE_SOURCES.HYDRATE,
                baseVersion: getLocalSourcesToolRuntime().getWorkspaceState().version,
            });
            console.info('[Assistant][HostBridge] tool-call:received', {
                requestId,
                toolName,
                cache: summarizeLocalSourcesForDebug(localSourcesCache),
                workspaceMeta: { source: workspaceMeta.source, opId: workspaceMeta.opId, path: workspaceMeta.path },
            });
            const controller = new AbortController();
            activeToolControllers.set(requestId, controller);
            try {
                let workspaceObservations = [];
                let workspaceConflictSnapshot;
                const onLocalSourcesUpdated = (nextSources, workspaceState) => {
                    postToIframe(iframe, {
                        type: LOCAL_SOURCES_UPDATED,
                        payload: {
                            localSources: nextSources,
                            workspaceVersion: workspaceState?.version,
                            kernelVersion: workspaceState?.kernelVersion || WORKSPACE_KERNEL_VERSION,
                        },
                    });
                };
                let result = type === WORKSPACE_MESSAGE_TYPES.CARD_RELOAD
                    ? await reloadCardFromComposer(iframe, args, requestId, { signal: controller.signal, onLocalSourcesUpdated })
                    : await getLocalSourcesToolRuntime().execute(toolName, args, {
                        signal: controller.signal,
                        progress: (done, total, sizes) => postToIframe(iframe, {
                            type: 'xb-assistant:gallery-progress', payload: { requestId, done, total, sizes },
                        }),
                        workspaceMeta,
                        isRecipientActive: () => iframe.isConnected,
                        onWorkspaceObserved: observations => { workspaceObservations = observations; },
                        onWorkspaceConflict: snapshot => { workspaceConflictSnapshot = snapshot; },
                        onLocalSourcesUpdated,
                    });
                if (toolName === TOOL_NAMES.WRITE_IDENTITY) {
                    const identityFile = await readIdentityNote({}, {
                        signal: controller.signal,
                        localSources: getLocalSourcesToolRuntime().getSnapshot(),
                    });
                    result = {
                        ...result,
                        hotUpdated: true,
                    };
                    postToIframe(iframe, {
                        type: 'xb-assistant:identity-updated',
                        payload: {
                            identityContent: String(identityFile.content || '').trim() || DEFAULT_IDENTITY_CONTENT,
                        },
                    });
                }
                if (toolName === TOOL_NAMES.SAVE_SKILL_FILE && result?.ok && result.noteKind === 'identity') {
                    postToIframe(iframe, {
                        type: 'xb-assistant:identity-updated',
                        payload: {
                            identityContent: String(args.content || '').trim() || DEFAULT_IDENTITY_CONTENT,
                        },
                    });
                }
                if ((toolName === TOOL_NAMES.GENERATE_SKILL && result?.ok && result.action === 'save')
                    || (toolName === TOOL_NAMES.UPDATE_SKILL && result?.ok)
                    || (toolName === TOOL_NAMES.DELETE_SKILL && result?.ok)
                    || (toolName === TOOL_NAMES.WRITE_IDENTITY && result?.ok !== false)
                    || (toolName === TOOL_NAMES.WRITE_WORKLOG && result?.ok !== false)
                    || (toolName === TOOL_NAMES.SAVE_SKILL_FILE && result?.ok)) {
                    const skillsRuntime = await readSkillsRuntimeData({ signal: controller.signal });
                    const focusSkillPath = toolName === TOOL_NAMES.WRITE_IDENTITY
                        ? buildMemoryNoteWorkspacePath('identity')
                        : toolName === TOOL_NAMES.WRITE_WORKLOG
                            ? buildMemoryNoteWorkspacePath('worklog')
                            : result?.path
                                ? String(result.path || '').trim()
                                : result?.filename
                                    ? buildSkillWorkspacePath(result.filename)
                                    : '';
                    postToIframe(iframe, {
                        type: SKILLS_UPDATED,
                        payload: {
                            ...skillsRuntime,
                            focusSkillPath,
                        },
                    });
                }
                postToIframe(iframe, {
                    type: TOOL_RESULT,
                    payload: { requestId, name: toolName, result, workspaceObservations, workspaceConflictSnapshot },
                });
            } catch (error) {
                postToIframe(iframe, {
                    type: TOOL_ERROR,
                    payload: {
                        requestId,
                        name: toolName,
                        error: error instanceof Error ? error.message : String(error || 'unknown_error'),
                        ...hostToolErrorFacts(error),
                    },
                });
            } finally {
                activeToolControllers.delete(requestId);
            }
            break;
        }
        case 'xb-assistant:tool-abort': {
            const requestId = payload?.requestId || '';
            activeToolControllers.get(requestId)?.abort();
            break;
        }
        default:
            break;
    }
}

let unsubscribeSettings;
let captureEvents;
function forwardSharedSettings(config, source) {
    if (source === 'assistant') return;
    settingsCache = config;
    settingsLoaded = true;
    const iframe = assistantFrameReady && getAssistantHostWindow().getIframe();
    if (iframe) postToIframe(iframe, { type: 'xb-assistant:shared-settings-saved', payload: { config: buildRuntimeConfig() } });
}

export async function initAssistant() {
    try {
        await loadAssistantSettings();
    } catch (caughtError) {
        console.warn({ source: import.meta.url, operation: "initAssistant" }, caughtError);
    }
    document.addEventListener('xb-assistant:editor-context', handleAssistantEditorContextEvent);
    unsubscribeSettings ??= onSharedAgentSettingsSaved(forwardSharedSettings);
    if (!captureEvents) {
        captureEvents = createModuleEvents('assistant-page-capture');
        captureEvents.on(event_types.CHAT_CHANGED, stopPageCapture);
    }
    window.xiaobaixAssistant = {
        open: openAssistant,
        openSettings: openAssistantSettings,
        closeSettings: requestAssistantClose,
        getSettings: () => ({ ...getAssistantSettings() }),
        refreshConfig: () => {
            settingsLoaded = false;
            observeBackgroundTask(pushAssistantConfigToIframe({ force: true }), { source: import.meta.url, operation: "refreshConfig" });
        },
        setEditorContext: (payload) => setAssistantEditorContext(payload),
        clearEditorContext: () => clearAssistantEditorContext(),
    };
}

export function cleanupAssistant() {
    captureEvents?.cleanup();
    captureEvents = undefined;
    unsubscribeSettings?.();
    unsubscribeSettings = undefined;
    document.removeEventListener('xb-assistant:editor-context', handleAssistantEditorContextEvent);
    closeAssistant();
    delete window.xiaobaixAssistant;
}
