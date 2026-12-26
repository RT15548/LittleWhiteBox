import { cssVariable, fileName, totalBytes } from './model.js';
import { el, form, options, sizeText } from './controls.js';

export function referencesIn(book, data) {
    const found = new Map();
    const missing = new Set();
    const keys = new Set(book.items.map(item => item.key));
    const css = new Map(book.items.map(item => [cssVariable(item.key), item.key]));
    let dynamic = false;
    function visit(value) {
        if (value && typeof value === 'object') {
            for (const child of Object.values(value)) visit(child);
        } else if (typeof value === 'string') {
            for (const match of value.matchAll(/data-xb-(?:image|background)\s*=\s*(["'])(.*?)\1|xiaobaixCardGallery\.(?:url|get|has|info)\(\s*(["'])(.*?)\3\s*\)|var\(\s*(--xb-card-[^),\s]+)/gu)) {
                const key = match[5] ? css.get(match[5]) ?? match[5] : (match[2] ?? match[4])
                    .replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&amp;', '&');
                if (/\{\{|\$\{/.test(key)) dynamic = true;
                else if (!keys.has(key)) missing.add(key);
                else found.set(key, (found.get(key) ?? 0) + 1);
            }
            if (/xiaobaixCardGallery\.(?:url|get|has|info)\(\s*(?![\s"'])/.test(value)) dynamic = true;
        }
    }
    visit(data);
    return { found, missing: [...missing], dynamic };
}

export function summary(book) {
    const previous = new Map(book.local?.release?.map(row => [row.id, row]));
    const changes = { added: [], replaced: [], removed: [] };
    const groups = new Map(), hashes = new Map();
    let large = 0, metadata = 0;
    for (const item of book.items) {
        if (!previous.has(item.id)) changes.added.push(item.name);
        else if (previous.get(item.id).digest !== item.digest) changes.replaced.push(item.name);
        previous.delete(item.id);
        if (item.size > 1048576) large++;
        if (item.metadata) metadata++;
        groups.set(item.group, (groups.get(item.group) ?? 0) + 1);
        hashes.set(item.digest, (hashes.get(item.digest) ?? 0) + 1);
    }
    changes.removed = [...previous.values()].map(item => item.name);
    return { changes, groups, large, metadata, duplicates: [...hashes.values()].filter(n => n > 1).length };
}

export async function releaseReview(root, book, card, check) {
    const formats = [['zip', '独立图片资源包 ZIP']];
    if (card) formats.unshift(['charx', '完整作品 CharX（推荐）']);
    const format = options(formats);
    const optimize = el('input'), strip = el('input');
    optimize.type = strip.type = 'checkbox';
    const { changes, groups, large, metadata, duplicates } = summary(book);
    const refs = referencesIn(book, card?.data);
    const list = el('details'), files = el('div', 'differences');
    list.append(el('summary', '', '查看图片清单'), files);
    for (const item of book.items) {
        const count = refs.found.get(item.key);
        files.append(el('small', '', fileName(item) + ' · ' + sizeText(item.size) + (count ? ' · 引用 ' + count : '')));
    }
    const text = [
        book.items.length + ' 张 · 图片共 ' + sizeText(totalBytes(book.items)),
        [...groups].map(([name, count]) => (name || '未分组') + ' ' + count + ' 张').join(' · '),
        check.ready ? '图片清单齐全' : '请先补齐图片或更新资源包',
        card && '导出 CharX 时将保存角色卡并核对主世界书。',
        large && large + ' 张超过 1 MB', duplicates && duplicates + ' 组内容相同',
        metadata && metadata + ' 张含图片元数据',
        refs.missing.length && '找不到引用：' + refs.missing.join('、'),
        refs.dynamic && '动态引用需手动确认。',
        book.local.release && [['新增', changes.added], ['替换', changes.replaced], ['移除', changes.removed]]
            .filter(([, names]) => names.length).map(([label, names]) => label + '：' + names.join('、')).join('\n'),
    ].filter(Boolean).join('\n');
    if (!await form(root, '发布「' + book.title + '」', [['打包内容', list], ['优化副本', optimize],
        ['移除文本和 EXIF、XMP', strip], ['格式', format]], '开始导出', text)) return;
    return { format: format.value, optimize: optimize.checked, strip: strip.checked };
}
