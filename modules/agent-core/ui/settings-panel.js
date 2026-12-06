import { pullModelsForProvider } from '../model-list.js';
export { pullModelsForProvider } from '../model-list.js';
import {
    AGENT_SETTINGS_CONFIG_VERSION,
    DEFAULT_PRESET_NAME,
    LOGISTICS_API_LABEL,
    buildDefaultPreset,
    normalizeAgentConfig,
    normalizeMaxTokens,
    normalizeAgentPreset,
    normalizePresetName,
} from '../config.js';
import { normalizeSavedModels } from '../model-catalog.js';
import {
    resolveAgentPreset,
    TOOL_MODE_OPTIONS,
    getProviderLabel,
    normalizeTemperature,
    shouldSendTemperature,
} from '../provider-resolution.js';
import {
    getReasoningEffortOptions,
    getReasoningModeOptions,
    resolveReasoningCapability,
} from '../reasoning-capabilities.js';
import {
    normalizeReasoningConfig,
    REASONING_MODE_OPTIONS,
} from '../reasoning-config.js';
import { WEB_PROVIDERS, normalizeWebSettings } from '../web/settings.js';
import { bindWebSettingsGuide, readWebSettingsForm, syncWebSettingsForm } from './web-settings.js';
import { connectionFieldPrefix, isToolModeProvider, syncBaseUrlHint, syncModelListAuthControls } from './connection-fields.js';
import { SAMPLING_PARAMETERS, normalizeSampling } from '../sampling.js';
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

