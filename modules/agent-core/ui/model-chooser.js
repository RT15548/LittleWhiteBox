import { findModel, selectedModelId, modelLabel, MODEL_COPY as C } from '../models.js';
import { getProviderLabel } from '../provider-resolution.js';

export function choiceLabel(config, scope) {
    const fixed = scope === 'main' || Object.hasOwn(config?.selections ?? {}, scope);
    const id = selectedModelId(config, scope);
    const model = findModel(config, id);
    const name = model ? modelLabel(model) : id ? C.missing : C.choose;
    return fixed ? name : C.follow + ' · ' + name;
}

// A single picker for composer, compaction, and the feature settings pages.
// Only a local ID crosses the picker boundary; null explicitly resumes following.
export function openModelChooser(anchor, config, scope, { choose, manage }) {
    const doc = anchor.ownerDocument;
    const make = (tag, label) => {
        const element = doc.createElement(tag);
        if (label) element.textContent = label;
        return element;
    };
    const dialog = make('dialog');
    dialog.className = 'xb-model-dialog';
    dialog.setAttribute('aria-label', C.choose);
    const list = make('div');
    list.className = 'xb-model-results';
    const query = make('input');
    query.type = 'search';
    query.placeholder = C.search;
    query.setAttribute('aria-label', C.search);
    const action = (label, callback) => {
        const button = make('button', label);
        button.type = 'button';
        button.addEventListener('click', () => {
            dialog.close();
            callback();
        });
        return button;
    };
    const current = scope === 'main' ? config.mainModelId : config.selections[scope] ?? null;
    function option(id, label, info) {
        const button = action(label, () => { if (id !== current) choose({ selection: { scope, modelId: id } }); });
        if (info) button.append(make('small', info));
        button.setAttribute('aria-pressed', String(current === id));
        return button;
    }
    function filter() {
        const search = query.value.trim().toLowerCase();
        list.replaceChildren();
        if (scope !== 'main' && !search) list.append(option(null, C.follow, modelLabel(findModel(config, config.mainModelId))));
        let count = 0;
        for (const service of config.services) {
            const matches = service.models.filter(m => m.model && [service.name, m.model, m.displayName].some(s => s.toLowerCase().includes(search)));
            if (!matches.length) continue;
            const title = make('strong', service.name);
            title.append(make('small', getProviderLabel(service.provider)));
            list.append(title);
            for (const m of matches) {
                list.append(option(m.id, m.displayName || m.model, m.displayName ? m.model : ''));
                count++;
            }
        }
        if (!count) list.append(make('p', search ? C.noMatch : C.empty));
    }
    const head = make('header');
    head.append(make('strong', C[scope] || C.choose), action('关闭', () => anchor.focus()));
    query.addEventListener('input', filter);
    dialog.append(head, query, list, action(C.manage, manage));
    dialog.addEventListener('keydown', e => e.stopPropagation());
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    filter();
    doc.body.append(dialog);
    dialog.showModal();
    if (doc.defaultView.matchMedia?.('(pointer: fine)').matches) query.focus();
}
