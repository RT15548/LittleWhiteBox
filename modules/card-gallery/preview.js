import { button, copy, el, modal, row, sizeText, tool } from './controls.js';
import { binding, fileName, references } from './model.js';
import { referencesIn } from './release-review.js';
import { current, store } from './service.js';
import { imageWindow } from './thumbnails.js';
import { gestures } from '../../shared/common/image-gestures.js';
import { versionList } from './management.js';

export function preview(root, book, items, index, editing, perform, places) {
    const dialog = modal(root, '', 'preview');
    const stage = el('div', 'stage'), image = el('img'), strip = el('div', 'strip'), details = el('aside');
    const count = el('small', 'position');
    const inspector = tool('info', '资料与操作', () => showDetails(details.hidden), 'quiet');
    function showDetails(visible) {
        details.hidden = !visible;
        inspector.setAttribute('aria-expanded', String(visible));
        inspector.classList.toggle('active', visible);
    }
    showDetails(!matchMedia('(max-width: 740px)').matches);
    dialog.querySelector('.close').before(count, inspector);
    const reset = gestures(stage, image, delta => display(index + delta));
    image.draggable = false;
    const backgrounds = [['默认背景', ''], ['棋盘', 'var(--checker)'], ['深色', '#171717'], ['浅色', '#fff']];
    let background = 0;
    const backdrop = button(backgrounds[0][0], () => {
        background = (background + 1) % backgrounds.length;
        const [name, color] = backgrounds[background];
        backdrop.textContent = name;
        stage.style.background = color;
    }, 'backdrop');
    stage.append(image);
    const prev = tool('left', '上一张', () => display(index - 1), 'arrow icon');
    const next = tool('right', '下一张', () => display(index + 1), 'arrow icon');
    prev.hidden = next.hidden = strip.hidden = items.length === 1;
    const canvas = el('section');
    canvas.append(stage, prev, next, backdrop);
    dialog.append(canvas, details, strip);
    const card = current();
    const usage = binding(card)?.id === book.id && referencesIn(book, card.data);
    const thumbs = imageWindow();
    const handles = new Map();
    const at = i => items[(i + items.length) % items.length];
    function release(id) {
        const handle = handles.get(id);
        handles.delete(id);
        if (handle?.url?.startsWith('blob:')) URL.revokeObjectURL(handle.url);
    }
    dialog.addEventListener('close', () => {
        thumbs.dispose();
        for (const id of handles.keys()) release(id);
    });
    function load(item) {
        if (handles.has(item.id)) return handles.get(item.id).ready;
        const handle = {};
        handles.set(item.id, handle);
        handle.ready = store.url(book, item).then(url => {
            if (!url) throw new Error('图片缺失');
            if (handles.get(item.id) !== handle) {
                if (url.startsWith('blob:')) URL.revokeObjectURL(url);
                return;
            }
            handle.url = url;
            const preload = new Image();
            preload.src = url;
            return url;
        });
        return handle.ready;
    }
    function display(i) {
        index = (i + items.length) % items.length;
        const item = items[index];
        const heading = dialog.querySelector('strong');
        heading.textContent = heading.title = fileName(item);
        count.textContent = (index + 1) + ' / ' + items.length;
        image.alt = item.name;
        image.removeAttribute('src');
        reset();
        const neighbors = [item, at(index - 1), at(index + 1)];
        for (const id of handles.keys()) if (!neighbors.some(row => row.id === id)) release(id);
        for (const entry of new Set(neighbors)) load(entry).then(url => {
            if (dialog.open && items[index] === entry && url) image.src = url;
        }).catch(error => {
            if (items[index] === entry) image.alt = error.message;
            release(entry.id);
        });
        strip.replaceChildren();
        for (let j = Math.max(0, index - 7); j < Math.min(items.length, index + 8); j++) {
            const thumb = button('', () => display(j), j === index ? 'active' : '');
            thumb.setAttribute('aria-label', items[j].name);
            thumb.setAttribute('aria-pressed', String(j === index));
            const img = el('img');
            img.alt = items[j].name;
            thumbs.artwork(img, book, items[j]);
            thumb.append(img);
            strip.append(thumb);
        }
        thumbs.sync(strip);
        strip.querySelector('.active').scrollIntoView({ block: 'nearest', inline: 'center' });
        details.replaceChildren(el('strong', '', item.group || '未分组'), el('small', '', item.width + ' × ' + item.height + ' · ' + sizeText(item.size)));
        const storage = [places.device.has(item.digest) && '本机', places.tavern.has(item.digest) && '酒馆'].filter(Boolean).join('、');
        const info = el('details', 'info');
        info.open = true;
        info.append(el('summary', '', '图片资料'), el('small', '', '来源：' + (item.source ?? '资源包') + ' · ' + (storage || '缺失')));
        info.append(el('small', '', [item.mime.split('/')[1].toUpperCase(), item.transparent && '透明背景',
            item.animated && '动图', item.metadata && '含元数据'].filter(Boolean).join(' · ')));
        if (usage) info.append(el('small', '', '可识别引用：' + (usage.found.get(item.key) ?? 0) + ' 处' + (usage.dynamic ? ' · 含动态引用' : '')));
        details.append(info);
        const refs = references(item.key);
        info.append(el('span', 'key', '引用名：' + item.key));
        const copyButtons = row();
        for (const [key, name] of [['key', '复制引用名'], ['html', 'HTML'], ['background', '背景图'], ['css', 'CSS'], ['js', 'JS']]) {
            const btn = button(name, () => {
                copy(refs[key]).then(() => { btn.textContent = '已复制'; }).catch(error => { btn.textContent = error.message; });
            });
            copyButtons.append(btn);
        }
        const menu = el('details');
        menu.append(el('summary', '', '复制引用'), copyButtons);
        details.append(menu);
        const actions = el('div', 'commands');
        function command(name, text, id) {
            actions.append(tool(name, text, () => {
                dialog.close();
                perform(item, id);
            }, id === 'remove' ? 'danger' : ''));
        }
        if (editing && versionList(book, item).length) command('history', '查看历史', 'history');
        if (book.local.device && !places.tavern.has(item.digest)) command('storage', '保存作品到酒馆', 'sync');
        if (editing) {
            command('swap', '替换图片', 'replace');
            command('edit', '重命名', 'rename');
            command('folder', '移动', 'move');
            command('compress', '压缩', 'compress');
        }
        command('import', '下载', 'download');
        if (editing) command('remove', '删除', 'remove');
        details.append(actions);
    }
    dialog.onkeydown = event => {
        if (event.key === 'ArrowLeft') display(index - 1);
        if (event.key === 'ArrowRight') display(index + 1);
    };
    display(index);
}
