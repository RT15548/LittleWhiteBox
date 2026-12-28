// Story Summary - Generator
// 调用 LLM 生成总结

import { getContext } from '../data/memory-context.js';
import { xbLog } from "../../../core/debug-core.js";
import {
    addSummarySnapshot,
    getFacts,
    getSummaryStore,
    mergeNewData,
    isSummaryConsumable,
} from "../data/store.js";
import { commitSummaryMemory, readSummaryMemory, waitForMemoryCommit, getMemoryCommitState } from '../data/memory-commit.js';
import { memorySaveError } from '../data/memory-copy.js';
import { SUMMARY_FEEDBACK_COPY } from '../feedback-copy.js';
import { summaryFailureReason } from '../summary-failure.js';
import { formatCharacterAliasTableForAI } from "../data/character-aliases.js";
import {
    generateSummary,
    isSummaryGenerationCancelledError,
    parseSummaryJson,
} from "./llm.js";
import { applyTextFilterRules } from '../data/text-filter-rules.js';
import { getTextFilterRules } from '../data/config.js';
import { memoryPolicy } from '../data/memory-policy.js';
import { getSummarySourceEnd } from './source-boundary.js';
import { normalizeSummaryDelayFloors } from '../data/summary-delay.js';
import { getSummarySourceStart } from '../data/summary-opening.js';
import { prepareSummaryResult, SummaryFieldError } from './summary-result.js';
import { rebaseGeneratedEvents } from './rebase-events.js';
import { formatModelArcProgress } from './arc-progress.js';
import { notifySummaryCommitted } from '../maintenance/notification.js';
import { getChatIdentity } from '../data/chat-identity.js';
import { isUserHidden } from '../data/message-visibility.js';

const MODULE_ID = 'summaryGenerator';

// ═══════════════════════════════════════════════════════════════════════════
// 辅助函数
// ═══════════════════════════════════════════════════════════════════════════

export function formatExistingSummaryForAI(store) {
    if (!store?.json) return "（空白，这是首次总结）";

    const data = store.json;
    const parts = [];

    if (data.events?.length) {
        parts.push("【已记录事件】");
        data.events.forEach(ev => parts.push(`[${ev.id}] ${ev.timeLabel ? `[${ev.timeLabel}] ` : ''}${ev.title}：${ev.summary}`));
    }

    if (data.characters?.main?.length) {
        const names = data.characters.main.map(m => typeof m === 'string' ? m : m.name);
        parts.push(`\n【主要角色】${names.join("、")}`);
    }

    const aliasTable = formatCharacterAliasTableForAI(data);
    if (aliasTable) {
        parts.push("\n【角色别名表】");
        parts.push(aliasTable);
    }

    if (data.arcs?.length) {
        parts.push("【角色弧光】");
        data.arcs.forEach(a => parts.push(`- ${a.name}：${a.trajectory}（progress: ${formatModelArcProgress(a.progress)}）`));
    }

    if (data.keywords?.length) {
        parts.push(`\n【关键词】${data.keywords.map(k => k.text).join("、")}`);
    }

    return parts.join("\n") || "（空白，这是首次总结）";
}

export function buildIncrementalSlice(targetMesId, lastSummarizedMesId, maxPerRun = 100, delayFloors = 0, filterRules = getTextFilterRules(), sourceFloors = null) {
    const { chat, name1, name2, chatMetadata } = getContext();

    const start = getSummarySourceStart(lastSummarizedMesId, chatMetadata);
    const rawEnd = getSummarySourceEnd(chat, targetMesId, delayFloors);
    // A run revalidates its original input floors, not subsequent hide/unhide changes.
    const selected = sourceFloors === null ? null : new Set(sourceFloors);
    const includesFloor = floor => selected ? selected.has(floor) : !isUserHidden(chat[floor]);
    let end = start - 1;
    let included = 0;
    while (end < rawEnd && included < maxPerRun) {
        end++;
        if (includesFloor(end)) included++;
    }

    if (start > end) return { text: "", count: 0, range: "", endMesId: -1, sourceFloors: [] };

    const userLabel = name1 || '用户';
    const charLabel = name2 || '角色';
    const slice = chat.slice(start, end + 1);
    const floors = [];

    const text = slice.flatMap((m, i) => {
        if (!includesFloor(start + i)) return [];
        floors.push(start + i);
        const speaker = m.name || (m.is_user ? userLabel : charLabel);
        const filteredMessage = applyTextFilterRules(m.mes || '', filterRules);
        return [`#${start + i + 1} 【${speaker}】\n${filteredMessage}`];
    }).join('\n\n');

    return { text, count: slice.length, range: `${start + 1}-${end + 1}楼`, endMesId: end, sourceFloors: floors };
}

// ═══════════════════════════════════════════════════════════════════════════
// 主生成函数
// ═══════════════════════════════════════════════════════════════════════════

