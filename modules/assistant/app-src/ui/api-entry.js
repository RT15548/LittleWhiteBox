import { MODEL_COPY as C, findModel } from '../../../agent-core/models.js';
import { WEB_SETTINGS_COPY, resolveWebProvider } from '../../../agent-core/web/settings.js';
import { buildWebSettingsMarkup } from '../../../agent-core/ui/web-settings.js';
import { choiceLabel, openModelChooser } from '../../../agent-core/ui/model-chooser.js';
import { chromeIcon } from './chrome-icons.js';
import { serviceBrowserMarkup } from './service-browser.js';
import { SETTINGS_COPY } from './settings-menu.js';

const COPY = { providers: count => count + ' 家供应商', unconfigured: '未配置' };
const DELEGATE = 'assistantDelegate';

function entry(name, icon, title, body = '') {
    return `<div class="xb-assistant-${name}-entry" ${body ? '' : 'data-settings-home'}>
        <button id="xb-assistant-${name}-summary" type="button" class="xb-assistant-api-summary" aria-haspopup="dialog"
            ${body ? `aria-expanded="false" aria-controls="xb-assistant-${name}-popover"` : 'data-xb-agent-config-action'}>
            <span class="xb-assistant-api-summary-icon" aria-hidden="true">${chromeIcon(icon)}</span>
            <span class="xb-assistant-api-summary-text"><strong>${title}</strong><small></small></span>
        </button>
        ${body ? `<section class="xb-assistant-settings-page" id="xb-assistant-${name}-popover" aria-label="${title}" hidden>${body}</section>` : ''}
    </div>`;
}

export function apiEntriesMarkup() {
    const web = `<header class="xb-assistant-api-popover-header">
            <button id="xb-assistant-web-close" type="button" class="xb-assistant-chrome-button" aria-label="${SETTINGS_COPY.back}">${chromeIcon('collapse')}</button>
            <strong>${WEB_SETTINGS_COPY.title}</strong>
        </header>
        <div class="xb-assistant-api-popover-body xb-assistant-config">
            <fieldset class="xb-assistant-config-fields" data-xb-agent-config-fields>
                <div class="xb-model-services" data-web-services>${buildWebSettingsMarkup()}</div>
            </fieldset>
        </div>`;
    return entry('api', 'plug', C.services, serviceBrowserMarkup())
        + entry('delegate', 'people', C[DELEGATE]) + entry('web', 'globe', WEB_SETTINGS_COPY.title, web);
}

export function renderApiSummary(root, state) {
    const { config, configSave } = state;
    const feedback = root.querySelector('[data-settings-save-status]');
    const message = configSave.error || configSave.progress || '';
    const label = feedback.querySelector('span');
    if (label.textContent !== message) label.textContent = message;
    feedback.hidden = !message;
    feedback.classList.toggle('is-error', !!configSave.error);
    feedback.querySelector('button').hidden = !configSave.retry;
    function status(name, value) {
        const element = root.querySelector('#xb-assistant-' + name + '-summary small');
        if (element.textContent !== value) element.textContent = value;
    }
    status('api', config.services.length ? COPY.providers(config.services.length) : C.addService);
    const web = resolveWebProvider(config);
    status('web', web.apiKey ? web.label : web.label + ' · ' + COPY.unconfigured);
    const delegate = root.querySelector('#xb-assistant-delegate-summary');
    const selected = findModel(config, config.selections[DELEGATE]);
    delegate.title = choiceLabel(config, DELEGATE);
    status('delegate', selected ? selected.model.displayName || selected.model.model
        : Object.hasOwn(config.selections, DELEGATE) ? delegate.title : C.follow);
}

export function bindApiPopover(root, bindPopover, settingsPanel) {
    function bind(name, focusOnOpen) {
        return bindPopover({
            entry: root.querySelector('.xb-assistant-' + name + '-entry'),
            trigger: root.querySelector('#xb-assistant-' + name + '-summary'),
            panel: root.querySelector('#xb-assistant-' + name + '-popover'),
            closeButton: root.querySelector('#xb-assistant-' + name + '-close'),
            focusOnOpen,
        });
    }
    const open = bind('api', () => root.querySelector('.xb-service-header > button:not([hidden])'));
    bind('web');
    const manage = () => { open(); settingsPanel.manage(); };
    const delegate = root.querySelector('#xb-assistant-delegate-summary');
    delegate.addEventListener('click', () => {
        openModelChooser(delegate, settingsPanel.getSavedConfig(), DELEGATE, { choose: settingsPanel.choose, manage });
    });
    return manage;
}
