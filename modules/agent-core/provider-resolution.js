import {
    DEFAULT_PRESET_NAME,
    LOGISTICS_API_LABEL,
    normalizeAgentConfig,
    normalizeMaxTokens,
    normalizePresetName,
} from './config.js';
import { normalizeWebSettings } from './web/settings.js';
import { normalizeModelListAuth, supportsModelListAuth } from './model-list-auth.js';
import { VERTEX_PROVIDER, VERTEX_LABEL, vertexRuntimeFields } from './vertex-config.js';
import {
    resolveRuntimeReasoning,
} from './reasoning-capabilities.js';

export const AGENT_REQUEST_TIMEOUT_MS = 15 * 60 * 1000;

export const TOOL_MODE_OPTIONS = Object.freeze([
    { value: 'native', label: '原生 Tool Calling' },
    { value: 'tagged-json', label: 'Tagged JSON 兼容模式' },
]);

export const PROVIDER_OPTIONS = Object.freeze([
    { value: 'openai-responses', label: 'OpenAI Responses' },
    { value: 'openai-compatible', label: 'OpenAI 兼容' },
    { value: 'sillytavern-openai-compatible', label: '酒馆 OpenAI 兼容', directProvider: 'openai-compatible' },
    { value: 'sillytavern-claude', label: '酒馆 Claude', directProvider: 'anthropic' },
    { value: 'sillytavern-google', label: '酒馆 Google AI', directProvider: 'google' },
    { value: 'anthropic', label: 'Anthropic' },
    { value: 'google', label: 'Google AI' },
    { value: VERTEX_PROVIDER, label: VERTEX_LABEL },
]);

export function getDirectProvider(provider) {
    return PROVIDER_OPTIONS.find(item => item.value === provider)?.directProvider;
}

export function isSillyTavernProvider(provider = '') {
    return Boolean(getDirectProvider(provider));
}

export function normalizeTemperature(value, fallback = 1) {
    const raw = typeof value === 'string' && !value.trim() ? fallback : value;
    const numeric = Number(raw);
    if (!Number.isFinite(numeric)) return normalizeTemperature(fallback, 1);
    return Math.max(0, Math.min(2, numeric));
}

export function shouldSendTemperature(providerConfig = {}) {
    return providerConfig.sendTemperature !== false;
}

export function resolveTemperature(providerConfig = {}) {
    return shouldSendTemperature(providerConfig)
        ? normalizeTemperature(providerConfig.temperature, 1)
        : undefined;
}

export function getProviderLabel(provider = '', labels = {}) {
    if (labels && typeof labels === 'object' && labels[provider]) {
        return labels[provider];
    }
    return PROVIDER_OPTIONS.find((item) => item.value === provider)?.label || provider || '未配置';
}

export function getToolModeLabel(providerConfig = {}) {
    const provider = String(providerConfig.provider || '').trim();
    if (provider === 'openai-compatible' || provider === 'sillytavern-openai-compatible') {
        return providerConfig.toolMode === 'tagged-json'
            ? 'Tagged JSON 兼容模式'
            : '原生 Tool Calling';
    }
    return 'Provider 原生工具';
}

export function resolveActiveProviderConfig(configValue = {}, options = {}) {
    const config = normalizeAgentConfig(configValue || {});
    const requested = normalizePresetName(options.presetName || config.currentPresetName || DEFAULT_PRESET_NAME);
    const mainName = Object.hasOwn(config.presets, requested) ? requested : config.currentPresetName;
    const [name, preset] = options.role === 'logistics' ? [LOGISTICS_API_LABEL, config.logisticsConfig]
        : options.role === 'delegate' ? [config.delegatePresetName, config.delegateConfig] : [mainName, config.presets[mainName]];
    if (options.role === 'logistics' && !preset?.model.trim()) throw new Error(`请先在 API 配置中填写并保存${LOGISTICS_API_LABEL}的模型。`);
    return resolveAgentPreset(preset, config, name, options.timeoutMs);
}

export function resolveAgentPreset(providerConfig, settings, name, timeoutMs = AGENT_REQUEST_TIMEOUT_MS) {
    const { provider } = providerConfig;
    const context = { provider, baseUrl: providerConfig.baseUrl, model: providerConfig.model, maxTokens: providerConfig.maxTokens };
    return {
        currentPresetName: name,
        provider,
        baseUrl: String(providerConfig.baseUrl || ''),
        model: String(providerConfig.model || ''),
        apiKey: String(providerConfig.apiKey || ''),
        ...vertexRuntimeFields(provider, providerConfig),
        ...(supportsModelListAuth(provider) ? { modelListAuth: normalizeModelListAuth(providerConfig.modelListAuth, provider) } : {}),
        ...normalizeWebSettings(settings),
        temperature: resolveTemperature(providerConfig),
        sendTemperature: shouldSendTemperature(providerConfig),
        maxTokens: normalizeMaxTokens(providerConfig.maxTokens),
        timeoutMs: Number(timeoutMs) || AGENT_REQUEST_TIMEOUT_MS,
        toolMode: providerConfig.toolMode || 'native',
        reasoning: resolveRuntimeReasoning(context, providerConfig.reasoning),
        sampling: providerConfig.sampling,
    };
}
