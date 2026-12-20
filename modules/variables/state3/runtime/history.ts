import { clone, contains, equal } from '../engine/data.js';
import type { History, Json, Path, Receipt, Snapshot, Success, SwipeRecord } from '../types.js';
import { createIdentifier } from '../../../../shared/common/identifier.js';
import { difference, applyDifference } from '../engine/difference.js';
import { displayChanges } from '../engine/delta-view.js';
import { retainEffects } from './rebase.js';
import { modelSource } from '../definition/stages.js';
export { difference, applyDifference } from '../engine/difference.js';
export { digest } from '../definition/digest.js';

export const OPENING_SOURCE = 'opening';
export const PANEL_SOURCE = 'player:panel';
export const REVIEW_SOURCE = 'model:review';
export const isReviewReceipt = (receipt: Receipt) => receipt.source === REVIEW_SOURCE;
export const isLocalEdit = (receipt: Receipt) => isPanelReceipt(receipt) || isReviewReceipt(receipt);
export const FOLLOW_UP_SOURCE = 'script:committed';
// run.apply appends consecutive receipts on the same swipe, before control returns.
export function settlementRange(entries: readonly Receipt[], start: number) {
    let end = start + 1;
    while (entries[end]?.source === FOLLOW_UP_SOURCE) {end++;}
    return { start, end };
}

export function lastReview(entries?: readonly Receipt[]) {
    if (!entries?.length) {return;}
    const start = entries.map(isReviewReceipt).lastIndexOf(true);
    if (start < 0) {return;}
    const range = settlementRange(entries, start);
    return range.end === entries.length ? range : undefined;
}

export const isOpeningReceipt = (receipt: Receipt) => receipt.source === OPENING_SOURCE;
export const isPanelReceipt = (receipt: Receipt) => receipt.source === PANEL_SOURCE;
type HistoryView = Pick<Snapshot, 'records' | 'lastReceiptIndex'>;
// Only a correction owns its following script receipts. Ordinary writes undo one by one.
export function undoScope({ records, lastReceiptIndex }: HistoryView, index: number) {
    const entries = records[index]?.entries ?? [];
    const tail = entries.at(-1);
    const review = lastReview(entries);
    const single = tail && !isOpeningReceipt(tail) && lastReceiptIndex === index
        ? { start: review?.start ?? entries.length - 1, review: !!review } : undefined;
    const before = entries.find(entry => entry.beforeUpdate)?.beforeUpdate;
    const floor = before ? before.outcome !== 'undone' && before.outcome !== 'failed'
        : entries.some(entry => !isOpeningReceipt(entry) && !isPanelReceipt(entry));
    return { single, floor };
}
export type UpdateScope = 'append' | 'swipe' | 'suffix';
/**
 * Only a completed settlement or dependent later progress makes this a recomputation.
 * Unselected siblings and the way the request was scheduled never decide the scope.
 */
export function updateScope(records: SwipeRecord[], index: number, intent: 'settle' | 'continue' = 'settle'): UpdateScope {
    if (intent === 'continue') {return 'swipe';}
    const settled = records[index]?.entries.some(entry => entry.beforeUpdate
        ? entry.beforeUpdate.outcome !== 'failed'
        : entry.source === modelSource('after') || entry.source === modelSource('before'));
    return settled || records.slice(index + 1).some(record => record.entries.length) ? 'suffix' : 'append';
}
export const effectiveDelta = (receipt: Receipt) => Object.hasOwn(receipt, 'applied') ? receipt.applied! : receipt.delta;

export function canReview({ records, lastReceiptIndex }: HistoryView, index: number) {
    return lastReceiptIndex === index && !!records[index]?.entries.some(entry => entry.source === modelSource('after'));
}

export function reviewEntries(record: SwipeRecord) {
    return record.entries.map(entry => ({
        source: entry.source, actions: entry.actions, changes: displayChanges(effectiveDelta(entry)),
    }));
}

function applyOpeningSeedChanges(history: History, receipt: Receipt) {
    const { openingSeeds } = receipt;
    if (!openingSeeds || !history.openingSeedFields) {return;}
    const removed = new Set(openingSeeds.displaced.map(path => JSON.stringify(path)));
    const applied = history.openingSeedFields.filter(path => removed.has(JSON.stringify(path)));
    history.openingSeedFields = history.openingSeedFields.filter(path => !removed.has(JSON.stringify(path)));
    if (applied.length) {openingSeeds.removed = applied;} else {delete openingSeeds.removed;}
}

