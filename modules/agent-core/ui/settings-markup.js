import { WEB_SETTINGS_COPY } from '../web/settings.js';
import { buildWebSettingsMarkup } from './web-settings.js';
import { buildSamplingSettingsMarkup } from './sampling-settings.js';
import { buildVertexSettingsMarkup } from './vertex-settings.js';
import { buildApiKeyInput, connectionFieldPrefix } from './connection-fields.js';
import { getDirectProvider, getProviderLabel, PROVIDER_OPTIONS } from '../provider-resolution.js';
import { AGENT_IMAGE_INPUT_COPY, AGENT_PERMISSION_MODE_LABEL } from '../config.js';
import { MODEL_COPY } from '../models.js';
import { extensionFolderPath } from '../../../core/constants.js';

function escapeHtml(text = '') {
    return String(text || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export const API_PROTOCOL_LABEL = '协议';
const WINDOW_SIZES = [64000, 128000, 256000, 512000, 1000000];
export function syncWindowChoices(root) {
    const value = root.querySelector('#xb-assistant-context-window').value;
    for (const button of root.querySelectorAll('[data-window-size]')) {
        button.setAttribute('aria-pressed', String(value === button.dataset.windowSize));
    }
}

export function syncModelList(field, draft) {
    field('service-footer').hidden = !!draft.editing || !draft.edited;
    const { models } = draft.service;
    const list = field('service-models');
    const doc = list.ownerDocument;
    const deleteInEditor = !!field('remove-model');
    field('model-count').textContent = models.length ? '已添加模型 · ' + models.length : MODEL_COPY.empty;
    field('undo-model').hidden = !draft.removed;
    list.replaceChildren(...models.map(model => {
        const row = doc.createElement('div');
        const label = model.displayName || model.model;
        const edit = doc.createElement('button');
        edit.type = 'button';
        edit.dataset.editModel = model.id;
        edit.setAttribute('aria-label', '编辑 ' + label);
        const name = doc.createElement('span');
        name.textContent = label;
        if (model.displayName) {
            const id = doc.createElement('small');
            id.textContent = model.model;
            name.append(id);
        }
        edit.append(name);
        row.append(edit);
        if (deleteInEditor) return row;
        const action = doc.createElement('span');
        action.textContent = '编辑';
        edit.append(action);
        const remove = doc.createElement('button');
        remove.type = 'button';
        remove.dataset.deleteModel = model.id;
        remove.title = '删除 ' + label;
        remove.setAttribute('aria-label', remove.title);
        // eslint-disable-next-line no-unsanitized/property -- Only our static trash icon, never model or provider text.
        remove.innerHTML = buildPresetActionIcon('delete');
        row.append(remove);
        return row;
    }));
}

function windowLabel(size) {
    if (size % 1000000 === 0) return size / 1000000 + 'M';
    if (size % 1000 === 0) return size / 1000 + 'K';
    return String(size);
}

export function getProviderOptionGroups(directLabel = '前端直连') {
    return [
        { label: directLabel, options: PROVIDER_OPTIONS.filter(item => !item.directProvider) },
        { label: '酒馆后端', options: PROVIDER_OPTIONS.filter(item => item.directProvider) },
    ];
}

export function syncHostedProviderHint(select) {
    if (!select) return;
    const direct = getDirectProvider(select.value);
    const id = `${select.id}-hint`;
    let hint = select.nextElementSibling?.id === id ? select.nextElementSibling : null;
    if (!direct) {
        hint?.remove();
        select.removeAttribute('aria-describedby');
        return;
    }
    if (!hint) {
        hint = select.ownerDocument.createElement('small');
        hint.id = id;
        select.after(hint);
        select.setAttribute('aria-describedby', id);
    }
    hint.textContent = `酒馆后端的兼容性因版本而异。遇到 400 错误时，可试试直连「${getProviderLabel(direct)}」。`;
}

function buildProviderMarkup(scope, directLabel) {
    const id = `${connectionFieldPrefix(scope)}-provider`;
    const providerOptionsMarkup = getProviderOptionGroups(directLabel).map(({ label, options }) => `<optgroup label="${escapeHtml(label)}">${
        options.map(item => `<option value="${escapeHtml(item.value)}">${escapeHtml(item.label)}</option>`).join('')
    }</optgroup>`).join('');
    return `<label>
        <span>${API_PROTOCOL_LABEL}</span>
        <select id="${id}">${providerOptionsMarkup}</select>
    </label>`;
}

function buildModelListAuthMarkup(scope = 'main') {
    const prefix = connectionFieldPrefix(scope);
    return `<label id="${prefix}-model-list-auth-wrap" style="display: none">
        <span>获取列表时的验证方式</span>
        <select id="${prefix}-model-list-auth"></select>
    </label>`;
}

function buildBaseUrlMarkup(scope = 'main') {
    const prefix = connectionFieldPrefix(scope);
    return `<label>
        <span>Base URL</span>
        <input id="${prefix}-base-url" type="text" aria-describedby="${prefix}-base-url-hint" />
        <small id="${prefix}-base-url-hint" hidden>填写服务地址，不要在末尾加 /v1；系统默认使用 /v1beta。</small>
    </label>`;
}

export function buildToolModeMarkup(scope) {
    const prefix = connectionFieldPrefix(scope);
    return `<label id="${prefix}-tool-mode-wrap"><span>Tool 调用格式</span><select id="${prefix}-tool-mode"></select></label>`;
}

export function buildPresetActionIcon(name) {
    const paths = {
        add: '<path d="M12 5v14" /><path d="M5 12h14" />',
        rename: '<path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />',
        save: '<path d="M5 21h14a1 1 0 0 0 1-1V7.5L16.5 4H5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1Z" /><path d="M8 21v-7h8v7" /><path d="M8 4v5h7" />',
        saving: '<path class="xb-assistant-save-spinner" d="M12 3a9 9 0 1 1-8.2 5.3" />',
        success: '<path d="M20 6 9 17l-5-5" />',
        error: '<path d="M18 6 6 18" /><path d="M6 6l12 12" />',
        delete: '<path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6l-1 14a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1L5 6" /><path d="M10 11v6" /><path d="M14 11v6" />',
    };
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || ''}</svg>`;
}

function getAgentConfigSaveIconName(configSave = {}) {
    const status = String(configSave?.status || 'idle');
    if (status === 'saving') {return 'saving';}
    if (status === 'success') {return 'success';}
    if (status === 'error') {return 'error';}
    return 'save';
}

export function getAgentConfigSaveButtonState(configSave = {}) {
    const status = String(configSave?.status || 'idle');
    if (status === 'saving') {
        return {
            className: 'xb-assistant-save-button is-saving',
            title: '正在保存配置',
        };
    }
    if (status === 'success') {
        return {
            className: 'xb-assistant-save-button is-success',
            title: '配置已保存',
        };
    }
    if (status === 'error') {
        return {
            className: 'xb-assistant-save-button is-error',
            title: escapeHtml(configSave?.error || '保存失败'),
        };
    }
    return {
        className: 'xb-assistant-save-button',
        title: '保存配置',
    };
}

export function syncConfigSaveButton(button, configSave, { className = 'xb-assistant-icon-button', disabled = false } = {}) {
    const saveButton = getAgentConfigSaveButtonState(configSave);
    button.className = `${className} ${saveButton.className}`;
    button.title = saveButton.title;
    button.setAttribute('aria-label', configSave?.status === 'error' && button.dataset.retry ? button.dataset.retry : saveButton.title);
    button.setAttribute('aria-busy', String(configSave?.status === 'saving'));
    button.toggleAttribute('disabled', disabled || configSave?.status === 'saving');
    // eslint-disable-next-line no-unsanitized/property -- Static first-party SVG generated by this module.
    button.innerHTML = buildPresetActionIcon(getAgentConfigSaveIconName(configSave));
}

export function syncAgentSettingsPanelFeedback(root, options = {}) {
    if (!root?.querySelector) return;
    const {
        configSave = {},
        inlineToastText = '',
        isBusy = false,
        configLoadError = '',
    } = options;
    const normalizedLoadError = String(configLoadError || '').trim();
    const saveDisabled = isBusy || !!normalizedLoadError || String(configSave?.status || '') === 'saving';

    const target = configSave.retry ? null : root.querySelector('[data-xb-agent-config-fields]')?.dataset.saveTarget;
    const save = root.querySelector('#xb-assistant-save');
    // After a service save the footer disappears. A visible footer always represents unsaved edits.
    if (save) syncConfigSaveButton(save, target === 'service' && configSave.status !== 'success' ? configSave : {}, { disabled: saveDisabled });
    const web = root.querySelector('#xb-assistant-save-web');
    if (web) {
        const status = target === 'web' ? configSave.status : 'idle';
        web.textContent = status === 'saving' ? MODEL_COPY.savingWeb : status === 'success' ? MODEL_COPY.savedWeb : MODEL_COPY.saveWeb;
    }
    const toast = root.querySelector('.xb-assistant-toast-inline');
    if (toast) toast.textContent = normalizedLoadError || String(inlineToastText || '');
    for (const element of root.querySelectorAll('[data-xb-agent-config-fields], [data-xb-agent-config-action]')) {
        element.toggleAttribute('disabled', saveDisabled);
    }
}

export function modelServicesStyles() {
    return `<link rel="stylesheet" href="/${encodeURI(extensionFolderPath)}/modules/agent-core/ui/model-services.css">`;
}

export function buildConnectionFields(directProviderLabel) {
    const scope = 'main';
    return `
        <label><span>供应商名称</span><input id="xb-assistant-service-name" aria-describedby="xb-assistant-service-name-error" autocomplete="off" /></label>
        <small id="xb-assistant-service-name-error" role="alert" hidden></small>
        ${buildProviderMarkup(scope, directProviderLabel)}
        ${buildBaseUrlMarkup(scope)}
        <label>
            <span>API Key</span>
            ${buildApiKeyInput()}
        </label>
        ${buildVertexSettingsMarkup(scope)}
        ${buildModelListAuthMarkup(scope)}`;
}

export function buildAddModelActions() {
    return `
        <div class="xb-service-actions xb-model-add-actions">
            <button type="button" id="xb-assistant-pull-models">${MODEL_COPY.fetchModels}</button>
            <button type="button" id="xb-assistant-add-model">${MODEL_COPY.addModel}</button>
        </div>`;
}

export function buildModelFields({ allowRemoval = false } = {}) {
    const scope = 'main';
    const prefix = connectionFieldPrefix(scope);
    const imageInputMarkup = `
            <label class="xb-assistant-checkbox-row">
                <span>${escapeHtml(AGENT_IMAGE_INPUT_COPY.label)}</span>
                <span class="xb-assistant-checkbox-control">
                    <input id="${prefix}-model-image-input" type="checkbox" />
                </span>
            </label>`;
    return `
        <label><span>模型 ID</span><input id="xb-assistant-model" aria-describedby="xb-assistant-model-error" autocomplete="off" /></label>
        <small id="xb-assistant-model-error" role="alert" hidden></small>
        <label><span>显示名称</span><input id="xb-assistant-display-name" placeholder="默认使用模型 ID" /></label>
        <div class="xb-service-grid" id="xb-assistant-model-options">
            <label><span>上下文窗口（Token）</span><input id="xb-assistant-context-window" type="number" min="1" step="1" inputmode="numeric" required /></label>
            <div class="xb-window-sizes">${WINDOW_SIZES.map(size => `<button type="button" data-window-size="${size}">${windowLabel(size)}</button>`).join('')}</div>
            <label>
                <span>最大输出 Token</span>
                <input id="${prefix}-max-tokens" type="number" min="1" step="1" inputmode="numeric" required />
            </label>
            ${imageInputMarkup}
            ${buildToolModeMarkup(scope)}
            <label id="${connectionFieldPrefix(scope)}-responses-instruction-role-wrap" style="display: none">
                <span>系统提示词角色</span>
                <select id="${connectionFieldPrefix(scope)}-responses-instruction-role"></select>
                <small>如果中转不支持 developer，请选 system。</small>
            </label>
            <label>
                <span id="${connectionFieldPrefix(scope)}-reasoning-label"></span>
                <select id="${connectionFieldPrefix(scope)}-reasoning-mode"></select>
                <small id="${connectionFieldPrefix(scope)}-reasoning-capability"></small>
            </label>
            <label id="${connectionFieldPrefix(scope)}-reasoning-budget-wrap">
                <span>思考 Token 预算</span>
                <input id="${connectionFieldPrefix(scope)}-reasoning-budget" type="number" step="1" inputmode="numeric" />
                <small>支持 -1 时表示由模型自动决定</small>
            </label>
            ${buildSamplingSettingsMarkup(scope)}
        </div>
        ${allowRemoval ? `<button type="button" id="xb-assistant-remove-model" hidden>${MODEL_COPY.deleteModel}</button>` : ''}
        <div class="xb-model-footer"><button type="button" id="xb-assistant-apply-model"></button></div>`;
}

export function buildServiceFooter({ inlineErrors = false } = {}) {
    return `
        <div id="xb-assistant-service-footer" class="xb-model-footer">
            <button type="button" id="xb-assistant-undo-model" hidden>撤销删除</button>
            <button type="button" id="xb-assistant-save" class="xb-assistant-icon-button xb-assistant-save-button" ${inlineErrors ? 'data-retry="重新保存"' : ''} aria-label="保存配置" title="保存配置">${buildPresetActionIcon('save')}</button>
        </div>`;
}

export function buildAgentSettingsPanelMarkup(options = {}) {
    const { executionScope, showInlineToast = true, showAssistantPermissions = false, showWebSettings = true,
        configSave = {}, configLoadError = '', inlineToastText = '', isBusy = false } = options;
    const scopes = options.scopes ?? [executionScope || 'main'];
    const normalizedLoadError = String(configLoadError || '').trim();
    const disabled = normalizedLoadError || isBusy || configSave.status === 'saving' ? 'disabled' : '';
    const assistantPermissionMarkup = showAssistantPermissions ? `
            <label>
                <span>${escapeHtml(AGENT_PERMISSION_MODE_LABEL)}</span>
                <select id="xb-assistant-permission-mode"></select>
            </label>` : '';
    return `<section class="xb-assistant-config">
        ${modelServicesStyles()}
        <fieldset class="xb-assistant-config-fields" data-xb-agent-config-fields ${disabled}>
        <div class="xb-model-services">
            ${scopes.map(key => `<div class="xb-model-line"><span>${MODEL_COPY[key] || MODEL_COPY.execution}</span><button type="button" data-model-scope="${escapeHtml(key)}"></button></div>`).join('')}
            <details data-services>
                <summary>${MODEL_COPY.services}</summary>
                <div class="xb-assistant-config-page" data-config-page-panel="main">
                    <div id="xb-assistant-service-overview" class="xb-service-grid">
                        <div class="xb-service-actions">
                            <select id="xb-assistant-service" aria-label="供应商"></select>
                            <button type="button" id="xb-assistant-add-service">${MODEL_COPY.addService}</button>
                        </div>
                        <details id="xb-assistant-connection">
                            <summary><span id="xb-assistant-connection-label"></span><span>${MODEL_COPY.connection}</span></summary>
                            <div class="xb-service-grid">
                                ${buildConnectionFields(options.directProviderLabel)}
                                <button type="button" id="xb-assistant-delete-service">${MODEL_COPY.deleteService}</button>
                            </div>
                        </details>
                        ${buildAddModelActions()}
                        <strong id="xb-assistant-model-count"></strong>
                        <div id="xb-assistant-service-models"></div>
                    </div>
                    <div id="xb-assistant-model-editor" class="xb-service-grid" hidden>
                        <div class="xb-model-list-head">
                            <strong id="xb-assistant-editor-title"></strong>
                            <button type="button" id="xb-assistant-cancel-model">取消</button>
                        </div>
                        ${buildModelFields()}
                    </div>
                    ${buildServiceFooter()}
                </div>
            </details>
            ${showWebSettings ? `<details data-web-services><summary>${WEB_SETTINGS_COPY.title}</summary>
                ${buildWebSettingsMarkup()}
            </details>` : ''}
            ${assistantPermissionMarkup}
        </div>
            </fieldset>
            ${showInlineToast ? `<div class="xb-assistant-toast xb-assistant-toast-inline" id="xb-assistant-toast" aria-live="polite">${escapeHtml(normalizedLoadError || inlineToastText)}</div>` : ''}
        </section>
    `;
}
