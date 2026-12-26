import { createGalleryImageWindow } from '../draw/shared/gallery-image-window.js';
import { imageKey } from './database.js';
import { store } from './service.js';

async function thumbnail(book, item, signal) {
    const key = imageKey(book.id, item);
    const cached = await store.db.get('thumbs', key);
    if (cached) return cached;
    const blob = await store.blob(book, item, signal);
    const ratio = Math.min(1, 320 / Math.max(item.width, item.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(item.width * ratio));
    canvas.height = Math.max(1, Math.round(item.height * ratio));
    const bitmap = await createImageBitmap(blob);
    try {
        signal.throwIfAborted();
        canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    } finally { bitmap.close(); }
    const small = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', .8));
    signal.throwIfAborted();
    if (!small) throw new Error('无法创建缩略图。');
    try { await store.db.put('thumbs', key, small); }
    catch (error) { console.warn('[CardGallery] Thumbnail cache', error); }
    return small;
}

export function imageWindow() {
    const sources = new WeakMap();
    const loaders = new Map();
    const window = createGalleryImageWindow({
        async load(imgId, signal) {
            return { imgId, blob: await loaders.get(imgId)(signal) };
        },
    });
    return {
        watch(img, id, load) {
            img.dataset.galleryId = id;
            sources.set(img, load);
        },
        artwork(img, book, item) {
            this.watch(img, imageKey(book.id, item), signal => thumbnail(book, item, signal));
        },
        sync(root) {
            const nodes = root.querySelectorAll('img[data-gallery-id]');
            loaders.clear();
            for (const img of nodes) loaders.set(img.dataset.galleryId, sources.get(img));
            window.sync(nodes);
        },
        dispose: window.dispose,
    };
}
