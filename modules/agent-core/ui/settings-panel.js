import { DEFAULT_MODEL_LIST_AUTH } from '../model-list-auth.js';
import { pullServiceModels } from '../model-list.js';
export { pullModelsForProvider } from '../model-list.js';
import { matchesConfigSave, normalizeAgentConfig, normalizeMaxTokens, normalizeModel, normalizeService } from '../config.js';
import { connectionFor, selectedModelId, findModel, MODEL_COPY } from '../models.js';
import { openModelChooser, choiceLabel } from './model-chooser.js';
import { openModelBatch } from './model-batch.js';
import { TOOL_MODE_OPTIONS, getProviderLabel, isToolModeProvider, normalizeTemperature } from '../provider-resolution.js';
import {
    resolveReasoningCapability,
    resolveResponsesInstructionRole,
    resolveRuntimeReasoning,
} from '../reasoning-capabilities.js';
import { normalizeReasoningConfig } from '../reasoning-config.js';
import { applyReasoningChoice, reasoningChoice } from './reasoning-choice.js';
import { bindWebSettings, syncWebSettingsForm } from './web-settings.js';
import { bindApiKeyInput, connectionFieldPrefix, syncApiKeyInput, syncBaseUrlHint, syncModelListAuthControls } from './connection-fields.js';
import { readSamplingForm, syncSamplingForm, bindSamplingSettings, validateSamplingForm } from './sampling-settings.js';
import { vertexRuntimeFields, VERTEX_PROVIDER } from '../vertex-config.js';
import { readVertexSettings, syncVertexSettings, bindVertexSettings, guardVertexImport, hasVertexImport } from './vertex-settings.js';
import { syncHostedProviderHint, syncModelList, syncWindowChoices } from './settings-markup.js';

function refillSelect(select, options, placeholderLabel = '') {
    select.replaceChildren();
    if (placeholderLabel) {
        const placeholder = select.ownerDocument.createElement('option');
        placeholder.value = '';
        placeholder.textContent = placeholderLabel;
        select.appendChild(placeholder);
    }
    options.forEach((option) => {
        const item = select.ownerDocument.createElement('option');
        item.value = option.value;
        item.textContent = option.label;
        item.disabled = option.disabled === true;
        select.appendChild(item);
    });
}

