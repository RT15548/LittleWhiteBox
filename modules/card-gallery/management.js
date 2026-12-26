import { button, el, form, modal, row, sizeText } from './controls.js';
import { download } from './archive.js';
import { fileName, totalBytes } from './model.js';
import { changed, store } from './service.js';

export function versionList(book, item) {
    return (book.local.history ?? []).filter(old => old.id === item.id).reverse();
}

export async function showHistory(root, book, item, run, restore, refresh) {
    const dialog = modal(root, item.name + ' · 历史版本', 'sheet comparison');
    const urls = new Map();
    dialog.addEventListener('close', () => urls.forEach(url => { if (url) URL.revokeObjectURL(url); }));
    const pair = row();
    const image = async (target, version) => {
        try {
            const previousUrl = urls.get(target);
            if (previousUrl) URL.revokeObjectURL(previousUrl);
            urls.set(target, null);
            target.dataset.digest = version.digest;
            const blob = await store.blob(book, version);
            if (!dialog.open || target.dataset.digest !== version.digest) return;
            const url = URL.createObjectURL(blob);
            urls.set(target, url);
            target.src = url;
        } catch (error) { target.alt = error.message; }
    };
    const current = el('img'), previous = el('img');
    pair.append(current, previous);
    dialog.append(pair, el('small', '', '左侧为当前图片 · ' + sizeText(item.size)));
    const versions = versionList(book, item);
    await Promise.all([image(current, item), image(previous, versions[0])]);
    if (!dialog.open) return;
    for (const old of versions) {
        dialog.append(el('strong', '', new Date(old.archived).toLocaleString() + ' · ' + sizeText(old.size)),
            row(button('对比图片', () => image(previous, old)),
                button('下载原图', () => run(async () => download(await store.blob(book, old), fileName(old)))),
                button('恢复此版', () => {
                    dialog.close();
                    run(() => restore(old));
                }, 'primary')));
    }
    dialog.append(button('清除这张图的历史', async () => {
        if (!await form(root, '永久清除历史版本？', [], '清除', '当前图片会保留。')) return;
        dialog.close();
        run(async () => { await store.clearHistory(book, item); changed(); await refresh(); });
    }, 'danger'));
}

export async function management(root, books, linked, start, signal) {
    const panel = modal(root, '存储与清理', 'sheet');
    const loading = el('p', '', '正在统计图片…');
    panel.append(loading);
    const settings = await store.settings();
    const entries = [];
    let local = [], server = [], versions = [];
    for (const book of books) {
        const { device, tavern } = await store.locations(book, signal);
        const unique = items => [...new Map(items.map(item => [item.digest, item])).values()];
        const original = unique(book.items.filter(item => device.has(item.digest)));
        const saved = unique((book.local.server?.items ?? book.items).filter(item => tavern.has(item.digest)));
        local.push(...original);
        server.push(...saved);
        versions.push(...unique(book.local.history ?? []));
        entries.push({ book, original, saved });
    }
    let cache = 0;
    for (const key of await store.db.keys('thumbs')) cache += (await store.db.get('thumbs', key))?.size ?? 0;
    loading.remove();
    const stat = (label, items) => panel.append(row(el('span', 'grow', label), el('span', '', items.length + ' 张 · ' + sizeText(totalBytes(items)))));
    stat('本机原图', local);
    stat('酒馆图片', server);
    stat('历史版本', versions);
    panel.append(row(el('span', 'grow', '缩略图缓存'), el('span', '', sizeText(cache))));
    for (const [key, text] of [['auto', '自动将新增和修改的作品保存到酒馆'], ['release', '保存到酒馆后释放本机原图']]) {
        const box = el('input');
        box.type = 'checkbox';
        box.checked = !!settings[key];
        const label = el('label', 'choice');
        label.append(box, text);
        box.onchange = async () => {
            settings[key] = box.checked;
            try { await store.configure(settings); }
            catch (error) {
                settings[key] = box.checked = !box.checked;
                panel.append(el('p', 'warn', error.message));
            }
        };
        panel.append(label);
    }
    const action = (text, work, cls) => button(text, () => { panel.close(); start(work); }, cls);
    panel.append(action('保存全部到酒馆', async (progress, abort) => {
        for (const book of books) if (book.local.device) await store.sync(book, progress, abort);
    }), action('清理缩略图缓存', () => store.db.clearThumbs()));
    for (const draft of await store.interruptedUploads(signal)) {
        panel.append(el('strong', '', '未完成的上传 · ' + draft.title),
            el('small', '', '再次保存相同版本可继续上传。'),
            action('放弃这次上传', async (_, abort) => {
                if (await form(root, '清除「' + draft.title + '」未完成的上传？', [], '放弃上传',
                    '请先确认其他设备已停止上传。酒馆原版本和本机作品会保留。')) await store.discardUpload(draft, abort);
            }, 'danger'));
    }
    for (const { book, original, saved } of entries) {
        panel.append(el('strong', '', book.title + ' · ' + sizeText(totalBytes(book.items))),
            el('small', '', '本机 ' + original.length + ' 张 · 酒馆 ' + saved.length + ' 张'));
        const bar = row();
        if (book.local.device) bar.append(action('保存到酒馆', (progress, abort) => store.sync(book, progress, abort)));
        if (book.local.server) bar.append(action('取回酒馆版本', async (progress, abort) => {
            if (await form(root, '用酒馆版本替换本机「' + book.title + '」？', [], '取回',
                '未保存到酒馆的修改会被覆盖，请先导出要保留的版本。')) await store.pull(book, progress, abort);
        }));
        if (original.length && saved.length) bar.append(action('释放本机副本', async (progress, abort) => {
            if (await form(root, '释放本机副本？', [], '核对并释放', '只清理已经保存到酒馆且核对一致的原图。历史版本保留。')) {
                await store.release(book, progress, abort);
            }
        }));
        if (book.local.history?.length) bar.append(action('清空历史', async () => {
            if (await form(root, '永久清除「' + book.title + '」全部历史版本？', [], '清除', '当前图片会保留。')) await store.clearHistory(book);
        }));
        bar.append(action('删除作品', async (_, abort) => {
            const names = linked(book).map(card => card.name);
            if (await form(root, '删除「' + book.title + '」？', [], '永久删除',
                (names.length ? '关联角色：' + names.join('、') + '。' : '') + '本机原图、历史和酒馆副本都会删除，所有关联角色将缺图。')) {
                await store.uninstall(book, abort);
            }
        }, 'danger'));
        panel.append(bar);
    }
}
