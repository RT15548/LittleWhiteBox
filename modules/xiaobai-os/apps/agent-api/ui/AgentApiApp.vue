<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowReactive, toRaw, watch } from 'vue';
import { normalizeAgentConfig } from '../../../../agent-core/config.js';
import { createAgentSettingsPanel } from '../../../../agent-core/ui/settings-panel.js';
import { buildAgentSettingsPanelMarkup, syncAgentSettingsPanelFeedback } from '../../../../agent-core/ui/settings-markup.js';
import '../../../../agent-core/ui/settings-surface.css';
import type { XiaobaiOsAppProps } from '../../../shell/app-contract.js';
import type { AgentApiClientState, AgentApiConnectionResult } from '../types.js';
import './agent-api.css';
import { OS_AGENT_SCOPE, resolveOsAgentProvider } from '../../../capabilities/agent/execution.js';
import { observeBackgroundTask } from '../../../../../shared/common/async-errors.js';


type UnknownRecord = Record<string, unknown>;
type SaveRequest = { requestId: string; payload?: UnknownRecord };
type Panel = {
    readonly savedMessage: string;
    syncConfigToForm: (root: ParentNode) => void;
    acceptSavedConfig: (config: UnknownRecord) => void;
    bindSettingsPanelEvents: (root: ParentNode) => void;
    completePresetSave: (requestId: string, outcome: { ok: boolean; config?: UnknownRecord }) => boolean;
};

const NETWORK_TIMEOUT_MS = 130_000;
const props = defineProps<XiaobaiOsAppProps>();
const initialState = structuredClone(toRaw(props.initialState as AgentApiClientState));
const clientState = ref<AgentApiClientState>(initialState);
const panelRoot = ref<HTMLElement | null>(null);
const connection = ref({ status: 'idle', message: '' });
let unsubscribe = () => {};
let saveResetTimer: ReturnType<typeof setTimeout> | null = null;
let reloadGeneration = 0;

// The frame bridge uses postMessage. Keep nested service drafts and web settings cloneable.
const panelState = shallowReactive({
    config: null as UnknownRecord | null,
    configDraft: null as UnknownRecord | null,
    configDirty: false,
    configFormSyncPending: true,
    configSave: { status: 'idle', requestId: '', error: '' },
    inlineToastText: '',
});

const configReady = computed(() => clientState.value.status === 'ready' && panelState.config !== null);
const connectionBusy = computed(() => connection.value.status === 'testing');
const canTestConnection = computed(() => configReady.value && !connectionBusy.value && panelState.configSave.status !== 'saving');
watch(() => panelState.config, () => { connection.value = { status: 'idle', message: '' }; });

function describeError(error: unknown): string {
    const message = error instanceof Error ? error.message : String(error || 'unknown_error');
    if (message === 'host_request_timeout') {return '暂时没收到结果，请检查网络后重试。';}
    if (message === 'app_inactive') {return '页面已经关闭。';}
    return message;
}

function scheduleSaveFeedbackReset(): void {
    if (saveResetTimer) {clearTimeout(saveResetTimer);}
    saveResetTimer = setTimeout(() => {
        panelState.configSave = { status: 'idle', requestId: '', error: '' };
        panelState.inlineToastText = '';
        renderPanel();
    }, 1_800);
}

async function handleSaveConfig(request: SaveRequest): Promise<void> {
    if (saveResetTimer) {clearTimeout(saveResetTimer);}
    const patch = request.payload || {};
    panelState.configSave = { status: 'saving', requestId: '', error: '' };
    panelState.inlineToastText = '正在保存设置…';
    renderPanel();
    try {
        const response = await props.bridge.request('agent-api/save', { patch }, 35_000) as {
            result: { ok?: boolean; config?: UnknownRecord; error?: string };
        };
        const result = response.result;
        if (result.ok !== true || !result.config) {
            throw new Error(result.error || '模型设置保存失败');
        }
        if (!panel.completePresetSave(request.requestId, { ok: true, config: result.config })) {
            panelState.config = normalizeAgentConfig(result.config);
            panelState.configDraft = null;
            panelState.configDirty = false;
            panelState.configFormSyncPending = true;
        }
        panelState.configSave = { status: 'success', requestId: '', error: '' };
        panelState.inlineToastText = panel.savedMessage;
    } catch (error) {
        panel.completePresetSave(request.requestId, { ok: false });
        const message = describeError(error);
        panelState.configSave = { status: 'error', requestId: '', error: message };
        panelState.inlineToastText = message;
    }
    renderPanel();
    scheduleSaveFeedbackReset();
}

