import contract from '../../shared/reference-image-contract.cjs';
import { deleteCharacterReferenceFile } from './character-reference-files.js';
import { observeBackgroundTask } from '../../../../shared/common/async-errors.js';

// Immutable files: tasks hold candidate names until backend work takes over.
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
    const locks = globalThis.navigator?.locks;
    for (const key of keys) {
        const entry = held.get(key) || { count: 0 };
        if (!entry.count && locks) {
            const done = new Promise(resolve => { entry.unlock = resolve; });
            observeBackgroundTask(locks.request(key, { mode: 'shared' }, () => done),
                { source: import.meta.url, operation: 'holdNovelReferenceFiles' });
        }
        entry.count++;
        held.set(key, entry);
    }
    let released = false;
    return () => {
        if (released) return;
        released = true;
        for (const key of keys) {
            const entry = held.get(key);
            if (--entry.count) continue;
            held.delete(key);
            entry.unlock?.();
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
                const bindings = await readBindings(due.map(([, entry]) => entry.name));
                for (const [key, entry] of due) {
                    if (getOwner() !== owner || held.has(key) || pending.get(key) !== entry) continue;
                    try {
                        if (!bindings.has(entry.name)) {
                            const remove = async () => {
                                if (held.has(key) || getOwner() !== owner || pending.get(key) !== entry) return false;
                                await deleteCharacterReferenceFile(entry.name, getHeaders());
                                return true;
                            };
                            const locks = globalThis.navigator?.locks;
                            const removed = locks
                                ? await locks.request(key, { ifAvailable: true }, lock => lock && remove())
                                : await remove();
                            if (!removed) continue;
                        }
                        if (pending.get(key) === entry) {
                            pending.delete(key);
                            persist(key, null);
                        }
                    } catch (error) {
                        retry = true;
                        console.warn('[Draw] 参考图清理将重试', error);
                    }
                }
            }
        }
    } catch (error) {
        retry = true;
        console.warn('[Draw] 参考图清理将重试', error);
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
            if (!contract.isStoredReferenceFile(name) || pending.has(key)) continue;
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
