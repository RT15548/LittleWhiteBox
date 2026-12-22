import Dexie, { liveQuery } from '../../../../libs/dexie.mjs';
import { matchesMetadata, recordingOrder } from '../timeline.js';

// Browsing metadata must never materialize all the audio in the library.
const db = new Dexie('xb-tts-recordings');
db.version(1).stores({
    takes: '++id, [sourceId+index+requestKey], [sourceId+index], sourceId',
    audio: '',
    settings: '',
});
db.version(2).stores({ orders: '' });

const removedListeners = new Set();
export function onRemoved(listener) {
    removedListeners.add(listener);
    return () => removedListeners.delete(listener);
}

export const readOrder = sourceId => db.orders.get(sourceId);

async function writeOrder(sourceId, rows, initial) {
    const order = recordingOrder(rows);
    if (initial) {
        // Upgrade pre-order recordings once while the draft still exists.
        // Only matching versions may acquire the current line identity.
        const slots = new Map(rows.map((row, i) => [row.slot, { row, key: order[i].rowKey }]));
        await db.takes.where('sourceId').equals(sourceId).modify(take => {
            const slot = slots.get(take.index);
            if (!slot || take.rowKey === slot.key || !matchesMetadata(slot.row, take)) return false;
            take.rowKey = slot.key;
        });
    }
    await db.orders.put(order, sourceId);
}

export function syncOrder(sourceId, rows) {
    return db.transaction('rw', db.takes, db.orders, async () => {
        if (await db.takes.where('sourceId').equals(sourceId).first()) {
            await writeOrder(sourceId, rows, !await db.orders.get(sourceId));
        }
    });
}

const perRequest = '[sourceId+index+requestKey]';
const perSegment = '[sourceId+index]';
const keepCount = 8;
const day = 86400000;
const slot = (sourceId, index) => db.takes.where(perSegment).equals([sourceId, index]);
const variants = (sourceId, index, requestKey) => db.takes.where(perRequest).equals([sourceId, index, requestKey]);

async function withAudio(take) {
    if (!take) return null;
    const blob = await db.audio.get(take.id);
    if (!blob?.size) throw new Error('找不到原音频，请重新生成这一段');
    return { ...take, blob };
}

// active is per synthesis request. chosen is per reply segment across all
// requests, so changing the voice does not remove another voice's history.
async function resetChoice(sourceId, index, requestKey) {
    await slot(sourceId, index).filter(row => row.chosen || (row.active && row.requestKey === requestKey))
        .modify(row => {
            row.chosen = false;
            if (row.requestKey === requestKey) row.active = false;
        });
}

async function removeIds(ids) {
    if (!ids.length) return 0;
    const removed = (await db.takes.bulkGet(ids)).filter(Boolean);
    const stems = removed.flatMap(row => (row.stems || []).map((_, i) => row.id + ':' + i));
    await db.audio.bulkDelete([...ids, ...stems]);
    await db.takes.bulkDelete(ids);
    for (const row of removed) {
        if (!row.active) continue;
        // A different prompt, voice, or text is never an automatic substitute.
        const fallback = await variants(row.sourceId, row.index, row.requestKey).last();
        if (fallback) await db.takes.update(fallback.id, { active: true, chosen: row.chosen });
    }
    for (const sourceId of new Set(removed.map(r => r.sourceId))) {
        if (!await db.takes.where('sourceId').equals(sourceId).first()) await db.orders.delete(sourceId);
    }
    // Only committed removals invalidate live audio, including retention
    // cleanup during a prefetch and evicted versions of the same request.
    if (removed.length) Dexie.currentTransaction.on('complete', () => {
        const deleted = new Set(removed.map(r => r.id));
        for (const listener of removedListeners) listener(deleted);
    });
    return removed.length;
}

export function deleteTakes(ids) {
    return db.transaction('rw', db.takes, db.audio, db.orders, () => removeIds([...new Set(ids)]));
}

export async function getRetention() {
    return (await db.settings.get('retention')) || { maxBytes: 0, maxAgeDays: 0 };
}

async function trim({ maxBytes, maxAgeDays }, protectId) {
    if (!maxBytes && !maxAgeDays) return 0;
    let bytes = 0;
    const expiredBefore = maxAgeDays ? Date.now() - maxAgeDays * day : 0;
    const remove = [];
    await db.takes.reverse().each(row => {
        const expired = row.createdAt < expiredBefore;
        if (!expired) bytes += row.size;
        if (row.id !== protectId && (expired || (maxBytes && bytes > maxBytes))) remove.push(row.id);
    });
    return removeIds(remove);
}

export function pruneTakes(limits, { persist = false } = {}) {
    return db.transaction('rw', db.takes, db.audio, db.settings, db.orders, async () => {
        const { maxBytes = 0, maxAgeDays = 0 } = limits ?? await getRetention();
        if (![maxBytes, maxAgeDays].every(n => Number.isSafeInteger(n) && n >= 0)) {
            throw new Error('清理上限必须是非负整数');
        }
        if (persist) await db.settings.put({ maxBytes, maxAgeDays }, 'retention');
        return trim({ maxBytes, maxAgeDays });
    });
}

