import { normalizeWebApiKey, normalizeWebBaseUrl, normalizeWebSettings } from './web/settings.js';
import { normalizeReasoningConfig } from './reasoning-config.js';
import { normalizeSampling } from './sampling.js';
import { normalizeAgentApiKey } from './provider-auth.js';
import { normalizeSavedModels } from './model-catalog.js';
import { DEFAULT_MODEL_LIST_AUTH } from './model-list-auth.js';
import { normalizeVertexConfig } from './vertex-config.js';
import { AGENT_API_LABELS, agentApiRole, rolePreset } from './api-roles.js';

export const DEFAULT_PROVIDER = 'openai-compatible';
export const DEFAULT_PRESET_NAME = '默认';
export const LOGISTICS_API_LABEL = AGENT_API_LABELS.logistics;

function logisticsSettings(settings) {
    return {
        logisticsPresetName: String(settings.logisticsPresetName || ''),
        compactionApi: agentApiRole(settings.compactionApi ?? 'main'),
        executionApis: Object.fromEntries(Object.entries(settings.executionApis || {}).map(([scope, role]) => [scope, agentApiRole(role)])),
    };
}

export const DEFAULT_PERMISSION_MODE = 'default';
export const AGENT_PERMISSION_MODE_LABEL = '执行权限';
export const DEFAULT_MAX_TOKENS = 32000;
export const AGENT_SETTINGS_CONFIG_VERSION = 7;
export const AGENT_PERMISSION_MODE_OPTIONS = Object.freeze([
    { value: 'default', label: '默认权限' },
    { value: 'full', label: '完全权限' },
]);
const IMAGE_INPUT_LABEL = '模型支持识图';
export const AGENT_IMAGE_INPUT_COPY = Object.freeze({
    label: IMAGE_INPUT_LABEL,
    requestFailed: `可在 API 预设里关闭「${IMAGE_INPUT_LABEL}」。`,
});

export function buildDefaultPreset() {
    return normalizeAgentPreset();
}

export function normalizePermissionMode(value) {
    return value === 'full' ? 'full' : DEFAULT_PERMISSION_MODE;
}

export function normalizeMaxTokens(value, fallback = DEFAULT_MAX_TOKENS) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric <= 0) {
        const fallbackNumeric = Number(fallback);
        return Number.isFinite(fallbackNumeric) && fallbackNumeric > 0
            ? Math.floor(fallbackNumeric)
            : DEFAULT_MAX_TOKENS;
    }
    return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(numeric));
}

export function normalizePresetName(value) {
    const normalized = String(value || '').trim();
    return normalized || DEFAULT_PRESET_NAME;
}

// A preset owns one complete set of fields. Provider selection never supplies
// replacement values; adapters project only the fields their protocol accepts.
export function normalizeAgentPreset(source = {}) {
    return {
        provider: normalizeProvider(source.provider),
        baseUrl: String(source.baseUrl ?? 'https://api.openai.com/v1'),
        model: String(source.model ?? 'gpt-4o-mini'),
        savedModels: normalizeSavedModels(source.savedModels),
        apiKey: normalizeAgentApiKey(source.apiKey),
        vertex: normalizeVertexConfig(source.vertex),
        modelListAuth: String(source.modelListAuth ?? DEFAULT_MODEL_LIST_AUTH),
        temperature: source.temperature ?? 1,
        maxTokens: normalizeMaxTokens(source.maxTokens),
        sendTemperature: source.sendTemperature !== false,
        toolMode: String(source.toolMode ?? 'tagged-json'),
        imageInput: source.imageInput !== false,
        reasoning: normalizeReasoningConfig(source.reasoning),
        sampling: normalizeSampling(source.sampling),
    };
}

function normalizeProvider(provider) {
    return typeof provider === 'string' && provider.trim() ? provider : DEFAULT_PROVIDER;
}

function buildPresetSource(input = {}, legacyPresetName) {
    if (input && typeof input.presets === 'object' && input.presets) {
        return input.presets;
    }
    if (input?.provider) {
        return {
            [legacyPresetName]: input,
        };
    }
    return {};
}

function normalizePresets(input = {}, legacyPresetName) {
    const presetSource = buildPresetSource(input, legacyPresetName);
    const presets = Object.fromEntries(Object.entries(presetSource)
        .filter(([, preset]) => preset && typeof preset === 'object')
        .map(([name, preset]) => [normalizePresetName(name), normalizeAgentPreset(preset)]));

    if (!Object.keys(presets).length && !Object.hasOwn(input, 'mainConfig')) {
        presets[DEFAULT_PRESET_NAME] = buildDefaultPreset();
    }

    return presets;
}

