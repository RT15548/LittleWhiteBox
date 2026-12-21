import { DEFAULT_PERMISSION_MODE, normalizePermissionMode } from './model-fields.js';
import { normalizeAgentSettings, normalizeAgentPreset, normalizePresetName } from './settings-v8.js';
import { normalizeWebSettings } from './web/settings.js';
import { DEFAULT_MODEL_LIST_AUTH } from './model-list-auth.js';
import { vertexRuntimeFields } from './vertex-config.js';
import { normalizeApiBaseUrl } from '../../shared/common/openai-url-utils.js';


export const AGENT_SETTINGS_CONFIG_VERSION = 9;

// Read legacy feature choices in the host while the original named bindings
// still exist. No role aliases are kept in the new model catalogue.
let legacySelections = () => ({});
export function registerLegacySelections(read) { legacySelections = read; }

export function upgradeAgentSettings(value = {}) {
    if (value.configVersion === AGENT_SETTINGS_CONFIG_VERSION) return value;
    if (value.configVersion > AGENT_SETTINGS_CONFIG_VERSION) throw new Error('模型配置版本较新，请更新小白X。');
    const empty = !value.configVersion && !value.presets && !value.modelConfigs && !value.provider;
    const flat = !value.configVersion && !value.modelConfigs && (value.presets || value.provider)
        && !Object.values(value.presets ?? {}).some(preset => preset?.modelConfigs);
    const old = empty ? value : flat ? upgradeNamedSettings(value) : upgradeToNamed(value);
    const services = [];
    const active = new Map();
    for (const [name, raw] of Object.entries(old.presets ?? {})) {
        const { provider, baseUrl, apiKey, vertex, modelListAuth, model, contextWindows, ...fields } = normalizeAgentPreset(raw);
        const id = 's8-' + services.length;
        // A v8 list was a discovery cache shared by every model at the URL,
        // not a selection. Migrate only the model configured for this protocol.
        delete fields.savedModels;
        const wire = model.trim();
        const models = wire ? [{ id: id + '-0', model: wire, ...fields, contextWindow: contextWindows[wire] }] : [];
        services.push({ id, name, provider, baseUrl, apiKey, vertex, modelListAuth, models });
        if (wire) active.set(name, models[0].id);
    }
    const bindings = { delegate: active.get(old.delegatePresetName), logistics: active.get(old.logisticsPresetName) };
    // Absent = follow main. An explicitly unconfigured or deleted target stays unconfigured.
    const selections = {};
    const scopes = { ...old.executionApis, ...legacySelections(), compaction: old.compactionApi };
    if (!empty) Object.assign(scopes, { assistantDelegate: 'delegate', ebookReview: 'delegate', tavernMaintenance: 'delegate' });
    for (const [scope, role] of Object.entries(scopes)) {
        if (role && role !== 'main') selections[scope] = bindings[role] ?? '';
    }
    return {
        configVersion: AGENT_SETTINGS_CONFIG_VERSION, updatedAt: old.updatedAt, workspaceFileName: old.workspaceFileName,
        services, mainModelId: active.get(old.currentPresetName) ?? '', selections, compactionPercent: old.compactionPercent,
        ...normalizeWebSettings(old),
    };
}

export const ASSISTANT_PERMISSION_KEY = 'permissionMode';

