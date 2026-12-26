import { icon } from './icons.js';

export function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
}
export function row(...nodes) {
    const block = el('div', 'row');
    block.append(...nodes);
    return block;
}
export function button(text, action, cls = '') {
    const btn = el('button', cls, text);
    btn.type = 'button';
    btn.onclick = action;
    return btn;
}
export function tool(name, label, action, cls = '') {
    const btn = button('', action, cls);
    btn.append(icon(name), el('span', '', label));
    btn.title = label;
    btn.setAttribute('aria-label', label);
    return btn;
}
export function searchBox(field) {
    const wrap = el('label', 'search');
    field.type = 'search';
    wrap.append(icon('search'), field);
    return wrap;
}
export function input(placeholder, value = '') {
    const box = el('input');
    box.placeholder = placeholder;
    box.setAttribute('aria-label', placeholder);
    box.value = value;
    return box;
}
export function options(choices) {
    const select = el('select');
    for (const [value, title] of choices) select.add(new Option(title, value));
    return select;
}
let dialogId = 0;
export function setCloseMode(close, background) {
    const label = background ? '收起图库，后台继续' : '关闭';
    close.classList.toggle('icon', !background);
    close.querySelector('span').textContent = background ? '收起' : label;
    close.title = label;
    close.setAttribute('aria-label', label);
}
export function modal(root, title, cls = '') {
    const dialog = el('dialog', cls);
    const close = tool('close', '', () => dialog.close(), 'close');
    setCloseMode(close, false);
    const heading = el('strong', 'grow', title);
    heading.id = 'gallery-' + ++dialogId;
    dialog.setAttribute('aria-labelledby', heading.id);
    const header = row(heading, close);
    header.classList.add('titlebar');
    dialog.append(header);
    root.append(dialog);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    dialog.showModal();
    return dialog;
}

export function chooseAction(root, title, detail, choices) {
    const dialog = modal(root, title, 'sheet');
    if (detail) dialog.append(el('p', '', detail));
    for (const [value, label, hint] of choices) {
        const item = button(label, () => dialog.close(value));
        item.append(el('small', '', hint));
        dialog.append(item);
    }
    return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue), { once: true }));
}
export function form(root, title, fields, submit, detail = '') {
    const dialog = modal(root, title, 'sheet');
    if (detail) dialog.append(el('p', '', detail));
    const body = el('form');
    for (const [text, field] of fields) {
        const label = el('label');
        label.append(el('span', '', text), field);
        body.append(label);
    }
    const ok = el('button', 'primary', submit);
    ok.type = 'submit';
    body.append(row(button('取消', () => dialog.close()), ok));
    dialog.append(body);
    fields[0]?.[1].focus();
    return new Promise(resolve => {
        body.onsubmit = event => { event.preventDefault(); dialog.close('ok'); };
        dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true });
    });
}

export const choosePackage = receive => choose('.zip,.charx', false, ([file]) => receive(file));

export function choose(accept, multiple, receive) {
    const picker = el('input');
    picker.type = 'file';
    picker.accept = accept;
    picker.multiple = multiple;
    picker.onchange = () => { if (picker.files.length) receive([...picker.files]); };
    picker.click();
}
export const sizeText = bytes => bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.ceil(bytes / 1024) + ' KB';
export function galleryProgress(done, total, sizes) {
    if (sizes?.checkingCards) return '正在核对角色关联 ' + done + ' / ' + total;
    if (sizes?.totalBytes) return done + ' / ' + total + ' 张 · ' + sizeText(sizes.bytes) + ' / ' + sizeText(sizes.totalBytes);
    const prefix = sizes?.original !== undefined ? '处理图片 ' : '图库进度 ';
    return prefix + done + ' / ' + total + (sizes?.original !== undefined ? ' · ' + sizeText(sizes.original) + ' → ' + sizeText(sizes.savedBytes) : '');
}
export function compression(custom = false) {
    const mode = options(custom ? [['webp', 'WebP']] : [['auto', '自动压缩大图'], ['original', '保留原图'], ['webp', '自定义 WebP']]);
    const quality = input('画质（1–100）', '90'), edge = input('保持原尺寸');
    for (const field of [quality, edge]) {
        field.type = 'number';
        field.min = '1';
    }
    quality.max = '100';
    quality.required = true;
    const toggle = () => { quality.disabled = edge.disabled = mode.value !== 'webp'; };
    mode.onchange = toggle;
    toggle();
    return { fields: [['格式', mode], ['画质', quality], ['最大边长', edge]],
        value: () => mode.value === 'webp' ? { mode: mode.value, quality: Number(quality.value) / 100, ...(edge.value && { maxEdge: Number(edge.value) }) } : { mode: mode.value } };
}

export async function copy(text) {
    if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return;
    }
    const area = el('textarea');
    area.value = text;
    const root = document.getElementById('lwb-gallery')?.shadowRoot;
    const dialogs = root?.querySelectorAll('dialog[open]');
    (dialogs?.item(dialogs.length - 1) ?? document.body).append(area);
    area.select();
    try {
        if (!document.execCommand('copy')) throw new Error('复制失败，请检查浏览器剪贴板权限。');
    } finally { area.remove(); }
}
