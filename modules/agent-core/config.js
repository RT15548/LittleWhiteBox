import { normalizeWebSettings } from './web/settings.js';
import { normalizeReasoningConfig } from './reasoning-config.js';
import { normalizeSampling } from './sampling.js';
import { normalizeAgentApiKey } from './provider-auth.js';
import { DEFAULT_MODEL_LIST_AUTH } from './model-list-auth.js';
import { normalizeVertexConfig } from './vertex-config.js';
import { COMPACTION_PERCENTAGES, DEFAULT_CONTEXT_WINDOW, normalizeMaxTokens } from './model-fields.js';
import { upgradeAgentSettings } from './settings-migration.js';

export * from './model-fields.js';
export { AGENT_SETTINGS_CONFIG_VERSION } from './settings-migration.js';
export const DEFAULT_PROVIDER = 'openai-compatible';

// A service owns the credentials once. A model ID here identifies a local
// record; 'model' is the (possibly non-unique) name sent on the wire.
export function normalizeModel(source = {}) {
    const size = source.contextWindow;
    return {
        id: String(source.id ?? ''),
        model: String(source.model ?? '').trim(),
        displayName: String(source.displayName ?? '').trim(),
        contextWindow: Number.isSafeInteger(size) && size > 0 ? size : DEFAULT_CONTEXT_WINDOW,
        temperature: source.temperature ?? 1,
        maxTokens: normalizeMaxTokens(source.maxTokens),
        sendTemperature: source.sendTemperature !== false,
        toolMode: String(source.toolMode ?? 'tagged-json'),
        responsesInstructionRole: ['system', 'developer'].includes(source.responsesInstructionRole) ? source.responsesInstructionRole : 'auto',
        imageInput: source.imageInput !== false,
        reasoning: normalizeReasoningConfig(source.reasoning),
        sampling: normalizeSampling(source.sampling),
    };
}

export function normalizeService(source = {}) {
    return {
        id: String(source.id ?? ''),
        name: String(source.name ?? '').trim(),
        provider: String(source.provider || DEFAULT_PROVIDER),
        baseUrl: String(source.baseUrl ?? ''),
        apiKey: normalizeAgentApiKey(source.apiKey),
        vertex: normalizeVertexConfig(source.vertex),
        modelListAuth: String(source.modelListAuth ?? DEFAULT_MODEL_LIST_AUTH),
        models: (source.models ?? []).map(normalizeModel),
    };
}

// Verify only the fields that the user submitted. Changes in other features
// (including the other web provider’s key) must not count for or against us.
export function matchesConfigSave(saved, patch) {
    if (patch.serviceEdit) {
        const { id, service } = patch.serviceEdit;
        const stored = saved.services.find(item => item.id === id);
        return service === null ? !stored : !!stored
            && JSON.stringify(normalizeService(stored)) === JSON.stringify(normalizeService(service));
    }
    if (patch.selection) {
        const { scope, modelId } = patch.selection;
        if (scope === 'main') return saved.mainModelId === modelId;
        return modelId === null ? !Object.hasOwn(saved.selections, scope) : saved.selections[scope] === modelId;
    }
    return Object.entries(patch).every(([key, value]) => saved[key] === value);
}

export function normalizeAgentSettings(input = {}, options = {}) {
    const saved = upgradeAgentSettings(input);
    const { defaultWorkspaceFileName = '', normalizeWorkspaceName = value => String(value || '') } = options;
    return {
        configVersion: saved.configVersion,
        updatedAt: Number(saved.updatedAt) || 0,
        workspaceFileName: normalizeWorkspaceName(saved.workspaceFileName || defaultWorkspaceFileName),
        services: saved.services.map(normalizeService),
        mainModelId: saved.mainModelId ?? '',
        selections: { ...saved.selections },
        compactionPercent: COMPACTION_PERCENTAGES.includes(saved.compactionPercent) ? saved.compactionPercent : null,
        ...normalizeWebSettings(saved),
    };
}

export const normalizeAgentConfig = normalizeAgentSettings;
export const normalizeAssistantSettings = normalizeAgentSettings;
export const normalizeAssistantConfig = normalizeAgentSettings;