function syncSelectValue(select, options, value) {
    const choices = options.some(option => option.value === value)
        ? options : [...options, { value, label: value }];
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

// 预设表（对象，键 = 预设名）的纯变换：都返回新对象并按给定顺序重建键，
// 因为落盘后的顺序就是对象的键顺序（normalizeAgentConfig 的 presetNames = Object.keys）。
function reorderRecord(record, names) {
    const next = {};
    names.forEach((name) => {
        if (Object.hasOwn(record, name)) next[name] = record[name];
    });
    Object.keys(record).forEach((name) => {
        if (!Object.hasOwn(next, name)) next[name] = record[name];
    });
    return next;
}

function renameRecordKey(record, from, to) {
    const next = {};
    Object.entries(record).forEach(([key, value]) => {
        next[key === from ? to : key] = value;
    });
    return next;
}

function omitRecordKey(record, omitted) {
    const next = {};
    Object.entries(record).forEach(([key, value]) => {
        if (key !== omitted) next[key] = value;
    });
    return next;
}

function insertRecordAfter(record, afterKey, key, value) {
    const next = {};
    Object.entries(record).forEach(([entryKey, entryValue]) => {
        next[entryKey] = entryValue;
        if (entryKey === afterKey) next[key] = value;
    });
    return next;
}

function clonePlain(value) {
    return value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value;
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

    function requestConfigFormSync() {
        state.configFormSyncPending = true;
    }

    function getProviderStateKey(provider, scope = 'main') {
        const normalizedProvider = String(provider || '').trim() || 'openai-compatible';
        return scope === 'main' ? JSON.stringify([ensureConfigDraft().currentPresetName, normalizedProvider]) : `${scope}:${normalizedProvider}`;
    }

    function getPullState(provider, scope = 'main') {
        return state.pullStateByProvider?.[getProviderStateKey(provider, scope)] || { status: 'idle', message: '' };
    }

    function setProviderModels(provider, models, scope = 'main') {
        state.modelOptionsByProvider = {
            ...(state.modelOptionsByProvider || {}),
            [getProviderStateKey(provider, scope)]: Array.isArray(models) ? models : [],
        };
    }

    function getProviderModels(provider, scope = 'main') {
        const key = getProviderStateKey(provider, scope);
        return Array.isArray(state.modelOptionsByProvider?.[key]) ? state.modelOptionsByProvider[key] : [];
    }

    function resolveExistingPresetName(presetName, fallbackName, presets = state.config?.presets || {}) {
        const normalizedName = normalizePresetName(presetName || fallbackName || DEFAULT_PRESET_NAME);
        if (presets[normalizedName]) return normalizedName;
        if (fallbackName && presets[fallbackName]) return fallbackName;
        return Object.keys(presets)[0] || DEFAULT_PRESET_NAME;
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

    function buildDraftFromPreset(presetName, preset, sourceConfig = state.config) {
        const normalizedPresetName = normalizePresetName(presetName || DEFAULT_PRESET_NAME);
        const sourcePreset = preset && typeof preset === 'object' ? preset : buildDefaultPreset();
        const provider = sourcePreset.provider || 'openai-compatible';
        const providerDraftFields = buildProviderDraftFields(sourcePreset);
        const delegatePresetName = resolveExistingPresetName(sourceConfig?.delegatePresetName, normalizedPresetName, sourceConfig?.presets);
        const delegateSource = sourceConfig?.delegateConfig && typeof sourceConfig.delegateConfig === 'object'
            ? sourceConfig.delegateConfig
            : ((sourceConfig?.presets || {})[delegatePresetName] || sourcePreset);
        return {
            currentPresetName: normalizedPresetName,
            presetDraftName: normalizedPresetName,
            provider,
            ...providerDraftFields,
            ...normalizeWebSettings(sourceConfig),
            delegatePresetName,
            delegateConfig: normalizeAgentPreset(delegateSource),
        };
    }

    function ensureConfigDraft() {
        if (state.configDraft) return state.configDraft;
        const currentPresetName = normalizePresetName(state.config?.currentPresetName || DEFAULT_PRESET_NAME);
        const currentPreset = (state.config?.presets || {})[currentPresetName] || buildDefaultPreset();
        state.configDraft = buildDraftFromPreset(currentPresetName, currentPreset);
        return state.configDraft;
    }

    // The independent logistics draft survives switching a main preset or saving another role.
    let logisticsDraft;
    function formPreset(scope, draft = ensureConfigDraft()) {
        if (scope === 'logistics') return logisticsDraft ?? state.config?.logisticsConfig ?? buildDefaultPreset();
        if (scope === 'delegate') return draft.delegateConfig;
        return { provider: draft.provider, ...buildProviderConfigFromDraft(draft) };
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
            presetDraftName: normalizePresetName(root.querySelector('#xb-assistant-preset-name')?.value),
            ...readWebSettingsForm(root, draft),
            delegatePresetName: resolveExistingPresetName(root.querySelector('#xb-assistant-delegate-preset-select')?.value || draft.delegatePresetName, draft.currentPresetName),
            delegateConfig: readPresetFields(root, 'delegate'),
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
        const name = scope === 'delegate' ? draft.delegatePresetName : scope === 'logistics' ? LOGISTICS_API_LABEL : draft.currentPresetName;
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
        if (runtime && role === 'main') {
            const config = getSavedConfig(), name = config.currentPresetName, preset = config.presets[name];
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

    function syncPresetDraftName(root) {
        ensureConfigDraft();
        state.configDraft = {
            ...state.configDraft,
            presetDraftName: normalizePresetName(root.querySelector('#xb-assistant-preset-name')?.value),
        };
    }

    function buildRuntimeText(draft = ensureConfigDraft(), provider = draft.provider || 'openai-compatible', scope = 'main') {
        const pullState = getPullState(provider, scope);
        if (typeof getRuntimeSummaryText === 'function') {
            return getRuntimeSummaryText({
                state,
                draft,
                provider,
                pullState,
                providerLabel: getProviderLabel(provider),
            });
        }
        return `预设「${draft.currentPresetName || DEFAULT_PRESET_NAME}」 · ${getProviderLabel(provider)}`;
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
            capabilityText.hidden = provider === VERTEX_PROVIDER;
            capabilityText.textContent = capability.unsupportedReason
                || `能力配置：${capability.profileId}`;
        }
        if (effortSelect) {
            syncSelectValue(effortSelect, [
                { value: '', label: REASONING_MODE_OPTIONS[0].label }, ...getReasoningEffortOptions(capability),
            ], effort);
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
        const { provider } = formPreset(scope, draft);
        const name = scope === 'delegate' ? '分身' : scope === 'logistics' ? LOGISTICS_API_LABEL : draft.currentPresetName;
        runtimeEl.textContent = buildRuntimeText({ ...draft, currentPresetName: name, provider }, provider, scope);
    }

    function syncConfigToForm(root) {
        if (!state.config) return;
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
                presetOptions,
            );
            presetSelect.value = draft.currentPresetName || state.config.currentPresetName || DEFAULT_PRESET_NAME;
        }
        if (isListLayout) syncPresetList();
        if (delegatePresetSelect) {
            refillSelect(delegatePresetSelect, presetOptions);
            delegatePresetSelect.value = resolveExistingPresetName(draft.delegatePresetName, draft.currentPresetName);
        }
        if (logisticsPresetSelect) {
            refillSelect(logisticsPresetSelect, presetOptions, '载入已存预设');
            logisticsPresetSelect.value = '';
        }
        presetNameInput.value = draft.presetDraftName || draft.currentPresetName || DEFAULT_PRESET_NAME;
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
            const models = scope === 'main' ? preset.savedModels : getProviderModels(provider, scope);
            if (field('saved-models')) field('saved-models').value = models.join('\n');
            fillModelSelect(field('model-pulled'), models, preset.model);
            syncInlinePullStatus(root, `#${prefix}-model-pull-status`, getPullState(provider, scope));
            syncSamplingForm(root, preset, scope);
        }
        syncWebSettingsForm(root, draft);
        syncRuntimeText(root);
    }

    // 预设操作由两种布局共用；保存确认前不改变预设表，不把表单草稿顺带写入。
    // 切换预设时 state.config 会掺进草稿里的全局项（见 buildSelectionConfig），所以另存一份“已保存基线”，
    // 行操作的落盘内容以基线为准；基线靠引用识别：state.config 被外部（保存 / 刷新）换掉就重新取。
    let presetBaseline = null;
    let presetOwned = null;
    let pendingPresetSave = null;
    let presetListView = null;

    function getSavedConfig() {
        if (!presetBaseline || state.config !== presetOwned) {
            presetBaseline = state.config;
            presetOwned = null;
        }
        return presetBaseline;
    }

    // 面板自己改写 state.config 的唯一入口：先把外部换进来的基线记下，再覆盖。
    function commitPanelConfig(next, { saved = false } = {}) {
        getSavedConfig();
        state.config = next;
        presetOwned = state.config;
        if (saved) presetBaseline = next;
    }

    function getPresetNames(config = state.config) {
        return Array.isArray(config?.presetNames) && config.presetNames.length
            ? config.presetNames.map(String)
            : Object.keys(config?.presets || {});
    }

    function getSelectedPresetName(names) {
        const candidates = [state.configDraft?.currentPresetName, state.config?.currentPresetName];
        return candidates.find(name => names.includes(name)) ?? names[0] ?? '';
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
     * selectName 用于删除当前预设后选中邻居，以及新建后选中新预设。
     */
    function commitPresetChange(root, { transform, remap = name => name, requestPrefix, selectName = '', activate = false }) {
        const saved = getSavedConfig();
        const remapNames = (config, presets) => ({
            ...config,
            presets,
            currentPresetName: remap(config.currentPresetName),
            delegatePresetName: remap(config.delegatePresetName),
        });
        const nextSaved = normalizeAgentConfig(remapNames(saved, transform(saved.presets)));
        if (activate) nextSaved.currentPresetName = selectName;
        if (typeof saveConfig !== 'function') return;
        const requestId = createRequestId(requestPrefix);
        pendingPresetSave = { requestId, complete(outcome) {
            if (!outcome.ok) {
                syncConfigDirty(saved);
                syncPresetList();
                return;
            }
            const confirmed = normalizeAgentConfig(outcome.config || nextSaved);
            const draft = ensureConfigDraft();
            state.config = normalizeAgentConfig(remapNames(state.config, confirmed.presets));
            presetBaseline = confirmed;
            presetOwned = state.config;
            state.configDraft = {
                ...draft,
                currentPresetName: remap(draft.currentPresetName),
                presetDraftName: remap(draft.presetDraftName),
                delegatePresetName: remap(draft.delegatePresetName),
            };
            if (selectName) {
                commitPanelConfig(buildSelectionConfig(state.configDraft, selectName));
                state.configDraft = activate
                    ? { ...state.configDraft, currentPresetName: selectName, presetDraftName: selectName }
                    : buildDraftFromPreset(selectName, state.config.presets[selectName], state.config);
            }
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
                payload: buildConfigSavePayload(nextSaved),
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
        // 纯数字样的键名会被 JS 固定排在对象最前，自定义顺序存不住：直接拒绝，免得界面和落盘不一致。
        const probe = Object.keys(reorderRecord(state.config.presets, next));
        if (probe.some((name, index) => name !== next[index])) {
            showToast?.('名称为纯数字的预设会固定排在最前，无法调整到这个顺序');
            return;
        }
        commitPresetChange(root, {
            transform: presets => reorderRecord(presets, next),
            requestPrefix: 'reorder-preset',
        });
    }

    function duplicatePresetRow(root, name) {
        if (guardPresetBusy()) return;
        if (!getSavedConfig().presets?.[name]) {
            showToast?.('找不到要复制的预设');
            return;
        }
        const copyName = pickCopyName(name, getPresetNames());
        commitPresetChange(root, {
            // 以该行“已保存”的内容为准，插在原行之后
            transform: presets => insertRecordAfter(presets, name, copyName, clonePlain(presets[name])),
            requestPrefix: 'duplicate-preset',
        });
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
        commitPresetChange(root, {
            transform: presets => renameRecordKey(presets, name, nextName),
            remap: current => (current === name ? nextName : current),
            requestPrefix: 'rename-preset',
        });
    }

    function deletePreset(root, name) {
        const names = getPresetNames();
        if (names.length <= 1) {
            showToast?.('至少要保留一套预设');
            return;
        }
        if (guardPresetBusy()) return;
        if (!confirmAction(`确定删除预设“${name}”？`)) return;
        const rest = names.filter(item => item !== name);
        const neighbor = rest[Math.min(Math.max(names.indexOf(name), 0), rest.length - 1)];
        commitPresetChange(root, {
            transform: presets => omitRecordKey(presets, name),
            remap: current => (current === name ? neighbor : current),
            selectName: getSelectedPresetName(names) === name ? neighbor : '',
            requestPrefix: 'delete-preset',
        });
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
            getCurrentId: () => getSelectedPresetName(getPresetNames()),
            noun: '场景 Agent 预设',
            listId: 'agent-presets',
            menuItems: [
                { action: 'duplicate', label: '复制', icon: 'fa-clone' },
                { action: 'delete', label: '删除', icon: 'fa-trash', danger: true },
            ],
            onSelect: (name) => {
                // 再点已选中的一行不重填表单，免得冲掉未保存的编辑
                if (name === getSelectedPresetName(getPresetNames())) return;
                switchPreset(root, name);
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

    function buildConfigSavePayload(config) {
        return {
            configVersion: AGENT_SETTINGS_CONFIG_VERSION,
            workspaceFileName: config?.workspaceFileName || '',
            ...normalizeWebSettings(config),
            currentPresetName: config?.currentPresetName || DEFAULT_PRESET_NAME,
            delegatePresetName: config?.delegatePresetName || config?.currentPresetName || DEFAULT_PRESET_NAME,
            delegateConfig: config?.delegateConfig || {},
            delegateConfigured: config?.delegateConfigured === true,
            presets: config?.presets || {},
        };
    }

    function validateAndSaveConfig(nextConfig, options = {}) {
        const normalizedConfig = normalizeAgentConfig(nextConfig);

        const presetName = normalizePresetName(
            options.presetName || normalizedConfig.currentPresetName || DEFAULT_PRESET_NAME,
        );
        const requestId = createRequestId(options.requestPrefix || 'save-config');
        pendingPresetSave = { requestId, complete(outcome) {
            if (!outcome.ok) return;
            const confirmed = normalizeAgentConfig(outcome.config || normalizedConfig);
            commitPanelConfig(confirmed, { saved: true });
            state.configDraft = buildDraftFromPreset(presetName, confirmed.presets[presetName], confirmed);
            state.configDirty = false;
            requestConfigFormSync();
            render?.();
        } };
        postSaveConfig({
            requestId,
            config: normalizedConfig,
            payload: buildConfigSavePayload(normalizedConfig),
        });
        return true;
    }

    function acceptSavedConfig(config, selectedField) {
        const confirmed = normalizeAgentConfig(config);
        const saved = getSavedConfig();
        if (saved?.updatedAt > confirmed.updatedAt) return;
        const draft = state.configDraft;
        const edited = draft?.currentPresetName;
        const name = edited && saved?.presets[edited] && confirmed.presets[edited]
            && (state.configDirty || edited !== saved.currentPresetName) ? edited : confirmed.currentPresetName;
        const next = buildDraftFromPreset(name, confirmed.presets[name], confirmed);
        if (name === edited && saved?.presets[name]) {
            const previous = buildDraftFromPreset(name, saved.presets[name], saved);
            for (const key of Object.keys(next)) {
                if (key === selectedField && name === confirmed.currentPresetName) continue;
                if (JSON.stringify(draft[key]) !== JSON.stringify(previous[key])) next[key] = draft[key];
            }
        }
        commitPanelConfig(confirmed, { saved: true });
        state.configDraft = next;
        syncConfigDirty(confirmed);
        requestConfigFormSync();
        render?.();
    }

    function saveModelSelection(field, value) {
        if (guardPresetBusy()) return;
        const saved = getSavedConfig();
        const presetName = saved.currentPresetName;
        if (saved.presets[presetName][field] === value) return;
        const requestId = createRequestId('preset-selection');
        pendingPresetSave = { requestId, complete(outcome) {
            if (!outcome.ok) return;
            acceptSavedConfig(outcome.config, field);
        } };
        postSaveConfig({ requestId, payload: { presetSelection: { presetName, field, value } } });
    }

    function presetFromDraft(draft) {
        const currentPresetName = draft.currentPresetName;
        const currentPreset = (state.config?.presets || {})[currentPresetName] || buildDefaultPreset();
        return {
            ...currentPreset,
            provider: draft.provider,
            ...buildProviderConfigFromDraft(draft),
        };
    }

    function configFromDraft(draft, options = {}) {
        const nextPresetName = normalizePresetName(options.presetName || draft.presetDraftName);
        return {
            ...state.config,
            ...normalizeWebSettings(draft),
            currentPresetName: nextPresetName,
            delegatePresetName: resolveExistingPresetName(draft.delegatePresetName, nextPresetName),
            delegateConfig: draft.delegateConfig,
            delegateConfigured: options.configureDelegate === true || state.config?.delegateConfigured === true,
            presets: { ...state.config?.presets, [nextPresetName]: presetFromDraft(draft) },
        };
    }

    function configFormFingerprint(config) {
        const payload = buildConfigSavePayload(normalizeAgentConfig(config));
        // Compare form values, not whether a default was explicitly stored.
        // This projection never changes the persisted configuration.
        for (const preset of [...Object.values(payload.presets), payload.delegateConfig]) {
            preset.sampling = Object.fromEntries(SAMPLING_PARAMETERS.map(parameter => [
                parameter.key, preset.sampling[parameter.key] || { enabled: false, value: parameter.value },
            ]));
        }
        return JSON.stringify(payload);
    }

    function syncConfigDirty(saved) {
        state.configDirty = configFormFingerprint(configFromDraft(ensureConfigDraft())) !== configFormFingerprint(saved);
    }

    function validChatSampling(root) {
        return [...root.querySelectorAll('[data-config-page-panel]:not([data-config-page-panel="logistics"])')].every(validateSamplingForm);
    }

    function saveConfigFromForm(root, options = {}) {
        if (guardPresetBusy()) return;
        if (!validChatSampling(root)) return;
        const draft = syncConfigDraft(root);
        const nextPresetName = normalizePresetName(options.presetName || draft.presetDraftName);
        const currentPresetName = normalizePresetName(draft.currentPresetName || state.config?.currentPresetName || DEFAULT_PRESET_NAME);
        if (nextPresetName !== currentPresetName && rejectExistingPresetName(nextPresetName)) return;
        validateAndSaveConfig(configFromDraft(draft, options), {
            presetName: nextPresetName,
            requestPrefix: options.requestPrefix,
        });
    }

    function promptForPresetName(message, fallback = '') {
        const current = normalizePresetName(fallback || DEFAULT_PRESET_NAME);
        const next = typeof window !== 'undefined' && typeof window.prompt === 'function'
            ? window.prompt(message, current)
            : current;
        if (next === null) {return '';}
        return normalizePresetName(next);
    }

    function createPresetFromForm(root) {
        if (guardPresetBusy()) return;
        if (!validChatSampling(root)) return;
        const draft = syncConfigDraft(root);
        const nextPresetName = promptForPresetName('输入新预设名称：', `${draft.currentPresetName || DEFAULT_PRESET_NAME} 副本`);
        if (!nextPresetName) {
            showToast?.('预设名称不能为空');
            return;
        }
        if (rejectExistingPresetName(nextPresetName)) return;
        const nextPreset = presetFromDraft(draft);
        commitPresetChange(root, {
            transform: presets => insertRecordAfter(presets, draft.currentPresetName, nextPresetName, nextPreset),
            selectName: nextPresetName,
            activate: true,
            requestPrefix: 'create-preset',
        });
    }

    function renameCurrentPreset(root) {
        const draft = syncConfigDraft(root);
        const currentPresetName = normalizePresetName(draft.currentPresetName || state.config?.currentPresetName || DEFAULT_PRESET_NAME);
        renamePreset(root, currentPresetName);
    }

    function deleteCurrentPreset(root) {
        const draft = syncConfigDraft(root);
        deletePreset(root, draft.currentPresetName);
    }

    // 切换预设时把草稿里的全局项（Web 设置 / 分身）带进 state.config，预设内容则换成目标预设的已保存内容。
    function buildSelectionConfig(draft, nextPresetName, baseConfig = state.config) {
        return normalizeAgentConfig({
            ...baseConfig,
            ...normalizeWebSettings(draft),
            currentPresetName: nextPresetName,
            delegatePresetName: resolveExistingPresetName(draft.delegatePresetName, nextPresetName, baseConfig.presets),
            delegateConfig: draft.delegateConfig,
        });
    }

    function switchPreset(root, rawName) {
        if (guardPresetBusy()) { syncConfigToForm(root); return; }
        const nextPresetName = normalizePresetName(rawName);
        const nextPreset = (state.config?.presets || {})[nextPresetName] || buildDefaultPreset();
        const draft = syncConfigDraft(root);
        commitPanelConfig(buildSelectionConfig(draft, nextPresetName));
        state.configDraft = buildDraftFromPreset(nextPresetName, nextPreset, state.config);
        requestConfigFormSync();
        render?.();
    }

    function bindSettingsPanelEvents(root) {
        if (!root?.querySelector?.('#xb-assistant-provider')) return;
        for (const scope of ['main', 'delegate', 'logistics']) {
            const field = name => root.querySelector(`#${connectionFieldPrefix(scope)}-${name}`);
            if (!field('provider')) continue;
            const capture = () => {
                if (scope === 'logistics') logisticsDraft = readPresetFields(root, scope);
                else syncConfigDraft(root);
            };
            const updateCapability = () => { capture(); syncReasoningControls(root, scope); syncRuntimeText(root); };
            bindVertexSettings(root, () => {
                capture();
                const preset = formPreset(scope);
                syncVertexSettings(root, preset.provider, preset.vertex, scope);
            }, showToast, [scope]);
            field('provider').addEventListener('change', () => {
                const previous = formPreset(scope);
                const preset = { ...readPresetFields(root, scope, previous, previous.provider), provider: field('provider').value };
                if (scope === 'logistics') logisticsDraft = preset;
                else if (scope === 'delegate') syncConfigDraft(root).delegateConfig = preset;
                else Object.assign(syncConfigDraft(root), { provider: preset.provider, ...buildProviderDraftFields(preset) });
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
                const draft = ensureConfigDraft();
                draft.savedModels = normalizeSavedModels(event.target.value.split('\n'));
                state.configDirty = true;
                fillModelSelect(field('model-pulled'), draft.savedModels, draft.model);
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
            const pulls = new Map();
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
                    if (scope === 'main') {
                        const now = getActiveProviderConfig();
                        if (['currentPresetName', 'provider', 'baseUrl', 'apiKey', 'modelListAuth'].some(k => config[k] !== now[k])
                            || JSON.stringify(now.vertex) !== JSON.stringify(config.vertex)) {
                            setStatus({ status: 'idle', message: '' });
                        } else {
                            ensureConfigDraft().savedModels = normalizeSavedModels(models);
                            state.configDirty = true;
                            setStatus(success);
                        }
                    } else {
                        setProviderModels(provider, models, scope);
                        setStatus(success);
                    }
                } catch (error) {
                    if (pulls.get(key) !== config) return;
                    if (scope !== 'main') setProviderModels(provider, [], scope);
                    setStatus({ status: 'error', message: describeError(error) });
                } finally {
                    if (pulls.get(key) === config) pulls.delete(key);
                }
                requestConfigFormSync();
                render?.();
                clampWindowScrollAfterRender();
            });
        }

        root.querySelector('#xb-assistant-preset-select')?.addEventListener('change', (event) => {
            switchPreset(root, event.currentTarget.value);
        });

        if (isListLayout) bindPresetList(root);

        root.querySelector('#xb-assistant-preset-name')?.addEventListener('input', () => {
            syncPresetDraftName(root);
        });

        bindWebSettingsGuide(root);
        root.querySelector('#xb-assistant-web-provider')?.addEventListener('change', () => {
            const draft = syncConfigDraft(root);
            syncWebSettingsForm(root, draft);
        });
        for (const { id } of WEB_PROVIDERS) {
            root.querySelector(`#xb-assistant-${id}-api-key`)?.addEventListener('input', () => syncConfigDraft(root));
            bindInputVisibilityToggle(root, `#xb-assistant-toggle-${id}-key`, `#xb-assistant-${id}-api-key`);
        }

        root.querySelector('#xb-assistant-delegate-preset-select')?.addEventListener('change', (event) => {
            const nextPresetName = resolveExistingPresetName(
                event.currentTarget?.value,
                state.configDraft?.currentPresetName || state.config?.currentPresetName || DEFAULT_PRESET_NAME,
            );
            const nextPreset = (state.config?.presets || {})[nextPresetName] || buildDefaultPreset();
            const draft = syncConfigDraft(root);
            state.configDraft = {
                ...draft,
                delegatePresetName: nextPresetName,
                delegateConfig: normalizeAgentPreset(nextPreset),
            };
            requestConfigFormSync();
            render?.();
        });

        root.querySelector('#xb-assistant-logistics-preset-select')?.addEventListener('change', (event) => {
            const name = event.currentTarget.value;
            if (!name) return;
            logisticsDraft = normalizeAgentPreset(getSavedConfig().presets[name]);
            requestConfigFormSync();
            render?.();
        });

        root.querySelectorAll('[data-config-page]').forEach((button) => {
            button.addEventListener('click', (event) => {
                syncConfigDraft(root);
                state.configPage = normalizeConfigPage(event.currentTarget?.dataset?.configPage);
                syncConfigPage(root);
                syncConfigToForm(root);
            });
        });

        root.querySelector('#xb-assistant-new-preset')?.addEventListener('click', () => {
            createPresetFromForm(root);
        });

        root.querySelector('#xb-assistant-rename-preset')?.addEventListener('click', () => {
            renameCurrentPreset(root);
        });

        root.querySelector('#xb-assistant-save')?.addEventListener('click', () => {
            saveConfigFromForm(root);
        });

        root.querySelector('#xb-assistant-delegate-save')?.addEventListener('click', () => {
            saveConfigFromForm(root, {
                requestPrefix: 'save-delegate-config',
                configureDelegate: true,
            });
        });

        root.querySelector('#xb-assistant-logistics-save')?.addEventListener('click', () => {
            const page = root.querySelector('[data-config-page-panel="logistics"]');
            if (guardPresetBusy() || !validateSamplingForm(page)) return;
            const model = page.querySelector('#xb-assistant-logistics-model');
            model.required = true;
            model.value = model.value.trim();
            if (!model.reportValidity()) return;
            logisticsDraft = readPresetFields(root, 'logistics');
            const requestId = createRequestId('save-logistics');
            const logisticsConfig = logisticsDraft;
            pendingPresetSave = { requestId, complete(outcome) {
                if (!outcome.ok) return;
                const confirmed = outcome.config?.logisticsConfig ?? logisticsConfig;
                presetBaseline = { ...getSavedConfig(), logisticsConfig: confirmed };
                state.config = { ...state.config, logisticsConfig: confirmed };
                presetOwned = state.config;
                if (logisticsDraft === logisticsConfig) logisticsDraft = undefined;
                requestConfigFormSync();
                render?.();
            } };
            postSaveConfig({ requestId, config: { ...getSavedConfig(), logisticsConfig }, payload: { logisticsConfig } });
        });

        root.querySelector('#xb-assistant-delete-preset')?.addEventListener('click', () => {
            deleteCurrentPreset(root);
        });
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
            return getActiveProviderConfig(options);
        },
        syncConfigToForm,
        syncPresetList,
        completePresetSave,
        bindSettingsPanelEvents,
        destroy,
    };
}
