import { normalizeAgentConfig, normalizeMaxTokens, normalizeModel } from './config.js';
import { connectionFor, findModel, selectedModelId, MODEL_COPY } from './models.js';
import { normalizeWebSettings } from './web/settings.js';
import { normalizeModelListAuth, supportsModelListAuth } from './model-list-auth.js';
import { VERTEX_PROVIDER, VERTEX_LABEL, vertexRuntimeFields } from './vertex-config.js';
import toolModeContract from './tool-mode-contract.cjs';
import {
    resolveRuntimeReasoning,
} from './reasoning-capabilities.js';

export const AGENT_REQUEST_TIMEOUT_MS = 15 * 60 * 1000;

export const { NATIVE_SIMPLE, TOOL_MODE_OPTIONS, isToolModeProvider } = toolModeContract;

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
    if (isToolModeProvider(provider)) {
        return TOOL_MODE_OPTIONS.find(option => option.value === providerConfig.toolMode)?.label
            ?? TOOL_MODE_OPTIONS[0].label;
    }
    return 'Provider 原生工具';
}

export function resolveActiveProviderConfig(configValue = {}, options = {}) {
    const config = configValue?.services ? configValue : normalizeAgentConfig(configValue || {});
    const id = options.modelId ?? selectedModelId(config, options.scope);
    const entry = findModel(config, id);
    if (!entry && !options.allowEmpty) throw new Error(MODEL_COPY.missing);
    const preset = entry ? connectionFor(entry) : { ...normalizeModel(), provider: '', baseUrl: '' };
    if (options.reasoning) preset.reasoning = options.reasoning;
    return resolveAgentPreset(preset, config, entry?.service.name || '', options.timeoutMs);
}

export function resolveExecutionProviderConfig(config, scope, options = {}) {
    return resolveActiveProviderConfig(config, { ...options, scope });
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
        imageInput: providerConfig.imageInput !== false,
        ...vertexRuntimeFields(provider, providerConfig),
        ...(supportsModelListAuth(provider) ? { modelListAuth: normalizeModelListAuth(providerConfig.modelListAuth, provider) } : {}),
        ...normalizeWebSettings(settings),
        temperature: resolveTemperature(providerConfig),
        sendTemperature: shouldSendTemperature(providerConfig),
        maxTokens: normalizeMaxTokens(providerConfig.maxTokens),
        contextWindow: providerConfig.contextWindow,
        timeoutMs: Number(timeoutMs) || AGENT_REQUEST_TIMEOUT_MS,
        toolMode: providerConfig.toolMode === NATIVE_SIMPLE && !isToolModeProvider(provider)
            ? 'native' : providerConfig.toolMode || 'native',
        ...(provider === 'openai-responses' ? { responsesInstructionRole: providerConfig.responsesInstructionRole } : {}),
        reasoning: resolveRuntimeReasoning(context, providerConfig.reasoning),
        sampling: providerConfig.sampling,
    };
}