// Frozen settings v1: each named preset contained provider + modelConfigs[provider].
// Compatibility owner: saved Assistant settings (including pre-version records).
// Remove when v1 settings files are no longer accepted at the repository boundary.
const V1_CONNECTION_DEFAULTS = Object.freeze({
    'openai-compatible': { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', toolMode: 'tagged-json' },
    'openai-responses': { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4.1-mini' },
    'sillytavern-openai-compatible': { baseUrl: '', model: 'gpt-4o-mini', toolMode: 'tagged-json' },
    'sillytavern-claude': { baseUrl: '', model: 'claude-sonnet-4-0' },
    'sillytavern-google': { baseUrl: '', model: 'gemini-2.5-pro' },
    anthropic: { baseUrl: 'https://api.anthropic.com', model: 'claude-sonnet-4-0' },
    google: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-2.5-pro' },
    'google-vertex': { baseUrl: '', model: 'gemini-3.8-flash' },
});

function upgradePresetV1(preset = {}, fallbackProvider = 'openai-compatible') {
    const { modelConfigs = {}, ...rest } = preset;
    const provider = preset.provider || fallbackProvider;
    const active = modelConfigs[provider] || {};
    return {
        ...rest, provider,
        apiKey: '', temperature: 1, maxTokens: 32000, sendTemperature: true,
        toolMode: 'native', reasoning: {}, sampling: {},
        modelListAuth: ['google', 'sillytavern-google'].includes(provider) ? 'x-goog-api-key' : 'x-api-key',
        ...V1_CONNECTION_DEFAULTS[provider],
        ...active,
        // These are extra fields, not alternative connection/model values.
        vertex: { authMode: 'relay', projectId: '', location: 'global', serviceAccountJson: '', streamFunctionCallArguments: true,
            ...modelConfigs['google-vertex']?.vertex },
    };
}

function upgradeSettingsV1(value) {
    const { modelConfigs, ...rest } = value;
    const name = value.currentPresetName || value.presetName || '默认';
    const presets = value.presets || (modelConfigs ? { [name]: value } : {});
    return {
        ...rest,
        configVersion: 2,
        presets: Object.fromEntries(Object.entries(presets).map(([key, preset]) => [key, upgradePresetV1(preset)])),
        ...(value.delegateConfig?.provider || value.delegateConfig?.modelConfigs
            ? { delegateConfig: upgradePresetV1(value.delegateConfig, presets[value.delegatePresetName || name]?.provider) } : {}),
    };
}

// Settings v1/v2 persisted native discovery defaults. Reset those existing
// presets once at the read/import boundary; v3 keeps subsequent manual choices.
// Remove with v1/v2 import support. No credentials or generation fields change.
function upgradeToNamed(value) {
    if (value.configVersion === 8) return upgradeNamedSettings(value);
    // v6 already persisted named bindings. v7 also persisted independent forms.
    // Remove these readers when settings from these releases are no longer accepted.
    if (value.configVersion === 6) return upgradeNamedSettings(value);
    if (value.configVersion === 7) return upgradeRoleFormsV7(value);
    const previous = [2, 3, 4, 5].includes(value.configVersion) ? value : upgradeSettingsV1(value);
    const resetDiscovery = preset => ({ ...preset, modelListAuth: DEFAULT_MODEL_LIST_AUTH });
    const current = { ...previous };
    delete current.jsApiPermission;
    const upgradePreset = ({ permissionMode: _legacyPermission, ...preset }) =>
        previous.configVersion === 2 ? resetDiscovery(preset) : preset;
    return upgradeRoleBindingsV5({
        ...current,
        configVersion: 5,
        presets: Object.fromEntries(Object.entries(previous.presets || {}).filter(([, preset]) =>
            preset && typeof preset === 'object').map(([name, preset]) => [name, upgradePreset(preset)])),
        ...(previous.delegateConfig ? { delegateConfig: upgradePreset(previous.delegateConfig) } : {}),
    });
}

// The editor can offer a default, but strict readers such as drawing need
// the requested name to reject a missing binding before making a paid call.
function upgradeNamedSettings(value) {
    const settings = normalizeAgentSettings(value);
    if (value.configVersion === 8 && value.presets) {
        if (!Object.keys(value.presets).length) settings.presets = {};
        if (!value.currentPresetName) settings.currentPresetName = '';
    }
    if (value.currentPresetName) settings.currentPresetName = normalizePresetName(value.currentPresetName);
    return settings;
}

// An incomplete connection (including Vertex service accounts) cannot identify
// a preset by URL and key. In that case only reuse a complete configuration match.
function migrationCandidate(name, source) {
    const preset = normalizeAgentPreset(source);
    const vertex = vertexRuntimeFields(preset.provider, preset);
    const url = normalizeApiBaseUrl(vertex.baseUrl ?? source.baseUrl);
    const key = vertex.apiKey ?? preset.apiKey;
    const identity = url && key ? JSON.stringify([url, key]) : JSON.stringify(preset);
    return { name, identity, model: preset.model.trim() };
}

// v7 forms were independent of the library. A matching saved connection now
// owns all settings, including model and generation parameters.
function upgradeRoleFormsV7(value) {
    const presets = { ...value.presets };
    const library = Object.entries(presets).map(([name, preset]) => migrationCandidate(name, preset));
    function migrate(name, form, enabled = true) {
        const bound = name && Object.hasOwn(presets, name) ? name : '';
        if (!form || !Object.keys(form).length) return enabled ? name : '';
        const candidate = migrationCandidate('', form);
        const matches = library.filter(entry => entry.identity === candidate.identity);
        const existing = matches.find(entry => entry.name === bound)
            ?? matches.find(entry => entry.model === candidate.model)
            ?? matches[0];
        if (existing) return enabled ? existing.name : '';

        const label = `旧版导入 · ${candidate.model || '未设置模型'}`;
        let imported = label;
        for (let i = 2; Object.hasOwn(presets, imported); i++) imported = `${label} ${i}`;
        presets[imported] = form;
        library.push({ ...candidate, name: imported });
        return enabled ? imported : '';
    }
    return upgradeNamedSettings({
        ...value, presets,
        currentPresetName: migrate(value.currentPresetName, value.mainConfig),
        delegatePresetName: migrate(value.delegatePresetName, value.delegateConfig, value.delegateConfigured !== false),
        logisticsPresetName: migrate(value.logisticsPresetName, value.logisticsConfig),
    });
}

// Frozen v5: named main presets, an independent delegateConfig and logisticsConfig.
// Convert at the saved-settings boundary; remove with v1–v5 import support.
function upgradeRoleBindingsV5(value) {
    const { delegateConfig, delegateConfigured, logisticsConfig, ...current } = value;
    const presets = Object.keys(current.presets).length ? current.presets : normalizeAgentSettings({}).presets;
    const main = current.currentPresetName || Object.keys(presets)[0];
    const baseName = Object.hasOwn(presets, current.delegatePresetName) ? current.delegatePresetName : main;
    const base = presets[baseName];
    const independent = delegateConfig && Object.keys(delegateConfig).length ? { ...base, ...delegateConfig } : null;
    const configured = delegateConfigured === true || delegateConfigured !== false && (
        baseName !== main || independent && JSON.stringify(normalizeAgentPreset(independent)) !== JSON.stringify(normalizeAgentPreset(base))
    );
    return upgradeRoleFormsV7({ ...current, presets, currentPresetName: main,
        ...(delegateConfig && {
            tavilyApiKey: current.tavilyApiKey || delegateConfig.tavilyApiKey,
            tavilyBaseUrl: current.tavilyBaseUrl || delegateConfig.tavilyBaseUrl,
        }),
        delegateConfig: independent || (configured ? base : null),
        delegateConfigured: Boolean(configured),
        delegatePresetName: independent ? '' : baseName,
        logisticsConfig,
        logisticsPresetName: '',
    });
}

// Permission was preset-owned in v1–v4. v1–v3 also had a JS gate;
// a disabled gate must not turn into unconfirmed JS execution during upgrade.
// Remove legacy extraction when these settings files are no longer supported.
export function readLegacyAssistantPermissionMode(legacy = {}) {
    if ([5, 6, 7, 8, AGENT_SETTINGS_CONFIG_VERSION].includes(legacy.configVersion)
        || (legacy.configVersion !== 4 && legacy.jsApiPermission !== 'allow')) return normalizePermissionMode();
    const activeName = normalizePresetName(legacy.currentPresetName);
    const presets = Object.fromEntries(Object.entries(legacy.presets || {}).filter(([, preset]) =>
        preset && typeof preset === 'object').map(([name, preset]) => [normalizePresetName(name), preset]));
    const activePreset = Object.hasOwn(presets, activeName) ? presets[activeName] : Object.values(presets)[0];
    return normalizePermissionMode((activePreset ?? legacy).permissionMode);
}

// The first API save can come from another panel. Copy a legacy full mode
// before discarding preset permissions, without overwriting a newer choice.
export async function migrateAssistantPermission(legacy, getStorage) {
    const mode = readLegacyAssistantPermissionMode(legacy);
    if (mode === DEFAULT_PERMISSION_MODE) return;
    const storage = await getStorage();
    if (await storage.getStrict(ASSISTANT_PERMISSION_KEY) !== null) return;
    await storage.updateAndSave(record => {
        record[ASSISTANT_PERMISSION_KEY] ??= mode;
    }, { silent: false });
}