function resolveCurrentPresetName(presets, requestedName) {
    if (requestedName === '') return '';
    const normalizedName = normalizePresetName(requestedName);
    return Object.hasOwn(presets, normalizedName) ? normalizedName : Object.keys(presets)[0] || '';
}

function resolveLegacyTavilyValue(input = {}, legacyPresetName, currentPresetName, fieldName, normalizeValue) {
    const direct = normalizeValue(input?.[fieldName]);
    if (direct) return direct;

    const presetSource = buildPresetSource(input, legacyPresetName);
    const checkedPresetNames = [
        currentPresetName,
        legacyPresetName,
        input?.currentPresetName,
        input?.delegatePresetName,
        ...Object.keys(presetSource || {}),
    ].map(normalizePresetName);
    const seen = new Set();
    for (const presetName of checkedPresetNames) {
        if (seen.has(presetName)) continue;
        seen.add(presetName);
        const value = normalizeValue(presetSource?.[presetName]?.[fieldName]);
        if (value) return value;
    }

    return normalizeValue(input?.delegateConfig?.[fieldName]);
}

function resolveLegacyTavilyBaseUrl(input = {}, legacyPresetName, currentPresetName) {
    const normalizeRaw = (value) => String(value || '').trim();
    if (normalizeRaw(input?.tavilyBaseUrl)) {
        return normalizeWebBaseUrl(input.tavilyBaseUrl);
    }

    const presetSource = buildPresetSource(input, legacyPresetName);
    const checkedPresetNames = [
        currentPresetName,
        legacyPresetName,
        input?.currentPresetName,
        input?.delegatePresetName,
        ...Object.keys(presetSource || {}),
    ].map(normalizePresetName);
    const seen = new Set();
    for (const presetName of checkedPresetNames) {
        if (seen.has(presetName)) continue;
        seen.add(presetName);
        const value = presetSource?.[presetName]?.tavilyBaseUrl;
        if (normalizeRaw(value)) return normalizeWebBaseUrl(value);
    }

    if (normalizeRaw(input?.delegateConfig?.tavilyBaseUrl)) {
        return normalizeWebBaseUrl(input.delegateConfig.tavilyBaseUrl);
    }
    return normalizeWebBaseUrl();
}

function resolveGlobalTavilySettings(input = {}, legacyPresetName, currentPresetName) {
    return {
        tavilyApiKey: resolveLegacyTavilyValue(input, legacyPresetName, currentPresetName, 'tavilyApiKey', normalizeWebApiKey),
        tavilyBaseUrl: resolveLegacyTavilyBaseUrl(input, legacyPresetName, currentPresetName),
    };
}

export function normalizeAgentSettings(saved = {}, options = {}) {
    const {
        defaultWorkspaceFileName = '',
        normalizeWorkspaceName = (value) => String(value || ''),
    } = options;
    const legacyPresetName = normalizePresetName(saved.currentPresetName || saved.presetName || DEFAULT_PRESET_NAME);
    const presets = normalizePresets(saved, legacyPresetName);
    const currentPresetName = resolveCurrentPresetName(presets, saved.currentPresetName);
    const delegatePresetName = String(saved.delegatePresetName || '');
    const values = { ...saved, currentPresetName, presets };
    const mainConfig = normalizeAgentPreset(rolePreset(values));
    const delegate = Object.hasOwn(saved, 'delegateConfig') ? saved.delegateConfig : rolePreset(values, 'delegate');
    const delegateConfig = delegate ? normalizeAgentPreset(delegate) : null;
    const logistics = rolePreset(values, 'logistics');
    const webSettings = normalizeWebSettings(saved, resolveGlobalTavilySettings(saved, legacyPresetName, currentPresetName));

    return {
        workspaceFileName: normalizeWorkspaceName(saved.workspaceFileName || defaultWorkspaceFileName),
        currentPresetName,
        ...logisticsSettings(saved),
        delegatePresetName,
        mainConfig,
        delegateConfig,
        delegateConfigured: Boolean(delegateConfig?.model.trim()) && saved.delegateConfigured !== false,
        logisticsConfig: logistics ? normalizeAgentPreset(logistics) : null,
        presets,
        ...webSettings,
        updatedAt: Number(saved.updatedAt) || 0,
        configVersion: AGENT_SETTINGS_CONFIG_VERSION,
    };
}

export function normalizeAgentConfig(config = {}) {
    const settings = normalizeAgentSettings(config);
    return {
        ...settings.mainConfig, ...settings,
        presetDraftName: settings.currentPresetName,
        presetNames: Object.keys(settings.presets),
    };
}

export const normalizeAssistantSettings = normalizeAgentSettings;
export const normalizeAssistantConfig = normalizeAgentConfig;
