import { mergeAbortSignals } from '../../shared/common/abort-utils.js';
import { CARD_WRITE_TIMEOUT_MS } from '../card-workspace/save-timeout.js';
import { createIdentifier } from '../../shared/common/identifier.js';
import { writeZip } from './archive.js';
import { FORMATS, INVALID, uuid } from './model.js';

export const INDEX = 'LWB_GalleryIndex';
export function folder(id) {
    if (typeof id !== 'string' || !uuid.test(id)) throw new Error(INVALID);
    return 'LWB_' + id;
}

// Sprites deletes all files with a matching stem before writing. Never reuse a
// stem for a replacement, even when repairing a damaged file of the same type.
export function newFilename(item) {
    const readable = Array.from(item.name).slice(0, 36).join('').replace(/[%#]/g, '_');
    return readable + '_' + createIdentifier() + '.' + FORMATS[item.mime];
}
export function ownedImage(file) {
    if (typeof file !== 'string' || /[\\/%#?]/.test(file)) return false;
    const dot = file.lastIndexOf('.');
    return dot > 37 && file[dot - 37] === '_' && uuid.test(file.slice(dot - 36, dot))
        && Object.values(FORMATS).includes(file.slice(dot + 1));
}
export const spriteUrl = (directory, file) => '/characters/' + directory + '/' + encodeURIComponent(file);
export const imageUrl = (book, item) => spriteUrl(folder(book.id), item.file);

export async function request(url, body, signal) {
    signal?.throwIfAborted();
    const multipart = body instanceof FormData;
    const response = await fetch(url, {
        cache: 'no-store',
        signal: mergeAbortSignals(signal, AbortSignal.timeout(CARD_WRITE_TIMEOUT_MS)),
        ...(body && { method: 'POST', headers: SillyTavern.getContext().getRequestHeaders({ omitContentType: multipart }),
            body: multipart ? body : JSON.stringify(body) }),
    });
    if (!response.ok && !(response.status === 404 && (!body || url === '/api/sprites/delete'))) {
        throw Object.assign(new Error('酒馆图片操作失败（' + response.status + '），请检查连接和存储空间。'), { status: response.status });
    }
    return response;
}

export function spriteFiles(send) {
    async function names(directory, signal) {
        const response = await send('/api/sprites/get?name=' + encodeURIComponent(directory), undefined, signal);
        const rows = await response.json();
        const prefix = '/characters/' + directory + '/';
        if (!Array.isArray(rows)) throw new Error(INVALID);
        return rows.map(row => {
            if (!row.path?.startsWith(prefix)) throw new Error(INVALID);
            return row.path.slice(prefix.length).split('?')[0];
        });
    }

    async function read(directory, file, signal) {
        const res = await send(spriteUrl(directory, file), undefined, signal);
        if (res.status === 404) return;
        return new Uint8Array(await res.arrayBuffer());
    }

    async function write(directory, file, bytes, signal) {
        const data = new FormData();
        const stem = file.slice(0, file.lastIndexOf('.'));
        data.set('name', directory);
        data.set('label', stem);
        data.set('spriteName', stem);
        data.set('avatar', new Blob([bytes]), 'image' + file.slice(stem.length));
        let failure;
        try { await send('/api/sprites/upload', data, signal); }
        catch (error) { failure = error; }
        signal?.throwIfAborted();
        const saved = await read(directory, file, signal);
        if (saved?.length !== bytes.length || !saved.every((value, i) => value === bytes[i])) {
            throw failure ?? new Error('图片保存后核对失败，请重试。');
        }
    }

    async function remove(directory, file, signal) {
        const stem = file.slice(0, file.lastIndexOf('.'));
        await send('/api/sprites/delete', { name: directory, label: stem, spriteName: stem }, signal);
    }
    async function batch(directory, items, load, signal) {
        const archive = await writeZip(items, load, undefined, signal, undefined, item => item.file);
        const form = new FormData();
        form.set('name', directory);
        form.set('avatar', archive, 'gallery.zip');
        await send('/api/sprites/upload-zip', form, signal);
    }
    return { names, read, write, remove, batch };
}
