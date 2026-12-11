import { rollbackSummaryIfNeeded } from './store.js';
import { acknowledgeSourceOperations, commitSummaryMemory, getMemoryCommitState, getPublishedSummaryMemory, hasSavedSourceBatch, hasSavedSourceOperation, retireSummaryMemorySources, waitForMemoryCommit } from './memory-commit.js';
import { applySourceOperations, didApplySourceOperations, acknowledgeEmptySuffixes, hasOwnerCache } from '../vector/storage/source-operation.js';
import { removesSuffix } from './source-operation.js';
import { savedChatReader, METADATA_CONFIRMATION_TIMEOUT_MS } from './metadata-confirmation.js';
import { getRequestHeaders } from '../../../../../../../script.js';
import { runWithAbortDeadline } from '../../../shared/common/abort-utils.js';
import { confirmSavedDeletion } from './empty-delete-confirmation.js';

const emptySuffixes = new WeakSet();

export async function savedChatIsEmpty(context) {
    const rows = await runWithAbortDeadline(savedChatReader(context, getRequestHeaders), { timeoutMs: METADATA_CONFIRMATION_TIMEOUT_MS });
    return rows.length === 1 && (!context.chatMetadata?.integrity || rows[0].chat_metadata.integrity === context.chatMetadata.integrity);
}

export async function confirmEmptyDeletion(tracker, context, current, signal) {
    const owns = tracker.emptyCandidate(context);
    if (!owns) return null;
    const { storySummary, stateAtoms, l0Index } = getPublishedSummaryMemory();
    const hasMemory = storySummary.json || storySummary.sourceOperations?.length || storySummary.summaryHistory?.length
        || stateAtoms.length || Object.keys(l0Index.byFloor).length || storySummary.lastSummarizedMesId >= 0;
    if (!hasMemory && getMemoryCommitState() === 'ready' && !await hasOwnerCache(context.chatId)
        && !(context.hostChatId && await hasOwnerCache(context.hostChatId))) {
        if (owns(current())) tracker.reset(current());
        return null;
    }
    if (!owns(current())) return null;
    return confirmSavedDeletion(context, current, owns, getRequestHeaders, signal);
}

export function retainSourceChange(tracker, context, options) {
    const previous = tracker.inspect(context);
    const change = tracker.retain(context, options);
    if (change && change !== previous) {
        const op = change.newest;
        if (retireSummaryMemorySources(context.chatId, { operation: op }).markerOnly && op.move && removesSuffix(op.move)) emptySuffixes.add(op);
    }
    return change;
}

export async function synchronizeSourceCaches(tracker, context, {
    kind = 'observed', floor = null, remaining, retained = false,
    isCurrent = () => true, getCurrentContext = () => context,
} = {}) {
    const { chatId } = context;
    const owns = () => isCurrent() && getCurrentContext()?.chatId === chatId && tracker.isLoaded(getCurrentContext());
    if (!isCurrent()) return { status: 'stale' };
    if (!retained) retainSourceChange(tracker, context, { kind, floor, remaining });
    const flush = async () => {
        if (!await waitForMemoryCommit() || !owns()) return { status: 'deferred' };
        const previous = getPublishedSummaryMemory();
        const ops = previous.storySummary.sourceOperations;
        if (!ops?.length) return { status: 'not_needed' };
        // Confirm the host has saved the exact floor moves before touching any
        // paid records. A failed cache transaction leaves that decision on disk.
        const validate = () => { if (!owns()) throw Object.assign(new Error('summary_chat_changed_before_save'), { code: 'summary_chat_changed_before_save' }); };
        const processed = new Set(ops.map(op => op.id));
        const saved = hasSavedSourceOperation(processed);
        if (!saved && previous.storySummary.sourceRollbackFromFloor == null && ops.every(op => emptySuffixes.has(op))
            && await acknowledgeEmptySuffixes(context, ops, validate)) {
            acknowledgeSourceOperations(chatId, processed, validate);
            return { status: 'not_needed' };
        }
        const durable = ops.some(op => op.move || op.swap) || previous.storySummary.sourceRollbackFromFloor != null || saved;
        const applied = await didApplySourceOperations(chatId, ops);
        if (!owns()) return { status: 'stale' };
        const boundary = previous.storySummary.sourceRollbackFromFloor;
        const result = boundary == null || applied ? { status: 'not_needed' } : await rollbackSummaryIfNeeded({
            sourceChange: { rollbackFromFloor: boundary, fromFloor: null, anchorFloors: [], bodyFloors: [], operationId: ops.at(-1).id },
            invalidateSourceCache: async () => {}, isCurrent: owns,
        });
        if (!owns()) return { status: 'stale' };
        if (['deferred', 'stale'].includes(result.status) || result.status === 'failed'
            && !['history_discontinuous', 'source_boundary_invalid'].includes(result.reason)) return result;
        if (!applied) {
            const staged = getPublishedSummaryMemory();
            const work = (staged.storySummary.sourceOperations || []).filter(op => processed.has(op.id));
            if (work.length !== ops.length) return { status: 'deferred' };
            if (durable && !(boundary != null && hasSavedSourceBatch(work))) await commitSummaryMemory(chatId, staged, { previous: staged, validate });
            if (!owns()) return { status: 'stale' };
            await applySourceOperations(chatId, work, { context: getCurrentContext(), memory: staged, validate }, durable);
            if (!owns()) return { status: 'stale' };
        }
        // The atomic local receipt makes a disk copy of this marker harmless.
        // Let the next ordinary host save remove it instead of uploading the chat again.
        acknowledgeSourceOperations(chatId, processed, validate);
        return result;
    };
    if (!tracker.inspect(context) && getPublishedSummaryMemory().storySummary.sourceOperations?.length) {
        return { status: 'recovered', result: await flush() };
    }
    return tracker.synchronize(context, flush, () => isCurrent() ? getCurrentContext() : null, { retained: true });
}