function isSummaryRunInactive(signal, targetChatId, targetIdentity) {
    return signal?.aborted || (targetChatId && getContext()?.chatId !== targetChatId)
        || getChatIdentity(getContext()) !== targetIdentity;
}

function cancelledResult(onStatus, committed = false) {
    onStatus?.(committed ? "总结已保存，后续处理已停止" : SUMMARY_FEEDBACK_COPY.summaryStopped);
    return { success: committed, cancelled: true, committed };
}

function staleSourceResult(onStatus) {
    onStatus?.("对话或总结内容已变化，本次结果未保存");
    return { success: false, stale: true };
}

// Only rejected model output can guide the next attempt. Keep the source for
// comparison inside this run; only the field requirement reaches the prompt.
function responseFailure(slice, code, onError, cause) {
    const error = code === 'structure'
        ? Object.assign(new Error(SUMMARY_FEEDBACK_COPY.summaryResultInvalid, { cause }), { code })
        : code;
    const message = summaryFailureReason(error);
    xbLog.error(MODULE_ID, message, error);
    onError?.(message);
    if (code === 'structure' && !(cause instanceof SummaryFieldError)) return { success: false, error };
    const feedback = cause ? { code, path: cause.path, reason: cause.reason } : { code };
    return { success: false, error, retry: { text: slice.text, range: slice.range, feedback } };
}