export function recordOpeningSeedChanges(history: History, receipt: Receipt, records: SwipeRecord[], displaced: readonly Path[] = []) {
    if (!history.openingSeedFields || !displaced.length) {return;}
    // A later write still claims this path when the current application of an
    // earlier receipt already consumed it. Keep that intent for rebasing.
    const known = new Map(history.openingSeedFields.map(path => [JSON.stringify(path), path]));
    for (const { entries } of records) {
        for (const entry of entries) {
            for (const path of entry.openingSeeds?.removed ?? []) {known.set(JSON.stringify(path), path);}
        }
    }
    const affected = [...known.values()].filter(seed => displaced.some(path => contains(path, seed)));
    if (!affected.length) {return;}
    receipt.openingSeeds = { displaced: affected };
    applyOpeningSeedChanges(history, receipt);
}

export function restoreOpeningSeeds(history: History, entries: Receipt[]) {
    if (!history.openingSeedFields) {return;}
    const restored = new Map(history.openingSeedFields.map(path => [JSON.stringify(path), path]));
    for (const entry of entries) {
        for (const path of entry.openingSeeds?.removed ?? []) {restored.set(JSON.stringify(path), path);}
    }
    history.openingSeedFields = [...restored.values()];
}

export function makeReceipt({ before, result, revision, source = 'api', retainParams = false }: { before: Json; result: Success; revision: number; source?: string; retainParams?: boolean }): Receipt {
    return { id: createIdentifier(), revision, source, delta: difference(before, result.state),
        // Before outcomes must identify the executed actions when replayed to prose.
        actions: retainParams || source === modelSource('before') ? clone(result.actions) : result.actions.map(({ id }) => ({ id })) };
}

export function restore(state: Json, entries: Receipt[], reverse = false): Json {
    return (reverse ? [...entries].reverse() : entries).reduce((value, entry) => applyDifference(value, effectiveDelta(entry), reverse), clone(state));
}

/** A saved result describes that receipt, not the chat's current values. */
export function receiptResult(state: Json, receipt: Receipt): Success {
    return { ok: true, state, receipt, changes: displayChanges(effectiveDelta(receipt)), committed: true, saved: true,
        diagnostics: [], actions: clone(receipt.actions), provenance: [] };
}

/** Project a whole floor from its existing receipts. The combined receipt is never saved. */
export function recordResult(state: Json, records: SwipeRecord[], index: number, range?: { start: number; end: number }): Success | undefined {
    const floor = records[index]?.entries;
    const entries = range ? floor?.slice(range.start, range.end) : floor;
    if (!entries?.length) {return;}
    const later = records.slice(index + 1).flatMap(record => record.entries);
    const observed = restore(state, range ? [...floor.slice(range.end), ...later] : later, true);
    const before = restore(observed, entries, true);
    // External writes are not settlement facts. Reapply only recorded effects.
    const after = restore(before, entries);
    const owner = entries.find(entry => entry.beforeUpdate)
        ?? [...entries].reverse().find(entry => !isPanelReceipt(entry) && !isOpeningReceipt(entry)) ?? entries.at(-1)!;
    const receipt = { ...clone(owner), revision: entries.at(-1)!.revision, delta: difference(before, after), actions: entries.flatMap(entry => clone(entry.actions)) };
    delete receipt.applied;
    delete receipt.openingSeeds;
    const result = receiptResult(after, receipt);
    if (entries.some(isLocalEdit)) {result.breakdown = entries;}
    return result;
}

/** Checkpoints accelerate a verified uninterrupted suffix only. */
export function rewind(history: History, state: Json, entries: Receipt[]): Json {
    const point = history.checkpoints.find(candidate => entries.length === history.revision - candidate.revision
        && entries.every((entry, index) => entry.revision === candidate.revision + index + 1));
    // External scripts can edit variables without making a 3.0 receipt.
    return point && equal(restore(point.state, entries), state) ? clone(point.state) : restore(state, entries, true);
}

export function checkpoint(history: History, state: Json, floor: number, revision = history.revision): void {
    const period = Math.floor((floor + 1) / 50);
    if (!period || history.checkpoints.some(point => Math.floor((point.floor + 1) / 50) >= period)) {return;}
    history.checkpoints = [...history.checkpoints,
        { floor, revision, state: clone(state) }].slice(-2);
}

/**
 * Keep confirmed later effects without rerunning rules. Only a changed starting
 * point needs a different reversible delta. Both deltas use the library format.
 */
export function rebase(state: Json, entries: Receipt[], history?: History): Json {
    let result = clone(state);
    for (const entry of entries) {
        const before = result;
        result = retainEffects(before, entry.delta);
        const applied = difference(before, result);
        if (equal(applied, entry.delta)) {delete entry.applied;} else {entry.applied = applied;}
        if (history) {applyOpeningSeedChanges(history, entry);}
    }
    return result;
}
