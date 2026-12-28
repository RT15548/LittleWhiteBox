import { normalizeWebSettings } from './web/settings.js';
import { MODEL_COPY, findModel } from './models.js';
import { migrateAssistantPermission, upgradeAgentSettings } from './settings-migration.js';
import { matchesConfigSave, normalizeAgentSettings, normalizeService } from './config.js';

export const SHARED_AGENT_SETTINGS_KEY = 'settings';

let assistantStoragePromise = null;
// Private to the host repository: credentials never travel in a window-wide event.
const receipts = new EventTarget();
// A file contains one complete settings record. Only its last unacknowledged
// upload can still need a notification, even if the originating window closed.
const awaitingReceipt = new WeakMap();

function publishSaved(storage, config, source) {
    awaitingReceipt.delete(storage);
    receipts.dispatchEvent(new CustomEvent('saved', { detail: { config, source } }));
}

function confirmRead(storage, saved) {
    const pending = awaitingReceipt.get(storage);
    if (!pending) return;
    if (saved.updatedAt >= pending.updatedAt && matchesConfigSave(saved, pending.patch)) {
        publishSaved(storage, saved, pending.source);
    } else awaitingReceipt.delete(storage);
}

/** @param {(config: ReturnType<typeof normalizeAgentSettings>, source: unknown) => void} listener */
export function onSharedAgentSettingsSaved(listener) {
    const notify = event => listener(event.detail.config, event.detail.source);
    receipts.addEventListener('saved', notify);
    return () => receipts.removeEventListener('saved', notify);
}

function describeError(error) {
    return error instanceof Error ? error.message : String(error || 'unknown_error');
}

async function resolveStorage(storage) {
    if (storage) return storage;
    assistantStoragePromise ||= import('../../core/server-storage.js')
        .then((storageModule) => storageModule.AssistantStorage)
        .catch((error) => {
            assistantStoragePromise = null;
            throw error;
        });
    return await assistantStoragePromise;
}

export async function readSharedAgentSettings(options = {}) {
    const storage = await resolveStorage(options.storage);
    if (options.verify) {
        await storage.waitForQueuedWrites();
        // If another reader already started the GET, getStrict joins it.
        storage.clearCache();
    }
    const saved = typeof storage?.getStrict === 'function'
        ? await storage.getStrict(SHARED_AGENT_SETTINGS_KEY, null)
        : await storage.get(SHARED_AGENT_SETTINGS_KEY, null);
    const current = upgradeAgentSettings(saved || {});
    if (awaitingReceipt.has(storage)) confirmRead(storage, normalizeAgentSettings(current, options.normalizeOptions));
    return current;
}

function editService(current, { service, id, previous, unconfirmed }) {
    const before = current.services.find(item => item.id === id);
    const stored = JSON.stringify(before ?? null);
    if (stored !== JSON.stringify(previous) && (!unconfirmed || stored !== JSON.stringify(unconfirmed))) {
        throw new Error(MODEL_COPY.stale);
    }
    if (!service) return current.services.filter(item => item.id !== id);
    const next = normalizeService(service);
    if (!next.name || !id || next.id !== id) throw new Error(MODEL_COPY.missingName);
    const others = current.services.filter(item => item.id !== id);
    if (others.some(item => item.name === next.name)) throw new Error('供应商名称已存在。');
    const ids = new Set(others.flatMap(item => item.models.map(model => model.id)));
    const names = new Set();
    for (const model of next.models) {
        if (!model.model || !model.id) throw new Error(MODEL_COPY.missingId);
        if (ids.has(model.id) || names.has(model.model)) throw new Error('模型 ID 已存在。');
        ids.add(model.id);
        names.add(model.model);
    }
    return before ? current.services.map(item => item === before ? next : item) : [...others, next];
}

export function mergeSharedAgentSettings(current = {}, patch = {}, options = {}) {
    const next = normalizeAgentSettings(current, options.normalizeOptions);
    if (patch.serviceEdit) next.services = editService(next, patch.serviceEdit);
    if (patch.selection) {
        const { scope, modelId } = patch.selection;
        if (!scope || (modelId !== null && !findModel(next, modelId))) throw new Error(MODEL_COPY.missing);
        if (scope === 'main') {
            if (!modelId) throw new Error(MODEL_COPY.missing);
            next.mainModelId = modelId;
        } else if (modelId === null) delete next.selections[scope];
        else next.selections[scope] = modelId;
    }
    return normalizeAgentSettings({
        ...next, ...normalizeWebSettings(patch, next),
        workspaceFileName: patch.workspaceFileName ?? next.workspaceFileName,
        compactionPercent: Object.hasOwn(patch, 'compactionPercent') ? patch.compactionPercent : next.compactionPercent,
        updatedAt: Math.max(Number(options.now?.() ?? Date.now()), next.updatedAt + 1),
    }, options.normalizeOptions);
}

export async function loadSharedAgentSettings(options = {}) {
    const saved = await readSharedAgentSettings(options);
    return normalizeAgentSettings(saved || {}, options.normalizeOptions || {});
}

export async function loadSharedAgentSettingsResult(options = {}) {
    try {
        return {
            ok: true,
            config: await loadSharedAgentSettings(options),
            error: '',
        };
    } catch (error) {
        return {
            ok: false,
            config: null,
            error: `共享 Agent API 配置读取失败：${describeError(error)}`,
        };
    }
}

export async function saveSharedAgentSettings(patch = {}, options = {}) {
    const storage = await resolveStorage(options.storage);
    const normalizeOptions = options.normalizeOptions || {};
    /** @type {{ current: ReturnType<typeof normalizeAgentSettings> | null, next: ReturnType<typeof normalizeAgentSettings> | null }} */
    const config = { current: null, next: null };
    try {
        const saved = await storage.updateAndSave(async record => {
            const previous = record[SHARED_AGENT_SETTINGS_KEY] || {};
            config.current = normalizeAgentSettings(upgradeAgentSettings(previous), normalizeOptions);
            confirmRead(storage, config.current);
            config.next = mergeSharedAgentSettings(config.current, patch, options);
            await migrateAssistantPermission(previous, async () =>
                options.permissionStorage ?? (await import('../../core/server-storage.js')).AssistantPermissionStorage);
            record[SHARED_AGENT_SETTINGS_KEY] = config.next;
        }, { silent: options.silent !== false, invalidateOnLostReceipt: true });
        if (saved !== true) throw new Error('共享 Agent API 配置保存失败');
        publishSaved(storage, config.next, options.source);
        return { ok: true, config: config.next };
    } catch (error) {
        if (error?.unconfirmed) {
            awaitingReceipt.set(storage, { updatedAt: config.next.updatedAt, patch, source: options.source });
        }
        return {
            ok: false,
            config: config.current,
            error: describeError(error),
            ...(error?.unconfirmed ? { unconfirmed: true } : {}),
        };
    }
}

export function resetSharedAgentSettingsRepositoryForTests() {
    assistantStoragePromise = null;
}
