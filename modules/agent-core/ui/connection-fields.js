import { VERTEX_PROVIDER } from '../vertex-config.js';
import { getModelListAuthOptions, supportsModelListAuth } from '../model-list-auth.js';

export const connectionFieldPrefix = scope => scope === 'main' ? 'xb-assistant' : `xb-assistant-${scope}`;

const KEY_COPY = { show: '显示', hide: '隐藏' };

export function buildApiKeyInput(channel = '') {
    const prefix = channel ? channel + '-' : '';
    return `<div class="xb-assistant-inline-input">
        <input id="xb-assistant-${prefix}api-key" type="password" autocomplete="off" />
        <button id="xb-assistant-toggle-${prefix}key" type="button" class="secondary ghost">${KEY_COPY.show}</button>
    </div>`;
}

function revealKey(input, visible) {
    input.type = visible ? 'text' : 'password';
    input.nextElementSibling.textContent = visible ? KEY_COPY.hide : KEY_COPY.show;
}

export function bindApiKeyInput(input) {
    input.nextElementSibling.addEventListener('click', () => revealKey(input, input.type === 'password'));
    input.parentElement.addEventListener('focusout', event => {
        if (!input.parentElement.contains(event.relatedTarget)) revealKey(input, false);
    });
}

export function syncApiKeyInput(input, value) {
    if (input.value === value) return;
    revealKey(input, false);
    input.value = value;
}

export function syncBaseUrlHint(root, provider, scope = 'main') {
    const hint = root.querySelector(`#${connectionFieldPrefix(scope)}-base-url-hint`);
    if (hint) hint.hidden = provider !== 'google' && provider !== VERTEX_PROVIDER;
}

export function syncModelListAuthControls(root, provider, value, scope = 'main') {
    const prefix = connectionFieldPrefix(scope);
    const wrap = root.querySelector(`#${prefix}-model-list-auth-wrap`);
    const select = root.querySelector(`#${prefix}-model-list-auth`);
    if (wrap) wrap.style.display = supportsModelListAuth(provider) ? '' : 'none';
    if (!select) return;
    const options = getModelListAuthOptions(provider);
    const choices = options.some(option => option.value === value) ? options : [...options, { value, label: value }];
    select.replaceChildren(...choices.map(choice => {
        const item = select.ownerDocument.createElement('option');
        item.value = choice.value;
        item.textContent = choice.label;
        return item;
    }));
    select.value = value;
}
