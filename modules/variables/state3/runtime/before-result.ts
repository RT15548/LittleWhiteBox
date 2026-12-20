import type { Receipt, Snapshot, SwipeRecord } from '../types.js';
import { displayChanges } from '../engine/delta-view.js';
import { effectiveDelta, settlementRange, recordResult } from './history.js';
import { modelSource } from '../definition/stages.js';

export const beforeReceipt = (record?: SwipeRecord): Receipt | undefined => record?.entries.find(entry => entry.source === modelSource('before'));

export function beforeFloorOutcome(snapshot: Snapshot, index: number) {
    const record = snapshot.records[index], receipt = beforeReceipt(record);
    if (!receipt?.beforeUpdate) {return;}
    // Only the action and its committed script belong to the prose handoff.
    // Earlier edits are its input. Later ones must not rewrite its outcome.
    const { start, end } = settlementRange(record.entries, record.entries.indexOf(receipt));
    if (end === start + 1) {return beforeOutcome(receipt);}
    const result = recordResult(snapshot.state, snapshot.records, index, { start, end });
    return result?.receipt?.beforeUpdate ? beforeOutcome(result.receipt) : undefined;
}

/** The same saved outcome feeds prose and the after updater. No second copy of state. */
export function beforeOutcome(receipt: Receipt) {
    return { outcome: receipt.beforeUpdate!.outcome, changes: displayChanges(effectiveDelta(receipt)),
        actions: receipt.actions, diagnostics: receipt.beforeUpdate!.diagnostics.map(issue => {
            const detail = { ...issue }; delete detail.actionTitle; return detail;
        }) };
}
