import { WEB_PROVIDERS, WEB_SETTINGS_COPY, normalizeWebApiKey, normalizeWebSettings } from '../web/settings.js';
import { MODEL_COPY } from '../models.js';
import { bindApiKeyInput, buildApiKeyInput, syncApiKeyInput } from './connection-fields.js';
import { extensionFolderPath } from '../../../core/constants.js';
import { SERVER_PLUGIN_INSTALLATION } from '../../../shared/server-plugin/installation.js';

export function buildWebSettingsMarkup() {
    return `<link rel="stylesheet" href="/${encodeURI(extensionFolderPath)}/modules/agent-core/ui/web-settings.css">
    <div class="xb-assistant-web-settings"><label><span>${WEB_SETTINGS_COPY.provider}</span>
        <select id="xb-assistant-web-provider">${WEB_PROVIDERS.map(({ id, label }) => `<option value="${id}">${label}</option>`).join('')}</select>
    </label>${WEB_PROVIDERS.map(({ id, label }) => `<label id="xb-assistant-${id}-key-wrap">
        <span>${label} ${WEB_SETTINGS_COPY.key}</span>
        ${buildApiKeyInput(id)}
    </label>`).join('')}<div id="xb-assistant-exa-backend-note" class="xb-web-backend-note" hidden>
        <small>${WEB_SETTINGS_COPY.exaBackend}</small>
        <button id="xb-assistant-exa-install-guide" class="xb-web-guide-button" type="button" aria-haspopup="dialog">${SERVER_PLUGIN_INSTALLATION.open}</button>
    </div>
    <dialog id="xb-assistant-exa-install-dialog" class="xb-web-install-dialog" aria-labelledby="xb-assistant-exa-install-title">
        <header><h3 id="xb-assistant-exa-install-title">${SERVER_PLUGIN_INSTALLATION.title}</h3>
            <button type="button" id="xb-assistant-exa-install-close" class="xb-web-guide-button" autofocus>${SERVER_PLUGIN_INSTALLATION.close}</button></header>
        <ol id="xb-assistant-exa-install-steps"></ol>
    </dialog></div>
    <button type="button" id="xb-assistant-save-web">${MODEL_COPY.saveWeb}</button>`;
}

export function bindWebSettings(root, { getSaved, getDraft, isPending, onEdit, save }) {
    const web = root.querySelector('[data-web-services]');
    if (!web) return;
    const field = name => web.querySelector('#xb-assistant-' + name);
    bindWebSettingsGuide(web);
    if (web.matches('details')) {
        web.addEventListener('toggle', () => { if (getSaved()) getDraft().webOpen = web.open; });
    }
    function capture(key, value) {
        const draft = getDraft();
        // Reverting to the old value during verification is also a new edit.
        if (value === getSaved()[key] && !isPending(key)) delete draft.webChanges[key];
        else draft.webChanges[key] = value;
        draft.webOpen = true;
        onEdit();
    }
    field('web-provider').addEventListener('change', () => {
        capture('webProvider', field('web-provider').value);
        syncWebSettingsForm(web, getSaved(), getDraft().webChanges);
    });
    for (const { id } of WEB_PROVIDERS) {
        field(id + '-api-key').addEventListener('input', event =>
            capture(id + 'ApiKey', normalizeWebApiKey(event.target.value)));
        bindApiKeyInput(field(id + '-api-key'));
    }
    field('save-web').addEventListener('click', () => save({ ...getDraft().webChanges }));
}

function bindWebSettingsGuide(root) {
    const dialog = root.querySelector('#xb-assistant-exa-install-dialog');
    if (!dialog) return;
    const document = dialog.ownerDocument;
    root.querySelector('#xb-assistant-exa-install-steps').replaceChildren(...SERVER_PLUGIN_INSTALLATION.steps.map(step => {
        const item = document.createElement('li');
        item.textContent = step.text;
        if (step.code) {
            const code = document.createElement('code');
            code.textContent = step.code;
            item.append(code);
        }
        return item;
    }));
    root.querySelector('#xb-assistant-exa-install-guide').addEventListener('click', () => dialog.showModal());
    root.querySelector('#xb-assistant-exa-install-close').addEventListener('click', () => dialog.close());
}

export function syncWebSettingsForm(root, saved, changes) {
    const settings = normalizeWebSettings(changes, saved);
    const select = root.querySelector('#xb-assistant-web-provider');
    if (select) select.value = settings.webProvider;
    const note = root.querySelector('#xb-assistant-exa-backend-note');
    if (note) note.hidden = settings.webProvider !== 'exa';
    const dialog = root.querySelector('#xb-assistant-exa-install-dialog');
    if (settings.webProvider !== 'exa' && dialog?.open) dialog.close();
    for (const { id } of WEB_PROVIDERS) {
        const wrap = root.querySelector(`#xb-assistant-${id}-key-wrap`);
        const input = root.querySelector(`#xb-assistant-${id}-api-key`);
        if (wrap) wrap.style.display = settings.webProvider === id ? '' : 'none';
        if (input) syncApiKeyInput(input, settings[`${id}ApiKey`]);
    }
}
