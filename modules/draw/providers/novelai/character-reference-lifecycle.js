import contract from './character-reference-contract.cjs';
import { deleteCharacterReferenceFile } from './character-reference-files.js';
import { observeBackgroundTask } from '../../../../shared/common/async-errors.js';

// Immutable files: page tasks hold candidate names; cleanup waits for backend
// work to finish. No cross-tab locks and no housekeeping on the save path.
const PREFIX = 'lwb:novel-reference-cleanup:';
const GRACE_MS = 12000; // Longer than the character editor's ten-second Undo.
const RETRY_MS = 30000;
const held = new Map();
const pending = new Map();
let cleanup;
let timer;
let sweeping = false;
let rescan = false;

function keyFor(owner, name) {
    return `${PREFIX}${encodeURIComponent(owner)}:${name}`;
}

export function holdNovelReferenceFiles(owner, files) {
    const keys = [...new Set(files)].map(file => keyFor(owner, file));
    for (const key of keys) held.set(key, (held.get(key) || 0) + 1);
    return () => {
        for (const key of keys) {
            const count = held.get(key);
            if (count > 1) held.set(key, count - 1);
            else held.delete(key);
        }
    };
}

function schedule(delay) {
    if (sweeping) { rescan = true; return; }
    clearTimeout(timer);
    timer = setTimeout(() => observeBackgroundTask(sweep(), { source: import.meta.url, operation: 'cleanupNovelReferences' }), delay);
}

function persist(key, value) {
    try {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, String(value));
    } catch (error) {
        // The in-memory queue still runs; storage failure cannot reject a save.
        console.warn('[Draw] 清理记录暂存于当前页面', error);
    }
}

async function sweep() {
    if (!cleanup || sweeping) return;
    sweeping = true;
    const { getOwner, getHeaders, readBindings, hasPendingWork } = cleanup;
    const owner = getOwner();
    let retry = false;
    try {
        const due = [...pending.entries()].filter(([key, entry]) =>
            entry.owner === owner && entry.deadline <= Date.now() && !held.has(key));
        if (due.length) {
            if (await hasPendingWork()) retry = true;
            else {
                // One settings read for the entire cleanup batch.
                const bindings = await readBindings();
                for (const [key, entry] of due) {
                    if (getOwner() !== owner || held.has(key) || pending.get(key) !== entry) continue;
                    try {
                        if (!bindings.has(entry.name)) await deleteCharacterReferenceFile(entry.name, getHeaders());
                        if (pending.get(key) === entry) {
                            pending.delete(key);
                            persist(key, null);
                        }
                    } catch (error) {
                        retry = true;
                        console.warn('[Draw] 角色参考图清理将重试', error);
                    }
                }
            }
        }
    } catch (error) {
        retry = true;
        console.warn('[Draw] 角色参考图清理将重试', error);
    } finally {
        sweeping = false;
        const remaining = [...pending.values()].filter(entry => entry.owner === owner);
        if (rescan) { rescan = false; schedule(0); }
        else if (remaining.length) {
            schedule(retry ? RETRY_MS : Math.min(...remaining.map(entry =>
                entry.deadline > Date.now() ? entry.deadline - Date.now() : RETRY_MS)));
        }
    }
}

export function resumeNovelReferenceCleanup(options) {
    cleanup = options;
    const owner = options.getOwner();
    const prefix = keyFor(owner, '');
    try {
        for (const key of Object.keys(localStorage).filter(key => key.startsWith(prefix))) {
            const name = key.slice(prefix.length);
            if (!contract.isCharacterReferenceFile(name) || pending.has(key)) continue;
            pending.set(key, { owner, name, deadline: Number(localStorage.getItem(key)) || 0 });
        }
    } catch (error) { console.warn('[Draw] 无法恢复角色参考图清理记录', error); }
    if (pending.size) schedule(0);
}

export function queueNovelReferenceCleanup(owner, files) {
    for (const name of new Set(files)) {
        const key = keyFor(owner, name);
        const deadline = Date.now() + GRACE_MS;
        pending.set(key, { owner, name, deadline });
        persist(key, deadline);
    }
    if (files.length) schedule(0);
}

// A confirmed binding no longer needs orphan cleanup, including after reload.
export function cancelNovelReferenceCleanup(owner, name) {
    const key = keyFor(owner, name);
    pending.delete(key);
    persist(key, null);
    if (!pending.size) clearTimeout(timer);
}
