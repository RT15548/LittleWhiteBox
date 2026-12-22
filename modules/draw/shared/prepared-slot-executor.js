import { PreviewStatus, DRAW_SLOT_COPY, DRAW_SLOT_ERRORS } from './image-record.js';
import { isPendingJobLeaseLost } from './recoverable-image-jobs.js';
import { deliverPreparedImage } from './prepared-image-delivery.js';
import { runPreparedImageBatches } from './prepared-image-batches.js';
import { discardPendingImageSlot } from './pending-image-jobs.js';
import { ImageRequestOutcome } from './image-request-outcome.js';
import { observeBackgroundTask } from '../../../shared/common/async-errors.js';


// Both prepared scene plans and shorthand tags use this lifecycle. The host owns
// placement; providers own transport; neither may acknowledge an unstored image.
export async function executePreparedSlots({ items, backend, existingSlots, store, remove, select, commit,
    run, prepareItem, resolveTarget, render, activity, signal, classifyError, onStateChange,
    nativeMessage = false, onPrepared, clearSelection, afterDelivered, manual = false,
    onRenderError = error => console.error(DRAW_SLOT_COPY.renderFailed, error) }) {
    const results = new Map();
    const deliveryErrors = new Set();
    let committed = false;
    let uncertain = false;
    const started = new Set();
    const setActivity = (item, index, phase) => activity(item.slotId, { index, total: items.length,
        phase, label: DRAW_SLOT_COPY[phase], discard: () => { item.discarded = true; } });
    // 准备、开始、交付会连续触发多次刷新；同一轮事件里合并成一次，避免批量出图时反复整层重渲染。
    const pendingRefresh = new Set();
    let refreshScheduled = null;
    const refresh = async (slotIds = items.map(item => item.slotId)) => {
        try { await render(slotIds); } catch (error) { onRenderError(error); }
    };
    const scheduleRefresh = (slotIds = items.map(item => item.slotId)) => {
        for (const slotId of slotIds) pendingRefresh.add(slotId);
        refreshScheduled ??= Promise.resolve().then(() => {
            const ids = [...pendingRefresh];
            pendingRefresh.clear();
            refreshScheduled = null;
            return refresh(ids);
        });
        return refreshScheduled;
    };
    const refreshAfterWrite = slotIds => {
        const repaint = scheduleRefresh(slotIds);
        if (backend) return repaint;
        observeBackgroundTask(repaint, { source: import.meta.url, operation: 'refreshPreparedSlots' });
    };
    const commitOnce = async () => {
        if (committed) return true;
        signal?.throwIfAborted();
        try {
            if (await commit() === false) throw new Error(DRAW_SLOT_COPY.sourceChanged);
            committed = true;
        } catch (error) {
            committed = error?.placementsCommitted === true;
            uncertain = error?.uncertain === true;
            throw error;
        }
        if (backend && !nativeMessage) await scheduleRefresh();
        return true;
    };
    const deliver = async (index, patch, guard = async () => {}, commitDelivery) => {
        const item = items[index];
        const delivered = await deliverPreparedImage({
            guard, commitDelivery, retainWithoutSlot: item.delivery?.retainWithoutSlot,
            isDiscarded: record => item.discarded || record?.items?.some(entry => entry.imgId === item.imgId && entry.discarded),
            resolveTarget: () => resolveTarget(item.slotId),
            persist: target => store({ ...item, ...patch, messageId: target?.messageId ?? item.messageId }),
            remove: () => remove(item.imgId),
            clearSelection: () => clearSelection?.(item.slotId),
            select: () => select(item.slotId, item.imgId),
        });
        if (!delivered) {
            results.set(index, { index, slotId: item.slotId, imgId: item.imgId, success: false, discarded: true });
            activity(item.slotId, null);
            return;
        }
        results.set(index, { index, slotId: item.slotId, imgId: item.imgId, tags: item.tags,
            success: patch.status === PreviewStatus.SUCCESS, status: patch.status });
        activity(item.slotId, null);
        // 图片已落库并选中：交给“自动保存”等后续处理，不等待它，也不让它的失败影响本批。
        if (patch.status === PreviewStatus.SUCCESS) observeBackgroundTask(afterDelivered?.(item), { source: import.meta.url, operation: "afterDelivered" });
        await refreshAfterWrite([item.slotId]);
    };
    const fail = async (index, error, guard, commitDelivery) => {
        if (results.has(index) || deliveryErrors.has(index)) return;
        const kind = signal?.aborted ? DRAW_SLOT_ERRORS.interrupted : classifyError(error);
        const unknown = error?.imageRequestOutcome === ImageRequestOutcome.UNKNOWN || !backend && started.has(index)
            && ![ImageRequestOutcome.NOT_SUBMITTED, ImageRequestOutcome.REJECTED].includes(error?.imageRequestOutcome);
        // 结果拿不准时状态记 UNKNOWN；给用户看的只是实际原因（超时、服务不可用……）。
        const problem = unknown && !error?.message ? DRAW_SLOT_ERRORS.unknown : kind;
        await deliver(index, { status: unknown ? PreviewStatus.UNKNOWN : PreviewStatus.FAILED,
            errorType: problem.label, errorMessage: error?.message || problem.desc }, guard, commitDelivery);
    };
    try {
        // Manual planning shares persistence cleanup but never enters transport.
        if (manual) {
            for (const item of items) await store({ ...item, status: PreviewStatus.UNGENERATED });
            await commitOnce();
            return { success: 0, total: items.length, manual: true, results: [] };
        }
        // 每个图位都要先落一条“待生成”记录；它们互不依赖，串行写只是白等 IndexedDB 往返。
        await Promise.all(items.map((item, index) => {
            setActivity(item, index, 'preparing');
            return store({ ...item, status: PreviewStatus.PENDING });
        }));
        if (!backend || nativeMessage) await commitOnce();
        onPrepared?.();
        if (nativeMessage) observeBackgroundTask(scheduleRefresh(), { source: import.meta.url, operation: "executePreparedSlots" });
        else await refreshAfterWrite();
        const prepared = new Map();
        const available = item => !item.discarded && Boolean(resolveTarget(item.slotId));
        const discard = index => {
            items[index].discarded = true;
            return deliver(index, {});
        };
        if (prepareItem) {
            // The host has its placements. Online planning can now take its
            // time; a failed or withdrawn slot never enters the paid batch.
            for (const [index, item] of items.entries()) {
                signal?.throwIfAborted();
                if (!available(item)) { await discard(index); continue; }
                try { prepared.set(index, await prepareItem(index, item)); }
                catch (error) {
                    signal?.throwIfAborted();
                    if (available(item)) await fail(index, error);
                    else await discard(index);
                }
            }
        }
        for (const index of prepareItem ? prepared.keys() : items.keys()) setActivity(items[index], index, 'queued');
        onStateChange?.('gen', { current: 0, total: items.length });
        const submit = (indices, isCreateCurrent) => run({
            signal,
            ...(prepareItem ? { preparedItems: indices.map(index => prepared.get(index)) } : {}),
            // Called by the real provider queue immediately before transport.
            // Queued/unsubmitted inputs remain distinct from possibly billed ones.
            onItemStarting: async ({ index }) => {
                index = indices[index];
                if (items[index].discarded) { await deliver(index, {}); return false; }
                try {
                    await store({ ...items[index], status: PreviewStatus.UNKNOWN,
                        errorType: DRAW_SLOT_ERRORS.unknown.label, errorMessage: DRAW_SLOT_ERRORS.unknown.desc });
                } catch (cause) {
                    const error = new Error(DRAW_SLOT_COPY.storageFailed, { cause });
                    error.localStorageFailure = true;
                    throw error;
                }
                started.add(index);
                if (items[index].discarded) { await deliver(index, {}); return false; }
                setActivity(items[index], index, 'generating');
                observeBackgroundTask(scheduleRefresh([items[index].slotId]), { source: import.meta.url, operation: "onItemStarting" });
                return true;
            },
            recoverable: {
                isCreateCurrent,
                plan: {
                    delivery: { ...items[0].delivery, preserveSlotsOnCancel: true },
                    gallery: { chatId: items[0].chatId, messageId: String(items[0].messageId),
                        characterName: items[0].characterName },
                    items: indices.map((sourceIndex, index) => {
                        const item = items[sourceIndex];
                        return { index, slotId: item.slotId, imgId: item.imgId, discarded: item.discarded,
                        previewMetadata: { tags: item.tags, title: item.title, positive: item.positive, postPrompt: item.postPrompt, presetId: item.presetId,
                            ...(item.easterEgg === true ? { easterEgg: true } : {}),
                            orientation: item.orientation ?? null, providerMetadata: item.providerMetadata,
                            characterPrompts: item.characterPrompts, negativePrompt: item.negativePrompt,
                            vibeNames: item.vibeNames || '',
                            continuityChars: Array.isArray(item.continuityChars) ? item.continuityChars : null } };
                    }),
                },
                commitPlacements: async () => {
                    // Deletion may precede journal creation while this batch waits
                    // in the request queue. Carry it into that newly created record.
                    for (const index of indices) if (items[index].discarded) await discardPendingImageSlot(items[index].slotId);
                    return commitOnce();
                },
                settlePlacements: async ({ error, deliverItem } = {}) => {
                    if (error && committed) for (const [index, sourceIndex] of indices.entries()) {
                        await deliverItem(index, ({ guard, commitDelivery }) => fail(sourceIndex, error, guard, commitDelivery));
                    }
                },
                resolveSettlement: ({ error } = {}) => error
                    ? { mode: 'fail', errorType: classifyError(error) } : { mode: 'complete' },
                afterForget: () => scheduleRefresh(),
            },
            onStateChange: (state, data) => {
                const changedSlots = [];
                for (const index of indices) {
                    const item = items[index];
                    const generating = backend
                        ? state === 'delivering' || state === 'progress' && indices[data.current - 1] === index
                        : started.has(index);
                    if (!results.has(index)) {
                        setActivity(item, index, generating ? 'generating' : 'queued');
                        changedSlots.push(item.slotId);
                    }
                }
                onStateChange?.(state, prepareItem ? { ...data, total: items.length,
                    ...(data.current ? { current: indices[data.current - 1] + 1 } : {}),
                    ...(data.nextIndex ? { nextIndex: indices[data.nextIndex - 1] + 1 } : {}),
                } : data);
                observeBackgroundTask(scheduleRefresh(changedSlots), { source: import.meta.url, operation: "onStateChange" });
            },
            onItemReady: async ({ index, base64, guard, commitDelivery }) => {
                index = indices[index];
                if (!base64) throw new Error(DRAW_SLOT_COPY.emptyResult);
                try {
                    await deliver(index, { base64, status: PreviewStatus.SUCCESS, errorType: null, errorMessage: null }, guard, commitDelivery);
                } catch (error) {
                    deliveryErrors.add(index);
                    if (backend) { error.preserveBackendResult = true; throw error; }
                    throw new Error(DRAW_SLOT_COPY.storageFailed, { cause: error });
                }
            },
            onItemSettled: async ({ index, state, error, guard, commitDelivery }) => {
                if (state !== 'ready' && state !== 'consumed') await fail(indices[index], error, guard, commitDelivery);
            },
        });
        if (prepareItem) {
            await runPreparedImageBatches({ pending: new Set(prepared.keys()), items, available, discard, fail, signal, submit });
        } else if (items.length) await submit([...items.keys()]);
        if (deliveryErrors.size) throw new Error(DRAW_SLOT_COPY.storageFailed);
        for (const index of items.keys()) {
            if (!results.has(index)) await fail(index, new Error(DRAW_SLOT_COPY.emptyResult));
        }
        const output = { success: [...results.values()].filter(item => item.success).length,
            unknown: [...results.values()].filter(item => item.status === PreviewStatus.UNKNOWN).length,
            total: items.length, results: [...results.values()], aborted: signal?.aborted === true };
        onStateChange?.('success', output);
        return output;
    } catch (error) {
        if (!backend && !committed && uncertain) {
            // Chat persistence is uncertain, but image submission is not: the
            // local transport has not run. Retain the input as a failed attempt,
            // not as a backend job waiting for a recovery worker that cannot exist.
            const problem = DRAW_SLOT_ERRORS.placement;
            const failure = new Error(problem.desc, { cause: error });
            failure.code = problem.code;
            for (const item of items) await store({ ...item, status: PreviewStatus.FAILED,
                errorType: problem.label, errorMessage: problem.desc });
            throw failure;
        }
        // 逐张重画在预检前已经确认了原图位。整批尚未提交时只撤掉本次占位，保留原图选择和聊天引用。
        const unsubmittedRedraw = existingSlots && !backend && !started.size && !results.size
            && error?.imageRequestOutcome === ImageRequestOutcome.NOT_SUBMITTED;
        if ((!committed && !uncertain) || unsubmittedRedraw) {
            for (const item of items) await remove(item.imgId);
        } else if (committed && !error?.detached && !isPendingJobLeaseLost(error)
            && !error?.preserveBackendResult) {
            for (const index of items.keys()) await fail(index, error);
        }
        throw error;
    } finally {
        for (const item of items) activity(item.slotId, null);
        if (committed || uncertain) await refreshAfterWrite();
    }
}
