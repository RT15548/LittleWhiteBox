import { normalizeWebSettings } from './web/settings.js';
import { PROVIDER_OPTIONS } from './provider-resolution.js';
import { AGENT_API_ROLES, agentApiRole } from './api-roles.js';
import { applyPresetLibraryEdit } from './preset-library.js';
import { migrateAssistantPermission, upgradeAgentSettings } from './settings-migration.js';
import {
    AGENT_SETTINGS_CONFIG_VERSION,
    normalizeAgentSettings,
} from './config.js';

export const SHARED_AGENT_SETTINGS_KEY = 'settings';

let assistantStoragePromise = null;
// Private to the host repository: credentials never travel in a window-wide event.
const receipts = new EventTarget();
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
    const saved = typeof storage?.getStrict === 'function'
        ? await storage.getStrict(SHARED_AGENT_SETTINGS_KEY, null)
        : await storage.get(SHARED_AGENT_SETTINGS_KEY, null);
    return upgradeAgentSettings(saved || {});
}

export function mergeSharedAgentSettings(current = {}, patch = {}, options = {}) {
    const normalizeOptions = options.normalizeOptions || {};
    const normalizedCurrent = normalizeAgentSettings(current || {}, normalizeOptions);
    const requestedUpdatedAt = Number(options.now?.() ?? Date.now());
    const updatedAt = Math.max(
        Number.isFinite(requestedUpdatedAt) ? requestedUpdatedAt : 0,
        Number(normalizedCurrent.updatedAt || 0) + 1,
    );
    if (patch.presetLibraryEdit) {
        return normalizeAgentSettings({ ...applyPresetLibraryEdit(normalizedCurrent, patch.presetLibraryEdit), updatedAt }, normalizeOptions);
    }
    if (patch.presetSelection) {
        const { presetName, field, value } = patch.presetSelection;
        if (presetName !== normalizedCurrent.currentPresetName) throw new Error('当前预设已改变，请重新选择。');
        const preset = normalizedCurrent.mainConfig;
        const valid = field === 'model' ? preset.savedModels.includes(value)
            : field === 'provider' && PROVIDER_OPTIONS.some(option => option.value === value);
        if (!valid) throw new Error('该选项已不在当前预设中，请重新选择。');
        return { ...normalizedCurrent, mainConfig: { ...preset, [field]: value }, updatedAt };
    }
    const presets = patch.presets ?? normalizedCurrent.presets;
    let formChanges = {};
    if (patch.formWrite) {
        const { role, name, preset } = patch.formWrite;
        const { formKey, presetKey } = AGENT_API_ROLES.find(item => item.value === agentApiRole(role));
        formChanges = { [formKey]: preset, [presetKey]: Object.hasOwn(presets, name) ? name : '',
            ...(role === 'delegate' && { delegateConfigured: true }) };
    }
    const next = normalizeAgentSettings({
        ...normalizedCurrent,
        logisticsPresetName: patch.logisticsPresetName ?? normalizedCurrent.logisticsPresetName,
        compactionApi: patch.compactionApi ?? normalizedCurrent.compactionApi,
        executionApis: patch.executionApi
            ? { ...normalizedCurrent.executionApis, [patch.executionApi.scope]: agentApiRole(patch.executionApi.role) }
            : normalizedCurrent.executionApis,
        workspaceFileName: patch.workspaceFileName ?? normalizedCurrent.workspaceFileName,
        ...normalizeWebSettings(patch, normalizedCurrent),
        currentPresetName: patch.currentPresetName ?? normalizedCurrent.currentPresetName,
        delegatePresetName: patch.delegatePresetName ?? normalizedCurrent.delegatePresetName,
        ...formChanges,
        presets,
        updatedAt,
        configVersion: AGENT_SETTINGS_CONFIG_VERSION,
    }, normalizeOptions);
    for (const { presetKey } of AGENT_API_ROLES) {
        if (next[presetKey] && !Object.hasOwn(next.presets, next[presetKey])) throw new Error('所选预设已不存在，请重新选择。');
    }
    return next;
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
            config.next = mergeSharedAgentSettings(config.current, patch, options);
            await migrateAssistantPermission(previous, async () =>
                options.permissionStorage ?? (await import('../../core/server-storage.js')).AssistantPermissionStorage);
            record[SHARED_AGENT_SETTINGS_KEY] = config.next;
        }, { silent: options.silent !== false });
        if (saved !== true) throw new Error('共享 Agent API 配置保存失败');
        receipts.dispatchEvent(new CustomEvent('saved', { detail: { config: config.next, source: options.source } }));
        return { ok: true, config: config.next };
    } catch (error) {
        return {
            ok: false,
            config: config.current,
            error: describeError(error),
        };
    }
}

export function resetSharedAgentSettingsRepositoryForTests() {
    assistantStoragePromise = null;
}
