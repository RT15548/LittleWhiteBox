import { ScenePlannerError } from './scene-plan-contract.js';
import { normalizeAgentConfig } from '../../agent-core/config.js';
import { DRAW_AGENT_SCOPE } from './agent-execution.js';
import { executionApi } from '../../agent-core/api-roles.js';
import {
    isSillyTavernProvider,
    resolveActiveProviderConfig,
} from '../../agent-core/provider-resolution.js';
import {
    assertDrawScenePlannerTask,
    beginDrawScenePlannerDiagnostic,
    callDrawScenePlannerAgentRuntime,
    getDrawAgentDiagnosticHistory,
    getLastDrawAgentDiagnostic,
    normalizeScenePlannerTimeout,
    resolveRunCustomTools,
    resetDrawAgentRuntimeForTests as resetPureDrawAgentRuntimeForTests,
} from './draw-agent-runtime.js';

let agentCoreModulePromise = null;
let agentSettingsReaderPromise = null;
let requestHeadersProviderPromise = null;

async function loadDefaultAgentSettingsReader() {
    agentSettingsReaderPromise ||= import('../../agent-core/settings-repository.js')
        .then((repository) => repository.readSharedAgentSettings)
        .catch((error) => {
            agentSettingsReaderPromise = null;
            throw error;
        });
    return agentSettingsReaderPromise;
}

async function loadDefaultRequestHeadersProvider() {
    requestHeadersProviderPromise ||= import('../../../../../../../script.js')
        .then((hostModule) => () => hostModule.getRequestHeaders())
        .catch((error) => {
            requestHeadersProviderPromise = null;
            throw error;
        });
    return requestHeadersProviderPromise;
}

export async function loadAgentCoreBrowser() {
    agentCoreModulePromise ||= import('../../agent-core/browser-entry.js');
    try {
        return await agentCoreModulePromise;
    } catch (error) {
        agentCoreModulePromise = null;
        throw new ScenePlannerError(
            `AgentCore 浏览器组件加载失败：${error?.message || '未知错误'}`,
            'AGENT_CORE_LOAD_FAILED',
            null,
            { cause: error },
        );
    }
}

async function readAgentSettings(overrides = {}) {
    try {
        const reader = typeof overrides.getAgentSettings === 'function'
            ? overrides.getAgentSettings
            : await loadDefaultAgentSettingsReader();
        return await reader();
    } catch (error) {
        throw new ScenePlannerError(
            `共享 Agent 设置读取失败：${error?.message || '未知错误'}`,
            'AGENT_SETTINGS_LOAD_FAILED',
            null,
            { cause: error },
        );
    }
}

function assertCurrentPreset(rawSettings, normalizedSettings) {
    if (!rawSettings || typeof rawSettings !== 'object' || Array.isArray(rawSettings)) return;
    if (rawSettings.mainConfig) return;
    const requestedName = String(rawSettings.currentPresetName || '').trim();
    const rawPresets = rawSettings.presets;
    const hasRequestedPreset = rawPresets
        && typeof rawPresets === 'object'
        && !Array.isArray(rawPresets)
        && Object.prototype.hasOwnProperty.call(rawPresets, requestedName);
    if (requestedName && !hasRequestedPreset) {
        throw new ScenePlannerError(
            `共享 Agent 当前主预设「${requestedName}」不存在。`,
            'AGENT_PRESET_INVALID',
        );
    }
    const normalizedName = String(normalizedSettings?.currentPresetName || '').trim();
    if (!normalizedName || !normalizedSettings?.presets?.[normalizedName]) {
        throw new ScenePlannerError('共享 Agent 当前主预设无法解析。', 'AGENT_PRESET_INVALID');
    }
}

