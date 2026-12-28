import { memoryKey, sameMemory, sameRecord } from './domain.js';
import { summaryBatchChanges } from '../data/summary-undo.js';

export const overlaps = (a, b) => a.from <= b.to && b.from <= a.to;
export const rangeSize = ranges => ranges.reduce((total, range) => total + range.to - range.from + 1, 0);
export function unionRanges(ranges) {
    const result = [];
    for (const range of [...ranges].sort((a, b) => a.from - b.from || a.to - b.to)) {
        if (range.to < range.from) continue;
        const last = result.at(-1);
        if (last && range.from <= last.to + 1) last.to = Math.max(last.to, range.to);
        else result.push({ from: range.from, to: range.to });
    }
    return result;
}

export function subtractRanges(ranges, removed) {
    let result = unionRanges(ranges);
    for (const cut of unionRanges(removed)) result = result.flatMap(range => !overlaps(range, cut) ? [range] : [
        ...(range.from < cut.from ? [{ from: range.from, to: cut.from - 1 }] : []),
        ...(range.to > cut.to ? [{ from: cut.to + 1, to: range.to }] : []),
    ]);
    return result;
}

export function maintenanceRanges(history, cutoff) {
    const boundary = cutoff >= 0 ? [{ from: 1, to: cutoff + 1 }] : [];
    const claimed = history.flatMap(batch => (batch.maintenance || []).flatMap(receipt =>
        receipt.completion ? subtractRanges([receipt.completion], receipt.invalidated || []) : []));
    const pending = subtractRanges(boundary, claimed);
    return { from: 1, cutoff: cutoff + 1, completed: subtractRanges(boundary, pending), pending };
}

export const batchRange = batch => ({ from: batch.kind === 'batch' ? batch.previousEndMesId + 2 : 1, to: batch.endMesId + 1 });
export const baselineRange = (history, cutoff) => ({ from: 1, to: (history[0]?.endMesId ?? cutoff) + 1 });

/** The preceding batch supplies continuity, not another review assignment. */
export function maintenanceTask(history, cutoff) {
    const progress = maintenanceRanges(history, cutoff);
    const batches = history.map(batchRange);
    const preceding = batches.flatMap((range, index) => index > 0 && progress.pending.some(pending => overlaps(range, pending))
        ? [batches[index - 1]] : []);
    return { ...progress, contextRanges: subtractRanges(preceding, progress.pending) };
}

/** Summary responsibility spans a batch; an anchor's responsibility is one floor. */
export function selectMemoryRanges(records, ranges) {
    return ranges === undefined ? records : records.filter(record => ranges.some(range => overlaps(record.maintenanceRange, range)));
}

/** Latest generation responsibility, derived from inverse operations, not creation time. */
export function memoryOwnership(history, cutoff) {
    const updated = new Map();
    for (const batch of history) {
        if (batch.kind !== 'batch') continue;
        for (const change of summaryBatchChanges(batch.undo)) {
            const before = Array.isArray(change.before) ? change.before : change.before == null ? [] : [change.before];
            const after = Array.isArray(change.after) ? change.after : change.after == null ? [] : [change.after];
            const previous = new Map(before.map(value => [memoryKey(change.collection, value), value]));
            for (const value of after) {
                const key = memoryKey(change.collection, value);
                if (!sameRecord(change.collection, value, previous.get(key))) updated.set(`${change.collection}:${key}`, batch);
            }
        }
    }
    return record => {
        if (record.collection === 'anchors') return { range: { from: record.value.floor + 1, to: record.value.floor + 1 } };
        const batch = updated.get(`${record.collection}:${record.key}`)
            || history.find(item => item.kind === 'batch' && item.endMesId === record.value?._addedAt);
        return { range: batch ? batchRange(batch) : baselineRange(history, cutoff), batch };
    };
}

/** Pure receipt update, shared by source invalidation and owned transaction drafts. */
export function invalidateReceiptCompletion(receipt, ranges) {
    if (!receipt.completion) return receipt;
    const affected = ranges.filter(range => range.from <= range.to && overlaps(range, receipt.completion)).map(range => ({
        from: Math.max(range.from, receipt.completion.from), to: Math.min(range.to, receipt.completion.to),
    }));
    if (!affected.length) return receipt;
    const invalidated = unionRanges([...(receipt.invalidated || []), ...affected]);
    return sameMemory(invalidated, receipt.invalidated || []) ? receipt : { ...receipt, invalidated };
}

/** Receipt-owned retirement; never a second progress store. */
// Progress follows reviewed floors. Editing their memories does not change
// the original dialogue. Source retirement and late extraction add new work.
export function invalidateChangedMaintenance(previous, next) {
    const history = next.storySummary.summaryHistory || [];
    if (!history.some(batch => batch.maintenance?.some(receipt => receipt.completion))) return;
    const affected = [];
    const invalidFrom = next.storySummary.sourceInvalidFromFloor;
    const end = next.storySummary.lastSummarizedMesId ?? -1;
    if (invalidFrom != null && invalidFrom < (previous.storySummary.sourceInvalidFromFloor ?? Infinity)) {
        affected.push({ from: invalidFrom + 1, to: end + 1 });
    }
    if (next.stateAtoms !== previous.stateAtoms && end >= (previous.storySummary.lastSummarizedMesId ?? -1)) {
        const known = new Set(previous.stateAtoms.map(atom => atom.atomId));
        for (const atom of next.stateAtoms) {
            if (atom.floor <= end && !known.has(atom.atomId)) affected.push({ from: atom.floor + 1, to: atom.floor + 1 });
        }
    }
    if (!affected.length) return;
    for (const batch of history) for (const receipt of batch.maintenance || []) {
        const updated = invalidateReceiptCompletion(receipt, affected);
        if (updated !== receipt) receipt.invalidated = updated.invalidated;
    }
}
