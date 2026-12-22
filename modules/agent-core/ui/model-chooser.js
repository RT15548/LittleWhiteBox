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
    const title = C[scope] || C.choose;
    dialog.className = 'xb-model-dialog xb-model-chooser';
    dialog.setAttribute('aria-label', title);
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
        if (info && info !== label) button.append(make('small', info));
        button.setAttribute('aria-pressed', String(current === id));
        return button;
    }
    function filter() {
        const search = query.value.trim().toLowerCase();
        list.replaceChildren();
        if (scope !== 'main' && !search) list.append(option(null, C.follow, modelLabel(findModel(config, config.mainModelId))));
        let hasModels = false;
        for (const service of config.services) {
            const matches = service.models.filter(m => m.model && [service.name, m.model, m.displayName].some(s => s.toLowerCase().includes(search)));
            if (!matches.length) continue;
            const group = make('div');
            group.setAttribute('role', 'group');
            group.setAttribute('aria-label', service.name);
            const heading = make('strong', service.name);
            const protocol = getProviderLabel(service.provider);
            if (protocol !== service.name) heading.append(make('small', protocol));
            group.append(heading);
            for (const m of matches) {
                group.append(option(m.id, m.displayName || m.model, m.model));
            }
            list.append(group);
            hasModels = true;
        }
        if (!hasModels) list.append(make('p', search ? C.noMatch : C.empty));
        list.scrollTop = 0;
    }
    const head = make('header');
    const close = action('×', () => anchor.focus());
    close.setAttribute('aria-label', C.close);
    head.append(make('strong', title), action(C.manage, manage), close);
    query.addEventListener('input', filter);
    dialog.append(head, query, list);
    dialog.addEventListener('keydown', e => e.stopPropagation());
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    filter();
    doc.body.append(dialog);
    dialog.showModal();
    if (doc.defaultView.matchMedia?.('(pointer: fine)').matches) query.focus();
}