function resolveDrawProviderConfig(rawSettings, timeout) {
    let settings;
    let providerConfig;
    try {
        settings = normalizeAgentConfig(rawSettings || {});
        const role = executionApi(settings, DRAW_AGENT_SCOPE);
        if (role === 'main') assertCurrentPreset(rawSettings, settings);
        providerConfig = resolveActiveProviderConfig(settings, {
            role,
            timeoutMs: normalizeScenePlannerTimeout(timeout),
        });
        providerConfig = {
            ...providerConfig,
            reasoning: {
                ...providerConfig.reasoning,
                output: 'hide',
            },
        };
    } catch (error) {
        if (error instanceof ScenePlannerError) throw error;
        throw new ScenePlannerError(
            error instanceof Error ? error.message : String(error),
            'AGENT_PRESET_INVALID',
            null,
            { cause: error },
        );
    }

    if (!String(providerConfig.model || '').trim()) {
        throw new ScenePlannerError(
            `共享主预设「${providerConfig.currentPresetName || settings.currentPresetName}」尚未选择模型。`,
            'MODEL_MISSING',
        );
    }

    return { settings, providerConfig };
}

export async function resolveDrawAgentProviderConfig(options = {}) {
    const dependencies = options.dependencies || {};
    const rawSettings = await readAgentSettings(dependencies);
    return resolveDrawProviderConfig(rawSettings, options.timeout);
}

async function loadDrawAgentCoreForProvider(providerConfig, options = {}) {
    const dependencies = options.dependencies || {};
    const loadAgentCore = options.loadAgentCore || loadAgentCoreBrowser;
    let agentCore;
    try {
        agentCore = await loadAgentCore();
    } catch (error) {
        if (error instanceof ScenePlannerError) throw error;
        throw new ScenePlannerError(
            `AgentCore 浏览器组件加载失败：${error?.message || '未知错误'}`,
            'AGENT_CORE_LOAD_FAILED',
            null,
            { cause: error },
        );
    }

    if (isSillyTavernProvider(providerConfig.provider)) {
        try {
            const requestHeadersProvider = typeof dependencies.requestHeadersProvider === 'function'
                ? dependencies.requestHeadersProvider
                : await loadDefaultRequestHeadersProvider();
            agentCore.setHostChatCompletionsRequestHeadersProvider(requestHeadersProvider);
        } catch (error) {
            if (error instanceof ScenePlannerError) throw error;
            throw new ScenePlannerError(
                `酒馆请求头组件加载失败：${error?.message || '未知错误'}`,
                'HOST_REQUEST_HEADERS_LOAD_FAILED',
                null,
                { cause: error },
            );
        }
    }
    return agentCore;
}

export async function resolveDrawAgentContext(options = {}) {
    const { settings, providerConfig } = await resolveDrawAgentProviderConfig(options);
    const agentCore = await loadDrawAgentCoreForProvider(providerConfig, options);
    return { agentCore, settings, providerConfig };
}

export async function callDrawScenePlannerAgent(options = {}) {
    const task = options.task || {};
    const diagnostic = options.diagnostic
        || beginDrawScenePlannerDiagnostic({}, options.onDiagnosticUpdate);
    assertDrawScenePlannerTask(task, diagnostic, { customTools: resolveRunCustomTools(options, diagnostic) });
    diagnostic.update({ stage: 'config' });

    let agentCore;
    let providerConfig;
    try {
        if (options.providerConfig && typeof options.providerConfig === 'object') {
            providerConfig = options.providerConfig;
            agentCore = options.agentCore
                || await loadDrawAgentCoreForProvider(providerConfig, options);
        } else {
            ({ agentCore, providerConfig } = await resolveDrawAgentContext(options));
        }
    } catch (error) {
        diagnostic.fail(error, { stage: 'config' });
        throw error;
    }

    return callDrawScenePlannerAgentRuntime({
        ...options,
        task,
        diagnostic,
        agentCore,
        providerConfig,
        diagnosticConfigStarted: true,
    });
}

export {
    beginDrawScenePlannerDiagnostic,
    getDrawAgentDiagnosticHistory,
    getLastDrawAgentDiagnostic,
};

export function resetDrawAgentRuntimeForTests() {
    agentCoreModulePromise = null;
    agentSettingsReaderPromise = null;
    requestHeadersProviderPromise = null;
    resetPureDrawAgentRuntimeForTests();
}
