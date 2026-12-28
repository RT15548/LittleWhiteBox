import { commitSummaryMemory, getMemoryCommitState, assertMemoryWritable, waitForMemoryCommit, getPublishedSummaryMemory } from '../data/memory-commit.js';
import { MetadataConfirmationError } from '../data/metadata-confirmation.js';
import { deleteStateVectorsByIds } from '../vector/storage/state-store.js';
import { deleteEventVectorsByIds } from '../vector/storage/chunk-store.js';
import { clearRecallRuntime } from '../vector/runtime/runtime.js';
import { runVectorWriteTask, VECTOR_WRITE_SCOPES, cancelEmbeddingWriteTasks } from '../vector/runtime/maintenance-coordinator.js';
import { createMemorySession } from './session.js';
import { commitMemorySession, publishedMaintenanceCommit } from './commit.js';
import { createSharedMemoryAgent, runMemoryAgent, memoryRunId } from './runner.js';
import { repairMaintenanceIndexes } from './indexes.js';
import { requireMemory, retiredMaintenanceTarget } from './errors.js';
import { memoryRunError } from './run-feedback.js';

export function hasMaintenanceBoundary(current) {
    const history = current.store?.summaryHistory;
    return !current.store?.summaryInvalid && Number.isInteger(current.cutoff) && current.cutoff >= 0
        && Array.isArray(history) && history.at(-1)?.endMesId === current.cutoff;
}

export function canMaintainMemory(current, enabled, commitState) {
    return enabled && hasMaintenanceBoundary(current) && commitState !== 'unconfirmed';
}

