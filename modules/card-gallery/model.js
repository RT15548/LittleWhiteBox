import { createIdentifier } from '../../shared/common/identifier.js';
import { sha256 } from '../../libs/js-sha256.mjs';
import { detectImageMime } from '../draw/shared/image-collection.js';
import { prepareCardImage } from '../card-workspace/asset-image.js';

export const FIELD = 'xiaobaix-card-gallery';
export const FORMATS = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' });
export const INVALID = '图片清单不完整或格式有误，请检查资源包。';
export const INVALID_IMAGE = '图片损坏或格式不支持，请使用 PNG、JPEG、WebP 或 GIF。';
export const CONFLICT = '图库已发生变化，请重新打开后再操作。';
export const MISSING = '请先导入这张角色卡的图片资源包。';
export const NO_CARD = '请先选择一张角色卡。';
export const MAX_BYTES = 512 * 1024 * 1024;
export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const positive = x => Number.isSafeInteger(x) && x > 0;

export function label(value) {
    const result = String(value ?? '').trim().normalize('NFC');
    if (!result || result.length > 80 || /[\\/:*?"<>|]/u.test(result) || result.endsWith('.')
        || [...result].some(c => c.codePointAt(0) < 32) || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(result)) {
        throw new Error('名称请使用 1–80 个可用于文件名的字符。');
    }
    return result;
}

export const stem = name => label(name.replace(/\.(?:png|webp|jpe?g|gif)$/i, ''));
export const fileName = item => item.name + '.' + FORMATS[item.mime];
export const zipPath = item => 'images/' + (item.group ? item.group + '/' : '') + fileName(item);
export const totalBytes = items => items.reduce((sum, item) => sum + item.size, 0);
export const isGallery = value => typeof value?.id === 'string' && uuid.test(value.id) && positive(value.version);
export const binding = card => card?.data?.extensions?.[FIELD];
export const keys = book => book.items.map(item => item.key);
export const linkFor = book => ({ id: book.id, version: book.version, keys: keys(book) });
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export const newBook = title => ({ id: createIdentifier(), title, version: 1, groups: [], items: [] });

export function requirements(book, link) {
    const required = Array.isArray(link?.keys) ? link.keys : [];
    const available = new Set(keys(book));
    return { outdated: !!link && book.version < link.version, missing: required.filter(key => !available.has(key)) };
}

export function assertRepair(book, link) {
    if (link?.id !== book.id) throw new Error('文件与当前角色不匹配。请重新选择，或从作品列表下方导入其他作品。');
    const { outdated, missing } = requirements(book, link);
    if (outdated) throw new Error('当前角色需要 v' + link.version + ' 或更新的图片资源包，所选文件为 v' + book.version + '。请获取新版。');
    if (missing.length) throw new Error('所选文件缺少当前角色需要的图片：' + missing.join('、') + '。请获取完整资源包。');
}

// Account filenames, edit history and card identities never travel in a ZIP.
export function portable(book) {
    const { id, title, version, groups, items } = validateBook(book);
    return { id, title, version, groups, items: items.map(item => ({ id: item.id, ...publicItem(item), digest: item.digest })) };
}

export const fingerprint = book => sha256(JSON.stringify(portable(book)));
export function publication(book) {
    const next = portable(book);
    if (book.local?.published && book.local.published !== fingerprint(book)) next.version++;
    return validateBook(next);
}

export function validateBook(book) {
    if (!isGallery(book) || typeof book.title !== 'string' || !Array.isArray(book.items) || !Array.isArray(book.groups)
        || book.groups.some(group => group !== label(group)) || new Set(book.groups).size !== book.groups.length) throw new Error(INVALID);
    const ids = new Set(), names = new Set(), keys = new Set();
    for (const item of book.items) {
        if (typeof item?.id !== 'string' || !uuid.test(item.id) || ids.has(item.id) || item.name !== label(item.name) || item.key !== label(item.key)
            || (item.group !== '' && !book.groups.includes(item.group)) || typeof item.mime !== 'string' || !Object.hasOwn(FORMATS, item.mime)
            || !positive(item.size) || !positive(item.width) || !positive(item.height) || typeof item.digest !== 'string'
            || !/^[a-f0-9]{64}$/.test(item.digest)) throw new Error(INVALID);
        const path = (item.group + '/' + item.name).toLowerCase();
        if (names.has(path) || keys.has(item.key)) throw new Error('图片名称或引用重复，请换一个名称。');
        ids.add(item.id);
        names.add(path);
        keys.add(item.key);
    }
    return book;
}

export function uniqueName(base, taken) {
    if (!taken(base)) return base;
    for (let n = 2; ; n++) {
        const suffix = ' (' + n + ')', candidate = base.slice(0, 80 - suffix.length) + suffix;
        if (!taken(candidate)) return candidate;
    }
}

export function assignItem(book, { name, group = '', key, replace }, metadata) {
    const previous = replace === undefined ? undefined : findItem(book, replace);
    const title = previous?.name ?? label(name);
    const folder = previous?.group ?? (group ? label(group) : '');
    const ref = previous?.key ?? (key ? label(key) : uniqueName(title, value => book.items.some(item => item.key === value)));
    const item = { id: previous?.id ?? createIdentifier(), name: title, group: folder, key: ref, ...metadata };
    if (folder && !book.groups.includes(folder)) book.groups.push(folder);
    if (previous) book.items[book.items.indexOf(previous)] = item;
    else book.items.push(item);
    validateBook(book);
    return item;
}

export function findItem(book, key) {
    const item = book?.items.find(row => row.key === key);
    if (!item) throw new Error('找不到图片：' + key);
    return item;
}

export class GalleryImageError extends Error {}

export function verifyBytes(item, bytes) {
    if (bytes.length !== item.size || detectImageMime(bytes) !== item.mime || sha256(bytes) !== item.digest) {
        throw new GalleryImageError(fileName(item) + '：' + INVALID_IMAGE);
    }
}

export async function dimensions(blob) {
    const url = URL.createObjectURL(blob);
    try {
        const img = new Image();
        img.src = url;
        await img.decode();
        return { width: img.naturalWidth, height: img.naturalHeight };
    } catch (cause) { throw new Error(INVALID_IMAGE, { cause }); }
    finally { URL.revokeObjectURL(url); }
}

export async function prepare(blob, options) {
    const mime = detectImageMime(new Uint8Array(await blob.slice(0, 12).arrayBuffer()));
    if (!Object.hasOwn(FORMATS, mime)) throw new Error(INVALID_IMAGE);
    const { blob: image } = await prepareCardImage(blob.slice(0, blob.size, mime), options);
    const bytes = new Uint8Array(await image.arrayBuffer());
    return { bytes, metadata: { mime: image.type, size: image.size, digest: sha256(bytes), ...await dimensions(image) } };
}

export const cssVariable = key => '--xb-card-' + key.replace(/[^a-zA-Z0-9\u0080-\uFFFF-]/gu, c => '_' + c.codePointAt(0).toString(16) + '_');

export function references(key) {
    const attr = key.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
    const js = 'await window.parent.xiaobaixCardGallery.url(' + JSON.stringify(key) + ')';
    return { key, html: '<img data-xb-image="' + attr + '">', background: '<div data-xb-background="' + attr + '"></div>', js,
        css: 'background-image: var(' + cssVariable(key) + ');' };
}

export function publicItem({ name, group, key, mime, size, width, height }) {
    return { name, group, key, mime, size, width, height };
}
