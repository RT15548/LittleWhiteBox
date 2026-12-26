import { base64ToBlob, parseBase64Image } from '../draw/shared/preview-image-url.js';
import { normalizeMediaUrl } from '../draw/shared/media-url.js';
import { imageWindow } from './thumbnails.js';
import { button, el, input, modal, row, options, searchBox } from './controls.js';

async function workspaceSources() {
    const { workspaceRepository } = await import('../assistant/shared/workspace-repository.js');
    const { flattenLocalSourceFiles } = await import('../assistant/shared/local-workspace-kernel.js');
    const { localSources } = await workspaceRepository.readWorkspace();
    return flattenLocalSourceFiles(localSources).filter(file => file.kind === 'image').map(file => ({
        source: '助手工作区', name: file.name, title: file.path, read: () => workspaceRepository.readWorkspaceImageById(file.blobId),
    }));
}

export async function drawingSources(ids) {
    const { getGalleryMetadata, getPreview } = await import('../draw/shared/gallery-cache.js');
    const rows = (await getGalleryMetadata()).filter(meta => meta.displayable);
    const counts = new Map();
    const records = rows.reverse().map(meta => {
        const slot = JSON.stringify([meta.characterName, meta.slotId]);
        const version = (counts.get(slot) ?? 0) + 1;
        counts.set(slot, version);
        const title = (meta.characterName || '画图') + ' ' + new Date(meta.timestamp).toLocaleString() + ' · 第' + version + '版';
        return { title, id: meta.imgId, character: meta.characterName, source: '画图记录', name: title.replace(/[\\/:*?"<>|]/g, '-'), async read(signal) {
            const preview = await getPreview(meta.imgId);
            const parsed = parseBase64Image(preview?.base64);
            if (parsed) return base64ToBlob(parsed.data, parsed.mime);
            const url = normalizeMediaUrl(preview?.savedUrl);
            if (!url) throw new Error('找不到这张画图记录。');
            const res = await fetch(url, { signal });
            if (!res.ok) throw new Error('图片读取失败。');
            return res.blob();
        } };
    }).reverse();
    if (!ids) return records;
    const byId = new Map(records.map(record => [record.id, record]));
    const selected = ids.map(id => byId.get(id));
    if (selected.some(item => !item)) throw new Error('部分图片已移除，请刷新画廊后重新选择。');
    return selected;
}

export async function pickSource(root, drawings) {
    const records = await (drawings ? drawingSources() : workspaceSources());
    const dialog = modal(root, drawings ? '从画图记录选择' : '从助手工作区选择', 'picker');
    const selected = new Set(), thumbs = imageWindow();
    const grid = el('div', 'grid'), query = input('搜索图片');
    const confirm = button('添加', () => dialog.close('ok'), 'primary');
    const ctx = SillyTavern.getContext();
    const name = ctx.characters[ctx.characterId]?.name;
    const scope = options([['current', name ?? '当前角色'], ['all', '全部角色']]);
    scope.setAttribute('aria-label', '角色范围');
    if (!drawings || !records.some(item => item.character === name)) scope.value = 'all';
    scope.hidden = !drawings;
    dialog.append(row(scope, searchBox(query), confirm), grid);
    let limit = 24;
    function render() {
        const scroll = grid.scrollTop;
        grid.replaceChildren();
        const matching = records.filter(record => (scope.value === 'all' || record.character === name)
            && record.title.toLowerCase().includes(query.value.toLowerCase()));
        for (const item of matching.slice(0, limit)) {
            const img = el('img');
            const btn = button('', () => {
                if (selected.has(item)) selected.delete(item); else selected.add(item);
                btn.classList.toggle('active', selected.has(item));
                btn.setAttribute('aria-pressed', String(selected.has(item)));
                confirm.textContent = '添加 ' + selected.size;
            }, 'tile');
            btn.classList.toggle('active', selected.has(item));
            btn.setAttribute('aria-pressed', String(selected.has(item)));
            btn.title = item.title;
            const inspect = button('预览', async () => {
                const panel = modal(root, item.title, 'sheet comparison');
                try {
                    const blob = await item.read();
                    if (!panel.open) return;
                    const large = el('img');
                    large.src = URL.createObjectURL(blob);
                    panel.addEventListener('close', () => URL.revokeObjectURL(large.src));
                    panel.append(large, button(selected.has(item) ? '取消选择' : '选这张', () => {
                        btn.click();
                        panel.close();
                    }));
                } catch (error) { panel.append(el('p', 'warn', error.message)); }
            }, 'quiet');
            btn.append(img, el('span', '', item.title));
            const wrap = el('div');
            wrap.append(btn, inspect);
            grid.append(wrap);
            thumbs.watch(img, item.id ?? item.title, item.read);
        }
        thumbs.sync(grid);
        grid.scrollTop = scroll;
        grid.onscroll = () => {
            if (limit < matching.length && grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 200) {
                limit += 24;
                render();
            }
        };
        if (!grid.children.length) grid.append(el('p', '', '没有找到图片'));
    }
    query.oninput = scope.onchange = () => { limit = 24; grid.scrollTop = 0; render(); };
    render();
    return new Promise(resolve => dialog.addEventListener('close', () => {
        thumbs.dispose();
        resolve(dialog.returnValue === 'ok' ? [...selected] : []);
    }, { once: true }));
}