export async function saveTake({ sourceId, draftId, index, total, text, speaker, provider, voiceId, resourceId, language, model, blob, requestKey, rowKey, label, stems, chatKey, lineId, category, floor, start, reverb }, script) {
    if (typeof sourceId !== 'string' || !sourceId || typeof requestKey !== 'string' || !requestKey
        || !Number.isSafeInteger(index) || !Number.isSafeInteger(total) || index < 0 || index >= total) {
        throw new Error('缺少录音来源或分段信息不完整');
    }
    if (!blob?.size || typeof blob.arrayBuffer !== 'function') throw new Error('录音为空，请重新生成');
    return db.transaction('rw', db.takes, db.audio, db.settings, db.orders, async () => {
        const previous = await variants(sourceId, index, requestKey).toArray();
        if (script && !await db.orders.get(sourceId)) await writeOrder(sourceId, script, true);
        await resetChoice(sourceId, index, requestKey);
        const row = {
            sourceId, draftId, index, total, text, speaker, provider, voiceId, resourceId, language, model, requestKey, rowKey, label, chatKey, lineId, category, floor, start, reverb,
            createdAt: Date.now(), size: blob.size, type: blob.type, active: true, chosen: true,
            version: (previous.at(-1)?.version ?? 0) + 1,
        };
        if (stems?.length) {
            row.stems = stems.map(({ blob: original, ...part }) => {
                if (!original?.size) throw new Error('声部录音为空');
                row.size += original.size;
                return part;
            });
        }
        const id = await db.takes.add(row);
        await db.audio.add(blob, id);
        for (const [i, part] of (stems || []).entries()) await db.audio.add(part.blob, id + ':' + i);
        const excess = previous.length + 1 - keepCount;
        if (excess > 0) await removeIds(previous.slice(0, excess).map(r => r.id));
        await trim(await getRetention(), id);
        return { ...row, id, blob };
    });
}

export async function readStem(id, index) {
    const blob = await db.audio.get(id + ':' + index);
    if (!blob?.size) throw new Error('声部录音已清理');
    return blob;
}

export function listTakes(sourceId, index, requestKey) {
    return variants(sourceId, index, requestKey).toArray();
}

export function getActiveTake(sourceId, index, requestKey) {
    return db.transaction('r', db.takes, db.audio, async () => {
        const rows = requestKey == null
            ? slot(sourceId, index).filter(row => row.chosen)
            : variants(sourceId, index, requestKey).filter(row => row.active);
        return withAudio(await rows.first());
    });
}

export function selectTake(sourceId, index, requestKey, id, rowKey) {
    return db.transaction('rw', db.takes, db.audio, async () => {
        const take = await db.takes.get(id);
        if (!take || take.sourceId !== sourceId || take.index !== index || take.requestKey !== requestKey) {
            throw new Error('录音已失效或不属于当前分段');
        }
        await resetChoice(sourceId, index, requestKey);
        if (rowKey && rowKey !== take.rowKey) {
            // All versions here have exactly the same synthesis parameters.
            // Keep them selectable after switching away and back to a model.
            await variants(sourceId, index, requestKey).modify({ rowKey });
            take.rowKey = rowKey;
        }
        await db.takes.update(id, { active: true, chosen: true });
        return withAudio({ ...take, active: true, chosen: true });
    });
}

export function readTakes(ids) {
    return db.transaction('r', db.takes, db.audio, async () => {
        const rows = await db.takes.bulkGet(ids);
        if (rows.some(row => !row)) throw new Error('所选录音已清理，请重新选择');
        return Promise.all(rows.map(withAudio));
    });
}

export async function readReply(sourceId, chatKey, location) {
    return db.transaction(chatKey ? 'rw' : 'r', db.takes, db.audio, async () => {
        if (chatKey) await db.takes.where('sourceId').equals(sourceId)
            .filter(r => r.chatKey !== chatKey || (location && (r.draftId !== location.draftId || r.floor !== location.floor)))
            .modify({ chatKey, ...location });
        const rows = await db.takes.where('sourceId').equals(sourceId).filter(row => row.chosen).sortBy('index');
        if (rows.every(r => Number.isFinite(r.start))) rows.sort((a, b) => a.start - b.start);
        return Promise.all(rows.map(withAudio));
    });
}

export function watchPage({ query, provider, sourceId, page, pageSize, chosen, chatKey }, callback, error) {
    const needle = query.trim().toLowerCase();
    return liveQuery(async () => {
        const rows = [];
        let total = 0;
        let size = 0;
        const collection = sourceId ? db.takes.where('sourceId').equals(sourceId) : db.takes;
        await collection.reverse().each(row => {
            if (chatKey && (row.chatKey !== chatKey || !row.chosen)) return;
            if ((provider && row.provider !== provider) || (chosen && !row.chosen)) return;
            if (needle && ![row.text, row.speaker, row.label, row.voiceId, row.model]
                .some(value => String(value || '').toLowerCase().includes(needle))) return;
            if (chatKey || (total >= (page - 1) * pageSize && rows.length < pageSize)) rows.push(row);
            total++;
            size += row.size;
        });
        if (chatKey) {
            rows.sort((a, b) => (b.floor ?? 0) - (a.floor ?? 0) || (a.start ?? a.index) - (b.start ?? b.index));
            return { rows: rows.slice((page - 1) * pageSize, page * pageSize), total, size };
        }
        return { rows, total, size };
    }).subscribe({ next: callback, error });
}
