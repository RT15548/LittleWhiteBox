import { handleTextApiRequest } from '../text-api/host.js';
import { captureMemoryPlacement, createMemoryInjection } from './generate/injection-placement.js';
import { requestFloors, getMemoryToolProjection } from './generate/placement-host.js';
// ═══════════════════════════════════════════════════════════════════════════
// Story Summary - 主入口
//
// 稳定目标：
// 1) 自动隐藏由当前聊天长度、有效总结/向量边界和保留楼数共同决定
// 2) 关闭隐藏 / 功能 / 插件：立即恢复全部楼层，作废尚未完成的显隐任务
// 3) 加载 / 删除全量核对，日常增长差量校正；一次应用最终状态再保存
// 4) Prompt 注入：extension_prompts + IN_CHAT + depth（动态计算，最小为2）
// ═══════════════════════════════════════════════════════════════════════════

import { getContext } from './data/memory-context.js';
import { loadSharedAgentSettings, onSharedAgentSettingsSaved, saveSharedAgentSettings } from '../agent-core/settings-repository.js';
import { resolveExecutionProviderConfig } from '../agent-core/provider-resolution.js';
import { SUMMARY_AGENT_SCOPE } from './maintenance/settings.js';
import { pullServiceModels } from '../agent-core/model-list.js';
import {
    event_types,
    extension_prompts,
    extension_prompt_types,
    extension_prompt_roles,
    getExtensionPromptMaxDepth,
    chat_metadata,
} from "../../../../../../script.js";
import * as chatHost from "../../../../../../script.js";
import { EXT_ID, extensionFolderPath } from "../../core/constants.js";
import { getSafeViewportStyles, observeViewport } from '../../shared/common/viewport.js';
import { xbLog, CacheRegistry } from "../../core/debug-core.js";
import { createModuleEvents } from "../../core/event-manager.js";
import { postToIframe, isTrustedMessage } from "../../core/iframe-messaging.js";
import { createMessageButtonOwnership } from "../../core/message-button-ownership.js";
import { STORY_SUMMARY_TOGGLE_EVENT } from './runtime-events.js';
import { isXiaobaiMasterEnabled } from './runtime-gate.js';
import { initChatDeletionLifecycle } from './chat-deletion-lifecycle.js';
import { createMemoryMaintenanceHost } from './maintenance/host.js';
import { createSummaryDiagnostics } from './summary-diagnostics.js';
import { MEMORY_CHAT_MESSAGES } from './maintenance/chat-contract.js';
import { SUMMARY_FEEDBACK_COPY } from './feedback-copy.js';
import { SUMMARY_TRANSFER_COPY } from './transfer-copy.js';
import { summaryFailureReason } from './summary-failure.js';
import {
    clearEmbeddingFailureNotice,
    clearRecallFailureNotice,
    createRecallRetryNotice,
    notifyRecallFailure,
    notifySummaryStartupFailure,
    shouldNotifyMemoryFailure,
    runClearWithFeedback,
} from './user-feedback.js';
import { initAfterAiGate, notifyAfterAiHint, registerAfterAiHandler, waitForAfterAiReady } from "../../core/after-ai-gate.js";
import {
    commitIfSignalActive,
    createAbortError,
    mergeAbortSignals,
    throwIfSignalAborted,
} from "../../shared/common/abort-utils.js";
import {
    GENERATE_INTERCEPTOR_ORDER,
    registerGenerateInterceptor,
    unregisterGenerateInterceptor,
} from "../../shared/common/generate-interceptor.js";

// config/store
import {
    getSummaryPrompts,
    getSettings,
    getSummaryPanelConfig,
    getVectorConfig,
    saveVectorConfig,
    saveSummaryPanelConfig,
    saveSummaryPanelConfigVerified,
    loadConfigFromServer,
} from "./data/config.js";
import { changeSummaryConfig, synchronizeSummaryConfig } from './data/config-transitions.js';
import {
    getChatStorySummaryEnabled,
    resolveStorySummaryEnabled,
    setChatStorySummaryEnabled,
} from "./data/chat-toggle.js";
import {
    getSummaryStore,
    rollbackSummaryOnce,
    clearSummaryData,
    getRollbackOnceTargetEndMesId,
    isSummaryConsumable,
    isSummarySourceValid,
    getPublishedSummaryStore,
    extractRelationshipsFromFacts,
} from "./data/store.js";
import { commitSummaryMemory, readSummaryMemory, readPublishedSummaryMemory, getPublishedSummaryMemory, assertMemoryWritable, getMemoryCommitState, getPendingMemoryCommit, waitForMemoryCommit, stageDreamEventSources } from './data/memory-commit.js';
import { createDreamRuntime } from './dream/runtime.js';
import { watchNativeDreamCopy } from './dream/native-copy.js';
import { observeDreamHttpSave } from './dream/save-proof.js';
import { createDreamSourcePlan } from './dream/source-plan.js';
import { createDreamHostView } from './dream/host-view.js';
import { DREAM_FRAME } from './dream/protocol.js';
import { readMemorySources, projectSummarySources, pendingChunkBoundary } from './data/source-read.js';
import { usesStoryRecall } from './generate/recall-policy.js';
import { prepareImportedSummary, readSummaryPackageData, SUMMARY_MEMORY_PACKAGE } from './data/summary-import.js';
import { createFactIdAllocator } from './data/fact-identity.js';
import { mergeEditedFactsWithTimestamps } from './data/fact-edits.js';
import { memorySaveError } from './data/memory-copy.js';
import { normalizeCharacterAliases, replaceCharacterAliases } from "./data/character-aliases.js";
import { stampEditedCharacters } from "./data/character-edits.js";
import { normalizeEventMemoryRole, projectEditedSummaryEvents } from "./data/events.js";
import { isRelationFact, parseRelationTarget } from "./data/fact-predicates.js";
import { formatStorySummaryL2Events } from "./prompt-events.js";
import { projectStoryCharacters } from "./prompt-characters.js";
import { getAutoSummaryPlan } from './generate/summary-trigger.js';
import { getOpeningFloors, getSummarySourceStart, setOpeningFloors } from './data/summary-opening.js';
import { readSavedHeaderWithRetry } from './data/metadata-confirmation.js';
import { savedChatWithGroupHeader } from '../../shared/common/saved-chat-reader.js';
import { buildEventVectorText, selectMissingEventVectorPairs } from './vector/pipeline/event-vector-input.js';
import { createHideStateController, countOwnedHidden, HIDE_OWNERSHIP_CLAIMED_KEY } from './hide-state.js';
import { removesSuffix } from './data/source-operation.js';

// prompt text builder
import {
    buildVectorPromptText,
    buildNonVectorPromptText,
} from "./generate/prompt.js";
import {
    createRecallPrefetchCoordinator,
    getRecallPrefetchStartAction,
} from "./generate/recall-prefetch.js";
import { selectBestStoryMemoryResult } from "./generate/story-memory-result.js";
import { createRecallReuse, recallConfigKey, getRecallConfigChange } from './generate/recall-reuse.js';
import { createRecallDiagnostics, formatRecallDiagnostics, formatRecallReuseDiagnostics, recordRecallFallback } from './recall-diagnostics.js';
import { RECALL_TIMEOUT_REASONS, recallFailureNotice, recallCancellationNotice } from './generate/recall-failure.js';
import { runRequiredRecall } from './generate/required-recall.js';
import { isGenerating } from '../../shared/common/sillytavern-generation-state.js';

// summary generation
import { runSummaryGeneration } from "./generate/generator.js";
import { createSummaryGenerationCancelledError, isSummaryGenerationCancelledError } from "./generate/llm.js";

// vector service
import { getEngineFingerprint } from "./vector/utils/embedder.js";
import { embedForStorage, acknowledgeStoredEmbeddings, retryStoredEmbeddings, forgetStoredEmbeddings, hasOriginalEmbeddingReceipts, renameStoredEmbeddings } from './vector/runtime/embedding-receipts.js';
import { testL0Service } from "./vector/llm/llm-service.js";
import { testRerankService } from "./vector/llm/reranker.js";
import { buildVectorIntegrityIssues } from "./vector/integrity-policy.js";
import { planVectorRecovery, mergeVectorRecoveryFailures, classifyVectorRecoveryFailure } from './vector/integrity-recovery.js';
import { validateCurrentSources } from './vector/storage/current-source-validation.js';
import { createEmbeddingConnection } from './vector/embedding-connection.js';
import { createServiceTests } from './vector/service-tests.js';

// tokenizer
import { preload as preloadTokenizer, injectEntities, isReady as isTokenizerReady } from "./vector/utils/tokenizer.js";

// entity lexicon
import { getEntityVocabulary } from "./vector/retrieval/entity-lexicon.js";

import {
    getMeta,
    updateMeta,
    saveEventVectors as saveEventVectorsToDb,
    getEventVectorDescriptors,
    clearEventVectors,
    deleteEventVectorsByIds,
    clearAllChunks,
    clearChatData,
    saveChunks,
    saveChunkVectors,
    getStorageStats,
} from "./vector/storage/chunk-store.js";

import { getChunkBuildStatus } from "./vector/pipeline/chunk-builder.js";
import { cachedOwnerIds, renameOwnerCache } from './vector/storage/owner-lifecycle.js';
import { displayChatOwner, renameOwnerBackup } from './vector/storage/vector-io.js';
import { adoptLegacyCache } from './vector/storage/legacy-owner.js';
import { getMemorySourceEnd } from './data/memory-source-end.js';
import { runVectorMaintenance } from "./vector/pipeline/vector-workflow.js";
import { isL0FloorDeferred } from './vector/pipeline/l0-eligibility.js';
import { createVectorMaintenanceScheduler } from './vector/pipeline/maintenance-scheduler.js';
import { repairMissingChunks } from "./vector/pipeline/chunk-repair.js";
import { maintainChunks, noteChunkInspection } from './vector/pipeline/chunk-maintenance.js';
import {
    incrementalExtractAtoms,
    getL0VectorBuildStatus,
    vectorizeMissingStateAtoms,
    clearAllAtomsAndVectors,
    getAnchorStats,
    initStateIntegration,
} from "./vector/pipeline/state-integration.js";
import {
    clearStateVectors,
    getStateAtoms,
    getStateAtomsCount,
    getStateVectorsCount,
    saveStateVectors,
} from "./vector/storage/state-store.js";

// vector io
import { chunkMessage } from './vector/pipeline/chunk-text.js';
import { buildRAggregateText } from './vector/pipeline/state-vector-input.js';
import { inputDigest } from './vector/utils/vector-input-digest.js';
import { exportVectors, importVectors, backupToServer, restoreFromServer, fetchManifest, deleteServerBackup, isDeleteUnsupportedError, getBackupFilename } from "./vector/storage/vector-io.js";
import {
    clearRecallRuntime,
    getRecallRuntimeStats,
    refreshRecallRuntime,
    retainRecallRuntimeOnly,
    shutdownRecallRuntime,
    warmRecallRuntime,
} from "./vector/runtime/runtime.js";
import {
    VECTOR_WRITE_SCOPES,
    cancelEmbeddingWriteTasks,
    cancelVectorWriteOperation,
    captureMaintenanceSnapshot,
    claimWarningCooldown,
    clearWarningCooldowns,
    clearWarningCooldownsForChat,
    invalidateMaintenanceEpoch,
    isMaintenanceSnapshotCurrent,
    isVectorWriteSessionCurrent,
    resumeVectorWriteCoordinator,
    runVectorWriteTask,
    runVectorGenerationTask,
    shutdownVectorWriteCoordinator,
    waitForVectorWrites,
} from "./vector/runtime/maintenance-coordinator.js";

import { invalidateLexicalIndex, warmupIndex, addEventDocuments, addChunkDocuments, clearChunkDocuments, removeEventDocuments, removeDocumentsByFloor, replaceEventDocuments } from "./vector/retrieval/lexical-index.js";
import { trackVectorActivity } from './vector/runtime/vector-activity.js';
import { checkVectorCacheConsistency, recordVectorCacheDiagnostic } from './vector/storage/package/service.js';
import { orphanVectorIds } from './vector/utils/vector-source.js';
import { createMessageSourceTracker } from './data/message-sources.js';
import { getChatIdentity } from './data/chat-identity.js';
import { applySummarySectionEdit } from './data/section-edits.js';
import { applyGraphChoices, getArchiveCharacters } from './data/relation-graph.js';
import { sameMemory } from './maintenance/domain.js';
import { confirmEmptyDeletion, savedChatIsEmpty, retainSourceChange, synchronizeSourceCaches } from './data/source-sync.js';
import { observeDelname } from './data/delname.js';
import { initializeBranchMemory } from './data/branch-memory.js';
import { observeAsyncCallback, observeBackgroundTask } from '../../shared/common/async-errors.js';

const handleFrameMessageEvent = observeAsyncCallback(handleFrameMessage, { source: import.meta.url, operation: "handleFrameMessage" });


// ═══════════════════════════════════════════════════════════════════════════
// 常量
// ═══════════════════════════════════════════════════════════════════════════

const MODULE_ID = "storySummary";
const messageSources = createMessageSourceTracker();
const embeddingConnection = createEmbeddingConnection({
    synchronizeConfig: synchronizeSavedSummaryConfig,
    prepareRuntime: warmupActiveVectorCache,
    getVectorConfig,
    onStatus: state => postToFrame({ type: 'VECTOR_ONLINE_STATUS', target: 'embedding', ...state }),
});
const serviceTests = createServiceTests({
    probes: { l0: testL0Service, rerank: testRerankService },
    onStatus: (target, state) => postToFrame({ type: 'VECTOR_ONLINE_STATUS', target, ...state }),
});
const summaryDiagnostics = createSummaryDiagnostics();
const memoryMaintenance = createMemoryMaintenanceHost({
    hasGraphPeople: store => !!store.removedGraphPeople?.length || getArchiveCharacters(buildFramePayload(store)).length > 0,
    saveGraphChoices: (identity, changes, signal) => saveRelationGraph(identity, changes, null, signal),
    prepareInput: ensureHideOwnership,
    readSummaryDiagnostics: args => summaryDiagnostics.read(getChatIdentity(getContext()), args),
    isEnabled: () => isStorySummaryEnabledForCurrentChat(),
    invalidateRecall: () => {
        recallReuse.invalidate();
    },
    refreshSummary: impact => {
        const chatId = getContext().chatId;
        removeEventDocuments(impact.eventIds, chatId);
        addEventDocuments((getSummaryStore()?.json?.events || []).filter(event => impact.eventIds.includes(event.id)), chatId);
        refreshEntityLexiconAndWarmup();
        postToFrame({ type: 'SUMMARY_FULL_DATA', payload: buildFramePayload(getSummaryStore()) });
    },
    chatChanged: payload => postToFrame({ type: MEMORY_CHAT_MESSAGES.state, payload }),
    changed: payload => {
        if (payload?.stateOnly) postToFrame({ type: 'MEMORY_MAINTENANCE_RESULTS', payload });
        else observeBackgroundTask(sendMemoryMaintenanceResults(), { source: import.meta.url, operation: 'changed' });
    },
});

async function sendMemoryMaintenanceResults(offset = 0) {
    const chatId = getContext()?.chatId;
    const identity = memoryMaintenance.chat.identity;
    try {
        const payload = await memoryMaintenance.results(offset);
        if (memoryMaintenance.chat.identity === identity) {
            const failures = vectorRecoveryFailure?.chatId === chatId ? vectorRecoveryFailure.failures : [];
            if (failures.length && !payload.index?.failure) payload.index = { status: 'pending', failure: classifyVectorRecoveryFailure(failures[0].result) };
            postToFrame({ type: 'MEMORY_MAINTENANCE_RESULTS', payload: { ...payload, offset } });
        }
    } catch (error) {
        xbLog.error(MODULE_ID, 'memory_maintenance_results_failed', error);
        if (memoryMaintenance.chat.identity === identity) postToFrame({ type: 'MEMORY_MAINTENANCE_RESULTS', payload: {
            chatId, items: [], next: null, state: { status: 'failed', code: 'load_failed' },
        } });
    }
}
const messageButtonOwnership = createMessageButtonOwnership();
let saveChatSummaryState = context => context.saveMetadata();
const iframePath = `${extensionFolderPath}/modules/story-summary/story-summary.html`;
const VALID_SECTIONS = ["keywords", "events", "arcs", "facts"];
const MESSAGE_EVENT = "message";
const AUTO_SUMMARY_MAX_ATTEMPTS = 3;
let chatSummaryStateChanging = false;
let activeSummaryExecution = null;

function getStorySummaryEnablement() {
    const context = getContext();
    const globalEnabled = Boolean(getSettings().storySummary?.enabled);
    const hasChat = Boolean(context?.chatId);
    const chatEnabled = hasChat
        ? getChatStorySummaryEnabled(chat_metadata, EXT_ID)
        : true;
    const effectiveEnabled = isXiaobaiMasterEnabled() && hasChat && resolveStorySummaryEnabled(globalEnabled, chatEnabled);
    return { context, hasChat, globalEnabled, chatEnabled, effectiveEnabled };
}

export function getStorySummaryChatState() {
    const { context, hasChat, globalEnabled, chatEnabled, effectiveEnabled } = getStorySummaryEnablement();
    return {
        hasChat,
        chatId: context?.chatId || null,
        chatIdentity: getChatIdentity(context),
        openingFloors: getOpeningFloors(context?.chatMetadata),
        globalEnabled,
        chatEnabled,
        effectiveEnabled,
        changing: chatSummaryStateChanging,
    };
}

export function isStorySummaryEnabledForCurrentChat() {
    return getStorySummaryEnablement().effectiveEnabled;
}

export function isStorySummaryConsumableForCurrentChat() {
    const { context, effectiveEnabled } = getStorySummaryEnablement();
    if (!effectiveEnabled) return false;
    return isSummaryConsumable(
        getSummaryStore(),
        Array.isArray(context?.chat) ? context.chat.length : 0,
    );
}

function notifyStorySummaryChatState() {
    const state = getStorySummaryChatState();
    postToFrame({ type: "CHAT_SUMMARY_STATE", state });
    $(document).trigger("xiaobaix:storySummary:chat-state", [state]);
}

export async function setStorySummaryEnabledForCurrentChat(enabled) {
    if (chatSummaryStateChanging) {
        throw new Error("Story summary chat state is already changing");
    }
    const context = getContext();
    if (!context?.chatId) {
        throw new Error("No active chat");
    }

    const targetChatId = context.chatId;
    const targetMetadata = context.chatMetadata || chat_metadata;
    const previousEnabled = getChatStorySummaryEnabled(targetMetadata, EXT_ID);
    const nextEnabled = enabled !== false;
    if (previousEnabled === nextEnabled) {
        notifyStorySummaryChatState();
        return getStorySummaryChatState();
    }

    // The host saves the entire metadata, including any pending memory draft.
    assertMemoryWritable(targetChatId);
    const wasManagingVisibility = !!events && isStorySummaryEnabledForCurrentChat();
    chatSummaryStateChanging = true;
    setChatStorySummaryEnabled(targetMetadata, EXT_ID, nextEnabled);
    if (!nextEnabled) {
        memoryMaintenance.cancel();
        cancelActiveSummaryExecution();
        // 元数据已经在内存中生效；必须在首次 await 前封死旧召回的提交窗口。
        cancelRecallAndClearPrompt('chat-disabled');
    }

    try {
        notifyStorySummaryChatState();
        if (!nextEnabled && wasManagingVisibility) observeBackgroundTask(hideState.clear({ persist: false }), { source: import.meta.url, operation: 'setStorySummaryEnabledForCurrentChat' });
        await saveChatSummaryState(context);

        if (getContext()?.chatId === targetChatId && events) {
            if (nextEnabled) messageSources.reset(getContext());
            await handleChatChanged();
        }
    } catch (error) {
        setChatStorySummaryEnabled(targetMetadata, EXT_ID, previousEnabled);
        if (getContext()?.chatId === targetChatId && events) {
            await handleChatChanged();
        }
        throw error;
    } finally {
        chatSummaryStateChanging = false;
        notifyStorySummaryChatState();
    }

    return getStorySummaryChatState();
}

async function changeOpeningFloors(identity, count) {
    const context = getContext();
    const { chatId, chatMetadata } = context;
    if (!chatId || identity !== getChatIdentity(context)) return;
    if (chatSummaryStateChanging || isSummaryGenerating()) throw new Error('summary_busy');
    const previous = getOpeningFloors(chatMetadata);
    if (count === previous) return;
    assertMemoryWritable(chatId);
    const read = savedChatWithGroupHeader(context, context.getRequestHeaders);
    const ownsChat = () => {
        const current = getContext();
        return current.chatMetadata === chatMetadata && current.chatId === chatId;
    };
    let restore = previous;
    let unconfirmed;
    setOpeningFloors(chatMetadata, count);
    chatSummaryStateChanging = true;
    try {
        cancelRecallAndClearPrompt('evidence-visibility-changed');
        // ST 1.14 saves group metadata separately from the messages. For groups
        // let normal reconciliation persist changed message flags after confirmation.
        if (context.groupId == null) await applyHideState({ persist: false });
        if (!ownsChat()) throw new Error('summary_chat_changed_before_save');
        assertMemoryWritable(chatId);
        // The host can lose the response after writing, or return normally on failure.
        let saveError;
        try { await saveChatSummaryState(context); }
        catch (error) { saveError = error; }
        const header = await readSavedHeaderWithRetry(read);
        restore = getOpeningFloors(header.chat_metadata);
        if (restore !== count) throw new Error('metadata_not_saved', { cause: saveError });
    } catch (error) {
        if (error.uncertain) {
            unconfirmed = error;
        } else {
            setOpeningFloors(chatMetadata, restore);
            if (ownsChat()) {
                cancelRecallAndClearPrompt('evidence-visibility-changed');
                await applyHideState({ persist: false });
            }
            throw error;
        }
    } finally {
        chatSummaryStateChanging = false;
    }
    if (ownsChat() && context.groupId != null) await applyHideState({ persist: !unconfirmed });
    if (ownsChat()) await sendFrameBaseData(getPublishedSummaryStore(), context.chat.length);
    if (unconfirmed) throw unconfirmed;
}

function compactRecallRuntimeStatsForLog(statsList = getRecallRuntimeStats()) {
    if (!Array.isArray(statsList) || !statsList.length) return "[]";
    return statsList.map((item) => {
        const stats = item?.stats || item || {};
        return [
            `chat=${stats.chatId || "-"}`,
            `backend=${stats.backend || "-"}`,
            `owner=${stats.owner || "-"}`,
            `status=${stats.status || "-"}`,
            `ready=${stats.ready ? 1 : 0}`,
            `warming=${stats.warming ? 1 : 0}`,
            `chunks=${stats.chunks ?? "-"}`,
            `l1v=${stats.chunkVectors ?? "-"}`,
            `l2v=${stats.eventVectors ?? "-"}`,
            `l0v=${stats.stateVectors ?? "-"}`,
            `ver=${stats.version ?? "-"}`,
            `err=${stats.lastError || "-"}`,
        ].join(" ");
    }).join(" | ");
}

function logRecallRuntimeCheckpoint(label, extra = "") {
    const suffix = extra ? ` ${extra}` : "";
    xbLog.info(MODULE_ID, `[RecallRuntime] ${label}${suffix} stats=${compactRecallRuntimeStatsForLog()}`);
}

