import { VERTEX_PROVIDER } from '../vertex-config.js';
import { getModelListAuthOptions, supportsModelListAuth } from '../model-list-auth.js';

export const connectionFieldPrefix = scope => scope === 'main' ? 'xb-assistant' : `xb-assistant-${scope}`;
export const isToolModeProvider = provider => provider === 'openai-compatible' || provider === 'sillytavern-openai-compatible';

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