/** The host task owns the draft and final save, independently of the iframe. */
export async function executeMemoryTask(task, {
    read, enabled, automaticEnabled, filterRules: currentFilterRules, summaryStyle, invalidateRecall, refreshSummary, waitForReload, isReloading, isReloadedStore,
    signal, phase = () => {}, mode = 'auto', question, history, shortcut, readMaintenance, graphWriter,
    onCall, onStream, onContext, onProgress, onUsage,
}) {
    const identity = task.identity ?? read().identity;
    const assertIdentity = () => {
        const current = read();
        requireMemory(current.chatId === task.chatId && current.identity === identity, 'conflict');
        return current;
    };
    let owner = null, session = null;
    const readTask = (final = false) => {
        requireMemory(!retiredMaintenanceTarget(signal), 'cancelled');
        if (!final) requireMemory(enabled(), 'no_boundary');
        const current = assertIdentity();
        if (owner && current.store !== owner) {
            requireMemory(isReloadedStore?.(current.store) && session?.ownsHistory(current), 'conflict');
            owner = current.store;
        }
        requireMemory(!current.store?.summaryInvalid, 'invalid_history');
        requireMemory(current.json && typeof current.json === 'object', 'no_boundary');
        requireMemory(Number.isInteger(current.cutoff) && current.cutoff >= 0, 'no_boundary');
        requireMemory(current.cutoff >= task.cutoff, 'conflict');
        const batches = current.store.summaryHistory;
        requireMemory(Array.isArray(batches) && batches.some(entry => entry.endMesId === task.cutoff)
            && batches.at(-1)?.endMesId === current.cutoff, 'invalid_history');
        return current;
    };
    const waitForStableChat = async (recover = false) => {
        do {
            await waitForReload?.(signal);
            requireMemory(!signal?.aborted, 'cancelled');
            if (recover || getMemoryCommitState() === 'saving') await waitForMemoryCommit(signal, { recover });
        } while (isReloading?.() || getMemoryCommitState() === 'saving');
    };
    const startAutomatic = async () => {
        await waitForStableChat(true);
        if (!automaticEnabled()) return null;
        assertMemoryWritable(task.chatId);
        return readTask();
    };
    // Reads during recovery use confirmed memory, not the installed but unconfirmed save.
    const readCurrent = async () => {
        await waitForStableChat();
        const current = readTask();
        const published = getPublishedSummaryMemory();
        return { ...current, store: published.storySummary, json: published.storySummary.json,
            atoms: published.stateAtoms, l0Index: published.l0Index, cutoff: published.storySummary.lastSummarizedMesId };
    };
    let current;
    if (mode === 'chat') {
        current = assertIdentity();
        if (hasMaintenanceBoundary(current) && enabled() && getMemoryCommitState() === 'saving') {
            await waitForStableChat();
            current = assertIdentity();
        }
        // A queued question acquires its actual boundary only when it starts.
        // The scheduler uses that same boundary to retire deleted targets.
        task.start = 0;
        task.cutoff = current.cutoff;
    } else {
        // readTask verifies the original batch still exists. A later batch
        // can already be queued by the time the preceding save settles.
        current = await startAutomatic();
        if (!current) return { status: 'cancelled', code: 'maintenance_disabled' };
    }
    const canMaintain = canMaintainMemory(current, enabled(), getMemoryCommitState());
    if (shortcut) requireMemory(canMaintain, getMemoryCommitState() === 'unconfirmed' ? 'metadata_unconfirmed' : 'no_boundary');
    const batch = canMaintain ? current.store.summaryHistory.find(entry => entry.endMesId === task.cutoff) : null;
    session = canMaintain ? createMemorySession({ ...current, ...task,
        filterRules: batch?.policy ? batch.policy.filterRules : currentFilterRules() }) : null;
    owner = current.store;
    if (mode === 'auto') {
        requireMemory(session, 'no_boundary');
        const ranges = session.task();
        if (!ranges.pending.length) return { status: 'completed', ranges };
    }
    let index = { status: 'ready' }, latest = null, prepared = null, saveError = null;
    async function publishResult(committed, runId) {
        if (latest === committed) return committed;
        latest = committed;
        try {
            if (read().identity === identity) { invalidateRecall(); refreshSummary(committed.impact); }
            if (signal?.aborted || read().identity !== identity) {
                index = { status: 'pending', code: 'cancelled' };
                return committed;
            }
            if (committed.impact.summary || committed.impact.atomIds.length) {
                phase('indexing', { runId, saved: committed.receipts.flatMap(receipt => receipt.operations).length });
                try {
                    index = await repairMaintenanceIndexes(task.chatId, committed.impact,
                        { signal, operationId: `memory-maintenance-index:${runId}` });
                } catch (error) { index = { status: 'pending', code: error.code || 'index_failed' }; }
            }
            return committed;
        } catch (error) {
            if (committed.impact.summary || committed.impact.atomIds.length) index = { status: 'pending', code: 'index_failed' };
            throw Object.assign(error, { code: 'memory_refresh_failed', confirmed: true, commitResult: committed });
        }
    }
    const ports = {
        read: () => {
            requireMemory(!isReloading?.(), 'reload_pending');
            return readTask(true);
        },
        async commit(next, previous, impact, validate) {
            phase('saving');
            return commitSummaryMemory(task.chatId, next, { previous, validate, invalidate: async () => {
                if (!impact.summary && !impact.atomIds.length) return;
                if (impact.eventIds.length || impact.atomIds.length) cancelEmbeddingWriteTasks('Memory records edited');
                invalidateRecall();
                if (impact.eventIds.length) await deleteEventVectorsByIds(task.chatId, impact.eventIds);
                if (impact.atomIds.length) await deleteStateVectorsByIds(task.chatId, impact.atomIds);
                await clearRecallRuntime(task.chatId);
            } });
        },
    };
    // Never hold the writer while waiting for a reload. CHAT_CHANGED can
    // itself need this queue before the host releases its reload mutex.
    const submit = async edit => {
        const retry = Symbol('wait outside writer');
        for (;;) {
            if (!signal?.aborted) await waitForStableChat(true);
            const result = await runVectorWriteTask({ chatId: task.chatId, kind: 'memory-maintenance-commit', scope: VECTOR_WRITE_SCOPES.CONSISTENCY }, async () => {
                requireMemory(!retiredMaintenanceTarget(signal), 'cancelled');
                if (isReloading?.() || getMemoryCommitState() === 'saving') {
                    requireMemory(!signal?.aborted, 'cancelled');
                    return retry;
                }
                const writingTo = readTask(true).store;
                try {
                    return await commitMemorySession(session, edit, ports);
                } catch (error) {
                    if (!signal?.aborted && !error.uncertain && (error.code === 'reload_pending'
                        || error.code === 'metadata_draft_conflict' && (isReloading?.()
                            || writingTo !== read().store && isReloadedStore?.(read().store)))) return retry;
                    throw error;
                }
            });
            if (result !== retry) return result;
        }
    };
    const save = async edit => {
        try {
            const committed = await submit(edit);
            requireMemory(committed, 'cancelled');
            prepared = committed;
            saveError = null;
            return publishResult(committed, edit.runId);
        } catch (error) {
            saveError = error;
            prepared = error.commitResult || null;
            throw error;
        }
    };
    const applyConfirmationProof = () => {
        if (saveError?.confirmation?.state === 'not_saved') saveError = new MetadataConfirmationError('metadata_not_saved', false, saveError);
    };
    const recover = async edit => {
        assertIdentity();
        applyConfirmationProof();
        requireMemory(saveError, 'save_unavailable');
        const assertConfirmed = condition => {
            if (condition) return;
            saveError.uncertain = true;
            throw saveError;
        };
        if (edit.action === 'retry') {
            requireMemory(!saveError.uncertain, 'save_retry_unconfirmed');
            return { ...await save(edit), state: 'confirmed' };
        }
        if (!saveError.uncertain) return { state: 'not_saved', error: memoryRunError(saveError, agent.config) };
        phase('saving', { runId: edit.runId, action: 'checking_save', saved: session.savedCount, staged: session.stagedCount });
        try { await waitForMemoryCommit(signal); }
        catch (error) {
            if (error.code !== 'metadata_not_saved') error.uncertain = true;
            error.confirmation ||= saveError.confirmation;
            saveError = error;
            applyConfirmationProof();
            throw saveError;
        }
        applyConfirmationProof();
        if (!saveError.uncertain) return { state: 'not_saved', error: memoryRunError(saveError, agent.config) };
        assertIdentity();
        assertConfirmed(getMemoryCommitState() !== 'unconfirmed');
        const published = getPublishedSummaryMemory();
        const ids = new Set((published.storySummary.summaryHistory || []).flatMap(batch => (batch.maintenance || []).map(receipt => receipt.id)));
        assertConfirmed(prepared && prepared.receipts.every(receipt => ids.has(receipt.id)));
        prepared = publishedMaintenanceCommit(prepared, published);
        saveError = null;
        return { ...await publishResult(prepared, edit.runId), state: 'confirmed' };
    };
    const runId = memoryRunId();
    let agent;
    try { agent = await createSharedMemoryAgent(); }
    catch (error) {
        if (mode === 'auto' && session && !signal?.aborted) {
            session.conclude({ status: 'failed', code: error.code || 'agent_failed', error: { ...memoryRunError(error), stage: 'setup' } });
            await save({ runId, calls: [], mode });
        }
        throw error;
    }
    await waitForReload?.(signal);
    assertIdentity();
    if (mode === 'auto' && !automaticEnabled()) return { status: 'cancelled', code: 'maintenance_disabled' };
    const saveGraphChoices = mode === 'chat' && graphWriter?.();
    const result = await runMemoryAgent(session, { ...agent, signal, mode, question, history, runId, review: shortcut?.review,
        summaryStyle: summaryStyle(),
        setGraphVisibility: saveGraphChoices && (changes => saveGraphChoices(identity, changes, signal)),
        readMaintenance: async args => {
            assertIdentity();
            let saveState;
            // A later diagnostic-only question has no draft of its own, but can
            // still inspect the original owner's pending save rather than merely
            // repeating the cached unconfirmed flag.
            if (!saveError && getMemoryCommitState() === 'unconfirmed') {
                try { await waitForMemoryCommit(signal); saveState = { state: 'confirmed' }; }
                catch (error) { saveState = { state: error.code === 'metadata_not_saved' && !error.uncertain ? 'not_saved' : 'unknown', error: memoryRunError(error, agent.config) }; }
                assertIdentity();
            }
            return { ...await readMaintenance(args), ...(saveState ? { saveState } : {}) };
        },
        readCurrent, onCall, onStream, onContext, onUsage,
        onProgress: progress => { phase('running', progress); onProgress?.(progress); },
        onFinish: save, onRecover: recover,
    });
    return { ...latest, ...result, index };
}
