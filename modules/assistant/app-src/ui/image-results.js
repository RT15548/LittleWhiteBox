import { readWorkspaceImageById } from '../../shared/workspace-images.js';
import { IMAGE_COPY } from '../../shared/image-tools.js';
import { imageButton, unavailableImage } from './image-viewer.js';

export function createImageResultGallery(images, { open, addToGallery, readBlob = readWorkspaceImageById } = {}) {
    const node = document.createElement('section');
    node.className = 'xb-assistant-attachment-gallery xb-assistant-image-results';
    node.setAttribute('aria-label', IMAGE_COPY.preview);
    const releases = [];
    let disposed = false;
    for (const file of images) {
        if (file.unavailable) { node.append(unavailableImage(file.name)); continue; }
        const slot = document.createElement('div');
        slot.className = 'xb-assistant-attachment-card';
        slot.setAttribute('aria-busy', 'true');
        node.append(slot);
        void readBlob(file.blobId).then(blob => {
            if (disposed) return;
            const url = URL.createObjectURL(blob);
            const view = imageButton({ name: file.name, url, blob, open: open && (() => open(file.path)), addToGallery });
            releases.push(() => { view.dispose(); URL.revokeObjectURL(url); });
            slot.removeAttribute('aria-busy');
            slot.append(view.trigger);
        }).catch(error => {
            console.warn({ source: import.meta.url, operation: 'readWorkspaceImageById' }, error);
            if (!disposed) slot.replaceWith(unavailableImage(file.name));
        });
    }
    return { node, dispose() { disposed = true; for (const release of releases.splice(0)) release(); } };
}
