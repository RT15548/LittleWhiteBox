import { normalizeAgentConfig } from '../../agent-core/config.js';
import { loadSharedAgentSettingsResult, onSharedAgentSettingsSaved, saveSharedAgentSettings } from '../../agent-core/settings-repository.js';
import { pullServiceModels } from '../../agent-core/model-list.js';
import { createAgentSettingsPanel } from '../../agent-core/ui/settings-panel.js';
import { buildAgentSettingsPanelMarkup, syncAgentSettingsPanelFeedback } from '../../agent-core/ui/settings-markup.js';
import { createSaveFeedback } from '../../agent-core/ui/save-feedback.js';
import { observeBackgroundTask } from '../../../shared/common/async-errors.js';
import surfaceCss from '../../agent-core/ui/settings-surface.css?inline';
import settingsCss from './agent-api-settings.css?inline';

const COPY = Object.freeze({ loading: '正在读取 API 配置…', retry: '重新读取' });

export function createVariableApiSettings(executionScope) {
    const element = document.createElement('div');
    element.className = 'xb-variable-api-settings xb-agent-settings-surface';
    const style = document.createElement('style');
    style.textContent = surfaceCss + settingsCss;
    const form = document.createElement('div');
    const status = document.createElement('div');
    status.setAttribute('role', 'status');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = COPY.retry;
    retry.hidden = true;
    element.append(style, status, retry, form);

    const lifetime = new AbortController();
    const { signal } = lifetime;
    const source = Symbol('variable-api-settings');
    const state = { config: null, configDraft: null, configDirty: false,
        configFormSyncPending: false, configSave: { status: 'idle' }, pullStateByProvider: {}, inlineToastText: '' };
    const feedback = createSaveFeedback(value => {
        state.configSave = value;
        state.inlineToastText = value.error || '';
        render();
    });
    const panel = createAgentSettingsPanel({
        state,
        render,
        showToast(message) { state.inlineToastText = message; render(); },
        pullModels: config => pullServiceModels(config, { signal }),
        async saveConfig({ requestId, payload }) {
            feedback.set({ status: 'saving', requestId });
            try {
                const result = await saveSharedAgentSettings(payload, { silent: false, source });
                if (signal.aborted) return;
                panel.completePresetSave(requestId, result);
                feedback.set({ status: result.ok ? 'success' : 'error', requestId, error: result.error });
            } catch (error) {
                if (signal.aborted) return;
                panel.completePresetSave(requestId, { ok: false });
                feedback.set({ status: 'error', requestId, error: error.message });
            }
        },
    });

    function render() {
        if (!state.config || signal.aborted) return;
        if (state.configFormSyncPending) {
            panel.syncConfigToForm(form);
            state.configFormSyncPending = false;
        }
        syncAgentSettingsPanelFeedback(form, { configSave: state.configSave, inlineToastText: state.inlineToastText,
            isBusy: state.configSave.status === 'saving' });
    }

    async function load() {
        status.textContent = COPY.loading;
        retry.hidden = true;
        const result = await loadSharedAgentSettingsResult();
        if (signal.aborted) return;
        if (!result.ok) {
            status.textContent = result.error;
            retry.hidden = false;
            return;
        }
        status.textContent = '';
        state.config = normalizeAgentConfig(result.config);
        // eslint-disable-next-line no-unsanitized/property -- Static shared form renderer; settings are assigned through DOM properties.
        form.innerHTML = buildAgentSettingsPanelMarkup({
            executionScope, showAssistantPermissions: false, showWebSettings: false,
        });
        panel.bindSettingsPanelEvents(form);
        state.configFormSyncPending = true;
        render();
    }

    const unsubscribe = onSharedAgentSettingsSaved((config, sender) => {
        if (state.config && sender !== source) panel.acceptSavedConfig(config);
    });
    for (const event of ['input', 'change']) form.addEventListener(event, () => feedback.resetSuccess(), { signal });
    const open = () => observeBackgroundTask(load(), { source: import.meta.url, operation: 'load' });
    retry.addEventListener('click', open, { signal });
    open();

    return { element, destroy() {
        lifetime.abort();
        unsubscribe();
        feedback.destroy();
        panel.destroy();
        element.remove();
    } };
}
