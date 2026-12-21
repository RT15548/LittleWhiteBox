<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, provide, ref, shallowRef, watch } from 'vue';
import {
    getMessageWindow,
    normalizeHiddenOutsideCount,
    normalizeMessageLoadBatchSize,
    TAVERN_CHAT_MESSAGE_WINDOW_MAX,
} from './message-window';
import { normalizeTavernDisplaySettings, type TavernDisplaySettings } from '../shared/settings';
import { TAVERN_INLINE_IMAGE_PROGRESS_EVENT, useTavernMarkdownTools } from './components/chat/useTavernMarkdownTools';
import { useTavernScrollPane } from './components/chat/useTavernScrollPane';
import { buildTavernMessageDisplayDepths } from './components/chat/chat-timeline';
import { setHostChatCompletionsRequestHeadersProvider } from '../../../shared/host-llm/chat-completions/client.js';
import {
    normalizeXbTavernAuthorNote,
    type XbTavernAuthorNote,
    type XbTavernCharacter,
    type XbTavernContext,
    type XbTavernNativeWorldInfoRuntime,
    type TavernChatPromptPresetBundle,
} from '../shared/message-assembler';
import { buildXbTavernBrain } from '../shared/brain';
import {
    ensureTavernMemoryDefaultsInitialized,
    getTavernMemoryIndex,
    rebuildTavernMemoryDerivedIndex,
    searchTavernMemoryFileContents,
} from '../shared/memory-files';
import {
    appendTavernMessage,
    appendTavernAssistantChatMessage,
    branchTavernSession,
    createTavernSession,
    clearTavernAssistantChatMessages,
    deleteTavernAssistantChatMessages,
    getLatestTavernAssistantChatUserMessageAtOrBefore,
    getLatestTavernUserMessageAtOrBefore,
    getNextTavernAssistantChatUserOrderAfter,
    getTavernManagerRun,
    getTavernMessage,
    getTavernSession,
    listTavernAssistantChatMessages,
    listTavernAssistantChatMessageOrdersFrom,
    listTavernAssistantChatMessageOrdersInRange,
    listTavernAssistantChatMessagesInRange,
    listTavernStructuredStatePatches,
    listTavernMessageOrdersFrom,
    normalizeTavernSessionState,
    queueAcceptedTurnManagerRetry,
    replaceTavernAssistantChatMessages,
    updateTavernSessionState,
    updateTavernAssistantChatMessage,
    updateTavernMessage,
    updateTavernMessageContentIfMatches,
    updateTavernSessionSnapshot,
    type TavernAssistantChatMessageRecord,
    type TavernManagerRunRecord,
    type TavernMemoryFileListEntry,
    type TavernMemoryIndexFileEntry,
    type TavernMemoryFileRecord,
    type TavernMemoryIndexRecord,
    type TavernMessageRecord,
    type TavernStructuredStateDocumentRecord,
    type TavernSessionRecord,
} from '../shared/session-db';
import {
    getTavernAtlasStateForSession,
    getTavernMapStateForSession,
    TAVERN_MAP_TIMELINE_PATCH_LIMIT,
    type TavernMapStateDocumentItem,
    type TavernStructuredStatePatchDisplay,
} from '../shared/structured-state';
import { getTavernStatusProjectionForSession, type TavernStatusFieldDeltaMap } from '../shared/status-state';
import { saveAcceptedStateSnapshot } from '../shared/accepted-state';
import {
    exportTavernCharacterArchive,
    restoreTavernCharacterArchiveFromRecords,
} from '../shared/character-archive-db';
import {
    parseTavernCharacterArchiveJsonlBatches,
    sha256Hex,
    TavernCharacterArchiveWriter,
    ungzipTavernArchiveBytes,
} from '../shared/character-archive-jsonl';
import {
    buildTavernCharacterArchiveCharacterHash,
    buildTavernCharacterArchivePartFilename,
    downloadTavernCharacterArchiveFile,
    downloadTavernCharacterArchiveManifest,
    uploadTavernCharacterArchiveFile,
    uploadTavernCharacterArchiveManifest,
} from '../shared/character-archive-server-storage';
import {
    CURRENT_TAVERN_CHARACTER_ARCHIVE_VERSION,
    createEmptyTavernCharacterArchiveCounts,
    type TavernCharacterArchiveManifest,
    type TavernCharacterArchiveProgress,
    type TavernCharacterArchiveRecord,
} from '../shared/character-archive-types';
import { resetTavernWorldbookCache } from '../shared/worldbook-cache-reset';
import {
    normalizeTavernSessionContract,
    type TavernSessionContract,
} from '../shared/session-contract';
import {
    extractActionCheckRegexMarkers,
    getActionCheckEvents,
    injectActionCheckRegexMarkers,
    type TavernActionCheckRuntimeEvent,
} from '../shared/runtime-events';
import type { TavernApplyRegexItem, TavernApplyRegexResult } from '../shared/regex';
import type { TavernSubstituteParamsItem, TavernSubstituteParamsOptions, TavernSubstituteParamsResult } from '../shared/substitute-params';
import {
    getCurrentTavernTask,
    listTavernTaskVersionsByActionPrefix,
} from '../shared/tasks/task-service';
import type { TavernTaskVersionRecord } from '../shared/tasks/task-types';
import {
    buildContextHistory,
    resumeQueuedAcceptedTurnManagers,
    simulateXbTavernRequest,
    type TavernBuildNativeChatPromptRuntime,
} from './runtime/run-once';
import { resolveTavernHistoryBoundaryState } from './runtime/history-boundary-state';
import {
    cancelAndRollbackXbTavernManagersForMessageRange,
    type TavernManagerLiveProgress,
} from './runtime/manager';
import {
    prepareXbTavernAssistantChatWriteContext,
    runXbTavernAssistantChat,
} from './runtime/assistant-chat-runner';
import {
    estimateTavernAssistantChatContext,
    ensureTavernAssistantChatBudget,
    assistantChatInputLimit,
} from './runtime/assistant-chat-context';
import { assertXbTavernProviderReady } from './runtime/provider';
import {
    describeAcceptedStateRollbackImpact,
    isAcceptedRollbackInProgress,
    rollbackImpactLines,
    truncateAcceptedStoryMessagesAndRestoreState,
    updateAcceptedStoryMessageAndRestoreState,
} from './features/accepted-rollback/accepted-rollback';
import {
    useTavernRuntimeDisplayProjection,
    type TavernRuntimeDisplayRegexRequest,
    type TavernRuntimeThoughtProjectionInput,
} from './features/chat-render/useTavernRuntimeDisplayProjection';
import { createTavernChatRunState, useTavernChatRunController } from './features/chat-run/useTavernChatRunController';
import {
    useTavernAssistantChatLiveController,
    type TavernAssistantChatLiveRun,
} from './features/assistant-chat/useTavernAssistantChatLiveController';
import { withTavernAssistantChatRunLock } from './features/assistant-chat/assistant-chat-run-lock';
import {
    loadTavernAssistantChatUnitPage,
    loadTavernAssistantMessageThoughts,
    projectTavernAssistantChatUnits,
    TAVERN_ASSISTANT_CHAT_INITIAL_UNIT_LIMIT,
    TAVERN_ASSISTANT_CHAT_OLDER_UNIT_LIMIT,
    type TavernAssistantChatMessageUnit,
    type TavernAssistantChatUnit,
} from './features/assistant-chat/assistant-chat-projection';
import { useTavernDrawController } from './features/draw/useTavernDrawController';
import { useTavernPhoneController } from './features/phone-os/useTavernPhoneController';
import { useTavernManagerRunSync } from './features/manager/useTavernManagerRunSync';
import { useTavernHostBridge, type TavernHostMessageData } from './features/host-bridge/useTavernHostBridge';
import { useMaterialSymbolFont } from './features/material-symbol-font';
import { createTavernSessionState, useTavernSessionController } from './features/session/useTavernSessionController';
import TavernAboutPage from './components/TavernAboutPage.vue';
import TavernHomePage from './components/TavernHomePage.vue';
import TavernChatPage from './components/chat/TavernChatPage.vue';
import { useTavernManagerDisplay } from './components/chat/useTavernManagerDisplay';
import { useTavernMemoryWorkspace } from './components/chat/useTavernMemoryWorkspace';
import TavernRequestLogModal from './components/TavernRequestLogModal.vue';
import TavernSettingsPage from './components/settings/TavernSettingsPage.vue';
import {
    readInitialSettingsWorkspace,
    useTavernSettingsController,
    type TavernSettingsWorkspaceKey,
} from './components/settings/useTavernSettingsController';
import {
    TAVERN_APP_UI_CONTEXT,
    type TavernAppUiContext,
    type TavernCharacterContext,
    type TavernCharacterOption,
    type TavernCharacterWorldbookState,
    type TavernChatContext,
    type TavernDialogOptions,
    type TavernManagerContext,
    type TavernPendingAssistantUserMessage,
    type TavernPhoneContext,
    type TavernMemoryContext,
    type TavernSessionContext,
    type TavernChatWorkspacePanelKey,
    type TavernShellContext,
    type TavernWorkspaceContext,
} from './components/tavern-app-context';
import { observeBackgroundTask } from '../../../shared/common/async-errors.js';


interface TavernDiagnostics {
    ok?: boolean;
    message?: string;
    worldbookErrors?: Array<{ name: string; error: string }>;
}

interface RequestAuditSnapshot {
    rawMessagesJson?: string;
    rawRequestJson?: string;
    requestKind?: string;
    capturedAt?: number;
    messageCount?: number;
    messageChars?: number;
    presetName?: string;
    provider?: string;
    providerLabel?: string;
    model?: string;
    toolMode?: string;
}

interface TavernCharacterWorldbookActionResult {
    action?: string;
    name?: string;
    worldbookOptions?: unknown;
    state?: TavernCharacterWorldbookState;
}

interface TavernDialogState {
    kind: 'alert' | 'confirm' | 'prompt';
    title: string;
    message: string;
    confirmText: string;
    cancelText: string;
    placeholder: string;
    inputValue: string;
    tone: 'default' | 'danger' | 'warning';
    resolve: (value: boolean | string | null) => void;
}

const CHARACTER_ARCHIVE_BATCH_SIZE = 48;
const MANAGER_RUN_VISIBLE_LIMIT = 12;
const MEMORY_TURN_INITIAL_LIMIT = 36;
const MEMORY_TURN_BATCH_SIZE = 48;
const MEMORY_FILE_BATCH_SIZE = 24;
const DISPLAY_REGEX_CACHE_LIMIT = 480;
const RUNTIME_DISPLAY_REGEX_THROTTLE_MS = 200;

