import { digest, sourceKey, speechIdentity, speechSource, stableFloor } from './script.js';
import { readingMode } from '../tts-config.js';
import { defaultLanguage } from './voices/languages.js';

// An adopted performance survives voice, prompt and engine changes. Explicit
// regeneration replaces the script. Keep the old fingerprint for migration.
export function playbackKey(source, config) {
    const mode = readingMode(config.studio);
    const skip = config.skipRanges?.length ? config.skipRanges : null;
    const read = mode !== 'agent' && config.readRangesEnabled ? config.readRanges : null;
    return 'v2/' + mode + '/' + source + (skip || read ? '/' + digest([skip, read]) : '');
}
export function draftKey(sourceId, config) {
    const { provider, includeNarration, agent, voices } = config.studio || {};
    const mode = readingMode(config.studio);
    const api = agent?.apiPresets?.[agent.apiIndex ?? 0];
    const options = mode === 'agent'
        ? [provider, agent?.templates?.[agent.templateIndex ?? 0], agent?.tavern, agent?.tavernName, api?.name, api?.model, api?.provider, api?.sharedName]
        : [config.readRangesEnabled, config.readRanges];
    if (mode === 'agent') {
        // Auto-learning a search result is part of playback, not a user edit.
        // Do not invalidate the active script midway through the first line.
        const languages = (voices?.characters || []).filter(c => !c.learned && c.enabled !== false &&
            !voices.groups?.some(g => g.name === c.group && g.enabled === false) &&
            (defaultLanguage(c) || c.ignoreTranslation || Object.keys(c.languageBindings || {}).length))
            .map(c => [c.name, c.aliases, defaultLanguage(c), !!c.ignoreTranslation,
                Object.keys(c.languageBindings || {}).filter(code => c.languageBindings[code]?.[c.provider]?.voiceId).sort()]);
        const policy = agent?.languageMode || 'default';
        if (languages.length || policy !== 'default' || agent?.includeThoughts) {
            options.push(policy, !!agent?.includeThoughts, languages);
        }
    }
    return digest([sourceId, mode, includeNarration === true, config.skipRanges, options]);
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
    const { config } = current;
    const candidates = [config];
    if (config.studio?.fishDefaultsApplied && config.studio.provider === 'fish' && readingMode(config.studio) === 'agent') {
        candidates.push({ ...config, studio: { ...config.studio, provider: undefined } });
    }
    // Early Studio builds used the current character index, and the first
    // build also included the floor. Resolve these only at draft import.
    const { chatId, characterId, groupId, messageId, message } = current;
    const oldKeys = [...new Set([stableFloor(current), messageId])];
    const prior = oldKeys.map(floor => ({
        source: clean, key: playbackKey(digest([chatId, characterId, groupId, floor, message.swipe_id ?? 0,
            message.send_date, speechIdentity(original)]), config),
    }));
    return prior.concat([...new Set([undefined, clean, original])].flatMap(source => candidates.map(candidate => ({
        source: source ?? clean, key: draftKey(sourceKey(current, source), candidate),
    })))).filter(item => item.key !== id);
}

export async function getDraft(id, current) {
    const original = current?.message?.mes;
    const found = await transaction('readonly', store => store.get(id));
    if (found) return found;
    // Pre-upgrade drafts made AFTER Draw ran were indexed by the literal
    // message, including slot IDs. Keep the old recording/version group.
    if (original !== current?.message?.mes || !current || (playbackKey(sourceKey(current), current.config) !== id && draftKey(sourceKey(current), current.config) !== id)) return;
    for (const { source, key } of priorKeys(current, id)) {
        const old = await transaction('readonly', store => store.get(key));
        if (!old?.rows?.length) continue;
        const sourceId = old.sourceId || replyKey(key, old.rows);
        if (source === speechSource(source)) return { ...old, id, sourceId, migrated: true };
        const offset = i => speechSource(source.slice(0, i)).length;
        const rows = old.rows.map(row => ({ ...row, text: speechSource(row.text), start: offset(row.start), end: offset(row.end) }));
        return { ...old, id, rows, sourceId, migrated: true };
    }
}
// A chat may mount dozens of floors at once. Check only keys before loading
// any saved lines, and coalesce simultaneous checks into one IndexedDB read.
let knownDrafts;
export async function hasDraft(id, current) {
    knownDrafts ??= transaction('readonly', store => store.getAllKeys()).then(ids => new Set(ids))
        .finally(() => { knownDrafts = null; });
    const ids = await knownDrafts;
    return ids.has(id) || ids.size > 0 && priorKeys(current, id).some(item => ids.has(item.key));
}
export function putDraft(id, rows, sourceId, coverage, breaks) {
    return transaction('readwrite', store => {
        const save = store.put({ id, rows, sourceId, coverage, breaks, modified: Date.now() });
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
