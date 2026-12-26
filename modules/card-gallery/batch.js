import { button, el, form, input, modal, row, sizeText } from './controls.js';
import { download, writeZip } from './archive.js';
import { fileName, label, totalBytes, uniqueName } from './model.js';
import { store } from './service.js';

export async function renameBatch(root, book, items) {
    const prefix = input('前缀'), suffix = input('后缀'), from = input('查找'), to = input('替换为');
    const preview = el('div', 'differences');
    const result = new Map();
    const render = () => {
        const used = new Set(book.items.filter(item => !items.includes(item)).map(item => (item.group + '/' + item.name).toLowerCase()));
        preview.replaceChildren();
        for (const item of items) {
            const base = prefix.value + (from.value ? item.name.replaceAll(from.value, () => to.value) : item.name) + suffix.value;
            const key = name => (item.group + '/' + name).toLowerCase();
            const name = uniqueName(base.trim(), name => used.has(key(name)));
            used.add(key(name));
            result.set(item.id, name);
            preview.append(el('small', '', item.name + ' → ' + name));
        }
    };
    for (const field of [prefix, suffix, from, to]) field.oninput = render;
    render();
    if (!await form(root, '批量重命名', [['前缀', prefix], ['后缀', suffix], ['查找', from], ['替换为', to], ['预览', preview]], '重命名',
        '引用名保持不变，同组重名自动编号。')) return;
    return draft => {
        for (const item of draft.items) if (result.has(item.id)) item.name = label(result.get(item.id));
    };
}

export async function downloadParts(root, book, items, progress, signal) {
    const read = item => store.read(book, item, signal);
    if (items.length === 1) {
        download(new Blob([await read(items[0])], { type: items[0].mime }), fileName(items[0]));
        return;
    }
    const parts = [];
    let size = 0;
    for (const item of items) {
        if (!parts.length || size + item.size > 16 * 1024 * 1024) {
            parts.push([]);
            size = 0;
        }
        parts.at(-1).push(item);
        size += item.size;
    }
    for (const [i, part] of parts.entries()) {
        const zip = await writeZip(part, read, progress, signal);
        const filename = '选中的图片' + (parts.length > 1 ? '-' + (i + 1) : '') + '.zip';
        if (parts.length === 1) download(zip, filename);
        else {
            const panel = modal(root, '第 ' + (i + 1) + ' / ' + parts.length + ' 包', 'sheet');
            panel.append(button('下载 ' + filename + ' · ' + sizeText(totalBytes(part)), () => {
                download(zip, filename);
                panel.close('next');
            }, 'primary'));
            await new Promise(resolve => panel.addEventListener('close', resolve, { once: true }));
            if (panel.returnValue !== 'next') return;
        }
    }
}

export function selectionBar(items, editing, action, batch, downloads, select) {
    const bar = row(el('strong', 'grow', '已选 ' + items.length + ' 张 · ' + sizeText(totalBytes(items))),
        button('全选当前结果', () => select('all')), button('反选', () => select('invert')), button('取消选择', () => select('none')));
    if (items.length) {
        if (editing) for (const [id, title] of [['move', '移动'], ['rename', '重命名'], ['compress', '压缩'], ['remove', '删除']]) {
            bar.append(action(title, () => batch(items, id), id === 'remove' ? 'danger' : ''));
        }
        bar.append(action('下载', () => downloads(items)));
    }
    bar.append(button('完成', () => select('end'), 'primary'));
    return bar;
}
