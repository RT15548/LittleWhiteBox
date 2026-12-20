import { MODEL_COPY } from '../models.js';

const COPY = {
    title: '选择要添加的模型', submit: '添加所选', added: '已添加',
    loading: '正在获取模型列表…', empty: '供应商没有返回模型，可手动添加。',
    cancel: '取消', search: '搜索模型', all: '全选', none: '取消全选',
};

// Selection belongs to this visit only. Filtering changes the visible subset,
// never the checked set or the service draft.
export function openModelBatch(anchor, existing, apply) {
    const doc = anchor.ownerDocument;
    function make(tag, text) {
        const node = doc.createElement(tag);
        if (text) node.textContent = text;
        return node;
    }
    function button(text) {
        const node = make('button', text);
        node.type = 'button';
        return node;
    }
    const dialog = make('dialog');
    dialog.className = 'xb-model-dialog xb-model-batch';
    dialog.setAttribute('aria-label', COPY.title);
    const header = make('header');
    const close = button('×');
    close.setAttribute('aria-label', COPY.cancel);
    close.addEventListener('click', () => dialog.close());
    header.append(make('strong', COPY.title), close);
    const search = make('input');
    search.type = 'search';
    search.placeholder = COPY.search;
    search.setAttribute('aria-label', COPY.search);
    const all = button(COPY.all);
    const toolbar = make('div');
    toolbar.className = 'xb-batch-search';
    toolbar.append(search, all);
    const list = make('div');
    list.className = 'xb-model-results';
    const status = make('p', COPY.loading);
    status.setAttribute('role', 'status');
    list.append(status);
    const footer = make('footer');
    const cancel = button(COPY.cancel);
    cancel.addEventListener('click', () => dialog.close());
    const submit = button(COPY.submit);
    submit.className = 'xb-batch-add';
    footer.append(cancel, submit);
    const added = new Map(existing.map(item => [item.model, item.displayName]));
    let models = [];
    const selected = new Set();
    let available = [];
    const allChecked = () => available.length > 0 && available.every(id => selected.has(id));
    function update() {
        all.disabled = !available.length;
        all.textContent = allChecked() ? COPY.none : COPY.all;
        submit.disabled = !selected.size;
        submit.textContent = COPY.submit + (selected.size ? '（' + selected.size + '）' : '');
    }
    function filter() {
        const term = search.value.trim().toLowerCase();
        const visible = models.filter(id => id.toLowerCase().includes(term) || added.get(id)?.toLowerCase().includes(term));
        available = visible.filter(id => !added.has(id));
        const rows = visible.map(id => {
            const alreadyAdded = added.has(id);
            const row = make(alreadyAdded ? 'div' : 'label');
            const name = make('span', id);
            if (alreadyAdded) {
                row.append(name, make('small', COPY.added));
                return row;
            }
            const box = make('input');
            box.type = 'checkbox';
            box.checked = selected.has(id);
            box.addEventListener('change', () => {
                if (box.checked) selected.add(id);
                else selected.delete(id);
                update();
            });
            row.append(box, name);
            return row;
        });
        list.replaceChildren(...(rows.length ? rows : [make('p', MODEL_COPY.noMatch)]));
        list.scrollTop = 0;
        update();
    }
    all.addEventListener('click', () => {
        const check = !allChecked();
        const inputs = list.querySelectorAll('input');
        available.forEach((id, i) => {
            if (check) selected.add(id);
            else selected.delete(id);
            inputs[i].checked = check;
        });
        update();
    });
    search.addEventListener('input', filter);
    submit.addEventListener('click', () => {
        apply(models.filter(id => selected.has(id)));
        dialog.close();
    });
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.append(header, toolbar, list, footer);
    search.disabled = true;
    update();
    doc.body.append(dialog);
    dialog.showModal();
    return {
        dialog,
        error(message) { status.textContent = message; },
        populate(ids) {
            models = [...new Set(ids.map(id => id.trim()).filter(Boolean))];
            if (!models.length) { status.textContent = COPY.empty; return; }
            search.disabled = false;
            filter();
            if (doc.defaultView.matchMedia?.('(pointer: fine)').matches) search.focus();
        },
    };
}
