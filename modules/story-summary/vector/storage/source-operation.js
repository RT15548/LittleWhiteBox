import { db, metaTable, chunksTable, chunkVectorsTable, stateVectorsTable } from '../../data/db.js';
import { sourcePosition } from './source-position.js';
import { adoptLegacyCache } from './legacy-owner.js';
import { clearRecallRuntime } from '../runtime/runtime.js';
import { chunkIdFloor } from '../utils/chunk-id.js';
import { removesSuffix } from '../../data/source-operation.js';
import { chunkVectorFloorRange } from './chunk-store.js';

const FLOOR_WINDOW = 128;
const RECORD_BATCH = 32;

export async function hasOwnerCache(chatId) {
    for (const table of db.tables) if ((await table.where('chatId').equals(chatId).limit(1).primaryKeys()).length) return true;
    return false;
}

function chunkRanges(chatId, start, end) {
    return chunkVectorFloorRange(chatId, Array.from({ length: end - start }, (_, i) => start + i));
}

// Called only on deletion, inside the vector writer. Key queries never load
// embedding payloads or chat messages (including for legacy filename caches).
async function hasFloorKeys(chatId, start, end) {
    for (const table of [chunksTable, stateVectorsTable]) {
        if ((await table.where('[chatId+floor]').between([chatId, start], [chatId, end], true, false).limit(1).primaryKeys()).length) return true;
    }
    for (let i = start; i < end; i += FLOOR_WINDOW) {
        if ((await chunkRanges(chatId, i, Math.min(end, i + FLOOR_WINDOW)).limit(1).primaryKeys()).length) return true;
    }
    return false;
}

export function acknowledgeEmptySuffixes(context, ops, validate) {
    const { chatId, hostChatId } = context;
    return db.transaction('rw', db.tables, async () => {
        const meta = await metaTable.get(chatId);
        for (const { move } of ops) {
            const start = move.removed[0], end = move.length;
            if (meta?.lastChunkFloor >= start || await hasFloorKeys(chatId, start, end)) return false;
            const held = meta?.legacyHeld;
            if (held && [held.chunks, held.states].some(rows => rows.some(r => r.floor >= start && r.floor < end))) return false;
            if (!meta?.legacyChecked && hostChatId && hostChatId !== chatId && await hasFloorKeys(hostChatId, start, end)) return false;
        }
        validate();
        // An ordinary host save may have seen the temporary operation. Keep
        // its receipt without evicting the last durable move or touching vectors.
        await metaTable.put({ lastChunkFloor: -1, fingerprint: null, ...meta, chatId, appliedSourceOperations: ops.map(op => op.id) });
        return true;
    });
}

// Only select indexed keys belonging to the affected floors. L1 vector keys
// encode the floor as text ("10" sorts before "2"); consume floors in numeric
// order so every destination is vacant before moving a later record into it.
async function shiftWindow(table, chatId, op, start, end) {
    const anchor = table === stateVectorsTable, vector = table === chunkVectorsTable;
    const field = anchor ? 'atomId' : 'chunkId';
    const range = vector ? chunkRanges(chatId, start, end)
        : table.where('[chatId+floor]').between([chatId, start], [chatId, end], true, false);
    const keys = await range.primaryKeys();
    if (!keys.length) return;
    // A replacement or a removed suffix has no survivors to re-key.
    if (!op.swap && (!op.move || removesSuffix(op.move))) {
        await table.bulkDelete(keys);
        return;
    }
    if (vector) keys.sort((a, b) => chunkIdFloor(a[1]) - chunkIdFloor(b[1]));
    // A swap is always two adjacent floors. Read both before reusing either key.
    const size = op.swap ? keys.length : RECORD_BATCH;
    for (let i = 0; i < keys.length; i += size) {
        const batch = keys.slice(i, i + size);
        const rows = await table.bulkGet(batch);
        const moved = [];
        for (const row of rows) {
            const to = sourcePosition(anchor ? 'states' : 'chunks', row[field], row.floor, [op]);
            if (to) moved.push({ ...row, [field]: to.id, ...(Object.hasOwn(row, 'floor') ? { floor: to.floor } : {}) });
        }
        await table.bulkDelete(batch);
        if (moved.length) await table.bulkAdd(moved);
    }
}

// Rekey in a single transaction (remove old keys before inserting survivors).
// Vector payloads are copied verbatim. The acknowledgement commits with them.
function acknowledged(meta) {
    return new Set([...(meta?.appliedSourceOperations || []), ...(meta?.savedSourceOperations || [])]);
}

export async function didApplySourceOperations(chatId, operations) {
    const ack = acknowledged(await metaTable.get(chatId));
    return operations.every(op => ack.has(op.id));
}

export async function applySourceOperations(chatId, operations, owner, saved = false) {
    await db.transaction('rw', db.tables, async () => {
        const meta = await metaTable.get(chatId) || { chatId, lastChunkFloor: -1, fingerprint: null };
        const ack = acknowledged(meta);
        const fresh = operations.filter(op => !ack.has(op.id));
        for (const op of fresh) {
            const { move, swap, floor: changed } = op;
            const end = swap ? swap[1] + 1 : move?.length ?? changed + 1;
            for (let start = swap?.[0] ?? move?.removed[0] ?? changed; start < end; start += FLOOR_WINDOW) {
                for (const table of [chunksTable, chunkVectorsTable, stateVectorsTable]) {
                    await shiftWindow(table, chatId, op, start, Math.min(start + FLOOR_WINDOW, end));
                }
            }
            if (move) meta.lastChunkFloor -= move.removed.filter(f => f <= meta.lastChunkFloor).length;
            else if (!swap) meta.lastChunkFloor = Math.min(meta.lastChunkFloor, changed - 1);
            else if (meta.lastChunkFloor === swap[0]) meta.lastChunkFloor--;
            if (op.retiredEvents === 'all') await db.eventVectors.where('chatId').equals(chatId).delete();
            else if (op.retiredEvents?.length) await db.eventVectors.bulkDelete(op.retiredEvents.map(id => [chatId, id]));
        }
        // A later, live-only swipe must not evict the receipt for the last
        // saved move. Both lists are bounded to one batch, not chat history.
        if (saved) {
            meta.savedSourceOperations = operations.map(op => op.id);
            delete meta.appliedSourceOperations;
        } else meta.appliedSourceOperations = operations.map(op => op.id);
        await metaTable.put(meta);
        if (fresh.length && owner) await adoptLegacyCache(owner.context, owner.memory, owner.validate, fresh);
    });
    await clearRecallRuntime(chatId);
}