async function reloadConfig(): Promise<void> {
    const generation = ++reloadGeneration;
    try {
        const response = await props.bridge.request('agent-api/reload', {}, 35_000) as {
            result: AgentApiClientState;
        };
        if (generation !== reloadGeneration) {return;}
        applyClientState(response.result);
    } catch (error) {
        if (generation !== reloadGeneration) {return;}
        clientState.value = { status: 'error', config: null, message: describeError(error) };
        renderPanel();
    }
}

async function pullModels(providerConfig: UnknownRecord): Promise<string[]> {
    const response = await props.bridge.request('agent-api/pull-models', {
        providerConfig,
    }, NETWORK_TIMEOUT_MS) as { result: { models: string[] } };
    return response.result.models;
}

const panel = createAgentSettingsPanel({
    state: panelState,
    render: renderPanel,
    saveConfig: handleSaveConfig,
    showToast(message: string) {
        panelState.inlineToastText = message;
        renderPanel();
    },
    pullModels,
    describeError,
}) as Panel;

function renderPanel(): void {
    const root = panelRoot.value;
    if (!root || !panelState.config) {return;}
    if (!root.firstElementChild) {
        // eslint-disable-next-line no-unsanitized/property -- This markup is produced by the first-party Agent Core form renderer.
        root.innerHTML = buildAgentSettingsPanelMarkup({
            showAssistantPermissions: false,
            executionScope: OS_AGENT_SCOPE,
            showWebSettings: true,
        });
        panel.bindSettingsPanelEvents(root);
    }
    if (panelState.configFormSyncPending) {
        panel.syncConfigToForm(root);
        panelState.configFormSyncPending = false;
    }
    syncAgentSettingsPanelFeedback(root, {
        configSave: panelState.configSave,
        inlineToastText: panelState.inlineToastText,
    });
}

function applyClientState(next: AgentApiClientState): void {
    clientState.value = structuredClone(next);
    if (next.status === 'ready' && next.config) {
        if (panelState.config) {panel.acceptSavedConfig(next.config);}
        else {panelState.config = normalizeAgentConfig(next.config);}
        panelState.configFormSyncPending = true;
    }
    observeBackgroundTask(nextTick(renderPanel), { source: import.meta.url, operation: "applyClientState" });
}

async function testConnection(): Promise<void> {
    if (!canTestConnection.value) {return;}
    // A late result only updates the test for the settings it started with.
    connection.value = { status: 'testing', message: '正在测试执行模型…' };
    const test = connection.value;
    try {
        const providerConfig = resolveOsAgentProvider(panelState.config);
        const response = await props.bridge.request('agent-api/test-connection', {
            providerConfig: structuredClone(toRaw(providerConfig)),
        }, NETWORK_TIMEOUT_MS) as { result: AgentApiConnectionResult };
        const result = response.result;
        test.status = 'success';
        test.message = `${result.provider || '当前服务'} · ${result.model || '当前模型'} · ${result.latencyMs} 毫秒`;
    } catch (error) {
        test.status = 'error';
        test.message = describeError(error);
    }
}

onMounted(() => {
    unsubscribe = props.bridge.subscribe((message) => {
        if (message.type === 'agent-api/state') {
            applyClientState((message.payload as { state: AgentApiClientState }).state);
        }
    });
    applyClientState(initialState);
});

onBeforeUnmount(() => {
    reloadGeneration += 1;
    unsubscribe();
    if (saveResetTimer) {clearTimeout(saveResetTimer);}
});
</script>

<template>
    <main class="agent-api-app">
        <div class="agent-api-scroll">
            <div class="agent-api-content">
                <header class="agent-api-header">
                    <h1>API 设置</h1>
                </header>

                <section v-if="clientState.status === 'loading'" class="agent-api-state" aria-live="polite">
                    正在加载设置
                </section>

                <section v-else-if="clientState.status === 'error'" class="agent-api-state is-error" role="alert">
                    <div><strong>设置暂时无法加载</strong><span>{{ clientState.message }}</span></div>
                    <button type="button" @click="reloadConfig()">重新加载</button>
                </section>

                <section v-show="configReady" class="agent-api-panel xb-agent-settings-surface" aria-label="API 设置">
                    <div ref="panelRoot" />
                    <div class="agent-api-connection" :class="`is-${connection.status}`">
                        <p aria-live="polite">{{ connection.message || '连接尚未测试' }}</p>
                        <button type="button" :disabled="!canTestConnection" @click="testConnection">
                            {{ connectionBusy ? '测试中…' : '测试执行模型' }}
                        </button>
                    </div>
                </section>
            </div>
        </div>
    </main>
</template>
