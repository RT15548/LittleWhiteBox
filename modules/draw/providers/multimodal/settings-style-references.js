import { createIdentifier } from '../../../../shared/common/identifier.js';
import references from '../../shared/reference-image-contract.cjs';
import contract from '../novelai/character-reference-contract.cjs';
import { CHARACTER_REFERENCE_FORMATS, characterReferenceUrl, encodeReferenceBytes } from '../novelai/character-reference-files.js';
import { holdNovelReferenceFiles, queueNovelReferenceCleanup, cancelNovelReferenceCleanup } from '../novelai/character-reference-lifecycle.js';
import { MULTIMODAL_COPY as COPY } from './copy.js';

const { MAX_STYLE_IMAGES, STYLE_READ_ERROR } = references;

async function prepareStylePng(document, file) {
    let image;
    try { image = await createImageBitmap(file); }
    catch (cause) { throw new Error(COPY.invalidReference, { cause }); }
    try {
        // Keep the sample's own proportions and avoid introducing letterbox colors.
        const scale = Math.min(1, 1536 / Math.max(image.width, image.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
        if (!png || png.size > contract.MAX_BYTES) throw new Error(STYLE_READ_ERROR);
        return encodeReferenceBytes(new Uint8Array(await png.arrayBuffer()));
    } finally { image.close(); }
}

export function bindStyleReferences(document, { getCurrentUserHandle, getRequestHeaders }) {
    const tiles = document.getElementById('mm-style-tiles');
    const add = document.getElementById('mm-style-add');
    const input = document.getElementById('mm-style-files');
    const enabled = document.querySelector('[name="styleReferenceEnabled"]');
    const status = document.getElementById('mm-style-status');
    const preview = document.getElementById('mm-style-preview');
    const urls = document.defaultView.URL;
    const staged = new Map();
    let files = [];
    input.accept = CHARACTER_REFERENCE_FORMATS;
    add.title = COPY.addStyle;
    status.classList.add('error');

    function forget(file) {
        if (!staged.has(file)) return;
        urls.revokeObjectURL(staged.get(file).url);
        staged.delete(file);
    }
    function clear() {
        if (preview.open) preview.close();
        for (const file of staged.keys()) forget(file);
    }
    function button(className, label) {
        const node = document.createElement('button');
        node.className = className;
        node.type = 'button';
        node.title = label;
        node.setAttribute('aria-label', label);
        return node;
    }
    function tile(file, index) {
        const item = document.createElement('div');
        item.className = 'mm-style-tile';
        const thumb = button('mm-style-thumb', `${COPY.previewStyle} ${index + 1}`);
        const image = document.createElement('img');
        image.loading = 'lazy';
        image.alt = COPY.referenceAlt(index + 1);
        image.addEventListener('error', () => { if (tiles.contains(item)) status.textContent = STYLE_READ_ERROR; });
        image.src = staged.get(file)?.url ?? characterReferenceUrl(file);
        thumb.append(image);
        thumb.addEventListener('click', () => {
            preview.querySelector('img').src = image.src;
            preview.showModal();
        });
        const remove = button('mm-style-remove', `${COPY.removeStyle} ${index + 1}`);
        remove.textContent = '×';
        remove.addEventListener('click', () => {
            files.splice(index, 1);
            forget(file);
            render();
        });
        item.append(thumb, remove);
        return item;
    }
    function render() {
        status.textContent = '';
        add.hidden = files.length >= MAX_STYLE_IMAGES;
        enabled.disabled = files.length === 0;
        if (!files.length) enabled.checked = false;
        tiles.replaceChildren(...files.map(tile), add);
    }
    preview.addEventListener('click', () => preview.close());
    preview.addEventListener('close', () => preview.querySelector('img').removeAttribute('src'));
    add.addEventListener('click', () => input.click());
    input.addEventListener('change', () => {
        const selected = Array.from(input.files);
        input.value = '';
        if (!selected.length) return;
        if (files.length + selected.length > MAX_STYLE_IMAGES) {
            status.textContent = `最多添加 ${MAX_STYLE_IMAGES} 张画风参考图`;
            return;
        }
        if (selected.some(file => !input.accept.split(',').includes(file.type) || !file.size || file.size > contract.MAX_BYTES)) {
            status.textContent = '请选择单张不超过 10 MiB 的 PNG、JPEG 或 WebP 图片';
            return;
        }
        if (!files.length) enabled.checked = true;
        for (const file of selected) {
            const name = `lwb-style-ref-${createIdentifier()}.png`;
            staged.set(name, { file, url: urls.createObjectURL(file) });
            files.push(name);
        }
        render();
    });

    async function save(fields, commit) {
        const uploads = fields?.styleReferenceFiles.filter(name => staged.has(name)) ?? [];
        if (!uploads.length) return commit();
        const owner = getCurrentUserHandle();
        const release = holdNovelReferenceFiles(owner, uploads);
        try {
            for (const name of uploads) {
                const data = await prepareStylePng(document, staged.get(name).file);
                queueNovelReferenceCleanup(owner, [name]);
                const response = await fetch('/api/files/upload', { method: 'POST', headers: getRequestHeaders(),
                    signal: AbortSignal.timeout(30000), body: JSON.stringify({ name, data }) });
                if (!response.ok) throw new Error('画风参考图上传失败，请重试');
            }
            const result = await commit();
            for (const name of uploads) cancelNovelReferenceCleanup(owner, name);
            return result;
        } finally { release(); }
    }
    return {
        read: () => ({ styleReferenceEnabled: enabled.checked, styleReferenceFiles: [...files] }),
        fill(value) {
            clear();
            files = [...value.styleReferenceFiles];
            enabled.checked = value.styleReferenceEnabled;
            render();
        },
        save, destroy: clear,
    };
}
