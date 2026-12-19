import { digest, sourceKey, speechSource } from './script.js';
import { readingMode } from '../tts-config.js';

// Independent of message.mes. Only extracted lines and manual corrections leave memory.
export function draftKey(sourceId, config) {
    const { provider, includeNarration, agent } = config.studio || {};
    const mode = readingMode(config.studio);
    const api = agent?.apiPresets?.[agent.apiIndex ?? 0];
    return digest([sourceId, mode, includeNarration === true, config.skipRanges,
        mode === 'agent' ? [provider, agent?.templates?.[agent.templateIndex ?? 0], agent?.tavern, agent?.tavernName, api?.name, api?.model, api?.provider, api?.sharedName]
            : [config.readRangesEnabled, config.readRanges]]);
}

function transaction(mode, run) {
    return new Promise((resolve, reject) => {
        const open = indexedDB.open('xb-tts-scripts-v1', 1);
        open.onupgradeneeded = () => {
            const store = open.result.createObjectStore('drafts', { keyPath: 'id' });
            store.createIndex('modified', 'modified');
        };
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const db = open.result;
            const tx = db.transaction('drafts', mode);
            const request = run(tx.objectStore('drafts'));
            tx.oncomplete = () => resolve(request.result);
            tx.onabort = () => reject(tx.error || new Error('台本保存失败'));
            db.close();
        };
    });
}

export function replyKey(id, rows) {
    return digest([id, rows.map(r => [r.start, r.end])]);
}

function priorKeys(current, id) {
    const original = current?.message?.mes;
    if (!original) return [];
    const clean = speechSource(original);
    // The unmodified pre-Draw reply and the literal pre-upgrade reply are
    // both possible owners of an existing recording. Prefer the former.
    return [...new Set([clean, original])].map(source => ({
        source, key: draftKey(sourceKey(current, source), current.config),
    })).filter(item => item.key !== id);
}

export async function getDraft(id, current) {
    const original = current?.message?.mes;
    const found = await transaction('readonly', store => store.get(id));
    if (found) return found;
    // Pre-upgrade drafts made AFTER Draw ran were indexed by the literal
    // message, including slot IDs. Keep the old recording/version group.
    if (original !== current?.message?.mes || !current || draftKey(sourceKey(current), current.config) !== id) return;
    for (const { source, key } of priorKeys(current, id)) {
        const old = await transaction('readonly', store => store.get(key));
        if (!old?.rows?.length) continue;
        const sourceId = old.sourceId || replyKey(key, old.rows);
        if (source === speechSource(source)) return { id, rows: old.rows, sourceId, migrated: true };
        const offset = i => speechSource(source.slice(0, i)).length;
        const rows = old.rows.map(row => ({ ...row, text: speechSource(row.text), start: offset(row.start), end: offset(row.end) }));
        return { id, rows, sourceId, migrated: true };
    }
}
// A chat may mount dozens of floors at once. Check only keys before loading
// any saved lines, and coalesce simultaneous checks into one IndexedDB read.
let knownDrafts;
export async function hasDraft(id, current) {
    knownDrafts ??= transaction('readonly', store => store.getAllKeys()).then(ids => new Set(ids))
        .finally(() => { knownDrafts = null; });
    const ids = await knownDrafts;
    return ids.has(id) || priorKeys(current, id).some(item => ids.has(item.key));
}
export function putDraft(id, rows, sourceId) {
    return transaction('readwrite', store => {
        const save = store.put({ id, rows, sourceId, modified: Date.now() });
        const count = store.count();
        count.onsuccess = () => {
            let excess = count.result - 500;
            if (excess < 1) return;
            const oldest = store.index('modified').openCursor();
            oldest.onsuccess = () => {
                const cursor = oldest.result;
                if (cursor && excess-- > 0) {
                    cursor.delete();
                    cursor.continue();
                }
            };
        };
        return save;
    });
}
export function clearDrafts() {
    return transaction('readwrite', store => store.clear());
}
