import contract from './character-reference-contract.cjs';
import layout from './character-reference-layout.cjs';
import references from '../../shared/reference-image-contract.cjs';

const { MAX_BYTES, READ_ERROR, isCharacterReferencePng } = contract;
export const CHARACTER_REFERENCE_FORMATS = 'image/png,image/jpeg,image/webp';
export const CHARACTER_REFERENCE_SAVE_ACK_MS = 30000;

export const CHARACTER_REFERENCE_COPY = Object.freeze({
    label: '角色参考图',
    add: '上传图片',
    replace: '更换',
    remove: '移除',
    cost: '使用时每张成图 +5 Anlas',
    saving: '保存中…',
    saveFailed: '参考图保存失败，请重试',
    priorityFailed: '优先项保存失败，请重试',
    prepareFailed: '参考图准备失败，请重试',
    invalid: '请选择可打开的 PNG、JPEG 或 WebP 图片',
    tooLarge: '图片过大，请缩小后重试',
    priority: '两种图都有时，优先用',
    vibe: '氛围图',
    character: '角色图',
});

async function renderReference(image, { width, height, x, y, w, h }) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { alpha: false });
    context.fillStyle = 'black';
    context.fillRect(0, 0, width, height);
    context.drawImage(image, x, y, w, h);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png || png.size > MAX_BYTES) throw new Error(CHARACTER_REFERENCE_COPY.tooLarge);
    return png;
}

export async function prepareCharacterReferenceFile(file) {
    if (!CHARACTER_REFERENCE_FORMATS.split(',').includes(file.type)) throw new Error(CHARACTER_REFERENCE_COPY.invalid);
    if (file.size > MAX_BYTES) throw new Error(CHARACTER_REFERENCE_COPY.tooLarge);
    let image;
    try { image = await createImageBitmap(file); }
    catch (cause) { throw new Error(CHARACTER_REFERENCE_COPY.invalid, { cause }); }
    try {
        const png = await renderReference(image, layout.storedReferenceLayout(image));
        return new Uint8Array(await png.arrayBuffer());
    } finally { image.close(); }
}

export async function createV5FormData(payload) {
    const body = new FormData();
    const multipart = contract.splitMultipartCharacterReference(payload);
    for (const { name, base64 } of multipart.parts) {
        let image;
        try {
            const bytes = Uint8Array.from(atob(base64), value => value.charCodeAt(0));
            const source = new Blob([bytes], { type: 'image/png' });
            image = await createImageBitmap(source);
            const target = layout.v5ReferenceLayout(image);
            const png = image.width === target.width && image.height === target.height
                ? source : await renderReference(image, target);
            body.append(name, png, 'blob');
        } catch (cause) {
            throw contract.referenceConversionError(cause);
        } finally { image?.close(); }
    }
    body.append('request', new Blob([JSON.stringify(multipart.payload)], { type: 'application/json' }), 'blob');
    return body;
}

export function characterReferenceUrl(name) {
    if (!references.isStoredReferenceFile(name)) throw new Error(READ_ERROR);
    return `/user/files/${name}`;
}

export function encodeReferenceBytes(bytes) {
    let data = '';
    for (let i = 0; i < bytes.length; i += 0x8000) data += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(data);
}

export async function loadCharacterReference(name, signal) {
    try {
        const response = await fetch(characterReferenceUrl(name), { signal, redirect: 'error' });
        if (!response.ok || Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('Invalid reference response');
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (!isCharacterReferencePng(bytes)) throw new Error('Invalid reference PNG');
        return encodeReferenceBytes(bytes);
    } catch (cause) {
        if (signal?.aborted) throw cause;
        throw new Error(READ_ERROR, { cause });
    }
}

export async function deleteCharacterReferenceFile(name, headers) {
    const response = await fetch('/api/files/delete', {
        method: 'POST', headers, signal: AbortSignal.timeout(5000),
        body: JSON.stringify({ path: characterReferenceUrl(name).slice(1) }),
    });
    if (!response.ok && response.status !== 404) throw new Error(CHARACTER_REFERENCE_COPY.saveFailed);
}
