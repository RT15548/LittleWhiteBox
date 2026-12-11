import { db } from '../../data/db.js';
import { clearRecallRuntime } from '../runtime/runtime.js';

export async function cachedOwnerIds() {
    return new Set((await Promise.all(db.tables.map(table => table.orderBy('chatId').uniqueKeys()))).flat());
}

// A rename supplied by the host is exact, including for an inactive chat.
// Never replace an existing destination cache on a name conflict.
export async function renameOwnerCache(from, to, hasOriginalV1 = false) {
    if (from === to) return;
    let formerOwners;
    await db.transaction('rw', db.tables, async () => {
        for (const table of db.tables) {
            const source = table.where('chatId').equals(from);
            for (;;) {
                const keys = await source.clone().limit(32).primaryKeys();
                if (!keys.length) break;
                const records = await table.bulkGet(keys);
                await table.bulkAdd(records.map(row => ({ ...row, chatId: to })));
                await table.bulkDelete(keys);
            }
        }
        const meta = await db.meta.get(to);
        formerOwners = meta?.legacyReceiptOwners || [];
        if (hasOriginalV1 && !formerOwners.includes(from)) {
            formerOwners = [...formerOwners, from];
            await db.meta.put({ lastChunkFloor: -1, fingerprint: null, ...meta, chatId: to, legacyReceiptOwners: formerOwners });
        }
    });
    await Promise.all([clearRecallRuntime(from), clearRecallRuntime(to)]);
    return formerOwners;
}
