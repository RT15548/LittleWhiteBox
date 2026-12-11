import { pullModelsForProvider } from '../model-list.js';
export { pullModelsForProvider } from '../model-list.js';
import {
    buildDefaultPreset,
    normalizeAgentConfig,
    normalizeMaxTokens,
    normalizeAgentPreset,
} from '../config.js';
import { AGENT_API_ROLES, AGENT_API_COPY, AGENT_API_LABELS, rolePresetName, rolePreset, executionApi } from '../api-roles.js';
import { applyPresetLibraryEdit } from '../preset-library.js';
import { normalizeSavedModels } from '../model-catalog.js';
import {
    resolveAgentPreset,
    TOOL_MODE_OPTIONS,
    getProviderLabel,
    isToolModeProvider,
    normalizeTemperature,
    shouldSendTemperature,
} from '../provider-resolution.js';
import {
    getReasoningEffortOptions,
    getReasoningModeOptions,
    resolveReasoningCapability,
    resolveRuntimeReasoning,
} from '../reasoning-capabilities.js';
import {
    normalizeReasoningConfig,
    REASONING_MODE_OPTIONS,
} from '../reasoning-config.js';
import { WEB_PROVIDERS, normalizeWebSettings } from '../web/settings.js';
import { bindWebSettingsGuide, readWebSettingsForm, syncWebSettingsForm } from './web-settings.js';
import { connectionFieldPrefix, syncBaseUrlHint, syncModelListAuthControls } from './connection-fields.js';
import { normalizeSampling } from '../sampling.js';
import { readSamplingForm, syncSamplingForm, bindSamplingSettings, validateSamplingForm } from './sampling-settings.js';
import { normalizeVertexConfig, vertexRuntimeFields, VERTEX_PROVIDER } from '../vertex-config.js';
import { readVertexSettings, syncVertexSettings, bindVertexSettings } from './vertex-settings.js';
import { MANUAL_MODEL_LABEL, syncHostedProviderHint } from './settings-markup.js';

function refillSelect(select, options, placeholderLabel = '') {
    select.replaceChildren();
    if (placeholderLabel) {
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = placeholderLabel;
        select.appendChild(placeholder);
    }
    options.forEach((option) => {
        const item = document.createElement('option');
        item.value = option.value;
        item.textContent = option.label;
        item.disabled = option.disabled === true;
        select.appendChild(item);
    });
}

function fillModelSelect(select, models, currentModel) {
    refillSelect(select, models.map(value => ({ value, label: value })), MANUAL_MODEL_LABEL);
    select.value = models.includes(currentModel) ? currentModel : '';
}

function syncSelectValue(select, options, value, unavailable = false) {
    const choices = options.some(option => option.value === value)
        ? options : [...options, { value, label: value, disabled: unavailable }];
    refillSelect(select, choices);
    select.value = value;
}

// iOS（TT WKWebView）键盘弹起时改写表单并重渲染，会把页面滚出顶部且手势滚不回来；
// 点「拉取模型」时先主动收起键盘（等价于用户手动收键盘的自救），渲染后再 clamp 滚动兜底。
function collapseKeyboardBeforeRerender() {
    const active = document.activeElement;
    if (active && active !== document.body && typeof active.blur === 'function') {
        active.blur();
    }
}

function clampWindowScrollAfterRender() {
    const doc = document.documentElement;
    const max = Math.max(0, (doc?.scrollHeight || 0) - window.innerHeight);
    const current = window.scrollY || window.pageYOffset || 0;
    if (current > max) window.scrollTo(0, max);
}

function buildReasoningDraftFields(providerConfig = {}) {
    const reasoning = normalizeReasoningConfig(providerConfig.reasoning);
    return {
        reasoningMode: reasoning.mode,
        reasoningEffort: reasoning.effort || '',
        reasoningBudgetTokens: reasoning.budgetTokens,
    };
}

function normalizeConfigPage(value = '') {
    return value === 'delegate' || value === 'logistics' ? value : 'main';
}

function defaultDescribeError(error) {
    return error instanceof Error ? error.message : String(error || 'unknown_error');
}

function changedFields(before, after) {
    return Object.fromEntries(Object.entries(after).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(before[key])));
}

function pickCopyName(baseName, takenNames) {
    const first = `${baseName} 副本`;
    if (!takenNames.includes(first)) return first;
    for (let index = 2; ; index += 1) {
        const candidate = `${first} ${index}`;
        if (!takenNames.includes(candidate)) return candidate;
    }
}