export async function runSummaryGeneration(mesId, config, callbacks = {}, runtime = {}) {
    const { onStatus, onError, onComplete, onProgress } = callbacks;
    const { signal = null, targetChatId = getContext()?.chatId || null, retry } = runtime;
    const targetIdentity = getChatIdentity(getContext());

    if (isSummaryRunInactive(signal, targetChatId, targetIdentity)) {
        return cancelledResult(onStatus);
    }

    onProgress?.({ stage: 'history' });
    const store = getSummaryStore();
    if (!isSummaryConsumable(store, getContext().chat?.length || 0)) {
        onError?.(summaryFailureReason('summary_invalid'));
        return { success: false, error: "summary_invalid" };
    }
    const lastSummarized = store?.lastSummarizedMesId ?? -1;
    const maxPerRun = config.trigger?.maxPerRun || 100;
    const delayFloors = normalizeSummaryDelayFloors(config.trigger?.delayFloors);
    const filterRules = structuredClone(getTextFilterRules());
    const slice = buildIncrementalSlice(mesId, lastSummarized, maxPerRun, delayFloors, filterRules);

    if (slice.count === 0 || !slice.text) {
        const { chat } = getContext();
        onStatus?.(getSummarySourceEnd(chat, mesId) < Math.min(mesId, chat.length - 1)
            ? "末尾对话仍在更新，将在后续剧情开始后纳入总结" : "没有新的对话需要总结");
        return { success: true, noContent: true };
    }

    onProgress?.({ stage: 'request', range: { from: slice.endMesId - slice.count + 2, to: slice.endMesId + 1 } });

    onStatus?.(`正在总结 ${slice.range}（${slice.count}楼新内容）...`);

    const existingSummary = formatExistingSummaryForAI(store);
    const existingFacts = structuredClone(getFacts(store));
    const existingEvents = (store?.json?.events || []).map(({ id }) => ({ id }));
    const existingEventCount = existingEvents.length;
    const initialReceipts = new Set((store?.summaryHistory || []).flatMap(batch => batch.maintenance || []).map(receipt => receipt.id));

    let raw;
    try {
        raw = await generateSummary({
            existingSummary,
            existingFacts,
            newHistoryText: slice.text,
            historyRange: slice.range,
            existingEventCount,
            retryFeedback: retry?.range === slice.range && retry.text === slice.text ? retry.feedback : undefined,
            signal,
        });
        if (isSummaryRunInactive(signal, targetChatId, targetIdentity)) {
            return cancelledResult(onStatus);
        }
        // Wait before revalidating or merging: a maintenance save may still be
        // publishing its receipt, or may restore the previous snapshot on failure.
        onProgress?.({ stage: 'save_confirmation' });
        do { await waitForMemoryCommit(signal); } while (getMemoryCommitState() === 'saving');
    } catch (err) {
        if (isSummaryGenerationCancelledError(err) || isSummaryRunInactive(signal, targetChatId, targetIdentity)) {
            onStatus?.(SUMMARY_FEEDBACK_COPY.summaryStopped);
            return { success: false, cancelled: true };
        }
        xbLog.error(MODULE_ID, '生成失败', err);
        onError?.(summaryFailureReason(err));
        return { success: false, error: err };
    }

    if (isSummaryRunInactive(signal, targetChatId, targetIdentity)) {
        return cancelledResult(onStatus);
    }
    // Revalidate the captured slice without expanding it when new messages make
    // more floors eligible. A shortened chat must still respect the delayed tail.
    // Maintenance of earlier memory is mergeable, not a change to these floors.
    onProgress?.({ stage: 'source_validation' });
    const currentSlice = buildIncrementalSlice(slice.endMesId, lastSummarized, maxPerRun, delayFloors, filterRules, slice.sourceFloors);
    if (
        (store?.lastSummarizedMesId ?? -1) !== lastSummarized
        || currentSlice.endMesId !== slice.endMesId
        || currentSlice.text !== slice.text
    ) {
        return staleSourceResult(onStatus);
    }

    onProgress?.({ stage: 'response' });
    if (!raw?.trim()) return responseFailure(slice, 'empty', onError);

    onProgress?.({ stage: 'parse' });
    const decoded = parseSummaryJson(raw);
    if (!decoded) return responseFailure(slice, 'parse', onError);

    onProgress?.({ stage: 'structure' });
    let parsed;
    try {
        parsed = prepareSummaryResult(decoded, {
            existingEvents, existingFacts,
            // Source markers are one-based; endMesId is zero-based.
            startFloor: slice.endMesId - slice.count + 2,
            endFloor: slice.endMesId + 1,
        });
    } catch (error) {
        return responseFailure(slice, 'structure', onError, error);
    }

    onProgress?.({ stage: 'merge' });
    let mergeResult;
    try {
        const previous = readSummaryMemory();
        const maintenance = (previous.storySummary.summaryHistory || []).flatMap(batch => batch.maintenance || [])
            .filter(receipt => !initialReceipts.has(receipt.id)).flatMap(receipt => receipt.operations);
        const next = structuredClone(previous);
        const draft = next.storySummary;
        // Allocate IDs, resolve links and build the inverse against one published base.
        parsed.events = rebaseGeneratedEvents(parsed.events, draft.json?.events || [], maintenance, draft);
        mergeResult = mergeNewData(draft.json || {}, parsed, slice.endMesId, { returnMeta: true, store: draft });
        draft.lastSummarizedMesId = slice.endMesId;
        draft.json = mergeResult.json;
        delete draft.pendingImportBoundary;
        draft.updatedAt = Date.now();
        addSummarySnapshot(draft, lastSummarized, slice.endMesId, mergeResult.undo, memoryPolicy(filterRules));

        onProgress?.({ stage: 'saving' });
        await commitSummaryMemory(targetChatId, next, { previous, validate: () => {
            const latest = buildIncrementalSlice(slice.endMesId, lastSummarized, maxPerRun, delayFloors, filterRules, slice.sourceFloors);
            if (isSummaryRunInactive(signal, targetChatId, targetIdentity) || latest.endMesId !== slice.endMesId || latest.text !== slice.text) {
                throw Object.assign(new Error('metadata_draft_conflict'), { code: 'metadata_draft_conflict' });
            }
        } });
    } catch (error) {
        xbLog.error(MODULE_ID, '总结合并或保存失败', error);
        onError?.(memorySaveError(error));
        return { success: false, error };
    }

    onProgress?.({ stage: 'followup' });
    xbLog.info(MODULE_ID, `总结完成，已更新至 ${slice.endMesId + 1} 楼`);
    if (!signal?.aborted && getChatIdentity(getContext()) === targetIdentity) {
        notifySummaryCommitted({ chatId: targetChatId, identity: targetIdentity, start: slice.endMesId - slice.count + 1, cutoff: slice.endMesId });
    }

    if (parsed.factUpdates?.length) {
        xbLog.info(MODULE_ID, `Facts 更新: ${parsed.factUpdates.length} 条`);
    }

    const merged = mergeResult.json;
    const newEventIds = (parsed.events || []).map(e => e.id);
    const result = {
        success: true,
        committed: true,
        merged,
        endMesId: slice.endMesId,
        newEventIds,
        aliasChanged: !!mergeResult.aliasChanged,
    };
    onStatus?.(`总结已保存至 ${slice.endMesId + 1} 楼，正在更新检索数据…`);

    try {
        await onComplete?.({
            merged,
            store,
            targetChatId,
            signal,
            endMesId: slice.endMesId,
            newEventIds,
            aliasChanged: !!mergeResult.aliasChanged,
            factStats: { updated: parsed.factUpdates?.length || 0 },
        });
    } catch (error) {
        if (isSummaryGenerationCancelledError(error) || isSummaryRunInactive(signal, targetChatId, targetIdentity)) {
            return cancelledResult(onStatus, true);
        }
        xbLog.warn(MODULE_ID, '总结已提交，但收尾任务失败', error);
        onError?.(SUMMARY_FEEDBACK_COPY.summaryFollowupFailed(summaryFailureReason(error)));
        return { ...result, followupError: error };
    }

    if (isSummaryRunInactive(signal, targetChatId, targetIdentity)) {
        return cancelledResult(onStatus, true);
    }

    onStatus?.(`总结完成，已保存至 ${slice.endMesId + 1} 楼`);
    if (config.trigger?.notifyOnComplete) {
        window.toastr?.success(SUMMARY_FEEDBACK_COPY.summaryCompleted(slice.endMesId + 1, newEventIds.length));
    }
    return result;
}
