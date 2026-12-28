import { getContext } from '../data/memory-context.js';
import { getSummaryStore } from '../data/store.js';
import { getMemoryCommitState, getPublishedSummaryMemory } from '../data/memory-commit.js';
import { getSummaryPanelConfig } from '../data/config.js';
import { getStateAtoms, getL0Index } from '../vector/storage/state-store.js';
import { getChatIdentity } from '../data/chat-identity.js';
import { createMemoryScheduler } from './scheduler.js';
import { projectMaintenanceReceipts, maintenanceHistoryImpact } from './history.js';
import { registerMemoryMaintenance } from './notification.js';
import { inspectMaintenanceIndexes } from './indexes.js';
import { classifyVectorRecoveryFailure } from '../vector/integrity-recovery.js';
import { presentMaintenanceReceipt } from './presentation.js';
import { readMaintenanceSource } from './source-view.js';
import { maintenanceRanges, maintenanceTask } from './ranges.js';
import { executeMemoryTask, canMaintainMemory } from './execution.js';
import { readMaintenanceDiagnostics, createMaintenanceStatusReader } from './diagnostics.js';
import { createMemoryChatController } from './chat-controller.js';

export function createMemoryMaintenanceHost({ isEnabled, invalidateRecall, refreshSummary, changed, readSummaryDiagnostics, prepareInput, waitForReload, isReloading, hasGraphPeople, saveGraphChoices, chatChanged = () => {} }) {
    let unregister = null, chat = null, executing = 0, refreshAfterRun = false, publishedRevision = 0;
    let reloadedStore = null;
    const readStatus = createMaintenanceStatusReader();
    const enabled = () => isEnabled() && getSummaryPanelConfig().memoryMaintenanceEnabled;
    const summaryStyle = () => getSummaryPanelConfig().prompts.summaryStyle;
    const graphWriter = () => isEnabled() && getMemoryCommitState() !== 'unconfirmed'
        && hasGraphPeople?.(getPublishedSummaryMemory().storySummary) ? saveGraphChoices : null;
    const read = () => {
        const context = getContext();
        const store = getSummaryStore();
        return { identity: getChatIdentity(context), chatId: context.chatId, chat: context.chat, store, json: store?.json,
            cutoff: store?.lastSummarizedMesId, atoms: getStateAtoms(), l0Index: getL0Index() };
    };
    const execute = async (task, options) => {
        executing++;
        try {
            await waitForReload?.(options.signal);
            if (isEnabled()) await prepareInput?.(options.signal);
            return await executeMemoryTask(task, {
                read, enabled: isEnabled, automaticEnabled: enabled,
                filterRules: () => getSummaryPanelConfig().textFilterRules,
                summaryStyle, waitForReload, isReloading, isReloadedStore: store => store === reloadedStore,
                invalidateRecall, refreshSummary, readMaintenance: diagnostics, graphWriter, ...options,
            });
        } finally {
            executing--;
            reloadedStore = null;
            if (task.identity === getChatIdentity(getContext())) refreshAfterRun = true;
        }
    };
    const scheduler = createMemoryScheduler({ enabled,
        changed: notifyState,
        run: (task, signal, phase) => execute(task, { signal, phase }),
    });
    function publishedState() {
        getSummaryStore();
        const store = getPublishedSummaryMemory().storySummary, commitState = getMemoryCommitState();
        const state = scheduler.snapshot(getContext().chatId, getChatIdentity(getContext()));
        if (state.status === 'unconfirmed' && !['saving', 'unconfirmed'].includes(commitState)) {
            // Another reader can settle the same transaction after this run ended.
            const receipt = store.summaryHistory?.flatMap(batch => batch.maintenance || []).find(item =>
                state.receiptId ? item.id === state.receiptId : state.progress?.runId && item.runId === state.progress.runId && item.outcome);
            return { store, commitState, enabled: enabled(), state: receipt?.outcome || { status: 'idle' } };
        }
        return { store, state, commitState, enabled: enabled() };
    }
    function maintenanceState(status) {
        const state = status.automatic;
        if (status.persistence === 'unconfirmed') state.status = 'unconfirmed';
        else if (!status.historyValid) state.status = 'history_invalid';
        state.finishing = !status.automaticEnabled && ['running', 'saving', 'indexing'].includes(state.status);
        state.canResume = status.automaticEnabled && status.persistence !== 'saving' && !!status.ranges?.pending.length
            && !['running', 'queued', 'saving', 'indexing', 'unconfirmed'].includes(state.status);
        return state;
    }
    function publishProgress(status) {
        changed({ stateOnly: true, chatId: getContext().chatId, state: maintenanceState(status), ranges: status.ranges });
    }
    function notifyState() {
        const status = readStatus(publishedState());
        if (!publishedRevision) publishedRevision = status.revision;
        if (!executing && (refreshAfterRun || publishedRevision !== status.revision)) {
            refreshAfterRun = false;
            publishedRevision = status.revision;
            changed();
        } else publishProgress(status);
        if (chat) chatChanged(chat.liveSnapshot());
    }
    function diagnostics(args) {
        return { ...readMaintenanceDiagnostics(publishedState(), args), summaryGeneration: readSummaryDiagnostics(args) };
    }
    chat = createMemoryChatController({
        identity: () => getChatIdentity(getContext()), chatId: () => getContext().chatId,
        scheduler, execute, summaryStyle, status: () => {
            const current = publishedState();
            const canMaintain = canMaintainMemory({ store: current.store, cutoff: current.store?.lastSummarizedMesId },
                isEnabled(), current.commitState);
            return { ...readStatus(current), canMaintain };
        },
        previewAccess: () => {
            const current = read();
            const task = canMaintainMemory(current, isEnabled(), getMemoryCommitState())
                ? maintenanceTask(current.store.summaryHistory, current.cutoff) : null;
            return { task, graphAvailable: !!graphWriter() };
        },
        changed: () => { if (chat) chatChanged(chat.liveSnapshot()); },
    });
    return {
        chat,
        start() {
            if (!unregister) unregister = registerMemoryMaintenance(batch => {
                if (batch.identity === getChatIdentity(getContext())) scheduler.submitted(batch);
            });
        },
        stop() { scheduler.cancel('summary_disabled'); chat.reset({ preview: false }); unregister?.(); unregister = null; },
        reset() {
            reloadedStore = null;
            const stopped = scheduler.cancel('chat_changed');
            chat.reset();
            return stopped;
        },
        reload() {
            if (executing) reloadedStore = read().store;
            notifyState();
        },
        deleted: floor => scheduler.retireFrom(getContext().chatId, getChatIdentity(getContext()), floor, 'floors_deleted'),
        rolledBack: cutoff => scheduler.retireFrom(getContext().chatId, getChatIdentity(getContext()), cutoff + 1, 'source_rollback'),
        cancel: code => scheduler.cancel(code),
        settingsChanged: () => scheduler.settingsChanged(),
        // Late extraction changes saved ranges, never the run queue.
        refreshProgress: () => publishProgress(readStatus(publishedState())),
        resume(chatId) {
            const current = read();
            if (!chatId || current.chatId !== chatId) return false;
            const status = readStatus(publishedState());
            if (!maintenanceState(status).canResume || !canMaintainMemory(current, enabled(), status.persistence)) return false;
            scheduler.submitted({ chatId, identity: current.identity, start: status.ranges.pending[0].from - 1, cutoff: current.cutoff });
            return true;
        },
        async results(offset = 0) {
            const chatId = getContext().chatId, owner = getChatIdentity(getContext());
            getSummaryStore();
            const inspected = getPublishedSummaryMemory();
            const impact = maintenanceHistoryImpact(inspected.storySummary);
            let index;
            try {
                const inspection = await inspectMaintenanceIndexes(chatId, impact);
                index = { status: inspection.status, count: inspection.events.length + inspection.atoms.length,
                    ...(inspection.failure ? { failure: inspection.failure } : {}) };
            } catch (cause) {
                const error = typeof cause?.code === 'string' && cause.code ? cause
                    : Object.assign(new Error('Maintenance index inspection failed', { cause }), { code: 'index_read_failed' });
                index = { status: 'pending', code: error.code, failure: classifyVectorRecoveryFailure({ error }) };
            }
            // A replacement can finish while index inspection is awaiting storage.
            // Project the page and progress together, never an old page with new counts.
            const status = owner === getChatIdentity(getContext()) ? readStatus(publishedState()) : null;
            const published = status ? getPublishedSummaryMemory() : inspected;
            const store = published.storySummary;
            if (store.summaryHistory !== inspected.storySummary.summaryHistory) index = undefined;
            const page = projectMaintenanceReceipts(store, Math.max(0, Number(offset) || 0));
            page.items = page.items.map(receipt => presentMaintenanceReceipt(receipt, { json: store.json || {}, atoms: published.stateAtoms }));
            const state = status ? maintenanceState(status) : scheduler.snapshot(chatId, owner);
            if (['running', 'saving', 'indexing'].includes(state.status)) {
                for (const receipt of page.items) if (receipt.runId === state.progress?.runId) receipt.outcome = { status: state.status };
            }
            if (state.status === 'unconfirmed') page.items = page.items.filter(receipt => !receipt.receiptIds.includes(state.receiptId));
            return { ...page, state, index, chatId, ranges: status ? status.ranges : maintenanceRanges(store.summaryHistory || [], store.lastSummarizedMesId ?? -1) };
        },
        source(request) {
            const context = getContext();
            return readMaintenanceSource({ chatId: context.chatId, chat: context.chat,
                store: getPublishedSummaryMemory().storySummary }, request);
        },
    };
}