function getCurrentRecallRuntimeStat(chatId, statsList = getRecallRuntimeStats()) {
    const list = Array.isArray(statsList) ? statsList : [];
    const current = list.find((item) => String(item?.chatId || "") === String(chatId || ""));
    if (current) return current;
    return {
        chatId: chatId || "",
        backend: "uninitialized",
        owner: "none",
        ready: false,
        warming: false,
        status: "cold",
        lastError: null,
        chunks: 0,
        chunkVectors: 0,
        eventVectors: 0,
        stateVectors: 0,
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// 状态变量
// ═══════════════════════════════════════════════════════════════════════════

let overlayCreated = false;
let frameReady = false;
let unsubscribeAgentSettings;
let unsubscribeChatPreview;

// Resolve the meter's provider once per open panel and on saved preset changes.
// Only token accounting fields belong in the preview cache.
async function watchChatPreview() {
    if (unsubscribeChatPreview) return;
    let updated = false;
    const apply = settings => {
        try {
            const { provider, model, toolMode, maxTokens } = resolveExecutionProviderConfig(settings, SUMMARY_AGENT_SCOPE);
            memoryMaintenance.chat.setPreviewConfig({ provider, model, toolMode, maxTokens });
        } catch {
            // An unconfigured preset still has a default window estimate.
            memoryMaintenance.chat.setPreviewConfig(undefined);
        }
    };
    const unsubscribe = onSharedAgentSettingsSaved(settings => { updated = true; apply(settings); });
    unsubscribeChatPreview = unsubscribe;
    try {
        const settings = await loadSharedAgentSettings();
        if (!updated && unsubscribeChatPreview === unsubscribe) apply(settings);
    } catch (error) {
        if (unsubscribeChatPreview === unsubscribe) {
            unsubscribe();
            unsubscribeChatPreview = undefined;
        }
        throw error;
    }
}
let currentMesId = null;
let pendingFrameMessages = [];
let lastRecallLogText = "";
let summaryStatusSequence = 0;
let lastSummaryStatus = { type: 'SUMMARY_STATUS', statusText: '', statusId: summaryStatusSequence };
/** @type {ReturnType<typeof createModuleEvents>|null} */
let events = null;
let afterAiGateDispose = null;
let activeChatId = null;
let eventEditSyncToken = 0;

// 用户可主动取消的写入操作。取消只作用于同名操作，不连坐其他写任务。
const VECTOR_GENERATION_OPERATION = 'vector-generation';
const ANCHOR_GENERATION_OPERATION = 'anchor-generation';

// ═══════════════════════════════════════════════════════════════════════════
// TaskGuard — 互斥任务管理（summary / vector / anchor）
// ═══════════════════════════════════════════════════════════════════════════

class TaskGuard {
    #running = new Set();

    acquire(taskName) {
        if (this.#running.has(taskName)) return null;
        this.#running.add(taskName);
        let released = false;
        return () => {
            if (!released) {
                released = true;
                this.#running.delete(taskName);
            }
        };
    }

    isRunning(taskName) {
        return this.#running.has(taskName);
    }

    isAnyRunning(...taskNames) {
        return taskNames.some(t => this.#running.has(t));
    }
}

const guard = new TaskGuard();

let lexicalWarmupTimer = null;
const vectorMaintenanceScheduler = createVectorMaintenanceScheduler({
    getContext,
    isStale: isChatStale,
    getQuietWaitMs: getBackgroundQuietWaitMs,
    waitForReady: (owner, signal) => getContext()?.chatId === owner && waitForAfterAiReady(getContext().hostChatId, signal),
    run: maybeRunDelayedVectorMaintenance,
});
let vectorIntegrityTimer = null;
// 完整性检查连续失败时的退避间隔（纯内存态，切聊天/停用/卸载即清零）。
let vectorIntegrityRetryDelayMs = 0;
// Last recovery outcome for this loaded chat; panel reads must not erase the
// actionable failure or start another paid attempt. Cleared on lifecycle reset.
let vectorRecoveryFailure = null;
const pendingVectorMaintenanceByChat = new Map();
const autoSummaryTimers = new Map();
const LEXICAL_WARMUP_DEBOUNCE_MS = 3000;
const CHAT_CHANGE_LEXICAL_WARMUP_MS = 3000;
const AUTO_SUMMARY_DELAY_MS = 3000;
const AUTO_L0_BACKFILL_DELAY_MS = 5000;
const BACKGROUND_VISIBLE_GRACE_MS = 6000;
const VECTOR_RETRY_MAX_MS = 300000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastForegroundAt = Date.now();

function getBackgroundQuietWaitMs() {
    if (document.hidden) return BACKGROUND_VISIBLE_GRACE_MS;
    const now = Date.now();
    return Math.max(0, BACKGROUND_VISIBLE_GRACE_MS - (now - lastForegroundAt));
}

function handleVisibilityChangeForBackground() {
    if (!document.hidden) {
        lastForegroundAt = Date.now();
    }
}

function handleViewportChangeForBackground() {}

function isHostGenerating() {
    return !!document.body?.dataset?.generating;
}

/**
 * 后台任务（延迟维护、完整性检查）是否还该继续。
 * 模块已卸载、功能关闭、向量关闭或聊天已切走时一律停手。
 */
function isBackgroundWorkLive(chatId) {
    return !!events
        && !!getSettings().storySummary?.enabled
        && !!getVectorConfig()?.enabled
        && !isChatStale(chatId);
}

function rememberVectorMaintenance(chatId, floor = null, reason = 'unknown') {
    if (!chatId) return;
    invalidateMaintenanceEpoch();
    let entry = pendingVectorMaintenanceByChat.get(chatId);
    if (!entry) {
        entry = { floors: new Set(), reasons: new Set(), updatedAt: 0 };
        pendingVectorMaintenanceByChat.set(chatId, entry);
    }
    if (Number.isFinite(floor) && floor >= 0) entry.floors.add(Number(floor));
    entry.reasons.add(reason);
    entry.updatedAt = Date.now();
}

function clearVectorMaintenance(chatId = null) {
    if (chatId) pendingVectorMaintenanceByChat.delete(chatId);
    else pendingVectorMaintenanceByChat.clear();
}

function deferVectorIntegrityUntilMaintenance(chatId) {
    const entry = pendingVectorMaintenanceByChat.get(chatId);
    if (!entry) return false;
    entry.reasons.add('integrity-check');
    return true;
}

function finishVectorMaintenance(chatId, { forceIntegrityCheck = false, ...recoveryOptions } = {}) {
    const entry = pendingVectorMaintenanceByChat.get(chatId);
    const shouldCheckIntegrity = forceIntegrityCheck || entry?.reasons?.has('integrity-check');
    clearVectorMaintenance(chatId);
    if (shouldCheckIntegrity && !isChatStale(chatId)) {
        scheduleVectorIntegrityCheck(2000, recoveryOptions);
    }
}

/**
 * 维护任务被取消（配置切换 / 取消生成 / 卸载）时的收尾。
 * 必须保留待维护记录：里面可能挂着 deferVectorIntegrityUntilMaintenance 转交过来的
 * 'integrity-check' 责任，清掉就等于把那次完整性检查静默丢弃。
 */
function retryVectorMaintenanceAfterCancel(chatId) {
    if (!isBackgroundWorkLive(chatId)) return;
    scheduleAutoL0Backfill(AUTO_L0_BACKFILL_DELAY_MS, chatId);
}

/**
 * 真实失败不在后台自循环。事实/派生数据本身就是下一次工作的唯一来源；清掉临时维护记录
 * 后立即恢复完整性检查，让缺失告警和其他层修复继续运行。下一条 AI 消息或用户手动操作
 * 会重新触发一次维护，而不会在 API 配置错误时无限占用队列。
 */
function stopVectorMaintenanceAfterFailure(chatId, recoveryOptions = {}) {
    if (!isBackgroundWorkLive(chatId)) return;
    clearVectorMaintenance(chatId);
    scheduleVectorIntegrityCheck(0, recoveryOptions);
}

let backupDeleteSupported = true;
let backupDeleteUnsupportedReason = '';
let backupManagerCleanup = null;

const EXT_PROMPT_KEY = "LittleWhiteBox_StorySummary";

function formatSafeFailure(code, httpStatus = null) {
    const safeCode = String(code || 'unknown').replace(/[^a-z0-9_:-]/gi, '').slice(0, 80) || 'unknown';
    const status = Number(httpStatus);
    return Number.isInteger(status) && status >= 100 && status <= 599
        ? `${safeCode}（HTTP ${status}）`
        : safeCode;
}

function getL0FailureAdvice(code) {
    if (code === 'l0_config_missing') {
        return '请先配置 L0 API Key，再点击“生成/补齐”继续；已完成楼层不会重复生成。';
    }
    return '请检查 L0 API、模型和网络后，再点击“生成/补齐”继续；已完成楼层不会重复生成。';
}

// ═══════════════════════════════════════════════════════════════════════════
// 分词器预热（依赖 tokenizer.js 内部状态机，支持失败重试）
// ═══════════════════════════════════════════════════════════════════════════

function maybePreloadTokenizer() {
    if (isTokenizerReady()) return;

    const vectorCfg = getVectorConfig();
    if (!vectorCfg?.enabled) return;

    preloadTokenizer()
        .then(() => {
            xbLog.info(MODULE_ID, "分词器预热成功");
        })
        .catch((e) => {
            xbLog.warn(MODULE_ID, "分词器预热失败（将降级运行，可稀后重试）", e);
        });
}

// role 映射
const ROLE_MAP = {
    system: extension_prompt_roles.SYSTEM,
    user: extension_prompt_roles.USER,
    assistant: extension_prompt_roles.ASSISTANT,
};

// ═══════════════════════════════════════════════════════════════════════════
// 工具：执行斜杠命令
// ═══════════════════════════════════════════════════════════════════════════

async function executeSlashCommand(command) {
    try {
        const executeCmd =
            window.executeSlashCommands ||
            window.executeSlashCommandsOnChatInput ||
            (typeof SillyTavern !== "undefined" && SillyTavern.getContext()?.executeSlashCommands);

        if (executeCmd) {
            await executeCmd(command);
        } else if (typeof window.STscript === "function") {
            await window.STscript(command);
        }
    } catch (e) {
        xbLog.error(MODULE_ID, `执行命令失败: ${command}`, e);
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 生成状态管理
// ═══════════════════════════════════════════════════════════════════════════

function isSummaryGenerating() {
    return guard.isRunning('summary');
}

function beginSummaryExecution(automatic = false) {
    const { chatId } = getContext();
    if (!chatId) return null;
    const identity = getChatIdentity(getContext());
    const execution = {
        chatId,
        identity,
        diagnosticRun: summaryDiagnostics.startRun(identity, automatic),
        controller: new AbortController(),
    };
    activeSummaryExecution = execution;
    postToFrame({ type: 'SUMMARY_STATUS', statusText: '准备总结…' });
    return execution;
}

function cancelActiveSummaryExecution() {
    const execution = activeSummaryExecution;
    if (!execution || execution.controller.signal.aborted) return false;
    execution.controller.abort();
    cancelPendingHide();
    return true;
}

function finishSummaryExecution(execution, release) {
    if (activeSummaryExecution === execution) {
        activeSummaryExecution = null;
    }
    release();
    notifySummaryState();
    notifyStorySummaryChatState();
}

function isSummaryExecutionActive(execution) {
    return !!execution
        && !execution.controller.signal.aborted
        && activeSummaryExecution === execution
        && getChatIdentity(getContext()) === execution.identity;
}

function postSummaryExecution(execution, payload) {
    // A stopped run may still report its final status, but never into another chat/run.
    if (activeSummaryExecution === execution && getChatIdentity(getContext()) === execution.identity) {
        postToFrame(payload);
    }
}

function reportSummaryExecutionFailure(execution, error, { automatic = false, attempts = 1, stale = false } = {}) {
    if (activeSummaryExecution !== execution || getChatIdentity(getContext()) !== execution.identity) return;
    // A provider deadline may also be named AbortError; it is still a failure.
    if (isSummaryGenerationCancelledError(error) || execution.controller.signal.aborted) {
        postSummaryExecution(execution, { type: 'SUMMARY_STATUS', statusText: SUMMARY_FEEDBACK_COPY.summaryStopped });
        return;
    }
    xbLog.error(MODULE_ID, SUMMARY_FEEDBACK_COPY.summaryFailed, error);
    const uncertain = getMemoryCommitState() === 'unconfirmed' || error?.uncertain === true;
    const message = SUMMARY_FEEDBACK_COPY.summaryRunEnded({
        automatic, attempts, uncertain, stale, reason: summaryFailureReason(error),
    });
    postSummaryExecution(execution, { type: 'SUMMARY_ERROR', message, uncertain });
    return message;
}

function assertSummaryExecutionActive(execution) {
    if (!isSummaryExecutionActive(execution)) {
        throw createSummaryGenerationCancelledError();
    }
}

async function prepareSummaryExecution(execution) {
    await ensureCurrentSources(execution.controller.signal);
    assertSummaryExecutionActive(execution);
    // Confirmation can publish a saved result without another generation. Sync
    // its visible projection here, including the no-new-content retry path.
    await waitForSummaryPreparation(() => applyHideState(), execution.controller.signal);
    assertSummaryExecutionActive(execution);
    const store = getPublishedSummaryStore();
    replaceEventDocuments(store?.json?.events || [], execution.chatId);
    refreshEntityLexiconAndWarmup();
    sendFrameFullData(store, getContext().chat?.length || 0);
    await updateFrameStatsAfterSummary(store, execution);
}

async function runSummaryAttempt(execution, mesId, config, callbacks) {
    const id = summaryDiagnostics.begin(execution.diagnosticRun);
    try {
        await prepareSummaryExecution(execution);
        const result = await runSummaryGeneration(mesId, config, {
            ...callbacks,
            onProgress: progress => summaryDiagnostics.progress(id, progress),
        }, { signal: execution.controller.signal, targetChatId: execution.chatId });
        summaryDiagnostics.finish(id, result);
        return result;
    } catch (error) {
        summaryDiagnostics.finish(id, { success: false, error,
            cancelled: execution.controller.signal.aborted || isSummaryGenerationCancelledError(error) });
        throw error;
    }
}

function notifySummaryState() {
    postToFrame({ type: "GENERATION_STATE", isGenerating: guard.isRunning('summary')
        && activeSummaryExecution?.identity === getChatIdentity(getContext()) });
}

// ═══════════════════════════════════════════════════════════════════════════
// iframe 通讯
// ═══════════════════════════════════════════════════════════════════════════

function postToFrame(payload) {
    if (payload?.type === "RECALL_LOG") {
        lastRecallLogText = String(payload.text || "");
    }
    if (payload?.type === 'SUMMARY_STATUS' || payload?.type === 'SUMMARY_ERROR') {
        if (payload !== lastSummaryStatus) payload = { ...payload, statusId: ++summaryStatusSequence };
        lastSummaryStatus = payload;
    }

    const iframe = document.getElementById("xiaobaix-story-summary-iframe");
    if (!iframe?.contentWindow) return;
    if (!frameReady) {
        pendingFrameMessages.push(payload);
        return;
    }
    postToIframe(iframe, payload, "LittleWhiteBox");
}

function flushPendingFrameMessages() {
    if (!frameReady) return;
    const iframe = document.getElementById("xiaobaix-story-summary-iframe");
    if (!iframe?.contentWindow) return;
    pendingFrameMessages.forEach((p) => postToIframe(iframe, p, "LittleWhiteBox"));
    pendingFrameMessages = [];
    observeBackgroundTask(sendAnchorStatsToFrame(), { source: import.meta.url, operation: "flushPendingFrameMessages" });
}

// ═══════════════════════════════════════════════════════════════════════════
// 向量功能：UI 交互/状态
// ═══════════════════════════════════════════════════════════════════════════

function sendVectorConfigToFrame() {
    const cfg = getVectorConfig();
    postToFrame({ type: "VECTOR_CONFIG", config: cfg });
}

async function sendVectorStatsToFrame() {
    const { chatId, chat } = getContext();
    if (!chatId) { publishVectorIntegrity('idle'); return; }

    const store = getSummaryStore();
    const eventCount = store?.json?.events?.length || 0;
    const stats = await getStorageStats(chatId);
    const chunkStatus = await getChunkBuildStatus();
    const totalMessages = chat?.length || 0;
    const stateVectorsCount = await getStateVectorsCount(chatId);

    if (getContext()?.chatId !== chatId) return;
    postToFrame({
        type: "VECTOR_STATS",
        stats: {
            eventCount,
            eventVectors: stats.eventVectors,
            chunkCount: stats.chunkVectors,
            builtFloors: chunkStatus.builtFloors,
            totalFloors: chunkStatus.totalFloors,
            totalMessages,
            stateVectors: stateVectorsCount,
            recallRuntime: getCurrentRecallRuntimeStat(chatId),
        },
    });
    if (frameReady && getContext()?.chatId === chatId) {
        postToFrame({ type: 'VECTOR_ONLINE_STATUS', target: 'embedding', ...embeddingConnection.getStatus() });
        for (const target of ['l0', 'rerank']) {
            postToFrame({ type: 'VECTOR_ONLINE_STATUS', target, ...serviceTests.getStatus(target) });
        }
        // Opening/refreshing the panel only inspects; it does not buy repairs.
        await refreshVectorIntegrity();
    }
}

async function sendAnchorStatsToFrame() {
    const chatId = getContext()?.chatId;
    const stats = await getAnchorStats();
    if (isChatStale(chatId)) return;
    const atomsCount = getStateAtomsCount();
    postToFrame({ type: "ANCHOR_STATS", stats: { ...stats, atomsCount } });
}

async function handleAnchorGenerateNow(targetChatId, writeSession) {
    const isCancelled = () => getContext()?.chatId !== targetChatId || !isVectorWriteSessionCurrent(writeSession);
    if (isCancelled()) return;
    try {
        const vectorCfg = getVectorConfig();
        if (!vectorCfg?.enabled) {
            await executeSlashCommand("/echo severity=warning 请先启用向量检索");
            return;
        }
        const { chat } = getContext();
        if (!chat?.length) return;
        const stats = await getAnchorStats();
        if (isCancelled()) return;
        if (stats.incomplete <= 0) {
            await executeSlashCommand('/echo severity=info 记忆锚点已完整');
            return;
        }
        if (!vectorCfg.l0Api?.key) {
            await executeSlashCommand('/echo severity=error 请配置 L0 API Key 后再生成锚点');
            return;
        }
        const result = await incrementalExtractAtoms(
            targetChatId,
            [...chat],
            (message, current, total) => postToFrame({ type: "ANCHOR_GEN_PROGRESS", current, total, message }),
            {
                signal: writeSession.signal,
                commit: writeSession.commit,
                shouldCancel: isCancelled,
                retryFailedFloors: true,
                persistence: 'confirmed',
            },
        );
        if (isCancelled() || result.cancelled) return;
        if (result.llmFailed > 0) {
            const failure = formatSafeFailure(result.failureCode, result.httpStatus);
            await executeSlashCommand(`/echo severity=error 已保存成功提取的锚点；${result.llmFailed} 个楼层未完成（${failure}）。${getL0FailureAdvice(result.failureCode)}`);
        } else {
            await executeSlashCommand('/echo severity=info 锚点生成完成，可在“向量数据”中补齐缺漏');
        }
    } catch (error) {
        if (error?.name === 'AbortError' || isCancelled()) return;
        xbLog.error(MODULE_ID, '记忆锚点生成失败', error);
        if (!shouldNotifyMemoryFailure(error)) return;
        toastr.error(memorySaveError(error, 'anchors'), SUMMARY_FEEDBACK_COPY.title);
    } finally {
        await sendAnchorStatsToFrame();
    }
}
async function handleAnchorGenerate() {
    if (guard.isAnyRunning('anchor', 'vector')) {
        postToFrame({ type: "ANCHOR_GEN_PROGRESS", current: -1, total: 0 });
        await executeSlashCommand('/echo severity=info 向量或锚点任务正在运行，请稍后再试');
        return;
    }
    const release = guard.acquire('anchor');
    if (!release) return;
    const targetChatId = getContext()?.chatId || '';
    try {
        const ready = ensureCurrentSources(null, { requireSummary: false });
        return await runVectorGenerationTask(
            {
                chatId: targetChatId,
                kind: 'manual-anchor-generation',
                scope: VECTOR_WRITE_SCOPES.EMBEDDING,
                operationId: ANCHOR_GENERATION_OPERATION,
                ready,
            },
            (writeSession) => handleAnchorGenerateNow(targetChatId, writeSession),
        );
    } catch (error) {
        if (!isChatStale(targetChatId)) reportMemorySaveFailure(error);
        xbLog.error(MODULE_ID, 'Anchor source synchronization failed', error);
    } finally {
        release();
        postToFrame({ type: "ANCHOR_GEN_PROGRESS", current: -1, total: 0 });
        if (!isChatStale(targetChatId)) await refreshVectorIntegrity();
    }
}

async function handleAnchorClear() {
    const targetChatId = getContext()?.chatId || '';
    if (!targetChatId) return;

    await runClearWithFeedback({
        kind: 'anchors',
        isCurrent: () => getContext()?.chatId === targetChatId,
        getMemoryState: getMemoryCommitState,
        clear: () => runVectorWriteTask(
            { chatId: targetChatId, kind: 'clear-anchors', scope: VECTOR_WRITE_SCOPES.IO },
            async () => {
                if (getContext()?.chatId !== targetChatId) return false;
                await changeRecallData(targetChatId, () => clearAllAtomsAndVectors(targetChatId));
                return true;
            },
        ),
        refresh: async () => {
            await sendAnchorStatsToFrame();
            await sendVectorStatsToFrame();
        },
    });
}

function handleAnchorCancel() {
    cancelVectorWriteOperation(ANCHOR_GENERATION_OPERATION, 'Anchor generation cancelled');
    scheduleVectorIntegrityCheck(0);
}

async function handleTestOnlineService(config, target = "embedding") {
    const chatId = getContext()?.chatId;
    try {
        if (target === 'embedding') {
            await embeddingConnection.test({
                apiConfig: config,
                isCurrent: () => !!events && getContext()?.chatId === chatId,
            });
            return; // The connection owner publishes both manual and automatic state.
        }
        await serviceTests.test(target, config, {
            isCurrent: () => !!events && getContext()?.chatId === chatId,
        });
    } catch (e) {
        // The owning test publishes its terminal state; cancellation has no toast.
        if (e.name !== 'AbortError') xbLog.warn(MODULE_ID, e.message, e);
    }
}

async function generateVectorsNow(vectorCfg, targetChatId, writeSession) {
    if (getContext()?.chatId !== targetChatId || !isVectorWriteSessionCurrent(writeSession)) return;
    try {
        if (!vectorCfg?.enabled) {
            return;
        }

        const { chatId, chat } = getContext();
        if (!chatId || !chat?.length) return;
        const chatSnapshot = [...chat];
        const endFloor = getMemorySourceEnd(chatSnapshot);
        const atoms = structuredClone(getStateAtoms().filter(atom => atom.floor <= endFloor));
        const sourceEvents = structuredClone(getSummaryStore()?.json?.events || []);
        const isTargetActive = () => getContext()?.chatId === targetChatId && activeChatId === targetChatId;

        if (!vectorCfg.embeddingApi?.key) {
            postToFrame({ type: "VECTOR_ONLINE_STATUS", status: "error", message: "请配置 Embedding API Key" });
            return;
        }

        const operationSignal = writeSession.signal;
        const isCancelled = () => (
            operationSignal?.aborted
            || !isVectorWriteSessionCurrent(writeSession)
        );

        const fingerprint = getEngineFingerprint(vectorCfg);
        const batchSize = 20;

        await recordVectorCacheDiagnostic('before-rebuild', { targetChatId, signal: operationSignal });
        if (isCancelled() || !isTargetActive()) return;
        await writeSession.commit(async () => {
            await clearAllChunks(chatId);
            clearChunkDocuments(chatId);
            await clearEventVectors(chatId);
            await clearStateVectors(chatId);
            await updateMeta(chatId, { lastChunkFloor: -1, fingerprint, legacyChecked: true, legacyHeld: null });
        });
        if (isCancelled()) return;

        const receiptChatId = getChatIdentity(getContext());
        const embedBatch = (texts, phase, currentBatchIdx, totalItems) => trackVectorActivity({
            chatId, phase: `rebuild-${phase.toLowerCase()}`, api: vectorCfg.embeddingApi,
            unit: phase === 'L0' ? 'atoms' : phase === 'L1' ? 'chunks' : 'events',
        }, async activity => {
            if (isCancelled() || !isTargetActive()) return null;
            const batchUnits = phase === 'L0' ? texts.length / 2 : texts.length;
            activity.update({ total: totalItems, completed: currentBatchIdx, state: 'embedding', activeUnits: batchUnits });
            const vectors = await embedForStorage(texts, vectorCfg, { chatId: receiptChatId, signal: operationSignal });
            activity.update({ completed: currentBatchIdx + batchUnits, activeUnits: 0 });
            return vectors;
        });

        if (!atoms.length) {
            postToFrame({ type: "VECTOR_GEN_PROGRESS", phase: "L0", current: 0, total: 0, message: "L0 为空，跳过" });
        } else {
            postToFrame({ type: "VECTOR_GEN_PROGRESS", phase: "L0", current: 0, total: atoms.length, message: "L0 向量化..." });

            let l0Completed = 0;
            for (let i = 0; i < atoms.length; i += batchSize) {
                if (isCancelled()) break;

                const batch = atoms.slice(i, i + batchSize);
                const semTexts = batch.map(a => a.semantic);
                const rTexts = batch.map(a => buildRAggregateText(a));

                const vectors = await embedBatch(semTexts.concat(rTexts), "L0", l0Completed, atoms.length);
                if (!vectors) break; // cancelled
                if (isCancelled() || !isTargetActive()) return;

                const split = semTexts.length;
                if (!Array.isArray(vectors) || vectors.length < split * 2) {
                    xbLog.error(MODULE_ID, `embed长度不匹配: expect>=${split * 2}, got=${vectors?.length || 0}`);
                    continue;
                }
                const semVectors = vectors.slice(0, split);
                const rVectors = vectors.slice(split, split + split);
                const items = batch.map((a, j) => ({
                    atomId: a.atomId,
                    floor: a.floor,
                    vector: semVectors[j],
                    rVector: rVectors[j] || semVectors[j],
                    sourceHash: inputDigest('state', semTexts[j]),
                    relationHash: inputDigest('relation', rTexts[j]),
                }));
                if (isCancelled()) return;
                await writeSession.commit(() => saveStateVectors(chatId, items, fingerprint));
                acknowledgeStoredEmbeddings(semTexts.concat(rTexts), vectorCfg, { chatId: receiptChatId });
                l0Completed += batch.length;
                postToFrame({ type: "VECTOR_GEN_PROGRESS", phase: "L0", current: l0Completed, total: atoms.length });
            }
        }

        if (isCancelled() || !isTargetActive()) return;

        const allChunks = [];
        for (let floor = 0; floor <= endFloor; floor++) {
            if (isCancelled()) break;

            const message = chatSnapshot[floor];
            if (!message) continue;

            const chunks = chunkMessage(floor, message);
            if (!chunks.length) continue;

            allChunks.push(...chunks);
        }

        let l1Vectors = [];
        if (!allChunks.length) {
            postToFrame({ type: "VECTOR_GEN_PROGRESS", phase: "L1", current: 0, total: 0, message: "L1 为空，跳过" });
        } else {
            postToFrame({ type: "VECTOR_GEN_PROGRESS", phase: "L1", current: 0, total: allChunks.length, message: "L1 向量化..." });
            if (isCancelled() || !isTargetActive()) return;
            await writeSession.commit(async () => {
                await saveChunks(chatId, allChunks);
                addChunkDocuments(allChunks, chatId);
            });

            let l1Completed = 0;
            for (let i = 0; i < allChunks.length; i += batchSize) {
                if (isCancelled()) break;

                const batch = allChunks.slice(i, i + batchSize);
                const texts = batch.map(c => c.text);

                const vectors = await embedBatch(texts, "L1", l1Completed, allChunks.length);
                if (!vectors) break; // cancelled
                if (isCancelled() || !isTargetActive()) return;

                const items = batch.map((c, j) => ({
                    chunkId: c.chunkId,
                    vector: vectors[j],
                    sourceHash: inputDigest('chunk', texts[j]),
                }));
                if (isCancelled()) return;
                await writeSession.commit(() => saveChunkVectors(chatId, items, fingerprint));
                acknowledgeStoredEmbeddings(texts, vectorCfg, { chatId: receiptChatId });
                l1Vectors = l1Vectors.concat(items);
                l1Completed += batch.length;
                postToFrame({ type: "VECTOR_GEN_PROGRESS", phase: "L1", current: l1Completed, total: allChunks.length });
            }
        }

        if (isCancelled() || !isTargetActive()) return;

        const l2Pairs = sourceEvents
            .map((e) => ({ id: e.id, text: buildEventVectorText(e) }))
            .filter((p) => p.text);

        if (!l2Pairs.length) {
            postToFrame({ type: "VECTOR_GEN_PROGRESS", phase: "L2", current: 0, total: 0, message: "L2 为空，跳过" });
        } else {
            postToFrame({ type: "VECTOR_GEN_PROGRESS", phase: "L2", current: 0, total: l2Pairs.length, message: "L2 向量化..." });

            let l2Completed = 0;
            for (let i = 0; i < l2Pairs.length; i += batchSize) {
                if (isCancelled()) break;

                const batch = l2Pairs.slice(i, i + batchSize);
                const texts = batch.map(p => p.text);

                const vectors = await embedBatch(texts, "L2", l2Completed, l2Pairs.length);
                if (!vectors) break; // cancelled
                if (isCancelled() || !isTargetActive()) return;

                const items = batch.map((p, idx) => ({
                    eventId: p.id,
                    vector: vectors[idx],
                    sourceHash: inputDigest('event', texts[idx]),
                }));
                if (isCancelled()) return;
                await writeSession.commit(() => saveEventVectorsToDb(chatId, items, fingerprint));
                acknowledgeStoredEmbeddings(texts, vectorCfg, { chatId: receiptChatId });
                l2Completed += batch.length;
                postToFrame({ type: "VECTOR_GEN_PROGRESS", phase: "L2", current: l2Completed, total: l2Pairs.length });
            }
        }

        // Full rebuild completed: vector boundary should match latest floor.
        if (isCancelled() || !isTargetActive()) return;
        await writeSession.commit(() => updateMeta(chatId, { lastChunkFloor: endFloor }));
        await recordVectorCacheDiagnostic('after-rebuild', { targetChatId, signal: operationSignal });

        await sendVectorStatsToFrame();

        xbLog.info(MODULE_ID, `向量生成完成: L0=${atoms.length}, L1=${l1Vectors.length}, L2=${l2Pairs.length}`);
    } catch (e) {
        if (e?.name === 'AbortError' || !isVectorWriteSessionCurrent(writeSession)) return;
        xbLog.error(MODULE_ID, '向量生成失败', e);
        await sendVectorStatsToFrame();
    }
}

async function repairVectorLayers(vectorCfg, targetChatId, writeSession, { layers = ['L1', 'L0', 'L2'], onProgress = null, onStage = null, shouldCancel = () => false, retryFailed = false } = {}) {
    const identity = getChatIdentity(getContext());
    const isCancelled = () => shouldCancel() || getContext()?.chatId !== targetChatId
        || getChatIdentity(getContext()) !== identity || !isVectorWriteSessionCurrent(writeSession);
    const failures = [];
    const attempted = [];
    let repaired = 0;
    if (isCancelled() || !vectorCfg?.enabled) return { success: false, cancelled: true, repaired, failures };
    const meta = await getMeta(targetChatId);
    if (isCancelled()) return { success: false, cancelled: true, repaired, failures };
    if (meta.fingerprint && meta.fingerprint !== getEngineFingerprint(vectorCfg)) {
        return { success: false, repaired, failures: [{ phase: 'all', result: { code: 'fingerprint_mismatch' } }] };
    }
    const chat = [...(getContext()?.chat || [])];
    if (!chat.length) return { success: false, cancelled: true, repaired, failures };
    try {
        validateCurrentSources({ chat, atoms: getStateAtoms(), events: getSummaryStore()?.json?.events || [] });
    } catch (error) {
        if (error.code !== 'source_invalid') throw error;
        return { success: false, repaired, failures: [{ phase: 'all', result: { code: error.code, error } }] };
    }
    const progress = phase => (current, total) => onProgress?.(phase, current, total);
    const stages = [
        ['L1', () => repairMissingChunks({
            chatId: targetChatId, chat, vectorConfig: vectorCfg, signal: writeSession.signal,
            commit: writeSession.commit,
            shouldCancel: isCancelled, onProgress: progress('L1'), retryFailed,
        })],
        ['L0', () => vectorizeMissingStateAtoms(targetChatId, progress('L0'), {
            vectorConfig: vectorCfg, signal: writeSession.signal, shouldCancel: isCancelled,
            commit: writeSession.commit, retryFailed,
        })],
        ['L2', () => repairMissingEventVectorsNow(targetChatId, writeSession, progress('L2'), { retryFailed })],
    ];
    for (const [phase, run] of stages) {
        if (!layers.includes(phase)) continue;
        if (isCancelled()) return { success: false, cancelled: true, repaired, failures };
        attempted.push(phase);
        onStage?.(phase);
        let result;
        try {
            result = await run();
        } catch (error) {
            if (isCancelled()) return { success: false, cancelled: true, repaired, failures };
            xbLog.warn(MODULE_ID, `${phase} 向量补齐失败`, error);
            result = { success: false, code: 'vector_repair_failed', error };
        }
        repaired += Number(result.repaired ?? result.vectorized ?? 0);
        if (phase === 'L1' && !isChatStale(targetChatId) && result.chunks?.length) {
            addChunkDocuments(result.chunks, targetChatId);
            scheduleLexicalWarmup();
        }
        if (isCancelled() || result.cancelled) return { success: false, cancelled: true, repaired, failures };
        if (!result.success) {
            failures.push({ phase, result });
            break;
        }
    }
    return { success: !failures.length, repaired, failures, attempted };
}

async function reportVectorRepairResult(targetChatId, result) {
    if (result.cancelled || isChatStale(targetChatId)) return result;
    const previous = vectorRecoveryFailure?.chatId === targetChatId ? vectorRecoveryFailure.failures : [];
    const failures = result.failures.some(failure => failure.phase === 'all') ? result.failures
        : mergeVectorRecoveryFailures(previous, result.attempted || [], result.failures);
    vectorRecoveryFailure = failures.length ? { chatId: targetChatId, failures } : null;
    const messages = result.failures
        .filter(({ result }) => shouldNotifyMemoryFailure(result.error ?? result))
        .map(({ result }) => SUMMARY_FEEDBACK_COPY.vectorIntegrity.manualFailure(classifyVectorRecoveryFailure(result)));
    if (messages.length) await executeSlashCommand(`/echo severity=warning ${[...new Set(messages)].join('；')}`);
    return result;
}

async function repairVectorsNow(vectorCfg, targetChatId, writeSession) {
    const result = await repairVectorLayers(vectorCfg, targetChatId, writeSession, {
        retryFailed: true,
        onStage: phase => postToFrame({ type: 'VECTOR_GEN_PROGRESS', phase, current: 0, total: 0, message: `检查 ${phase} 缺漏...` }),
        onProgress: (phase, current, total) => postToFrame({
            type: 'VECTOR_GEN_PROGRESS', phase, current, total,
            message: total ? `${phase}：${current}/${total}` : `${phase} 无缺漏`,
        }),
    });
    return reportVectorRepairResult(targetChatId, result);
}

async function handleGenerateVectors(mode = 'rebuild') {
    const targetChatId = getContext()?.chatId || '';
    const identity = getChatIdentity(getContext());
    const isCurrent = () => getChatIdentity(getContext()) === identity;
    if (!targetChatId) return;
    if (guard.isAnyRunning('summary', 'anchor', 'vector')) {
        await executeSlashCommand(`/echo severity=info ${SUMMARY_FEEDBACK_COPY.vectorIntegrity.busy}`);
        if (mode === 'repair' && isCurrent()) await sendMemoryMaintenanceResults();
        return;
    }
    const release = guard.acquire('vector');
    if (!release) return;
    try {
        const ready = ensureCurrentSources(null, { requireSummary: false });
        return await runVectorGenerationTask(
            {
                chatId: targetChatId,
                kind: mode === 'repair' ? 'missing-vector-repair' : 'full-vector-generation',
                scope: VECTOR_WRITE_SCOPES.EMBEDDING,
                operationId: VECTOR_GENERATION_OPERATION,
                ready,
            },
            async (writeSession) => {
                if (!isCurrent() || !isVectorWriteSessionCurrent(writeSession)) return;
                const currentConfig = getVectorConfig();
                if (!currentConfig?.enabled) {
                    await executeSlashCommand(`/echo severity=warning ${SUMMARY_FEEDBACK_COPY.vectorIntegrity.disabled}`);
                    return;
                }
                // Retry authorization is consumed by each selected batch, not by
                // clearing the whole chat before validation or queue admission.
                if (mode === 'repair') return repairVectorsNow(currentConfig, targetChatId, writeSession);
                validateCurrentSources({ chat: [...(getContext()?.chat || [])], atoms: getStateAtoms(), events: getSummaryStore()?.json?.events || [] });
                retryStoredEmbeddings(identity);
                return generateVectorsNow(currentConfig, targetChatId, writeSession);
            },
        );
    } catch (error) {
        if (!isCurrent() || error?.name === 'AbortError') return;
        xbLog.error(MODULE_ID, '向量任务失败', error);
        return await reportVectorRepairResult(targetChatId, {
            success: false, failures: [{ phase: 'all', result: { code: error.code || 'vector_preparation_failed', error } }],
        });
    } finally {
        release();
        if (isCurrent()) {
            postToFrame({ type: 'VECTOR_GEN_PROGRESS', current: -1, total: 0 });
            try { await sendVectorStatsToFrame(); }
            catch (error) {
                xbLog.warn(MODULE_ID, SUMMARY_FEEDBACK_COPY.statsRefreshFailed, error);
                if (isCurrent()) publishVectorIntegrity('unavailable');
            }
            if (mode === 'repair' && isCurrent()) await sendMemoryMaintenanceResults();
        }
    }
}

async function handleClearVectors() {
    const targetChatId = getContext()?.chatId || '';
    const receiptChatId = getChatIdentity(getContext());
    if (!targetChatId) return;

    await runClearWithFeedback({
        kind: 'vectors',
        isCurrent: () => getContext()?.chatId === targetChatId,
        getMemoryState: getMemoryCommitState,
        clear: () => runVectorWriteTask(
            { chatId: targetChatId, kind: 'clear-vectors', scope: VECTOR_WRITE_SCOPES.IO },
            async () => {
                if (getContext()?.chatId !== targetChatId) return false;
                await changeRecallData(targetChatId, async () => {
                    await clearEventVectors(targetChatId);
                    await clearAllChunks(targetChatId);
                    clearChunkDocuments(targetChatId);
                    await clearStateVectors(targetChatId);
                    // Reset boundary and fingerprint together for the next incremental build.
                    await updateMeta(targetChatId, { lastChunkFloor: -1, fingerprint: null, legacyChecked: true, legacyHeld: null });
                    forgetStoredEmbeddings(receiptChatId);
                });
                return true;
            },
        ),
        refresh: sendVectorStatsToFrame,
    });
}

// ═══════════════════════════════════════════════════════════════════════════
// 实体词典注入 + 索引预热
// ═══════════════════════════════════════════════════════════════════════════

function refreshEntityLexiconAndWarmup() {
    if (!isStorySummaryEnabledForCurrentChat()) return;
    const vectorCfg = getVectorConfig();
    if (!vectorCfg?.enabled) return;

    const store = getPublishedSummaryStore();
    const { lexicon, displayMap, blockedTerms } = getEntityVocabulary(store, getContext());
    if (injectEntities(lexicon, displayMap, blockedTerms)) scheduleLexicalWarmup();
}

// ═══════════════════════════════════════════════════════════════════════════
// 延迟向量维护：AI 后只调度，5 秒后统一维护 L0/L1/L2，避免影响宿主收尾。
// ═══════════════════════════════════════════════════════════════════════════

async function maybeRunDelayedVectorMaintenance(scheduledChatId = null) {
    if (!isStorySummaryEnabledForCurrentChat()) return;
    const { chatId, chat } = getContext();
    const targetChatId = scheduledChatId || chatId;
    if (!targetChatId || !chatId || targetChatId !== chatId || !chat?.length) return;
    if (isL0FloorDeferred(chat)) return;

    if (isHostGenerating() || guard.isAnyRunning('summary', 'anchor', 'vector')) {
        scheduleAutoL0Backfill(AUTO_L0_BACKFILL_DELAY_MS, targetChatId);
        return;
    }

    const pendingEntry = pendingVectorMaintenanceByChat.get(chatId);

    let stats;
    let l0VectorStatus;
    try {
        await ensureCurrentSources(null, { requireSummary: false, recover: false });
        stats = await getAnchorStats();
        l0VectorStatus = await getL0VectorBuildStatus(chatId);
    } catch (e) {
        if (e?.name === 'AbortError') return;
        xbLog.error(MODULE_ID, "延迟向量维护状态检查失败", e);
        stopVectorMaintenanceAfterFailure(chatId);
        return;
    }
    const hasL0LlmWork = stats.pending > 0;
    const hasL0VectorWork = l0VectorStatus.success && (l0VectorStatus.missing > 0 || l0VectorStatus.obsoleteCount > 0);
    // L1/L2 must inspect actual records even when L0 and floor progress look
    // complete. The repair stages themselves make no API call without a gap.

    if (!pendingEntry && (hasL0LlmWork || hasL0VectorWork)) {
        rememberVectorMaintenance(chatId, null, 'backfill');
    }

    const release = guard.acquire('anchor');
    if (!release) {
        scheduleAutoL0Backfill(AUTO_L0_BACKFILL_DELAY_MS, chatId);
        return;
    }

    let eventRepairAttempted = false;
    let chunkRepairAttempted = false;
    let stateRepairAttempted = false;
    try {
        const floorsText = pendingEntry?.floors?.size ? [...pendingEntry.floors].sort((a, b) => a - b).join(',') : '-';
        xbLog.info(MODULE_ID, SUMMARY_FEEDBACK_COPY.vectorMaintenance.started({ chatId, floorsText, l0Pending: stats.pending, l0VectorMissing: l0VectorStatus.missing || 0 }));

        const writeResult = await runVectorGenerationTask({
            chatId,
            kind: 'delayed-maintenance',
            scope: VECTOR_WRITE_SCOPES.EMBEDDING,
        }, async (writeSession) => {
            const vectorCfg = getVectorConfig();
            const currentChat = getContext()?.chat;
            const chatSnapshot = Array.isArray(currentChat) ? [...currentChat] : [];
            if (!vectorCfg?.enabled) {
                return {
                    chunkResult: { success: true, status: 'disabled', built: 0 },
                    l0Result: null,
                    l0VectorResult: null,
                    deferred: false,
                    stale: false,
                    cancelled: false,
                    disabled: true,
                };
            }
            if (isChatStale(chatId)) {
                return {
                    chunkResult: { success: false, status: 'failed', code: 'stale_chat', built: 0 },
                    l0Result: null,
                    l0VectorResult: null,
                    deferred: false,
                    stale: true,
                    cancelled: false,
                };
            }
            if (!isVectorWriteSessionCurrent(writeSession)) {
                return { chunkResult: null, l0Result: null, l0VectorResult: null, deferred: false, stale: false, cancelled: true };
            }
            if (isHostGenerating() || isChatStale(chatId) || isL0FloorDeferred(chatSnapshot)) {
                return {
                    chunkResult: { success: true, status: 'up_to_date', built: 0 },
                    l0Result: null,
                    l0VectorResult: null,
                    deferred: !isChatStale(chatId),
                    stale: isChatStale(chatId),
                    cancelled: false,
                };
            }
            validateCurrentSources({ chat: chatSnapshot, atoms: getStateAtoms(), events: getSummaryStore()?.json?.events || [] });
            const preparation = await runVectorMaintenance({
                buildChunks: async () => {
                    chunkRepairAttempted = true;
                    const result = await maintainChunks({
                        vectorConfig: vectorCfg,
                        targetChatId: chatId,
                        chatSnapshot,
                        appendOwner: getContext().chatMetadata,
                        changedFloors: pendingEntry?.floors,
                        signal: writeSession.signal,
                        commit: writeSession.commit,
                        shouldCancel: () => !isVectorWriteSessionCurrent(writeSession),
                    });
                    // These chunks are already committed. A later config
                    // cancellation must not suppress their lexical update.
                    if (!isChatStale(chatId) && result.chunks?.length) {
                        addChunkDocuments(result.chunks, chatId);
                        scheduleLexicalWarmup();
                    }
                    if (result.error) xbLog.warn(MODULE_ID, SUMMARY_FEEDBACK_COPY.vectorMaintenance.l1Failed, result.error);
                    return result;
                },
                repairEvents: () => {
                    eventRepairAttempted = true;
                    return repairMissingEventVectorsNow(chatId, writeSession);
                },
                extract: async () => {
                    if (!hasL0LlmWork) return { built: 0, failed: 0, llmFailed: 0, cancelled: false };
                    const preferredFloors = pendingEntry?.floors ? [...pendingEntry.floors] : [];
                    return await incrementalExtractAtoms(chatId, chatSnapshot, null, {
                        maxFloors: 20,
                        persistence: 'host',
                        preferredFloors,
                        signal: writeSession.signal,
                        commit: writeSession.commit,
                        shouldCancel: () => !isVectorWriteSessionCurrent(writeSession),
                    });
                },
                vectorize: async (l0Result) => {
                    if (!l0VectorStatus.success) {
                        return { ...l0VectorStatus, success: false, status: 'failed' };
                    }
                    if (!hasL0VectorWork && Number(l0Result?.built || 0) <= 0) {
                        return { success: true, status: 'up_to_date', vectorized: 0 };
                    }
                    stateRepairAttempted = true;
                    return await vectorizeMissingStateAtoms(chatId, null, {
                        persistence: 'host',
                        vectorConfig: vectorCfg,
                        signal: writeSession.signal,
                        commit: writeSession.commit,
                        shouldCancel: () => !isVectorWriteSessionCurrent(writeSession),
                    });
                },
                inspect: getAnchorStats,
                isCancelled: () => !isVectorWriteSessionCurrent(writeSession),
            });
            const { chunkResult, eventResult, l0Result, l0VectorResult, l0Status } = preparation;
            if (preparation.cancelled) {
                return { chunkResult, eventResult, l0Result, l0VectorResult, l0Status, deferred: false, stale: false, cancelled: true };
            }

            return { chunkResult, eventResult, l0Result, l0VectorResult, l0Status, deferred: false, stale: false, cancelled: false };
        });
        // writeResult 为空 = 任务在出队前就被取消（配置切换 / 取消生成 / 卸载）。
        if (!writeResult || writeResult.cancelled || writeResult.l0Result?.cancelled || writeResult.l0VectorResult?.cancelled) {
            retryVectorMaintenanceAfterCancel(chatId);
            return;
        }
        const { chunkResult, eventResult, l0Result, l0VectorResult, l0Status, deferred, stale, disabled } = writeResult;

        if (disabled || stale) {
            clearVectorMaintenance(chatId);
            return;
        }

        if (deferred) {
            scheduleAutoL0Backfill(AUTO_L0_BACKFILL_DELAY_MS, chatId);
            return;
        }

        if (l0Result?.built > 0) {
            refreshEntityLexiconAndWarmup();
        }

        const l0Failed = Number(l0Result?.llmFailed ?? l0Result?.failed ?? 0);
        const l0VectorFailed = Boolean(l0VectorResult && !l0VectorResult.success);
        const l2Failed = eventResult?.success === false;
        const failures = [['L1', chunkResult], ['L0', l0VectorResult], ['L2', eventResult]]
            .filter(([, result]) => result?.success === false).map(([phase, result]) => ({ phase, result }));
        if (!isChatStale(chatId)) {
            const attempted = [['L1', chunkRepairAttempted], ['L0', stateRepairAttempted], ['L2', eventRepairAttempted]]
                .filter(([, attempted]) => attempted).map(([phase]) => phase);
            const merged = mergeVectorRecoveryFailures(vectorRecoveryFailure?.chatId === chatId ? vectorRecoveryFailure.failures : [], attempted, failures);
            vectorRecoveryFailure = merged.length ? { chatId, failures: merged } : null;
        }
        if (chunkResult.success === false || l2Failed || l0Failed > 0 || l0VectorFailed) {
            xbLog.warn(MODULE_ID, SUMMARY_FEEDBACK_COPY.vectorMaintenance.incomplete({ chunkResult, eventResult, l0Failed, l0VectorResult }));
        }
        if (chunkResult.success === false || l2Failed || l0Failed > 0 || l0VectorFailed) {
            // 真取消已在上面的 cancelled 分支返回，走到这里就是实打实的失败。
            // LLM 失败楼层与缺失 StateVector 都保留为可推导数据；本轮停止，避免后台循环扰民。
            // No later layer or inspection may turn this failure into another paid attempt.
            stopVectorMaintenanceAfterFailure(chatId, { allowEventRepair: false, allowChunkRepair: false, allowStateRepair: false });
            return;
        }
        if (Number(l0Status?.incomplete || 0) > 0) {
            if (Number(l0Status?.pending || 0) > 0) {
                scheduleAutoL0Backfill(AUTO_L0_BACKFILL_DELAY_MS, chatId);
                xbLog.info(MODULE_ID, `延迟向量维护完成一批，剩余 L0 楼层=${l0Status.incomplete}`);
            } else {
                stopVectorMaintenanceAfterFailure(chatId, { allowEventRepair: false, allowChunkRepair: false, allowStateRepair: false });
                xbLog.warn(MODULE_ID, `L0 仍有 ${l0Status.incomplete} 个终态失败楼层，已停止自动重试`);
            }
            return;
        }
        finishVectorMaintenance(chatId, { allowEventRepair: false, allowChunkRepair: false, allowStateRepair: false });

        xbLog.info(MODULE_ID, SUMMARY_FEEDBACK_COPY.vectorMaintenance.completed({ l0: l0Result?.built || 0, l1: (chunkResult.built || 0) + (chunkResult.repaired || 0), l2: eventResult?.repaired || 0 }));
    } catch (e) {
        if (e?.name === 'AbortError') {
            retryVectorMaintenanceAfterCancel(chatId);
            return;
        }
        xbLog.error(MODULE_ID, "延迟向量维护失败", e);
        stopVectorMaintenanceAfterFailure(chatId, { allowEventRepair: false, allowChunkRepair: false, allowStateRepair: false });
    } finally {
        release();
        if (!isChatStale(chatId)) {
            try {
                await sendAnchorStatsToFrame();
                if (!isChatStale(chatId)) await sendVectorStatsToFrame();
            } catch (error) {
                xbLog.warn(MODULE_ID, SUMMARY_FEEDBACK_COPY.statsRefreshFailed, error);
                if (!isChatStale(chatId)) publishVectorIntegrity('unavailable');
            }
        }
    }
}

let legacyPreparation;
async function prepareOwnerCache() {
    const context = getContext();
    if (!context.hostChatId || !context.chat?.length || !messageSources.isLoaded(context)) return;
    const { chatId, chatMetadata } = context;
    if (getPublishedSummaryMemory().storySummary.sourceOperations?.length) return;
    const prior = legacyPreparation?.chatId === chatId && legacyPreparation.metadata === chatMetadata ? legacyPreparation : null;
    if (prior && context.chat.length <= prior.nextFloor) return prior.promise;
    const entry = { chatId, metadata: chatMetadata, nextFloor: Infinity };
    const assertCurrent = () => {
        const current = getContext();
        if (current.chatId !== chatId || current.chatMetadata !== chatMetadata || !messageSources.isLoaded(current)) throw createAbortError();
    };
    entry.promise = adoptLegacyCache(context, getPublishedSummaryMemory(), assertCurrent, null, prior?.nextFloor ?? 0).then(async result => {
        entry.nextFloor = result?.nextFloor ?? Infinity;
        if (result?.copied) { await clearRecallRuntime(chatId); assertCurrent(); invalidateLexicalIndex(); }
    }).catch(error => {
        if (legacyPreparation === entry) legacyPreparation = null;
        throw error;
    });
    legacyPreparation = entry;
    return entry.promise;
}

async function warmupActiveVectorCache(assertCurrent = () => {}) {
    assertCurrent();
    if (!isStorySummaryEnabledForCurrentChat()) return;
    const vectorCfg = getVectorConfig();
    const { chatId } = getContext();
    logRecallRuntimeCheckpoint("warmupActiveVectorCache:start", `chat=${chatId || "-"} enabled=${vectorCfg?.enabled ? 1 : 0}`);
    await retainRecallRuntimeOnly(chatId || null);
    assertCurrent();
    if (!vectorCfg?.enabled) {
        if (chatId) {
            logRecallRuntimeCheckpoint("warmupActiveVectorCache:clear-disabled", `chat=${chatId}`);
            await clearRecallRuntime();
        }
        return;
    }
    if (!chatId) return;
    await prepareOwnerCache();
    assertCurrent();
    // The runtime owns session-scoped vectors; this does not create a resident cache.
    const result = await warmRecallRuntime(chatId, { reason: 'active-chat-warmup' });
    assertCurrent();
    logRecallRuntimeCheckpoint("warmupActiveVectorCache:done", `chat=${chatId} skipped=${result?.skipped ? 1 : 0} status=${result?.stats?.status || '-'}`);
    if (activeChatId === chatId) {
        void sendVectorStatsToFrame().catch(error => xbLog.warn(MODULE_ID, SUMMARY_FEEDBACK_COPY.statsRefreshFailed, error));
    }
}

async function finishVectorConfigTransition(previousConfig, nextConfig, reason, writeSession) {
    if (JSON.stringify(previousConfig) !== JSON.stringify(nextConfig)) serviceTests.cancel();
    const nextEnabled = !!nextConfig?.enabled;
    const configChanged = !!previousConfig?.enabled !== nextEnabled
        || getEngineFingerprint(previousConfig) !== getEngineFingerprint(nextConfig);
    if (!configChanged) return false;

    clearEmbeddingFailureNotice();

    logRecallRuntimeCheckpoint('vectorConfig:shutdown-runtime', `reason=${reason} enabled=${nextEnabled ? 1 : 0}`);
    await shutdownRecallRuntime();
    if (
        isVectorWriteSessionCurrent(writeSession)
        && nextEnabled
        && isStorySummaryConsumableForCurrentChat()
    ) {
        scheduleVectorIntegrityCheck(0);
    }
    return true;
}

function invalidateRecallForConfigChange(change, reason) {
    if (change === 'reuse-only') {
        // A new deadline applies to future requests, not this generation's prompt or work.
        recallReuse.invalidate();
    } else if (change) {
        serviceTests.cancel();
        cancelRecallAndClearPrompt(reason);
    }
}

async function changePanelConfig(reason, applyChange, vectorChanged = true) {
    return changeSummaryConfig({
        chatId: getContext()?.chatId || '',
        reason: `summary-config:${reason}`,
        vectorChanged,
        applyChange,
        invalidateRecall: change => invalidateRecallForConfigChange(change, 'vector-config-changed'),
        afterVectorChange: (previous, next, session) => finishVectorConfigTransition(previous, next, reason, session),
    });
}

async function rebuildActiveVectorCacheAfterSummary(execution) {
    assertSummaryExecutionActive(execution);
    const vectorCfg = getVectorConfig();
    if (!vectorCfg?.enabled) return;

    const chatId = execution.chatId;

    try {
        logRecallRuntimeCheckpoint("afterSummaryRefresh:start", `chat=${chatId}`);
        postSummaryExecution(execution, { type: 'SUMMARY_STATUS', statusText: '总结已保存，正在更新检索状态…' });
        let result = await refreshRecallRuntime(chatId, { reason: 'after-summary' });
        assertSummaryExecutionActive(execution);
        if (result?.stale) {
            logRecallRuntimeCheckpoint("afterSummaryRefresh:retry", `chat=${chatId}`);
            result = await refreshRecallRuntime(chatId, { reason: 'after-summary-retry' });
            assertSummaryExecutionActive(execution);
        }
        if (result?.skipped) {
            xbLog.info(MODULE_ID, "大总结后召回运行时已标记待加载");
        } else if (!result?.ready) {
            xbLog.warn(MODULE_ID, "大总结后召回运行时状态更新未完成");
        } else {
            xbLog.info(MODULE_ID, "大总结后召回运行时已更新状态");
        }
        logRecallRuntimeCheckpoint("afterSummaryRefresh:done", `chat=${chatId} ready=${result?.ready ? 1 : 0} stale=${result?.stale ? 1 : 0}`);
        await sendVectorStatsToFrame();
    } catch (error) {
        if (!isSummaryExecutionActive(execution)) {
            await clearRecallRuntime(chatId);
            throw createSummaryGenerationCancelledError();
        }
        throw error;
    }
}

function buildEventLexicalSignature(event) {
    const participants = Array.isArray(event?.participants) ? event.participants.join(" ") : "";
    return `${event?.title || ""} ${participants} ${event?.summary || ""}`.trim();
}

async function collectMissingEventVectorPairs(chatId, events, fingerprint, heldIds) {
    const existingVectors = await getEventVectorDescriptors(chatId);
    const held = new Set(heldIds);
    return selectMissingEventVectorPairs(events.filter(event => !held.has(event.id)), existingVectors, fingerprint);
}

async function autoVectorizeMissingEventsNow(store, execution, writeSession) {
    return trackVectorActivity({ chatId: execution.chatId, phase: 'l2-vectorization', api: getVectorConfig()?.embeddingApi, unit: 'events' },
        activity => autoVectorizeMissingEventsInner(store, execution, writeSession, activity));
}

async function autoVectorizeMissingEventsInner(store, execution, writeSession, activity) {
    assertSummaryExecutionActive(execution);
    if (!isVectorWriteSessionCurrent(writeSession)) return;
    const vectorCfg = getVectorConfig();
    if (!vectorCfg?.enabled) return;

    const chatId = execution.chatId;
    const receiptChatId = getChatIdentity(getContext());
    const events = store?.json?.events || [];
    const fingerprint = getEngineFingerprint(vectorCfg);
    const meta = await getMeta(chatId);
    assertSummaryExecutionActive(execution);
    if (meta?.fingerprint && meta.fingerprint !== fingerprint) return;

    const pairs = await collectMissingEventVectorPairs(chatId, events, fingerprint, meta?.legacyHeld?.events);
    activity.update({ total: pairs.length, state: 'embedding' });
    assertSummaryExecutionActive(execution);

    if (!pairs.length) return;

    try {
        const batchSize = 20;
        const signal = mergeAbortSignals(execution.controller.signal, writeSession.signal);

        for (let i = 0; i < pairs.length; i += batchSize) {
            const batch = pairs.slice(i, i + batchSize);
            const texts = batch.map((p) => p.text);
            activity.update({ activeUnits: batch.length });

            const vectors = await embedForStorage(texts, vectorCfg, { chatId: receiptChatId, signal });
            assertSummaryExecutionActive(execution);
            if (!isVectorWriteSessionCurrent(writeSession)) return;
            const items = batch.map((p, idx) => ({
                eventId: p.id,
                vector: vectors[idx],
                sourceHash: inputDigest('event', texts[idx]),
            }));

            if (!isVectorWriteSessionCurrent(writeSession)) return;
            await writeSession.commit(() => saveEventVectorsToDb(chatId, items, fingerprint));
            acknowledgeStoredEmbeddings(texts, vectorCfg, { chatId: receiptChatId });
            activity.update({ completed: Math.min(i + batch.length, pairs.length), activeUnits: 0 });
            assertSummaryExecutionActive(execution);
        }

        xbLog.info(MODULE_ID, `L2 自动增量完成: ${pairs.length} 个事件`);
        await sendVectorStatsToFrame();
    } catch (e) {
        assertSummaryExecutionActive(execution);
        if (e?.name === 'AbortError' || !isVectorWriteSessionCurrent(writeSession)) {
            throw createSummaryGenerationCancelledError();
        }
        throw new Error('总结后的事件向量化失败', { cause: e });
    }
}

async function autoVectorizeMissingEvents(store, execution) {
    assertSummaryExecutionActive(execution);
    return runVectorGenerationTask(
        {
            chatId: execution.chatId,
            kind: 'summary-event-vectorization',
            scope: VECTOR_WRITE_SCOPES.EMBEDDING,
        },
        (writeSession) => autoVectorizeMissingEventsNow(store, execution, writeSession),
    );
}

async function repairMissingEventVectorsNow(targetChatId, writeSession, onProgress = null, options = {}) {
    return trackVectorActivity({ chatId: targetChatId, phase: 'l2-vector-repair', api: getVectorConfig()?.embeddingApi, unit: 'events' },
        activity => repairMissingEventVectorsInner(targetChatId, writeSession, onProgress, activity, options));
}

async function repairMissingEventVectorsInner(targetChatId, writeSession, onProgress, activity, { retryFailed = false } = {}) {
    let repaired = 0;
    let failureCode = 'event_vector_read_failed';
    const receiptChatId = getChatIdentity(getContext());
    try {
        const vectorCfg = getVectorConfig();
        if (!vectorCfg?.enabled) return { success: false, repaired: 0, code: 'disabled' };

        const events = structuredClone(getSummaryStore()?.json?.events || []);

        const fingerprint = getEngineFingerprint(vectorCfg);
        const meta = await getMeta(targetChatId);
        if (!isVectorWriteSessionCurrent(writeSession)) {
            return { success: false, cancelled: true, repaired, code: 'vector_config_changed' };
        }
        if (meta?.fingerprint && meta.fingerprint !== fingerprint) {
            return { success: false, repaired: 0, code: 'fingerprint_mismatch' };
        }

        const descriptors = await getEventVectorDescriptors(targetChatId);
        if (!isVectorWriteSessionCurrent(writeSession)) return { success: false, cancelled: true, repaired };
        const obsoleteIds = orphanVectorIds(descriptors, new Set(events.map(event => event.id)), 'eventId');
        failureCode = 'event_vector_write_failed';
        if (obsoleteIds.length) await writeSession.commit(async () => {
            const currentIds = new Set((getSummaryStore()?.json?.events || []).map(event => event.id));
            await deleteEventVectorsByIds(targetChatId, obsoleteIds.filter(id => !currentIds.has(id)));
        });
        const held = new Set(meta?.legacyHeld?.events);
        const pairs = selectMissingEventVectorPairs(events.filter(event => !held.has(event.id)), descriptors, fingerprint);
        activity.update({ total: pairs.length, state: 'embedding' });
        onProgress?.(0, pairs.length);
        if (!pairs.length) return { success: true, repaired: 0 };

        for (let i = 0; i < pairs.length; i += 20) {
            const batch = pairs.slice(i, i + 20);
            activity.update({ activeUnits: batch.length });
            failureCode = 'repair_failed';
            const vectors = await embedForStorage(batch.map(pair => pair.text), vectorCfg, { chatId: receiptChatId, signal: writeSession.signal, retryFailed });
            if (
                getContext()?.chatId !== targetChatId
                || getChatIdentity(getContext()) !== receiptChatId
                || !isStorySummaryEnabledForCurrentChat()
                || !isVectorWriteSessionCurrent(writeSession)
            ) return { success: false, repaired, code: 'vector_config_changed' };

            const currentEvents = new Map((getSummaryStore()?.json?.events || [])
                .filter(event => event?.id)
                .map(event => [event.id, buildEventVectorText(event)]));
            const items = batch
                .map((pair, index) => ({ pair, vector: vectors[index] }))
                .filter(item => currentEvents.get(item.pair.id) === item.pair.text)
                .map(item => ({ eventId: item.pair.id, vector: item.vector, sourceHash: inputDigest('event', item.pair.text) }));
            if (items.length > 0) {
                if (!isVectorWriteSessionCurrent(writeSession)) {
                    return { success: false, repaired, code: 'vector_config_changed' };
                }
                failureCode = 'event_vector_write_failed';
                const savedCount = await writeSession.commit(async () => {
                    if (getChatIdentity(getContext()) !== receiptChatId) throw createAbortError();
                    const current = new Map((getSummaryStore()?.json?.events || []).map(event => [event.id, buildEventVectorText(event)]));
                    const validItems = items.filter(item => inputDigest('event', current.get(item.eventId) || '') === item.sourceHash);
                    if (validItems.length) {
                        await saveEventVectorsToDb(targetChatId, validItems, fingerprint);
                        acknowledgeStoredEmbeddings(validItems.map(item => current.get(item.eventId)), vectorCfg, { chatId: receiptChatId });
                    }
                    return validItems.length;
                });
                repaired += savedCount;
                onProgress?.(repaired, pairs.length);
            }
            activity.update({ completed: Math.min(i + batch.length, pairs.length), activeUnits: 0 });
        }

        if (repaired > 0) {
            xbLog.info(MODULE_ID, `L2 自动补齐完成: ${repaired} 个事件`);
        }
        return { success: true, repaired };
    } catch (error) {
        if (error?.name === 'AbortError' || !isVectorWriteSessionCurrent(writeSession)) {
            return { success: false, cancelled: true, repaired, code: 'vector_config_changed' };
        }
        xbLog.warn(MODULE_ID, 'L2 自动补齐失败', error);
        return { success: false, repaired, code: failureCode, error,
            ...(Number.isInteger(Number(error?.httpStatus)) ? { httpStatus: Number(error.httpStatus) } : {}) };
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// L2 跟随编辑同步（用户编辑 events 时调用）
// ═══════════════════════════════════════════════════════════════════════════

function syncEventVectorsOnEdit(oldEvents, newEvents) {
    const targetChatId = getContext()?.chatId || '';
    if (!targetChatId) return;
    const oldById = new Map((oldEvents || []).map(event => [event.id, event]));
    const newIds = new Set((newEvents || []).map(event => event.id));
    const deletedIds = [...oldById.keys()].filter(id => !newIds.has(id));
    // Lexical changes follow each saved edit immediately, independently of the
    // vector write queue. The index owns batching, tokenization and publication.
    removeEventDocuments(deletedIds, targetChatId);
    addEventDocuments((newEvents || []).filter(event => (
        buildEventLexicalSignature(oldById.get(event.id)) !== buildEventLexicalSignature(event)
    )), targetChatId);
    refreshEntityLexiconAndWarmup();

    const vectorChangedIds = [...deletedIds, ...(newEvents || [])
        .filter(event => buildEventVectorText(oldById.get(event.id)) !== buildEventVectorText(event))
        .map(event => event.id)];
    // Ordinary edits never cancel earlier deltas. Only an explicit clear or
    // rollback changes this token. Queue identities, not obsolete event bodies.
    return syncEventVectorsOnEditNow(vectorChangedIds, eventEditSyncToken, targetChatId);
}

function cancelPendingEventEditSync() {
    eventEditSyncToken += 1;
}

async function syncEventVectorsOnEditWrite(changedIds, syncToken, targetChatId, writeSession) {
    const receiptChatId = getChatIdentity(getContext());
    try {
        const vectorCfg = getVectorConfig();
        const { chatId } = getContext();
        if (!chatId || chatId !== targetChatId || !vectorCfg?.enabled || !isStorySummaryConsumableForCurrentChat()) return;
        if (
            syncToken !== eventEditSyncToken
            || isChatStale(chatId)
            || !isVectorWriteSessionCurrent(writeSession)
        ) return;

        // Resolve only this edit's affected IDs against the current source.
        // Later edits of other events retain their own place in the write queue.
        const currentById = new Map((getSummaryStore()?.json?.events || []).map(event => [event.id, event]));
        const changes = changedIds.map(id => ({ id, text: buildEventVectorText(currentById.get(id)) }));
        const deletedIds = changes.filter(item => !item.text).map(item => item.id);
        const pairs = changes.filter(item => item.text);
        if (syncToken !== eventEditSyncToken || isChatStale(chatId)) return;

        if (deletedIds.length > 0) {
            if (!isVectorWriteSessionCurrent(writeSession)) return;
            await writeSession.commit(() => deleteEventVectorsByIds(chatId, deletedIds));
            xbLog.info(MODULE_ID, `L2 同步删除: ${deletedIds.length} 个事件向量`);
        }

        if (pairs.length > 0) {
            const fingerprint = getEngineFingerprint(vectorCfg);
            const meta = await getMeta(chatId);
            if (!isVectorWriteSessionCurrent(writeSession) || getChatIdentity(getContext()) !== receiptChatId) return;
            if (meta.fingerprint && meta.fingerprint !== fingerprint) {
                scheduleVectorIntegrityCheck(0, { allowEventRepair: false, allowChunkRepair: false, allowStateRepair: false });
                return;
            }
            const batchSize = 20;

            for (let i = 0; i < pairs.length; i += batchSize) {
                if (
                    syncToken !== eventEditSyncToken
                    || isChatStale(chatId)
                    || !isVectorWriteSessionCurrent(writeSession)
                ) return;
                const batch = pairs.slice(i, i + batchSize);
                try {
                    const vectors = await embedForStorage(batch.map((p) => p.text), vectorCfg, { chatId: receiptChatId, signal: writeSession.signal });
                    if (
                        !Array.isArray(vectors)
                        || vectors.length < batch.length
                        || vectors.slice(0, batch.length).some(vector => !vector?.length)
                    ) {
                        throw new Error(`Embedding 响应数量不匹配: expect>=${batch.length}, got=${vectors?.length || 0}`);
                    }
                    if (
                        syncToken !== eventEditSyncToken
                        || isChatStale(chatId)
                        || getChatIdentity(getContext()) !== receiptChatId
                        || !isVectorWriteSessionCurrent(writeSession)
                    ) return;
                    const currentEventTexts = new Map((getSummaryStore()?.json?.events || [])
                        .filter(event => event?.id)
                        .map(event => [event.id, buildEventVectorText(event)]));
                    const items = batch
                        .map((pair, index) => ({ pair, vector: vectors[index] }))
                        .filter(item => currentEventTexts.get(item.pair.id) === item.pair.text)
                        .map(item => ({ eventId: item.pair.id, vector: item.vector, sourceHash: inputDigest('event', item.pair.text) }));
                    if (items.length > 0) {
                        if (!isVectorWriteSessionCurrent(writeSession)) return;
                        await writeSession.commit(async () => {
                            if (getChatIdentity(getContext()) !== receiptChatId) throw createAbortError();
                            const current = new Map((getSummaryStore()?.json?.events || []).map(event => [event.id, buildEventVectorText(event)]));
                            const validItems = items.filter(item => inputDigest('event', current.get(item.eventId) || '') === item.sourceHash);
                            if (validItems.length) {
                                await saveEventVectorsToDb(chatId, validItems, fingerprint);
                                acknowledgeStoredEmbeddings(validItems.map(item => current.get(item.eventId)), vectorCfg, { chatId: receiptChatId });
                            }
                        });
                    }
                    if (items.length !== batch.length) scheduleVectorIntegrityCheck(0);
                } catch (error) {
                    if (error?.name === 'AbortError' || !isVectorWriteSessionCurrent(writeSession)) return;
                    if (syncToken === eventEditSyncToken && !isChatStale(chatId)) {
                        const failedExistingIds = batch.map(pair => pair.id);
                        if (failedExistingIds.length > 0) {
                            try {
                                await writeSession.commit(() => deleteEventVectorsByIds(chatId, failedExistingIds));
                            } catch (cleanupError) {
                                xbLog.warn(MODULE_ID, 'L2 编辑失败后的旧向量清理失败', cleanupError);
                            }
                        }
                        scheduleVectorIntegrityCheck(0);
                    }
                    throw error;
                }
            }
        }

        if (pairs.length > 0) {
            xbLog.info(MODULE_ID, `L2 向量同步刷新: ${pairs.length} 个事件`);
        }

        if (deletedIds.length > 0 || pairs.length > 0) {
            await sendVectorStatsToFrame();
        }
    } catch (e) {
        if (e?.name === 'AbortError' || !isVectorWriteSessionCurrent(writeSession)) return;
        xbLog.error(MODULE_ID, "L2 编辑同步失败", e);
        if (getContext()?.chatId === targetChatId) scheduleVectorIntegrityCheck(0);
    }
}

async function syncEventVectorsOnEditNow(changedIds, syncToken, targetChatId) {
    if (!targetChatId || !changedIds.length) return;
    return runVectorGenerationTask(
        {
            chatId: targetChatId,
            kind: 'event-edit-sync',
            scope: VECTOR_WRITE_SCOPES.EMBEDDING,
        },
        (writeSession) => syncEventVectorsOnEditWrite(
            changedIds,
            syncToken,
            targetChatId,
            writeSession,
        ),
    );
}

// ═══════════════════════════════════════════════════════════════════════════
// 向量完整性检测与派生数据自动修复
// ═══════════════════════════════════════════════════════════════════════════

async function repairVectorCacheForCurrentChat(targetChatId, layers) {
    const release = guard.acquire('vector');
    if (!release) return { cancelled: true };
    try {
        const result = await runVectorGenerationTask(
            { chatId: targetChatId, kind: 'cache-vector-repair', scope: VECTOR_WRITE_SCOPES.EMBEDDING },
            writeSession => repairVectorLayers(getVectorConfig(), targetChatId, writeSession, {
                layers,
                shouldCancel: () => !isBackgroundWorkLive(targetChatId) || isHostGenerating(),
            }),
        );
        return result || { cancelled: true };
    } finally {
        release();
    }
}

let integrityReadVersion = 0;
let integrityLifecycleVersion = 0;
function publishVectorIntegrity(status, issues = []) {
    const copy = SUMMARY_FEEDBACK_COPY.vectorIntegrity;
    postToFrame({ type: 'VECTOR_INTEGRITY', status,
        message: status === 'issues' ? copy.status(issues) : copy[status] || '' });
}

async function refreshVectorIntegrity() {
    const version = ++integrityReadVersion;
    const chatId = getContext()?.chatId;
    const requestCurrent = () => version === integrityReadVersion && chatId === getContext()?.chatId;
    try {
        await checkVectorIntegrity({ allowEventRepair: false, allowChunkRepair: false, readOnly: true, requestCurrent });
    } catch (error) {
        xbLog.warn(MODULE_ID, SUMMARY_FEEDBACK_COPY.statsRefreshFailed, error);
        if (requestCurrent()) publishVectorIntegrity('unavailable');
    }
}

async function checkVectorIntegrity(options = {}) {
    const { allowEventRepair = true, allowChunkRepair = true, allowStateRepair = true,
        readOnly = false, requestCurrent = () => true } = options;
    if (!requestCurrent()) return;
    const vectorCfg = getVectorConfig();
    const { chat, chatId } = getContext();
    if (!vectorCfg?.enabled || !chatId || !chat?.length) {
        publishVectorIntegrity('idle');
        return;
    }
    const lifecycleVersion = integrityLifecycleVersion;
    const isRequestCurrent = () => requestCurrent() && lifecycleVersion === integrityLifecycleVersion
        && isBackgroundWorkLive(chatId);
    if (!isRequestCurrent()) return;
    const reschedule = () => {
        if (!isRequestCurrent() || getContext()?.chatId !== chatId) return;
        publishVectorIntegrity('pending');
        if (!readOnly && isBackgroundWorkLive(chatId)) {
            scheduleVectorIntegrityCheck(BACKGROUND_VISIBLE_GRACE_MS, options);
        }
    };
    if (guard.isAnyRunning('summary', 'vector', 'anchor')) {
        reschedule();
        return;
    }
    if (!readOnly) {
        if (getMemoryCommitState() === 'unconfirmed') { reschedule(); return; }
        await ensureCurrentSources(null, { requireSummary: false, recover: false });
        if (!isRequestCurrent() || getContext()?.chatId !== chatId) return;
    }
    if (readOnly ? pendingVectorMaintenanceByChat.has(chatId) : deferVectorIntegrityUntilMaintenance(chatId)) {
        publishVectorIntegrity('pending');
        return;
    }

    const snapshot = captureMaintenanceSnapshot(chatId);
    if (!snapshot) {
        reschedule();
        return;
    }

    const isCurrent = () => isRequestCurrent() && getContext()?.chatId === chatId
        && isMaintenanceSnapshotCurrent(snapshot);
    publishVectorIntegrity('checking');
    const store = getSummaryStore();
    const anchorStats = await getAnchorStats();
    if (!isCurrent()) { reschedule(); return; }
    const sourceEvents = (store?.json?.events || []).map(event => ({
        id: event?.id,
        title: event?.title,
        summary: event?.summary,
    }));

    const meta = await getMeta(chatId);
    const fingerprint = getEngineFingerprint(vectorCfg);
    if (!isCurrent()) {
        reschedule();
        return;
    }

    const fingerprintMismatch = Boolean(meta.fingerprint && meta.fingerprint !== fingerprint);

    const l0VectorStatus = await getL0VectorBuildStatus(chatId, { vectorConfig: vectorCfg });
    if (!isCurrent()) {
        reschedule();
        return;
    }
    let missingEventPairs = [];
    if (!meta.fingerprint || meta.fingerprint === fingerprint) {
        missingEventPairs = await collectMissingEventVectorPairs(chatId, sourceEvents, fingerprint, meta?.legacyHeld?.events);
    }
    if (!isCurrent()) {
        reschedule();
        return;
    }
    if (!l0VectorStatus.success && !l0VectorStatus.fingerprintMismatch) {
        if (l0VectorStatus.stale || l0VectorStatus.code === 'disabled') { reschedule(); return; }
        throw l0VectorStatus.error || new Error(l0VectorStatus.code || 'state_vector_read_failed');
    }

    // Scan before selecting repairs: invalid memory sources must never be sent
    // back to embedding, and every selected layer gets at most one attempt.
    const cacheCheck = await checkVectorCacheConsistency({
        targetChatId: chatId,
        isCurrent: () => !isHostGenerating() && isBackgroundWorkLive(chatId) && isCurrent(),
    });
    if (cacheCheck.status === 'deferred') {
        reschedule();
        return;
    }
    if (!isCurrent()) { reschedule(); return; }
    noteChunkInspection(getContext().chatMetadata, chatId, cacheCheck);
    const previousFailures = vectorRecoveryFailure?.chatId === chatId ? vectorRecoveryFailure.failures : [];
    const layers = planVectorRecovery({ readOnly, fingerprintMismatch, cacheCheck, l0Status: l0VectorStatus,
        metadataFailure: previousFailures.some(failure => failure.result.code === 'metadata_write_failed'),
        missingEventCount: missingEventPairs.length, allowEventRepair, allowChunkRepair, allowStateRepair });
    if (layers.length) {
        publishVectorIntegrity('repairing');
        const result = await repairVectorCacheForCurrentChat(chatId, layers);
        if (!isRequestCurrent() || isChatStale(chatId)) return;
        if (result.cancelled) {
            reschedule();
            return;
        }
        // The queue and guard have settled. Read fresh state rather than using
        // an old scan, and never retry failed paid work in this inspection round.
        const failures = mergeVectorRecoveryFailures(previousFailures, result.attempted || [], result.failures);
        vectorRecoveryFailure = failures.length ? { chatId, failures } : null;
        const verify = { allowEventRepair: false, allowChunkRepair: false, allowStateRepair: false,
            requestCurrent: isRequestCurrent };
        try {
            await checkVectorIntegrity(verify);
        } catch (error) {
            if (isRequestCurrent()) {
                publishVectorIntegrity('unavailable');
                scheduleVectorIntegrityCheck(BACKGROUND_VISIBLE_GRACE_MS, verify);
            }
            xbLog.warn(MODULE_ID, SUMMARY_FEEDBACK_COPY.statsRefreshFailed, error);
        }
        return;
    }
    const issues = buildVectorIntegrityIssues({
        cacheInconsistent: cacheCheck.status === 'inconsistent',
        cacheRepairable: cacheCheck.repairable === true,
        cacheSourceInvalid: cacheCheck.sourceInvalid === true,
        recoveryFailures: previousFailures,
        fingerprintMismatch,
        chunkFloorGap: cacheCheck.missingChunkFloors?.length || 0,
        incompleteL0AnchorFloorCount: Number(anchorStats.incomplete || 0),
        missingL0VectorFloorCount: l0VectorStatus.success ? Number(l0VectorStatus.missingFloors || 0) : 0,
        missingEventVectorCount: missingEventPairs.length,
    });

    if (readOnly ? pendingVectorMaintenanceByChat.has(chatId) : deferVectorIntegrityUntilMaintenance(chatId)) {
        if (isRequestCurrent() && getContext()?.chatId === chatId) publishVectorIntegrity('pending');
        return;
    }
    if (!isCurrent()) {
        reschedule();
        return;
    }
    // Background health is a panel state, not a failed user operation. The
    // underlying scan keeps its diagnostic receipt, including real corruption.
    if (!issues.length && vectorRecoveryFailure?.chatId === chatId) vectorRecoveryFailure = null;
    publishVectorIntegrity(issues.length ? 'issues' : 'ready', issues);
}

// ═══════════════════════════════════════════════════════════════════════════
// Overlay 面板
// ═══════════════════════════════════════════════════════════════════════════

let stopOverlayViewport = null;

function setDreamFullScreen(enabled) {
    const overlay = document.getElementById('xiaobaix-story-summary-overlay');
    if (!overlay) return;
    const overrides = { inset: '0px', shadow: 'none', surface: '#000', bleed: '0 0 0 100vmax #000' };
    for (const [key, value] of Object.entries(overrides)) {
        if (enabled) overlay.style.setProperty(`--xb-dream-${key}`, value);
        else overlay.style.removeProperty(`--xb-dream-${key}`);
    }
}

function createOverlay() {
    if (overlayCreated) return;
    overlayCreated = true;

    const $overlay = $(`
        <div id="xiaobaix-story-summary-overlay" style="
            position: fixed !important; left: 0 !important;
            width: 100vw !important;
            z-index: 99999 !important; display: none; overflow: hidden !important;
            box-shadow: var(--xb-dream-bleed, none) !important;
        ">
            <div class="xb-ss-backdrop" style="
                position: absolute !important; inset: 0 !important;
                background: rgba(0,0,0,.55) !important;
                backdrop-filter: blur(4px) !important;
            "></div>
            <div class="xb-ss-frame-wrap" style="
                position: absolute !important; inset: var(--xb-dream-inset, 12px) !important; z-index: 1 !important;
            ">
                <iframe id="xiaobaix-story-summary-iframe" class="xiaobaix-iframe"
                    src="${iframePath}"
                    style="width:100% !important; height:100% !important; border:none !important;
                           border-radius:var(--xb-dream-inset, 12px) !important;
                           box-shadow:var(--xb-dream-shadow, 0 0 30px rgba(0,0,0,.4)) !important;
                           background:var(--xb-dream-surface, #fafafa) !important;">
                </iframe>
            </div>
        </div>
    `);

    $overlay.on("click", ".xb-ss-backdrop", hideOverlay);
    document.body.appendChild($overlay[0]);
    stopOverlayViewport = observeViewport(() => {
        for (const [property, value] of Object.entries(getSafeViewportStyles())) {
            $overlay[0].style.setProperty(property, value, 'important');
        }
    });
    window.addEventListener(MESSAGE_EVENT, handleFrameMessageEvent);
}

function showOverlay() {
    if (!overlayCreated) createOverlay();
    $("#xiaobaix-story-summary-overlay").show();
}

function hideOverlay() {
    unsubscribeAgentSettings?.();
    unsubscribeAgentSettings = undefined;
    unsubscribeChatPreview?.();
    unsubscribeChatPreview = undefined;
    dreamView.close();
    stopOverlayViewport?.();
    stopOverlayViewport = null;
    removeBackupManagerModal();
    document.getElementById("xiaobaix-story-summary-overlay")?.remove();
    overlayCreated = false;
    frameReady = false;
    pendingFrameMessages = [];
    window.removeEventListener(MESSAGE_EVENT, handleFrameMessageEvent);
}

// ═══════════════════════════════════════════════════════════════════════════
// 楼层按钮
// ═══════════════════════════════════════════════════════════════════════════

function createSummaryBtn(mesId) {
    const btn = document.createElement("div");
    btn.className = "mes_btn xiaobaix-story-summary-btn";
    btn.title = "剧情总结";
    btn.dataset.mesid = mesId;
    btn.innerHTML = '<i class="fa-solid fa-chart-line"></i>';
    btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!getSettings().storySummary?.enabled) return;
        currentMesId = Number(mesId);
        openPanelForMessage(currentMesId);
    });
    return btn;
}

function addSummaryBtnToMessage(mesId) {
    if (!messageButtonOwnership.ownsButtons()) return;
    if (!getSettings().storySummary?.enabled) return;
    const msg = document.querySelector(`#chat .mes[mesid="${mesId}"]`);
    if (!msg || msg.querySelector(".xiaobaix-story-summary-btn")) return;

    const btn = createSummaryBtn(mesId);
    if (window.registerButtonToSubContainer?.(mesId, btn)) return;

    msg.querySelector(".flex-container.flex1.alignitemscenter")?.appendChild(btn);
}

export function configureStorySummaryRuntime({ ownsMessageButtons: nextOwnership = true, saveChatState, observeDreamSave } = {}) {
    messageButtonOwnership.configure(nextOwnership);
    if (saveChatState) saveChatSummaryState = saveChatState;
    if (observeDreamSave) dreamSaveObserver = observeDreamSave;
}

export function mountStorySummaryButton(message, mesId) {
    if (!getSettings().storySummary?.enabled || message.querySelector('.xiaobaix-story-summary-btn')) return;
    const button = createSummaryBtn(mesId);
    if (!window.registerButtonToSubContainer?.(mesId, button)) {
        message.querySelector('.flex-container.flex1.alignitemscenter')?.appendChild(button);
    }
    return () => button.remove();
}

function initButtonsForAll() {
    if (!messageButtonOwnership.ownsButtons()) return;
    if (!getSettings().storySummary?.enabled) return;
    $("#chat .mes").each((_, el) => {
        const mesId = el.getAttribute("mesid");
        if (mesId != null) addSummaryBtnToMessage(mesId);
    });
}

function initButtonForLatestMessage() {
    if (!messageButtonOwnership.ownsButtons()) return;
    if (!getSettings().storySummary?.enabled) return;
    const { chat } = getContext();
    const mesId = Array.isArray(chat) ? chat.length - 1 : null;
    if (mesId != null && mesId >= 0) addSummaryBtnToMessage(mesId);
}

// ═══════════════════════════════════════════════════════════════════════════
// 面板数据发送
// ═══════════════════════════════════════════════════════════════════════════

async function synchronizeSavedSummaryConfig(assertCurrent = () => {}) {
    return synchronizeSummaryConfig({
        chatId: getContext()?.chatId || '',
        assertCurrent,
        beforeApply: (previous, next) => {
            if (JSON.stringify(previous.vector) !== JSON.stringify(next.vector)) serviceTests.cancel();
            invalidateRecallForConfigChange(getRecallConfigChange(previous, next), 'recall-config-reloaded');
        },
        afterVectorChange: (previous, next, session) => finishVectorConfigTransition(previous, next, 'server-reload', session),
    });
}

async function sendSavedConfigToFrame() {
    try {
        const savedConfig = await synchronizeSavedSummaryConfig();
        postToFrame({
            type: "LOAD_PANEL_CONFIG",
            config: savedConfig,
            builtInSummaryPrompts: getSummaryPrompts(savedConfig),
        });
    } catch (e) {
        xbLog.warn(MODULE_ID, SUMMARY_FEEDBACK_COPY.configLoad.failed, e);
        postToFrame({ type: 'PANEL_CONFIG_LOAD_ERROR', message: e.name === 'AbortError'
            ? SUMMARY_FEEDBACK_COPY.configLoad.interrupted : e.message });
    }
}

function getHideUiSettings() {
    const cfg = getSummaryPanelConfig() || {};
    const ui = cfg.ui || {};
    const parsedKeep = Number.parseInt(ui.keepVisibleCount, 10);
    const keepVisibleCount = Number.isFinite(parsedKeep) ? Math.max(0, Math.min(50, parsedKeep)) : 6;
    return {
        hideSummarized: !!ui.hideSummarized,
        keepVisibleCount,
        useVectorBoundary: ui.useVectorBoundary !== false,
    };
}

function setHideUiSettings(patch = {}) {
    const cfg = getSummaryPanelConfig() || {};
    const current = getHideUiSettings();
    const next = {
        ...cfg,
        ui: {
            ...(cfg.ui || {}),
            hideSummarized: patch.hideSummarized !== undefined ? !!patch.hideSummarized : current.hideSummarized,
            keepVisibleCount: patch.keepVisibleCount !== undefined
                ? (() => {
                    const parsedKeep = Number.parseInt(patch.keepVisibleCount, 10);
                    return Number.isFinite(parsedKeep) ? Math.max(0, Math.min(50, parsedKeep)) : 6;
                })()
                : current.keepVisibleCount,
            useVectorBoundary: patch.useVectorBoundary !== undefined
                ? !!patch.useVectorBoundary
                : current.useVectorBoundary,
        },
    };
    if (recallConfigKey(cfg) !== recallConfigKey(next)) cancelRecallAndClearPrompt('evidence-visibility-changed');
    saveSummaryPanelConfig(next);
    return next.ui;
}

async function sendFrameBaseData(store, totalFloors) {
    const ui = getHideUiSettings();
    const { chat, chatMetadata } = getContext();
    const hiddenCount = countOwnedHidden(chat);

    const lastSummarized = store?.lastSummarizedMesId ?? -1;
    const rollbackTargetEndMesId = getRollbackOnceTargetEndMesId(store);
    postToFrame({
        type: "SUMMARY_BASE_DATA",
        stats: {
            totalFloors,
            summarizedUpTo: lastSummarized + 1,
            eventsCount: store?.json?.events?.length || 0,
            pendingFloors: Math.max(0, totalFloors - getSummarySourceStart(lastSummarized, chatMetadata)),
            rollbackWarning: lastSummarized === totalFloors,
            hiddenCount,
        },
        hideSummarized: ui.hideSummarized,
        keepVisibleCount: ui.keepVisibleCount,
        useVectorBoundary: ui.useVectorBoundary,
        vectorEnabled: !!getVectorConfig()?.enabled,
        canRollback: rollbackTargetEndMesId != null,
        rollbackTargetSummarizedUpTo: rollbackTargetEndMesId == null ? 0 : rollbackTargetEndMesId + 1,
        rollbackWillResetBoundary: rollbackTargetEndMesId != null && rollbackTargetEndMesId < 0,
    });
}

function sendFrameFullData(store, totalFloors) {
    if (store?.json) {
        postToFrame({
            type: "SUMMARY_FULL_DATA",
            payload: buildFramePayload(store),
        });
    } else {
        postToFrame({ type: "SUMMARY_CLEARED", payload: { totalFloors, chatIdentity: getChatIdentity(getContext()), userName: getContext().name1 || '' } });
    }
}

function buildFramePayload(store) {
    const json = store?.json || {};
    const facts = json.facts || [];
    return {
        chatId: getContext().chatId || '',
        userName: getContext().name1 || '',
        chatIdentity: getChatIdentity(getContext()),
        removedGraphPeople: store?.removedGraphPeople || [],
        keywords: json.keywords || [],
        events: json.events || [],
        characters: {
            main: json.characters?.main || [],
            relationships: extractRelationshipsFromFacts(facts),
        },
        arcs: json.arcs || [],
        facts,
        characterAliases: normalizeCharacterAliases(json.characterAliases)
            .map(({ from, to, evidence }) => ({ from, to, evidence })),
        lastSummarizedMesId: store?.lastSummarizedMesId ?? -1,
    };
}

function downloadSummaryMemoryPackage() {
    const { chatId, hostChatId } = getContext();
    if (!chatId) throw new Error(SUMMARY_TRANSFER_COPY.noChat);
    const payload = buildSummaryExportPackage(getSummaryStore());
    const name = String(hostChatId || chatId).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 80);
    const timestamp = payload.exportedAt.replace(/[:.]/g, '-');
    const filename = `memory_${name}_${timestamp}.json`;
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    try {
        link.click();
    } finally {
        link.remove();
        URL.revokeObjectURL(url);
    }
    return { filename };
}

function stripFloorMarker(summary) {
    return String(summary || "")
        .replace(/\s*\(#\d+(?:-\d+)?\)\s*$/, "")
        .trim();
}

function normalizeInternalFact(item) {
    const fact = item && typeof item === "object" ? item : {};
    const base = {
        id: String(fact?.id || "").trim(),
        s: String(fact?.s ?? "").trim(),
        p: String(fact?.p ?? "").trim(),
        o: String(fact?.o ?? "").trim(),
    };

    const stateValue = fact?._isState ?? fact?.isState;
    if (stateValue != null) {
        base._isState = !!stateValue;
    }

    const trendValue = String(fact?.trend ?? "").trim();
    if (trendValue) {
        base.trend = trendValue;
    }

    return base;
}

function normalizePortableFact(item) {
    const fact = item && typeof item === "object" ? item : {};
    const base = {
        id: String(fact?.id || "").trim(),
        s: String(fact?.人物名字 ?? "").trim(),
        p: String(fact?.种类 ?? "").trim(),
        o: String(fact?.描述 ?? "").trim(),
    };

    const stateValue = fact?._isState ?? fact?.isState ?? fact?.核心事实;
    if (stateValue != null) {
        base._isState = !!stateValue;
    }

    const trendValue = String(fact?.trend ?? fact?.趋势 ?? "").trim();
    if (trendValue) {
        base.trend = trendValue;
    }

    return base;
}

function serializePortableFact(fact) {
    const out = {
        人物名字: String(fact?.s || "").trim(),
        种类: String(fact?.p || "").trim(),
        描述: String(fact?.o || "").trim(),
    };

    if (fact?._isState != null) {
        out.核心事实 = !!fact._isState;
    }

    if (fact?.trend) {
        out.趋势 = String(fact.trend).trim();
    }

    return out;
}

function cloneSummaryJsonForPortability(json) {
    const src = json && typeof json === "object" ? json : {};
    const characters = src.characters && typeof src.characters === "object" ? src.characters : {};
    return {
        keywords: Array.isArray(src.keywords)
            ? src.keywords.map((item) => ({
                text: String(item?.text || "").trim(),
                weight: String(item?.weight || "").trim(),
            })).filter((item) => item.text)
            : [],
        events: Array.isArray(src.events)
            ? src.events.map((item) => ({
                id: String(item?.id || "").trim(),
                title: String(item?.title || "").trim(),
                timeLabel: String(item?.timeLabel || "").trim(),
                summary: stripFloorMarker(item?.summary),
                participants: Array.isArray(item?.participants)
                    ? item.participants.map((name) => String(name || "").trim()).filter(Boolean)
                    : [],
                memoryRole: normalizeEventMemoryRole(item?.memoryRole),
                causedBy: Array.isArray(item?.causedBy)
                    ? item.causedBy.map((id) => String(id || "").trim()).filter(Boolean)
                    : [],
            })).filter((item) => item.id || item.title || item.summary)
            : [],
        characters: {
            main: Array.isArray(characters.main)
                ? characters.main
                    .map((item) => typeof item === "string"
                        ? { name: String(item).trim() }
                        : { name: String(item?.name || "").trim() })
                    .filter((item) => item.name)
                : (Array.isArray(characters)
                    ? characters
                        .map((item) => typeof item === "string"
                            ? { name: String(item).trim() }
                            : { name: String(item?.name || "").trim() })
                        .filter((item) => item.name)
                    : []),
        },
        characterAliases: normalizeCharacterAliases(src.characterAliases)
            .map((item) => ({
                from: item.from,
                to: item.to,
                evidence: item.evidence,
            })),
        arcs: Array.isArray(src.arcs)
            ? src.arcs.map((item) => ({
                name: String(item?.name || "").trim(),
                trajectory: String(item?.trajectory || "").trim(),
                progress: Number.isFinite(Number(item?.progress)) ? Number(item.progress) : 0,
                moments: Array.isArray(item?.moments)
                    ? item.moments
                        .map((moment) => typeof moment === "string"
                            ? { text: String(moment).trim() }
                            : { text: String(moment?.text || "").trim() })
                        .filter((moment) => moment.text)
                    : [],
            })).filter((item) => item.name)
            : [],
        facts: Array.isArray(src.facts)
            ? src.facts.map(normalizeInternalFact).filter((item) => item.s && item.p && item.o)
            : [],
    };
}

function extractSummaryImportJson(raw) {
    const candidate = readSummaryPackageData(raw);
    const json = cloneSummaryJsonForPortability(candidate);
    json.facts = candidate.facts.map(normalizePortableFact);
    return json;
}

function buildSummaryExportPackage(store) {
    const json = cloneSummaryJsonForPortability(store?.json || {});
    const data = {
        ...json,
        facts: json.facts.map(serializePortableFact),
    };
    return {
        ...SUMMARY_MEMORY_PACKAGE,
        exportedAt: new Date().toISOString(),
        data,
        counts: {
            keywords: json.keywords.length,
            events: json.events.length,
            characters: json.characters.main.length,
            aliases: json.characterAliases.length,
            arcs: json.arcs.length,
            facts: json.facts.length,
        },
    };
}

function pushSection(lines, title, items) {
    if (!items.length) return;
    if (lines.length) lines.push("");
    lines.push(`## ${title}`, "", ...items);
}

function formatSummaryCharacterName(item) {
    return String(typeof item === "string" ? item : item?.name || "").trim();
}

function formatSummaryProgress(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return "0%";
    return `${Math.round(Math.max(0, Math.min(1, n)) * 100)}%`;
}

function formatStorySummaryMemoryText(store) {
    const json = cloneSummaryJsonForPortability(store?.json || {});
    const lines = [];

    pushSection(lines, "关键词", (json.keywords || [])
        .map((item) => {
            const text = String(item?.text || "").trim();
            if (!text) return "";
            const weight = String(item?.weight || "").trim();
            return `- ${text}${weight ? `（${weight}）` : ""}`;
        })
        .filter(Boolean));

    pushSection(lines, "事件时间线", (json.events || [])
        .map((event, index) => {
            const title = String(event?.title || "").trim() || `事件 ${index + 1}`;
            const timeLabel = String(event?.timeLabel || "").trim();
            const summary = stripFloorMarker(event?.summary);
            const participants = Array.isArray(event?.participants)
                ? event.participants.map((name) => String(name || "").trim()).filter(Boolean)
                : [];
            const meta = [
                timeLabel ? `时间：${timeLabel}` : "",
                participants.length ? `参与者：${participants.join("、")}` : "",
                event?.memoryRole ? `记忆作用：${event.memoryRole}` : "",
            ].filter(Boolean).join("；");
            return [
                `### ${title}`,
                meta,
                summary,
            ].filter(Boolean).join("\n");
        })
        .filter(Boolean));

    pushSection(lines, "主要角色", (json.characters?.main || [])
        .map(formatSummaryCharacterName)
        .filter(Boolean)
        .map((name) => `- ${name}`));

    pushSection(lines, "角色别名", normalizeCharacterAliases(json.characterAliases)
        .map((alias) => `- ${alias.to}：${alias.from}${alias.evidence ? `（${alias.evidence}）` : ""}`));

    pushSection(lines, "角色弧光", (json.arcs || [])
        .map((arc) => {
            const name = String(arc?.name || "").trim();
            if (!name) return "";
            const trajectory = String(arc?.trajectory || "").trim();
            const moments = Array.isArray(arc?.moments)
                ? arc.moments.map((moment) => String(moment?.text || "").trim()).filter(Boolean)
                : [];
            return [
                `### ${name}`,
                trajectory ? `${trajectory}（进度：${formatSummaryProgress(arc?.progress)}）` : `进度：${formatSummaryProgress(arc?.progress)}`,
                ...moments.map((moment) => `- ${moment}`),
            ].filter(Boolean).join("\n");
        })
        .filter(Boolean));

    pushSection(lines, "事实图谱", (json.facts || [])
        .map((fact) => {
            const subject = String(fact?.s || "").trim();
            const predicate = String(fact?.p || "").trim();
            const object = String(fact?.o || "").trim();
            if (!subject || !predicate || !object) return "";
            const trend = String(fact?.trend || "").trim();
            return `- ${subject}｜${predicate}｜${object}${trend ? `（趋势：${trend}）` : ""}`;
        })
        .filter(Boolean));

    return lines.join("\n").trim();
}


async function importSummaryMemoryPackage(rawText, targetChatId = '', targetChatIdentity = '') {
    if (!String(rawText || "").trim()) {
        throw Object.assign(new Error(SUMMARY_TRANSFER_COPY.emptyFile), { code: 'summary_import_empty' });
    }
    let parsed;
    try {
        parsed = JSON.parse(String(rawText));
    } catch {
        throw Object.assign(new Error(SUMMARY_TRANSFER_COPY.invalidJson), { code: 'summary_import_json' });
    }

    const importedJson = extractSummaryImportJson(parsed);
    const { chatId, chat } = getContext();
    if (!chatId || (targetChatId && chatId !== targetChatId)
        || (targetChatIdentity && getChatIdentity(getContext()) !== targetChatIdentity)) {
        throw Object.assign(new Error(SUMMARY_TRANSFER_COPY.chatChanged), { code: 'summary_import_chat_changed' });
    }
    const assertImportActive = () => {
        if (getContext()?.chatId !== chatId
            || (targetChatIdentity && getChatIdentity(getContext()) !== targetChatIdentity)) {
            throw Object.assign(new Error(SUMMARY_TRANSFER_COPY.chatChanged), { code: 'summary_import_chat_changed' });
        }
    };

    const store = getSummaryStore();
    if (!store) {
        throw new Error("无法读取当前聊天的总结存储");
    }
    const previous = readSummaryMemory();
    const next = prepareImportedSummary(previous, importedJson, (chat?.length || 0) - 1);
    const sourceBasis = messageSources.capture(getContext());
    await commitSummaryMemory(chatId, next, { previous, resolvesSourceInvalidity: true, validate: assertImportActive, invalidate: async () => {
        await updateMeta(chatId, { lastChunkFloor: -1, fingerprint: null, legacyChecked: true, legacyHeld: null });
        await clearAllChunks(chatId);
        await clearEventVectors(chatId);
        await clearStateVectors(chatId);
        invalidateLexicalIndex();
    } });
    assertImportActive();
    messageSources.resolveRollback(sourceBasis, getContext());

    refreshEntityLexiconAndWarmup();
    scheduleLexicalWarmup();

    await clearHideState();
    assertImportActive();
    const totalFloors = Array.isArray(chat) ? chat.length : 0;
    await sendFrameBaseData(store, totalFloors);
    sendFrameFullData(store, totalFloors);
    await sendAnchorStatsToFrame();
    await sendVectorStatsToFrame();

    return {
        counts: {
            keywords: importedJson.keywords.length,
            events: importedJson.events.length,
            characters: importedJson.characters.main.length,
            arcs: importedJson.arcs.length,
            facts: importedJson.facts.length,
        },
    };
}

// Canonical fallback for the recall interceptor's published result.
// This reads saved summary text only; it never performs vector retrieval.
export function getStorySummaryForEna() {
    if (!isStorySummaryEnabledForCurrentChat()) return "";
    return getStorySummaryMemoryText();
}

export function getStorySummaryMemoryText() {
    return formatStorySummaryMemoryText(getSourceBoundSummary());
}

function getSourceBoundSummary() {
    const { chat } = getContext();
    if (!getSummaryStore()) return null;
    const { storySummary, stateAtoms } = getPublishedSummaryMemory();
    return projectSummarySources(storySummary, stateAtoms, chat || []);
}

/**
 * Returns an optional, source-bounded L2 event projection for other prompt owners.
 * This never exposes the Story Summary store or non-event memory layers.
 * @param {{ throughMessageIndex: number, maxCharacters?: number }} options
 */
export function getStorySummaryL2EventText({
    throughMessageIndex,
    maxCharacters = 20_000,
} = {}) {
    if (!isStorySummaryEnabledForCurrentChat()) return "";
    return formatStorySummaryL2Events(getSourceBoundSummary()?.json?.events, {
        throughMessageIndex,
        maxCharacters,
    });
}

/** Optional read-only character continuity; never exposes the underlying store. */
export function getStorySummaryCharacters(options = {}) {
    if (!isStorySummaryEnabledForCurrentChat()) return [];
    return projectStoryCharacters(getSourceBoundSummary(), {
        ...options,
        currentMessageIndex: getContext().chat.length - 1,
    });
}

/** Committed source coverage remains a fact even while summarization is disabled. */
export function getStorySummaryCommittedThrough() {
    const through = chat_metadata?.extensions?.[EXT_ID]?.storySummary?.lastSummarizedMesId;
    return Number.isSafeInteger(through) && through >= 0 ? through : -1;
}

function mergeCharacterRelationshipsIntoFacts(existingFacts, relationships, floorHint = 0) {
    const safeFacts = Array.isArray(existingFacts) ? existingFacts : [];
    const safeRels = Array.isArray(relationships) ? relationships : [];

    const nonRelationFacts = safeFacts.filter((fact) => fact?.retracted || !isRelationFact(fact));
    const oldRelationByKey = new Map();

    for (const fact of safeFacts) {
        const to = parseRelationTarget(fact?.p);
        const from = String(fact?.s || "").trim();
        if (!from || !to) continue;
        oldRelationByKey.set(`${from}->${to}`, fact);
    }

    const allocateFactId = createFactIdAllocator(safeFacts);
    const newRelationFacts = [];

    for (const rel of safeRels) {
        const from = String(rel?.from || "").trim();
        const to = String(rel?.to || "").trim();
        if (!from || !to) continue;

        const key = `${from}->${to}`;
        const oldFact = oldRelationByKey.get(key);
        const label = String(rel?.label || "").trim() || "未知";
        const trend = String(rel?.trend || "").trim();
        const id = oldFact?.id || allocateFactId();

        newRelationFacts.push({
            id,
            s: from,
            p: oldFact?.p || `对${to}的关系`,
            o: label,
            ...(trend ? { trend } : {}),
            since: oldFact?.since ?? floorHint,
            _addedAt: oldFact?._addedAt ?? floorHint,
        });
    }

    return [...nonRelationFacts, ...newRelationFacts];
}

async function saveRelationGraph(identity, changes, edit, signal) {
    const { chatId } = getContext();
    const checkOwner = () => {
        throwIfSignalAborted(signal);
        if (!identity || getChatIdentity(getContext()) !== identity) {
            throw Object.assign(new Error('summary_chat_changed_before_save'), { code: 'summary_chat_changed_before_save' });
        }
    };
    checkOwner();
    if (edit) {
        cancelActiveSummaryExecution();
        cancelRecallAndClearPrompt('summary-edited');
    }
    const result = await runVectorWriteTask({ chatId, kind: 'relation-graph-edit', scope: VECTOR_WRITE_SCOPES.CONSISTENCY }, async () => {
        do { await waitForMemoryCommit(signal); } while (getMemoryCommitState() === 'saving');
        checkOwner();
        assertMemoryWritable(chatId);
        const previous = readSummaryMemory();
        const next = structuredClone(previous);
        const store = next.storySummary;
        const data = buildFramePayload(store);
        const changed = applyGraphChoices(store, data, changes);
        if (edit) {
            const edited = applySummarySectionEdit('characters', edit.previous, edit.data, data.characters);
            store.json ||= {};
            if (!sameMemory(edit.previous.main, edit.data.main)) {
                store.json.characters = stampEditedCharacters(store.json.characters,
                    { ...store.json.characters, main: edited.main }, getCurrentFloorHint());
            }
            if (!sameMemory(edit.previous.relationships, edit.data.relationships)) {
                store.json.facts = mergeCharacterRelationshipsIntoFacts(store.json.facts, edited.relationships, getCurrentFloorHint());
            }
            store.updatedAt = Date.now();
        }
        if (changed || edit) await commitSummaryMemory(chatId, next, { previous, validate: checkOwner });
        return { status: changed || edit ? 'saved' : 'unchanged' };
    });
    if (!result) throw new Error('metadata_commit_cancelled');
    if (getChatIdentity(getContext()) === identity) postToFrame({ type: 'SUMMARY_FULL_DATA', payload: buildFramePayload(readPublishedSummaryMemory().storySummary) });
    return result;
}

function getCurrentFloorHint() {
    const { chat } = getContext();
    const lastFloor = (Array.isArray(chat) ? chat.length : 0) - 1;
    return Math.max(0, lastFloor);
}

function openPanelForMessage(mesId) {
    createOverlay();
    showOverlay();

    const { chat } = getContext();
    const store = getPublishedSummaryStore();
    const totalFloors = chat.length;

    observeBackgroundTask(sendFrameBaseData(store, totalFloors), { source: import.meta.url, operation: "openPanelForMessage" });
    sendFrameFullData(store, totalFloors);
    notifySummaryState();
    notifyStorySummaryChatState();
    postToFrame(lastSummaryStatus);

    sendVectorConfigToFrame();
    observeBackgroundTask(sendVectorStatsToFrame(), { source: import.meta.url, operation: "openPanelForMessage" });
}

// ═══════════════════════════════════════════════════════════════════════════
// Hide/Unhide
// - 非向量：boundary = lastSummarizedMesId
// - 向量：boundary = meta.lastChunkFloor（若为 -1 或关闭向量边界隐藏，则回退到 lastSummarizedMesId）
// ═══════════════════════════════════════════════════════════════════════════

const hideState = createHideStateController({
    getPendingSave: getPendingMemoryCommit,
    getState: () => {
        const context = getContext();
        const ui = getHideUiSettings();
        const store = getSourceBoundSummary();
        return {
            chatId: context.chatId,
            chat: context.chat,
            saveChat: context.saveChat,
            managed: !!events && isStorySummaryEnabledForCurrentChat(),
            enabled: isSummarySourceValid(store, context.chat?.length || 0) && ui.hideSummarized,
            claimed: chat_metadata.extensions?.[EXT_ID]?.[HIDE_OWNERSHIP_CLAIMED_KEY] === true,
            summaryBoundary: store?.lastSummarizedMesId ?? -1,
            useVectorBoundary: !!getVectorConfig()?.enabled && ui.useVectorBoundary,
            keepVisibleCount: ui.keepVisibleCount,
            openingFloors: getOpeningFloors(context.chatMetadata),
        };
    },
    readVectorBoundary: async chatId => Math.min((await getMeta(chatId)).lastChunkFloor,
        pendingChunkBoundary(getPublishedSummaryStore(), getContext().chat.length)),
    renderMessage: (id, hidden) => {
        const element = document.querySelector(`#chat .mes[mesid="${id}"]`);
        if (element) element.setAttribute('is_system', String(hidden));
    },
    refresh: () => getContext().swipe?.refresh(),
    save: state => {
        assertMemoryWritable(state.chatId);
        return state.saveChat();
    },
    // Saved with the chat header on the next host save; until then this session
    // already treats the chat as adopted.
    markClaimed: state => {
        if (getContext().chatId !== state.chatId) return;
        chat_metadata.extensions ||= {};
        (chat_metadata.extensions[EXT_ID] ||= {})[HIDE_OWNERSHIP_CLAIMED_KEY] = true;
    },
    onError: (error, stage) => {
        const message = stage === 'boundary'
            ? '读取向量隐藏边界失败，已按有效总结边界恢复原文'
            : stage === 'save' ? memorySaveError(error) : '更新楼层显隐失败';
        xbLog.error(MODULE_ID, message, error);
        if (stage !== 'save' || shouldNotifyMemoryFailure(error, getMemoryCommitState())) window.toastr?.warning(message, '剧情总结');
    },
});

// Initial ownership restoration is shared by load and new-input consumers.
// Once the existing chat marker is set, ordinary reconciliation is unchanged.
let hideOwnershipPreparation = null;
function applyHideState(options) {
    const metadata = chat_metadata;
    if (metadata.extensions?.[EXT_ID]?.[HIDE_OWNERSHIP_CLAIMED_KEY] === true) {
        return hideState.reconcile(options);
    }
    const { chatId, chat } = getContext();
    const pending = hideOwnershipPreparation;
    if (pending?.chatId === chatId && pending.chat === chat && pending.metadata === metadata) return pending.promise;
    const preparation = { chatId, chat, metadata };
    hideOwnershipPreparation = preparation;
    preparation.promise = (async () => {
        // A message/settings change can supersede the boundary read. Keep the
        // initial wait alive, but never retry a read failure or another chat.
        while (await hideState.reconcile(options) === false) {
            if (hideOwnershipPreparation !== preparation || getContext().chatId !== chatId
                || getContext().chat !== chat || chat_metadata !== metadata
                || metadata.extensions?.[EXT_ID]?.[HIDE_OWNERSHIP_CLAIMED_KEY] === true) return;
        }
    })().finally(() => {
        if (hideOwnershipPreparation === preparation) hideOwnershipPreparation = null;
    });
    return preparation.promise;
}

async function ensureHideOwnership(signal) {
    throwIfSignalAborted(signal);
    const metadata = chat_metadata;
    if (metadata.extensions?.[EXT_ID]?.[HIDE_OWNERSHIP_CLAIMED_KEY] === true) return;
    const context = getContext();
    const { chatId, chat } = context;
    if (!messageSources.isLoaded(context)) throw createAbortError();
    await waitForSummaryPreparation(() => applyHideState(), signal);
    throwIfSignalAborted(signal);
    if (getContext().chatId !== chatId || getContext().chat !== chat || chat_metadata !== metadata
        || metadata.extensions?.[EXT_ID]?.[HIDE_OWNERSHIP_CLAIMED_KEY] !== true) throw createAbortError();
}

function cancelPendingHide(options) {
    hideState.cancel(options);
    hideOwnershipPreparation = null;
}

function applyHideStateDebounced() {
    hideState.schedule();
}

function scheduleLexicalWarmup(delayMs = LEXICAL_WARMUP_DEBOUNCE_MS) {
    clearTimeout(lexicalWarmupTimer);
    const scheduledChatId = getContext().chatId || null;
    lexicalWarmupTimer = setTimeout(() => {
        lexicalWarmupTimer = null;
        if (isChatStale(scheduledChatId) || !isStorySummaryEnabledForCurrentChat()) return;
        const quietWait = getBackgroundQuietWaitMs();
        if (quietWait > 0) {
            scheduleLexicalWarmup(quietWait);
            return;
        }
        warmupIndex();
    }, delayMs);
}

function scheduleAutoSummary(reason, delayMs = AUTO_SUMMARY_DELAY_MS) {
    const scheduledChatId = getContext().chatId || null;
    const previous = autoSummaryTimers.get(reason);
    if (previous) clearTimeout(previous);

    const timer = setTimeout(() => {
        autoSummaryTimers.delete(reason);
        if (isChatStale(scheduledChatId)) return;
        const quietWait = getBackgroundQuietWaitMs();
        if (quietWait > 0) {
            scheduleAutoSummary(reason, quietWait);
            return;
        }
        observeBackgroundTask(maybeAutoRunSummary(reason), { source: import.meta.url, operation: "callback" });
    }, delayMs);
    autoSummaryTimers.set(reason, timer);
}

function scheduleAutoL0Backfill(delayMs = AUTO_L0_BACKFILL_DELAY_MS, chatIdOverride = null) {
    vectorMaintenanceScheduler.schedule(delayMs, chatIdOverride);
}

/** 完整性读取连续失败时 6s → 12s → 24s … 封顶 5min；成功后由调用方清零。 */
function nextBackoffDelayMs(currentMs) {
    return currentMs ? Math.min(currentMs * 2, VECTOR_RETRY_MAX_MS) : BACKGROUND_VISIBLE_GRACE_MS;
}

function scheduleVectorIntegrityCheck(delayMs = 2000, options = {}) {
    clearTimeout(vectorIntegrityTimer);
    const scheduledChatId = getContext().chatId || null;
    const lifecycleVersion = integrityLifecycleVersion;
    vectorIntegrityTimer = setTimeout(() => {
        vectorIntegrityTimer = null;
        if (isChatStale(scheduledChatId) || lifecycleVersion !== integrityLifecycleVersion) return;
        const quietWait = getBackgroundQuietWaitMs();
        if (quietWait > 0) {
            scheduleVectorIntegrityCheck(quietWait, options);
            return;
        }
        checkVectorIntegrity(options).then(() => {
            vectorIntegrityRetryDelayMs = 0;
        }, (error) => {
            if (error?.name === 'AbortError') return;
            xbLog.warn(MODULE_ID, '向量完整性检查失败', error);
            if (isBackgroundWorkLive(scheduledChatId) && lifecycleVersion === integrityLifecycleVersion) {
                publishVectorIntegrity('unavailable');
                vectorIntegrityRetryDelayMs = nextBackoffDelayMs(vectorIntegrityRetryDelayMs);
                scheduleVectorIntegrityCheck(vectorIntegrityRetryDelayMs, options);
            }
        });
    }, delayMs);
}

function clearDeferredBackgroundTasks() {
    integrityReadVersion++;
    integrityLifecycleVersion++;
    publishVectorIntegrity('idle');
    clearTimeout(lexicalWarmupTimer);
    lexicalWarmupTimer = null;
    vectorMaintenanceScheduler.clear();
    clearTimeout(vectorIntegrityTimer);
    vectorIntegrityTimer = null;
    vectorIntegrityRetryDelayMs = 0;
    vectorRecoveryFailure = null;
    clearVectorMaintenance();
    for (const timer of autoSummaryTimers.values()) clearTimeout(timer);
    autoSummaryTimers.clear();
}

function clearHideState(options) {
    // Late callbacks may still settle after teardown or a chat-level disable.
    if (!events || !isStorySummaryEnabledForCurrentChat()) return Promise.resolve();
    return hideState.clear(options);
}

// ═══════════════════════════════════════════════════════════════════════════
// 自动总结
// ═══════════════════════════════════════════════════════════════════════════

async function maybeAutoRunSummary(reason) {
    const { chatId, chat, chatMetadata } = getContext();
    if (!chatId || !Array.isArray(chat)) return;
    if (!isStorySummaryEnabledForCurrentChat()) return;
    if (isSummaryGenerating()) return;
    const initiallyTriggered = getAutoSummaryPlan(chat, getPublishedSummaryStore()?.lastSummarizedMesId ?? -1,
        getSummaryPanelConfig().trigger || {}, reason, chatMetadata).triggered;
    if (!initiallyTriggered) return;
    if (['saving', 'unconfirmed'].includes(getMemoryCommitState())) {
        await waitForMemoryCommit();
        if (isChatStale(chatId)) return;
    }
    if (!isStorySummaryConsumableForCurrentChat()) return;

    const cfgAll = getSummaryPanelConfig();
    const trig = cfgAll.trigger || {};

    if (isSummaryGenerating()) return;

    const store = getSummaryStore();
    const lastSummarized = store?.lastSummarizedMesId ?? -1;
    const current = getContext();
    const { target, triggered } = getAutoSummaryPlan(current.chat, lastSummarized, trig, reason, current.chatMetadata);
    if (!triggered) return;

    await autoRunSummaryWithRetry(target, { trigger: trig });
}

async function autoRunSummaryWithRetry(targetMesId, configForRun) {
    const release = guard.acquire('summary');
    if (!release) return;
    const execution = beginSummaryExecution(true);
    if (!execution) {
        release();
        return;
    }
    notifySummaryState();

    let attempts = 0;
    try {
        let lastResult = null;
        for (let attempt = 1; attempt <= AUTO_SUMMARY_MAX_ATTEMPTS; attempt++) {
            attempts = attempt;
            if (!isSummaryExecutionActive(execution)) {
                postSummaryExecution(execution, { type: 'SUMMARY_STATUS', statusText: SUMMARY_FEEDBACK_COPY.summaryStopped });
                return;
            }
            const result = await runSummaryAttempt(execution, targetMesId, configForRun, {
                onStatus: (text) => postSummaryExecution(execution, { type: 'SUMMARY_STATUS', statusText: SUMMARY_FEEDBACK_COPY.summaryAttempt(attempt, AUTO_SUMMARY_MAX_ATTEMPTS, text) }),
                onError: (msg) => postSummaryExecution(execution, { type: 'SUMMARY_ERROR', message: msg }),
                onComplete: async ({ newEventIds, aliasChanged, store }) => {
                    assertSummaryExecutionActive(execution);
                    postToFrame({ type: "SUMMARY_FULL_DATA", payload: buildFramePayload(store) });

                    // Alias migration can also change existing participants.
                    // The corpus skips unchanged documents; no full rebuild.
                    refreshEntityLexiconAndWarmup();
                    if (aliasChanged || newEventIds?.length) {
                        const allEvents = store?.json?.events || [];
                        const idSet = new Set(newEventIds || []);
                        addEventDocuments(aliasChanged ? allEvents : allEvents.filter(e => idSet.has(e.id)));
                    }

                    if (isStorySummaryEnabledForCurrentChat() && getHideUiSettings().hideSummarized) {
                        applyHideStateDebounced();
                    }
                    await updateFrameStatsAfterSummary(store, execution);

                    await autoVectorizeMissingEvents(store, execution);
                    await rebuildActiveVectorCacheAfterSummary(execution);
                },
            });
            lastResult = result;

            if (result.cancelled) {
                if (result.committed && isStorySummaryConsumableForCurrentChat()) {
                    scheduleVectorIntegrityCheck();
                }
                return;
            }

            if (result.success) {
                if (isStorySummaryConsumableForCurrentChat()) scheduleVectorIntegrityCheck();
                return;
            }

            if (attempt < AUTO_SUMMARY_MAX_ATTEMPTS) await sleep(1000);
        }

        if (!isSummaryExecutionActive(execution)) return;
        const message = reportSummaryExecutionFailure(execution, lastResult?.error, {
            automatic: true, attempts, stale: lastResult?.stale,
        });
        if (!shouldNotifyMemoryFailure(lastResult?.error, getMemoryCommitState())) return;
        window.toastr?.[lastResult?.stale ? 'warning' : 'error'](message, SUMMARY_FEEDBACK_COPY.title, { escapeHtml: true });
    } catch (error) {
        reportSummaryExecutionFailure(execution, error, { automatic: true, attempts });
    } finally {
        finishSummaryExecution(execution, release);
    }
}

async function updateFrameStatsAfterSummary(store, execution) {
    assertSummaryExecutionActive(execution);
    const { chat } = getContext();
    const totalFloors = Array.isArray(chat) ? chat.length : 0;
    await sendFrameBaseData(store, totalFloors);
    assertSummaryExecutionActive(execution);
}

// ═══════════════════════════════════════════════════════════════════════════
// iframe 消息处理
// ═══════════════════════════════════════════════════════════════════════════

function reportMemorySaveFailure(error) {
    const message = memorySaveError(error);
    if (shouldNotifyMemoryFailure(error, getMemoryCommitState())) window.toastr?.error(message);
    postToFrame({ type: 'SUMMARY_ERROR', message });
    postToFrame({ type: 'SUMMARY_FULL_DATA', payload: buildFramePayload(readPublishedSummaryMemory().storySummary) });
    notifyStorySummaryChatState();
}

async function handleFrameMessage(event) {
    const iframe = document.getElementById("xiaobaix-story-summary-iframe");
    if (!isTrustedMessage(event, iframe, "LittleWhiteBox-StoryFrame")) return;

    const data = event.data;
    if (data.type === DREAM_FRAME.request) return dreamView.request(data);
    if (data.type === DREAM_FRAME.close) return dreamView.closeFromFrame(data);
    if (data.type === 'SUMMARY_AGENT_SETTINGS') {
        try {
            let result;
            if (data.action === 'load') {
                unsubscribeAgentSettings ??= onSharedAgentSettingsSaved((config, source) => {
                    if (source !== iframe) postToFrame({ type: 'SUMMARY_AGENT_SETTINGS_CHANGED', config });
                });
                result = await loadSharedAgentSettings();
            } else if (data.action === 'save') result = await saveSharedAgentSettings(data.payload, { source: iframe });
            else if (data.action === 'models') result = await pullServiceModels(data.payload);
            else throw new Error('Unknown Agent settings action');
            if (iframe.isConnected) postToFrame({ type: 'SUMMARY_AGENT_SETTINGS_RESULT', requestId: data.requestId, result });
        } catch (error) {
            postToFrame({ type: 'SUMMARY_AGENT_SETTINGS_RESULT', requestId: data.requestId, error: error.message });
        }
        return;
    }
    if (data.type === 'TEXT_API_REQUEST') {
        await handleTextApiRequest(data, 'summary', postToFrame);
        return;
    }
    const chatAction = Object.keys(MEMORY_CHAT_MESSAGES).find(action => action !== 'state' && MEMORY_CHAT_MESSAGES[action] === data.type);
    if (chatAction) {
        const requestIdentity = chatAction === 'query' ? memoryMaintenance.chat.identity : data.identity;
        try {
            if (chatAction === 'query') {
                postToFrame({ type: MEMORY_CHAT_MESSAGES.state, payload: memoryMaintenance.chat.query(data) });
                observeBackgroundTask(watchChatPreview(), { source: import.meta.url, operation: 'watchChatPreview' });
            }
            else await memoryMaintenance.chat[chatAction](data);
        } catch (error) {
            memoryMaintenance.chat.report(error, requestIdentity);
            xbLog.error(MODULE_ID, 'memory_chat_failed', error);
        }
        return;
    }

    switch (data.type) {
        case 'DISMISS_SUMMARY_STATUS':
            if (data.statusId === lastSummaryStatus.statusId && lastSummaryStatus.type === 'SUMMARY_ERROR') {
                postToFrame({ type: 'SUMMARY_STATUS', statusText: '' });
            }
            break;
        case 'MEMORY_MAINTENANCE_SOURCE':
            postToFrame({ type: 'MEMORY_MAINTENANCE_SOURCE_RESULT', payload: memoryMaintenance.source(data) });
            break;
        case 'MEMORY_MAINTENANCE_QUERY':
            await sendMemoryMaintenanceResults(data.offset);
            break;
        case 'MEMORY_MAINTENANCE_CANCEL':
            memoryMaintenance.cancelAutomatic();
            break;
        case 'MEMORY_MAINTENANCE_REPAIR':
            await handleGenerateVectors('repair');
            break;
        case "FRAME_READY": {
            frameReady = true;
            flushPendingFrameMessages();
            notifySummaryState();
            postToFrame(lastSummaryStatus);
            observeBackgroundTask(sendSavedConfigToFrame(), { source: import.meta.url, operation: 'handleFrameMessage' });
            sendVectorConfigToFrame();
            observeBackgroundTask(sendVectorStatsToFrame(), { source: import.meta.url, operation: 'handleFrameMessage' });
            observeBackgroundTask(sendAnchorStatsToFrame(), { source: import.meta.url, operation: 'handleFrameMessage' });
            notifyStorySummaryChatState();
            break;
        }

        case "SETTINGS_CLOSED":
            removeBackupManagerModal();
            break;

        case 'SET_OPENING_FLOORS': {
            try {
                await changeOpeningFloors(data.identity, data.count);
            } catch (error) {
                const copy = SUMMARY_FEEDBACK_COPY.summaryControls;
                const message = error.uncertain ? copy.openingSaveUnconfirmed : copy.openingSaveFailed;
                xbLog.warn(MODULE_ID, message, error);
                postToFrame({ type: 'OPENING_FLOORS_ERROR', identity: data.identity, message });
            } finally {
                notifyStorySummaryChatState();
            }
            break;
        }

        case "SET_CURRENT_CHAT_ENABLED": {
            try {
                await setStorySummaryEnabledForCurrentChat(data.enabled !== false);
            } catch (error) {
                xbLog.warn(MODULE_ID, "Failed to update current chat story summary state", error);
                postToFrame({ type: "SUMMARY_ERROR", message: "当前聊天开关未能保存，请重试" });
                notifyStorySummaryChatState();
            }
            break;
        }

        case "REQUEST_GENERATE": {
            if (!isStorySummaryEnabledForCurrentChat()) {
                postToFrame({ type: "SUMMARY_STATUS", statusText: "请先启用当前聊天的剧情总结" });
                notifyStorySummaryChatState();
                notifySummaryState();
                break;
            }
            const ctx = getContext();
            currentMesId = (ctx.chat?.length ?? 1) - 1;
            await handleManualGenerate(currentMesId, data.config || {});
            break;
        }

        case "REQUEST_CANCEL":
            if (activeSummaryExecution?.identity === getChatIdentity(getContext()) && cancelActiveSummaryExecution()) {
                postToFrame({ type: "SUMMARY_STATUS", statusText: "正在停止..." });
            }
            break;

        case "VECTOR_TEST_ONLINE":
            observeBackgroundTask(handleTestOnlineService(data.config, data.target || "embedding"), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;

        case 'VECTOR_CANCEL_TEST':
            if (data.target === 'embedding') embeddingConnection.cancel();
            else serviceTests.cancel(data.target);
            break;

        case "VECTOR_REPAIR":
        case "VECTOR_GENERATE": {
            const targetChatId = getContext()?.chatId;
            try {
                if (data.config && JSON.stringify(getVectorConfig() || {}) !== JSON.stringify(data.config)) {
                    await changePanelConfig('vector-generate', () => saveVectorConfig(data.config) || {});
                }
            } catch (error) {
                xbLog.warn(MODULE_ID, SUMMARY_FEEDBACK_COPY.vectorConfigFailed, error);
                if (getContext()?.chatId === targetChatId) {
                    postToFrame({ type: 'VECTOR_GEN_PROGRESS', current: -1, total: 0 });
                    toastr.error(SUMMARY_FEEDBACK_COPY.vectorConfigFailed, SUMMARY_FEEDBACK_COPY.title);
                }
                break;
            }
            maybePreloadTokenizer();
            refreshEntityLexiconAndWarmup();
            observeBackgroundTask(handleGenerateVectors(data.type === 'VECTOR_REPAIR' ? 'repair' : 'rebuild'), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;
        }

        case "VECTOR_CLEAR":
            await handleClearVectors();
            break;

        case "VECTOR_CANCEL_GENERATE":
            cancelVectorWriteOperation(VECTOR_GENERATION_OPERATION, 'Vector generation cancelled');
            scheduleVectorIntegrityCheck(0, { readOnly: true });
            break;

        case "ANCHOR_GENERATE":
            await handleAnchorGenerate();
            break;

        case "ANCHOR_CLEAR":
            await handleAnchorClear();
            break;

        case "ANCHOR_CANCEL":
            handleAnchorCancel();
            break;

        case "REQUEST_ANCHOR_STATS":
            observeBackgroundTask(sendAnchorStatsToFrame(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;

        case "REQUEST_RECALL_LOG":
            postToFrame({ type: "RECALL_LOG", text: lastRecallLogText });
            break;

        case "VECTOR_EXPORT":
            observeBackgroundTask((async () => {
                try {
                    const result = await exportVectors((status) => {
                        postToFrame({ type: "VECTOR_IO_STATUS", status });
                    });
                    postToFrame({
                        type: "VECTOR_EXPORT_RESULT",
                        success: true,
                        filename: result.filename,
                        size: result.size,
                        chunkCount: result.chunkCount,
                        eventCount: result.eventCount,
                        stateVectorCount: result.stateVectorCount,
                    });
                } catch (e) {
                    postToFrame({ type: "VECTOR_EXPORT_RESULT", success: false, error: e.message });
                }
            })(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;

        case "SUMMARY_EXPORT":
            observeBackgroundTask((async () => {
                try {
                    const result = downloadSummaryMemoryPackage();
                    postToFrame({
                        type: "SUMMARY_EXPORT_RESULT",
                        success: true,
                        filename: result.filename,
                    });
                } catch (e) {
                    postToFrame({ type: "SUMMARY_EXPORT_RESULT", success: false, error: e.message });
                }
            })(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;

        case "SUMMARY_IMPORT_FILE":
            if (guard.isAnyRunning('summary', 'vector', 'anchor')) {
                postToFrame({ type: "SUMMARY_IMPORT_RESULT", success: false, error: SUMMARY_TRANSFER_COPY.busy });
                break;
            }
            observeBackgroundTask((async () => {
                try {
                    const targetChatId = data.chatId;
                    const targetChatIdentity = data.chatIdentity;
                    if (!targetChatId || !targetChatIdentity || getContext()?.chatId !== targetChatId
                        || getChatIdentity(getContext()) !== targetChatIdentity) {
                        throw Object.assign(new Error(SUMMARY_TRANSFER_COPY.chatChanged), { code: 'summary_import_chat_changed' });
                    }
                    const result = await runVectorWriteTask(
                        {
                            chatId: targetChatId,
                            kind: 'summary-import',
                            scope: VECTOR_WRITE_SCOPES.IO,
                        },
                        async () => {
                            if (getContext()?.chatId !== targetChatId
                                || getChatIdentity(getContext()) !== targetChatIdentity) {
                                throw Object.assign(new Error(SUMMARY_TRANSFER_COPY.chatChanged), { code: 'summary_import_chat_changed' });
                            }
                            let text;
                            try {
                                text = await data.file.text();
                            } catch (cause) {
                                throw Object.assign(new Error(SUMMARY_TRANSFER_COPY.readFailed, { cause }), { code: 'summary_import_file_read' });
                            }
                            if (getContext()?.chatId !== targetChatId
                                || getChatIdentity(getContext()) !== targetChatIdentity) {
                                throw Object.assign(new Error(SUMMARY_TRANSFER_COPY.chatChanged), { code: 'summary_import_chat_changed' });
                            }
                            return changeRecallData(targetChatId, () => importSummaryMemoryPackage(text, targetChatId, targetChatIdentity));
                        },
                    );
                    if (!result) {
                        postToFrame({ type: "SUMMARY_IMPORT_RESULT", success: false, error: SUMMARY_TRANSFER_COPY.cancelled });
                        return;
                    }
                    notifyStorySummaryChatState();
                    postToFrame({
                        type: "SUMMARY_IMPORT_RESULT",
                        success: true,
                        counts: result.counts,
                    });
                } catch (e) {
                    postToFrame({ type: "SUMMARY_IMPORT_RESULT", success: false,
                        error: typeof e.code === 'string' && e.code.startsWith('summary_import_') ? e.message : memorySaveError(e) });
                    notifyStorySummaryChatState();
                }
            })(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;

        case "VECTOR_IMPORT_PICK":
            // 在 parent 创建 file picker，避免 iframe 传大文件
            observeBackgroundTask((async () => {
                const input = document.createElement("input");
                input.type = "file";
                input.accept = ".zip";

                input.onchange = async () => {
                    const file = input.files?.[0];
                    if (!file) {
                        postToFrame({ type: "VECTOR_IMPORT_RESULT", success: false, error: "未选择文件" });
                        return;
                    }

                    try {
                        const targetChatId = getContext()?.chatId || '';
                        const result = await runVectorWriteTask(
                            {
                                chatId: targetChatId,
                                kind: 'vector-import',
                                scope: VECTOR_WRITE_SCOPES.IO,
                            },
                            async (writeSession) => {
                                if (getContext()?.chatId !== targetChatId) {
                                    throw new Error('聊天已切换，已取消导入');
                                }
                                return changeRecallData(targetChatId, () => importVectors(file, (status) => {
                                    postToFrame({ type: "VECTOR_IO_STATUS", status });
                                }, {
                                    targetChatId,
                                    signal: writeSession.signal,
                                    isCurrent: () => isVectorWriteSessionCurrent(writeSession),
                                }));
                            },
                        );
                        if (!result) {
                            postToFrame({ type: "VECTOR_IMPORT_RESULT", success: false, error: "导入已取消" });
                            return;
                        }
                        postToFrame({
                            type: "VECTOR_IMPORT_RESULT",
                            success: true,
                            chunkCount: result.chunkCount,
                            eventCount: result.eventCount,
                            stateVectorCount: result.stateVectorCount,
                            warnings: result.warnings,
                        });
                        await sendVectorStatsToFrame();
                    } catch (e) {
                        postToFrame({ type: "VECTOR_IMPORT_RESULT", success: false, error: e.message });
                    }
                };

                input.click();
            })(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;
        case "VECTOR_BACKUP_SERVER":
            observeBackgroundTask((async () => {
                try {
                    const result = await backupToServer((status) => {
                        postToFrame({ type: "VECTOR_IO_STATUS", status });
                    });
                    postToFrame({
                        type: "VECTOR_BACKUP_RESULT",
                        success: true,
                        size: result.size,
                        chunkCount: result.chunkCount,
                        eventCount: result.eventCount,
                        stateVectorCount: result.stateVectorCount,
                    });
                } catch (e) {
                    postToFrame({ type: "VECTOR_BACKUP_RESULT", success: false, error: e.message });
                }
            })(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;

        case "VECTOR_RESTORE_SERVER":
            observeBackgroundTask((async () => {
                try {
                    const targetChatId = getContext()?.chatId || '';
                    const result = await runVectorWriteTask(
                        {
                            chatId: targetChatId,
                            kind: 'vector-restore',
                            scope: VECTOR_WRITE_SCOPES.IO,
                        },
                        async (writeSession) => {
                            if (getContext()?.chatId !== targetChatId) {
                                throw new Error('聊天已切换，已取消恢复');
                            }
                            return changeRecallData(targetChatId, () => restoreFromServer((status) => {
                                postToFrame({ type: "VECTOR_IO_STATUS", status });
                            }, {
                                targetChatId,
                                signal: writeSession.signal,
                                isCurrent: () => isVectorWriteSessionCurrent(writeSession),
                            }));
                        },
                    );
                    if (!result) {
                        postToFrame({ type: "VECTOR_RESTORE_RESULT", success: false, error: "恢复已取消" });
                        return;
                    }
                    postToFrame({
                        type: "VECTOR_RESTORE_RESULT",
                        success: true,
                        chunkCount: result.chunkCount,
                        eventCount: result.eventCount,
                        stateVectorCount: result.stateVectorCount,
                        warnings: result.warnings,
                    });
                    await sendVectorStatsToFrame();
                } catch (e) {
                    postToFrame({ type: "VECTOR_RESTORE_RESULT", success: false, error: e.message });
                }
            })(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;

        case "VECTOR_LIST_BACKUPS":
            showBackupManagerModal();
            break;

        case "REQUEST_VECTOR_STATS":
            observeBackgroundTask(sendVectorStatsToFrame(), { source: import.meta.url, operation: 'handleFrameMessage' });
            maybePreloadTokenizer();
            break;

        case "REQUEST_CLEAR": {
            if (guard.isAnyRunning('summary', 'vector', 'anchor')) {
                await executeSlashCommand("/echo severity=warning 当前有任务运行中，暂时不能清理总结数据");
                break;
            }
            const { chat, chatId } = getContext();
            cancelPendingEventEditSync();
            cancelRecallAndClearPrompt('summary-cleared');
            let cleared;
            try {
                cleared = await runVectorWriteTask(
                    { chatId, kind: 'summary-clear', scope: VECTOR_WRITE_SCOPES.IO },
                    () => changeRecallData(chatId, async () => {
                        if (getContext()?.chatId !== chatId) return false;
                        const sourceBasis = messageSources.capture(getContext());
                        await clearSummaryData(chatId);
                        messageSources.resolveRollback(sourceBasis, getContext());
                        return true;
                    }),
                );
            } catch (error) {
                xbLog.error(MODULE_ID, '清空总结失败', error);
                reportMemorySaveFailure(error);
                break;
            }
            if (!cleared) break;
            if (getContext()?.chatId !== chatId) break;
            postToFrame({ type: 'RECALL_LOG', text: '' });
            postToFrame({ type: 'SUMMARY_STATUS', statusText: '总结数据已清空' });
            invalidateLexicalIndex();
            await clearHideState();
            const totalFloors = Array.isArray(chat) ? chat.length : 0;
            const store = getSummaryStore();
            await sendFrameBaseData(store, totalFloors);
            sendFrameFullData(store, totalFloors);
            notifyStorySummaryChatState();
            await executeSlashCommand("/echo severity=info 剧情总结数据已清空");
            break;
        }

        case "REQUEST_ROLLBACK_ONCE": {
            if (guard.isAnyRunning('summary', 'vector', 'anchor')) {
                await executeSlashCommand("/echo severity=warning 当前有任务运行中，暂时不能回退总结");
                break;
            }

            const { chat, chatId } = getContext();
            if (!chatId) break;

            const currentStore = getSummaryStore();
            const rollbackTargetEndMesId = getRollbackOnceTargetEndMesId(currentStore);
            if (rollbackTargetEndMesId == null) {
                await executeSlashCommand("/echo severity=info 当前没有可回退的总结快照");
                break;
            }

            cancelRecallAndClearPrompt('summary-rollback');
            cancelPendingEventEditSync();
            const result = await runVectorWriteTask(
                { chatId, kind: 'summary-rollback', scope: VECTOR_WRITE_SCOPES.CONSISTENCY },
                () => changeRecallData(chatId, async () => {
                    if (getContext()?.chatId !== chatId) return null;
                    return rollbackSummaryOnce(chatId);
                }),
            );
            if (!result) break;
            if (result.success) {
                invalidateLexicalIndex();
                if (getHideUiSettings().hideSummarized) {
                    if (result.clearedBoundary) {
                        await clearHideState();
                    } else {
                        await applyHideState();
                    }
                }
            }
            const totalFloors = Array.isArray(chat) ? chat.length : 0;
            const nextStore = getSummaryStore();
            await sendFrameBaseData(nextStore, totalFloors);
            sendFrameFullData(nextStore, totalFloors);
            notifyStorySummaryChatState();

            if (!result.success) {
                reportMemorySaveFailure({ code: result.reason, uncertain: getMemoryCommitState() === 'unconfirmed' });
                break;
            }

            if (result.clearedBoundary) {
                const message = result.clearedAll
                    ? "已回退首次总结，当前总结数据已清空"
                    : "已回退首次总结；未被本次总结修改的内容已保留";
                await executeSlashCommand(`/echo severity=info ${message}`);
            } else {
                await executeSlashCommand(`/echo severity=info 已回退上一次总结，已总结楼层退回到 ${result.targetEndMesId + 1} 楼`);
            }
            break;
        }

        case "CLOSE_PANEL":
            hideOverlay();
            break;

        case 'SAVE_RELATION_GRAPH': {
            try {
                await saveRelationGraph(data.identity, data.changes, data.edit);
                postToFrame({ type: 'RELATION_GRAPH_SAVED', requestId: data.requestId });
            } catch (error) {
                postToFrame({ type: 'RELATION_GRAPH_SAVED', requestId: data.requestId, error: memorySaveError(error) });
            }
            break;
        }
        case "UPDATE_SECTION": {
            if (!VALID_SECTIONS.includes(data.section)) break;
            const context = getContext();
            const { chatId } = context;
            const chatIdentity = getChatIdentity(context);
            try {
                if (data.requestId != null && data.identity !== chatIdentity) throw new Error('metadata_commit_cancelled');
                cancelActiveSummaryExecution();
                cancelRecallAndClearPrompt('summary-edited');
                if (data.section === "events") cancelEmbeddingWriteTasks('Summary events edited');
                const committed = await runVectorWriteTask({ chatId, kind: 'summary-manual-edit', scope: VECTOR_WRITE_SCOPES.CONSISTENCY }, async () => {
                    // Prepare against the state preceding writers actually published,
                    // not a snapshot captured while this edit was still queued.
                    do { await waitForMemoryCommit(); } while (getMemoryCommitState() === 'saving');
                    if (getChatIdentity(getContext()) !== chatIdentity) return null;
                    assertMemoryWritable(chatId);
                    getSummaryStore();
                    const previous = readSummaryMemory();
                    const next = structuredClone(previous);
                    const store = next.storySummary;
                    store.json ||= {};
                    const oldEvents = data.section === "events" ? previous.storySummary.json?.events || [] : null;
                    const oldFacts = store.json.facts || [];
                    const edited = applySummarySectionEdit(data.section, data.previous, data.data,
                        buildFramePayload(previous.storySummary)[data.section]);
                    store.json[data.section] = data.section === "events" ? projectEditedSummaryEvents(edited) : edited;
                    if (data.section === "facts") store.json.facts = [
                        ...oldFacts.filter(fact => fact.retracted),
                        ...mergeEditedFactsWithTimestamps(oldFacts, edited.filter(fact => !fact.retracted), getCurrentFloorHint()),
                    ];
                    store.updatedAt = Date.now();
                    await commitSummaryMemory(chatId, next, { previous, invalidate: async () => {
                        if (oldEvents) {
                            const nextById = new Map(store.json.events.map(event => [event.id, event]));
                            const ids = oldEvents.filter(event => buildEventVectorText(event) !== buildEventVectorText(nextById.get(event.id))).map(event => event.id);
                            await deleteEventVectorsByIds(chatId, ids);
                            invalidateLexicalIndex();
                        }
                    } });
                    return { oldEvents, events: store.json.events };
                });
                if (getChatIdentity(getContext()) !== chatIdentity) break;
                if (!committed) throw new Error('metadata_commit_cancelled');
                postToFrame({ type: 'SUMMARY_FULL_DATA', payload: buildFramePayload(readPublishedSummaryMemory().storySummary) });
                if (data.requestId != null) postToFrame({ type: 'SUMMARY_SECTION_SAVED', requestId: data.requestId, identity: chatIdentity });
                if (committed.oldEvents) await syncEventVectorsOnEdit(committed.oldEvents, committed.events);
            } catch (error) {
                if (data.requestId != null) postToFrame({ type: 'SUMMARY_SECTION_SAVED', requestId: data.requestId, identity: data.identity, error: memorySaveError(error) });
                if (getChatIdentity(getContext()) === chatIdentity) reportMemorySaveFailure(error);
                else console.warn({ source: import.meta.url, operation: 'UPDATE_SECTION' }, error);
            }
            break;
        }

        case "UPDATE_CHARACTER_ALIASES": {
            if (!Array.isArray(data.aliases)) break;
            try {
                cancelActiveSummaryExecution();
                const { chatId } = getContext();
                await waitForMemoryCommit();
                assertMemoryWritable(chatId);
                getSummaryStore();
                const previous = readSummaryMemory();
                const next = structuredClone(previous);
                const store = next.storySummary;
                store.json ||= {};
                const result = replaceCharacterAliases(store.json, data.aliases, getCurrentFloorHint());
                if (!result.aliasChanged) break;
                cancelRecallAndClearPrompt('character-aliases-edited');
                memoryMaintenance.cancel();
                store.updatedAt = Date.now();
                await commitSummaryMemory(chatId, next, { previous });
                refreshEntityLexiconAndWarmup();
                postToFrame({ type: 'SUMMARY_FULL_DATA', payload: buildFramePayload(getSummaryStore()) });
            } catch (error) {
                reportMemorySaveFailure(error);
            }
            break;
        }

        case "TOGGLE_HIDE_SUMMARIZED": {
            setHideUiSettings({ hideSummarized: !!data.enabled });

            if (data.enabled) await applyHideState();
            else await clearHideState();
            break;
        }

        case "UPDATE_KEEP_VISIBLE": {
            const oldCount = getHideUiSettings().keepVisibleCount;
            const parsedCount = Number.parseInt(data.count, 10);
            const newCount = Number.isFinite(parsedCount) ? Math.max(0, Math.min(50, parsedCount)) : 6;
            if (newCount === oldCount) break;

            setHideUiSettings({ keepVisibleCount: newCount });

            await applyHideState();
            const { chat } = getContext();
            await sendFrameBaseData(getPublishedSummaryStore(), Array.isArray(chat) ? chat.length : 0);
            break;
        }

        case "TOGGLE_USE_VECTOR_BOUNDARY": {
            setHideUiSettings({ useVectorBoundary: data.enabled !== false });

            await applyHideState();
            const { chat } = getContext();
            await sendFrameBaseData(getPublishedSummaryStore(), Array.isArray(chat) ? chat.length : 0);
            break;
        }

        case "SAVE_PANEL_CONFIG":
            if (data.config) {
                try {
                    const vectorChanged = Boolean(
                        data.config.vector
                        && JSON.stringify(getVectorConfig() || {}) !== JSON.stringify(data.config.vector || {})
                    );
                    const transition = await changePanelConfig(
                        'panel-save',
                        () => saveSummaryPanelConfigVerified(data.config),
                        vectorChanged,
                    );
                    const previousVectorConfig = transition.previousVectorConfig;
                    const savedConfig = transition.result;
                    if (!savedConfig.memoryMaintenanceEnabled) memoryMaintenance.cancelAutomatic();
                    const nextVectorConfig = savedConfig?.vector || {};
                    const vectorEnabledChanged = !!previousVectorConfig?.enabled !== !!nextVectorConfig?.enabled;
                    const vectorFingerprintChanged = !!previousVectorConfig?.enabled
                        && !!nextVectorConfig?.enabled
                        && getEngineFingerprint(previousVectorConfig) !== getEngineFingerprint(nextVectorConfig);
                    if (!vectorEnabledChanged && !vectorFingerprintChanged) {
                        logRecallRuntimeCheckpoint("savePanelConfig:warm-runtime", `chat=${getContext().chatId || "-"} invalidated=0`);
                        void warmupActiveVectorCache().catch(error => xbLog.warn(MODULE_ID, SUMMARY_FEEDBACK_COPY.vectorInitialization.runtime, error));
                    }
                    postToFrame({
                        type: "PANEL_CONFIG_SAVE_RESULT",
                        success: true,
                        requestId: data.requestId || "",
                        config: savedConfig,
                    });
                    sendVectorConfigToFrame();
                    await applyHideState();
                    {
                        const { chat } = getContext();
                        const store = getSummaryStore();
                        await sendFrameBaseData(store, Array.isArray(chat) ? chat.length : 0);
                    }
                } catch (e) {
                    xbLog.error(MODULE_ID, "保存面板配置失败", e);
                    postToFrame({
                        type: "PANEL_CONFIG_SAVE_RESULT",
                        success: false,
                        requestId: data.requestId || "",
                        error: e?.message || "保存失败",
                    });
                }
            }
            break;

        case "REQUEST_PANEL_CONFIG":
            observeBackgroundTask(sendSavedConfigToFrame(), { source: import.meta.url, operation: 'handleFrameMessage' });
            break;
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 手动总结
// ═══════════════════════════════════════════════════════════════════════════

async function handleManualGenerate(mesId, config) {
    if (isSummaryGenerating()) {
        postToFrame({ type: "SUMMARY_STATUS", statusText: "上一轮总结仍在进行中..." });
        notifySummaryState();
        return;
    }

    const release = guard.acquire('summary');
    if (!release) return;
    const execution = beginSummaryExecution();
    if (!execution) {
        release();
        return;
    }
    notifySummaryState();

    try {
        const result = await runSummaryAttempt(execution, mesId, config, {
            onStatus: (text) => postSummaryExecution(execution, { type: 'SUMMARY_STATUS', statusText: text }),
            onError: (msg) => postSummaryExecution(execution, { type: 'SUMMARY_ERROR', message: msg }),
            onComplete: async ({ newEventIds, aliasChanged, store }) => {
                assertSummaryExecutionActive(execution);
                postToFrame({ type: "SUMMARY_FULL_DATA", payload: buildFramePayload(store) });

                // Alias migration can also change existing participants.
                // The corpus skips unchanged documents; no full rebuild.
                refreshEntityLexiconAndWarmup();
                if (aliasChanged || newEventIds?.length) {
                    const allEvents = store?.json?.events || [];
                    const idSet = new Set(newEventIds || []);
                    addEventDocuments(aliasChanged ? allEvents : allEvents.filter(e => idSet.has(e.id)));
                }

                applyHideStateDebounced();
                await updateFrameStatsAfterSummary(store, execution);

                await autoVectorizeMissingEvents(store, execution);
                await rebuildActiveVectorCacheAfterSummary(execution);
            },
        });
        if ((result.committed || result.noContent) && isStorySummaryConsumableForCurrentChat()) {
            scheduleVectorIntegrityCheck();
        }
        if (!result.success && !result.cancelled) {
            reportSummaryExecutionFailure(execution, result.error, { stale: result.stale });
        }
    } catch (error) {
        reportSummaryExecutionFailure(execution, error);
    } finally {
        finishSummaryExecution(execution, release);
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 消息事件
// ═══════════════════════════════════════════════════════════════════════════

async function handleChatChanged(scheduledChatId = getContext()?.chatId || '', { reload = false, parent } = {}) {
    if (!events) return;
    if (isChatStale(scheduledChatId)) return;
    const identity = getChatIdentity(getContext());
    clearDeferredBackgroundTasks();
    lastRecallLogText = "";
    postToFrame({ type: 'RECALL_LOG', text: '' });
    postToFrame({ type: 'SUMMARY_STATUS', statusText: '' });
    notifySummaryState();
    await waitForVectorWrites();
    if (isChatStale(scheduledChatId) || getChatIdentity(getContext()) !== identity) return;
    const branch = getContext();
    if (branch.chatMetadata?.main_chat && isStorySummaryEnabledForCurrentChat()) {
        try { await initializeBranchMemory(branch, parent, getContext, () => getMemoryCommitState() === 'ready'); }
        catch (error) { xbLog.warn(MODULE_ID, 'branch_memory_read_failed', error); }
        if (getContext().chatMetadata !== branch.chatMetadata || isChatStale(scheduledChatId)) return;
    }
    const { chat } = getContext();
    activeChatId = getContext().chatId || null;
    notifyStorySummaryChatState();
    initButtonsForAll();

    if (!isStorySummaryEnabledForCurrentChat()) {
        await deactivateCurrentChatStorySummary();
        notifyStorySummaryChatState();
        return;
    }

    logRecallRuntimeCheckpoint("chatChanged:before-retain", `chat=${activeChatId || "-"} length=${Array.isArray(chat) ? chat.length : 0}`);
    await retainRecallRuntimeOnly(activeChatId);
    if (isChatStale(scheduledChatId) || getChatIdentity(getContext()) !== identity || !messageSources.isLoaded(getContext())) return;

    const store = getSummaryStore();
    if (store?.sourceOperations?.length) {
        await synchronizeCurrentSources(scheduledChatId);
        if (isChatStale(scheduledChatId) || getSummaryStore() !== store) return;
    }

    await applyHideState();
    // Waiting for a commit may outlive this chat or a same-ID metadata reload.
    if (isChatStale(scheduledChatId) || getSummaryStore() !== store) return;

    if (frameReady) {
        const newLength = getContext().chat.length;
        await sendFrameBaseData(store, newLength);
        sendFrameFullData(store, newLength);

        observeBackgroundTask(sendAnchorStatsToFrame(), { source: import.meta.url, operation: 'handleChatChanged:anchorStats' });
        observeBackgroundTask(sendVectorStatsToFrame(), { source: import.meta.url, operation: 'handleChatChanged:vectorStats' });
    }

    // 实体词典注入 + 索引预热
    refreshEntityLexiconAndWarmup();

    // Same-chat reload preserves the corpus; reconcile its L2 view without
    // throwing away unchanged chunks. Actual chat switches start a new corpus.
    if (reload) replaceEventDocuments(getPublishedSummaryStore()?.json?.events || [], scheduledChatId);
    else invalidateLexicalIndex();
    scheduleLexicalWarmup(CHAT_CHANGE_LEXICAL_WARMUP_MS);

    // Automatic initialization uses the same saved-config/runtime/probe path as testing.
    observeBackgroundTask(embeddingConnection.warmup({
        isCurrent: () => !!events && !isChatStale(scheduledChatId) && isStorySummaryEnabledForCurrentChat(),
    }), { source: import.meta.url, operation: "handleChatChanged" });
    logRecallRuntimeCheckpoint("chatChanged:after-warm-request", `chat=${activeChatId || "-"}`);

    scheduleVectorIntegrityCheck(undefined, { readOnly: true });
    notifyStorySummaryChatState();
}

let pendingEmptyDeletion;
async function handleMessageDeleted(chatId, remaining, reloading) {
    if (reloading || isChatStale(chatId)) return { status: 'deferred' };
    if (remaining !== 0) return synchronizeCurrentSources(chatId, 'delete', null, { remaining, reloading });
    pendingEmptyDeletion?.abort();
    const request = pendingEmptyDeletion = new AbortController();
    try {
        const confirmedEmpty = await confirmEmptyDeletion(messageSources, getContext(), getContext, request.signal);
        if (!confirmedEmpty || request.signal.aborted) return { status: 'deferred' };
        return synchronizeCurrentSources(chatId, 'delete', null, { remaining, reloading, confirmedEmpty });
    } finally {
        if (pendingEmptyDeletion === request) pendingEmptyDeletion = null;
    }
}
function handleMessageSwiped(chatId, floor) { return synchronizeCurrentSources(chatId, 'swipe', Number(floor)); }

async function synchronizeCurrentSources(chatId, kind = 'observed', floor = null, evidence = {}) {
    if (isChatStale(chatId) || !isStorySummaryEnabledForCurrentChat()) return { status: 'stale' };
    const identity = getChatIdentity(getContext());
    const change = retainSourceChange(messageSources, getContext(), { kind, floor, ...evidence });
    if (!messageSources.isLoaded(getContext())) return { status: 'deferred' };
    if (!change && !getPublishedSummaryMemory().storySummary.sourceOperations?.length) return { status: 'unchanged' };
    if (change?.historyFromFloor != null) {
        cancelPendingHide();
        cancelEmbeddingWriteTasks('Chat content changed');
    }
    for (const changedFloor of change?.anchorFloors || []) rememberVectorMaintenance(chatId, changedFloor, 'source_changed');
    // retainSourceChange already retired live anchors; only background cache work queues.
    // Explicit replacements advance recall's source boundary; ordinary edits do not enter this writer.
    if (change) recallReuse.historyChanged(getContext(), change.historyFromFloor);
    const outcome = await runVectorWriteTask(
        { chatId, kind: 'source-sync', scope: VECTOR_WRITE_SCOPES.CONSISTENCY },
        () => synchronizeSourceCaches(messageSources, getContext(), {
            retained: true,
            getCurrentContext: getContext,
            isCurrent: () => !isChatStale(chatId) && getChatIdentity(getContext()) === identity
                && isStorySummaryEnabledForCurrentChat(),
        }),
    );
    if (isChatStale(chatId) || getChatIdentity(getContext()) !== identity) return { status: 'stale' };
    // The write may have committed before a newer edit made its source snapshot
    // stale. Publish those real cache changes even while retaining the next job.
    const operations = outcome?.change?.operations;
    if (outcome?.status === 'recovered' || operations?.some(op => op.swap || op.move && !removesSuffix(op.move))) invalidateLexicalIndex();
    else if (operations?.length) {
        removeDocumentsByFloor(operations.flatMap(op => op.move?.removed ?? [op.floor]), chatId);
        if (outcome.result?.status === 'rolled_back') replaceEventDocuments(getPublishedSummaryStore()?.json?.events || [], chatId);
    }
    if (!outcome || outcome.status === 'stale') {
        scheduleAutoL0Backfill(AUTO_L0_BACKFILL_DELAY_MS, chatId);
        return outcome || { status: 'stale' };
    }
    if (outcome.status === 'deferred') return outcome;
    if (outcome.status === 'failed') {
        await applyHideState();
        const error = { code: outcome.result?.reason, uncertain: getMemoryCommitState() === 'unconfirmed' };
        throw Object.assign(new Error(memorySaveError(error)), error);
    }
    if (!outcome.change) return outcome;
    scheduleAutoL0Backfill(AUTO_L0_BACKFILL_DELAY_MS, chatId);
    await applyHideState({ full: outcome.change.fromFloor !== null || outcome.change.editedFloors.length !== 1,
        messageId: outcome.change.editedFloors[0] });
    if (!isChatStale(chatId)) notifyStorySummaryChatState();
    return outcome;
}

async function waitForSummaryPreparation(task, signal) {
    throwIfSignalAborted(signal);
    if (!signal) return task();
    let onAbort;
    const cancelled = new Promise((_, reject) => {
        onAbort = () => reject(createAbortError());
        signal.addEventListener('abort', onAbort, { once: true });
    });
    // Stop only this waiter. Independent consistency work must finish, and a
    // late failure remains in the log rather than reaching a newer run's UI.
    const pending = Promise.resolve().then(() => {
        throwIfSignalAborted(signal);
        return task();
    }).catch(error => {
        if (signal.aborted && error?.name !== 'AbortError') xbLog.error(MODULE_ID, 'summary_preparation_failed_after_stop', error);
        throw error;
    });
    try { return await Promise.race([pending, cancelled]); }
    finally { signal.removeEventListener('abort', onAbort); }
}

async function ensureCurrentSources(signal, { requireSummary = true, recover = true } = {}) {
    throwIfSignalAborted(signal);
    const chatId = getContext().chatId;
    // Retire older embedding work before the caller registers its new task.
    if (messageSources.inspect(getContext())) cancelEmbeddingWriteTasks('Source synchronization');
    if (!await waitForMemoryCommit(signal, { recover })) throw createAbortError();
    if (isChatStale(chatId)) throw createAbortError();
    const outcome = await waitForSummaryPreparation(() => synchronizeCurrentSources(chatId), signal);
    if (outcome?.status === 'deferred') throw createAbortError();
    await waitForSummaryPreparation(() => waitForVectorWrites(), signal);
    throwIfSignalAborted(signal);
    if (isChatStale(chatId) || !messageSources.isLoaded(getContext()) || messageSources.inspect(getContext())) {
        throw createAbortError();
    }
    assertMemoryWritable(chatId);
    if (requireSummary && !isStorySummaryConsumableForCurrentChat()) {
        const error = { code: getSummaryStore()?.summaryInvalid ? 'summary_history_invalid' : 'source_boundary_invalid' };
        throw Object.assign(new Error(memorySaveError(error)), error);
    }
    if (getVectorConfig()?.enabled) await prepareOwnerCache();
    await ensureHideOwnership(signal);
}

async function handleMessageReceived(scheduledChatId, targetMesId = null) {
    if (!isStorySummaryEnabledForCurrentChat()) return;
    if (isChatStale(scheduledChatId)) return;
    const { chat } = getContext();
    const lastFloor = (chat?.length || 1) - 1;
    const floor = Number.isFinite(targetMesId) ? Number(targetMesId) : lastFloor;
    if (floor < 0 || floor > lastFloor) return;
    const message = chat?.[floor];
    if (!message || message.is_user) return;
    initButtonsForAll();

    applyHideStateDebounced();
    scheduleAutoSummary("after_ai");

    // Refresh entity lexicon after new message (new roles may appear)
    refreshEntityLexiconAndWarmup();
}

function handleMessageSent(scheduledChatId) {
    if (isChatStale(scheduledChatId)) return;
    initButtonForLatestMessage();
    if (!isStorySummaryEnabledForCurrentChat()) return;
    scheduleAutoSummary("before_user");
    if (getVectorConfig()?.enabled) scheduleAutoL0Backfill(AUTO_L0_BACKFILL_DELAY_MS, scheduledChatId);
}

function handleMessageRendered(data) {
    if (!getSettings().storySummary?.enabled) return;
    const mesId = data?.element ? $(data.element).attr("mesid") : data?.messageId;
    if (mesId != null) addSummaryBtnToMessage(mesId);
    else initButtonsForAll();
}

function clearExtensionPrompt() {
    extension_prompts[EXT_PROMPT_KEY]?.dispose?.();
    delete extension_prompts[EXT_PROMPT_KEY];
}

// ═══════════════════════════════════════════════════════════════════════════
// Prompt 注入
// ═══════════════════════════════════════════════════════════════════════════

// The coordinator times actual computation separately from waiting for a USER
// message. Completed outcomes remain claimable by this generation only.
const RECALL_ADVISORY_COOLDOWN_MS = 10000;
const RECALL_REASONS_THAT_ABORT_GENERATION = new Set([
    'chat-changed',
    'disabled',
    'generation-stopped',
    'superseded',
    'unregistered',
]);

const recallReuse = createRecallReuse();
const dreamHost = Object.hasOwn(chatHost, 'streamingProcessor') && typeof chatHost.syncMesToSwipe === 'function';
let dreamSaveObserver = observeDreamHttpSave;
const dream = createDreamRuntime({
    getContext,
    getStream: () => chatHost.streamingProcessor,
    bindEvents: stageDreamEventSources,
    onConfirmed: owner => dreamView.changed(owner),
    observeSave: (...args) => dreamSaveObserver(...args),
    onError: error => xbLog.warn(MODULE_ID, '记忆梦境写入失败', error),
});
const dreamView = createDreamHostView({
    getContext,
    getIdentity: getChatIdentity,
    getMemory: () => {
        const { storySummary, stateAtoms } = getPublishedSummaryMemory();
        return { events: storySummary?.json?.events ?? [], atoms: stateAtoms };
    },
    read: dream.read,
    chunkAt: (message, index) => chunkMessage(0, message).find(chunk => chunk.chunkIdx === index),
    send: postToFrame,
    report: error => xbLog.error(MODULE_ID, 'dream_view_failed', error),
    fullScreen: setDreamFullScreen,
});
// AFTER_COMMANDS provides the initiating signal; the native interceptor does not.
let recallSourceSignal = null;

const recallPrefetch = createRecallPrefetchCoordinator({
    getContext,
    prepare: (type, signal, diagnostics, withQueryEmbedding) =>
        prepareMemoryPrompt(type, signal, diagnostics, withQueryEmbedding, dreamHost),
    createRetryNotice: createRecallRetryNotice,
    pollMs: 16,
    maxAgeMs: () => getVectorConfig().recallTimeoutSec * 1000,
    onJoinedCancel: (run) => {
        if (Object.values(RECALL_TIMEOUT_REASONS).includes(run.cancelReason)) return; // The interceptor owns failure reporting.
        const publish = getContext()?.chatId === run.chatId
            && ['generation-stopped', 'generation-signal-aborted', 'dispatch-aborted', 'disabled', 'deactivated', 'summary-cleared'].includes(run.cancelReason);
        if (!publish && !xbLog.isEnabled()) return;
        const text = formatRecallDiagnostics(run.diagnostics, {
            status: 'cancelled', reason: run.cancelReason,
        });
        xbLog.info(MODULE_ID, text);
        if (publish) postToFrame({ type: 'RECALL_LOG', text });
    },
});

function cancelActiveRecall(reason = 'cancelled', options = {}) {
    requestFloors.clear();
    const interrupted = recallPrefetch.getActive();
    recallSourceSignal = null;
    const result = recallPrefetch.cancel(reason, {
        abortDispatch: RECALL_REASONS_THAT_ABORT_GENERATION.has(reason),
        ...options,
    });
    const notice = recallCancellationNotice(reason);
    if (interrupted && interrupted.chatId === getContext()?.chatId && notice) {
        notifyRecallFailure(notice);
    }
    return result;
}

function cancelRecallAndClearPrompt(reason) {
    recallReuse.invalidate();
    cancelActiveRecall(reason);
    clearExtensionPrompt();
}

// Manual destructive/import operations can yield between writes. Invalidate
// both before them and after settling, including partial failure; a concurrent
// recall must not preserve a view from halfway through the operation.
async function changeRecallData(chatId, change) {
    if (getContext()?.chatId !== chatId) return;
    memoryMaintenance.cancel();
    cancelEmbeddingWriteTasks('Memory data replaced');
    cancelRecallAndClearPrompt('memory-data-changed');
    try {
        return await change();
    } finally {
        if (getContext()?.chatId === chatId) cancelRecallAndClearPrompt('memory-data-changed');
    }
}

/**
 * Prepare one memory prompt without publishing any observable result. This is
 * safe to start immediately after the host pushes the real USER object while
 * save/render continue in parallel.
 */
async function prepareMemoryPrompt(type, signal, diagnostics = createRecallDiagnostics(getContext()?.chatId, type), withQueryEmbedding, captureDream = false) {
    const T0 = performance.now();
    let preparedChatId = null;
    let reuseTicket = null;
    const timing = {
        tokenizer: 0,
        boundary: 0,
        buildPrompt: 0,
    };
    const finish = (reason, result = {}) => {
        const total = Math.round(performance.now() - T0);
        diagnostics.finishedAt ??= performance.now();
        if (!diagnostics.reason && reason !== 'prepared') diagnostics.reason = reason;
        xbLog.info(
            MODULE_ID,
            `Prompt prepare timing: type=${type || 'unknown'} reason=${reason} total=${total}ms `
            + `tokenizer=${timing.tokenizer}ms boundary=${timing.boundary}ms `
            + `build=${timing.buildPrompt}ms`
        );
        return {
            text: '',
            diagnostics,
            notice: null,
            chatId: preparedChatId,
            role: null,
            boundary: -1,
            reuseTicket,
            timing: { ...timing, total },
            skipReason: reason,
            ...result,
        };
    };

    if (signal?.aborted) return finish('aborted_before_prepare');

    const context = getContext();
    const { chat, chatId } = context;
    preparedChatId = chatId || null;
    const chatLen = Array.isArray(chat) ? chat.length : 0;
    if (!chatLen) return finish('empty_chat');
    if (!messageSources.isLoaded(context)) return finish('loading_chat');

    const ownsRead = messageSources.captureRead(context);
    getSummaryStore();
    const { storySummary, stateAtoms } = getPublishedSummaryMemory();
    const sourceRead = readMemorySources({ chat, store: storySummary, atoms: stateAtoms });
    if (sourceRead.changed) recallReuse.invalidate();
    const reuse = recallReuse.prepare(context, type, sourceRead.store?.json ?? null);
    reuseTicket = reuse.ticket;
    if (reuse.memory) {
        diagnostics.stage = 'reuse';
        const { text, boundary, role, dreamSourcePlan } = reuse.memory;
        return finish('reused', {
            text, boundary, role,
            dreamSourcePlan,
            reuseMemory: reuse.memory,
        });
    }

    // Single-chat regenerate has already removed the old answer in the host.
    const excludeLastAi = type === 'swipe';
    const vectorCfg = getVectorConfig();
    if (vectorCfg?.enabled) {
        await prepareOwnerCache();
        await ensureHideOwnership(signal);
    }

    // ★ 最后一道关卡：向量启用时，同步等待分词器就绪
    if (vectorCfg?.enabled && !isTokenizerReady()) {
        diagnostics.stage = 'tokenizer';
        const T_Tokenizer = performance.now();
        try {
            await preloadTokenizer();
        } catch (e) {
            xbLog.warn(MODULE_ID, "生成前分词器预热失败，将使用降级分词", e);
            recordRecallFallback(diagnostics, 'tokenizer', e);
        } finally {
            timing.tokenizer = Math.round(performance.now() - T_Tokenizer);
        }
    }
    if (signal?.aborted) return finish('aborted_after_tokenizer');

    const store = sourceRead.store;

    // 确定注入边界
    // - 向量开：meta.lastChunkFloor（若无则回退 lastSummarizedMesId）
    // - 向量关：lastSummarizedMesId
    let boundary = -1;
    const T_Boundary = performance.now();
    diagnostics.stage = 'source-boundary';
    if (vectorCfg?.enabled) {
        const meta = chatId ? await getMeta(chatId) : null;
        if (signal?.aborted) return finish('aborted_after_boundary_read');
        boundary = Math.min(meta?.lastChunkFloor ?? -1, pendingChunkBoundary(storySummary, chatLen));
        if (boundary < 0) boundary = store?.lastSummarizedMesId ?? -1;
        if (boundary < 0 && !store?.pendingImportBoundary) {
            const limit = pendingChunkBoundary(storySummary, chatLen);
            for (const atom of sourceRead.atoms) if (atom.floor <= limit) boundary = Math.max(boundary, atom.floor);
        }
    } else {
        boundary = store?.lastSummarizedMesId ?? -1;
    }
    // A restored/imported canonical summary has no floor vectors yet; inject it directly
    // until the next successful summary establishes a real floor boundary.
    const usePendingCanonicalSummary = boundary < 0 && store?.pendingImportBoundary && store?.json;
    if (usePendingCanonicalSummary) {
        boundary = chatLen - 1;
    }
    timing.boundary = Math.round(performance.now() - T_Boundary);
    if (boundary < 0) {
        return finish('no_boundary');
    }

    // 构建注入文本
    let text = "";
    let notice = null;
    let dreamSourcePlan;
    const T_BuildPrompt = performance.now();
    if (vectorCfg?.enabled && !usePendingCanonicalSummary) {
        const r = await buildVectorPromptText(excludeLastAi, {
            signal,
            diagnostics,
            withQueryEmbedding,
            sourceRead,
            captureDreamSources: captureDream && type !== 'impersonate',
        });
        if (signal?.aborted) {
            return finish('aborted_after_build');
        }
        text = r?.text || "";
        notice = r?.notice || null;
        if (captureDream && type !== 'impersonate') {
            try {
                if (r?.dreamAdmission) dreamSourcePlan = createDreamSourcePlan(r.dreamAdmission, context, chunkMessage);
            } catch (error) {
                xbLog.warn(MODULE_ID, '记忆梦境来源校验失败', error);
            }
        }
    } else {
        diagnostics.stage = 'canonical-summary';
        text = buildNonVectorPromptText(store) || "";
    }
    timing.buildPrompt = Math.round(performance.now() - T_BuildPrompt);
    if (!ownsRead(getContext())) return finish('source_changed');

    // 获取用户配置的 role
    const cfg = getSummaryPanelConfig();
    const roleKey = cfg.trigger?.role || 'system';
    const role = ROLE_MAP[roleKey] || extension_prompt_roles.SYSTEM;

    return finish(text.trim() ? 'prepared' : 'empty_prompt', {
        text,
        notice,
        role,
        boundary,
        dreamSourcePlan,
    });
}

/**
 * Publish a prepared result. The generate interceptor is the sole caller, so a
 * prefetched run can never write a Prompt or warning before it is joined.
 */
async function commitMemoryPrompt(prepared, signal, depthAt) {
    // A local edit or a pending save can lag behind this round. Only the owning
    // generation/chat may publish; ordinary maintenance does not revoke it.
    const assertActiveGeneration = () => {
        throwIfSignalAborted(signal);
        if (prepared?.chatId !== getContext()?.chatId || !isStorySummaryEnabledForCurrentChat()) {
            throw createAbortError();
        }
    };
    assertActiveGeneration();

    const { chatId } = getContext();
    if (
        prepared.notice?.message
        && claimWarningCooldown(
            'recall',
            chatId,
            prepared.notice.issueCode || 'recall_notice',
            RECALL_ADVISORY_COOLDOWN_MS,
        )
    ) {
        try {
            await executeSlashCommand(`/echo severity=warning ${prepared.notice.message}`);
        } catch (error) {
            xbLog.warn(MODULE_ID, '显示剧情记忆召回提示失败', error);
        }
    }

    assertActiveGeneration();

    const T_WritePrompt = performance.now();
    const committedPrompt = commitIfSignalActive(signal, () => {
        const hasText = !!String(prepared.text || '').trim();
        if (hasText) {
            extension_prompts[EXT_PROMPT_KEY] = createMemoryInjection(prepared, extension_prompt_types.IN_CHAT, depthAt);
        }
        const report = prepared.reuseMemory
            ? formatRecallReuseDiagnostics(prepared.diagnostics, prepared.reuseMemory)
            : formatRecallDiagnostics(prepared.diagnostics, { status: hasText ? 'success' : 'empty' });
        // Only adopted results may survive generation. Never store diagnostics,
        // candidates, notices or the prefetch run; reused reports keep one origin.
        if (!prepared.reuseMemory) {
            recallReuse.adopt(prepared.reuseTicket, getContext(), {
                text: prepared.text, boundary: prepared.boundary, role: prepared.role, report,
                dreamSourcePlan: prepared.dreamSourcePlan,
            });
        }
        postToFrame({ type: 'RECALL_LOG', text: report });
    });
    if (!committedPrompt) return;

    xbLog.info(
        MODULE_ID,
        `Prompt commit timing: write=${Math.round(performance.now() - T_WritePrompt)}ms`,
    );
    return { text: prepared.text, recallLogText: lastRecallLogText, dreamSourcePlan: prepared.dreamSourcePlan };
}

// generate_interceptor 消费者：宿主在用户消息入楼渲染后、Prompt 组装前 await。
// 旧实现曾在过早的宿主事件中靠输入框缓存猜测焦点；现在直接读取真实 chat，
// 普通发送以最后一条用户消息为焦点。
async function runStorySummaryRecallInterceptor(interceptorChat, _contextSize, abort, type, runContext) {
    // quiet 不参与总结，也不触碰前台的记忆位置。
    if (!usesStoryRecall(type)) return;
    // 旧 Prompt 只在宿主真正走到 Prompt 组装前清理；提前召回不碰它。
    clearExtensionPrompt();
    if (!isStorySummaryEnabledForCurrentChat()) {
        cancelRecallAndClearPrompt('disabled');
        return;
    }

    const context = getContext();
    const { chat, chatId } = context;
    const floorOf = requestFloors.take();
    const normalizedType = type || 'normal';
    const lastMessage = Array.isArray(chat) ? chat.at(-1) : null;
    const focusRef = normalizedType === 'normal' && lastMessage?.is_user === true
        ? lastMessage
        : null;
    const { slot: run, path } = recallPrefetch.join({
        chatId,
        type: normalizedType,
        focusRef,
        runContext,
        sourceSignal: recallSourceSignal,
    });
    const waitStartedAt = performance.now();
    let joinStatus = 'pending';
    try {
        const outcome = await runRequiredRecall({
            coordinator: recallPrefetch, run, abort,
            commit: async (prepared, signal) => {
                const projectTurns = await getMemoryToolProjection(context.mainApi);
                const depthAt = captureMemoryPlacement(context, interceptorChat, type, getExtensionPromptMaxDepth(), { floorOf, projectTurns });
                return commitMemoryPrompt(prepared, signal, depthAt);
            },
            onProgress: diagnostics => runContext?.reportProgress?.(diagnostics),
            onFailure: async error => {
                const failure = recallFailureNotice(run.cancelReason, error, run.timeoutMs);
                if (!failure) {
                    joinStatus = `cancelled:${run.cancelReason}`;
                    return;
                }
                joinStatus = 'failed';
                if (recallPrefetch.getCurrent() !== run || getContext()?.chatId !== run.chatId) return;
                clearExtensionPrompt();
                run.diagnostics.finishedAt ??= performance.now();
                const failureLog = formatRecallDiagnostics(run.diagnostics, { status: 'failed', reason: failure.issueCode, error });
                postToFrame({ type: 'RECALL_LOG', text: failureLog });
                xbLog.warn(MODULE_ID, failure.notice, error);
                notifyRecallFailure(failure);
            },
        });
        if (!outcome.ok) return;
        const recallResult = outcome.value;
        if (dreamHost && normalizedType !== 'impersonate') {
            dream.adopt(normalizedType, runContext?.signal, recallResult?.dreamSourcePlan);
        }
        joinStatus = String(recallResult?.text || '').trim() ? 'committed' : 'empty';
        if (String(recallResult?.text || '').trim()) {
            return selectBestStoryMemoryResult(recallResult);
        }
        return selectBestStoryMemoryResult(recallResult, getStorySummaryForEna());
    } finally {
        runContext?.reportProgress?.(null);
        xbLog.info(
            MODULE_ID,
            `Recall join: path=${path} status=${joinStatus} `
            + `lead=${Math.max(0, Math.round((run.joinedAt || 0) - (run.computeStartedAt || run.joinedAt || 0)))}ms `
            + `wait=${Math.round(performance.now() - waitStartedAt)}ms`,
        );
    }
}

function handleGenerationAfterCommands(type, params, isDryRun) {
    // Prompt Manager 的 dry-run 只组装预览，不能作废正在进行的真实生成。
    const action = getRecallPrefetchStartAction(type, params, isDryRun);
    if (action === 'ignore') return;

    // 新 Generate 只作废旧计算，不碰上一轮 Prompt；Prompt 的唯一清理点
    // 仍是上面的 generate interceptor。
    cancelActiveRecall('superseded');
    messageSources.beginGeneration(getContext(), type);
    recallSourceSignal = params?.signal || null;
    if (isStorySummaryEnabledForCurrentChat()) requestFloors.begin(getContext(), recallSourceSignal);

    const normalizedType = type || 'normal';
    if (action !== 'watch') return;
    if (!isStorySummaryEnabledForCurrentChat() || !getVectorConfig()?.enabled) return;

    const { chatId, chat } = getContext();
    if (!chatId || !Array.isArray(chat)) return;
    recallPrefetch.startWatching({
        chatId,
        type: normalizedType,
        initialLength: chat.length,
        signal: recallSourceSignal,
    });
}

function discardIdleRecallPrefetch() {
    if (!isGenerating()) {
        requestFloors.clear();
        recallPrefetch.discardUnjoined();
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 事件注册
// ═══════════════════════════════════════════════════════════════════════════

function scheduleWithChatGuard(fn, delay = 0, ...args) {
    const scheduledChatId = getContext().chatId;
    setTimeout(() => fn(scheduledChatId, ...args), delay);
}

/**
 * 正文变更交给后台局部同步，不阻塞宿主编辑、删除或当前召回。
 * 取消正在写入旧正文的 embedding；后续维护补齐，任务仍需检查聊天归属。
 */
function runContentChangeSync(handler, ...args) {
    const context = getContext();
    const chatId = context?.chatId || null;
    if (!chatId || !isStorySummaryEnabledForCurrentChat()) return undefined;
    const identity = getChatIdentity(context);
    void handler(chatId, ...args).catch(async (error) => {
        // 派生数据同步失败时边界不可信。所有正文变更统一恢复原文，
        // 且异步失败绝不能落到已经切换的新聊天上。
        if (!isChatStale(chatId) && getChatIdentity(getContext()) === identity) {
            await applyHideState();
            reportMemorySaveFailure(error);
        }
        xbLog.error(MODULE_ID, "正文变更同步失败", error);
    });
}

function isChatStale(scheduledChatId) {
    if (!scheduledChatId || scheduledChatId !== activeChatId) return true;
    const { chatId } = getContext();
    return chatId !== scheduledChatId;
}

function notifyStorySummaryAfterAi(data, source) {
    if (!isStorySummaryEnabledForCurrentChat()) return;
    const context = getContext();
    const { chatId, chat } = context;
    if (!chatId || !Array.isArray(chat) || !chat.length) return;

    const messageId = source === "generation_ended"
        ? (chat.length - 1)
        : (typeof data === "number" ? data : data?.messageId ?? data?.mesId ?? (chat.length - 1));
    if (!Number.isFinite(messageId) || messageId < 0) return;

    const message = chat[messageId];
    if (!message || message.is_user) return;

    if (source !== 'character_message_rendered') {
        if (!messageSources.observeCompletion(context, messageId)) return;
        const before = messageSources.takeContinuation(context, messageId);
        runContentChangeSync(synchronizeCurrentSources, before ? 'continue' : 'observed', messageId, { before });
    }

    // A continuation changes the same floor while send_date stays unchanged.
    // Keep completion deduplication separate from UI hints. The maintenance scheduler
    // waits for host readiness and two frames before starting its quiet delay.
    // Render-only hints (including virtualized remounts) do not start maintenance.
    if (source !== 'character_message_rendered' && isStorySummaryEnabledForCurrentChat() && getVectorConfig()?.enabled) {
        rememberVectorMaintenance(chatId, messageId, 'after_ai');
        scheduleAutoL0Backfill(AUTO_L0_BACKFILL_DELAY_MS, chatId);
    }

    notifyAfterAiHint({
        chatId: context.hostChatId,
        messageId,
        source,
        kind: MODULE_ID,
    });
}

function registerAfterAiGateHandler() {
    initAfterAiGate();
    if (afterAiGateDispose) return;
    afterAiGateDispose = registerAfterAiHandler(MODULE_ID, async ({ chatId, messageId }) => {
        if (!isStorySummaryEnabledForCurrentChat()) return;
        if (getContext()?.hostChatId !== chatId || activeChatId !== getContext().chatId) return;
        scheduleWithChatGuard(handleMessageReceived, 0, messageId);
    });
}

/**
 * 进行中的卸载。register 必须等它彻底结束：否则快速关开时
 * resumeVectorWriteCoordinator 会先放开写入，随后旧 teardown 的
 * shutdownRecallRuntime 又把新会话刚建立的 Runtime 关掉。
 */
let storySummaryTeardown = null;
let stopDelname;

function handleChatChange() {
    pendingEmptyDeletion?.abort();
    vectorMaintenanceScheduler.clear();
    const context = getContext();
    const parent = context.chatMetadata?.main_chat && messageSources.branchParent(context);
    const reloaded = messageSources.switchChat(context);
    embeddingConnection.cancel();
    serviceTests.cancel();
    memoryMaintenance.reset();
    if (!reloaded) cancelRecallAndClearPrompt('chat-changed');
    cancelActiveSummaryExecution();
    activeSummaryExecution = null;
    cancelEmbeddingWriteTasks('Chat changed');
    cancelPendingHide();
    activeChatId = getContext().chatId || null;
    if (context.chatMetadata?.main_chat) return handleChatChanged(activeChatId, { reload: reloaded, parent });
    if (reloaded) runContentChangeSync(synchronizeCurrentSources);
    scheduleWithChatGuard(chatId => handleChatChanged(chatId, { reload: !!reloaded }), 80);
}

async function registerEvents() {
    if (storySummaryTeardown) await storySummaryTeardown;
    if (!isXiaobaiMasterEnabled() || !getSettings().storySummary?.enabled) return;
    if (events) return;
    resumeVectorWriteCoordinator();
    window.registerModuleCleanup?.(MODULE_ID, unregisterEvents);
    events = createModuleEvents(MODULE_ID);
    memoryMaintenance.start();
    activeChatId = getContext().chatId || null;
    messageSources.reset(getContext());
    stopDelname = observeDelname(getContext().SlashCommandParser?.commands.delname,
        () => isStorySummaryEnabledForCurrentChat() && messageSources.watchCommandDelete(getContext()) || null, getContext,
        async commandMove => {
            const ctx = getContext();
            if (!ctx.chat.length && (!commandMove(ctx) || !await savedChatIsEmpty(ctx))) return;
            return synchronizeCurrentSources(ctx.chatId, 'command-delete', null, { commandMove });
        });
    registerAfterAiGateHandler();

    CacheRegistry.register(MODULE_ID, {
        name: "剧情总结运行缓存",
        getSize: () => {
            const vectorStats = getRecallRuntimeStats();
            const vectorItems = vectorStats.reduce((sum, item) => (
                sum
                + Number(item.chunks || 0)
                + Number(item.chunkVectors || 0)
                + Number(item.eventVectors || 0)
                + Number(item.stateVectors || 0)
            ), 0);
            return pendingFrameMessages.length + vectorItems + recallReuse.getStats().count;
        },
        getBytes: () => {
            try {
                return JSON.stringify({
                    pendingFrameMessages,
                    lastRecallLogText,
                    recallRuntime: getRecallRuntimeStats(),
                }).length * 2 + recallReuse.getStats().bytes;
            } catch {
                return 0;
            }
        },
        getDetail: () => ({
            activeChatId,
            pendingFrameMessages: pendingFrameMessages.length,
            hasRecallLog: Boolean(lastRecallLogText),
            recallReuse: recallReuse.getStats(),
            recallRuntime: getRecallRuntimeStats(),
        }),
        clear: () => {
            cancelRecallAndClearPrompt('cache-cleared');
            pendingFrameMessages = [];
            lastRecallLogText = "";
            invalidateLexicalIndex();
            clearRecallRuntime().catch((caughtError) => { console.warn({ source: import.meta.url, operation: "clear" }, caughtError); });
        },
    });

    initButtonsForAll();

    events.on(event_types.CHAT_CHANGED, () => {
        dreamView.close(true);
        dream.clear();
        return handleChatChange();
    });
    events.on(event_types.MESSAGE_DELETED, (remaining) => {
        dreamView.changed(getContext().chatId);
        requestFloors.refresh(getContext());
        return runContentChangeSync(handleMessageDeleted, remaining, chatHost.reloadChatMutex?.isBusy === true);
    });
    events.on(event_types.MESSAGE_RECEIVED, (data, type) => {
        if (dreamHost && isStorySummaryEnabledForCurrentChat()) dream.receive(data, type);
        notifyStorySummaryAfterAi(data, "message_received");
    });
    events.on(event_types.MESSAGE_SENT, floor => {
        if (pendingEmptyDeletion) messageSources.observeFirstSent(getContext(), floor);
        requestFloors.refresh(getContext());
        runContentChangeSync(synchronizeCurrentSources);
        scheduleWithChatGuard(handleMessageSent, 150);
    });
    events.on(event_types.MESSAGE_SWIPED, (messageId) => {
        dreamView.changed(getContext().chatId);
        return runContentChangeSync(handleMessageSwiped, messageId);
    });
    events.on(event_types.MESSAGE_SWIPE_DELETED, (data) => {
        dreamView.changed(getContext().chatId);
        if (!isStorySummaryEnabledForCurrentChat()) return;
        return runContentChangeSync(handleMessageSwiped, data.messageId);
    });
    // An edit updates the starting text for a future swipe, without scheduling any memory work.
    events.on(event_types.MESSAGE_EDITED, floor => {
        dreamView.changed(getContext().chatId);
        return messageSources.retain(getContext(), { kind: 'edit', floor });
    });
    // ST swaps the two message objects in its document click handler before saving.
    // At window bubble the new mesid is visible. The tracker verifies both objects.
    $(window).on('click.storySummaryMove', event => {
        const floor = event.target.closest?.('.mes_edit_up, .mes_edit_down')?.closest('.mes[mesid]')?.getAttribute('mesid');
        if (floor != null) runContentChangeSync(synchronizeCurrentSources, 'move', Number(floor));
    });
    events.on(event_types.USER_MESSAGE_RENDERED, (data) => setTimeout(() => handleMessageRendered(data), 50));
    events.on(event_types.CHARACTER_MESSAGE_RENDERED, (data) => {
        notifyStorySummaryAfterAi(data, "character_message_rendered");
        setTimeout(() => handleMessageRendered(data), 50);
    });

    // 用户输入捕获已删除：普通发送的焦点直接来自已入楼的用户消息
    document.addEventListener("visibilitychange", handleVisibilityChangeForBackground);
    window.addEventListener("resize", handleViewportChangeForBackground, { passive: true });
    window.visualViewport?.addEventListener?.("resize", handleViewportChangeForBackground, { passive: true });
    window.visualViewport?.addEventListener?.("scroll", handleViewportChangeForBackground, { passive: true });

    // 普通发送在命令处理后开始等待真实 USER 对象入 chat；监听器同步返回，
    // 不阻塞宿主后续 push / save / render。
    events.on(event_types.GENERATION_AFTER_COMMANDS, handleGenerationAfterCommands);

    // 注入链路：interceptor 时点不变，只等待提前召回的剩余时间并提交 Prompt。
    registerGenerateInterceptor(
        'story-summary',
        runStorySummaryRecallInterceptor,
        GENERATE_INTERCEPTOR_ORDER.STORY_SUMMARY,
    );
    events.on(event_types.GENERATION_STOPPED, () => {
        dream.cancel();
        const { chatId } = getContext();
        cancelActiveRecall('generation-stopped', {
            retainForJoin: true,
            chatId,
            // STOPPED 不携带生成类型；空槽用 null 表示仅匹配本聊天的下一次认领。
            type: null,
        });
        clearExtensionPrompt();
    });
    events.on(event_types.GENERATION_ENDED, (data) => {
        discardIdleRecallPrefetch();
        // ENDED 没有请求身份，quiet 结束也会触发。预取回收之外只通知后续维护，
        // 不能清掉前台已提交、尚未组装的记忆。
        notifyStorySummaryAfterAi(data, "generation_ended");
    });
    // A member can end while the group wrapper is still busy. Its final cleanup
    // may find the stop button already hidden and therefore emit no more ENDED.
    events.on(event_types.GROUP_WRAPPER_FINISHED, discardIdleRecallPrefetch);

}

async function unregisterEvents() {
    pendingEmptyDeletion?.abort();
    stopDelname?.();
    stopDelname = null;
    if (storySummaryTeardown) return storySummaryTeardown;
    // The master cleanup and the feature toggle can both request shutdown.
    if (!events) return;
    $(window).off('.storySummaryMove');
    storySummaryTeardown = runStorySummaryTeardown();
    try {
        await storySummaryTeardown;
    } finally {
        storySummaryTeardown = null;
    }
}

async function runStorySummaryTeardown() {
    summaryDiagnostics.clear();
    messageSources.reset();
    embeddingConnection.cancel();
    serviceTests.cancel();
    memoryMaintenance.stop();
    // The master switch invokes this cleanup directly (without awaiting it).
    // Restore flags synchronously, before waiting for any background writer.
    // Restore once at this transition even though the master/feature flag is
    // already off. A chat disabled earlier has already released its visibility.
    const hideCleanup = getChatStorySummaryEnabled(chat_metadata, EXT_ID)
        ? hideState.clear() : Promise.resolve();
    cancelActiveSummaryExecution();
    activeSummaryExecution = null;
    cancelRecallAndClearPrompt('unregistered');
    dream.clear();
    postToFrame({ type: 'RECALL_LOG', text: '' });
    postToFrame({ type: 'SUMMARY_STATUS', statusText: '' });
    invalidateLexicalIndex();
    const writerShutdown = shutdownVectorWriteCoordinator('Story Summary unregistered');
    clearWarningCooldowns();
    clearRecallFailureNotice();
    if (events) {
        CacheRegistry.unregister(MODULE_ID);
        events.cleanup();
        events = null;
        afterAiGateDispose?.();
        afterAiGateDispose = null;
        activeChatId = null;
        cancelPendingHide();
        clearDeferredBackgroundTasks();

        messageButtonOwnership.runOwnedCleanup(() => $(".xiaobaix-story-summary-btn").remove());
        hideOverlay();

        unregisterGenerateInterceptor('story-summary');

        document.removeEventListener("visibilitychange", handleVisibilityChangeForBackground);
        window.removeEventListener("resize", handleViewportChangeForBackground);
        window.visualViewport?.removeEventListener?.("resize", handleViewportChangeForBackground);
        window.visualViewport?.removeEventListener?.("scroll", handleViewportChangeForBackground);
    }

    await Promise.all([writerShutdown, hideCleanup]);
    clearDeferredBackgroundTasks();
    logRecallRuntimeCheckpoint("unregisterEvents:shutdown-runtime");
    try {
        await shutdownRecallRuntime();
    } catch (error) {
        xbLog.warn(MODULE_ID, '召回运行时关闭失败', error);
    }
    notifyStorySummaryChatState();
}

async function deactivateCurrentChatStorySummary() {
    embeddingConnection.cancel();
    serviceTests.cancel();
    // Visibility was released by the explicit disable transition; loading an
    // already-disabled chat must not clear later manual hides.
    clearDeferredBackgroundTasks();
    cancelPendingHide();
    cancelRecallAndClearPrompt('deactivated');
    dream.clear();
    memoryMaintenance.cancel();
    cancelEmbeddingWriteTasks('Story Summary deactivated for current chat');
    lastRecallLogText = "";

    const targetChatId = activeChatId || getContext()?.chatId || '';
    invalidateLexicalIndex();
    await waitForVectorWrites();
    clearDeferredBackgroundTasks();
    if (targetChatId) await clearRecallRuntime(targetChatId);
}

// ═══════════════════════════════════════════════════════════════════════════
// 聊天删除时清理本地缓存和服务器向量备份
// ═══════════════════════════════════════════════════════════════════════════

async function handleChatDeleted(chatId) {
    logRecallRuntimeCheckpoint("chatDeleted:clear-runtime", `chat=${chatId || "-"}`);
    clearWarningCooldownsForChat(chatId);
    // Drain existing writes before deleting their cache, including when summary
    // generation is disabled and the write coordinator has been shut down.
    await waitForVectorWrites();
    await clearChatData(chatId);
    messageSources.forget(chatId);
    try {
        const filename = getBackupFilename(chatId);
        await deleteServerBackup(filename, null);
        xbLog.info(MODULE_ID, `聊天删除，已清理服务器备份: ${filename}`);
    } catch (_) {
        console.warn({ source: import.meta.url, operation: "handleChatDeleted" }, _);
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 备份管理 Modal（渲染在父窗口，确保层级在 settings modal 之上）
// ═══════════════════════════════════════════════════════════════════════════

function removeBackupManagerModal() {
    backupManagerCleanup?.();
    backupManagerCleanup = null;
    document.getElementById('lwb-backup-manager-modal')?.remove();
}

function showBackupManagerModal() {
    removeBackupManagerModal();
    const isNarrowViewport = window.matchMedia?.('(max-width: 640px)').matches || window.innerWidth <= 640;

    const overlay = document.createElement('div');
    overlay.id = 'lwb-backup-manager-modal';
    overlay.style.cssText = [
        'position:fixed', 'inset:0', 'background:rgba(0,0,0,.55)',
        'z-index:100000', 'display:flex', 'align-items:center', 'justify-content:center',
        'box-sizing:border-box', `padding:${isNarrowViewport ? '10px' : '16px'}`,
        'overflow:hidden',
    ].join(';');

    const viewport = window.visualViewport;
    const syncOverlayToViewport = () => {
        if (!viewport) return;
        overlay.style.inset = 'auto';
        overlay.style.left = `${viewport.offsetLeft}px`;
        overlay.style.top = `${viewport.offsetTop}px`;
        overlay.style.width = `${viewport.width}px`;
        overlay.style.height = `${viewport.height}px`;
    };
    if (viewport) {
        syncOverlayToViewport();
        viewport.addEventListener('resize', syncOverlayToViewport);
        viewport.addEventListener('scroll', syncOverlayToViewport);
        backupManagerCleanup = () => {
            viewport.removeEventListener('resize', syncOverlayToViewport);
            viewport.removeEventListener('scroll', syncOverlayToViewport);
        };
    }

    const box = document.createElement('div');
    box.style.cssText = [
        'background:#fff', 'color:#222', 'border-radius:8px',
        `width:${isNarrowViewport ? '100%' : 'min(520px,92vw)'}`,
        `padding:${isNarrowViewport ? '12px' : '18px'}`,
        `max-height:${isNarrowViewport ? 'calc(100dvh - 20px)' : '80vh'}`,
        'box-sizing:border-box', 'display:flex', 'flex-direction:column',
        'overflow:hidden',
        'box-shadow:0 8px 32px rgba(0,0,0,.35)', 'font-size:14px',
    ].join(';');

    // Header
    const header = document.createElement('div');
    header.style.cssText = [
        'display:flex', 'justify-content:space-between', 'align-items:center',
        'gap:8px', 'margin-bottom:10px', 'flex-shrink:0',
    ].join(';');
    const title = document.createElement('span');
    title.style.cssText = 'font-weight:700;font-size:15px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    title.textContent = '服务器向量备份';
    const badge = document.createElement('span');
    badge.id = 'lwb-backup-badge';
    badge.style.cssText = 'opacity:0.5;font-size:0.85em;margin-left:4px';
    title.appendChild(badge);

    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;gap:6px';

    const btnRefresh = document.createElement('button');
    btnRefresh.className = 'btn btn-sm';
    btnRefresh.textContent = '刷新';

    const btnClose = document.createElement('button');
    btnClose.className = 'btn btn-sm';
    btnClose.textContent = '✕';
    btnClose.onclick = removeBackupManagerModal;

    btnRow.append(btnRefresh, btnClose);
    header.append(title, btnRow);

    // List area
    const listEl = document.createElement('div');
    listEl.id = 'lwb-backup-list';
    listEl.style.cssText = 'overflow-y:auto;overflow-x:hidden;flex:1;min-height:60px;-webkit-overflow-scrolling:touch';

    // Status bar
    const statusEl = document.createElement('div');
    statusEl.id = 'lwb-backup-status';
    statusEl.style.cssText = 'margin-top:8px;font-size:0.82em;color:#666;min-height:1em;flex-shrink:0;word-break:break-word';

    box.append(header, listEl, statusEl);
    overlay.appendChild(box);
    document.body.appendChild(overlay);

    // Close on backdrop click
    overlay.addEventListener('click', e => { if (e.target === overlay) removeBackupManagerModal(); });

    function setStatus(text, isError) {
        statusEl.textContent = text;
        statusEl.style.color = isError ? '#c00' : '#666';
    }

    function renderList(files) {
        badge.textContent = `(${files.length})`;
        if (!files.length) {
            listEl.innerHTML = '<div style="padding:12px;opacity:0.5;text-align:center">暂无备份记录</div>';
            return;
        }
        const sorted = [...files].sort((a, b) => new Date(b.backupTime) - new Date(a.backupTime));
        listEl.replaceChildren();
        sorted.forEach(f => {
            const row = document.createElement('div');
            row.style.cssText = isNarrowViewport
                ? [
                    'display:grid', 'grid-template-columns:1fr auto', 'gap:4px 8px',
                    'align-items:center', 'padding:8px 2px',
                    'border-bottom:1px solid #e8e8e8', 'font-size:0.82em',
                ].join(';')
                : [
                    'display:flex', 'gap:8px', 'align-items:center', 'padding:6px 2px',
                    'border-bottom:1px solid #e8e8e8', 'font-size:0.82em',
                ].join(';');

            const label = document.createElement('span');
            label.style.cssText = isNarrowViewport
                ? 'grid-column:1 / -1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#333'
                : 'flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#333';
            label.title = label.textContent = displayChatOwner(f.chatId) || f.filename;

            const size = document.createElement('span');
            size.style.cssText = 'white-space:nowrap;color:#555';
            size.textContent = f.size ? (f.size / 1024 / 1024).toFixed(2) + 'MB' : '?';

            const time = document.createElement('span');
            time.style.cssText = isNarrowViewport
                ? 'min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#888'
                : 'white-space:nowrap;color:#888';
            time.textContent = f.backupTime ? new Date(f.backupTime).toLocaleString() : '?';

            const btnDel = document.createElement('button');
            btnDel.className = 'btn btn-sm';
            btnDel.style.cssText = 'padding:1px 10px;flex-shrink:0;color:#c00;border-color:#c00';
            btnDel.textContent = '删';
            btnDel.onclick = async () => {
                if (!confirm(`确认删除此备份？\n${f.filename}`)) return;
                setStatus('删除中...');
                btnDel.disabled = true;
                try {
                    await deleteServerBackup(f.filename, f.serverPath);
                    setStatus('已删除');
                    const updated = await fetchManifest();
                    renderList(updated);
                } catch (e) {
                    if (isDeleteUnsupportedError(e)) {
                        backupDeleteSupported = false;
                        backupDeleteUnsupportedReason = e.message || '宿主不支持删除接口';
                        setStatus('⚠️ 只读模式：' + backupDeleteUnsupportedReason, true);
                        // 禁用所有删除按钮
                        listEl.querySelectorAll('button').forEach(b => { b.disabled = true; });
                    } else {
                        setStatus('删除失败: ' + (e.message || '未知'), true);
                        btnDel.disabled = false;
                    }
                }
            };

            row.append(label, size, time, btnDel);
            listEl.appendChild(row);
        });

        if (!backupDeleteSupported) {
            setStatus('⚠️ 只读模式：' + backupDeleteUnsupportedReason, true);
            listEl.querySelectorAll('button').forEach(b => { b.disabled = true; });
        }
    }

    btnRefresh.onclick = async () => {
        setStatus('加载中...');
        try {
            const files = await fetchManifest();
            renderList(files);
            setStatus('');
        } catch (e) {
            setStatus('加载失败: ' + e.message, true);
        }
    };

    btnRefresh.onclick();
}

// ═══════════════════════════════════════════════════════════════════════════
// Toggle 监听
// ═══════════════════════════════════════════════════════════════════════════

$(document).on(STORY_SUMMARY_TOGGLE_EVENT, observeAsyncCallback(async (_e, enabled) => {
    if (enabled) {
        try {
            await initializeStorySummary();
        } catch (error) {
            reportStartupFailure(error);
        }
    } else {
        cancelActiveSummaryExecution();
        cancelRecallAndClearPrompt('disabled');
        await unregisterEvents();
    }
    notifyStorySummaryChatState();
}, { source: import.meta.url, operation: "callback" }));

// ═══════════════════════════════════════════════════════════════════════════
// 初始化
// ═══════════════════════════════════════════════════════════════════════════

function reportStartupFailure(error) {
    const shouldNotify = Boolean(getSettings().storySummary?.enabled) && shouldNotifyMemoryFailure(error, getMemoryCommitState());
    notifySummaryStartupFailure(error, shouldNotify);
}

// 首次加载和重新开启必须先同步配置，再注册事件和应用聊天隐藏状态。
async function initializeStorySummary() {
    if (!isXiaobaiMasterEnabled() || !getSettings().storySummary?.enabled) return;
    try {
        await loadConfigFromServer();
    } catch (e) {
        xbLog.warn(MODULE_ID, "Failed to load server config before initialization; using local cache", e);
    }
    if (!isXiaobaiMasterEnabled() || !getSettings().storySummary?.enabled) return;
    await registerEvents();
    // 注册可能等待上一次卸载；等待期间关闭开关时，不再继续初始化。
    if (!isXiaobaiMasterEnabled() || !getSettings().storySummary?.enabled) return;
    initStateIntegration();
    maybePreloadTokenizer();
    await handleChatChanged();
}

jQuery(() => {
    if (dreamHost) watchNativeDreamCopy(getContext);
    // Native overswipes must isolate already-saved dream metadata even when
    // Story Summary is turned off; this never starts a new recall.
    if (dreamHost) getContext().eventSource.on(event_types.GENERATION_AFTER_COMMANDS, (type, _params, dryRun) => {
        if (!dryRun && usesStoryRecall(type)) dream.begin(type);
    });
    initChatDeletionLifecycle(handleChatDeleted, () => cachedOwnerIds(), async (from, to, hasBackup = true) => {
        await waitForVectorWrites();
        const formerOwners = await renameOwnerCache(from, to, hasOriginalEmbeddingReceipts(from));
        renameStoredEmbeddings(from, to, formerOwners);
        if (hasBackup) await renameOwnerBackup(from, to);
        legacyPreparation = null;
        invalidateLexicalIndex();
    }, async () => (await fetchManifest()).map(row => row.chatId).filter(Boolean));
    initializeStorySummary().catch(reportStartupFailure);
});