function syncSelectValue(select, options, value) {
    const choices = options.some(option => option.value === value)
        ? options : [...options, { value, label: value, disabled: true }];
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

function defaultDescribeError(error) {
    return error instanceof Error ? error.message : String(error || 'unknown_error');
}

function fieldFeedback(root, name, message = '') {
    const input = root.querySelector('#xb-assistant-' + name);
    const feedback = root.querySelector('#xb-assistant-' + name + '-error');
    feedback.textContent = message;
    feedback.hidden = !message;
    if (message) {
        input.setAttribute('aria-invalid', 'true');
        input.focus();
    } else input.removeAttribute('aria-invalid');
}

export function createAgentSettingsPanel(deps = {}) {
    const {
        state,
        render,
        showToast,
        createRequestId = (prefix = 'req') => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        saveConfig,
        pullModels = pullServiceModels,
        describeError = defaultDescribeError,
    } = deps;
    const pending = new Map();
    const pendingSaves = () => [...pending.values()];
    let saveTarget;
    const savedMessages = { service: MODEL_COPY.savedService, delete: MODEL_COPY.deletedService,
        model: MODEL_COPY.savedModel, web: MODEL_COPY.savedWeb, compaction: MODEL_COPY.savedCompaction };
    function syncSaveTarget() {
        const fields = activeForm?.querySelector('[data-xb-agent-config-fields]');
        if (fields) fields.dataset.saveTarget = saveTarget || '';
    }
    let batch;
    let activeForm;
    let serviceBrowser;
    const getSavedConfig = () => state.config;
    const id = prefix => createRequestId(prefix);
    const makeModel = (model = '') => normalizeModel({ id: id('model'), model });
    const makeService = () => normalizeService({ id: id('service') });
    function draftFor(service, current) {
        const draft = service ? normalizeService(service) : makeService();
        return {
            previous: service ? normalizeService(service) : null,
            service: draft,
            connectionOpen: !service,
            model: draft.models.find(item => item.id === current) || draft.models[0] || makeModel(),
            webChanges: {},
        };
    }
    function ensureDraft() {
        const config = getSavedConfig();
        const entry = findModel(config, config.mainModelId);
        return state.configDraft ??= draftFor(entry?.service || config.services[0], entry?.model.id);
    }
    function formPreset() {
        return connectionFor(ensureDraft());
    }
    function updateDirty() {
        const draft = ensureDraft();
        state.configDirty = !!draft.edited || !!draft.editorDirty || Object.keys(draft.webChanges).length > 0;
    }
    function acceptSavedConfig(config, submittedService) {
        const saved = normalizeAgentConfig(config);
        if (state.config?.updatedAt > saved.updatedAt) return;
        const old = state.configDraft;
        state.config = saved;
        if (old) {
            const target = saved.services.find(service => service.id === old.service.id);
            const ownService = submittedService?.id === old.service.id;
            const inEditor = old.editing || batch?.open || hasVertexImport(old.service);
            if (ownService) {
                // A delayed confirmation advances the saved baseline, not the user's newer draft.
                old.previous = target ?? null;
                old.edited = JSON.stringify(normalizeService(old.service)) !== JSON.stringify(submittedService);
            }
            const addingService = !old.previous && old.open;
            const refresh = !inEditor && !old.edited && (ownService || !addingService);
            const draft = refresh ? draftFor(target || saved.services[0], old.model.id) : old;
            if (!ownService && target) draft.connectionOpen = old.connectionOpen;
            draft.open = old.open;
            draft.webOpen = old.webOpen;
            draft.webChanges = Object.fromEntries(Object.entries(old.webChanges)
                .filter(([key, value]) => value !== saved[key]));
            state.configDraft = draft;
            updateDirty();
        }
        for (const update of imageBindings) update();
        state.configFormSyncPending = true;
        render?.();
    }
    function completePresetSave(requestId, outcome) {
        const request = pending.get(requestId);
        if (!request) return false;
        pending.delete(requestId);
        if (!outcome.ok) return true;
        let { submittedService } = request;
        // A later write acknowledges the entire file. It can confirm older
        // edits even if their own check is offline, but only on an exact match.
        if (!request.background) {
            for (const earlier of pending.values()) {
                if (!matchesConfigSave(outcome.config, earlier.payload)) continue;
                pending.delete(earlier.requestId);
                if (earlier.submittedService?.id === state.configDraft?.service.id) {
                    submittedService = earlier.submittedService;
                }
            }
        }
        acceptSavedConfig(outcome.config, submittedService);
        return true;
    }
    function choose(payload) {
        const requests = pendingSaves();
        if (state.configSave?.status === 'saving' || requests.some(request => !request.background)) return;
        const target = payload.serviceEdit ? (payload.serviceEdit.service ? 'service' : 'delete')
            : payload.selection ? 'model' : Object.hasOwn(payload, 'compactionPercent') ? 'compaction' : 'web';
        const scope = payload.serviceEdit ? 'service:' + payload.serviceEdit.id
            : payload.selection ? 'model:' + payload.selection.scope : target;
        const prior = requests.find(request => request.scope === scope);
        if (prior) {
            if (!prior.retry && JSON.stringify(prior.payload) === JSON.stringify(payload)) return;
            pending.delete(prior.requestId);
        }
        saveTarget = target;
        syncSaveTarget();
        const submittedService = payload.serviceEdit?.service === null
            ? normalizeService(ensureDraft().service) : payload.serviceEdit?.service;
        const request = { requestId: id('model-save'), payload, scope, submittedService,
            unconfirmed: prior?.payload.serviceEdit?.service, message: savedMessages[saveTarget] };
        pending.set(request.requestId, request);
        postSaveConfig(request);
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

    const imageBindings = new Set();
    function imageRecipient(name, preset) {
        const vertex = vertexRuntimeFields(preset.provider, preset);
        return JSON.stringify([name, preset.provider, vertex.baseUrl ?? preset.baseUrl, preset.model, vertex.apiKey ?? preset.apiKey, vertex.vertex]);
    }
    function imagePolicy(role) {
        const config = getSavedConfig();
        const entry = findModel(config, selectedModelId(config, role === 'delegate' ? 'assistantDelegate' : 'main'));
        if (!entry) return { recipient: null, enabled: false };
        return { recipient: imageRecipient(entry.model.id, connectionFor(entry)), enabled: entry.model.imageInput };
    }

    function bindImageInput({ role }) {
        const policy = imagePolicy(role);
        const changed = () => {
            const current = imagePolicy(role);
            if (current.recipient === policy.recipient) policy.enabled = current.enabled;
        };
        imageBindings.add(changed);
        return { enabled: () => policy.enabled, release: () => imageBindings.delete(changed) };
    }
    function syncReasoningControls(root, scope = 'main') {
        const { provider, baseUrl, model, reasoning: source, responsesInstructionRole } = formPreset();
        const roleSelect = root.querySelector(`#${connectionFieldPrefix(scope)}-responses-instruction-role`);
        if (roleSelect) {
            roleSelect.parentElement.style.display = provider === 'openai-responses' ? '' : 'none';
            refillSelect(roleSelect, [
                { value: 'auto', label: `自动（${resolveResponsesInstructionRole({ model })}）` },
                { value: 'system', label: 'system' },
                { value: 'developer', label: 'developer' },
            ]);
            roleSelect.value = responsesInstructionRole;
        }
        const prefix = `#${connectionFieldPrefix(scope)}-reasoning`;
        const capability = resolveReasoningCapability({ provider, baseUrl, model });
        const { mode, budgetTokens } = source;
        const choice = reasoningChoice(capability, source);
        const modeSelect = root.querySelector(`${prefix}-mode`);
        const capabilityText = root.querySelector(`${prefix}-capability`);
        const budgetWrap = root.querySelector(`${prefix}-budget-wrap`);
        const budgetInput = root.querySelector(`${prefix}-budget`);

        if (modeSelect) {
            root.querySelector(`${prefix}-label`).textContent = choice.label;
            syncSelectValue(modeSelect, choice.options, choice.value);
        }
        if (capabilityText) {
            const warning = provider === 'anthropic'
                ? resolveRuntimeReasoning({ provider, baseUrl, model }, source).error || capability.unsupportedReason
                : capability.unsupportedReason;
            capabilityText.hidden = provider === VERTEX_PROVIDER || !warning;
            capabilityText.textContent = warning || '';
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


    function syncConfigToForm(root) {
        if (!state.config || !root.querySelector('#xb-assistant-provider')) return;
        activeForm = root;
        const draft = ensureDraft();
        serviceBrowser?.rememberPosition();
        syncSaveTarget();
        fieldFeedback(root, 'service-name');
        fieldFeedback(root, 'model');
        const { service, model } = draft;
        const field = name => root.querySelector('#xb-assistant-' + name);
        for (const button of root.querySelectorAll('[data-model-scope]')) {
            button.textContent = choiceLabel(state.config, button.dataset.modelScope);
        }
        if (field('service')) {
            const services = state.config.services.map(item => ({ value: item.id, label: item.name }));
            if (!draft.previous) services.push({ value: service.id, label: MODEL_COPY.newService });
            refillSelect(field('service'), services);
            field('service').value = service.id;
            field('service').parentElement.hidden = !state.config.services.length;
            field('add-service').hidden = !draft.previous;
            root.querySelector('[data-services]').open = draft.open ?? !state.config.services.length;
        }
        field('service-name').value = service.name;
        field('delete-service').hidden = !draft.previous;
        field('connection-label').textContent = getProviderLabel(service.provider);
        field('connection').open = draft.connectionOpen;
        field('service-overview').hidden = !!draft.editing;
        field('model-editor').hidden = !draft.editing;
        const adding = draft.editing === 'add';
        field('editor-title').textContent = adding ? MODEL_COPY.addModel : MODEL_COPY.editModel;
        field('apply-model').textContent = adding ? '添加模型' : '确认修改';
        field('model-options').hidden = adding;
        syncModelList(field, draft);
        field('display-name').value = model.displayName;
        field('context-window').value = String(model.contextWindow);
        syncWindowChoices(root);
        const preset = formPreset();
        const { provider } = preset;
        field('provider').value = provider;
        syncHostedProviderHint(field('provider'));
        field('base-url').value = preset.baseUrl;
        field('model').value = preset.model;
        syncApiKeyInput(field('api-key'), preset.apiKey);
        field('max-tokens').value = String(preset.maxTokens);
        syncVertexSettings(root, provider, preset.vertex, 'main', service);
        syncBaseUrlHint(root, provider);
        syncModelListAuthControls(root, provider, preset.modelListAuth);
        field('tool-mode-wrap').style.display = isToolModeProvider(provider) ? '' : 'none';
        refillSelect(field('tool-mode'), TOOL_MODE_OPTIONS);
        field('tool-mode').value = preset.toolMode;
        if (field('model-image-input')) field('model-image-input').checked = preset.imageInput;
        syncReasoningControls(root);
        syncSamplingForm(root, preset, 'main');
        serviceBrowser?.sync(draft, state.config.services);
        const web = root.querySelector('[data-web-services]');
        if (web) {
            syncWebSettingsForm(web, state.config, draft.webChanges);
            if (web.matches('details')) web.open = !!draft.webOpen;
        }
    }

    function bindSettingsPanelEvents(root) {
        const field = name => root.querySelector('#xb-assistant-' + name);
        if (!field('provider')) return;
        activeForm = root;
        const services = root.querySelector('[data-services]');
        const getService = () => ensureDraft().service;
        const importing = () => guardVertexImport(root, 'main', getService());
        for (const name of ['service-name', 'model']) {
            field(name).addEventListener('input', () => fieldFeedback(root, name));
        }
        field('connection').addEventListener('toggle', () => { if (state.config) ensureDraft().connectionOpen = field('connection').open; });
        if (services.matches('details')) {
            services.addEventListener('toggle', () => { if (state.config) ensureDraft().open = services.open; });
        }
        for (const button of root.querySelectorAll('[data-model-scope]')) {
            button.addEventListener('click', () => openModelChooser(button, state.config, button.dataset.modelScope, { choose, manage }));
        }
        function captureConnection() {
            const draft = ensureDraft();
            const { service } = draft;
            Object.assign(service, {
                name: field('service-name').value.trim(), baseUrl: field('base-url').value.trim(),
                apiKey: field('api-key').value.trim(), modelListAuth: field('model-list-auth').value,
                vertex: readVertexSettings(root, service.vertex),
            });
            draft.edited = true;
            field('service-footer').hidden = false;
            draft.open = true;
            updateDirty();
        }
        function captureModel() {
            const draft = ensureDraft();
            const { service, model } = draft;
            Object.assign(model, {
                model: field('model').value.trim(), displayName: field('display-name').value.trim(),
                contextWindow: field('context-window').valueAsNumber || Number(field('context-window').value),
                temperature: normalizeTemperature(field('temperature').value, model.temperature),
                sendTemperature: field('send-temperature').checked,
                sampling: readSamplingForm(root, service.provider, model.sampling, 'main'),
                maxTokens: normalizeMaxTokens(field('max-tokens').value, model.maxTokens),
                toolMode: field('tool-mode').value || model.toolMode,
                responsesInstructionRole: field('responses-instruction-role').value || model.responsesInstructionRole,
                imageInput: field('model-image-input').checked,
            });
            draft.editorDirty = true;
            updateDirty();
        }
        function valid() {
            if (!validateSamplingForm(services)) return false;
            const size = field('context-window');
            size.setCustomValidity?.(Number(size.value) <= Number(field('max-tokens').value) ? '上下文窗口需要大于最大输出。' : '');
            for (const name of ['context-window', 'max-tokens']) if (field(name).reportValidity?.() === false) return false;
            const { service, model } = ensureDraft();
            if (!model.model) {
                fieldFeedback(root, 'model', MODEL_COPY.missingId);
                return false;
            }
            if (service.models.some(item => item.id !== model.id && item.model === model.model)) {
                fieldFeedback(root, 'model', MODEL_COPY.duplicateId);
                return false;
            }
            return true;
        }
        function editService(service) {
            const old = ensureDraft();
            if (importing() || (old.edited && !window.confirm('放弃当前供应商未保存的修改？'))) {
                if (field('service')) field('service').value = old.service.id;
                return false;
            }
            const draft = draftFor(service);
            Object.assign(draft, { webChanges: old.webChanges, webOpen: old.webOpen, open: true });
            state.configDraft = draft;
            updateDirty();
            syncConfigToForm(root);
            return true;
        }
        if (deps.bindServiceBrowser) {
            serviceBrowser = deps.bindServiceBrowser(root, { editService, getDraft: ensureDraft, getSaved: getSavedConfig });
            if (state.configDraft) serviceBrowser.sync(state.configDraft, state.config.services);
        } else {
            field('service').addEventListener('change', () => editService(state.config.services.find(item => item.id === field('service').value)));
            field('add-service').addEventListener('click', () => { if (editService()) field('service-name').focus(); });
        }
        field('delete-service').addEventListener('click', () => {
            if (importing()) return;
            const { previous } = ensureDraft();
            if (previous && window.confirm('删除供应商“' + previous.name + '”及其全部模型？使用这些模型的功能需要重新选择。')) {
                choose({ serviceEdit: { id: previous.id, previous, service: null } });
            }
        });
        function editModel(source) {
            if (importing()) return;
            const draft = ensureDraft();
            draft.editing = source ? 'edit' : 'add';
            draft.model = source ? normalizeModel(source) : makeModel();
            draft.open = true;
            syncConfigToForm(root);
            if (!serviceBrowser) field('editor-title').scrollIntoView?.({ block: 'start' });
            if (!source) field('model').focus();
            else field('cancel-model').focus();
        }
        function finishEdit(apply) {
            const draft = ensureDraft();
            const { models } = draft.service;
            const index = models.findIndex(item => item.id === draft.model.id);
            if (apply) {
                if (!valid()) return;
                if (draft.removed?.model.model === draft.model.model) draft.removed = null;
                if (index < 0) models.push(draft.model);
                else models[index] = draft.model;
                draft.edited = true;
            } else {
                if (draft.editorDirty && !window.confirm('放弃这个模型未确认的修改？')) return;
                draft.model = models[index] ?? models[0] ?? makeModel();
            }
            draft.editing = null;
            draft.editorDirty = false;
            updateDirty();
            syncConfigToForm(root);
            const buttons = field('service-models').querySelectorAll('[data-edit-model]');
            const add = serviceBrowser?.addButton() ?? field('add-model');
            (index < 0 ? add : buttons[index]).focus({ preventScroll: !!serviceBrowser });
        }
        field('service-models').addEventListener('click', event => {
            const button = event.target.closest('button');
            if (!button) return;
            const { editModel: editId, deleteModel: deleteId } = button.dataset;
            if (editId) return editModel(getService().models.find(item => item.id === editId));
            removeModel(deleteId);
        });
        field('remove-model')?.addEventListener('click', () => {
            const { service, model } = ensureDraft();
            const target = service.models.find(item => item.id === model.id);
            if (!window.confirm(MODEL_COPY.confirmRemoval(target))) return;
            removeModel(target.id);
            field('undo-model').focus({ preventScroll: true });
        });
        function removeModel(deleteId) {
            const draft = ensureDraft();
            const { models } = draft.service;
            const index = models.findIndex(item => item.id === deleteId);
            if (index < 0) return;
            const [model] = models.splice(index, 1);
            draft.removed = { model, index };
            if (draft.model.id === deleteId) draft.model = models[0] ?? makeModel();
            draft.editing = null;
            draft.editorDirty = false;
            draft.edited = true;
            updateDirty();
            if (serviceBrowser) syncConfigToForm(root);
            else syncModelList(field, draft);
        }
        field('undo-model').addEventListener('click', () => {
            const draft = ensureDraft();
            const { model, index } = draft.removed;
            draft.service.models.splice(index, 0, model);
            if (!draft.model.model) draft.model = model;
            draft.removed = null;
            draft.edited = JSON.stringify(draft.service) !== JSON.stringify(draft.previous);
            updateDirty();
            if (serviceBrowser) syncConfigToForm(root);
            else syncModelList(field, draft);
        });
        field('add-model').addEventListener('click', () => editModel());
        field('cancel-model').addEventListener('click', () => finishEdit(false));
        field('apply-model').addEventListener('click', () => finishEdit(true));
        for (const button of root.querySelectorAll('[data-window-size]')) {
            button.addEventListener('click', () => {
                field('context-window').value = button.dataset.windowSize;
                captureModel();
                syncWindowChoices(root);
            });
        }

        bindVertexSettings(root, key => {
            captureConnection();
            if (key === 'authMode') syncVertexSettings(root, getService().provider, getService().vertex, 'main', getService());
        }, { getOwner: getService });
        bindApiKeyInput(field('api-key'));
        bindSamplingSettings(root, captureModel, 'main');
        field('provider').addEventListener('change', () => {
            captureConnection();
            const service = ensureDraft().service;
            service.provider = field('provider').value;
            service.modelListAuth = DEFAULT_MODEL_LIST_AUTH;
            syncConfigToForm(root);
        });
        for (const name of ['service-name', 'api-key', 'base-url']) field(name).addEventListener('input', captureConnection);
        field('model-list-auth').addEventListener('change', captureConnection);
        field('reasoning-budget').addEventListener('input', () => {
            const { model } = ensureDraft();
            model.reasoning = normalizeReasoningConfig({ ...model.reasoning, budgetTokens: field('reasoning-budget').value });
            captureModel();
        });
        for (const name of ['max-tokens', 'display-name']) field(name).addEventListener('input', captureModel);
        field('context-window').addEventListener('input', () => { captureModel(); syncWindowChoices(root); });
        for (const name of ['tool-mode', 'responses-instruction-role', 'model-image-input']) field(name).addEventListener('change', captureModel);
        field('model').addEventListener('input', () => {
            captureModel();
            syncReasoningControls(root);
        });
        field('reasoning-mode').addEventListener('change', () => {
            const { model } = ensureDraft();
            model.reasoning = applyReasoningChoice(model.reasoning, field('reasoning-mode').value);
            captureModel();
            syncReasoningControls(root);
        });

        field('pull-models').addEventListener('click', async () => {
            if (importing()) return;
            collapseKeyboardBeforeRerender();
            const draft = ensureDraft();
            const { service } = draft;
            const connection = () => JSON.stringify({ ...service, models: undefined });
            const requested = connection();
            const picker = openModelBatch(field('pull-models'), service.models, ids => {
                service.models.push(...ids.map(name => makeModel(name)));
                if (!draft.model.model) draft.model = service.models[0];
                if (draft.removed && ids.includes(draft.removed.model.model)) draft.removed = null;
                draft.edited = true;
                draft.open = true;
                draft.connectionOpen = false;
                updateDirty();
                syncConfigToForm(root);
            });
            batch = picker.dialog;
            batch.addEventListener('close', event => {
                if (batch === event.target) batch = null;
                clampWindowScrollAfterRender();
            }, { once: true });
            try {
                const models = await pullModels(formPreset());
                if (!picker.dialog.open) return;
                if (draft !== state.configDraft) { picker.dialog.close(); return; }
                if (connection() !== requested) { picker.error('连接已更改，请重新获取。'); return; }
                picker.populate(models);
            } catch (error) {
                picker.error(describeError(error));
            }
        });
        field('save').addEventListener('click', () => {
            if (importing()) return;
            const { service, previous } = ensureDraft();
            if (!service.name) {
                field('connection').open = true;
                fieldFeedback(root, 'service-name', MODEL_COPY.missingName);
                return;
            }
            choose({ serviceEdit: { id: service.id, previous, service: normalizeService(service) } });
        });
        bindWebSettings(root, {
            getSaved: getSavedConfig, getDraft: ensureDraft, save: choose,
            isPending: key => pendingSaves().some(request => Object.hasOwn(request.payload, key)),
            onEdit() {
                if (saveTarget === 'web') {
                    saveTarget = null;
                    syncSaveTarget();
                    field('save-web').textContent = MODEL_COPY.saveWeb;
                }
                updateDirty();
            },
        });
    }

    function manage() {
        if (serviceBrowser) return serviceBrowser.manage();
        const section = activeForm?.querySelector('[data-services]');
        if (section) {
            section.open = true;
            section.querySelector('summary').focus();
        }
    }

    return {
        getSavedConfig, acceptSavedConfig, completePresetSave, pendingSaves, choose, manage,
        get savedMessage() { return savedMessages[saveTarget]; },
        bindImageInput, isImageInputEnabled: ({ role } = {}) => imagePolicy(role).enabled,
        syncConfigToForm, bindSettingsPanelEvents,
        destroy() { if (batch?.open) batch.close(); serviceBrowser = activeForm = null; pending.clear(); imageBindings.clear(); },
    };
}