export function createAgentSettingsPanel(deps = {}) {
    const {
        state,
        render,
        showToast,
        createRequestId = (prefix = 'req') => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        saveConfig,
        pullModels = pullModelsForProvider,
        describeError = defaultDescribeError,
        getRuntimeSummaryText,
        // 预设区布局：默认是下拉框 + 图标按钮；'list' 是可排序的预设列表（opt-in，需配套 markup 的 presetLayout: 'list'）。
        presetLayout = 'select',
        // 列表布局的列表视图（行、拖拽排序、折叠、“…”菜单）由宿主注入，agent-core 不依赖具体页面的共享模块：
        // { createPresetListView(options) }，选项与 draw/shared/preset-list-view.js 的 createPresetListView 相同
        // （宿主在 draw/shared/preset-list-kit.js 里接好）。没有它列表布局就没有预设行。
        presetListKit = null,
    } = deps;
    const isListLayout = presetLayout === 'list';
    const pulls = new Map();

    function requestConfigFormSync() {
        state.configFormSyncPending = true;
    }

    function getProviderStateKey(provider, scope = 'main') {
        const normalizedProvider = String(provider || '').trim() || 'openai-compatible';
        return JSON.stringify([scope, scopedName(scope), normalizedProvider]);
    }

    function getPullState(provider, scope = 'main') {
        return state.pullStateByProvider?.[getProviderStateKey(provider, scope)] || { status: 'idle', message: '' };
    }

    function buildProviderDraftFields(preset = {}) {
        const providerConfig = normalizeAgentPreset(preset);
        const reasoningFields = buildReasoningDraftFields(providerConfig);
        return {
            baseUrl: String(providerConfig.baseUrl || ''),
            model: String(providerConfig.model || ''),
            savedModels: providerConfig.savedModels,
            apiKey: String(providerConfig.apiKey || ''),
            vertex: normalizeVertexConfig(providerConfig.vertex),
            modelListAuth: providerConfig.modelListAuth,
            temperature: normalizeTemperature(providerConfig.temperature, 1),
            maxTokens: normalizeMaxTokens(providerConfig.maxTokens),
            sendTemperature: shouldSendTemperature(providerConfig),
            ...reasoningFields,
            toolMode: providerConfig.toolMode || 'native',
            imageInput: providerConfig.imageInput,
            sampling: normalizeSampling(providerConfig.sampling),
        };
    }

    function setRoleDraft(draft, role, name, preset) {
        const { formKey, presetKey } = AGENT_API_ROLES.find(item => item.value === role);
        draft[presetKey] = name;
        if (role === 'main') {
            Object.assign(draft, { presetDraftName: name, provider: preset.provider, ...buildProviderDraftFields(preset) });
        } else {
            draft[formKey] = preset;
        }
    }

    function buildConfigDraft(config) {
        const draft = normalizeWebSettings(config);
        for (const { value: role, formKey } of AGENT_API_ROLES) {
            setRoleDraft(draft, role, rolePresetName(config, role), config[formKey] ?? buildDefaultPreset());
        }
        return draft;
    }

    function ensureConfigDraft() {
        if (state.configDraft) return state.configDraft;
        state.configDraft = buildConfigDraft(state.config);
        return state.configDraft;
    }

    let pendingExecution;
    const scopedName = (scope, draft = ensureConfigDraft()) => rolePresetName(draft, scope);
    function formPreset(scope, draft = ensureConfigDraft()) {
        if (scope === 'logistics') return draft.logisticsConfig;
        if (scope === 'delegate') return draft.delegateConfig;
        return { provider: draft.provider, ...buildProviderConfigFromDraft(draft) };
    }

    function updateModelList(scope, values) {
        const savedModels = normalizeSavedModels(values);
        const draft = ensureConfigDraft();
        setRoleDraft(draft, scope, scopedName(scope, draft), { ...formPreset(scope, draft), savedModels });
        state.configDirty = true;
    }

    function readPresetFields(root, scope, previous = formPreset(scope), providerOverride) {
        const field = name => root.querySelector(`#${connectionFieldPrefix(scope)}-${name}`);
        if (!field('provider')) return previous;
        const provider = providerOverride || field('provider').value;
        return normalizeAgentPreset({
            provider, baseUrl: field('base-url').value.trim(), model: field('model').value.trim(), apiKey: field('api-key').value.trim(),
            savedModels: previous.savedModels,
            vertex: readVertexSettings(root, previous.vertex, scope),
            modelListAuth: field('model-list-auth').value || previous.modelListAuth,
            temperature: normalizeTemperature(field('temperature')?.value, previous.temperature),
            sendTemperature: field('send-temperature')?.checked ?? previous.sendTemperature,
            sampling: readSamplingForm(root, provider, previous.sampling, scope),
            maxTokens: normalizeMaxTokens(field('max-tokens').value, previous.maxTokens),
            toolMode: field('tool-mode').value || previous.toolMode,
            imageInput: field('model-image-input')?.checked ?? previous.imageInput,
            reasoning: { mode: field('reasoning-mode').value, effort: field('reasoning-effort').value, budgetTokens: field('reasoning-budget').value },
        });
    }

    function readDraftFromForm(root) {
        const draft = ensureConfigDraft();
        const main = readPresetFields(root, 'main');
        return {
            ...draft, provider: main.provider, ...buildProviderDraftFields(main),
            presetDraftName: draft.currentPresetName,
            ...readWebSettingsForm(root, draft),
            delegateConfig: readPresetFields(root, 'delegate'),
            logisticsConfig: readPresetFields(root, 'logistics'),
        };
    }

    function syncConfigDraft(root) {
        state.configDraft = readDraftFromForm(root);
        state.configDirty = true;
        return state.configDraft;
    }

    function buildProviderConfigFromDraft(draft = ensureConfigDraft()) {
        return {
            baseUrl: String(draft.baseUrl || ''),
            model: String(draft.model || ''),
            savedModels: draft.savedModels,
            apiKey: String(draft.apiKey || ''),
            vertex: normalizeVertexConfig(draft.vertex),
            modelListAuth: draft.modelListAuth,
            temperature: normalizeTemperature(draft.temperature, 1),
            maxTokens: normalizeMaxTokens(draft.maxTokens),
            sendTemperature: Boolean(draft.sendTemperature ?? true),
            reasoning: normalizeReasoningConfig({
                mode: draft.reasoningMode,
                effort: draft.reasoningEffort,
                budgetTokens: draft.reasoningBudgetTokens,
            }),
            toolMode: draft.toolMode,
            imageInput: draft.imageInput !== false,
            sampling: normalizeSampling(draft.sampling),
        };
    }

    function getActiveProviderConfig(options = {}) {
        const scope = options.role || 'main';
        const draft = ensureConfigDraft();
        const name = scopedName(scope, draft);
        return resolveAgentPreset(formPreset(scope), draft, name);
    }

    const imageBindings = new Set();
    function imageRecipient(name, preset) {
        const vertex = vertexRuntimeFields(preset.provider, preset);
        return JSON.stringify([name, preset.provider, vertex.baseUrl ?? preset.baseUrl, preset.model, vertex.apiKey ?? preset.apiKey, vertex.vertex]);
    }
    function imagePolicy(role, runtime = false) {
        const draft = ensureConfigDraft();
        const recipient = role === 'delegate' ? imageRecipient(draft.delegatePresetName, draft.delegateConfig) : imageRecipient(draft.currentPresetName, draft);
        if (runtime) {
            const config = getSavedConfig(), name = rolePresetName(config, role), preset = rolePreset(config, role);
            if (!preset) return { recipient: null, enabled: false };
            const savedRecipient = imageRecipient(name, preset);
            if (recipient !== savedRecipient) return { recipient: savedRecipient, enabled: preset.imageInput !== false };
        }
        return { recipient, enabled: (role === 'delegate' ? draft.delegateConfig.imageInput : draft.imageInput) !== false };
    }

    function bindImageInput({ role, runtime }) {
        const policy = imagePolicy(role, runtime);
        const changed = (scope, current) => {
            if (scope === role && current.recipient === policy.recipient) policy.enabled = current.enabled;
        };
        imageBindings.add(changed);
        return { enabled: () => policy.enabled, release: () => imageBindings.delete(changed) };
    }

    function buildRuntimeText(draft = ensureConfigDraft(), provider = draft.provider || 'openai-compatible', scope = 'main') {
        const pullState = getPullState(provider, scope);
        if (typeof getRuntimeSummaryText === 'function') {
            return getRuntimeSummaryText({
                state,
                draft,
                roleLabel: AGENT_API_LABELS[scope],
                provider,
                pullState,
                providerLabel: getProviderLabel(provider),
            });
        }
        return `${AGENT_API_LABELS[scope]} · ${getProviderLabel(provider)}`;
    }

    function syncInlinePullStatus(root, selector, pullState) {
        const node = root?.querySelector?.(selector);
        if (!node) return;
        const status = String(pullState?.status || 'idle');
        const message = String(pullState?.message || '').trim();
        node.textContent = message;
        node.hidden = !message;
        node.classList.toggle('is-loading', status === 'loading');
        node.classList.toggle('is-success', status === 'success');
        node.classList.toggle('is-error', status === 'error');
    }

    function syncConfigPage(root) {
        if (!root) return;
        const page = normalizeConfigPage(state.configPage);
        state.configPage = page;
        root.querySelectorAll('[data-config-page]').forEach((button) => {
            const isActive = normalizeConfigPage(button?.dataset?.configPage) === page;
            button.classList.toggle('is-active', isActive);
            button.setAttribute('aria-selected', isActive ? 'true' : 'false');
        });
        root.querySelectorAll('[data-config-page-panel]').forEach((panel) => {
            const isActive = normalizeConfigPage(panel?.dataset?.configPagePanel) === page;
            panel.toggleAttribute('hidden', !isActive);
        });
        root.querySelector('#xb-assistant-delete-preset')?.toggleAttribute('hidden', page === 'delegate');
    }

    function syncReasoningControls(root, scope = 'main') {
        const { provider, baseUrl, model, reasoning: source } = formPreset(scope);
        const prefix = `#${connectionFieldPrefix(scope)}-reasoning`;
        const capability = resolveReasoningCapability({ provider, baseUrl, model });
        const fields = buildReasoningDraftFields({
            baseUrl,
            model,
            reasoning: source,
        });
        const mode = fields.reasoningMode;
        const effort = fields.reasoningEffort;
        const budgetTokens = fields.reasoningBudgetTokens;
        const modeSelect = root.querySelector(`${prefix}-mode`);
        const capabilityText = root.querySelector(`${prefix}-capability`);
        const effortWrap = root.querySelector(`${prefix}-effort-wrap`);
        const effortSelect = root.querySelector(`${prefix}-effort`);
        const budgetWrap = root.querySelector(`${prefix}-budget-wrap`);
        const budgetInput = root.querySelector(`${prefix}-budget`);

        if (modeSelect) {
            refillSelect(modeSelect, getReasoningModeOptions(capability));
            modeSelect.value = mode;
        }
        if (capabilityText) {
            const warning = provider === 'anthropic'
                ? resolveRuntimeReasoning({ provider, baseUrl, model }, source).error || capability.unsupportedReason
                : capability.unsupportedReason || `能力配置：${capability.profileId}`;
            capabilityText.hidden = provider === VERTEX_PROVIDER || !warning;
            capabilityText.textContent = warning || '';
        }
        if (effortSelect) {
            syncSelectValue(effortSelect, [
                { value: '', label: REASONING_MODE_OPTIONS[0].label }, ...getReasoningEffortOptions(capability),
            ], effort, provider === 'anthropic');
        }
        if (effortWrap) {
            effortWrap.style.display = mode === 'on'
                && capability.intensity.kind === 'effort' ? '' : 'none';
        }
        if (budgetInput) {
            budgetInput.value = budgetTokens === undefined ? '' : String(budgetTokens);
            if (capability.intensity.kind === 'budget') {
                budgetInput.min = capability.intensity.allowAuto ? '-1' : String(capability.intensity.min);
                budgetInput.max = String(capability.intensity.max);
            }
            budgetInput.placeholder = capability.intensity.kind === 'budget' && !capability.intensity.allowAuto
                ? String(capability.intensity.defaultValue) : '';
            const autoHint = budgetWrap?.querySelector('small');
            if (autoHint) autoHint.hidden = !capability.intensity.allowAuto;
        }
        if (budgetWrap) {
            budgetWrap.style.display = mode === 'on'
                && capability.intensity.kind === 'budget' ? '' : 'none';
        }
    }

    function syncRuntimeText(root) {
        const runtimeEl = root.querySelector('#xb-assistant-runtime');
        if (!runtimeEl) return;
        const draft = ensureConfigDraft();
        const scope = normalizeConfigPage(state.configPage);
        const preset = formPreset(scope, draft);
        runtimeEl.textContent = buildRuntimeText({ ...draft, ...preset, currentPresetName: scopedName(scope, draft) }, preset.provider, scope);
    }

    function syncConfigToForm(root) {
        if (!state.config) return;
        const execution = root.querySelector('[data-agent-execution]');
        if (execution) {
            const saved = getSavedConfig();
            execution.value = pendingExecution ?? executionApi(saved, execution.dataset.agentExecution);
            state.configPage = execution.value;
            root.querySelector('[data-agent-execution-model]').textContent =
                rolePreset(saved, execution.value)?.model || AGENT_API_COPY.missing(execution.value);
        }
        syncConfigPage(root);
        const draft = ensureConfigDraft();
        const presetSelect = root.querySelector('#xb-assistant-preset-select');
        const presetNameInput = root.querySelector('#xb-assistant-preset-name');
        const delegatePresetSelect = root.querySelector('#xb-assistant-delegate-preset-select');
        const logisticsPresetSelect = root.querySelector('#xb-assistant-logistics-preset-select');
        if ((!presetSelect && !(isListLayout && root.querySelector('#xb-assistant-preset-list'))) || !presetNameInput) return;
        const presetOptions = (state.config.presetNames || []).map((name) => ({ value: name, label: name }));

        if (presetSelect) {
            refillSelect(
                presetSelect,
                presetOptions, AGENT_API_COPY.unassigned,
            );
            presetSelect.value = draft.currentPresetName;
        }
        if (isListLayout) syncPresetList();
        if (delegatePresetSelect) {
            refillSelect(delegatePresetSelect, presetOptions, AGENT_API_COPY.unassigned);
            delegatePresetSelect.value = draft.delegatePresetName;
        }
        if (logisticsPresetSelect) {
            refillSelect(logisticsPresetSelect, presetOptions, AGENT_API_COPY.unassigned);
            logisticsPresetSelect.value = scopedName('logistics', draft);
        }
        presetNameInput.value = draft.currentPresetName;
        for (const { value: role } of AGENT_API_ROLES) {
            for (const action of ['rename', 'update', 'delete']) {
                root.querySelector(`#${connectionFieldPrefix(role)}-${action}-preset`)?.toggleAttribute('disabled', !scopedName(role));
            }
        }
        for (const scope of ['main', 'delegate', 'logistics']) {
            const prefix = connectionFieldPrefix(scope);
            const field = name => root.querySelector(`#${prefix}-${name}`);
            if (!field('provider')) continue;
            const preset = formPreset(scope, draft);
            const { provider } = preset;
            field('provider').value = provider;
            syncHostedProviderHint(field('provider'));
            field('base-url').value = preset.baseUrl;
            field('model').value = preset.model;
            field('api-key').value = preset.apiKey;
            field('max-tokens').value = String(preset.maxTokens);
            syncVertexSettings(root, provider, preset.vertex, scope);
            syncBaseUrlHint(root, provider, scope);
            syncModelListAuthControls(root, provider, preset.modelListAuth, scope);
            field('tool-mode-wrap').style.display = isToolModeProvider(provider) ? '' : 'none';
            refillSelect(field('tool-mode'), TOOL_MODE_OPTIONS);
            field('tool-mode').value = preset.toolMode;
            if (field('model-image-input')) field('model-image-input').checked = preset.imageInput;
            syncReasoningControls(root, scope);
            const models = preset.savedModels;
            if (field('saved-models')) field('saved-models').value = models.join('\n');
            fillModelSelect(field('model-pulled'), models, preset.model);
            syncInlinePullStatus(root, `#${prefix}-model-pull-status`, getPullState(provider, scope));
            syncSamplingForm(root, preset, scope);
        }
        syncWebSettingsForm(root, draft);
        syncRuntimeText(root);
    }

    // 预设操作由两种布局共用；保存确认前不改变预设表，不把表单草稿顺带写入。
    let pendingPresetSave = null;
    let presetListView = null;

    function getSavedConfig() { return state.config; }

    function getPresetNames(config = state.config) {
        return Array.isArray(config?.presetNames) && config.presetNames.length
            ? config.presetNames.map(String)
            : Object.keys(config?.presets || {});
    }

    function getSelectedPresetName() {
        return state.configDraft?.currentPresetName ?? state.config?.currentPresetName ?? '';
    }

    // 数据变了（保存回执、重命名、增删、排序、切换）就重绘变了的行，否则只刷新高亮，不动 DOM，焦点不丢。
    function syncPresetList() {
        if (!state.config) return;
        presetListView?.refresh();
    }

    function guardPresetBusy() {
        if (!pendingPresetSave && state.configSave?.status !== 'saving') return false;
        showToast?.('正在保存，请稍后再试');
        return true;
    }

    function confirmAction(message) {
        return typeof window !== 'undefined' && typeof window.confirm === 'function'
            ? window.confirm(message)
            : true;
    }

    /**
     * 保存确认后再发布预设表；失败不改变本地配置或草稿。
     */
    function commitPresetChange(root, edit) {
        const saved = getSavedConfig();
        let nextSaved;
        try { nextSaved = normalizeAgentConfig(applyPresetLibraryEdit(saved, edit)); }
        catch (error) { showToast?.(describeError(error)); return; }
        if (typeof saveConfig !== 'function') return;
        const requestId = createRequestId(`${edit.type}-preset`);
        pendingPresetSave = { requestId, complete(outcome) {
            if (!outcome.ok) {
                syncConfigDirty(saved);
                syncPresetList();
                return;
            }
            const confirmed = normalizeAgentConfig(outcome.config || nextSaved);
            const remap = name => edit.source === name ? (edit.type === 'rename' ? edit.name : edit.type === 'delete' ? '' : name) : name;
            const selected = role => edit.type === 'create' && edit.role === role ? edit.name : remap(scopedName(role));
            const mainName = selected('main'), delegateName = selected('delegate'), logisticsName = selected('logistics');
            acceptSavedConfig(confirmed);
            Object.assign(ensureConfigDraft(), { currentPresetName: mainName, presetDraftName: mainName,
                delegatePresetName: delegateName, logisticsPresetName: logisticsName });
            syncConfigDirty(confirmed);
            requestConfigFormSync();
            syncConfigToForm(root);
            render?.();
        } };
        let result;
        try {
            result = saveConfig({
                requestId,
                config: nextSaved,
                payload: { presetLibraryEdit: edit },
            });
        } catch (error) {
            completePresetSave(requestId, { ok: false });
            showToast?.(describeError(error));
            return;
        }
        Promise.resolve(result).then((outcome) => {
            // Message-based hosts complete explicitly when their receipt arrives.
            if (outcome) completePresetSave(requestId, outcome);
        }).catch((error) => {
            completePresetSave(requestId, { ok: false });
            showToast?.(describeError(error));
        });
    }

    function completePresetSave(requestId, outcome) {
        if (!pendingPresetSave || pendingPresetSave.requestId !== requestId) return false;
        const pending = pendingPresetSave;
        pendingPresetSave = null;
        pending.complete(outcome);
        return true;
    }

    function reorderPresets(root, orderedNames) {
        if (guardPresetBusy()) return;
        const current = getPresetNames();
        const requested = (Array.isArray(orderedNames) ? orderedNames.map(String) : [])
            .filter((name, index, all) => current.includes(name) && all.indexOf(name) === index);
        const next = [...requested, ...current.filter(name => !requested.includes(name))];
        if (next.every((name, index) => name === current[index])) return;
        commitPresetChange(root, { type: 'reorder', names: next });
    }

    function duplicatePresetRow(root, name) {
        if (guardPresetBusy()) return;
        if (!getSavedConfig().presets?.[name]) {
            showToast?.('找不到要复制的预设');
            return;
        }
        const copyName = pickCopyName(name, getPresetNames());
        commitPresetChange(root, { type: 'duplicate', source: name, name: copyName });
    }

    function rejectExistingPresetName(name) {
        if (!getPresetNames().includes(name)) return false;
        showToast?.(`已存在同名预设“${name}”`);
        return true;
    }

    // nextName 来自列表里的名称输入框；下拉框布局（没有列表）仍用 prompt 询问。被拒绝时返回 false（输入框据此还原）。
    function renamePreset(root, name, nextName = promptForPresetName('输入预设名称：', name)) {
        if (guardPresetBusy()) return false;
        if (!nextName) {
            showToast?.('预设名称不能为空');
            return false;
        }
        if (nextName === name) return false;
        if (rejectExistingPresetName(nextName)) return false;
        commitPresetChange(root, { type: 'rename', source: name, name: nextName });
    }

    function deletePreset(root, name) {
        if (guardPresetBusy() || !name) return;
        if (!confirmAction(`确定删除预设“${name}”？`)) return;
        commitPresetChange(root, { type: 'delete', source: name });
    }

    function bindPresetList(root) {
        presetListView?.destroy();
        presetListView = null;
        if (typeof presetListKit?.createPresetListView !== 'function') return;
        const getList = () => root.querySelector('#xb-assistant-preset-list');
        if (!getList()) return;
        presetListView = presetListKit.createPresetListView({
            document: root.ownerDocument || globalThis.document,
            getList,
            getToggle: () => root.querySelector('#xb-assistant-preset-collapse'),
            // 预设本来就以名称为键，名称同时用作行 id。
            getPresets: () => getPresetNames().map(name => ({ id: name, name })),
            getCurrentId: getSelectedPresetName,
            noun: '场景 Agent 预设',
            listId: 'agent-presets',
            menuItems: [
                { action: 'duplicate', label: '复制', icon: 'fa-clone' },
                { action: 'delete', label: '删除', icon: 'fa-trash', danger: true },
            ],
            onSelect: (name) => {
                // 再点已选中的一行不重填表单，免得冲掉未保存的编辑
                if (name === getSelectedPresetName()) return;
                switchPreset(root, 'main', name);
                syncPresetList();
            },
            onAction: (action, name) => {
                if (action === 'duplicate') duplicatePresetRow(root, name);
                else if (action === 'delete') deletePreset(root, name);
            },
            // 保存确认前输入框先显示新名字；失败时 commitPresetChange 的回执处理会重绘还原。
            onRename: (name, nextName) => renamePreset(root, name, nextName),
            onReorder: names => reorderPresets(root, names),
        });
        presetListView.render();
    }

    function destroy() {
        pendingPresetSave = null;
        pulls.clear();
        presetListView?.destroy();
        presetListView = null;
    }

    function postSaveConfig(payload) {
        if (typeof saveConfig !== 'function') return;
        const complete = outcome => { if (outcome) completePresetSave(payload.requestId, outcome); };
        const fail = error => {
            completePresetSave(payload.requestId, { ok: false });
            showToast?.(describeError(error));
        };
        try {
            const outcome = saveConfig(payload);
            if (outcome?.then) outcome.then(complete).catch(fail);
            else complete(outcome);
        } catch (error) { fail(error); }
    }

    function bindInputVisibilityToggle(root, buttonSelector, inputSelector) {
        root.querySelector(buttonSelector)?.addEventListener('click', () => {
            const input = root.querySelector(inputSelector);
            if (!input) return;
            input.type = input.type === 'password' ? 'text' : 'password';
        });
    }

    function roleDraftChanged(role, before, after) {
        return scopedName(role, before) !== scopedName(role, after)
            || JSON.stringify(formPreset(role, before)) !== JSON.stringify(formPreset(role, after));
    }

    function acceptSavedConfig(config, { selectedField, savedRole } = {}) {
        const confirmed = normalizeAgentConfig(config), saved = getSavedConfig();
        if (saved?.updatedAt > confirmed.updatedAt) return;
        const next = buildConfigDraft(confirmed);
        if (state.configDraft && saved) {
            const current = state.configDraft;
            const previous = buildConfigDraft(saved);
            Object.assign(next, changedFields(normalizeWebSettings(previous), normalizeWebSettings(current)));
            // Independent editors save whole forms. Refresh only the roles without local edits.
            for (const { value: role } of AGENT_API_ROLES) {
                if (role === savedRole || !roleDraftChanged(role, previous, current)) continue;
                const name = scopedName(role, current);
                const preset = formPreset(role, current);
                const fromPicker = role === 'main' && selectedField && name === confirmed.currentPresetName;
                setRoleDraft(next, role, Object.hasOwn(confirmed.presets, name) ? name : '',
                    fromPicker ? { ...preset, [selectedField]: confirmed.mainConfig[selectedField] } : preset);
            }
        }
        state.config = confirmed;
        state.configDraft = next;
        syncConfigDirty(confirmed);
        requestConfigFormSync();
        render?.();
    }

    function syncConfigDirty(saved) {
        const baseline = buildConfigDraft(saved);
        state.configDirty = Boolean(Object.keys(changedFields(baseline, ensureConfigDraft())).length);
    }

    function saveModelSelection(field, value) {
        if (guardPresetBusy()) return;
        const saved = getSavedConfig();
        const presetName = saved.currentPresetName;
        if (saved.mainConfig[field] === value) return;
        const requestId = createRequestId('preset-selection');
        pendingPresetSave = { requestId, complete(outcome) {
            if (!outcome.ok) return;
            acceptSavedConfig(outcome.config, { selectedField: field });
        } };
        postSaveConfig({ requestId, payload: { presetSelection: { presetName, field, value } } });
    }

    function saveForm(root, role) {
        const page = root.querySelector(`[data-config-page-panel="${role}"]`);
        if (guardPresetBusy() || !validateSamplingForm(page)) return;
        const saved = getSavedConfig();
        const draft = syncConfigDraft(root);
        const preset = readPresetFields(root, role);
        const name = scopedName(role);
        const { formKey, presetKey } = AGENT_API_ROLES.find(item => item.value === role);
        const webChanges = (role === 'main' || root.querySelector('[data-agent-execution]')) && root.querySelector('#xb-assistant-web-provider')
            ? changedFields(normalizeWebSettings(saved), normalizeWebSettings(draft)) : {};
        const config = normalizeAgentConfig({ ...saved, ...webChanges, [formKey]: preset, [presetKey]: name,
            ...(role === 'delegate' && { delegateConfigured: true }) });
        const requestId = createRequestId(`save-${role}`);
        pendingPresetSave = { requestId, complete(outcome) {
            if (!outcome.ok) return;
            acceptSavedConfig(outcome.config || config, { savedRole: role });
        } };
        postSaveConfig({ requestId, config, payload: { ...webChanges,
            formWrite: { role, name, preset } } });
    }

    function promptForPresetName(message, fallback = '') {
        const current = fallback;
        const next = typeof window !== 'undefined' && typeof window.prompt === 'function'
            ? window.prompt(message, current)
            : current;
        if (next === null) {return '';}
        return String(next || '').trim();
    }

    function editTemplate(root, role, create) {
        const page = root.querySelector(`[data-config-page-panel="${role}"]`);
        if (guardPresetBusy() || !validateSamplingForm(page)) return;
        const selected = scopedName(role);
        const name = create ? promptForPresetName('输入新预设名称：', selected ? `${selected} 副本` : '') : selected;
        if (!name || (create && rejectExistingPresetName(name))) return;
        const preset = readPresetFields(root, role);
        commitPresetChange(root, { type: create ? 'create' : 'update', role, source: selected, name, preset,
            ...(!create && { previous: normalizeAgentPreset(getSavedConfig().presets[name]) }) });
    }

    function switchPreset(root, role, name) {
        if (guardPresetBusy()) { syncConfigToForm(root); return; }
        const draft = syncConfigDraft(root);
        const preset = Object.hasOwn(state.config.presets, name) ? state.config.presets[name] : formPreset(role, draft);
        setRoleDraft(draft, role, name, preset);
        requestConfigFormSync();
        render?.();
    }

    function selectConfigPage(root, role) {
        syncConfigDraft(root);
        state.configPage = normalizeConfigPage(role);
        syncConfigToForm(root);
    }

    function bindSettingsPanelEvents(root) {
        if (!root?.querySelector?.('#xb-assistant-provider')) return;
        root.querySelector('[data-agent-execution]')?.addEventListener('change', event => {
            const { value: role, dataset: { agentExecution: scope } } = event.currentTarget;
            if (guardPresetBusy()) { syncConfigToForm(root); return; }
            pendingExecution = state.configPage = role;
            syncConfigPage(root);
            const requestId = createRequestId('execution-api');
            pendingPresetSave = { requestId, complete(outcome) {
                pendingExecution = undefined;
                if (outcome.ok) acceptSavedConfig(outcome.config);
                syncConfigToForm(root);
            } };
            postSaveConfig({ requestId, payload: { executionApi: { scope, role } } });
        });
        for (const scope of ['main', 'delegate', 'logistics']) {
            const field = name => root.querySelector(`#${connectionFieldPrefix(scope)}-${name}`);
            if (!field('provider')) continue;
            const capture = () => syncConfigDraft(root);
            const updateCapability = () => { capture(); syncReasoningControls(root, scope); syncRuntimeText(root); };
            bindVertexSettings(root, () => {
                capture();
                const preset = formPreset(scope);
                syncVertexSettings(root, preset.provider, preset.vertex, scope);
            }, showToast, [scope]);
            field('provider').addEventListener('change', () => {
                const previous = formPreset(scope);
                const preset = { ...readPresetFields(root, scope, previous, previous.provider), provider: field('provider').value };
                const draft = syncConfigDraft(root);
                setRoleDraft(draft, scope, scopedName(scope, draft), preset);
                requestConfigFormSync();
                render?.();
            });
            for (const name of ['model', 'base-url']) field(name)?.addEventListener('input', updateCapability);
            for (const name of ['api-key', 'max-tokens', 'reasoning-budget']) field(name)?.addEventListener('input', capture);
            for (const name of ['tool-mode', 'model-list-auth', 'reasoning-effort']) field(name)?.addEventListener('change', capture);
            field('reasoning-mode')?.addEventListener('change', updateCapability);
            field('model-pulled')?.addEventListener('change', () => {
                if (!field('model-pulled').value) return;
                field('model').value = field('model-pulled').value;
                updateCapability();
            });
            field('saved-models')?.addEventListener('input', event => {
                updateModelList(scope, event.target.value.split('\n'));
                const preset = formPreset(scope);
                fillModelSelect(field('model-pulled'), preset.savedModels, preset.model);
            });
            bindInputVisibilityToggle(root, `#${connectionFieldPrefix(scope)}-toggle-key`, `#${connectionFieldPrefix(scope)}-api-key`);
            field('model-image-input')?.addEventListener('change', () => {
                capture();
                if (scope !== 'logistics') {
                    const policy = imagePolicy(scope);
                    for (const update of imageBindings) update(scope, policy);
                    render?.();
                }
            });
            bindSamplingSettings(root, capture, scope);
            field('pull-models')?.addEventListener('click', async () => {
                collapseKeyboardBeforeRerender();
                capture();
                const config = getActiveProviderConfig({ role: scope });
                const { provider } = config;
                const key = getProviderStateKey(provider, scope);
                pulls.set(key, config);
                const setStatus = status => { state.pullStateByProvider = { ...state.pullStateByProvider, [key]: status }; };
                setStatus({ status: 'loading', message: '正在拉取模型列表…' });
                requestConfigFormSync();
                render?.();
                try {
                    const models = await pullModels(config);
                    if (pulls.get(key) !== config) return;
                    const success = { status: 'success', message: `已拉取 ${models.length} 个模型` };
                    const now = getActiveProviderConfig({ role: scope });
                    if (['currentPresetName', 'provider', 'baseUrl', 'apiKey', 'modelListAuth'].some(k => config[k] !== now[k])
                        || JSON.stringify(now.vertex) !== JSON.stringify(config.vertex)) {
                        setStatus({ status: 'idle', message: '' });
                    } else {
                        updateModelList(scope, models);
                        setStatus(success);
                    }
                } catch (error) {
                    if (pulls.get(key) !== config) return;
                    setStatus({ status: 'error', message: describeError(error) });
                } finally {
                    if (pulls.get(key) === config) pulls.delete(key);
                }
                requestConfigFormSync();
                render?.();
                clampWindowScrollAfterRender();
            });
        }

        if (isListLayout) bindPresetList(root);

        bindWebSettingsGuide(root);
        root.querySelector('#xb-assistant-web-provider')?.addEventListener('change', () => {
            const draft = syncConfigDraft(root);
            syncWebSettingsForm(root, draft);
        });
        for (const { id } of WEB_PROVIDERS) {
            root.querySelector(`#xb-assistant-${id}-api-key`)?.addEventListener('input', () => syncConfigDraft(root));
            bindInputVisibilityToggle(root, `#xb-assistant-toggle-${id}-key`, `#xb-assistant-${id}-api-key`);
        }

        root.querySelectorAll('[data-config-page]').forEach((button) => {
            button.addEventListener('click', (event) => {
                selectConfigPage(root, event.currentTarget.dataset.configPage);
            });
        });

        for (const { value: role } of AGENT_API_ROLES) {
            const button = action => root.querySelector(`#${connectionFieldPrefix(role)}-${action}`);
            button('preset-select')?.addEventListener('change', event => switchPreset(root, role, event.currentTarget.value));
            button('save')?.addEventListener('click', () => saveForm(root, role));
            button('new-preset')?.addEventListener('click', () => editTemplate(root, role, true));
            button('update-preset')?.addEventListener('click', () => editTemplate(root, role, false));
            button('rename-preset')?.addEventListener('click', () => renamePreset(root, scopedName(role)));
            button('delete-preset')?.addEventListener('click', () => deletePreset(root, scopedName(role)));
        }
    }

    return {
        getSavedConfig,
        saveModelSelection,
        acceptSavedConfig,
        getActiveProviderConfig,
        bindImageInput,
        // Image input is an Assistant request policy, not a provider protocol field.
        isImageInputEnabled(options = {}) {
            return imagePolicy(options.role || 'main', options.runtime).enabled;
        },
        getActiveProviderConfigFromForm(root, options = {}) {
            state.configDraft = readDraftFromForm(root);
            return getActiveProviderConfig({ role: state.configPage, ...options });
        },
        selectConfigPage,
        syncConfigToForm,
        syncPresetList,
        completePresetSave,
        bindSettingsPanelEvents,
        destroy,
    };
}
