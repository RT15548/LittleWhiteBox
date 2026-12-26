import { button, el, form, modal, row, sizeText } from './controls.js';
import { assertRepair, same, totalBytes } from './model.js';
import { replacement } from './import-work.js';
import { copyBook, discardDraft, matchesDraft, resolveEdits, resume, resumeRenamed } from './service.js';
import { imageWindow } from './thumbnails.js';

export function singleDraft(rows) {
    return rows.find(draft => draft.local.pending && same(draft.local.parents,
        rows.filter(book => book !== draft).map(book => book.local.revision).sort()));
}

function compare(reference, chosen) {
    const left = new Map(reference.items.map(item => [item.key, item]));
    const changes = [];
    for (const item of chosen.items) {
        const old = left.get(item.key);
        left.delete(item.key);
        if (!old) changes.push(['新增', item]);
        else if (old.digest !== item.digest) changes.push(['换图', item]);
        else if (old.name !== item.name || old.group !== item.group) changes.push(['调整', item]);
    }
    for (const item of left.values()) changes.push(['移除', item]);
    return changes;
}

export function reviewEdits(root, rows, owner, run, apply) {
    const draft = singleDraft(rows);
    const dialog = modal(root, draft ? '继续处理' : '选择要保留的版本', 'sheet');
    const thumbs = imageWindow();
    dialog.addEventListener('close', thumbs.dispose, { once: true });
    const reference = rows.find(entry => !entry.local.pending) ?? rows[0];
    const action = (label, work, cls) => button(label, () => {
        dialog.close();
        run(() => work());
    }, cls);
    if (!draft) dialog.append(el('p', '', '不同设备的修改都已保留。先将需要的版本另存为副本，再选择这个作品使用的版本。'));
    for (const [index, entry] of rows.entries()) {
        if (draft && draft !== entry) continue;
        const { pending } = entry.local;
        const blocked = pending?.avatar && pending.avatar !== owner?.avatar;
        const prefix = draft ? '' : '版本 ' + (index + 1) + ' · ';
        dialog.append(el('strong', '', prefix + entry.title),
            el('small', '', entry.items.length + ' 张 · ' + sizeText(totalBytes(entry.items)) + (pending ? ' · 待完成' : ' · 已保存')));
        const other = reference === entry ? rows.find(book => book !== entry) : reference;
        if (other) {
            const list = el('div', 'differences');
            for (const [kind, item] of compare(other, entry)) {
                const image = el('img');
                image.loading = 'lazy';
                image.alt = item.name;
                thumbs.artwork(image, other.items.includes(item) ? other : entry, item);
                list.append(row(image, el('span', 'grow', kind + ' · ' + [item.group, item.name].filter(Boolean).join(' / ') + '（' + item.key + '）')));
            }
            if (list.children.length) dialog.append(list);
        }
        const buttons = row();
        if (blocked) dialog.append(el('p', '', '原角色：' + pending.avatar + '。请切换到原角色或改名后的角色继续关联。'));
        if (draft) {
            if (pending.install) {
                if (pending.creating) dialog.append(el('p', 'warn', '已尝试创建角色，请先查看角色列表。已有角色时仅安装图库，确认未创建时放弃修改后重新导入。'));
                const change = replacement(other, entry);
                dialog.append(el('p', '', '这里只安装图片，不会创建角色。若图片未传完，请重新选择同一份文件补图。' + (change?.warning ?? '')));
            } else if (pending.retry) dialog.append(el('p', '', '若有图片未传完，让助手用原来的工作区文件重新提交同一批图片。'));
            else dialog.append(el('p', '', '如果图片已经传完，可以继续保存。若仍有未上传的图片，请放弃这次修改后重新选择文件。'));
            if (!blocked) buttons.append(action(pending.install ? '仅安装图库' : pending.avatar ? '继续关联' : '继续保存',
                () => apply((progress, signal) => {
                    if (pending.install && owner?.link?.id === draft.id) assertRepair(draft, owner.link);
                    return resume(owner, draft, progress, signal);
                }), 'primary'));
            if (blocked && matchesDraft(owner, draft)) buttons.append(action('改名后继续关联', async () => {
                if (!await form(root, '确认角色已改名？', [], '继续关联',
                    '请确认「' + pending.avatar + '」已改名为「' + owner.avatar + '」。这份修改将关联到当前角色。')) return;
                await apply((progress, signal) => resumeRenamed(owner, draft, progress, signal));
            }, 'primary'));
            buttons.append(action('放弃修改', async () => {
                if (!await form(root, '放弃这次修改？', [], '放弃修改', '仅清除这份未完成的修改。请先确认其他设备已经停止保存。')) return;
                await apply((progress, signal) => discardDraft(entry, signal, progress));
            }, 'danger'));
        } else {
            if (!blocked) buttons.append(action('使用此版', async () => {
                if (!await form(root, '使用版本 ' + (index + 1) + '？', [], '确认使用',
                    '将移除这个作品的其他修改，已另存的副本会保留。')) return;
                await apply((progress, signal) => resolveEdits(owner, entry, rows, progress, signal));
            }, 'primary'));
        }
        buttons.append(action('保留为副本', () => apply((progress, signal) => copyBook(entry, progress, signal))));
        dialog.append(buttons);
    }
    thumbs.sync(dialog);
}