const context = ref<XbTavernContext>({});
const diagnostics = ref<TavernDiagnostics>({});
const agentConfig = ref<Record<string, unknown>>({});
const agentConfigLoadError = ref('');
const tavernDisplaySettings = ref<TavernDisplaySettings>(normalizeTavernDisplaySettings({}));
const htmlRenderEnabled = ref(true);
const hiddenOutsideCount = computed(() => normalizeHiddenOutsideCount(tavernDisplaySettings.value.hiddenOutsideCount));
const loadBatchSize = computed(() => normalizeMessageLoadBatchSize(tavernDisplaySettings.value.loadBatchSize));
const hostRequestHeaders = ref<Record<string, unknown>>({});
const materialSymbolFont = useMaterialSymbolFont();
const materialSymbolFontReady = materialSymbolFont.ready;
const materialSymbolFontStatus = materialSymbolFont.status;
const hostMainFontSizePx = ref('15px');
const hostProseLineHeightPx = ref('23px');
const availableCharacters = ref<TavernCharacterOption[]>([]);
const selectedCharacterPreviewKey = ref('');
const selectedCharacterGreetingIndex = ref(0);
const pendingCharacterPreviewKey = ref('');
const pendingCharacterSessionKey = ref('');
const characterWorldbookState = ref<TavernCharacterWorldbookState | null>(null);
const characterWorldbookBusy = ref(false);
const characterWorldbookStatus = ref('');
const characterWorldbookSelectionOpen = ref(false);
const characterWorldbookSelectionOptions = ref<string[]>([]);
function createIdleCharacterArchiveSyncState(): TavernCharacterArchiveProgress {
    return {
        busy: false,
        mode: '',
        phase: '',
        percent: 0,
        partIndex: 0,
        partCount: 0,
        loadedBytes: 0,
        totalBytes: 0,
        message: '',
        error: '',
    };
}
const characterArchiveSyncState = ref<TavernCharacterArchiveProgress>(createIdleCharacterArchiveSyncState());
const pendingCharacterGreetingIndex = ref(0);
const pendingCharacterError = ref('');
const selectedSessionCharacterError = ref('');
const statusText = ref('等待读取角色与会话');
const historyMode = ref<'raw' | 'squash'>('raw');
const chatRunState = createTavernChatRunState();
const {
    currentUserMessage,
    isCancellingRun,
    isRunning,
    runtimeActionCheckEvents,
    runtimeError,
    runtimeModel,
    runtimePendingUserMessage,
    runtimeProvider,
    runtimeStatusElapsedSeconds,
    runtimeStatusLabel,
    runtimeStatusStartedAt,
    runtimeText,
    runtimeThoughts,
    runtimeAssistantMessageKey,
    runtimeUserMessageVisible,
} = chatRunState;
const tavernToast = ref<{
    id: number;
    message: string;
    tone: 'info' | 'warning' | 'danger';
} | null>(null);
const sessionState = createTavernSessionState();
const {
    chatMessages,
    currentAssistantFloor,
    loadedSessionMessageEndOrder,
    loadedSessionMessageStartOrder,
    loadedSessionMessages,
    selectedSession,
    selectedSessionId,
    selectedSessionLatestAssistantOrder,
    selectedSessionMessageTotal,
    selectedSessionMessageWindowOffsetFromEnd,
    sessions,
    visibleChatMessages,
} = sessionState;
const managerRuns = shallowRef<TavernManagerRunRecord[]>([]);
const memoryFiles = ref<TavernMemoryIndexFileEntry[]>([]);
const memoryIndexState = shallowRef<Pick<TavernMemoryIndexRecord, 'status' | 'error'> | null>(null);
const selectedMemoryFilePath = ref('');
const selectedMemoryFileRecord = ref<TavernMemoryFileRecord | null>(null);
const memoryEditorDraft = ref('');
const memoryEditorLoadedPath = ref('');
const memoryEditorBaseContent = ref('');
const memoryEditorMode = ref<'preview' | 'edit'>('preview');
const memoryEditorStatus = ref('');
const chatWorkspacePanel = ref<TavernChatWorkspacePanelKey>('map');
const mapStateDocuments = ref<TavernMapStateDocumentItem[]>([]);
const activeMapDocId = ref('main');
const mapStateDocument = ref<TavernStructuredStateDocumentRecord | null>(null);
const mapStatePatches = ref<TavernStructuredStatePatchDisplay[]>([]);
const mapStatePatchCount = ref(0);
const mapStateTimelineAvailable = ref(false);
const atlasStateDocument = ref<TavernStructuredStateDocumentRecord | null>(null);
const atlasLatestPatchSummary = ref('');
const atlasActiveLocationKey = ref('');
const statusStateDocument = ref<TavernStructuredStateDocumentRecord | null>(null);
const statusFieldDeltas = ref<TavernStatusFieldDeltaMap>({});
const managerActionStatus = ref('');
const retryingManagerRunId = ref('');
const managerInputDraft = ref('');
const managerInputStatus = ref('');
const managerChatItems = shallowRef<TavernAssistantChatUnit[]>([]);
const managerChatHasMore = ref(false);
const managerChatHasNewer = ref(false);
const TAVERN_ASSISTANT_CHAT_VISIBLE_UNIT_LIMIT = TAVERN_ASSISTANT_CHAT_INITIAL_UNIT_LIMIT + TAVERN_ASSISTANT_CHAT_OLDER_UNIT_LIMIT;
const assistantChatBudgetTokens = ref<number | null>(null);
const assistantChatBudgetPending = ref(false);
const managerPendingUserMessage = shallowRef<TavernPendingAssistantUserMessage | null>(null);
const isManagerAssistantRunning = ref(false);
const isManagerAssistantCancelling = ref(false);
const managerAssistantLiveController = useTavernAssistantChatLiveController({});
const managerLiveProtocolState = managerAssistantLiveController.assistantDraft;
const managerLiveToolRound = managerAssistantLiveController.toolRound;
const managerCompactionOverlay = ref<{
    id: string;
    active: boolean;
    resolved: boolean;
    currentTokens: number;
    fixedTokens: number;
    historyTokens: number;
    yieldTokens: number;
    triggerTokens: number;
    status: string;
    visibleSince: number;
} | null>(null);
const characterSearchText = ref('');
const characterVisibleLimit = ref(CHARACTER_ARCHIVE_BATCH_SIZE);
const memoryFileSearchText = ref('');
const memoryFileGroupVisibleLimits = ref<Record<string, number>>({});
const brokenAvatarUrls = ref<Record<string, true>>({});
type AppView = 'home' | 'chat' | 'settings' | 'about';
type ChatFocus = 'chat' | 'manager';
type ChatLayout = 'chat' | 'balanced' | 'editor';
const TAVERN_THEME_STORAGE_KEY = 'LittleWhiteBox_Tavern_theme';
function readInitialView(): AppView {
    const hash = String(window.location.hash || '').replace(/^#\/?/, '');
    const [view] = hash.split('/');
    if (view === 'chat' || view === 'settings' || view === 'about') {
        return view;
    }
    return 'home';
}
function readInitialTavernThemeDark(): boolean {
    try {
        const value = globalThis.localStorage?.getItem(TAVERN_THEME_STORAGE_KEY);
        if (value === 'dark') {return true;}
        if (value === 'light') {return false;}
    } catch (caughtError) {
        console.warn({ source: import.meta.url, operation: "readInitialTavernThemeDark" }, caughtError);
    }
    return false;
}
interface DisplayRegexTextRequest {
    key: string;
    text: string;
    placement: TavernApplyRegexItem['placement'];
    options: TavernApplyRegexItem['options'];
    actionCheckEvents?: TavernActionCheckRuntimeEvent[];
    actionCheckBoundaries?: Array<{ originalOffset: number; marker: string }>;
}
interface DisplayRegexProjection {
    text: string;
    actionCheckEvents: TavernActionCheckRuntimeEvent[];
}
function normalizedSearchText(value = '') {
    return String(value || '').trim().toLocaleLowerCase();
}

function normalizeHostPx(value: unknown, fallback: string): string {
    const parsed = Number.parseFloat(String(value || ''));
    return Number.isFinite(parsed) && parsed > 0
        ? `${Math.round(parsed * 100) / 100}px`
        : fallback;
}

function deriveHostProseLineHeightPx(fontSizePx = hostMainFontSizePx.value): string {
    const parsed = Number.parseFloat(String(fontSizePx || ''));
    return Number.isFinite(parsed) && parsed > 0
        ? `${Math.round((parsed + 8) * 100) / 100}px`
        : '23px';
}

function includesSearch(text: string, query: string) {
    if (!query) {return true;}
    return normalizedSearchText(text).includes(query);
}

function buildSearchCorpus(parts: unknown[], perPartLimit = 1600) {
    return parts
        .map((part) => String(part ?? '').slice(0, perPartLimit))
        .filter(Boolean)
        .join('\n');
}

function normalizeTextList(value: unknown): string[] {
    return Array.isArray(value)
        ? value.map((item) => String(item || '').trim()).filter(Boolean)
        : [];
}

const currentAuthorNote = computed<XbTavernAuthorNote>(() => normalizeXbTavernAuthorNote(selectedSession.value?.contextSnapshot?.authorNote));
const sessionRuntimeState = computed(() => normalizeTavernSessionState(selectedSession.value?.state || {}));
const sessionContract = computed<TavernSessionContract>(() => normalizeTavernSessionContract(sessionRuntimeState.value.contract));
const canResumeSelectedSession = computed(() => !!(
    selectedSession.value
    && String(selectedSession.value.characterKey || '').trim()
));
const activeView = ref<AppView>(readInitialView());
const activeSettingsWorkspace = ref<TavernSettingsWorkspaceKey>(readInitialSettingsWorkspace());
const homeThemeDark = ref(readInitialTavernThemeDark());
const chatFocus = ref<ChatFocus>('chat');
const chatLayout = ref<ChatLayout>('balanced');
const chatComposeTextareaRef = ref<HTMLTextAreaElement | null>(null);
const managerComposeTextareaRef = ref<HTMLTextAreaElement | null>(null);
const managerWorkRef = ref<HTMLElement | null>(null);
const chatScrollPane = useTavernScrollPane({
    totalItems: () => selectedSessionMessageTotal.value,
    defaultLimit: hiddenOutsideCount,
    loadBatchSize,
    maxWindowLimit: TAVERN_CHAT_MESSAGE_WINDOW_MAX,
    windowOffsetFromEnd: selectedSessionMessageWindowOffsetFromEnd,
    isWindowPinned: () => isRoleplayMessageEditing(),
});
const managerScrollPane = useTavernScrollPane({
    totalItems: () => managerChatItems.value.length,
    managesMessageWindow: false,
});
const chatScrollRef = chatScrollPane.scrollRef;
const chatScrollContentRef = chatScrollPane.contentRef;
const managerScrollRef = managerScrollPane.scrollRef;
const chatAutoScroll = chatScrollPane.autoScroll;
const managerAutoScroll = managerScrollPane.autoScroll;
const showChatScrollTop = chatScrollPane.showScrollTop;
const showChatScrollBottom = chatScrollPane.showScrollBottom;
const chatScrollControlsActive = chatScrollPane.scrollControlsActive;
const showManagerScrollTop = managerScrollPane.showScrollTop;
const showManagerScrollBottom = managerScrollPane.showScrollBottom;
const managerScrollControlsActive = managerScrollPane.scrollControlsActive;
const chatMessageWindowLimit = chatScrollPane.messageWindowLimit;
const editingMessageKey = ref('');
const editingManagerMessageKey = ref('');
const editingMessageDraft = ref('');
const showPromptInspector = ref(false);
const promptInspectorTab = ref<'history' | 'simulate'>('history');
const simulateRequestInput = ref('');
const simulateRequestJson = ref('');
const simulateRequestStatus = ref('');
const simulateRequestError = ref('');
const messageActionFeedback = ref<Record<string, 'success' | 'error'>>({});
const displayRegexCache = ref<Record<string, string>>({});
const managerAssistantController = ref<AbortController | null>(null);
const managerAssistantControllersBySession = new Map<string, AbortController>();
const tavernDialog = ref<TavernDialogState | null>(null);
const tavernDialogInputRef = ref<HTMLInputElement | null>(null);
const tavernDialogPanelRef = ref<HTMLElement | null>(null);
const tavernDialogCancelRef = ref<HTMLButtonElement | null>(null);
const tavernDialogPrimaryRef = ref<HTMLButtonElement | null>(null);
const tavernDialogAttention = ref(false);
const rootTypographyStyle = computed<Record<string, string>>(() => ({
    '--xb-host-main-font-size': hostMainFontSizePx.value,
    '--xb-host-prose-line-height': hostProseLineHeightPx.value,
}));
let tavernDialogReturnFocus: HTMLElement | null = null;

function normalizeTavernDialogOptions(
    options: TavernDialogOptions | string,
    kind: TavernDialogState['kind'],
): Omit<TavernDialogState, 'kind' | 'resolve'> {
    const source = typeof options === 'string' ? { message: options } : (options || {});
    const title = String(source.title || (kind === 'alert' ? '提示' : kind === 'prompt' ? '输入' : '确认操作')).trim();
    return {
        title,
        message: String(source.message || '').trim(),
        confirmText: String(source.confirmText || (kind === 'alert' ? '知道了' : '确认')).trim(),
        cancelText: String(source.cancelText || '取消').trim(),
        placeholder: String(source.placeholder || '').trim(),
        inputValue: String(source.defaultValue || ''),
        tone: source.tone === 'danger' || source.tone === 'warning' ? source.tone : 'default',
    };
}

function rememberTavernDialogReturnFocus() {
    if (tavernDialog.value) {return;}
    const active = document.activeElement;
    tavernDialogReturnFocus = active instanceof HTMLElement ? active : null;
}

function restoreTavernDialogReturnFocus() {
    const target = tavernDialogReturnFocus;
    tavernDialogReturnFocus = null;
    if (!target?.isConnected) {return;}
    observeBackgroundTask(nextTick(() => {
        try {
            target.focus({ preventScroll: true });
        } catch {
            target.focus();
        }
    }), { source: import.meta.url, operation: "restoreTavernDialogReturnFocus" });
}

function focusTavernDialogElement(element: HTMLElement | null | undefined) {
    if (!element) {return;}
    try {
        element.focus({ preventScroll: true });
    } catch {
        element.focus();
    }
}

function focusInitialTavernDialogControl() {
    const dialog = tavernDialog.value;
    if (!dialog) {return;}
    if (dialog.kind === 'prompt') {
        focusTavernDialogElement(tavernDialogInputRef.value);
        tavernDialogInputRef.value?.select();
        return;
    }
    if (dialog.kind === 'alert') {
        focusTavernDialogElement(tavernDialogPrimaryRef.value);
        return;
    }
    focusTavernDialogElement(tavernDialogCancelRef.value || tavernDialogPrimaryRef.value || tavernDialogPanelRef.value);
}

function openTavernDialog(
    kind: TavernDialogState['kind'],
    options: TavernDialogOptions | string,
): Promise<boolean | string | null> {
    rememberTavernDialogReturnFocus();
    tavernDialog.value?.resolve(kind === 'prompt' ? null : false);
    return new Promise((resolve) => {
        tavernDialog.value = {
            kind,
            ...normalizeTavernDialogOptions(options, kind),
            resolve,
        };
        observeBackgroundTask(nextTick(focusInitialTavernDialogControl), { source: import.meta.url, operation: "callback" });
    });
}

async function confirmTavernDialog(options: TavernDialogOptions | string): Promise<boolean> {
    return await openTavernDialog('confirm', options) === true;
}

async function alertTavernDialog(options: TavernDialogOptions | string): Promise<void> {
    await openTavernDialog('alert', options);
}

async function promptTavernDialog(options: TavernDialogOptions | string): Promise<string | null> {
    const result = await openTavernDialog('prompt', options);
    return typeof result === 'string' ? result : null;
}

function closeTavernDialog(value?: boolean | string | null) {
    const dialog = tavernDialog.value;
    if (!dialog) {return;}
    tavernDialog.value = null;
    tavernDialogAttention.value = false;
    if (typeof value !== 'undefined') {
        dialog.resolve(value);
        restoreTavernDialogReturnFocus();
        return;
    }
    dialog.resolve(dialog.kind === 'prompt' ? null : false);
    restoreTavernDialogReturnFocus();
}

function confirmOpenTavernDialog() {
    const dialog = tavernDialog.value;
    if (!dialog) {return;}
    closeTavernDialog(dialog.kind === 'prompt' ? dialog.inputValue : true);
}

const tavernDialogPrimaryText = computed(() => tavernDialog.value?.confirmText || '确认');

function canCloseTavernDialogFromBackdrop(dialog: TavernDialogState | null) {
    if (!dialog) {return false;}
    return dialog.kind === 'alert' || (dialog.kind === 'confirm' && dialog.tone === 'default');
}

function pulseTavernDialogAttention() {
    tavernDialogAttention.value = false;
    observeBackgroundTask(nextTick(() => {
        tavernDialogAttention.value = true;
        window.setTimeout(() => {
            tavernDialogAttention.value = false;
        }, 260);
    }), { source: import.meta.url, operation: "pulseTavernDialogAttention" });
}

function handleTavernDialogBackdropClick() {
    if (canCloseTavernDialogFromBackdrop(tavernDialog.value)) {
        closeTavernDialog();
        return;
    }
    pulseTavernDialogAttention();
    focusInitialTavernDialogControl();
}

function getTavernDialogFocusableElements() {
    const panel = tavernDialogPanelRef.value;
    if (!panel) {return [];}
    return Array.from(panel.querySelectorAll<HTMLElement>([
        'button:not(:disabled)',
        'input:not(:disabled)',
        'textarea:not(:disabled)',
        'select:not(:disabled)',
        'a[href]',
        '[tabindex]:not([tabindex="-1"])',
    ].join(','))).filter((element) => element.offsetParent !== null || element === document.activeElement);
}

function handleTavernDialogTab(event: KeyboardEvent) {
    const focusable = getTavernDialogFocusableElements();
    if (!focusable.length) {
        event.preventDefault();
        focusTavernDialogElement(tavernDialogPanelRef.value);
        return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
        if (active === first || !focusable.includes(active as HTMLElement)) {
            event.preventDefault();
            focusTavernDialogElement(last);
        }
        return;
    }
    if (active === last || !focusable.includes(active as HTMLElement)) {
        event.preventDefault();
        focusTavernDialogElement(first);
    }
}

const hostBridge = useTavernHostBridge({
    onHostRequestResolved: (type) => {
        if (['xb-tavern:list-regex-scripts', 'xb-tavern:save-regex-script', 'xb-tavern:delete-regex-script'].includes(type)) {
            clearDisplayRegexCache();
        }
    },
});
const {
    createHostRequestId,
    postToHost,
    reportStartupProgress,
    requestHost,
} = hostBridge;

function isKeyboardViewportTarget(target: EventTarget | null): target is HTMLElement {
    if (!(target instanceof HTMLElement)) {return false;}
    if (target.isContentEditable) {return true;}
    const tagName = target.tagName.toLowerCase();
    if (tagName === 'textarea') {return true;}
    if (tagName !== 'input') {return false;}
    const type = String((target as HTMLInputElement).type || 'text').toLowerCase();
    return !['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'].includes(type);
}

function handleKeyboardViewportFocus(event: FocusEvent) {
    if (!isKeyboardViewportTarget(event.target)) {return;}
    postToHost('xb-tavern:viewport-settle', { reason: event.type });
}

function preserveChatViewportDuringMutation<T>(mutation: () => T): T {
    return chatScrollPane.preserveViewportDuringMutation(mutation);
}

const {
    clearMarkdownCache,
    disposeMarkdownTools,
    enhanceChatMarkdown,
    enhanceManagerMarkdown,
    enhanceMarkdownRoot,
    markdownSignature,
    releaseMarkdownRootResources,
    renderChatMarkdown,
    renderUncachedMarkdown,
    stripTavernImageMarkers,
} = useTavernMarkdownTools({
    chatScrollRef,
    managerScrollRef,
    managerWorkRef,
    htmlRenderEnabled,
    htmlThemeDark: homeThemeDark,
    alertDialog: alertTavernDialog,
    confirmDialog: confirmTavernDialog,
    requestHost,
    showToast: showTavernToast,
    preserveChatScroll: preserveChatViewportDuringMutation,
    getHtmlFrameAvatarUrls: () => ({
        user: String(effectiveContext.value.user?.avatar || ''),
        char: String(effectiveContext.value.character?.avatar || ''),
    }),
});
const characterOptionCache = new Map<string, { signature: string; option: TavernCharacterOption }>();
const memoryFileSearchCorpusCache = new WeakMap<TavernMemoryIndexFileEntry, string>();
let characterPreviewRequestSequence = 0;
let characterWorldbookRequestSequence = 0;
let simulateRequestSequence = 0;
let managerCompactionOverlayHideTimer: number | null = null;
const managerMessageFeedbackTimers = new Map<string, number>();
let tavernToastTimer: number | null = null;
let assistantChatRefreshSerial = 0;
let assistantChatOlderLoading = false;
let assistantChatContextRefreshSerial = 0;
let assistantChatContextRefreshTimer: number | null = null;
let assistantChatContextAbortController: AbortController | null = null;
let memoryProjectionRefreshSerial = 0;
let mapProjectionRefreshSerial = 0;
let atlasProjectionRefreshSerial = 0;
let statusProjectionRefreshSerial = 0;
let sessionContextSyncSequence = 0;
let initialConfigApplied = false;
let postReadyStartupStarted = false;
const inFlightDisplayRegexRequests = new Map<string, Promise<void>>();
let displayRegexCacheGeneration = 0;
const effectiveContext = computed<XbTavernContext>(() => ({
    ...context.value,
    history: selectedSessionId.value
        ? buildContextHistory(loadedSessionMessages.value)
        : context.value.history,
}));
const currentNativeCharacterId = computed(() => {
    const characterKey = String(selectedSession.value?.characterKey || effectiveContext.value.character?.characterKey || '').trim();
    const byKey = characterKey ? resolveCurrentNativeCharacterId(characterKey, { optional: true }) : '';
    return byKey
        || String(selectedSession.value?.contextSnapshot?.character?.nativeCharacterId || '').trim()
        || String(effectiveContext.value.character?.nativeCharacterId || '').trim();
});
const regexNativeCharacterId = computed(() => {
    const previewKey = activeView.value === 'settings' && activeSettingsWorkspace.value === 'regex'
        ? String(selectedCharacterPreviewKey.value || '').trim()
        : '';
    const previewNativeCharacterId = previewKey ? resolveCurrentNativeCharacterId(previewKey, { optional: true }) : '';
    return previewNativeCharacterId || currentNativeCharacterId.value;
});
const {
    activeAssistantPreset,
    applyHostChatPreset,
    handleApiConfigSaved,
    loadTavernUsers,
    openSettingsWorkspace,
    openWorldbookWorkspace,
    refreshPresets,
    refreshRegexFromHost,
    refreshRuntimeChatPresetFromHost,
    renderApiSettingsPanel,
    runtimeChatPreset,
    selectSettingsWorkspace,
    settingsContext,
    syncApiSettingsConfigFromAgentConfig,
    syncChatPresetFromHost,
    syncWorldbooksFromHost,
} = useTavernSettingsController({
    activeView,
    activeSettingsWorkspace,
    agentConfig,
    agentConfigLoadError,
    tavernDisplaySettings,
    effectiveContext,
    currentNativeCharacterId,
    regexNativeCharacterId,
    homeThemeDark,
    isRunning,
    confirmDialog: confirmTavernDialog,
    describeError,
    postToHost,
    requestHost,
    shortText,
});
const effectiveCharacter = computed(() => effectiveContext.value.character || {});
const characterName = computed(() => displayableTavernName(effectiveCharacter.value.name || '', '未选择角色'));
const characterAvatar = computed(() => {
    const primaryAvatar = String(effectiveCharacter.value.avatar || '').trim();
    const characterKey = String(effectiveCharacter.value.characterKey || '').trim();
    const characterNameValue = String(effectiveCharacter.value.name || '').trim();
    const matchedCharacter = availableCharacters.value.find((character) => String(character.characterKey || '').trim() === characterKey)
        || availableCharacters.value.find((character) => String(character.name || '').trim() === characterNameValue);
    const fallbackAvatar = String(matchedCharacter?.avatar || '').trim();
    const candidates = [primaryAvatar, fallbackAvatar].filter((avatar, index, list) => avatar && list.indexOf(avatar) === index);
    return candidates.find((avatar) => !brokenAvatarUrls.value[avatar]) || candidates[0] || '';
});
const visibleCharacterAvatar = computed(() => {
    const url = characterAvatar.value;
    return url && !brokenAvatarUrls.value[url] ? url : '';
});
const effectiveUser = computed(() => effectiveContext.value.user || {});
const userName = computed(() => displayableTavernName(effectiveUser.value.name || '', 'User'));
const userAvatar = computed(() => String(effectiveUser.value.avatar || '').trim());
const visibleUserAvatar = computed(() => {
    const url = userAvatar.value;
    return url && !brokenAvatarUrls.value[url] ? url : '';
});
const drawContext = useTavernDrawController({
    selectedSessionId,
    loadedSessionMessages,
    selectedSession,
    effectiveCharacterName: computed(() => String(effectiveCharacter.value.name || '')),
    isEditingMessage,
    messageKey,
    roleLabel,
    createHostRequestId,
    requestHost,
    getTavernMessage,
    updateTavernMessageContentIfMatches,
    confirmPlacementFallback: () => confirmTavernDialog({
        title: '正文已变化',
        message: '本次图片已经生成。是否改为插到最新正文末尾？不会重新生成，也不会再次消耗额度。',
        confirmText: '插到末尾',
        cancelText: '暂不插入',
        tone: 'warning',
    }),
    loadSelectedSessionMessageWindow,
    flashMessageAction,
    showToast: showTavernToast,
    describeError,
    markdownSignature,
    stripTavernImageMarkers,
    enhanceChatMarkdown,
    nextTick,
});
const sessionController = useTavernSessionController(sessionState, {
    activeView,
    chatFocus,
    chatMessageWindowLimit,
    hiddenOutsideCount,
    isRunning,
    selectedCharacterPreviewKey,
    selectedSessionCharacterError,
    applySessionSnapshotContext,
    abortAssistantRunForSession: (sessionId) => abortManagerAssistantForSession(sessionId),
    cancelAndRollbackManagersForSession: (sessionId) => cancelAndRollbackXbTavernManagersForMessageRange(sessionId, 0),
    cancelDrawJobsForSession: drawContext.cancelJobsForSession,
    confirmDeleteSession: (title) => confirmTavernDialog({
        title: '删除会话',
        message: `删除「${title}」？`,
        confirmText: '删除',
        tone: 'danger',
    }),
    describeSessionTitle: sessionDisplayTitle,
    invalidateMemoryFileRecordLoad: () => invalidateMemoryFileRecordLoad(),
    openCharacterSettingsWorkspace: () => {
        openSettingsWorkspace('characters');
    },
    hydrateSessionWorkspace,
    reportStartupProgress,
    resetChatMessageWindowState: () => resetChatMessageWindowState(),
    resetSessionPreviewState,
    placeChatAtBottomForNewContext: () => placeChatAtBottomForNewContext(),
    syncCharacterWorldbookState,
    syncSessionCharacterContextSafely,
    abortActiveRun: () => chatRunController.abortActiveRun(),
});
const chatMessageWindow = sessionController.chatMessageWindow;
const liveCharacter = computed(() => context.value.character || {});
const liveCharacterKey = computed(() => String(liveCharacter.value.characterKey || '').trim());
function findCharacterByKey(characterKey = ''): TavernCharacterOption | null {
    const key = String(characterKey || '').trim();
    if (!key) {return null;}
    return characterCards.value.find((character) => character.characterKey === key) || null;
}

function resolveCurrentNativeCharacterId(characterKey = '', options: { optional?: boolean } = {}): string {
    const key = String(characterKey || '').trim();
    if (!key) {
        if (options.optional) {return '';}
        throw new Error('缺少角色身份。');
    }
    const nativeCharacterId = String(findCharacterByKey(key)?.nativeCharacterId || '').trim();
    if (nativeCharacterId) {return nativeCharacterId;}
    if (options.optional) {return '';}
    throw new Error('角色卡已不存在或文件名变化，请重新选择角色。');
}

function avatarAvailable(url = '') {
    const key = String(url || '').trim();
    return !!key && !brokenAvatarUrls.value[key];
}

function rememberBrokenAvatar(url = '') {
    const key = String(url || '').trim();
    if (!key || brokenAvatarUrls.value[key]) {return;}
    brokenAvatarUrls.value = {
        ...brokenAvatarUrls.value,
        [key]: true,
    };
}

function normalizeCharacterOption(character: Record<string, unknown>, idFallback = ''): TavernCharacterOption | null {
    const characterKey = String(character.characterKey || idFallback || '').trim();
    if (!characterKey) {return null;}
    const nativeCharacterId = String(character.nativeCharacterId || '').trim();
    const name = String(character.name || '').trim() || `角色 ${characterKey}`;
    const avatar = String(character.avatar || '').trim();
    const shallow = character.shallow === true;
    const description = String(character.description || '').trim();
    const personality = String(character.personality || '').trim();
    const scenario = String(character.scenario || '').trim();
    const firstMessage = String(character.firstMessage || character.first_mes || '').trim();
    const alternateGreetings = normalizeTextList(character.alternateGreetings || character.alternate_greetings);
    const mesExample = String(character.mesExample || character.mes_example || '').trim();
    const creatorNotes = String(character.creatorNotes || character.creator_notes || '').trim();
    const characterDepthPrompt = String(character.characterDepthPrompt || character.character_depth_prompt || '').trim();
    const signature = JSON.stringify([characterKey, nativeCharacterId, name, avatar, shallow, description, personality, scenario, firstMessage, alternateGreetings, mesExample, creatorNotes, characterDepthPrompt]);
    const cached = characterOptionCache.get(characterKey);
    if (cached?.signature === signature) {return cached.option;}
    const option: TavernCharacterOption = {
        characterKey,
        nativeCharacterId,
        name,
        avatar,
        shallow,
        description,
        personality,
        scenario,
        firstMessage,
        alternateGreetings,
        mesExample,
        creatorNotes,
        characterDepthPrompt,
    };
    option.searchCorpus = normalizedSearchText(buildSearchCorpus([
        option.characterKey,
        option.name,
        option.description,
        option.personality,
        option.scenario,
        option.firstMessage,
        ...(option.alternateGreetings || []),
        option.mesExample,
        option.creatorNotes,
        option.characterDepthPrompt,
    ], 900));
    characterOptionCache.set(characterKey, { signature, option });
    return option;
}
const characterCards = computed<TavernCharacterOption[]>(() => {
    const byId = new Map<string, TavernCharacterOption>();
    availableCharacters.value.forEach((character) => {
        const option = normalizeCharacterOption(character as unknown as Record<string, unknown>);
        if (option) {byId.set(option.characterKey, option);}
    });
    const currentKey = String(liveCharacter.value.characterKey || '').trim();
    if (currentKey && liveCharacter.value.name && !byId.has(currentKey)) {
        const option = normalizeCharacterOption(liveCharacter.value as Record<string, unknown>, currentKey);
        if (option) {byId.set(currentKey, option);}
    }
    return [...byId.values()].sort((left, right) => {
        return left.name.localeCompare(right.name, 'zh-Hans-CN');
    });
});
const filteredCharacterCards = computed<TavernCharacterOption[]>(() => {
    const query = normalizedSearchText(characterSearchText.value);
    if (!query) {return characterCards.value;}
    return characterCards.value.filter((character) => String(character.searchCorpus || '').includes(query));
});
const visibleCharacterCards = computed(() => {
    const visible = filteredCharacterCards.value.slice(0, characterVisibleLimit.value);
    const selectedKey = String(selectedCharacterPreviewKey.value || '').trim();
    if (!selectedKey || visible.some((character) => character.characterKey === selectedKey)) {return visible;}
    const selected = characterCards.value.find((character) => character.characterKey === selectedKey);
    return selected ? [selected, ...visible] : visible;
});
const selectedCharacterPreview = computed(() => {
    const previewKey = String(selectedCharacterPreviewKey.value || '').trim();
    if (previewKey) {
        const selected = characterCards.value.find((character) => character.characterKey === previewKey);
        if (selected) {return selected;}
    }
    return null;
});
const selectedCharacterSessions = computed<TavernSessionRecord[]>(() => {
    const characterKey = String(selectedCharacterPreview.value?.characterKey || '').trim();
    if (!characterKey) {return [];}
    return sessions.value
        .filter((session) => String(session.characterKey || '').trim() === characterKey)
        .slice()
        .sort((left, right) => (
            (Number(right.updatedAt) || Number(right.createdAt) || 0)
            - (Number(left.updatedAt) || Number(left.createdAt) || 0)
        ));
});
const currentChatCharacterSessions = computed<TavernSessionRecord[]>(() => {
    const characterKey = String(
        selectedSession.value?.characterKey
        || effectiveContext.value.character?.characterKey
        || '',
    ).trim();
    if (!characterKey) {return [];}
    return sessions.value
        .filter((session) => String(session.characterKey || '').trim() === characterKey)
        .slice()
        .sort((left, right) => (
            (Number(right.updatedAt) || Number(right.createdAt) || 0)
            - (Number(left.updatedAt) || Number(left.createdAt) || 0)
        ));
});
const selectedCharacterGreetingOptions = computed(() => {
    const character = selectedCharacterPreview.value;
    if (!character) {return [];}
    return [
        String(character.firstMessage || '').trim(),
        ...(character.alternateGreetings || []),
    ].filter(Boolean);
});
const hiddenCharacterCount = computed(() => Math.max(
    0,
    filteredCharacterCards.value.length - Math.min(filteredCharacterCards.value.length, characterVisibleLimit.value),
));
function cleanTavernDisplayName(value = '') {
    return String(value || '')
        .replace(/\s*[·-]\s*小白酒馆\s*$/g, '')
        .replace(/\s*[·-]\s*会话\s*$/g, '')
        .replace(/^小白酒馆会话$/g, '')
        .replace(/\s*·\s*第\s*\d+\s*轮\s*·\s*\d+\s*条可用消息\s*$/g, '')
        .trim();
}

function isSystemDisplayName(value = '') {
    return /^(sillytavern\s+system|system)\b/i.test(String(value || '').trim());
}

function displayableTavernName(value = '', fallback = '') {
    const cleaned = cleanTavernDisplayName(value);
    return cleaned && !isSystemDisplayName(cleaned) ? cleaned : fallback;
}

function sessionDisplayTitle(session?: TavernSessionRecord | null) {
    if (!session) {return '';}
    const character = displayableTavernName(session.characterName || '');
    if (character) {return character;}
    const title = displayableTavernName(session.title || '');
    if (title) {return title;}
    return '';
}

const selectedSessionTitle = computed(() => (
    sessionDisplayTitle(selectedSession.value)
    || displayableTavernName(effectiveCharacter.value.name || '')
    || '未选择角色'
));
const displayCharacterName = computed(() => (
    selectedSessionId.value
        ? selectedSessionTitle.value
        : (displayableTavernName(characterName.value) || '未选择角色')
));
const lastRequestSnapshot = computed(() => selectedSession.value?.state?.lastRequestSnapshot as RequestAuditSnapshot | undefined);
const lastRequestRawJson = computed(() => String(lastRequestSnapshot.value?.rawRequestJson || lastRequestSnapshot.value?.rawMessagesJson || ''));
const {
    archivedManagerRuns,
    currentManagerWorkRun,
    formatRunActivityLine,
    formatRunIssueLine,
    formatRunInputLine,
    formatRunMapLine,
    formatRunMemoryLine,
    formatRunModelLine,
    hiddenManagerRunCount,
    managerBusy,
    managerRunDisplayStatus,
    managerRunTone,
    managerStatusClock,
    managerStatusLabel,
    managerToolStatusLabel,
    managerToolTone,
    managerToolTraceItems,
    toolTraceSummary,
} = useTavernManagerDisplay({
    managerRuns,
    visibleRunLimit: MANAGER_RUN_VISIBLE_LIMIT,
});

const phoneContext = useTavernPhoneController({
    selectedSessionId,
    effectiveContext,
    memoryFiles,
    agentConfig,
    chatRunning: isRunning,
    chatCancelling: isCancellingRun,
    memoryEditorMode,
    characterArchiveBusy: computed(() => characterArchiveSyncState.value.busy),
    acceptedRollbackBusy: computed(() => isAcceptedRollbackInProgress(selectedSessionId.value)),
    openApiSettings: () => openSettingsWorkspace('api'),
    requestHost,
    refreshContextSnapshot: refreshPhoneContextSnapshot,
    getNativeWorldInfoRuntime: getNativeWorldbookRuntime,
    addHostMessageHandler: hostBridge.addMessageHandler,
    showToast: showTavernToast,
}) satisfies TavernPhoneContext;

function isPhoneSendingForSession(sessionId = selectedSessionId.value): boolean {
    const id = String(sessionId || '').trim();
    return !!id && phoneContext.messages.isSending.value && phoneContext.messages.sendingSessionId.value === id;
}

function warnPhoneWorkInProgress(message = '手机消息正在等待回复，请稍后再试。'): void {
    showTavernToast(message, { tone: 'warning', durationMs: 2600 });
}

function sessionFloorLabel(session?: TavernSessionRecord | null) {
    return sessionController.sessionFloorLabel(session);
}

async function refreshSessionLatestMessageOrdersForSessions(targetSessions: TavernSessionRecord[] = []) {
    await sessionController.refreshSessionLatestMessageOrdersForSessions(targetSessions);
}

const activeMemoryFiles = computed(() => memoryFiles.value.filter((file) => file.status !== 'stale'));
const selectedMemoryFileEntry = computed(() => (
    memoryFiles.value.find((file) => file.path === selectedMemoryFilePath.value)
    || memoryFiles.value[0]
    || null
));
const selectedMemoryFile = computed(() => (
    selectedMemoryFileRecord.value?.sessionId === selectedSessionId.value
    && selectedMemoryFileRecord.value?.path === selectedMemoryFileEntry.value?.path
        ? selectedMemoryFileRecord.value
        : null
));
function memoryFileDisplayName(fileOrPath: TavernMemoryFileListEntry | TavernMemoryFileRecord | string | null | undefined) {
    const path = typeof fileOrPath === 'string' ? fileOrPath : String(fileOrPath?.path || '');
    if (path === 'memory/state.md') {return '会话记忆';}
    if (path.startsWith('memory/characters/') && path.endsWith('.md')) {
        return path.replace(/^memory\/characters\//, '').replace(/\.md$/i, '') || '人物记忆';
    }
    return path.replace(/^memory\//, '').replace(/\.md$/i, '') || '记忆档案';
}

function memoryFileKindLabel(fileOrPath: TavernMemoryFileListEntry | TavernMemoryFileRecord | string | null | undefined) {
    const path = typeof fileOrPath === 'string' ? fileOrPath : String(fileOrPath?.path || '');
    if (path === 'memory/state.md') {return '当前有效记忆状态';}
    if (path.startsWith('memory/characters/') && path.endsWith('.md')) {return '人物长期记忆';}
    return '记忆档案';
}

function memoryFileSortWeight(path = '') {
    if (path === 'memory/state.md') {return 0;}
    if (path.startsWith('memory/characters/')) {return 10;}
    return 30;
}

function memoryFileSearchCorpus(file: TavernMemoryIndexFileEntry) {
    const cached = memoryFileSearchCorpusCache.get(file);
    if (cached) {return cached;}
    // Metadata corpus only: the short index preview stays, full bodies are
    // scanned on demand and surface through memoryContentSearchMatches.
    const corpus = normalizedSearchText([
        file.path,
        memoryFileDisplayName(file),
        memoryFileKindLabel(file),
        file.status,
        file.preview || '',
    ].filter(Boolean).join('\n'));
    memoryFileSearchCorpusCache.set(file, corpus);
    return corpus;
}

// On-demand body scan behind the memory search box. Only the matched path
// set is held here; the scan is aborted and the set dropped when the query
// clears, the session switches, or the app unmounts.
const memoryContentSearchMatches = shallowRef<Set<string> | null>(null);
let memoryContentSearchController: AbortController | null = null;
let memoryContentSearchSerial = 0;
let memoryContentSearchTimer: number | undefined;

function cancelMemoryContentSearch() {
    memoryContentSearchSerial += 1;
    if (memoryContentSearchTimer !== undefined) {
        window.clearTimeout(memoryContentSearchTimer);
        memoryContentSearchTimer = undefined;
    }
    if (memoryContentSearchController) {
        memoryContentSearchController.abort();
        memoryContentSearchController = null;
    }
    memoryContentSearchMatches.value = null;
}

function queueMemoryContentSearch() {
    const query = normalizedSearchText(memoryFileSearchText.value);
    const sessionId = String(selectedSessionId.value || '').trim();
    cancelMemoryContentSearch();
    if (!query || !sessionId) {return;}
    const serial = memoryContentSearchSerial;
    memoryContentSearchTimer = window.setTimeout(() => {
        memoryContentSearchTimer = undefined;
        if (serial !== memoryContentSearchSerial) {return;}
        const controller = new AbortController();
        memoryContentSearchController = controller;
        void searchTavernMemoryFileContents(sessionId, query, { signal: controller.signal })
            .then((paths) => {
                if (serial !== memoryContentSearchSerial) {return;}
                if (sessionId !== String(selectedSessionId.value || '').trim()) {return;}
                memoryContentSearchMatches.value = new Set(paths);
            })
            .catch((error) => {
                if (controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')) {return;}
                console.warn('[小白酒馆] 搜索记忆正文失败', error);
            })
            .finally(() => {
                if (memoryContentSearchController === controller) {memoryContentSearchController = null;}
            });
    }, 200);
}

function memoryFileVisibleLimitForGroup(groupKey = '') {
    const fallback = groupKey === 'turns' ? MEMORY_TURN_INITIAL_LIMIT : MEMORY_FILE_BATCH_SIZE;
    const value = Number(memoryFileGroupVisibleLimits.value[groupKey]);
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function expandMemoryFileGroup(groupKey = '') {
    const current = memoryFileVisibleLimitForGroup(groupKey);
    memoryFileGroupVisibleLimits.value = {
        ...memoryFileGroupVisibleLimits.value,
        [groupKey]: current + (groupKey === 'turns' ? MEMORY_TURN_BATCH_SIZE : MEMORY_FILE_BATCH_SIZE),
    };
}

const memoryDirectoryGroups = computed(() => {
    const sortedFiles = [...memoryFiles.value]
        .sort((left, right) => (
            memoryFileSortWeight(left.path) - memoryFileSortWeight(right.path)
            || String(left.path || '').localeCompare(String(right.path || ''))
        ));
    const query = normalizedSearchText(memoryFileSearchText.value);
    const selectedPath = String(selectedMemoryFilePath.value || '').trim();
    const filtered = query
        ? sortedFiles.filter((file) => memoryFileSearchCorpus(file).includes(query)
            || memoryContentSearchMatches.value?.has(file.path) === true)
        : sortedFiles;
    if (!filtered.length && query) {return [];}
    const limit = memoryFileVisibleLimitForGroup('all');
    const files = filtered.slice(0, limit);
    if (selectedPath && !files.some((file) => file.path === selectedPath)) {
        const selected = filtered.find((file) => file.path === selectedPath);
        if (selected) {files.unshift(selected);}
    }
    return [{
        key: 'all',
        title: '',
        files,
        totalCount: sortedFiles.length,
        filteredCount: filtered.length,
        hiddenCount: Math.max(0, filtered.length - files.length),
    }];
});

function handleManagerRunSaved(
    sessionId: string,
    managerRun: TavernManagerRunRecord,
) {
    managerRunSync.acceptSavedRun(sessionId, managerRun);
}

function handleTaskActionsCommitted(sessionId: string, tasks: TavernTaskVersionRecord[]) {
    if (sessionId !== selectedSessionId.value) {return;}
    const completed = [...new Map(tasks
        .filter((task) => task.status === 'completed')
        .map((task) => [task.taskId, task])).values()];
    if (!completed.length) {return;}
    const details = completed.map((task) => task.assignee?.kind === 'player'
        ? `《${task.title}》，+${task.reward} 小白币`
        : `《${task.title}》，已支付 ${task.reward} 小白币`);
    showTavernToast(`任务完成：${details.join('；')}。`, { durationMs: 5200 });
}

function handleManagerProgress(progress: TavernManagerLiveProgress) {
    managerRunSync.acceptProgress(progress);
}
const memoryEditorDocumentAvailable = computed(() => !!selectedMemoryFileEntry.value || !!memoryEditorLoadedPath.value);
const memoryEditorReadOnly = computed(() => (
    isRunning.value
    || managerBusy.value
    || isManagerAssistantRunning.value
    || isPhoneSendingForSession()
));
const memoryEditorDirty = computed(() => (
    !!memoryEditorLoadedPath.value
    && memoryEditorDraft.value !== memoryEditorBaseContent.value
));
const memoryIndexStatusLine = computed(() => {
    const index = memoryIndexState.value;
    if (!index) {return '还没有可检索记忆';}
    if (index.status === 'ready') {return '记忆可检索';}
    if (index.status === 'failed') {return `记忆整理失败：${index.error || 'memory_index_failed'}`;}
    return '记忆正在整理';
});
const visibleChatMarkdownSignature = computed(() => visibleChatMessages.value
    .map((message) => `${message.sessionId}:${message.order}:${message.error ? 1 : 0}:${markdownSignature(message.content)}`)
    .join('|'));
const messageDisplayDepthByKey = computed(() => {
    return buildTavernMessageDisplayDepths({
        messages: loadedSessionMessages.value,
        sessionId: selectedSessionId.value,
        liveAssistantKey: runtimeAssistantMessageKey.value,
        messageKey,
        isDisplayMessage: isNormalRoleplayDisplayMessage,
    });
});
const runtimeThoughtsSignature = computed(() => runtimeThoughts.value
    .map((thought, index) => `${index}:${markdownSignature(String(thought.label || ''))}:${markdownSignature(String(thought.text || ''))}`)
    .join('|'));
const runtimeActionCheckSignature = computed(() => runtimeActionCheckEvents.value
    .map((event, index) => [
        index,
        event.toolCallId || '',
        event.character || '',
        event.stat,
        event.action,
        event.roll,
        event.difficulty,
        event.difficultyLabel || '',
        event.mode || '',
        event.threshold ?? '',
        event.statValue ?? '',
        event.statMax ?? '',
        event.outcome || '',
        event.insertAfterChars,
        event.success ? 1 : 0,
    ].join(':'))
    .join('|'));
const assistantChatLimit = computed(() => assistantChatInputLimit(agentConfig.value));
const assistantChatContextLabel = computed(() => {
    const used = assistantChatBudgetPending.value ? '…' : assistantChatBudgetTokens.value === null
        ? '—' : `${Math.round(assistantChatBudgetTokens.value / 1000)}k`;
    return `${used} / ${Math.round(assistantChatLimit.value / 1000)}k`;
});
const assistantChatContextUsage = computed(() => assistantChatBudgetTokens.value === null
    ? null
    : Math.max(0, Math.min(1, assistantChatBudgetTokens.value / Math.max(1, assistantChatLimit.value))));
const canClearAssistantChat = computed(() => (
    (managerChatItems.value.length > 0 || managerChatHasMore.value)
    && !isManagerAssistantRunning.value
));
const liveManagerAssistantDraft = computed(() => {
    const liveState = managerLiveProtocolState.value;
    return liveState?.sessionId === selectedSessionId.value ? liveState : null;
});
const visibleManagerLiveToolRound = computed(() => (
    managerLiveToolRound.value?.sessionId === selectedSessionId.value ? managerLiveToolRound.value : null
));
const visibleManagerPendingUserMessage = computed(() => {
    const pending = managerPendingUserMessage.value;
    if (!pending || pending.sessionId !== selectedSessionId.value) {return null;}
    return pending;
});
const visibleManagerChatItems = computed<TavernAssistantChatUnit[]>(() => managerChatItems.value);
const visibleManagerMarkdownSignature = computed(() => visibleManagerChatItems.value
    .map((item) => item.kind === 'message'
        ? `${item.sessionId}:${item.order}:${markdownSignature(item.content)}`
        : `${item.key}:${item.status}:${markdownSignature(item.summary)}`)
    .concat(htmlRenderEnabled.value ? 'html-render:on' : 'html-render:off')
    .concat(homeThemeDark.value ? 'theme:dark' : 'theme:light')
    .join('|'));
const liveManagerMarkdownSignature = computed(() => {
    const draft = liveManagerAssistantDraft.value;
    return draft
        ? `${draft.sessionId}:${draft.revision}`
        : '';
});
const managerPendingUserMarkdownSignature = computed(() => {
    const pending = visibleManagerPendingUserMessage.value;
    if (!pending) {return '';}
    return `${pending.sessionId}:${pending.createdAt}:${markdownSignature(pending.content)}`;
});
const managerWorkMarkdownSignature = computed(() => {
    const run = currentManagerWorkRun.value;
    const trace = Array.isArray(run?.toolTrace) ? run.toolTrace : [];
    return trace.map((item, index) => {
        const record = item && typeof item === 'object' ? item as Record<string, unknown> : {};
        return [run?.id || '', index, record.id || '', markdownSignature(String(record.preface || ''))].join(':');
    })
    .concat(htmlRenderEnabled.value ? 'html-render:on' : 'html-render:off')
    .concat(homeThemeDark.value ? 'theme:dark' : 'theme:light')
    .join('|');
});
const chatSubtitle = computed(() => {
    if (isPhoneSendingForSession()) {return '手机消息正在等待回复，完成后可继续剧情。';}
    if (!selectedSessionId.value) {return '写一句话后会自动创建独立会话。';}
    return sessionFloorLabel(selectedSession.value);
});
const canSendMessage = computed(() => !isCancellingRun.value && (
    isRunning.value
    || (!isRoleplayMessageEditing() && !isPhoneSendingForSession() && !selectedSessionCharacterError.value && !!currentUserMessage.value.trim())
));
const canSendManagerMessage = computed(() => !isManagerAssistantCancelling.value && (
    isManagerAssistantRunning.value
    || (!isPhoneSendingForSession() && !!selectedSessionId.value && !!managerInputDraft.value.trim())
));

watch(characterSearchText, () => {
    characterVisibleLimit.value = CHARACTER_ARCHIVE_BATCH_SIZE;
});

watch(filteredCharacterCards, (cards) => {
    if (!cards.length) {
        selectedCharacterPreviewKey.value = '';
        return;
    }
    const current = String(selectedCharacterPreviewKey.value || '').trim();
    if (current && cards.some((character) => character.characterKey === current)) {return;}
    selectedCharacterPreviewKey.value = '';
}, { immediate: true });

watch(selectedCharacterPreviewKey, () => {
    selectedCharacterGreetingIndex.value = 0;
    characterWorldbookState.value = null;
    characterWorldbookStatus.value = '';
    characterWorldbookSelectionOpen.value = false;
    characterWorldbookSelectionOptions.value = [];
});

watch([activeView, activeSettingsWorkspace], ([view, workspace], [previousView, previousWorkspace]) => {
    if (
        view === 'settings'
        && workspace === 'characters'
        && (previousView !== view || previousWorkspace !== workspace)
    ) {
        pendingCharacterError.value = '';
        observeBackgroundTask(refreshCharacterList(), { source: import.meta.url, operation: "callback" });
    }
});

watch(selectedCharacterGreetingOptions, (options) => {
    if (!options.length) {
        selectedCharacterGreetingIndex.value = 0;
        return;
    }
    const lastIndex = options.length - 1;
    if (selectedCharacterGreetingIndex.value > lastIndex) {
        selectedCharacterGreetingIndex.value = lastIndex;
    }
});

watch(memoryFileSearchText, () => {
    memoryFileGroupVisibleLimits.value = {};
    queueMemoryContentSearch();
});

watch(() => selectedCharacterSessions.value.map((session) => session.id).join('|'), () => {
    observeBackgroundTask(refreshSessionLatestMessageOrdersForSessions(selectedCharacterSessions.value), { source: import.meta.url, operation: "callback" });
}, { immediate: true });

watch(() => currentChatCharacterSessions.value.map((session) => session.id).join('|'), () => {
    observeBackgroundTask(refreshSessionLatestMessageOrdersForSessions(currentChatCharacterSessions.value), { source: import.meta.url, operation: "callback" });
}, { immediate: true });

function describeError(error: unknown) {
    return error instanceof Error ? error.message : String(error || 'unknown_error');
}

function showTavernToast(
    message = '',
    options: { tone?: 'info' | 'warning' | 'danger'; durationMs?: number } = {},
) {
    const text = String(message || '').trim();
    if (!text) {return;}
    if (tavernToastTimer) {
        window.clearTimeout(tavernToastTimer);
        tavernToastTimer = null;
    }
    tavernToast.value = {
        id: Date.now(),
        message: text,
        tone: options.tone || 'info',
    };
    tavernToastTimer = window.setTimeout(() => {
        tavernToastTimer = null;
        tavernToast.value = null;
    }, Math.max(1200, options.durationMs ?? 3600));
}

async function applyTavernRegex(items: TavernApplyRegexItem[], options: { nativeCharacterId?: string } = {}): Promise<TavernApplyRegexResult> {
    if (!items.length) {
        return { items: [], changedCount: 0 };
    }
    const hasExplicitNativeCharacterId = Object.prototype.hasOwnProperty.call(options, 'nativeCharacterId');
    const nativeCharacterId = String(hasExplicitNativeCharacterId ? options.nativeCharacterId || '' : currentNativeCharacterId.value || '').trim();
    const response = await requestHost('xb-tavern:apply-regex', {
        payload: {
            nativeCharacterId,
            items,
        },
    });
    const result = (response.result || response) as Partial<TavernApplyRegexResult>;
    return {
        items: Array.isArray(result.items) ? result.items : [],
        changedCount: Number(result.changedCount) || 0,
    };
}

function applyTavernRegexForNativeCharacter(nativeCharacterId = '') {
    const resolvedNativeCharacterId = String(nativeCharacterId || '').trim();
    return (items: TavernApplyRegexItem[]) => applyTavernRegex(items, { nativeCharacterId: resolvedNativeCharacterId });
}

function clearRuntimeDisplayRegexRequests() {
    runtimeDisplayProjectionController.clear();
}

function clearDisplayRegexCache() {
    displayRegexCacheGeneration += 1;
    inFlightDisplayRegexRequests.clear();
    clearRuntimeDisplayRegexRequests();
    displayRegexCache.value = {};
}

function rememberDisplayRegexText(key: string, text: string) {
    const next = { ...displayRegexCache.value, [key]: text };
    const keys = Object.keys(next);
    if (keys.length > DISPLAY_REGEX_CACHE_LIMIT) {
        keys.slice(0, keys.length - DISPLAY_REGEX_CACHE_LIMIT).forEach((staleKey) => {
            delete next[staleKey];
        });
    }
    displayRegexCache.value = next;
    if (activeView.value === 'chat' && chatFocus.value === 'chat') {
        observeBackgroundTask(nextTick(() => {
            enhanceChatMarkdown();
            updateChatScrollButtons();
        }), { source: import.meta.url, operation: "rememberDisplayRegexText" });
    }
}

function toDisplayRegexProjection(text: string, input: Pick<DisplayRegexTextRequest, 'actionCheckEvents' | 'actionCheckBoundaries'>): DisplayRegexProjection {
    const normalized = extractActionCheckRegexMarkers(
        text,
        input.actionCheckEvents || [],
        input.actionCheckBoundaries || [],
    );
    return {
        text: normalized.text,
        actionCheckEvents: normalized.events,
    };
}

const runtimeDisplayProjectionController = useTavernRuntimeDisplayProjection({
    throttleMs: RUNTIME_DISPLAY_REGEX_THROTTLE_MS,
    resolveText: async (input) => {
        const result = await applyTavernRegex([{
            id: input.key,
            text: input.text,
            placement: input.placement,
            options: input.options,
        }]);
        const item = result.items.find((candidate) => candidate.id === input.key) || result.items[0];
        return item?.text ?? input.text;
    },
    projectText: toDisplayRegexProjection,
    onError: (error) => {
        console.warn('[小白酒馆] 生成中显示正则应用失败', error);
    },
});
const runtimeDisplayRenderProjection = runtimeDisplayProjectionController.messageProjection;
const runtimeDisplayThoughtBlocks = runtimeDisplayProjectionController.thoughtBlocks;

function messageRegexPlacement(message: TavernMessageRecord): TavernApplyRegexItem['placement'] | null {
    if (message.role === 'user') {return 'userInput';}
    if (message.role === 'assistant') {return 'aiOutput';}
    return null;
}

function isNormalRoleplayDisplayMessage(message: TavernMessageRecord): boolean {
    return ['user', 'assistant'].includes(message.role)
        && !message.error
        && !!String(message.content || '').trim();
}

function messageDisplayDepth(message: TavernMessageRecord): number {
    const depth = Number(messageDisplayDepthByKey.value[messageKey(message)]);
    return Number.isFinite(depth) && depth >= 0 ? depth : 0;
}

function messageCharacterOverride(message: TavernMessageRecord): string {
    return String(message.name || roleLabel(message.role) || '').trim();
}

function displayRegexCacheKey(
    kind: 'message' | 'reasoning',
    message: TavernMessageRecord,
    input: {
        placement: TavernApplyRegexItem['placement'];
        text: string;
        depth: number;
        index?: number;
        label?: string;
        characterOverride?: string;
        actionCheckSignature?: string;
    },
) {
    return [
        kind,
        message.sessionId,
        String(currentNativeCharacterId.value || ''),
        String(message.order),
        message.role,
        String(message.name || ''),
        String(input.index ?? ''),
        input.placement,
        String(input.depth),
        input.characterOverride || '',
        input.actionCheckSignature || '',
        markdownSignature(String(input.label || '')),
        markdownSignature(input.text),
    ].join('\u0001');
}

function runtimeDisplayRegexCacheKey(
    kind: 'message' | 'reasoning',
    input: {
        placement: TavernApplyRegexItem['placement'];
        text: string;
        depth: number;
        index?: number;
        label?: string;
        characterOverride?: string;
        actionCheckSignature?: string;
    },
) {
    const latestOrder = selectedSessionLatestAssistantOrder.value;
    return [
        'runtime',
        kind,
        selectedSessionId.value,
        String(currentNativeCharacterId.value || ''),
        String(latestOrder),
        'assistant',
        String(input.index ?? ''),
        input.placement,
        String(input.depth),
        input.characterOverride || '',
        input.actionCheckSignature || '',
        markdownSignature(String(input.label || '')),
        markdownSignature(input.text),
    ].join('\u0001');
}

function actionCheckEventsCacheSignature(events: TavernActionCheckRuntimeEvent[] = []): string {
    return getActionCheckEvents(events)
        .map((event, index) => [
            index,
            event.toolCallId || '',
            event.createdAt || '',
            event.character || '',
            event.stat,
            event.action,
            event.roll,
            event.difficulty,
            event.difficultyLabel || '',
            event.mode || '',
            event.threshold ?? '',
            event.statValue ?? '',
            event.statMax ?? '',
            event.outcome || '',
            event.insertAfterChars,
            event.success ? 1 : 0,
            event.summary || '',
            event.stakes || '',
        ].join(':'))
        .join('|');
}

function resolveDisplayRegexText(input: DisplayRegexTextRequest): Promise<void> {
    const existing = inFlightDisplayRegexRequests.get(input.key);
    if (existing) {return existing;}
    const generation = displayRegexCacheGeneration;
    const request = (async () => {
        try {
            const result = await applyTavernRegex([{
                id: input.key,
                text: input.text,
                placement: input.placement,
                options: input.options,
            }]);
            if (generation !== displayRegexCacheGeneration) {return;}
            const item = result.items.find((candidate) => candidate.id === input.key) || result.items[0];
            rememberDisplayRegexText(input.key, item?.text ?? input.text);
        } catch (error) {
            console.warn('[小白酒馆] 显示正则应用失败', error);
            if (generation === displayRegexCacheGeneration) {
                rememberDisplayRegexText(input.key, input.text);
            }
        }
    })().finally(() => {
        if (inFlightDisplayRegexRequests.get(input.key) === request) {
            inFlightDisplayRegexRequests.delete(input.key);
        }
    });
    inFlightDisplayRegexRequests.set(input.key, request);
    return request;
}

interface MessageDisplayProjectionSource {
    fallback: DisplayRegexProjection;
    request: DisplayRegexTextRequest | null;
}

interface MessageThoughtDisplaySource {
    thought: { label?: string; text?: string };
    request: DisplayRegexTextRequest;
}

function messageDisplayProjectionSource(message: TavernMessageRecord): MessageDisplayProjectionSource {
    const text = String(message.content || '');
    if (!text) {
        return { fallback: { text: '', actionCheckEvents: [] }, request: null };
    }
    const actionCheckEvents = message.role === 'assistant' ? getActionCheckEvents(message.runtimeEvents) : [];
    if (!isNormalRoleplayDisplayMessage(message)) {
        return { fallback: { text, actionCheckEvents }, request: null };
    }
    const placement = messageRegexPlacement(message);
    if (!placement) {
        return { fallback: { text, actionCheckEvents }, request: null };
    }
    const markerPayload = actionCheckEvents.length
        ? injectActionCheckRegexMarkers(text, actionCheckEvents)
        : { text, boundaries: [] };
    const depth = messageDisplayDepth(message);
    const characterOverride = messageCharacterOverride(message);
    const key = displayRegexCacheKey('message', message, {
        placement,
        text: markerPayload.text,
        depth,
        characterOverride,
        actionCheckSignature: actionCheckEventsCacheSignature(actionCheckEvents),
    });
    const request: DisplayRegexTextRequest = {
        key,
        text: markerPayload.text,
        placement,
        options: {
            isMarkdown: true,
            depth,
            characterOverride,
        },
        actionCheckEvents,
        actionCheckBoundaries: markerPayload.boundaries,
    };
    return {
        fallback: toDisplayRegexProjection(markerPayload.text, request),
        request,
    };
}

function displayMessageRenderProjection(message: TavernMessageRecord): DisplayRegexProjection {
    const source = messageDisplayProjectionSource(message);
    const request = source.request;
    if (!request) {return source.fallback;}
    const cached = displayRegexCache.value[request.key];
    if (cached !== undefined) {
        return toDisplayRegexProjection(cached, request);
    }
    observeBackgroundTask(resolveDisplayRegexText(request), { source: import.meta.url, operation: "displayMessageRenderProjection" });
    return source.fallback;
}

function displayMessageContent(message: TavernMessageRecord): string {
    return displayMessageRenderProjection(message).text;
}

function messageThoughtDisplaySources(message: TavernMessageRecord): MessageThoughtDisplaySource[] {
    const depth = messageDisplayDepth(message);
    return thoughtBlocks(message).flatMap((thought, index) => {
        const text = String(thought.text || '');
        if (!text) {return [];}
        const key = displayRegexCacheKey('reasoning', message, {
            placement: 'reasoning',
            text,
            depth,
            index,
            label: thought.label,
        });
        return [{
            thought,
            request: {
                key,
                text,
                placement: 'reasoning',
                options: {
                    isMarkdown: true,
                    depth,
                },
            },
        }];
    });
}

function displayMessageThoughtBlocks(message: TavernMessageRecord): Array<{ label?: string; text?: string }> {
    return messageThoughtDisplaySources(message).map(({ thought, request }) => {
        const cached = displayRegexCache.value[request.key];
        if (cached !== undefined) {
            return { ...thought, text: cached };
        }
        observeBackgroundTask(resolveDisplayRegexText(request), { source: import.meta.url, operation: "callback" });
        return thought;
    }).filter((thought) => String(thought.text || '').trim());
}

async function prepareAssistantMessageDisplay(message: TavernMessageRecord) {
    const messageRequest = messageDisplayProjectionSource(message).request;
    const thoughtRequests = messageThoughtDisplaySources(message).map((source) => source.request);
    const requests = [messageRequest, ...thoughtRequests].filter((request): request is DisplayRegexTextRequest => !!request);
    await Promise.all(requests.map((request) => (
        displayRegexCache.value[request.key] !== undefined
            ? Promise.resolve()
            : resolveDisplayRegexText(request)
    )));
}

function runtimeMessageDisplayRequest(): {
    request: TavernRuntimeDisplayRegexRequest | null;
    fallback: DisplayRegexProjection;
} {
    const text = String(runtimeText.value || '');
    const actionCheckEvents = getActionCheckEvents(runtimeActionCheckEvents.value);
    const fallback = { text: '', actionCheckEvents };
    if (!text) {return { request: null, fallback };}
    const markerPayload = injectActionCheckRegexMarkers(text, actionCheckEvents);
    const depth = 0;
    const characterOverride = String(roleLabel('assistant') || '').trim();
    const key = runtimeDisplayRegexCacheKey('message', {
        placement: 'aiOutput',
        text: markerPayload.text,
        depth,
        characterOverride,
        actionCheckSignature: actionCheckEventsCacheSignature(actionCheckEvents),
    });
    return {
        fallback,
        request: {
            key,
            text: markerPayload.text,
            placement: 'aiOutput',
            options: {
                isMarkdown: true,
                depth,
                characterOverride,
            },
            actionCheckEvents,
            actionCheckBoundaries: markerPayload.boundaries,
        },
    };
}

function runtimeThoughtDisplayRequests(): TavernRuntimeThoughtProjectionInput[] {
    const depth = 0;
    return thoughtBlocks(runtimeThoughts.value).map<TavernRuntimeThoughtProjectionInput>((thought, index) => {
        const text = String(thought.text || '');
        const slot = `runtime:reasoning:${index}`;
        if (!text) {
            return {
                slot,
                label: thought.label,
                fallbackText: text,
                request: null,
            };
        }
        const key = runtimeDisplayRegexCacheKey('reasoning', {
            placement: 'reasoning',
            text,
            depth,
            index,
            label: thought.label,
        });
        return {
            slot,
            label: thought.label,
            request: {
                key,
                text,
                placement: 'reasoning',
                options: {
                    isMarkdown: true,
                    depth,
                },
            },
        };
    });
}

function syncRuntimeDisplayProjectionRequests() {
    if (!isRunning.value || activeView.value !== 'chat' || chatFocus.value !== 'chat') {return;}
    const message = runtimeMessageDisplayRequest();
    runtimeDisplayProjectionController.setMessageInput(message.request, message.fallback);
    runtimeDisplayProjectionController.setThoughtInputs(runtimeThoughtDisplayRequests());
}

function displayRuntimeRenderProjection(): DisplayRegexProjection {
    return runtimeDisplayRenderProjection.value;
}

function displayRuntimeThoughtBlocks(): Array<{ label?: string; text?: string }> {
    return runtimeDisplayThoughtBlocks.value;
}

async function applyTavernSubstituteParams(items: TavernSubstituteParamsItem[]): Promise<TavernSubstituteParamsResult> {
    if (!items.length) {
        return { items: [], changedCount: 0 };
    }
    const response = await requestHost('xb-tavern:substitute-params', {
        payload: { items },
    });
    const result = (response.result || response) as Partial<TavernSubstituteParamsResult>;
    return {
        items: Array.isArray(result.items) ? result.items : [],
        changedCount: Number(result.changedCount) || 0,
    };
}

async function getNativeWorldbookRuntime(input: {
    context: XbTavernContext;
    currentUserMessage: string;
    trigger?: string;
    timedState?: unknown;
}): Promise<XbTavernNativeWorldInfoRuntime> {
    const response = await requestHost('xb-tavern:get-worldbook-runtime', {
        payload: {
            context: input.context,
            currentUserMessage: input.currentUserMessage,
            trigger: input.trigger,
            timedState: input.timedState,
        },
    });
    return (response.result || response) as XbTavernNativeWorldInfoRuntime;
}

const buildNativeChatPrompt: TavernBuildNativeChatPromptRuntime = async (input) => {
    const response = await requestHost('xb-tavern:build-native-chat-prompt', {
        payload: input,
    }, { signal: input.signal });
    return (response.result || response) as Awaited<ReturnType<TavernBuildNativeChatPromptRuntime>>;
};

async function getHostContext(input: {
    nativeCharacterId?: string;
    includeHistory?: boolean;
    includeWorldbooks?: boolean;
} = {}, options: { signal?: AbortSignal } = {}): Promise<Record<string, unknown>> {
    const response = await requestHost('xb-tavern:get-context', {
        payload: {
            nativeCharacterId: input.nativeCharacterId,
            includeHistory: input.includeHistory,
            includeWorldbooks: input.includeWorldbooks,
        },
    }, options);
    return (response.result || response) as Record<string, unknown>;
}

async function refreshPhoneContextSnapshot(sessionId: string): Promise<XbTavernContext> {
    const id = String(sessionId || '').trim();
    const session = sessions.value.find((item) => item.id === id)
        || (selectedSession.value?.id === id ? selectedSession.value : null)
        || await getTavernSession(id);
    if (!session) {throw new Error('当前私人消息会话不存在。');}
    const characterKey = sessionCharacterKey(session);
    if (!characterKey) {throw new Error('当前私人消息会话没有绑定角色。');}
    const nativeCharacterId = resolveCurrentNativeCharacterId(characterKey);
    const payload = await getHostContext({
        nativeCharacterId,
        includeHistory: false,
        includeWorldbooks: false,
    });
    const nextContext = preserveSessionAuthorNote(payload.context as XbTavernContext || {}, session);
    assertContextMatchesCharacterKey(nextContext, characterKey);
    return nextContext;
}

function currentContextCharacterKey() {
    return String(context.value.character?.characterKey || '').trim();
}

function sessionCharacterKey(session?: TavernSessionRecord | null): string {
    return String(session?.characterKey || session?.contextSnapshot?.character?.characterKey || '').trim();
}

function canApplyHostContext(nextContext: XbTavernContext = {}): boolean {
    const selectedKey = sessionCharacterKey(selectedSession.value);
    if (!String(selectedSessionId.value || '').trim() || !selectedKey) {return true;}
    return String(nextContext.character?.characterKey || '').trim() === selectedKey;
}

function assertContextMatchesCharacterKey(nextContext: XbTavernContext = {}, characterKey = ''): void {
    const expectedKey = String(characterKey || '').trim();
    if (!expectedKey) {return;}
    const actualKey = String(nextContext.character?.characterKey || '').trim();
    if (actualKey !== expectedKey) {
        throw new Error('刷新到的角色卡与当前会话不一致，请重新选择角色。');
    }
}

function currentContextCharacterReady() {
    return !!displayableTavernName(context.value.character?.name || '') && !!currentContextCharacterKey();
}

function hasAuthorNoteSnapshot(value: unknown): boolean {
    return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value as Record<string, unknown>).length > 0;
}

function preserveSessionAuthorNote(nextContext: XbTavernContext = {}, session?: TavernSessionRecord | null): XbTavernContext {
    const authorNote = session?.contextSnapshot?.authorNote;
    if (!hasAuthorNoteSnapshot(authorNote)) {return nextContext;}
    return {
        ...nextContext,
        authorNote: { ...(authorNote as Record<string, unknown>) },
    };
}

function applySessionSnapshotContext(session?: TavernSessionRecord | null): void {
    if (!session) {return;}
    context.value = preserveSessionAuthorNote(session.contextSnapshot || {}, session);
}

function clearSelectedSessionCharacterError(sessionId = selectedSessionId.value): void {
    if (String(sessionId || '').trim() !== String(selectedSessionId.value || '').trim()) {return;}
    selectedSessionCharacterError.value = '';
}

function setSelectedSessionCharacterError(error: unknown, sessionId = selectedSessionId.value): void {
    if (String(sessionId || '').trim() !== String(selectedSessionId.value || '').trim()) {return;}
    const errorText = describeError(error);
    selectedSessionCharacterError.value = errorText;
}

function buildSessionContextSnapshotBase(session: TavernSessionRecord): XbTavernContext {
    const snapshot = session.contextSnapshot || {};
    const snapshotCharacter = snapshot.character && typeof snapshot.character === 'object' && !Array.isArray(snapshot.character)
        ? snapshot.character
        : {};
    const characterKey = String(snapshotCharacter.characterKey || session.characterKey || '').trim();
    const name = String(snapshotCharacter.name || session.characterName || '').trim();
    if (!characterKey && !name) {return snapshot;}
    return {
        ...snapshot,
        character: {
            ...snapshotCharacter,
            characterKey,
            name,
        },
    };
}

function cancelAssistantChatContextMeterRefresh(options: { clear?: boolean } = {}): void {
    assistantChatContextRefreshSerial += 1;
    if (assistantChatContextRefreshTimer !== null) {
        window.clearTimeout(assistantChatContextRefreshTimer);
        assistantChatContextRefreshTimer = null;
    }
    assistantChatContextAbortController?.abort();
    assistantChatContextAbortController = null;
    assistantChatBudgetPending.value = false;
    if (options.clear) {
        assistantChatBudgetTokens.value = null;
    }
}

function refreshAssistantChatContextMeter(options: { immediate?: boolean } = {}): void {
    cancelAssistantChatContextMeterRefresh();
    const sessionId = String(selectedSessionId.value || '').trim();
    if (!sessionId) {
        assistantChatBudgetTokens.value = null;
        return;
    }
    const requestSerial = assistantChatContextRefreshSerial;
    const resolve = async () => {
        if (requestSerial !== assistantChatContextRefreshSerial || selectedSessionId.value !== sessionId) {return;}
        const controller = new AbortController();
        assistantChatContextAbortController = controller;
        assistantChatBudgetTokens.value = null;
        assistantChatBudgetPending.value = true;
        const session = selectedSession.value?.id === sessionId
            ? selectedSession.value
            : sessions.value.find((item) => item.id === sessionId);
        try {
            const tokens = await estimateTavernAssistantChatContext({
                sessionId,
                agentConfig: agentConfig.value,
                assistantPreset: activeAssistantPreset.value,
                contextSnapshot: session ? buildSessionContextSnapshotBase(session) : {},
                question: managerInputDraft.value.trim(),
                signal: controller.signal,
            });
            if (
                requestSerial !== assistantChatContextRefreshSerial
                || selectedSessionId.value !== sessionId
                || controller.signal.aborted
                || !Number.isFinite(tokens)
            ) {return;}
            assistantChatBudgetTokens.value = tokens;
        } catch (caughtError) {
            console.warn({ source: import.meta.url, operation: "resolve" }, caughtError);
        } finally {
            if (requestSerial === assistantChatContextRefreshSerial && assistantChatContextAbortController === controller) {
                assistantChatContextAbortController = null;
                assistantChatBudgetPending.value = false;
            }
        }
    };
    if (options.immediate) {
        observeBackgroundTask(resolve(), { source: import.meta.url, operation: "refreshAssistantChatContextMeter" });
        return;
    }
    assistantChatContextRefreshTimer = window.setTimeout(() => {
        assistantChatContextRefreshTimer = null;
        observeBackgroundTask(resolve(), { source: import.meta.url, operation: "callback" });
    }, 220);
}

function assistantChatContextMeterConfigSignature(value: unknown): string {
    try {
        return JSON.stringify(value || {}) || '';
    } catch {
        return '';
    }
}

async function saveCurrentAuthorNote(note: XbTavernAuthorNote): Promise<void> {
    const sessionId = String(selectedSessionId.value || '').trim();
    const session = selectedSession.value;
    if (!sessionId || !session) {
        throw new Error('当前没有可保存的会话。');
    }
    const normalized = normalizeXbTavernAuthorNote(note);
    const contextBase = buildSessionContextSnapshotBase(session);
    const nextContext: XbTavernContext = {
        ...contextBase,
        authorNote: normalized,
    };
    const updatedSession = await updateTavernSessionSnapshot(sessionId, {
        contextSnapshot: nextContext,
        characterKey: String(session.characterKey || nextContext.character?.characterKey || ''),
        characterName: String(nextContext.character?.name || session.characterName || ''),
    });
    if (updatedSession) {
        sessionController.updateSessionRecord(updatedSession);
    }
    if (selectedSessionId.value !== sessionId) {return;}
    context.value = nextContext;
}

async function syncSessionCharacterContext(options: { sessionId?: string; force?: boolean } = {}): Promise<XbTavernContext> {
    const targetSessionId = String(options.sessionId || selectedSessionId.value || '').trim();
    const session = sessions.value.find((item) => item.id === targetSessionId) || (targetSessionId === selectedSessionId.value ? selectedSession.value : null);
    if (!session) {return context.value;}
    const targetCharacterKey = String(session.characterKey || '').trim();
    if (!targetCharacterKey) {return context.value;}
    const alreadyHasTargetContext = currentContextCharacterReady() && currentContextCharacterKey() === targetCharacterKey;
    if (targetSessionId === String(selectedSessionId.value || '').trim()) {
        applySessionSnapshotContext(session);
    }
    const nativeCharacterId = resolveCurrentNativeCharacterId(targetCharacterKey);
    clearSelectedSessionCharacterError(targetSessionId);
    if (!options.force && alreadyHasTargetContext) {
        return context.value;
    }
    const syncSequence = ++sessionContextSyncSequence;
    const payload = await getHostContext({
        nativeCharacterId,
        includeHistory: false,
    });
    if (syncSequence !== sessionContextSyncSequence) {
        return context.value;
    }
    if (targetSessionId !== String(selectedSessionId.value || '').trim()) {
        return context.value;
    }
    const nextContext = preserveSessionAuthorNote(payload.context as XbTavernContext || context.value, session);
    assertContextMatchesCharacterKey(nextContext, targetCharacterKey);
    applyHostPayload({
        ...payload,
        context: nextContext,
    });
    const updatedSession = await updateTavernSessionSnapshot(targetSessionId, {
        contextSnapshot: nextContext,
        characterKey: String(nextContext.character?.characterKey || session.characterKey || ''),
        characterName: String(nextContext.character?.name || session.characterName || ''),
    });
    if (updatedSession) {
        sessionController.updateSessionRecord(updatedSession);
    }
    return nextContext;
}

async function syncSessionCharacterContextSafely(options: { sessionId?: string; force?: boolean } = {}): Promise<void> {
    const targetSessionId = String(options.sessionId || selectedSessionId.value || '').trim();
    try {
        await syncSessionCharacterContext(options);
    } catch (error) {
        setSelectedSessionCharacterError(error, targetSessionId);
    }
}

async function resolveRuntimeContextForSession(sessionId = selectedSessionId.value): Promise<XbTavernContext> {
    const targetSessionId = String(sessionId || '').trim();
    if (!targetSessionId) {return context.value;}
    try {
        return await syncSessionCharacterContext({ sessionId: targetSessionId, force: true });
    } catch (error) {
        setSelectedSessionCharacterError(error, targetSessionId);
        throw error;
    }
}

function installHostRequestHeadersProvider(payload: Record<string, unknown> = {}) {
    const fallbackHeaders = payload.hostRequestHeaders && typeof payload.hostRequestHeaders === 'object'
        ? payload.hostRequestHeaders as Record<string, unknown>
        : hostRequestHeaders.value;
    hostRequestHeaders.value = fallbackHeaders || {};
    setHostChatCompletionsRequestHeadersProvider(async () => {
        try {
            const result = await requestHost('xb-tavern:get-host-request-headers', {}, { timeoutMs: 5000 });
            return result.hostRequestHeaders && typeof result.hostRequestHeaders === 'object'
                ? result.hostRequestHeaders as Record<string, unknown>
                : hostRequestHeaders.value;
        } catch {
            return hostRequestHeaders.value;
        }
    });
}

function applyHostPayload(payload: Record<string, unknown>) {
    installHostRequestHeadersProvider(payload);
    if ('context' in payload) {
        const nextContext = payload.context as XbTavernContext || {};
        if (canApplyHostContext(nextContext)) {
            context.value = nextContext;
        }
    }
    if ('diagnostics' in payload) {
        diagnostics.value = payload.diagnostics as TavernDiagnostics || {};
    }
    const nextHostMainFontSizePx = 'hostMainFontSizePx' in payload
        ? normalizeHostPx(payload.hostMainFontSizePx, hostMainFontSizePx.value)
        : hostMainFontSizePx.value;
    hostMainFontSizePx.value = nextHostMainFontSizePx;
    hostProseLineHeightPx.value = 'hostProseLineHeightPx' in payload
        ? normalizeHostPx(payload.hostProseLineHeightPx, deriveHostProseLineHeightPx(nextHostMainFontSizePx))
        : deriveHostProseLineHeightPx(nextHostMainFontSizePx);
    if ('agentConfigLoadError' in payload) {
        agentConfigLoadError.value = String(payload.agentConfigLoadError || '');
    }
    if (payload.agentConfig && typeof payload.agentConfig === 'object') {
        agentConfig.value = payload.agentConfig as Record<string, unknown>;
        syncApiSettingsConfigFromAgentConfig();
    }
    if ('tavernDisplaySettings' in payload) {
        tavernDisplaySettings.value = normalizeTavernDisplaySettings(payload.tavernDisplaySettings);
    }
    if ('htmlRenderEnabled' in payload) {
        htmlRenderEnabled.value = payload.htmlRenderEnabled !== false;
    }
    if ('extensionBasePath' in payload) {
        observeBackgroundTask(materialSymbolFont.load(payload.extensionBasePath), { source: import.meta.url, operation: "applyHostPayload" });
    }
    applyHostChatPreset(payload);
    availableCharacters.value = payload.availableCharacters as TavernCharacterOption[] || availableCharacters.value;
    statusText.value = diagnostics.value.message || '';
    void finishPendingCharacterSession().catch((error) => {
        pendingCharacterError.value = error instanceof Error ? error.message : String(error || 'create_session_failed');
        clearPendingCharacterSession();
    });
    observeBackgroundTask(nextTick(renderApiSettingsPanel), { source: import.meta.url, operation: "applyHostPayload" });
}

function startPostReadyStartupTasksAfterInitialConfig() {
    if (!initialConfigApplied || postReadyStartupStarted) {return;}
    postReadyStartupStarted = true;
    observeBackgroundTask(runPostReadyStartupTasks(), { source: import.meta.url, operation: "startPostReadyStartupTasksAfterInitialConfig" });
}

function applyCharacterListPayload(payload: Record<string, unknown>) {
    const characters = payload.availableCharacters;
    if (Array.isArray(characters)) {
        availableCharacters.value = characters as TavernCharacterOption[];
    }
}

function hasCharacterPreviewDetails(character: TavernCharacterOption | null | undefined) {
    return !!character && !!(
        character.description
        || character.personality
        || character.scenario
        || character.firstMessage
        || character.mesExample
        || character.creatorNotes
        || character.characterDepthPrompt
        || character.alternateGreetings?.length
    );
}

function hostMessagePayload(data: TavernHostMessageData): Record<string, unknown> {
    return data.payload && typeof data.payload === 'object' ? data.payload : {};
}

function handleInlineImageProgressHostMessage(data: TavernHostMessageData) {
    if (data.type === TAVERN_INLINE_IMAGE_PROGRESS_EVENT) {
        window.dispatchEvent(new CustomEvent(TAVERN_INLINE_IMAGE_PROGRESS_EVENT, {
            detail: hostMessagePayload(data),
        }));
        return true;
    }
    return false;
}

function handleConfigHostMessage(data: TavernHostMessageData) {
    if (data.type === 'xb-tavern:config') {
        reportStartupProgress(88, 'applyHostPayload');
        applyHostPayload(hostMessagePayload(data));
        initialConfigApplied = true;
        startPostReadyStartupTasksAfterInitialConfig();
        return true;
    }
    if (data.type === 'xb-tavern:context') {
        applyHostPayload(hostMessagePayload(data));
        return true;
    }
    if (data.type === 'xb-tavern:agent-config') {
        const config = hostMessagePayload(data).agentConfig as Record<string, unknown>;
        agentConfig.value = config;
        agentConfigLoadError.value = '';
        syncApiSettingsConfigFromAgentConfig(true);
        return true;
    }
    if (data.type === 'xb-tavern:config-saved') {
        handleApiConfigSaved(hostMessagePayload(data));
        return true;
    }
    return false;
}

hostBridge.addMessageHandler((data) => drawContext.handleHostMessage(data));
hostBridge.addMessageHandler(handleInlineImageProgressHostMessage);
hostBridge.addMessageHandler(handleConfigHostMessage);

function clearCharacterSelection() {
    pendingCharacterError.value = '';
    selectedCharacterPreviewKey.value = '';
}

function openCharacterSelect() {
    clearCharacterSelection();
    openSettingsWorkspace('characters');
}

async function refreshCharacterList() {
    statusText.value = '正在读取角色列表';
    pendingCharacterError.value = '';
    try {
        const payload = await getHostContext({ includeHistory: false, includeWorldbooks: false });
        applyCharacterListPayload(payload);
        statusText.value = diagnostics.value.message || '';
    } catch (error) {
        pendingCharacterError.value = describeError(error);
    }
}

async function selectCharacterForPreview(characterKey: string) {
    const targetKey = String(characterKey || '').trim();
    if (!targetKey || pendingCharacterSessionKey.value) {return;}
    selectedCharacterPreviewKey.value = targetKey;
    const current = findCharacterByKey(targetKey);
    if (current && current.shallow !== true && hasCharacterPreviewDetails(current)) {return;}
    const sequence = ++characterPreviewRequestSequence;
    pendingCharacterPreviewKey.value = targetKey;
    pendingCharacterError.value = '';
    try {
        const nativeCharacterId = resolveCurrentNativeCharacterId(targetKey);
        const payload = await getHostContext({ nativeCharacterId, includeHistory: false, includeWorldbooks: false });
        if (sequence !== characterPreviewRequestSequence || selectedCharacterPreviewKey.value !== targetKey) {return;}
        applyCharacterListPayload(payload);
    } catch (error) {
        if (sequence !== characterPreviewRequestSequence || selectedCharacterPreviewKey.value !== targetKey) {return;}
        pendingCharacterError.value = error instanceof Error ? error.message : String(error || 'character_preview_failed');
    } finally {
        if (sequence === characterPreviewRequestSequence && pendingCharacterPreviewKey.value === targetKey) {
            pendingCharacterPreviewKey.value = '';
        }
    }
}

async function syncCharacterWorldbookState(characterKey = selectedCharacterPreviewKey.value) {
    const targetKey = String(characterKey || '').trim();
    if (!targetKey) {
        characterWorldbookState.value = null;
        characterWorldbookSelectionOpen.value = false;
        characterWorldbookSelectionOptions.value = [];
        return;
    }
    const sequence = ++characterWorldbookRequestSequence;
    try {
        const nativeCharacterId = resolveCurrentNativeCharacterId(targetKey);
        const result = await requestHost('xb-tavern:get-character-worldbook-state', {
            payload: { nativeCharacterId },
        });
        if (sequence !== characterWorldbookRequestSequence || String(selectedCharacterPreviewKey.value || '').trim() !== targetKey) {return;}
        characterWorldbookState.value = (result.result || result) as unknown as TavernCharacterWorldbookState;
        characterWorldbookStatus.value = '';
    } catch (error) {
        if (sequence !== characterWorldbookRequestSequence || String(selectedCharacterPreviewKey.value || '').trim() !== targetKey) {return;}
        characterWorldbookStatus.value = describeError(error);
    }
}

async function openSelectedCharacterWorldbook() {
    const targetKey = String(selectedCharacterPreviewKey.value || '').trim();
    if (!targetKey || characterWorldbookBusy.value) {return;}
    characterWorldbookBusy.value = true;
    characterWorldbookStatus.value = '';
    try {
        const nativeCharacterId = resolveCurrentNativeCharacterId(targetKey);
        let result = await requestHost('xb-tavern:activate-character-worldbook', {
            payload: { nativeCharacterId },
        });
        let payload = (result.result || result) as TavernCharacterWorldbookActionResult;
        if (payload.action === 'needs_import_confirmation') {
            const name = String(payload.name || '').trim();
            const state = payload.state as TavernCharacterWorldbookState | undefined;
            if (state) {characterWorldbookState.value = state;}
            const shouldOverwrite = name && await confirmTavernDialog({
                title: '覆盖世界书',
                message: `世界书「${name}」已存在，导入角色内嵌世界书会覆盖它。继续？`,
                confirmText: '继续覆盖',
                tone: 'warning',
            });
            if (!shouldOverwrite) {
                return;
            }
            result = await requestHost('xb-tavern:activate-character-worldbook', {
                payload: { nativeCharacterId, confirmed: true },
            });
            payload = (result.result || result) as TavernCharacterWorldbookActionResult;
        }
        const action = String(payload.action || '');
        if (action === 'selected' || action === 'imported') {
            const state = payload.state as TavernCharacterWorldbookState | undefined;
            if (state) {characterWorldbookState.value = state;}
            if (action === 'imported') {
                postToHost('xb-tavern:refresh-context', { nativeCharacterId, includeHistory: false });
            }
            openWorldbookWorkspace(String(payload.name || ''));
            return;
        }
        if (action === 'needs_selection') {
            characterWorldbookSelectionOptions.value = normalizeTextList(payload.worldbookOptions);
            characterWorldbookSelectionOpen.value = true;
            const state = payload.state as TavernCharacterWorldbookState | undefined;
            if (state) {characterWorldbookState.value = state;}
            return;
        }
        await syncCharacterWorldbookState(targetKey);
    } catch (error) {
        characterWorldbookStatus.value = describeError(error);
    } finally {
        characterWorldbookBusy.value = false;
    }
}

function closeCharacterWorldbookSelection() {
    characterWorldbookSelectionOpen.value = false;
}

async function bindSelectedCharacterWorldbook(name: string) {
    const targetKey = String(selectedCharacterPreviewKey.value || '').trim();
    const targetName = String(name || '').trim();
    if (!targetKey || !targetName || characterWorldbookBusy.value) {return;}
    characterWorldbookBusy.value = true;
    characterWorldbookStatus.value = '';
    try {
        const nativeCharacterId = resolveCurrentNativeCharacterId(targetKey);
        const result = await requestHost('xb-tavern:bind-character-worldbook', {
            payload: { nativeCharacterId, name: targetName },
        });
        characterWorldbookState.value = (result.result || result) as unknown as TavernCharacterWorldbookState;
        characterWorldbookSelectionOpen.value = false;
        postToHost('xb-tavern:refresh-context', { nativeCharacterId, includeHistory: false });
        openWorldbookWorkspace(targetName);
    } catch (error) {
        characterWorldbookStatus.value = describeError(error);
    } finally {
        characterWorldbookBusy.value = false;
    }
}

function createCharacterArchiveId(): string {
    return `archive-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function updateCharacterArchiveSyncState(patch: Partial<TavernCharacterArchiveProgress>) {
    const current = characterArchiveSyncState.value;
    const nextPercent = 'percent' in patch
        ? Math.max(Number(current.percent) || 0, Math.max(0, Math.min(100, Number(patch.percent) || 0)))
        : current.percent;
    characterArchiveSyncState.value = {
        ...current,
        ...patch,
        percent: nextPercent,
    };
}

function startCharacterArchiveSync(mode: 'backup' | 'restore') {
    characterArchiveSyncState.value = {
        ...createIdleCharacterArchiveSyncState(),
        busy: true,
        mode,
        phase: mode === 'backup' ? '扫描角色档案' : '读取备份清单',
        message: mode === 'backup' ? '正在扫描当前角色卡的本地会话档案。' : '正在读取酒馆服务器备份清单。',
    };
}

function clearCharacterArchiveSyncState() {
    if (characterArchiveSyncState.value.busy) {return;}
    characterArchiveSyncState.value = createIdleCharacterArchiveSyncState();
}

function isMissingCharacterArchiveBackupError(error: unknown): boolean {
    const message = describeError(error);
    return message === 'archive_manifest_missing'
        || /^archive_download_failed_http_404\b/.test(message);
}

function describeCharacterArchiveSyncError(error: unknown): string {
    const message = describeError(error);
    if (message === 'archive_manifest_missing' || /^archive_download_failed_http_404\b/.test(message)) {
        return '这张角色卡还没有酒馆服务器备份。请先备份后再恢复。';
    }
    if (message === 'archive_manifest_invalid') {
        return '酒馆服务器上的备份清单不是有效 JSON，无法恢复。';
    }
    if (message === 'archive_manifest_mismatch' || message === 'archive_character_mismatch') {
        return '酒馆服务器上的备份清单不属于当前角色卡，已停止恢复。';
    }
    return message;
}

function failCharacterArchiveSync(error: unknown) {
    const missingBackup = isMissingCharacterArchiveBackupError(error);
    const current = characterArchiveSyncState.value;
    characterArchiveSyncState.value = {
        ...current,
        busy: false,
        phase: missingBackup ? '未找到备份' : '失败',
        percent: missingBackup ? 0 : current.percent,
        partIndex: missingBackup ? 0 : current.partIndex,
        partCount: missingBackup ? 0 : current.partCount,
        loadedBytes: missingBackup ? 0 : current.loadedBytes,
        totalBytes: missingBackup ? 0 : current.totalBytes,
        error: describeCharacterArchiveSyncError(error),
        message: missingBackup ? '当前角色卡暂无服务器备份。' : '操作失败。',
    };
}

async function getTavernArchiveRequestHeaders(): Promise<Record<string, unknown>> {
    try {
        const result = await requestHost('xb-tavern:get-host-request-headers', {}, { timeoutMs: 5000 });
        return result.hostRequestHeaders && typeof result.hostRequestHeaders === 'object'
            ? result.hostRequestHeaders as Record<string, unknown>
            : hostRequestHeaders.value;
    } catch {
        return hostRequestHeaders.value;
    }
}

function summarizeArchiveCounts(counts = createEmptyTavernCharacterArchiveCounts()): string {
    return [
        `${counts.sessions} 个会话`,
        `${counts.messages} 条消息`,
        `${counts.memoryFiles} 份记忆`,
        `${counts.stateDocuments} 份地图/图鉴`,
        `${Number(counts.communications) || 0} 条通讯数据`,
        `${Number(counts.economy) || 0} 条经济数据`,
        `${Number(counts.tasks) || 0} 条任务数据`,
        `${Number(counts.shop) || 0} 条商店数据`,
        `${Number(counts.bank) || 0} 条银行数据`,
    ].join('，');
}

async function backupSelectedCharacterArchive() {
    if (characterArchiveSyncState.value.busy) {return;}
    if (managerBusy.value || isManagerAssistantRunning.value) {
        showTavernToast('档案正在维护，完成后再备份角色档案。', { tone: 'warning', durationMs: 3000 });
        return;
    }
    if (phoneContext.messages.isSending.value) {
        warnPhoneWorkInProgress('手机消息正在等待回复，稍后再备份角色档案。');
        return;
    }
    const character = selectedCharacterPreview.value;
    const characterKey = String(character?.characterKey || '').trim();
    if (!character || !characterKey) {return;}
    startCharacterArchiveSync('backup');
    try {
        const archiveId = createCharacterArchiveId();
        const characterHash = await buildTavernCharacterArchiveCharacterHash(characterKey);
        updateCharacterArchiveSyncState({
            phase: '扫描角色档案',
            percent: 5,
            message: `正在扫描「${character.name}」的本地档案。`,
        });
        let uploadedBytes = 0;
        const estimateUploadPercent = (partIndex: number, partLoadedBytes = 0, partTotalBytes = 1): number => {
            const currentPartProgress = Math.max(0, Math.min(1, partLoadedBytes / Math.max(partTotalBytes, 1)));
            const optimisticPartCount = Math.max(partIndex + 1, 2);
            return 55 + Math.min(39, Math.round((((partIndex - 1) + currentPartProgress) / optimisticPartCount) * 39));
        };
        const writer = new TavernCharacterArchiveWriter({
            archiveId,
            filenameForPart: (index) => buildTavernCharacterArchivePartFilename(characterHash, archiveId, index),
            uploadPart: async (part) => {
                updateCharacterArchiveSyncState({
                    phase: '上传分卷',
                    partIndex: part.index,
                    loadedBytes: uploadedBytes,
                    totalBytes: uploadedBytes + part.bytes.length,
                    message: `正在上传分卷 ${part.index}。`,
                    percent: estimateUploadPercent(part.index, 0, part.bytes.length),
                });
                await uploadTavernCharacterArchiveFile(part.filename, part.bytes, {
                    headersProvider: getTavernArchiveRequestHeaders,
                    onProgress: (progress) => {
                        updateCharacterArchiveSyncState({
                            phase: '上传分卷',
                            partIndex: part.index,
                            loadedBytes: uploadedBytes + progress.loadedBytes,
                            totalBytes: uploadedBytes + (progress.totalBytes || part.bytes.length),
                            percent: estimateUploadPercent(part.index, progress.loadedBytes, progress.totalBytes || part.bytes.length),
                            message: `正在上传分卷 ${part.index}。`,
                        });
                    },
                });
                uploadedBytes += part.bytes.length;
            },
            onPartFlushed: (part) => {
                updateCharacterArchiveSyncState({
                    partIndex: part.index,
                    partCount: part.index,
                    loadedBytes: uploadedBytes,
                    totalBytes: uploadedBytes,
                    message: `分卷 ${part.index} 已上传。`,
                });
            },
        });
        const summary = await exportTavernCharacterArchive({
            archiveId,
            character: {
                characterKey,
                name: String(character.name || ''),
                avatar: String(character.avatar || ''),
                nativeCharacterId: String(character.nativeCharacterId || ''),
            },
            writer,
            onProgress: (progress) => {
                const sessionRatio = progress.sessionCount
                    ? progress.sessionIndex / Math.max(progress.sessionCount, 1)
                    : 1;
                updateCharacterArchiveSyncState({
                    phase: progress.phase === 'scan' ? '扫描角色档案' : '导出并分卷',
                    percent: progress.phase === 'scan' ? 10 : 10 + Math.round(sessionRatio * 45),
                    message: progress.table
                        ? `正在导出 ${progress.table}。`
                        : '正在扫描当前角色卡会话。',
                });
            },
        });
        const writerResult = await writer.close();
        const manifest: TavernCharacterArchiveManifest = {
            version: CURRENT_TAVERN_CHARACTER_ARCHIVE_VERSION,
            archiveId,
            complete: true,
            exportedAt: summary.exportedAt,
            character: summary.character,
            counts: summary.counts,
            parts: writerResult.parts,
        };
        updateCharacterArchiveSyncState({
            phase: '写入备份清单',
            percent: 96,
            partCount: manifest.parts.length,
            loadedBytes: uploadedBytes,
            totalBytes: uploadedBytes,
            message: '正在写入备份清单。',
        });
        await uploadTavernCharacterArchiveManifest(manifest, characterHash, {
            headersProvider: getTavernArchiveRequestHeaders,
        });
        updateCharacterArchiveSyncState({
            busy: false,
            phase: '完成',
            percent: 100,
            message: `已备份：${summarizeArchiveCounts(summary.counts)}。`,
            error: '',
            result: {
                counts: summary.counts,
                exportedAt: summary.exportedAt,
                size: manifest.parts.reduce((total, part) => total + part.compressedBytes, 0),
            },
        });
    } catch (error) {
        failCharacterArchiveSync(error);
    }
}

async function restoreSelectedCharacterArchive() {
    if (characterArchiveSyncState.value.busy) {return;}
    if (managerBusy.value || isManagerAssistantRunning.value) {
        showTavernToast('档案正在维护，完成后再恢复角色档案。', { tone: 'warning', durationMs: 3000 });
        return;
    }
    if (phoneContext.messages.isSending.value) {
        warnPhoneWorkInProgress('手机消息正在等待回复，稍后再恢复角色档案。');
        return;
    }
    const character = selectedCharacterPreview.value;
    const characterKey = String(character?.characterKey || '').trim();
    if (!character || !characterKey) {return;}
    startCharacterArchiveSync('restore');
    try {
        const characterHash = await buildTavernCharacterArchiveCharacterHash(characterKey);
        const manifest = await downloadTavernCharacterArchiveManifest(characterHash, {
            headersProvider: getTavernArchiveRequestHeaders,
            onProgress: (progress) => {
                updateCharacterArchiveSyncState({
                    phase: '读取备份清单',
                    percent: 10,
                    loadedBytes: progress.loadedBytes,
                    totalBytes: progress.totalBytes,
                    message: '正在读取备份清单。',
                });
            },
        });
        if (
            manifest.complete !== true
            || manifest.version !== CURRENT_TAVERN_CHARACTER_ARCHIVE_VERSION
            || String(manifest.character?.characterKey || '').trim() !== characterKey
        ) {
            throw new Error('archive_manifest_mismatch');
        }
        const confirmed = await confirmTavernDialog({
            title: '确认恢复会话档案',
            message: `将从酒馆服务器恢复「${character.name}」的会话档案，并覆盖当前本地档案。其他角色不会受影响。`,
            confirmText: '覆盖恢复',
            cancelText: '取消',
            tone: 'warning',
        });
        if (!confirmed) {
            characterArchiveSyncState.value = {
                ...createIdleCharacterArchiveSyncState(),
                mode: 'restore',
                message: '已取消恢复，本地档案未修改。',
            };
            return;
        }
        const totalCompressedBytes = manifest.parts.reduce((total, part) => total + part.compressedBytes, 0);
        let downloadedBytes = 0;
        let verifiedParts = 0;
        async function* readRestoreRecordBatches(): AsyncIterable<TavernCharacterArchiveRecord[]> {
            for (const part of manifest.parts) {
                updateCharacterArchiveSyncState({
                    phase: '下载分卷',
                    partIndex: part.index,
                    partCount: manifest.parts.length,
                    loadedBytes: downloadedBytes,
                    totalBytes: totalCompressedBytes,
                    percent: 10,
                    message: `正在下载分卷 ${part.index} / ${manifest.parts.length}。`,
                });
                const compressed = await downloadTavernCharacterArchiveFile(part.filename, {
                    headersProvider: getTavernArchiveRequestHeaders,
                    onProgress: (progress) => {
                        updateCharacterArchiveSyncState({
                            phase: '下载分卷',
                            partIndex: part.index,
                            partCount: manifest.parts.length,
                            loadedBytes: downloadedBytes + progress.loadedBytes,
                            totalBytes: totalCompressedBytes || progress.totalBytes,
                            percent: 10 + Math.round(((downloadedBytes + progress.loadedBytes) / Math.max(totalCompressedBytes || progress.totalBytes || 1, 1)) * 35),
                            message: `正在下载分卷 ${part.index} / ${manifest.parts.length}。`,
                        });
                    },
                });
                downloadedBytes += compressed.length;
                updateCharacterArchiveSyncState({
                    phase: '解压校验',
                    percent: 45 + Math.round((verifiedParts / Math.max(manifest.parts.length, 1)) * 20),
                    loadedBytes: downloadedBytes,
                    totalBytes: totalCompressedBytes,
                    message: `正在校验分卷 ${part.index}。`,
                });
                const digest = await sha256Hex(compressed);
                if (digest !== part.sha256) {
                    throw new Error(`archive_part_sha256_mismatch:${part.filename}`);
                }
                const raw = await ungzipTavernArchiveBytes(compressed);
                verifiedParts += 1;
                updateCharacterArchiveSyncState({
                    phase: '写入临时恢复区',
                    percent: 65,
                    message: `正在写入临时恢复区：分卷 ${part.index}。`,
                });
                for (const batch of parseTavernCharacterArchiveJsonlBatches(raw, 500)) {
                    yield batch;
                }
            }
        }
        const restoreSummary = await restoreTavernCharacterArchiveFromRecords({
            manifest,
            characterKey,
            recordBatches: readRestoreRecordBatches(),
            onProgress: (progress) => {
                updateCharacterArchiveSyncState({
                    phase: progress.phase === 'promote' ? '切换为正式档案' : '写入临时恢复区',
                    percent: progress.phase === 'promote' ? 95 : 65 + Math.min(20, Math.round((progress.rowCount / Math.max(1, manifest.parts.reduce((total, part) => total + part.rowCount, 0))) * 20)),
                    message: progress.phase === 'promote'
                        ? '正在切换为正式档案。'
                        : `正在写入 ${progress.table || '档案'}。`,
                });
            },
        });
        updateCharacterArchiveSyncState({
            phase: '刷新界面',
            percent: 98,
            message: '正在刷新角色卡会话列表。',
        });
        await refreshSessions();
        updateCharacterArchiveSyncState({
            busy: false,
            phase: '完成',
            percent: 100,
            message: `已恢复：${summarizeArchiveCounts(restoreSummary.counts)}。`,
            error: '',
            result: {
                counts: restoreSummary.counts,
                exportedAt: manifest.exportedAt,
                size: totalCompressedBytes,
            },
        });
    } catch (error) {
        failCharacterArchiveSync(error);
    }
}

function selectCharacterGreeting(index: number) {
    const options = selectedCharacterGreetingOptions.value;
    if (!options.length) {
        selectedCharacterGreetingIndex.value = 0;
        return;
    }
    selectedCharacterGreetingIndex.value = Math.max(0, Math.min(options.length - 1, Number(index) || 0));
}

function moveCharacterPreview(delta: number) {
    const cards = visibleCharacterCards.value;
    if (!cards.length || pendingCharacterSessionKey.value) {return;}
    const currentKey = String(selectedCharacterPreview.value?.characterKey || selectedCharacterPreviewKey.value || '').trim();
    if (!currentKey) {
        selectedCharacterPreviewKey.value = cards[delta < 0 ? cards.length - 1 : 0]?.characterKey || '';
        return;
    }
    const currentIndex = Math.max(0, cards.findIndex((character) => character.characterKey === currentKey));
    const nextIndex = Math.min(cards.length - 1, Math.max(0, currentIndex + delta));
    selectedCharacterPreviewKey.value = cards[nextIndex]?.characterKey || '';
}

function selectFirstVisibleCharacter() {
    selectedCharacterPreviewKey.value = visibleCharacterCards.value[0]?.characterKey || '';
}

function selectLastVisibleCharacter() {
    selectedCharacterPreviewKey.value = visibleCharacterCards.value.at(-1)?.characterKey || '';
}

function loadMoreCharacters() {
    characterVisibleLimit.value += CHARACTER_ARCHIVE_BATCH_SIZE;
}

async function enterSelectedCharacter() {
    const targetKey = String(selectedCharacterPreview.value?.characterKey || selectedCharacterPreviewKey.value || '').trim();
    if (!targetKey || pendingCharacterSessionKey.value) {return;}
    await selectCharacterAndCreateSession(targetKey);
}

function clearLoadedSessionMessageWindow() {
    sessionController.clearLoadedSessionMessageWindow();
}

async function loadSelectedSessionMessageWindow(options: { reset?: boolean; sessionId?: string } = {}) {
    await sessionController.loadSelectedSessionMessageWindow(options);
}

function upsertLoadedSessionMessage(message: TavernMessageRecord) {
    sessionController.upsertLoadedSessionMessage(message);
}

function pruneLoadedSessionMessagesFromOrder(sessionId = '', fromOrder = Number.POSITIVE_INFINITY): number {
    return sessionController.pruneLoadedSessionMessagesFromOrder(sessionId, fromOrder);
}

function compactLoadedSessionMessageWindow(reservedTailSlots = 0): number {
    return sessionController.compactLoadedSessionMessageWindow(reservedTailSlots);
}

function touchSessionLocally(sessionId: string, updatedAt = Date.now()) {
    sessionController.touchSessionLocally(sessionId, updatedAt);
}

async function refreshSessions() {
    await sessionController.refreshSessions();
}

async function refreshSessionRecord(sessionId = '') {
    const id = String(sessionId || '').trim();
    if (!id) {return null;}
    const session = await getTavernSession(id);
    if (session) {
        sessionController.updateSessionRecord(session);
    }
    return session;
}

async function saveSessionContract(nextContract: Partial<TavernSessionContract> = {}) {
    const sessionId = String(selectedSessionId.value || '').trim();
    if (!sessionId) {return null;}
    const updated = await updateTavernSessionState(sessionId, {
        contract: normalizeTavernSessionContract({
            ...sessionContract.value,
            ...nextContract,
        }),
    });
    if (!updated) {return null;}
    sessionController.updateSessionRecord(updated);
    return updated;
}

async function refreshAssistantChat(
    sessionId = selectedSessionId.value,
    options: { limit?: number; preserveDetachedWindow?: boolean } = {},
) {
    const id = String(sessionId || '').trim();
    if (!id) {
        if (!selectedSessionId.value) {
            managerChatItems.value = [];
            managerChatHasMore.value = false;
            managerChatHasNewer.value = false;
        }
        refreshAssistantChatContextMeter({ immediate: true });
        return;
    }
    if (id !== selectedSessionId.value) {return;}
    const requestSerial = ++assistantChatRefreshSerial;
    if (options.preserveDetachedWindow && managerChatHasNewer.value) {
        refreshAssistantChatContextMeter({ immediate: true });
        return;
    }
    const page = await loadTavernAssistantChatUnitPage(id, {
        limit: Math.max(1, Number(options.limit) || TAVERN_ASSISTANT_CHAT_INITIAL_UNIT_LIMIT),
    });
    if (requestSerial !== assistantChatRefreshSerial || id !== selectedSessionId.value) {return;}
    if (options.preserveDetachedWindow && managerChatHasNewer.value) {
        refreshAssistantChatContextMeter({ immediate: true });
        return;
    }
    managerChatItems.value = page.items;
    managerChatHasMore.value = page.hasMore;
    managerChatHasNewer.value = false;
    refreshAssistantChatContextMeter({ immediate: true });
}

function appendAssistantChatMessageProjection(message: TavernAssistantChatMessageRecord) {
    const [unit] = projectTavernAssistantChatUnits([message]);
    if (!unit || unit.kind !== 'message') {return;}
    const nextItems = [...managerChatItems.value.filter((item) => item.key !== unit.key), unit]
        .sort((left, right) => left.startOrder - right.startOrder);
    if (nextItems.length > TAVERN_ASSISTANT_CHAT_VISIBLE_UNIT_LIMIT) {
        managerChatItems.value = nextItems.slice(-TAVERN_ASSISTANT_CHAT_VISIBLE_UNIT_LIMIT);
        managerChatHasMore.value = true;
        managerChatHasNewer.value = false;
        return;
    }
    managerChatItems.value = nextItems;
}

function removeAssistantChatMessageProjections(orders: number[] = []) {
    const removedOrders = new Set(orders
        .map((order) => Math.floor(Number(order)))
        .filter((order) => Number.isInteger(order) && order >= 0));
    if (!removedOrders.size) {return;}
    const removedOrderList = [...removedOrders];
    managerChatItems.value = managerChatItems.value.filter((item) => (
        !removedOrderList.some((order) => order >= item.startOrder && order <= item.endOrder)
    ));
}

function replaceAssistantChatProjectionSuffix(message: TavernAssistantChatMessageRecord) {
    managerChatItems.value = managerChatItems.value.filter((item) => item.endOrder < message.order);
    appendAssistantChatMessageProjection(message);
}

function refreshAssistantChatProjectionNonFatal(sessionId: string, context: string) {
    void refreshAssistantChat(sessionId).catch((error) => {
        console.warn(`[小白酒馆] ${context}，助手聊天投影刷新失败`, error);
    });
}

function clearManagerWorkspaceProjections() {
    managerRuns.value = [];
    memoryFiles.value = [];
    memoryIndexState.value = null;
    invalidateMemoryFileRecordLoad();
    mapStateDocuments.value = [];
    activeMapDocId.value = 'main';
    mapStateDocument.value = null;
    mapStatePatches.value = [];
    mapStatePatchCount.value = 0;
    mapStateTimelineAvailable.value = false;
    atlasStateDocument.value = null;
    atlasLatestPatchSummary.value = '';
    atlasActiveLocationKey.value = '';
    statusStateDocument.value = null;
    statusFieldDeltas.value = {};
    selectedMemoryFilePath.value = '';
}

async function refreshManagerRunHistory(sessionId = selectedSessionId.value) {
    await managerRunSync.hydrate(sessionId);
}

async function refreshMemoryProjection(sessionId = selectedSessionId.value) {
    const id = String(sessionId || '').trim();
    const requestSerial = ++memoryProjectionRefreshSerial;
    if (!id) {
        memoryFiles.value = [];
        memoryIndexState.value = null;
        invalidateMemoryFileRecordLoad();
        selectedMemoryFilePath.value = '';
        return;
    }
    const rawIndex = await getTavernMemoryIndex(id);
    const index = rawIndex && rawIndex.status === 'ready' && Array.isArray(rawIndex.files)
        ? rawIndex
        : await rebuildTavernMemoryDerivedIndex(id);
    if (requestSerial !== memoryProjectionRefreshSerial || id !== selectedSessionId.value) {return;}
    memoryFiles.value = Array.isArray(index.files) ? index.files.map((file) => ({
        path: String(file.path || ''),
        status: file.status === 'stale' ? 'stale' : 'active',
        createdAt: Number(file.createdAt) || Number(file.updatedAt) || 0,
        updatedAt: Number(file.updatedAt) || 0,
        source: String(file.source || ''),
        staleFromOrder: Number.isFinite(Number(file.staleFromOrder)) ? Number(file.staleFromOrder) : undefined,
        contentLength: Math.max(0, Number(file.contentLength) || 0),
        title: String(file.title || ''),
        preview: String(file.preview || ''),
    })) : [];
    memoryIndexState.value = { status: index.status, error: index.error };
    if (!memoryFiles.value.some((file) => file.path === selectedMemoryFilePath.value)) {
        if (memoryEditorDirty.value && selectedMemoryFilePath.value) {
            memoryEditorStatus.value = '当前档案已变化，草稿仍保留';
            return;
        }
        selectedMemoryFilePath.value = memoryFiles.value[0]?.path || '';
    }
}

async function refreshMapProjection(sessionId = selectedSessionId.value) {
    const id = String(sessionId || '').trim();
    const requestSerial = ++mapProjectionRefreshSerial;
    if (!id) {
        mapStateDocuments.value = [];
        activeMapDocId.value = 'main';
        mapStateDocument.value = null;
        mapStatePatches.value = [];
        mapStatePatchCount.value = 0;
        mapStateTimelineAvailable.value = false;
        return;
    }
    const mapState = await getTavernMapStateForSession(id);
    if (requestSerial !== mapProjectionRefreshSerial || id !== selectedSessionId.value) {return;}
    mapStateDocuments.value = mapState.documents;
    activeMapDocId.value = mapState.activeDocId;
    mapStateDocument.value = mapState.activeDocument;
    mapStatePatches.value = mapState.activePatches;
    mapStatePatchCount.value = mapState.activePatchCount;
    mapStateTimelineAvailable.value = mapState.activeTimelineAvailable;
}

async function loadMapTimelinePatches(sessionId = '', docId = '') {
    const sourceSessionId = String(sessionId || '').trim();
    const id = String(docId || '').trim();
    if (!sourceSessionId || !id) {return [];}
    return await listTavernStructuredStatePatches({
        sessionId: sourceSessionId,
        docType: 'tavern.map',
        docId: id,
        limit: TAVERN_MAP_TIMELINE_PATCH_LIMIT,
    });
}

async function refreshAtlasProjection(sessionId = selectedSessionId.value) {
    const id = String(sessionId || '').trim();
    const requestSerial = ++atlasProjectionRefreshSerial;
    if (!id) {
        atlasStateDocument.value = null;
        atlasLatestPatchSummary.value = '';
        atlasActiveLocationKey.value = '';
        return;
    }
    const atlasState = await getTavernAtlasStateForSession(id);
    if (requestSerial !== atlasProjectionRefreshSerial || id !== selectedSessionId.value) {return;}
    atlasStateDocument.value = atlasState.document;
    atlasLatestPatchSummary.value = atlasState.latestPatchSummary;
    atlasActiveLocationKey.value = atlasState.activeLocationKey;
}

async function refreshStatusProjection(sessionId = selectedSessionId.value) {
    const id = String(sessionId || '').trim();
    const requestSerial = ++statusProjectionRefreshSerial;
    if (!id) {
        statusStateDocument.value = null;
        statusFieldDeltas.value = {};
        return;
    }
    const statusState = await getTavernStatusProjectionForSession(id);
    if (requestSerial !== statusProjectionRefreshSerial || id !== selectedSessionId.value) {return;}
    statusStateDocument.value = statusState.document;
    statusFieldDeltas.value = statusState.fieldDeltas;
}

async function refreshAllManagerDomainProjections(sessionId = selectedSessionId.value) {
    await Promise.all([
        refreshMemoryProjection(sessionId),
        refreshMapProjection(sessionId),
        refreshAtlasProjection(sessionId),
        refreshStatusProjection(sessionId),
    ]);
}

async function refreshSettledManagerDomains(sessionId: string, changes: {
    id?: string;
    changedFiles?: string[];
    changedStates?: string[];
    status?: string;
}) {
    if (sessionId !== selectedSessionId.value) {return;}
    if (changes.status && changes.status !== 'completed') {
        await refreshAllManagerDomainProjections(sessionId);
        return;
    }
    const changedStates = (changes.changedStates || []).map((value) => String(value || ''));
    const refreshes: Promise<unknown>[] = [];
    if ((changes.changedFiles || []).length) {refreshes.push(refreshMemoryProjection(sessionId));}
    if (changedStates.some((key) => key.startsWith('tavern.map/'))) {refreshes.push(refreshMapProjection(sessionId));}
    if (changedStates.some((key) => key.startsWith('tavern.atlas/'))) {refreshes.push(refreshAtlasProjection(sessionId));}
    if (changedStates.some((key) => key.startsWith('tavern.status/'))) {refreshes.push(refreshStatusProjection(sessionId));}
    await Promise.all(refreshes);
    if (
        changes.status !== 'completed'
        || !changes.id
        || sessionId !== selectedSessionId.value
        || isAcceptedRollbackInProgress(sessionId)
    ) {return;}
    const [currentRun, taskVersions] = await Promise.all([
        getTavernManagerRun(changes.id),
        listTavernTaskVersionsByActionPrefix(sessionId, `${changes.id}:`),
    ]);
    if (
        currentRun?.status !== 'completed'
        || sessionId !== selectedSessionId.value
        || isAcceptedRollbackInProgress(sessionId)
    ) {return;}
    const latestByTask = new Map(taskVersions.map((task) => [task.taskId, task]));
    const [currentTasks, finalRun] = await Promise.all([
        Promise.all([...latestByTask.keys()].map((taskId) => getCurrentTavernTask(sessionId, taskId))),
        getTavernManagerRun(changes.id),
    ]);
    const committedTasks = currentTasks.filter((task): task is TavernTaskVersionRecord => {
        if (!task) {return false;}
        const committed = latestByTask.get(task.taskId);
        return !!committed
            && task.status === 'completed'
            && task.versionId === committed.versionId
            && task.actionId === committed.actionId;
    });
    if (
        finalRun?.status === 'completed'
        && sessionId === selectedSessionId.value
        && !isAcceptedRollbackInProgress(sessionId)
    ) {
        handleTaskActionsCommitted(sessionId, committedTasks);
    }
}

function resumeSelectedSessionManagers(sessionId: string) {
    resumeQueuedAcceptedTurnManagers({
        sessionId,
        agentConfig: agentConfig.value,
        assistantPreset: activeAssistantPreset.value,
        sessionContract: sessionContract.value,
        onManagerRunSaved: handleManagerRunSaved,
        onManagerProgress: handleManagerProgress,
    });
}

const managerRunSync = useTavernManagerRunSync({
    selectedSessionId,
    managerRuns,
    managerStatusClock,
    refreshSettledDomains: refreshSettledManagerDomains,
    kickWorker: resumeSelectedSessionManagers,
    onTerminalRefreshFailure: (run, error) => {
        console.warn('[小白酒馆] manager 终态领域刷新重试失败', run.id, error);
        if (run.sessionId === selectedSessionId.value) {
            showTavernToast('后台工作已结束，但页面状态刷新失败；重新进入会话会重新读取。', {
                tone: 'warning',
                durationMs: 6500,
            });
        }
    },
});

async function hydrateSessionWorkspace(sessionId = selectedSessionId.value) {
    reportStartupProgress(95, 'hydrateSessionWorkspace');
    const id = String(sessionId || '').trim();
    if (!id) {
        clearManagerWorkspaceProjections();
        await refreshAssistantChat('');
        return;
    }
    await ensureTavernMemoryDefaultsInitialized(id, {
        characterName: String(selectedSession.value?.characterName || effectiveContext.value.character?.name || ''),
    });
    await Promise.all([
        refreshManagerRunHistory(id),
        refreshAllManagerDomainProjections(id),
        refreshAssistantChat(id),
    ]);
    if (id === selectedSessionId.value) {resumeSelectedSessionManagers(id);}
}

function resetSessionPreviewState() {
    simulateRequestSequence += 1;
    chatRunController.resetChatRunPreviewState();
    simulateRequestInput.value = '';
    simulateRequestJson.value = '';
    simulateRequestStatus.value = '';
    simulateRequestError.value = '';
    showPromptInspector.value = false;
    promptInspectorTab.value = 'history';
    clearManagerCompactionOverlayHideTimer();
    managerCompactionOverlay.value = null;
    resetChatMessageWindowState();
    clearMarkdownCache();
}

function resetChatMessageWindowState() {
    chatScrollPane.resetWindowState(true);
}
const revealOlderChatMessages = chatScrollPane.revealOlderMessages;
const revealNewerChatMessages = chatScrollPane.revealNewerMessages;

async function revealOlderManagerMessages() {
    const sessionId = String(selectedSessionId.value || '').trim();
    const beforeOrder = managerChatItems.value[0]?.startOrder;
    if (!sessionId || !managerChatHasMore.value || beforeOrder === undefined || assistantChatOlderLoading) {return;}
    assistantChatOlderLoading = true;
    const requestSerial = assistantChatRefreshSerial;
    try {
        const page = await loadTavernAssistantChatUnitPage(sessionId, {
            beforeOrder,
            limit: TAVERN_ASSISTANT_CHAT_OLDER_UNIT_LIMIT,
        });
        if (requestSerial !== assistantChatRefreshSerial || selectedSessionId.value !== sessionId) {return;}
        managerAutoScroll.value = false;
        managerScrollPane.preserveViewportDuringMutation(() => {
            const seen = new Set(managerChatItems.value.map((item) => item.key));
            const nextItems = [
                ...page.items.filter((item) => !seen.has(item.key)),
                ...managerChatItems.value,
            ];
            const trimmed = nextItems.length > TAVERN_ASSISTANT_CHAT_VISIBLE_UNIT_LIMIT;
            managerChatItems.value = trimmed
                ? nextItems.slice(0, TAVERN_ASSISTANT_CHAT_VISIBLE_UNIT_LIMIT)
                : nextItems;
            managerChatHasMore.value = page.hasMore;
            managerChatHasNewer.value = managerChatHasNewer.value || trimmed;
        });
        observeBackgroundTask(nextTick(() => updateManagerScrollButtons()), { source: import.meta.url, operation: "revealOlderManagerMessages" });
    } finally {
        assistantChatOlderLoading = false;
    }
}

async function revealNewerManagerMessages() {
    const sessionId = String(selectedSessionId.value || '').trim();
    if (!sessionId || !managerChatHasNewer.value || assistantChatOlderLoading) {return;}
    await refreshAssistantChat(sessionId);
    observeBackgroundTask(nextTick(() => scrollManagerToBottom()), { source: import.meta.url, operation: "revealNewerManagerMessages" });
}

async function resetChatMessageWindowForUserTurn(options: { rerollLatestAssistant?: boolean } = {}) {
    const defaultLimit = normalizeHiddenOutsideCount(hiddenOutsideCount.value);
    const windowChanged = chatMessageWindowLimit.value !== defaultLimit
        || selectedSessionMessageWindowOffsetFromEnd.value !== 0;
    if (windowChanged) {
        sessionController.suppressNextChatWindowLimitReload();
    }
    resetChatMessageWindowState();
    if (windowChanged && options.rerollLatestAssistant !== true && selectedSessionId.value) {
        await loadSelectedSessionMessageWindow({ sessionId: selectedSessionId.value });
    }
}

function getCharacterGreetingOptions(character: XbTavernCharacter = {}) {
    return [
        String(character.firstMessage || character.first_mes || '').trim(),
        ...normalizeTextList(character.alternateGreetings || character.alternate_greetings),
    ].filter(Boolean);
}

async function appendFirstMessageIfPresent(sessionId: string, snapshotContext: XbTavernContext, greetingIndex = 0) {
    const greetingOptions = getCharacterGreetingOptions(snapshotContext.character || {});
    const normalizedIndex = Math.max(0, Math.min(greetingOptions.length - 1, Number(greetingIndex) || 0));
    const firstMessage = String(greetingOptions[normalizedIndex] || '').trim();
    if (!firstMessage) {return;}
    await appendTavernMessage(sessionId, {
        role: 'assistant',
        name: String(snapshotContext.character?.name || ''),
        content: firstMessage,
        contextSnapshot: snapshotContext,
        chatPresetId: String(runtimeChatPreset.value.id || ''),
        chatPresetName: String(runtimeChatPreset.value.name || ''),
        presetId: String(runtimeChatPreset.value.id || ''),
        presetName: String(runtimeChatPreset.value.name || ''),
    });
}

async function createSessionFromContext(options: { includeFirstMessage?: boolean; contextSnapshot?: XbTavernContext; greetingIndex?: number } = {}) {
    const snapshotContext = options.contextSnapshot || context.value;
    const snapshotBrain = buildXbTavernBrain({
        context: snapshotContext,
        chatPreset: runtimeChatPreset.value,
        currentUserMessage: '',
        historyMode: historyMode.value,
        turn: 0,
        entryStates: {},
        diagnostics: diagnostics.value,
    });
    const session = await createTavernSession({
        title: String(snapshotContext.character?.name || '未选择角色'),
        characterKey: String(snapshotContext.character?.characterKey || ''),
        characterName: String(snapshotContext.character?.name || '未选择角色'),
        contextSnapshot: snapshotContext,
        buildSnapshot: snapshotBrain.buildSnapshot,
        chatPresetId: String(runtimeChatPreset.value.id || ''),
        chatPresetName: String(runtimeChatPreset.value.name || ''),
        presetId: String(runtimeChatPreset.value.id || ''),
        presetName: String(runtimeChatPreset.value.name || ''),
        state: {
            turn: 0,
            worldEntryStates: {},
            nativeWorldInfoTimedState: { sticky: {}, cooldown: {} },
        },
    });
    if (options.includeFirstMessage !== false) {
        await appendFirstMessageIfPresent(session.id, snapshotContext, options.greetingIndex);
    }
    sessionController.setSelectedSessionId(session.id);
    await refreshSessions();
    return session;
}

async function createSessionAndOpenChat(options: { contextSnapshot?: XbTavernContext; greetingIndex?: number } = {}) {
    await createSessionFromContext(options);
    activeView.value = 'chat';
    chatFocus.value = 'chat';
    placeChatAtBottomForNewContext();
}

async function createNewChatSession() {
    if (isRunning.value || isCancellingRun.value) {return;}
    const snapshotContext = selectedSessionId.value
        ? await resolveRuntimeContextForSession(selectedSessionId.value)
        : context.value;
    resetSessionPreviewState();
    await createSessionAndOpenChat({ contextSnapshot: snapshotContext });
}

function getChatSessionBranchBlockedReason(): string {
    if (!selectedSessionId.value) {return '当前没有会话。';}
    if (isRunning.value || isCancellingRun.value) {return '正在生成回复，稍后再开启对话分支。';}
    if (isPhoneSendingForSession()) {return '手机消息正在等待回复，稍后再开启对话分支。';}
    if (managerBusy.value || isManagerAssistantRunning.value || isManagerAssistantCancelling.value || retryingManagerRunId.value) {
        return '助手/管理器正在维护档案，稍后再开启对话分支。';
    }
    return '';
}

async function branchCurrentChatSession() {
    const blockedBeforeConfirm = getChatSessionBranchBlockedReason();
    if (blockedBeforeConfirm) {
        showTavernToast(blockedBeforeConfirm, { tone: 'warning', durationMs: 2600 });
        return;
    }
    const sourceSessionId = String(selectedSessionId.value || '').trim();
    const confirmed = await confirmTavernDialog({
        title: '开启对话分支',
        message: '会复制当前会话档案，生成一份独立分支。当前聊天不会切换，你可以稍后在会话档案中打开它。',
        cancelText: '取消',
        confirmText: '开启分支',
    });
    if (!confirmed) {return;}
    const blockedAfterConfirm = getChatSessionBranchBlockedReason();
    if (blockedAfterConfirm || selectedSessionId.value !== sourceSessionId) {
        showTavernToast(blockedAfterConfirm || '当前会话已切换，未开启对话分支。', { tone: 'warning', durationMs: 2600 });
        return;
    }
    try {
        const branch = await branchTavernSession(sourceSessionId);
        if (!branch) {throw new Error('branch_session_missing');}
        await refreshSessions();
        showTavernToast('已创建对话分支', { tone: 'info', durationMs: 2200 });
    } catch (error) {
        await alertTavernDialog({
            title: '开启对话分支失败',
            message: describeError(error),
            confirmText: '知道了',
            tone: 'warning',
        });
    }
}

async function handleHomePrimaryAction() {
    if (canResumeSelectedSession.value) {
        openChatView();
        return;
    }
    openCharacterSelect();
}

function clearPendingCharacterSession() {
    pendingCharacterSessionKey.value = '';
    pendingCharacterGreetingIndex.value = 0;
}

async function finishPendingCharacterSession() {
    const targetKey = pendingCharacterSessionKey.value;
    if (!targetKey) {return;}
    const currentKey = String(context.value.character?.characterKey || '').trim();
    if (currentKey !== targetKey) {return;}
    if (!displayableTavernName(context.value.character?.name || '')) {
        clearPendingCharacterSession();
        pendingCharacterError.value = '没有读到这张角色卡。';
        return;
    }
    const greetingIndex = pendingCharacterGreetingIndex.value;
    clearPendingCharacterSession();
    pendingCharacterError.value = '';
    resetSessionPreviewState();
    await createSessionAndOpenChat({ greetingIndex });
}

async function selectCharacterAndCreateSession(characterKey: string) {
    if (isRunning.value || isCancellingRun.value) {
        showTavernToast('角色正在回复，完成或停止后再切换会话', { tone: 'info', durationMs: 2600 });
        return;
    }
    const targetKey = String(characterKey || '').trim();
    if (!targetKey || pendingCharacterSessionKey.value) {return;}
    const wasPreviewed = targetKey === String(selectedCharacterPreviewKey.value || '').trim();
    const greetingIndex = wasPreviewed ? selectedCharacterGreetingIndex.value : 0;
    selectedCharacterPreviewKey.value = targetKey;
    selectedCharacterGreetingIndex.value = greetingIndex;
    await sessionController.clearSelectedSession({ persist: true, refreshManager: true });
    resetSessionPreviewState();
    pendingCharacterError.value = '';
    statusText.value = '正在读取角色卡';
    pendingCharacterSessionKey.value = targetKey;
    pendingCharacterGreetingIndex.value = greetingIndex;
    try {
        const nativeCharacterId = resolveCurrentNativeCharacterId(targetKey);
        postToHost('xb-tavern:refresh-context', { nativeCharacterId, includeHistory: false });
    } catch (error) {
        pendingCharacterError.value = describeError(error);
        clearPendingCharacterSession();
    }
}

async function selectSession(sessionId: string) {
    if (isRunning.value || isCancellingRun.value) {
        showTavernToast('角色正在回复，完成或停止后再切换会话', { tone: 'info', durationMs: 2600 });
        return;
    }
    editingMessageKey.value = '';
    await sessionController.selectSession(sessionId);
}

async function removeSession(sessionId: string, event?: Event) {
    event?.stopPropagation();
    if (isPhoneSendingForSession(sessionId)) {
        warnPhoneWorkInProgress('这个会话还有手机消息在等待回复，稍后再删除。');
        return;
    }
    await sessionController.removeSession(sessionId);
}

function openChatView() {
    activeView.value = 'chat';
    chatFocus.value = 'chat';
    placeChatAtBottomForNewContext();
}

function openPromptInspector(tab: 'history' | 'simulate' = 'history') {
    promptInspectorTab.value = tab;
    showPromptInspector.value = true;
}

function closePromptInspector() {
    showPromptInspector.value = false;
}

async function simulateApiRequest() {
    const messageText = simulateRequestInput.value.trim();
    simulateRequestError.value = '';
    simulateRequestStatus.value = '';
    simulateRequestJson.value = '';
    if (!messageText) {
        simulateRequestError.value = '先写一句话。';
        return;
    }
    const requestSequence = simulateRequestSequence + 1;
    simulateRequestSequence = requestSequence;
    const requestSessionId = selectedSessionId.value;
    simulateRequestStatus.value = '模拟中';
    try {
        const runtimeContext = await resolveRuntimeContextForSession(requestSessionId);
        const runtimeApplyRegex = applyTavernRegexForNativeCharacter(runtimeContext.character?.nativeCharacterId);
        const runtimePreset = await refreshRuntimeChatPresetFromHost();
        const result = await simulateXbTavernRequest({
            sessionId: requestSessionId,
            agentConfig: agentConfig.value,
            contextSnapshot: runtimeContext,
            chatPreset: runtimePreset,
            currentUserMessage: messageText,
            runtimeState: normalizeTavernSessionState(selectedSession.value?.state || {}),
            diagnostics: diagnostics.value,
            historyMode: historyMode.value,
            applyRegex: runtimeApplyRegex,
            applySubstituteParams: applyTavernSubstituteParams,
            getNativeWorldInfoRuntime: getNativeWorldbookRuntime,
            buildNativeChatPrompt,
        });
        if (requestSequence !== simulateRequestSequence || requestSessionId !== selectedSessionId.value) {return;}
        simulateRequestJson.value = result.requestSnapshot.rawRequestJson || result.requestSnapshot.rawMessagesJson || '';
        simulateRequestStatus.value = `模拟完成 · ${result.requestSnapshot.providerLabel || result.provider} / ${result.model || '未选择模型'}`;
    } catch (error) {
        if (requestSequence !== simulateRequestSequence || requestSessionId !== selectedSessionId.value) {return;}
        console.error('[小白酒馆] simulate request failed', error);
        simulateRequestStatus.value = '';
        simulateRequestError.value = error instanceof Error ? error.message : String(error || 'simulate_failed');
    }
}

function shortText(value = '', limit = 180) {
    const text = String(value || '').trim();
    return text.length > limit ? `${text.slice(0, limit)}...` : text;
}

async function commitAcceptedState(sessionId = selectedSessionId.value) {
    const id = String(sessionId || '').trim();
    if (!id) {return;}
    await saveAcceptedStateSnapshot(id);
}

async function commitUserAcceptedState(sessionId = selectedSessionId.value, userOrder?: number) {
    const id = String(sessionId || '').trim();
    if (!id) {return;}
    const explicitOrder = Number(userOrder);
    const latestUserOrder = Number.isFinite(explicitOrder)
        ? Math.floor(explicitOrder)
        : (await getLatestTavernUserMessageAtOrBefore(id, Number.POSITIVE_INFINITY))?.order;
    await saveAcceptedStateSnapshot(id, latestUserOrder ?? -1);
}

const {
    discardMemoryDraft,
    enterMemoryEditMode,
    formatMemoryFileMeta,
    invalidateMemoryFileRecordLoad,
    loadMemoryFileIntoEditor,
    loadSelectedMemoryFileRecord,
    memoryFileStatusLabel,
    previewMemoryDraft,
    saveSelectedMemoryFile,
    selectMemoryFile,
} = useTavernMemoryWorkspace({
    memoryEditorBaseContent,
    memoryEditorDocumentAvailable,
    memoryEditorDraft,
    memoryEditorDirty,
    memoryEditorLoadedPath,
    memoryEditorMode,
    memoryEditorReadOnly,
    memoryEditorStatus,
    selectedMemoryFileEntry,
    selectedMemoryFilePath,
    selectedMemoryFileRecord,
    selectedSessionId,
    commitUserAcceptedState,
    confirmDialog: confirmTavernDialog,
    refreshRecords: refreshMemoryProjection,
});

watch(memoryEditorReadOnly, (readOnly) => {
    if (!readOnly || memoryEditorMode.value !== 'edit') {return;}
    const wasDirty = memoryEditorDirty.value;
    discardMemoryDraft();
    if (wasDirty) {
        showTavernToast('记忆正在维护，未保存修改已放弃', {
            tone: 'warning',
            durationMs: 4000,
        });
    }
}, { immediate: true });

async function retryManagerRun(run: TavernManagerRunRecord) {
    const runId = String(run.id || '');
    if (!runId || !selectedSessionId.value || managerBusy.value || retryingManagerRunId.value) {return;}
    retryingManagerRunId.value = runId;
    managerActionStatus.value = '记忆正在重试。';
    try {
        const queued = await queueAcceptedTurnManagerRetry(run.id);
        if (!queued) {
            managerActionStatus.value = '这次维护无法重新入队。';
            return;
        }
        resumeQueuedAcceptedTurnManagers({
            sessionId: selectedSessionId.value,
            agentConfig: agentConfig.value,
            assistantPreset: activeAssistantPreset.value,
            sessionContract: sessionContract.value,
            onManagerRunSaved: handleManagerRunSaved,
            onManagerProgress: handleManagerProgress,
        });
        managerRunSync.acceptSavedRun(queued.sessionId, queued);
        managerActionStatus.value = '已加入维护队列。';
    } catch (error) {
        managerActionStatus.value = error instanceof Error ? error.message : String(error || 'manager_retry_failed');
    } finally {
        retryingManagerRunId.value = '';
    }
}

function isManagerRunRetrying(run: TavernManagerRunRecord | null | undefined) {
    return !!run && !!retryingManagerRunId.value && String(run.id || '') === retryingManagerRunId.value;
}

function roleLabel(role = '') {
    if (role === 'assistant') {
        return displayableTavernName(selectedSession.value?.characterName || effectiveCharacter.value.name || '', '角色');
    }
    if (role === 'user') {
        return displayableTavernName(userName.value || '', 'User');
    }
    const labels: Record<string, string> = {
        system: '规则',
        tool: '工具结果',
    };
    return labels[role] || role || '未知';
}

function thoughtBlocks(messageOrThoughts: TavernMessageRecord | Array<{ label?: string; text?: string }> | null | undefined) {
    const source = Array.isArray(messageOrThoughts)
        ? messageOrThoughts
        : Array.isArray(messageOrThoughts?.thoughts) ? messageOrThoughts.thoughts : [];
    return source
        .map((thought, index) => ({
            label: String(thought?.label || `思考 ${index + 1}`).trim() || `思考 ${index + 1}`,
            text: String(thought?.text || '').trim(),
        }))
        .filter((thought) => thought.text);
}

function thoughtSummaryLabel(messageOrThoughts: TavernMessageRecord | Array<{ label?: string; text?: string }> | null | undefined, streaming = false) {
    const thoughts = thoughtBlocks(messageOrThoughts);
    if (!thoughts.length) {return '';}
    const prefix = streaming ? '正在思考' : '展开思考块';
    return thoughts.length > 1 ? `${prefix}（${thoughts.length} 段）` : prefix;
}

function formatMessageTime(value: unknown) {
    const timestamp = Number(value) || 0;
    if (!timestamp) {return '';}
    try {
        return new Intl.DateTimeFormat('zh-CN', {
            hour: '2-digit',
            minute: '2-digit',
        }).format(new Date(timestamp));
    } catch {
        return '';
    }
}

function messageKey(message: TavernMessageRecord) {
    return `${message.sessionId}:${message.order}`;
}

function managerMessageKey(message: TavernAssistantChatMessageUnit) {
    return `manager:${message.sessionId}:${message.order}`;
}

function canEditMessage(message: TavernMessageRecord) {
    return !isRunning.value && !isPhoneSendingForSession(message.sessionId) && !message.error && ['user', 'assistant'].includes(message.role);
}

function canEditManagerMessage(message: TavernAssistantChatMessageUnit) {
    return !isManagerAssistantRunning.value
        && !isPhoneSendingForSession(message.sessionId)
        && !message.error
        && ['user', 'assistant'].includes(message.role);
}

function canRerunLatestAssistant() {
    if (isRunning.value || isRoleplayMessageEditing() || !selectedSessionId.value) {return false;}
    return !isPhoneSendingForSession(selectedSessionId.value);
}

function canRerunManagerMessage(message: TavernAssistantChatMessageUnit) {
    if (isManagerAssistantRunning.value || isPhoneSendingForSession(message.sessionId)) {return false;}
    return ['user', 'assistant'].includes(message.role);
}

function isEditingMessage(message: TavernMessageRecord) {
    return editingMessageKey.value === messageKey(message);
}

function isRoleplayMessageEditing() {
    return !!editingMessageKey.value;
}

function isEditingManagerMessage(message: TavernAssistantChatMessageUnit) {
    return editingManagerMessageKey.value === managerMessageKey(message);
}

function isEditingManagerMessageDirty(message: TavernAssistantChatMessageUnit) {
    return isEditingManagerMessage(message) && editingMessageDraft.value.trim() !== String(message.content || '').trim();
}

function flashMessageAction(message: TavernMessageRecord, action: string, ok: boolean) {
    const key = `${messageKey(message)}:${action}`;
    messageActionFeedback.value = {
        ...messageActionFeedback.value,
        [key]: ok ? 'success' : 'error',
    };
    window.setTimeout(() => {
        const next = { ...messageActionFeedback.value };
        delete next[key];
        messageActionFeedback.value = next;
    }, 1100);
}

function flashManagerMessageAction(message: TavernAssistantChatMessageUnit, action: string, ok: boolean) {
    const key = `${managerMessageKey(message)}:${action}`;
    const previousTimer = managerMessageFeedbackTimers.get(key);
    if (previousTimer) {
        window.clearTimeout(previousTimer);
    }
    messageActionFeedback.value = {
        ...messageActionFeedback.value,
        [key]: ok ? 'success' : 'error',
    };
    const timer = window.setTimeout(() => {
        managerMessageFeedbackTimers.delete(key);
        const next = { ...messageActionFeedback.value };
        delete next[key];
        messageActionFeedback.value = next;
    }, 1100);
    managerMessageFeedbackTimers.set(key, timer);
}

function clearManagerMessageFeedback(sessionId = '') {
    const prefix = sessionId ? `manager:${sessionId}:` : 'manager:';
    managerMessageFeedbackTimers.forEach((timer, key) => {
        if (!key.startsWith(prefix)) {return;}
        window.clearTimeout(timer);
        managerMessageFeedbackTimers.delete(key);
    });
    messageActionFeedback.value = Object.fromEntries(
        Object.entries(messageActionFeedback.value)
            .filter(([key]) => !key.startsWith(prefix)),
    );
}

function actionFeedback(message: TavernMessageRecord, action: string) {
    return messageActionFeedback.value[`${messageKey(message)}:${action}`] || '';
}

function managerActionFeedback(message: TavernAssistantChatMessageUnit, action: string) {
    return messageActionFeedback.value[`${managerMessageKey(message)}:${action}`] || '';
}

async function copyTextWithFallback(text = '') {
    const normalized = String(text || '');
    if (!normalized) {return false;}
    try {
        const textarea = document.createElement('textarea');
        try {
            textarea.value = normalized;
            textarea.setAttribute('readonly', 'readonly');
            textarea.style.position = 'fixed';
            textarea.style.left = '0';
            textarea.style.top = '0';
            textarea.style.width = '2em';
            textarea.style.height = '2em';
            textarea.style.padding = '0';
            textarea.style.border = '0';
            textarea.style.outline = '0';
            textarea.style.boxShadow = 'none';
            textarea.style.background = 'transparent';
            textarea.style.opacity = '0';
            textarea.style.pointerEvents = 'none';
            textarea.style.fontSize = '16px';
            document.body.appendChild(textarea);
            try {
                textarea.focus({ preventScroll: true });
            } catch {
                textarea.focus();
            }
            textarea.select();
            textarea.setSelectionRange(0, textarea.value.length);
            const copied = document.execCommand('copy');
            if (copied) {return true;}
        } finally {
            textarea.remove();
        }
    } catch (caughtError) {
        console.debug({ source: import.meta.url, operation: "copyTextWithFallback" }, caughtError);
    }
    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(normalized);
            return true;
        }
    } catch (caughtError) {
        console.warn({ source: import.meta.url, operation: "copyTextWithFallback" }, caughtError);
    }
    return false;
}

async function copyMessage(message: TavernMessageRecord) {
    const ok = await copyTextWithFallback(message.content || '');
    flashMessageAction(message, 'copy', ok);
}

async function copyManagerMessage(message: TavernAssistantChatMessageUnit) {
    const ok = await copyTextWithFallback(message.content || '');
    flashManagerMessageAction(message, 'copy', ok);
}

async function loadManagerMessageThoughts(message: TavernAssistantChatMessageUnit) {
    if (!message.thoughtCount) {return [];}
    return await loadTavernAssistantMessageThoughts(message.sessionId, message.order);
}

function startEditMessage(message: TavernMessageRecord) {
    if (!canEditMessage(message)) {return;}
    editingManagerMessageKey.value = '';
    editingMessageKey.value = messageKey(message);
}

function startEditManagerMessage(message: TavernAssistantChatMessageUnit) {
    if (!canEditManagerMessage(message)) {return;}
    editingMessageKey.value = '';
    editingManagerMessageKey.value = managerMessageKey(message);
    editingMessageDraft.value = message.content || '';
    observeBackgroundTask(nextTick(() => {
        const textarea = managerScrollRef.value?.querySelector<HTMLTextAreaElement>(`[data-manager-message-editor="${managerMessageKey(message)}"]`);
        if (!textarea) {return;}
        autoSizeTextarea(textarea);
        textarea.focus();
        textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }), { source: import.meta.url, operation: "startEditManagerMessage" });
}

function cancelEditMessage() {
    if (editingManagerMessageKey.value) {
        editingManagerMessageKey.value = '';
    } else {
        editingMessageKey.value = '';
    }
    editingMessageDraft.value = '';
    observeBackgroundTask(nextTick(() => {
        enhanceChatMarkdown();
        enhanceManagerMarkdown();
    }), { source: import.meta.url, operation: "cancelEditMessage" });
}

function autoSizeTextarea(
    textarea: HTMLTextAreaElement | null,
    options: { minHeight?: number; maxHeight?: number } = {},
) {
    if (!textarea) {return;}
    const minHeight = Number(options.minHeight ?? 144);
    const maxHeight = Number(options.maxHeight ?? 420);
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(Math.max(textarea.scrollHeight, minHeight), maxHeight)}px`;
}

function resetTextareaHeight(textarea: HTMLTextAreaElement | null) {
    if (!textarea) {return;}
    textarea.style.height = '';
}

function handleManagerEditKeydown(event: KeyboardEvent, message: TavernAssistantChatMessageUnit) {
    if (event.key === 'Escape') {
        event.preventDefault();
        cancelEditMessage();
        return;
    }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        observeBackgroundTask(saveEditManagerMessage(message), { source: import.meta.url, operation: "handleManagerEditKeydown" });
    }
}

function handleEditInput(event: Event) {
    autoSizeTextarea(event.target as HTMLTextAreaElement);
}

function handleComposeInput(event: Event) {
    autoSizeTextarea(event.currentTarget as HTMLTextAreaElement, { minHeight: 36, maxHeight: 76 });
}

function cssPixelValue(value: string, fallback = 0) {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

function autoSizeManagerComposeTextarea(textarea: HTMLTextAreaElement | null) {
    if (!textarea) {return;}
    const style = window.getComputedStyle(textarea);
    const fontSize = cssPixelValue(style.fontSize, 16);
    const lineHeight = cssPixelValue(style.lineHeight, fontSize * 1.4);
    const verticalPadding = cssPixelValue(style.paddingTop) + cssPixelValue(style.paddingBottom);
    const verticalBorder = cssPixelValue(style.borderTopWidth) + cssPixelValue(style.borderBottomWidth);
    const minHeight = lineHeight + verticalPadding + verticalBorder;
    const maxHeight = lineHeight * 3 + verticalPadding + verticalBorder;

    textarea.style.height = 'auto';
    const desiredHeight = textarea.scrollHeight + verticalBorder;
    const nextHeight = Math.min(Math.max(desiredHeight, minHeight), maxHeight);
    textarea.style.height = `${Math.ceil(nextHeight)}px`;
    textarea.style.overflowY = desiredHeight > maxHeight + 0.5 ? 'auto' : 'hidden';
}

function resizeManagerComposeTextarea(textarea = managerComposeTextareaRef.value) {
    if (!textarea) {return;}
    const wasAtBottom = managerScrollPane.isNearBottom(4);
    managerScrollPane.preserveViewportDuringMutation(() => {
        autoSizeManagerComposeTextarea(textarea);
    });
    if (wasAtBottom) {
        scrollManagerToBottom(true);
    }
}

function handleManagerComposeInput(event: Event) {
    resizeManagerComposeTextarea(event.currentTarget as HTMLTextAreaElement);
}

async function saveEditMessage(message: TavernMessageRecord, options: { rollbackState?: boolean; content?: string } = {}) {
    if (!canEditMessage(message)) {return;}
    const draft = 'content' in options
        ? String(options.content || '')
        : String(message.content || '');
    const content = draft.trim();
    const shouldRollbackState = options.rollbackState === true;
    if (!content) {
        flashMessageAction(message, 'edit', false);
        return;
    }
    if (content === String(message.content || '').trim()) {
        if (editingMessageKey.value === messageKey(message)) {
            editingMessageKey.value = '';
        }
        return;
    }
    if (shouldRollbackState) {
        const impact = await describeAcceptedStateRollbackImpact(message.sessionId, message.order);
        if (impact.willRollbackState || impact.willCancelWork) {
            const ok = await confirmTavernDialog({
                title: '保存楼层编辑',
                message: [
                    '保存后将按这楼重新整理后续状态。',
                    ...rollbackImpactLines(impact),
                ].join('\n\n'),
                confirmText: '回滚保存',
                tone: 'warning',
            });
            if (!ok) {return;}
        }
    }
    const substitutedContent = await substituteEditedMessageContent(message, content);
    const regexedContent = await applyEditRegexToMessageContent(message, substitutedContent);
    const applyEdit = async () => {
        drawContext.cancelJob(messageKey(message));
        if (shouldRollbackState) {
            return await updateAcceptedStoryMessageAndRestoreState({
                sessionId: message.sessionId,
                order: message.order,
                content: regexedContent,
            });
        }
        return await updateTavernMessage(message.sessionId, message.order, {
            content: regexedContent,
        }, {
            incrementTimelineRevision: true,
        });
    };
    const updated = await applyEdit();
    if (!updated) {
        flashMessageAction(message, 'edit', false);
        return;
    }
    if (selectedSessionId.value === message.sessionId) {
        await loadSelectedSessionMessageWindow({ sessionId: message.sessionId });
        if (shouldRollbackState) {
            await Promise.all([
                refreshManagerRunHistory(message.sessionId),
                refreshAllManagerDomainProjections(message.sessionId),
            ]);
        }
    }
    if (editingMessageKey.value === messageKey(message)) {
        editingMessageKey.value = '';
    }
    flashMessageAction(updated, 'edit', true);
}

async function saveEditManagerMessage(message: TavernAssistantChatMessageUnit, options: { rerun?: boolean } = {}) {
    if (!canEditManagerMessage(message)) {return;}
    const content = editingMessageDraft.value.trim();
    if (!content) {
        flashManagerMessageAction(message, 'edit', false);
        return;
    }
    if (!options.rerun && !isEditingManagerMessageDirty(message)) {
        cancelEditMessage();
        return;
    }
    if (options.rerun && message.role !== 'user') {
        cancelEditMessage();
        await rerunFromManagerMessage(message);
        return;
    }
    if (options.rerun) {
        const reran = await rerunFromManagerMessage(message, { question: content });
        flashManagerMessageAction(message, 'edit', reran);
        if (reran) {cancelEditMessage();}
        return;
    }
    const updated = await updateTavernAssistantChatMessage(message.sessionId, message.order, {
        content,
        clearProtocolPayload: message.role === 'assistant',
    });
    if (updated && selectedSessionId.value === message.sessionId) {
        await refreshAssistantChat(message.sessionId, { limit: Math.max(TAVERN_ASSISTANT_CHAT_INITIAL_UNIT_LIMIT, managerChatItems.value.length) });
    }
    cancelEditMessage();
    flashManagerMessageAction(message, 'edit', !!updated);
}

async function findDeleteOrders(message: TavernMessageRecord) {
    const orders = await listTavernMessageOrdersFrom(message.sessionId, message.order);
    return orders.length ? orders : [message.order];
}

async function deleteMessageTurn(message: TavernMessageRecord) {
    if (isRunning.value) {return;}
    if (isPhoneSendingForSession(message.sessionId)) {
        warnPhoneWorkInProgress('手机消息正在等待回复，稍后再删除剧情楼层。');
        return;
    }
    const ordersToDelete = await findDeleteOrders(message);
    const floor = Math.max(0, Math.floor(Number(message.order) || 0));
    const fromOrder = Math.min(...ordersToDelete);
    const impact = await describeAcceptedStateRollbackImpact(message.sessionId, fromOrder);
    const confirmLines = [
        ordersToDelete.length > 1
            ? `从第 ${floor} 楼开始删除后续剧情？将移除 ${ordersToDelete.length} 楼。`
            : `删除第 ${floor} 楼？`,
        ...rollbackImpactLines(impact),
    ];
    if (!await confirmTavernDialog({
        title: '删除剧情楼层',
        message: confirmLines.filter(Boolean).join('\n\n'),
        confirmText: '删除',
        tone: 'danger',
    })) {return;}
    let boundaryState: Awaited<ReturnType<typeof resolveTavernHistoryBoundaryState>>;
    try {
        const session = await getTavernSession(message.sessionId);
        if (!session) {throw new Error('session_missing');}
        boundaryState = await resolveTavernHistoryBoundaryState({
            sessionId: message.sessionId,
            boundaryOrder: fromOrder,
            currentState: session.state,
        });
    } catch (error) {
        console.error('[小白酒馆] 删除边界状态解析失败', error);
        showTavernToast('无法读取删除边界，剧情楼层未删除。', {
            tone: 'warning',
            durationMs: 7000,
        });
        flashMessageAction(message, 'delete', false);
        return;
    }
    drawContext.cancelJobsForMessageRange(message.sessionId, fromOrder);
    const mutation = await truncateAcceptedStoryMessagesAndRestoreState({
        sessionId: message.sessionId,
        fromOrder,
        state: boundaryState,
    });
    if (!mutation.session) {throw new Error('session_missing');}
    const deleted = mutation.deleted;
    if (selectedSessionId.value === message.sessionId) {
        resetChatMessageWindowState();
        await loadSelectedSessionMessageWindow({ sessionId: message.sessionId });
        await Promise.all([
            refreshManagerRunHistory(message.sessionId),
            refreshAllManagerDomainProjections(message.sessionId),
        ]);
        if (deleted > 0) {await refreshSessionRecord(message.sessionId);}
    }
    if (editingMessageKey.value.startsWith(`${message.sessionId}:`)) {
        cancelEditMessage();
    }
    flashMessageAction(message, 'delete', deleted > 0);
}

async function rerollLatestAssistant() {
    if (!canRerunLatestAssistant()) {return;}
    await runOnce({ rerollLatestAssistant: true });
}

async function resolveManagerTurnUserMessage(message: TavernAssistantChatMessageUnit) {
    return await getLatestTavernAssistantChatUserMessageAtOrBefore(message.sessionId, message.order);
}

async function findManagerDeleteOrders(message: TavernAssistantChatMessageUnit) {
    const userMessage = await resolveManagerTurnUserMessage(message);
    if (!userMessage) {return [message.order];}
    const nextUserOrder = await getNextTavernAssistantChatUserOrderAfter(message.sessionId, userMessage.order);
    const startOrder = message.role === 'user' ? userMessage.order : userMessage.order + 1;
    const endOrder = nextUserOrder === null ? Number.POSITIVE_INFINITY : nextUserOrder - 1;
    const orders = await listTavernAssistantChatMessageOrdersInRange(message.sessionId, startOrder, endOrder);
    return orders.length ? orders : [message.order];
}

async function deleteManagerMessageTurn(message: TavernAssistantChatMessageUnit) {
    if (isManagerAssistantRunning.value) {return;}
    const ordersToDelete = await findManagerDeleteOrders(message);
    const confirmText = message.role === 'user'
        ? `删除这轮助手对话？将移除 ${ordersToDelete.length} 条记录。`
        : '删除这条助手回复？';
    if (!await confirmTavernDialog({
        title: '删除助手记录',
        message: confirmText,
        confirmText: '删除',
        tone: 'danger',
    })) {return;}
    const deleted = await deleteTavernAssistantChatMessages(message.sessionId, ordersToDelete);
    if (selectedSessionId.value === message.sessionId) {
        await refreshAssistantChat(message.sessionId, { limit: Math.max(TAVERN_ASSISTANT_CHAT_INITIAL_UNIT_LIMIT, managerChatItems.value.length) });
    }
    if (editingManagerMessageKey.value.startsWith(`manager:${message.sessionId}:`)) {
        cancelEditMessage();
    }
    flashManagerMessageAction(message, 'delete', deleted > 0);
}

async function rerunFromManagerMessage(
    message: TavernAssistantChatMessageUnit,
    options: { question?: string } = {},
): Promise<boolean> {
    if (!canRerunManagerMessage(message)) {
        flashManagerMessageAction(message, 'rerun', false);
        return false;
    }
    const userMessage = await resolveManagerTurnUserMessage(message);
    if (!userMessage || selectedSessionId.value !== userMessage.sessionId) {
        flashManagerMessageAction(message, 'rerun', false);
        return false;
    }
    const managerSessionId = userMessage.sessionId;
    const ordersToDelete = await listTavernAssistantChatMessageOrdersFrom(managerSessionId, userMessage.order);
    if (ordersToDelete.length > 2) {
        const ok = await confirmTavernDialog({
            title: '重新询问助手',
            message: `从这里重新询问助手会移除后面的 ${ordersToDelete.length} 条记录。继续？`,
            confirmText: '继续',
            tone: 'warning',
        });
        if (!ok) {return false;}
    }
    if (selectedSessionId.value !== managerSessionId) {
        flashManagerMessageAction(message, 'rerun', false);
        return false;
    }
    const reran = await sendManagerQuestion(managerSessionId, String(options.question || userMessage.content), {
        historyBeforeOrder: userMessage.order,
        replaceOrders: ordersToDelete,
    });
    flashManagerMessageAction(message, 'rerun', reran);
    return reran;
}

const updateChatScrollButtons = chatScrollPane.updateScrollButtons;
const updateManagerScrollButtons = managerScrollPane.updateScrollButtons;
const placeChatAtBottomForNewContext = chatScrollPane.placeAtBottomForNewContext;
const jumpChatToBottom = chatScrollPane.jumpToBottom;
const scrollChatToTop = chatScrollPane.scrollToTop;
const scrollManagerToBottom = managerScrollPane.scrollToBottom;
const scrollManagerToTop = managerScrollPane.scrollToTop;
const handleChatScroll = chatScrollPane.handleScroll;
const handleManagerScroll = managerScrollPane.handleScroll;
const handleChatWheel = chatScrollPane.handleWheel;
const handleManagerWheel = managerScrollPane.handleWheel;
const handleChatTouchStart = chatScrollPane.handleTouchStart;
const handleManagerTouchStart = managerScrollPane.handleTouchStart;
const handleChatTouchMove = chatScrollPane.handleTouchMove;
const handleManagerTouchMove = managerScrollPane.handleTouchMove;

function handleComposeKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter') {return;}
    if (event.isComposing || event.shiftKey || event.altKey) {return;}
    if (isRunning.value || isPhoneSendingForSession()) {return;}
    const shouldSend = event.ctrlKey || event.metaKey || window.innerWidth >= 760;
    if (!shouldSend) {return;}
    event.preventDefault();
    observeBackgroundTask(runOnce(), { source: import.meta.url, operation: "handleComposeKeydown" });
}

function handleManagerComposeKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter') {return;}
    if (event.isComposing || event.shiftKey || event.altKey) {return;}
    const shouldSend = event.ctrlKey || event.metaKey || window.innerWidth >= 760;
    if (!shouldSend) {return;}
    event.preventDefault();
    observeBackgroundTask(handleManagerSubmit(), { source: import.meta.url, operation: "handleManagerComposeKeydown" });
}

function clearManagerCompactionOverlayHideTimer() {
    if (managerCompactionOverlayHideTimer) {
        window.clearTimeout(managerCompactionOverlayHideTimer);
        managerCompactionOverlayHideTimer = null;
    }
}

function updateManagerCompactionOverlay(patch: Partial<NonNullable<typeof managerCompactionOverlay.value>>) {
    const previous = managerCompactionOverlay.value || null;
    const nextId = String(patch.id || previous?.id || `manager-compaction-${Date.now()}`);
    const visibleSince = Number(patch.visibleSince)
        || (previous?.id === nextId ? Number(previous.visibleSince) : 0)
        || Date.now();
    managerCompactionOverlay.value = {
        id: nextId,
        active: true,
        resolved: false,
        currentTokens: 0,
        fixedTokens: 0,
        historyTokens: 0,
        yieldTokens: 0,
        triggerTokens: 0,
        status: '正在释放较早助手对话...',
        ...previous,
        ...patch,
        visibleSince,
    };
}

function scheduleManagerCompactionOverlayHide(delayMs = 3000) {
    const overlayId = managerCompactionOverlay.value?.id || '';
    const visibleSince = Number(managerCompactionOverlay.value?.visibleSince) || Date.now();
    const elapsedMs = Math.max(0, Date.now() - visibleSince);
    const waitMs = Math.max(0, delayMs - elapsedMs);
    clearManagerCompactionOverlayHideTimer();
    managerCompactionOverlayHideTimer = window.setTimeout(() => {
        managerCompactionOverlayHideTimer = null;
        if (!overlayId || managerCompactionOverlay.value?.id !== overlayId) {return;}
        managerCompactionOverlay.value = null;
    }, waitMs);
}

function setManagerPendingUserMessage(sessionId: string, content: string) {
    const id = String(sessionId || '').trim();
    const text = String(content || '').trim();
    if (!id || !text) {
        managerPendingUserMessage.value = null;
        return;
    }
    const now = Date.now();
    managerPendingUserMessage.value = {
        sessionId: id,
        content: text,
        createdAt: now,
    };
}

function clearManagerPendingUserMessage(sessionId = '') {
    const id = String(sessionId || '').trim();
    if (!id || managerPendingUserMessage.value?.sessionId === id) {
        managerPendingUserMessage.value = null;
    }
}

function shouldRunTavernSlashCommand(text: string, options: { rerollLatestAssistant?: boolean } = {}) {
    return options.rerollLatestAssistant !== true && text.trim().startsWith('/');
}

function isTavernWorldbookCacheResetCommand(text: string): boolean {
    return /^\/xbwireset(?:\s|$)/i.test(String(text || '').trim());
}

async function runManualTavernWorldbookCacheReset(): Promise<void> {
    const sessionId = String(selectedSessionId.value || '').trim();
    if (!sessionId) {
        throw new Error('当前没有可清理的会话。');
    }
    const result = await resetTavernWorldbookCache({
        sessionId,
        mode: 'manual',
    });
    const cleanedSession = await getTavernSession(sessionId);
    if (cleanedSession) {
        sessionController.updateSessionRecord(cleanedSession);
        applySessionSnapshotContext(cleanedSession);
    }
    await loadSelectedSessionMessageWindow({ reset: true, sessionId });
    let syncError: unknown = null;
    if (result.sessions) {
        try {
            await syncSessionCharacterContext({ sessionId, force: true });
        } catch (error) {
            syncError = error;
            setSelectedSessionCharacterError(error, sessionId);
        }
    }
    currentUserMessage.value = '';
    await nextTick(() => resetTextareaHeight(chatComposeTextareaRef.value));
    showTavernToast(
        !result.sessions
            ? '未找到当前会话，未清理任何内容。'
            : syncError
                ? `已清理当前会话的世界书运行缓存；重新读取 ST 当前状态失败：${describeError(syncError)}`
                : '已清理当前会话的世界书运行缓存，并重新读取 ST 当前状态。',
        { tone: syncError ? 'warning' : 'info', durationMs: syncError ? 4200 : 2600 },
    );
}

function normalizeSlashPipeForMessage(value: unknown): string {
    if (value === undefined || value === null) {return '';}
    if (typeof value === 'string') {return value.trim();}
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
        return String(value);
    }
    try {
        return JSON.stringify(value, null, 2);
    } catch {
        return String(value);
    }
}

async function resolveSlashCommandMessageText(messageText: string, options: { rerollLatestAssistant?: boolean } = {}): Promise<string> {
    if (!shouldRunTavernSlashCommand(messageText, options)) {
        return messageText;
    }
    if (isTavernWorldbookCacheResetCommand(messageText)) {
        await runManualTavernWorldbookCacheReset();
        return '';
    }
    const response = await requestHost('xb-tavern:run-slash-command', {
        payload: { command: messageText },
    });
    const result = (response.result || response) as Record<string, unknown>;
    const execution = result.execution && typeof result.execution === 'object'
        ? result.execution as Record<string, unknown>
        : {};
    if (result.ok === false || execution.isError === true || execution.isAborted === true) {
        throw new Error(String(result.error || execution.errorMessage || execution.abortReason || 'slash_command_failed'));
    }
    const pipe = normalizeSlashPipeForMessage(result.pipe);
    if (!pipe) {
        currentUserMessage.value = '';
        observeBackgroundTask(nextTick(() => resetTextareaHeight(chatComposeTextareaRef.value)), { source: import.meta.url, operation: "resolveSlashCommandMessageText" });
        showTavernToast('命令已执行，没有输出。', { tone: 'info', durationMs: 2200 });
        return '';
    }
    return pipe;
}

function buildUiSubstituteParamsOptions(contextSnapshot: XbTavernContext = {}): TavernSubstituteParamsOptions {
    const options: TavernSubstituteParamsOptions = {};
    const userName = String(contextSnapshot.user?.name || '').trim();
    const characterName = String(contextSnapshot.character?.name || '').trim();
    if (userName) {options.name1Override = userName;}
    if (characterName) {options.name2Override = characterName;}
    return options;
}

async function substituteEditedMessageContent(message: TavernMessageRecord, content: string): Promise<string> {
    const session = sessions.value.find((item) => item.id === message.sessionId)
        || (selectedSessionId.value === message.sessionId ? selectedSession.value : null);
    const contextSnapshot = (session?.contextSnapshot || context.value || {}) as XbTavernContext;
    const result = await applyTavernSubstituteParams([{
        id: `edit:${message.sessionId}:${message.order}`,
        text: content,
        options: buildUiSubstituteParamsOptions(contextSnapshot),
    }]);
    return result.items[0]?.text ?? content;
}

async function applyEditRegexToMessageContent(message: TavernMessageRecord, content: string): Promise<string> {
    const placement = messageRegexPlacement(message);
    if (!placement) {return content;}
    const result = await applyTavernRegex([{
        id: `edit:${message.sessionId}:${message.order}`,
        text: content,
        placement,
        options: {
            isEdit: true,
            characterOverride: messageCharacterOverride(message),
        },
    }]);
    return result.items[0]?.text ?? content;
}

const chatRunController = useTavernChatRunController({
    state: chatRunState,
    activeAssistantPreset,
    activeSession: selectedSession,
    agentConfig,
    chatComposeTextareaRef,
    diagnostics,
    historyMode,
    selectedSessionCharacterError,
    selectedSessionId,
    applyRegex: applyTavernRegex,
    applySubstituteParams: applyTavernSubstituteParams,
    buildNativeChatPrompt,
    clearRuntimeDisplayRegexRequests,
    compactLoadedSessionMessageWindow,
    createSessionFromContext,
    describeError,
    getNativeWorldInfoRuntime: getNativeWorldbookRuntime,
    loadSelectedSessionMessageWindow,
    persistSelectedSessionId: sessionController.persistSelectedSessionId,
    prepareAssistantMessageDisplay,
    pruneLoadedSessionMessagesFromOrder,
    onManagerRunSaved: handleManagerRunSaved,
    onManagerProgress: handleManagerProgress,
    refreshRuntimeChatPresetFromHost,
    refreshSessionRecord,
    preserveDetachedChatScroll: preserveChatViewportDuringMutation,
    resetChatMessageWindowForUserTurn,
    resetTextareaHeight,
    resolveRuntimeContextForSession,
    resolveSlashCommandMessageText,
    setSelectedSessionId: sessionController.setSelectedSessionId,
    requestUserMessageBottom: chatScrollPane.requestUserMessageBottom,
    showToast: showTavernToast,
    thoughtBlocks,
    touchSessionLocally,
    updateChatScrollButtons,
    upsertLoadedSessionMessage,
    cancelDrawJobsForMessageRange: drawContext.cancelJobsForMessageRange,
});

function cancelActiveRun() {
    chatRunController.cancelActiveRun();
}

function handleChatSubmit() {
    if (!isRunning.value && isRoleplayMessageEditing()) {
        showTavernToast('先保存或取消当前楼层编辑', { tone: 'info', durationMs: 2200 });
        return;
    }
    if (!isRunning.value && isPhoneSendingForSession()) {
        warnPhoneWorkInProgress();
        return;
    }
    chatRunController.handleChatSubmit();
}

async function runOnce(options: Parameters<typeof chatRunController.runOnce>[0] = {}) {
    if (!isRunning.value && isRoleplayMessageEditing()) {
        showTavernToast('先保存或取消当前楼层编辑', { tone: 'info', durationMs: 2200 });
        return;
    }
    if (!isRunning.value && isPhoneSendingForSession()) {
        warnPhoneWorkInProgress();
        return;
    }
    await chatRunController.runOnce(options);
}

function clearRuntimeAssistantLiveState() {
    chatRunController.clearRuntimeAssistantLiveState();
}

function clearManagerLiveProtocolState(sessionId = '') {
    managerAssistantLiveController.clearSession(sessionId);
}

async function runManagerQuestion(
    managerSessionId: string,
    text: string,
    options: {
        historyBeforeOrder?: number;
        replaceOrders?: number[];
    } = {},
): Promise<boolean> {
    const question = String(text || '').trim();
    if (!managerSessionId || !question) {return false;}
    const managerSession = sessions.value.find((session) => session.id === managerSessionId)
        || (selectedSessionId.value === managerSessionId ? selectedSession.value : null);
    let managerTurn = Number(normalizeTavernSessionState(managerSession?.state || {}).turn || 0);
    let managerContextSnapshot = managerSession
        ? buildSessionContextSnapshotBase(managerSession)
        : {};
    const controller = new AbortController();
    cancelAssistantChatContextMeterRefresh();
    managerAssistantControllersBySession.set(managerSessionId, controller);
    managerAssistantController.value = controller;
    isManagerAssistantRunning.value = true;
    isManagerAssistantCancelling.value = false;
    managerInputStatus.value = '运行中';
    managerAutoScroll.value = true;
    let userMessageAppended = false;
    let liveRun: TavernAssistantChatLiveRun | null = null;
    let protocolResultPersisted = false;
    const ownsManagerUi = () => (
        managerAssistantController.value === controller
        && selectedSessionId.value === managerSessionId
    );
    try {
        const requestConfig = agentConfig.value;
        assertXbTavernProviderReady(requestConfig, { role: 'delegate' });
        const [writeContext, storedSession] = await Promise.all([
            prepareXbTavernAssistantChatWriteContext(managerSessionId),
            getTavernSession(managerSessionId),
        ]);
        if (!storedSession) {throw new Error('session_missing');}
        managerTurn = Number(normalizeTavernSessionState(storedSession.state || {}).turn || 0);
        managerContextSnapshot = buildSessionContextSnapshotBase(storedSession);
        const historyBeforeOrder = Number(options.historyBeforeOrder);
        const historyBeforeTurn = Number.isFinite(historyBeforeOrder)
            ? historyBeforeOrder <= 0
                ? []
                : await listTavernAssistantChatMessagesInRange(managerSessionId, 0, Math.floor(historyBeforeOrder) - 1)
            : await listTavernAssistantChatMessages(managerSessionId);
        const replaceOrders = [...new Set((options.replaceOrders || [])
            .map((order) => Number(order))
            .filter((order) => Number.isInteger(order) && order >= 0))];
        let userMessage: TavernAssistantChatMessageRecord | null = null;
        if (!replaceOrders.length) {
            userMessage = await appendTavernAssistantChatMessage(managerSessionId, {
                role: 'user',
                content: question,
            });
            userMessageAppended = true;
            clearManagerPendingUserMessage(managerSessionId);
            if (selectedSessionId.value === managerSessionId) {
                appendAssistantChatMessageProjection(userMessage);
            }
        }
        const budget = await ensureTavernAssistantChatBudget({
            sessionId: managerSessionId,
            agentConfig: requestConfig,
            assistantPreset: activeAssistantPreset.value,
            contextSnapshot: managerContextSnapshot,
            question,
            history: historyBeforeTurn,
            signal: controller.signal,
            onCompactionStart: (snapshot) => {
                if (!ownsManagerUi()) {return;}
                updateManagerCompactionOverlay({
                    id: `manager-compaction-${Date.now()}`,
                    active: true,
                    resolved: false,
                    currentTokens: snapshot.currentTokens,
                    fixedTokens: snapshot.fixedTokens || 0,
                    historyTokens: snapshot.historyTokens || 0,
                    yieldTokens: snapshot.yieldTokens || 0,
                    triggerTokens: snapshot.triggerTokens,
                    status: snapshot.status,
                });
            },
            onCompactionProgress: (snapshot) => {
                if (!ownsManagerUi()) {return;}
                updateManagerCompactionOverlay({
                    currentTokens: snapshot.currentTokens,
                    fixedTokens: snapshot.fixedTokens || 0,
                    historyTokens: snapshot.historyTokens || 0,
                    yieldTokens: snapshot.yieldTokens || snapshot.currentTokens,
                    triggerTokens: snapshot.triggerTokens,
                    status: snapshot.status,
                });
            },
            onCompactionComplete: (snapshot) => {
                if (!ownsManagerUi()) {return;}
                updateManagerCompactionOverlay({
                    resolved: true,
                    currentTokens: snapshot.currentTokens,
                    fixedTokens: snapshot.fixedTokens || 0,
                    historyTokens: snapshot.historyTokens || 0,
                    yieldTokens: snapshot.yieldTokens || snapshot.currentTokens,
                    triggerTokens: snapshot.triggerTokens,
                    status: snapshot.status,
                });
                scheduleManagerCompactionOverlayHide();
            },
            onCompactionUnable: (snapshot) => {
                if (!ownsManagerUi()) {return;}
                updateManagerCompactionOverlay({
                    resolved: true,
                    currentTokens: snapshot.currentTokens,
                    fixedTokens: snapshot.fixedTokens || 0,
                    historyTokens: snapshot.historyTokens || 0,
                    yieldTokens: snapshot.yieldTokens || snapshot.currentTokens,
                    triggerTokens: snapshot.triggerTokens,
                    status: snapshot.status,
                });
                scheduleManagerCompactionOverlayHide();
            },
        });
        if (ownsManagerUi()) {
            assistantChatBudgetTokens.value = budget.currentTokens;
            assistantChatBudgetPending.value = false;
        }
        if (!budget.canProceed) {
            throw new Error('助手上下文超过当前模型的可用输入上限，当前请求没有发送。');
        }
        const compactedOrders = budget.removedOrders || [];
        if (replaceOrders.length) {
            const [replacementUserMessage] = await replaceTavernAssistantChatMessages(
                managerSessionId,
                [...new Set([...replaceOrders, ...compactedOrders])],
                [{ role: 'user', content: question }],
            );
            if (!replacementUserMessage) {throw new Error('assistant_chat_replace_failed');}
            userMessage = replacementUserMessage;
            userMessageAppended = true;
            clearManagerPendingUserMessage(managerSessionId);
            if (selectedSessionId.value === managerSessionId) {
                replaceAssistantChatProjectionSuffix(replacementUserMessage);
            }
        } else if (compactedOrders.length) {
            await deleteTavernAssistantChatMessages(managerSessionId, compactedOrders);
            if (selectedSessionId.value === managerSessionId) {
                removeAssistantChatMessageProjections(compactedOrders);
            }
        }
        if (!userMessage) {throw new Error('assistant_chat_user_message_missing');}
        if (selectedSessionId.value === managerSessionId) {
            refreshAssistantChatProjectionNonFatal(managerSessionId, '请求记录已保存');
        }
        liveRun = managerAssistantLiveController.startRun(managerSessionId);
        const result = await runXbTavernAssistantChat({
            sessionId: managerSessionId,
            agentConfig: requestConfig,
            assistantPreset: activeAssistantPreset.value,
            contextSnapshot: managerContextSnapshot,
            question,
            history: budget.history,
            preparedMessages: budget.messages,
            turn: managerTurn,
            signal: controller.signal,
            writeContext,
            onProtocolEvent: liveRun.onProtocolEvent,
            onStreamProgress: liveRun.onStreamProgress,
        });
        const changedFiles = [...(result.changedFiles || [])];
        const changedStates = [...(result.changedStates || [])];
        const finalText = String(result.text || '').trim()
            || (controller.signal.aborted ? '已停止。' : result.error || '没有返回内容。');
        await liveRun.persistResult(result.protocolMessages, finalText, {
            provider: result.provider,
            model: result.model,
            finishReason: result.ok ? 'stop' : controller.signal.aborted ? 'aborted' : 'error',
            error: result.ok ? false : true,
        });
        protocolResultPersisted = true;
        const projectionResults = await Promise.allSettled([
            refreshAssistantChat(managerSessionId, { preserveDetachedWindow: true }),
            refreshSettledManagerDomains(managerSessionId, { changedFiles, changedStates }),
        ]);
        const projectionErrors = projectionResults.filter((item) => item.status === 'rejected');
        if (projectionErrors.length) {
            console.error('[小白酒馆] 助手回复已保存，但页面投影刷新失败', projectionErrors);
            if (ownsManagerUi()) {
                managerInputStatus.value = '已保存，显示刷新失败';
                showTavernToast('助手回复已保存，但页面显示刷新失败；重新进入会话会重新读取。', {
                    tone: 'warning',
                    durationMs: 7000,
                });
            }
        } else if (ownsManagerUi()) {
            managerInputStatus.value = result.ok || controller.signal.aborted ? '' : '失败';
        }
        return true;
    } catch (error) {
        clearManagerPendingUserMessage(managerSessionId);
        if (protocolResultPersisted) {
            console.error('[小白酒馆] 助手回复已保存，后续处理失败', error);
            if (ownsManagerUi()) {managerInputStatus.value = '已保存，刷新失败';}
            return true;
        }
        if (!userMessageAppended && !options.replaceOrders?.length && selectedSessionId.value === managerSessionId && !managerInputDraft.value.trim()) {
            managerInputDraft.value = question;
            observeBackgroundTask(nextTick(() => resizeManagerComposeTextarea()), { source: import.meta.url, operation: "runManagerQuestion" });
        }
        if (!userMessageAppended) {
            if (ownsManagerUi()) {managerInputStatus.value = controller.signal.aborted ? '' : '失败';}
            return false;
        }
        try {
            if (controller.signal.aborted) {
                const stoppedMessage = await appendTavernAssistantChatMessage(managerSessionId, {
                    role: 'assistant',
                    content: '已停止。',
                    finishReason: 'aborted',
                });
                if (selectedSessionId.value === managerSessionId) {
                    appendAssistantChatMessageProjection(stoppedMessage);
                    refreshAssistantChatProjectionNonFatal(managerSessionId, '停止记录已保存');
                }
                if (ownsManagerUi()) {managerInputStatus.value = '';}
            } else {
                const errorText = error instanceof Error ? error.message : String(error || 'assistant_failed');
                const failedMessage = await appendTavernAssistantChatMessage(managerSessionId, {
                    role: 'assistant',
                    content: errorText,
                    error: true,
                    finishReason: 'error',
                });
                if (selectedSessionId.value === managerSessionId) {
                    appendAssistantChatMessageProjection(failedMessage);
                    refreshAssistantChatProjectionNonFatal(managerSessionId, '失败记录已保存');
                }
                if (ownsManagerUi()) {managerInputStatus.value = '失败';}
            }
        } catch (persistenceError) {
            console.error('[小白酒馆] 助手失败终态记录保存失败', persistenceError);
            if (ownsManagerUi()) {
                managerInputStatus.value = '失败，记录未保存';
                showTavernToast('助手运行失败，且失败记录未能保存。', { tone: 'warning', durationMs: 6500 });
            }
        }
        return true;
    } finally {
        liveRun?.clear();
        if (managerAssistantControllersBySession.get(managerSessionId) === controller) {
            managerAssistantControllersBySession.delete(managerSessionId);
        }
        if (managerAssistantController.value === controller) {
            managerAssistantController.value = null;
            isManagerAssistantCancelling.value = false;
            isManagerAssistantRunning.value = false;
        }
    }
}

async function sendManagerQuestion(
    managerSessionId: string,
    text: string,
    options: {
        historyBeforeOrder?: number;
        replaceOrders?: number[];
    } = {},
): Promise<boolean> {
    const question = String(text || '').trim();
    if (!managerSessionId || !question) {return false;}
    const locked = await withTavernAssistantChatRunLock(
        managerSessionId,
        () => runManagerQuestion(managerSessionId, question, options),
    );
    if (locked.acquired) {return locked.value;}
    clearManagerPendingUserMessage(managerSessionId);
    if (!options.replaceOrders?.length
        && selectedSessionId.value === managerSessionId
        && !managerInputDraft.value.trim()
    ) {
        managerInputDraft.value = question;
        observeBackgroundTask(nextTick(() => resizeManagerComposeTextarea()), { source: import.meta.url, operation: "sendManagerQuestion" });
    }
    managerInputStatus.value = '助手正在处理上一条消息';
    showTavernToast('这个会话的助手正在运行，请等它完成后再发送。', { tone: 'info', durationMs: 3500 });
    return false;
}

function abortManagerAssistantForSession(sessionId = ''): void {
    const id = String(sessionId || '').trim();
    const controller = managerAssistantControllersBySession.get(id);
    if (!controller) {return;}
    if (managerAssistantController.value === controller) {
        isManagerAssistantCancelling.value = true;
        managerInputStatus.value = '正在停止...';
    }
    controller.abort();
}

async function handleManagerSubmit() {
    if (isManagerAssistantRunning.value) {
        if (!isManagerAssistantCancelling.value) {
            isManagerAssistantCancelling.value = true;
            managerInputStatus.value = '正在停止...';
        }
        managerAssistantController.value?.abort();
        return;
    }
    if (isPhoneSendingForSession()) {
        warnPhoneWorkInProgress('手机消息正在等待回复，稍后再联系助手。');
        return;
    }
    const text = managerInputDraft.value.trim();
    if (!text || !selectedSessionId.value) {return;}
    const managerSessionId = selectedSessionId.value;
    managerInputDraft.value = '';
    observeBackgroundTask(nextTick(() => resizeManagerComposeTextarea()), { source: import.meta.url, operation: "handleManagerSubmit" });
    setManagerPendingUserMessage(managerSessionId, text);
    managerInputStatus.value = '准备中';
    await sendManagerQuestion(managerSessionId, text);
}

async function clearAssistantChatHistory() {
    const sessionId = String(selectedSessionId.value || '').trim();
    if (!sessionId || isManagerAssistantRunning.value || (!managerChatItems.value.length && !managerChatHasMore.value)) {return;}
    const confirmed = await confirmTavernDialog({
        title: '清空助手对话',
        message: '清空当前会话里的全部助手聊天记录？已经写入的记忆、地图、状态和任务不会撤销。',
        confirmText: '清空对话',
        tone: 'danger',
    });
    if (!confirmed || selectedSessionId.value !== sessionId) {return;}

    await clearTavernAssistantChatMessages(sessionId);
    if (selectedSessionId.value !== sessionId) {return;}
    clearManagerCompactionOverlayHideTimer();
    managerCompactionOverlay.value = null;
    clearManagerLiveProtocolState(sessionId);
    clearManagerPendingUserMessage(sessionId);
    managerChatItems.value = [];
    managerChatHasMore.value = false;
    managerChatHasNewer.value = false;
    refreshAssistantChatContextMeter({ immediate: true });
    managerInputStatus.value = '';
    managerAutoScroll.value = true;
    if (editingManagerMessageKey.value.startsWith(`manager:${sessionId}:`)) {
        cancelEditMessage();
    }
    clearManagerMessageFeedback(sessionId);
    showTavernToast('助手对话已清空');
    observeBackgroundTask(nextTick(() => scrollManagerToBottom(true)), { source: import.meta.url, operation: "clearAssistantChatHistory" });
}

watch([
    () => String(selectedSessionId.value || '').trim(),
    () => assistantChatContextMeterConfigSignature(agentConfig.value),
    () => assistantChatContextMeterConfigSignature(activeAssistantPreset.value),
], () => {
    refreshAssistantChatContextMeter({ immediate: true });
}, { immediate: true });

watch(managerInputDraft, () => {
    if (isManagerAssistantRunning.value) {return;}
    refreshAssistantChatContextMeter();
});

watch([
    () => visibleChatMessages.value.length,
    () => chatMessageWindow.value.startIndex,
    () => visibleChatMarkdownSignature.value,
    () => runtimePendingUserMessage.value,
    () => htmlRenderEnabled.value,
    () => homeThemeDark.value,
    () => activeView.value,
    () => chatFocus.value,
], () => {
    if (activeView.value === 'chat' && chatFocus.value === 'chat') {
        observeBackgroundTask(nextTick(() => {
            enhanceChatMarkdown();
            updateChatScrollButtons();
        }), { source: import.meta.url, operation: "callback" });
    }
});

watch([
    () => runtimeText.value,
    () => runtimeThoughtsSignature.value,
    () => runtimeActionCheckSignature.value,
    () => isRunning.value,
    () => activeView.value,
    () => chatFocus.value,
    () => selectedSessionId.value,
    () => currentNativeCharacterId.value,
    () => selectedSessionLatestAssistantOrder.value,
    () => roleLabel('assistant'),
], () => {
    syncRuntimeDisplayProjectionRequests();
}, { immediate: true });

watch([
    runtimeDisplayRenderProjection,
    runtimeDisplayThoughtBlocks,
], () => {
    if (activeView.value !== 'chat' || chatFocus.value !== 'chat') {return;}
    observeBackgroundTask(nextTick(() => {
        updateChatScrollButtons();
    }), { source: import.meta.url, operation: "callback" });
});

watch([
    () => visibleManagerChatItems.value.length,
    () => visibleManagerMarkdownSignature.value,
    () => managerPendingUserMarkdownSignature.value,
    () => managerWorkMarkdownSignature.value,
    () => isManagerAssistantRunning.value,
    () => homeThemeDark.value,
    () => activeView.value,
    () => chatFocus.value,
], () => {
    if (activeView.value === 'chat' && chatFocus.value === 'manager') {
        scrollManagerToBottom();
        observeBackgroundTask(nextTick(() => {
            enhanceManagerMarkdown();
            updateManagerScrollButtons();
        }), { source: import.meta.url, operation: "callback" });
    }
});

watch(() => liveManagerMarkdownSignature.value, () => {
    if (activeView.value !== 'chat' || chatFocus.value !== 'manager') {return;}
    scrollManagerToBottom();
    observeBackgroundTask(nextTick(() => updateManagerScrollButtons()), { source: import.meta.url, operation: "callback" });
});

watch([
    () => chatMessageWindowLimit.value,
    () => selectedSessionMessageWindowOffsetFromEnd.value,
], () => {
    sessionController.handleChatMessageWindowStateChanged();
});

watch(() => selectedSessionId.value, (nextSessionId, previousSessionId) => {
    assistantChatRefreshSerial += 1;
    cancelMemoryContentSearch();
    managerChatItems.value = [];
    managerChatHasMore.value = false;
    managerChatHasNewer.value = false;
    assistantChatBudgetTokens.value = null;
    if (previousSessionId && previousSessionId !== nextSessionId) {
        if (editingMessageKey.value.startsWith(`${previousSessionId}:`)) {
            editingMessageKey.value = '';
        }
        abortManagerAssistantForSession(previousSessionId);
        clearManagerCompactionOverlayHideTimer();
        managerCompactionOverlay.value = null;
        clearManagerLiveProtocolState(previousSessionId);
        clearManagerPendingUserMessage(previousSessionId);
        clearManagerMessageFeedback(previousSessionId);
        if (editingManagerMessageKey.value.startsWith(`manager:${previousSessionId}:`)) {
            cancelEditMessage();
        }
        managerInputStatus.value = '';
    }
    resetChatMessageWindowState();
    chatAutoScroll.value = true;
    managerAutoScroll.value = true;
    memoryFileSearchText.value = '';
    memoryFileGroupVisibleLimits.value = {};
    observeBackgroundTask(nextTick(() => {
        placeChatAtBottomForNewContext();
        scrollManagerToBottom(true);
    }), { source: import.meta.url, operation: "callback" });
});

watch([
    () => String(selectedSessionId.value || '').trim(),
    () => String(selectedMemoryFileEntry.value?.path || '').trim(),
    () => Number(selectedMemoryFileEntry.value?.updatedAt) || 0,
    () => Number(selectedMemoryFileEntry.value?.contentLength) || 0,
], async ([sessionId, nextPath]) => {
    if (!nextPath) {
        if (memoryEditorDirty.value) {
            memoryEditorStatus.value = '当前档案已变化，草稿仍保留';
            return;
        }
        invalidateMemoryFileRecordLoad();
        loadMemoryFileIntoEditor(null);
        return;
    }
    if (memoryEditorLoadedPath.value === nextPath && (memoryEditorMode.value === 'edit' || memoryEditorDirty.value)) {
        if (selectedMemoryFileRecord.value?.sessionId !== selectedSessionId.value) {
            selectedMemoryFileRecord.value = null;
        }
        if (memoryEditorDirty.value) {
            memoryEditorStatus.value = '档案已刷新，当前草稿仍保留';
        }
        return;
    }
    const loaded = await loadSelectedMemoryFileRecord(nextPath);
    if (String(selectedSessionId.value || '').trim() !== sessionId) {return;}
    if (String(selectedMemoryFilePath.value || '') !== nextPath) {return;}
    loadMemoryFileIntoEditor(loaded);
}, { immediate: true });

watch(homeThemeDark, (isDark) => {
    try {
        globalThis.localStorage?.setItem(TAVERN_THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch (caughtError) {
        console.warn({ source: import.meta.url, operation: "module" }, caughtError);
    }
});

const shellContext = {
    activeView,
    alertTavernDialog,
    chatFocus,
    confirmTavernDialog,
    homeThemeDark,
    openPromptInspector,
    postToHost,
    promptTavernDialog,
    rememberBrokenAvatar,
    shortText,
} satisfies TavernShellContext;

const sessionContext = {
    branchCurrentChatSession,
    chatMessages,
    chatMessageWindow,
    createNewChatSession,
    currentAssistantFloor,
    currentChatCharacterSessions,
    removeSession,
    selectedCharacterSessions,
    selectedSessionId,
    selectSession,
    sessionDisplayTitle,
    sessionFloorLabel,
    sessions,
    visibleChatMessages,
} satisfies TavernSessionContext;

const characterContext = {
    avatarAvailable,
    backupSelectedCharacterArchive,
    batchSize: CHARACTER_ARCHIVE_BATCH_SIZE,
    characterArchiveSyncState,
    clearCharacterArchiveSyncState,
    clearSelection: clearCharacterSelection,
    characterWorldbookBusy,
    characterWorldbookState,
    characters: characterCards,
    enterSelected: enterSelectedCharacter,
    filteredCount: computed(() => filteredCharacterCards.value.length),
    hiddenCount: hiddenCharacterCount,
    liveCharacterKey,
    loadMore: loadMoreCharacters,
    movePreview: moveCharacterPreview,
    openCharacterWorldbook: openSelectedCharacterWorldbook,
    pendingCharacterSessionKey,
    pendingError: pendingCharacterError,
    pendingPreviewCharacterKey: pendingCharacterPreviewKey,
    refresh: refreshCharacterList,
    rememberBrokenAvatar,
    restoreSelectedCharacterArchive,
    searchText: characterSearchText,
    select: selectCharacterForPreview,
    selectFirstVisible: selectFirstVisibleCharacter,
    selectGreeting: selectCharacterGreeting,
    selectLastVisible: selectLastVisibleCharacter,
    selectedCharacter: selectedCharacterPreview,
    selectedGreetingIndex: selectedCharacterGreetingIndex,
    shortText,
    syncWorldbookState: syncCharacterWorldbookState,
    visibleCharacters: visibleCharacterCards,
} satisfies TavernCharacterContext;

const chatContext = {
    actionFeedback,
    cancelEditMessage,
    canEditMessage,
    canRerunLatestAssistant,
    canSendMessage,
    currentAuthorNote,
    chatAutoScroll,
    chatFocus,
    chatLayout,
    chatComposeTextareaRef,
    chatScrollControlsActive,
    chatScrollContentRef,
    chatScrollRef,
    chatSubtitle,
    copyMessage,
    currentUserMessage,
    deleteMessageTurn,
    displayMessageContent,
    displayMessageRenderProjection,
    displayMessageThoughtBlocks,
    displayRuntimeRenderProjection,
    displayRuntimeThoughtBlocks,
    displayCharacterName,
    displayUserName: userName,
    enhanceMarkdownRoot,
    formatMessageTime,
    handleChatScroll,
    handleChatSubmit,
    handleChatTouchMove,
    handleChatTouchStart,
    handleChatWheel,
    handleComposeInput,
    handleComposeKeydown,
    isEditingMessage,
    isCancellingRun,
    isRunning,
    markdownSignature,
    htmlRenderEnabled,
    messageKey,
    normalizeTavernSessionState,
    renderChatMarkdown,
    renderUncachedMarkdown,
    rerollLatestAssistant,
    revealOlderChatMessages,
    revealNewerChatMessages,
    releaseMarkdownRootResources,
    roleLabel,
    runtimeStatusElapsedSeconds,
    runtimeStatusLabel,
    runtimeStatusStartedAt,
    runtimeUserMessageVisible,
    runtimeAssistantMessageKey,
    runtimePendingUserMessage,
    saveEditMessage,
    jumpChatToBottom,
    scrollChatToTop,
    saveCurrentAuthorNote,
    showChatScrollBottom,
    showChatScrollTop,
    startEditMessage,
    thoughtBlocks,
    thoughtSummaryLabel,
    updateChatScrollButtons,
    visibleCharacterAvatar,
    visibleUserAvatar,
} satisfies TavernChatContext;

const managerContext = {
    activeMemoryFiles,
    assistantChatContextLabel,
    assistantChatContextUsage,
    archivedManagerRuns,
    canEditManagerMessage,
    canClearAssistantChat,
    clearAssistantChatHistory,
    canRerunManagerMessage,
    canSendManagerMessage,
    copyManagerMessage,
    currentManagerWorkRun,
    deleteManagerMessageTurn,
    editingMessageDraft,
    enhanceManagerMarkdown,
    formatRunActivityLine,
    formatRunIssueLine,
    formatRunInputLine,
    formatRunMapLine,
    formatRunMemoryLine,
    formatRunModelLine,
    handleEditInput,
    handleManagerComposeKeydown,
    handleManagerComposeInput,
    handleManagerEditKeydown,
    handleManagerScroll,
    handleManagerSubmit,
    handleManagerTouchMove,
    handleManagerTouchStart,
    handleManagerWheel,
    hiddenManagerRunCount,
    isEditingManagerMessage,
    isEditingManagerMessageDirty,
    isManagerRunRetrying,
    isManagerAssistantCancelling,
    isManagerAssistantRunning,
    liveManagerAssistantDraft,
    liveManagerToolRound: visibleManagerLiveToolRound,
    loadManagerMessageThoughts,
    managerActionFeedback,
    managerAutoScroll,
    managerBusy,
    managerCompactionOverlay,
    managerComposeTextareaRef,
    managerInputDraft,
    managerInputStatus,
    managerChatHasMore,
    managerChatHasNewer,
    managerPendingUserMessage: visibleManagerPendingUserMessage,
    managerRuns,
    managerRunDisplayStatus,
    managerRunTone,
    managerScrollControlsActive,
    managerScrollRef,
    managerWorkRef,
    managerStatusLabel,
    managerToolStatusLabel,
    managerToolTone,
    managerToolTraceItems,
    memoryFileDisplayName,
    memoryFiles,
    memoryIndexStatusLine,
    retryManagerRun,
    revealOlderManagerMessages,
    revealNewerManagerMessages,
    rerunFromManagerMessage: async (message) => {
        await rerunFromManagerMessage(message);
    },
    saveEditManagerMessage,
    scrollManagerToBottom,
    scrollManagerToTop,
    selectedMemoryFile,
    showManagerScrollBottom,
    showManagerScrollTop,
    startEditManagerMessage,
    toolTraceSummary,
    updateManagerScrollButtons,
    visibleManagerChatItems,
} satisfies TavernManagerContext;

const memoryContext = {
    activeMemoryFiles,
    commitAcceptedState,
    commitUserAcceptedState,
    discardMemoryDraft,
    enterMemoryEditMode,
    expandMemoryFileGroup,
    formatMemoryFileMeta,
    markdownSignature,
    MEMORY_FILE_BATCH_SIZE,
    MEMORY_TURN_BATCH_SIZE,
    memoryDirectoryGroups,
    memoryEditorDirty,
    memoryEditorDocumentAvailable,
    memoryEditorDraft,
    memoryEditorLoadedPath,
    memoryEditorMode,
    memoryEditorReadOnly,
    memoryEditorStatus,
    memoryFileDisplayName,
    memoryFileKindLabel,
    memoryFiles,
    memoryFileSearchText,
    memoryFileStatusLabel,
    previewMemoryDraft,
    renderChatMarkdown,
    saveSelectedMemoryFile,
    selectedMemoryFileEntry,
    selectedMemoryFile,
    selectedMemoryFilePath,
    selectMemoryFile,
} satisfies TavernMemoryContext;

const workspaceContext = {
    activeMemoryFiles,
    activeMapDocId,
    atlasActiveLocationKey,
    atlasStateDocument,
    atlasLatestPatchSummary,
    chatWorkspacePanel,
    displayUserName: userName,
    mapStateDocuments,
    mapStateDocument,
    mapStatePatches,
    mapStatePatchCount,
    mapStateTimelineAvailable,
    loadMapTimelinePatches,
    materialSymbolFontReady,
    materialSymbolFontStatus,
    statusFieldDeltas,
    statusStateDocument,
    saveSessionContract,
    sessionContract,
    visibleUserAvatar,
} satisfies TavernWorkspaceContext;

const appUiContext = {
    shell: shellContext,
    character: characterContext,
    session: sessionContext,
    draw: drawContext,
    chat: chatContext,
    phone: phoneContext,
    manager: managerContext,
    memory: memoryContext,
    workspace: workspaceContext,
    settings: settingsContext,
} satisfies TavernAppUiContext;

provide(TAVERN_APP_UI_CONTEXT, appUiContext);

async function runPostReadyStartupTasks() {
    reportStartupProgress(91, 'worldbookCacheReset');
    try {
        await resetTavernWorldbookCache({ mode: 'migration' });
    } catch (error) {
        console.warn('[LittleWhiteBox/tavern] Failed to reset stale worldbook cache', error);
        statusText.value = describeError(error);
    }
    reportStartupProgress(92, 'refreshPresets');
    const startupResults = await Promise.allSettled([
        refreshPresets(),
        refreshSessions(),
    ]);
    const firstError = startupResults.find((result) => result.status === 'rejected');
    if (firstError?.status === 'rejected') {
        statusText.value = describeError(firstError.reason);
    }
    syncApiSettingsConfigFromAgentConfig();
    if (activeView.value === 'settings' && activeSettingsWorkspace.value === 'api') {
        await nextTick(renderApiSettingsPanel);
    }
    if (activeView.value === 'settings' && activeSettingsWorkspace.value === 'chatPreset') {
        observeBackgroundTask(syncChatPresetFromHost(), { source: import.meta.url, operation: "runPostReadyStartupTasks" });
    }
    if (activeView.value === 'settings' && activeSettingsWorkspace.value === 'worldbooks') {
        observeBackgroundTask(syncWorldbooksFromHost(), { source: import.meta.url, operation: "runPostReadyStartupTasks" });
    }
    if (activeView.value === 'settings' && activeSettingsWorkspace.value === 'regex') {
        observeBackgroundTask(refreshRegexFromHost(), { source: import.meta.url, operation: "runPostReadyStartupTasks" });
    }
    if (activeView.value === 'settings' && activeSettingsWorkspace.value === 'base') {
        observeBackgroundTask(loadTavernUsers(), { source: import.meta.url, operation: "runPostReadyStartupTasks" });
    }
    if (activeView.value === 'settings' && activeSettingsWorkspace.value === 'characters') {
        observeBackgroundTask(refreshCharacterList(), { source: import.meta.url, operation: "runPostReadyStartupTasks" });
    }
    if (selectedSessionId.value) {
        observeBackgroundTask(syncSessionCharacterContextSafely({ sessionId: selectedSessionId.value, force: true }), { source: import.meta.url, operation: "runPostReadyStartupTasks" });
    }
    if (activeView.value === 'chat' && chatFocus.value === 'chat') {
        placeChatAtBottomForNewContext();
    }
    reportStartupProgress(100, 'enterTavern');
}

onMounted(async () => {
    hostBridge.mount();
    document.addEventListener('focusin', handleKeyboardViewportFocus, true);
    document.addEventListener('focusout', handleKeyboardViewportFocus, true);
    if (activeView.value === 'settings' && activeSettingsWorkspace.value === 'api') {
        observeBackgroundTask(nextTick(renderApiSettingsPanel), { source: import.meta.url, operation: "callback" });
    }
    syncApiSettingsConfigFromAgentConfig();
    await nextTick();
    hostBridge.postToHost('xb-tavern:frame-ready');
    observeBackgroundTask(drawContext.refreshTavernDrawStatus(), { source: import.meta.url, operation: "callback" });
});

onUnmounted(() => {
    document.removeEventListener('focusin', handleKeyboardViewportFocus, true);
    document.removeEventListener('focusout', handleKeyboardViewportFocus, true);
    cancelMemoryContentSearch();
    hostBridge.dispose(new Error('tavern_unmounted'));
    disposeMarkdownTools();
    clearRuntimeAssistantLiveState();
    drawContext.clearCooldownTimer();
    setHostChatCompletionsRequestHeadersProvider(null);
    chatRunController.abortActiveRun();
    managerAssistantControllersBySession.forEach((controller) => controller.abort());
    managerAssistantControllersBySession.clear();
    managerAssistantController.value = null;
    cancelAssistantChatContextMeterRefresh({ clear: true });
    clearManagerLiveProtocolState();
    clearManagerPendingUserMessage();
    clearManagerMessageFeedback();
    managerCompactionOverlay.value = null;
    isManagerAssistantRunning.value = false;
    isManagerAssistantCancelling.value = false;
    drawContext.abortAllJobs();
    chatScrollPane.cleanup();
    managerScrollPane.cleanup();
    if (tavernToastTimer) {
        window.clearTimeout(tavernToastTimer);
        tavernToastTimer = null;
    }
    clearDisplayRegexCache();
    clearManagerCompactionOverlayHideTimer();
    clearPendingCharacterSession();
});
</script>

<template>
  <main
    class="xb-tavern xb-os-shell"
    :class="{ 'is-home-view': activeView === 'home' || activeView === 'about', 'theme-dark': homeThemeDark, 'theme-light': !homeThemeDark }"
    :data-chat-font-size="tavernDisplaySettings.chatFontSize"
    :style="rootTypographyStyle"
  >
    <section class="xb-os-stage">
      <TavernHomePage
        v-if="activeView === 'home'"
        :dark="homeThemeDark"
        :has-session="canResumeSelectedSession"
        :subtitle="chatSubtitle"
        :character-count="characterCards.length"
        @toggle-theme="homeThemeDark = !homeThemeDark"
        @exit="postToHost('xb-tavern:close')"
        @enter="handleHomePrimaryAction"
        @open-characters="openCharacterSelect"
        @open-settings="openSettingsWorkspace"
        @open-about="activeView = 'about'"
      />

      <TavernAboutPage
        v-if="activeView === 'about'"
        :dark="homeThemeDark"
        @toggle-theme="homeThemeDark = !homeThemeDark"
        @back="activeView = 'home'"
      />

      <TavernChatPage
        v-if="activeView === 'chat'"
      />

      <TavernSettingsPage
        v-if="activeView === 'settings'"
      />
    </section>

    <div
      v-if="tavernToast"
      :key="tavernToast.id"
      class="tavern-toast"
      :class="`tone-${tavernToast.tone}`"
      role="status"
      aria-live="polite"
    >
      {{ tavernToast.message }}
    </div>

    <TavernRequestLogModal
      v-if="showPromptInspector"
      v-model:tab="promptInspectorTab"
      v-model:simulate-input="simulateRequestInput"
      :last-request-raw-json="lastRequestRawJson"
      :last-request-snapshot="lastRequestSnapshot"
      :simulate-status="simulateRequestStatus"
      :simulate-error="simulateRequestError"
      :simulate-json="simulateRequestJson"
      @close="closePromptInspector"
      @simulate="simulateApiRequest"
    />

    <div
      v-if="characterWorldbookSelectionOpen"
      class="character-worldbook-picker-overlay"
      @click.self="closeCharacterWorldbookSelection"
    >
      <section class="character-worldbook-picker">
        <header>
          <strong>选择角色世界书</strong>
          <button
            type="button"
            class="worldbook-picker-close"
            aria-label="关闭"
            @click="closeCharacterWorldbookSelection"
          />
        </header>
        <div
          v-if="characterWorldbookStatus"
          class="worldbook-picker-status"
        >
          {{ characterWorldbookStatus }}
        </div>
        <div class="worldbook-picker-list">
          <button
            v-for="name in characterWorldbookSelectionOptions"
            :key="name"
            type="button"
            :disabled="characterWorldbookBusy"
            @click="bindSelectedCharacterWorldbook(name)"
          >
            {{ name }}
          </button>
        </div>
      </section>
    </div>

    <Teleport to="body">
      <div
        v-if="tavernDialog"
        class="tavern-dialog-overlay"
        :class="homeThemeDark ? 'theme-dark' : 'theme-light'"
        role="dialog"
        aria-modal="true"
        aria-labelledby="tavern-dialog-title"
        @click.self="handleTavernDialogBackdropClick"
        @keydown.esc="closeTavernDialog()"
        @keydown.tab="handleTavernDialogTab"
      >
        <form
          ref="tavernDialogPanelRef"
          class="tavern-dialog"
          :class="[`tone-${tavernDialog.tone}`, { 'is-attention': tavernDialogAttention }]"
          tabindex="-1"
          @submit.prevent="confirmOpenTavernDialog"
        >
          <header class="tavern-dialog-head">
            <div>
              <strong id="tavern-dialog-title">{{ tavernDialog.title }}</strong>
            </div>
            <button
              type="button"
              class="tavern-dialog-close"
              aria-label="关闭"
              @click="closeTavernDialog()"
            />
          </header>
          <div class="tavern-dialog-body">
            <p v-if="tavernDialog.message">
              {{ tavernDialog.message }}
            </p>
            <label
              v-if="tavernDialog.kind === 'prompt'"
              class="tavern-dialog-field"
            >
              <input
                ref="tavernDialogInputRef"
                v-model="tavernDialog.inputValue"
                type="text"
                :placeholder="tavernDialog.placeholder"
              >
            </label>
          </div>
          <footer class="tavern-dialog-actions">
            <button
              v-if="tavernDialog.kind !== 'alert'"
              ref="tavernDialogCancelRef"
              type="button"
              class="tavern-dialog-button secondary"
              @click="closeTavernDialog()"
            >
              {{ tavernDialog.cancelText }}
            </button>
            <button
              ref="tavernDialogPrimaryRef"
              type="submit"
              class="tavern-dialog-button primary"
            >
              {{ tavernDialogPrimaryText }}
            </button>
          </footer>
        </form>
      </div>
    </Teleport>
  </main>
</template>
