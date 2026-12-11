import { invalidateMemoryAnchorsAtFloors } from './anchor-invalidation.js';

export function projectFloor(move, floor) {
    if (floor >= move.length) return floor;
    let lo = 0, hi = move.removed.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (move.removed[mid] < floor) lo = mid + 1; else hi = mid;
    }
    return move.removed[lo] === floor ? null : floor - lo;
}

export function movedAtomId(id, oldFloor, floor) {
    const prefix = 'atom-' + oldFloor + '-';
    return id.startsWith(prefix) ? 'atom-' + floor + '-' + id.slice(prefix.length) : id;
}

export const removesSuffix = move => move.removed[0] + move.removed.length === move.length;

export function swappedFloor([a, b], floor) {
    return floor === a ? b : floor === b ? a : floor;
}

// The host save and IndexedDB cannot share a transaction. The metadata owns
// the exact outstanding operations until the cache acknowledges those ids.
export function stageSourceOperation(memory, operation) {
    const queue = memory.storySummary.sourceOperations || [];
    if (queue.some(item => item.id === operation.id)) return memory;
    const { move, swap, floor } = operation;
    // Older queued deletions may already have retired dependent anchors.
    const invalid = move ? [...move.removed, ...(move.dependent || [])] : [floor];
    const next = swap ? memory : invalidateMemoryAnchorsAtFloors(memory, invalid, 'source_changed', operation.at).next;
    const first = move ? move.removed[0] : floor;
    const store = { ...next.storySummary, sourceOperations: [...queue, operation] };
    if (!swap && store.lastSummarizedMesId >= first) store.sourceRollbackFromFloor = Math.min(first, store.sourceRollbackFromFloor ?? Infinity);
    if (!swap && (!move || removesSuffix(move))) return { ...next, storySummary: store };
    const destination = value => swap ? swappedFloor(swap, value) : projectFloor(move, value);
    const byFloor = {};
    for (const [key, value] of Object.entries(next.l0Index.byFloor)) {
        const to = destination(Number(key));
        if (to !== null) byFloor[to] = to === Number(key) ? value : { ...value, floor: to };
    }
    const moveAtom = atom => {
        if (!atom) return atom;
        const to = destination(atom.floor);
        return to === atom.floor ? atom : { ...atom, floor: to, atomId: movedAtomId(atom.atomId, atom.floor, to) };
    };
    const stateAtoms = next.stateAtoms.map(moveAtom);
    if (store.summaryHistory?.some(batch => batch.maintenance?.length)) {
        store.summaryHistory = store.summaryHistory.map(batch => !batch.maintenance?.length ? batch : {
            ...batch, maintenance: batch.maintenance.map(receipt => ({ ...receipt, operations: receipt.operations.map(op => ({
                ...op, changes: op.changes.map(change => {
                    if (change.collection !== 'anchors' || change.retired) return change;
                    const before = moveAtom(change.before), after = moveAtom(change.after);
                    return { ...change, key: (after || before).atomId, before, after };
                }),
            })) })),
        });
    }
    return { storySummary: store, l0Index: { ...next.l0Index, byFloor }, stateAtoms };
}
