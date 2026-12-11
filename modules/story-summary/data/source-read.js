import { applyExactSummaryHistoryUndo } from './summary-undo.js';

// Read only the last confirmed, available prefix. Ordinary prose edits do
// not cancel paid memory. A temporarily short body never writes this view.
export function projectSummarySources(store, atoms, chat) {
    if (!store?.json) return store;
    const end = store.lastSummarizedMesId ?? -1;
    const limit = Math.min(chat.length, store.sourceRollbackFromFloor ?? Infinity, store.sourceInvalidFromFloor ?? Infinity);
    if (!store.summaryInvalid && end < limit) return store;
    const history = store.summaryHistory || [];
    const target = [...history].reverse().find(batch => batch.endMesId < limit)?.endMesId ?? -1;
    const restored = !store.summaryInvalid && target >= 0 && applyExactSummaryHistoryUndo(store.json, history, target, end, atoms);
    const valid = restored && !restored.historyDiscontinuous;
    return { ...store, json: valid ? restored.json : null, lastSummarizedMesId: valid ? target : -1,
        summaryHistory: valid ? history.filter(batch => batch.endMesId <= target) : [], pendingImportBoundary: false,
        sourceRollbackFromFloor: undefined, sourceInvalidFromFloor: undefined };
}

export function pendingChunkBoundary(store, length) {
    return Math.min(length, store?.sourceInvalidFromFloor ?? Infinity,
        ...(store?.sourceOperations || []).map(op => op.swap ? Infinity : op.move?.removed[0] ?? op.floor)) - 1;
}

export function readMemorySources({ chat, store, atoms }) {
    const summary = projectSummarySources(store, atoms, chat);
    const limit = Math.min(chat.length, store?.sourceInvalidFromFloor ?? Infinity);
    const ops = store?.sourceOperations || [];
    const swapping = new Set(ops.flatMap(op => op.swap || []));
    const safeAtoms = atoms.filter(atom => atom.floor < limit && !swapping.has(atom.floor));
    const blocked = swapping;
    const blockedFromFloor = Math.min(limit, ...ops.filter(op => op.move).map(op => op.move.removed[0]));
    for (const op of ops) if (!op.move && !op.swap) blocked.add(op.floor);
    const blockedFloors = [...blocked];
    return { store: summary, atoms: safeAtoms, blockedFromFloor, blockedFloors,
        changed: summary !== store || safeAtoms.length !== atoms.length || !!ops.length,
        allowsChunk(id) {
            const match = /^c-(\d+)-\d+$/.exec(id);
            return !!match && Number(match[1]) < blockedFromFloor && !blocked.has(Number(match[1]));
        },
    };
}
