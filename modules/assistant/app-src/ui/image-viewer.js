import { gestures } from '../../../../shared/common/image-gestures.js';
import { observeAsyncCallback } from '../../../../shared/common/async-errors.js';
import { IMAGE_COPY as C } from '../../shared/image-tools.js';
import { updateChromeIcon } from './chrome-icons.js';

export function imageButton({ name, url, blob, open, addToGallery }) {
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'xb-assistant-image-trigger';
    trigger.setAttribute('aria-label', C.preview + ' · ' + name);
    trigger.setAttribute('aria-haspopup', 'dialog');
    const image = document.createElement('img');
    image.alt = name;
    image.className = 'xb-assistant-attachment-image';
    image.decoding = 'async';
    image.draggable = false;
    trigger.append(image);
    let viewer;
    const dispose = () => {
        if (viewer?.open) viewer.close();
        viewer?.remove();
        viewer = undefined;
    };
    const show = expanded => {
        if (viewer?.open) return;
        const dialog = openViewer({ name, url, blob, open, addToGallery }, expanded);
        viewer = dialog;
        dialog.addEventListener('close', () => {
            if (viewer === dialog) viewer = undefined;
        }, { once: true });
    };
    let pressed;
    trigger.addEventListener('pointerdown', event => { pressed = event.timeStamp; });
    trigger.addEventListener('click', event => {
        show(event.detail > 0 && event.timeStamp - pressed >= 500);
    });
    trigger.addEventListener('contextmenu', event => {
        event.preventDefault();
        show(true);
    });
    image.onerror = () => {
        dispose();
        trigger.replaceWith(unavailableImage(name));
    };
    image.src = url;
    return { trigger, dispose };
}

export function unavailableImage(name) {
    const message = document.createElement('span');
    message.className = 'xb-assistant-attachment-placeholder';
    message.setAttribute('role', 'status');
    message.textContent = C.unavailable;
    message.title = name;
    return message;
}

function pngCopy(image) {
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    canvas.getContext('2d').drawImage(image, 0, 0);
    return new Promise((resolve, reject) => canvas.toBlob(blob => {
        if (blob) resolve(blob);
        else reject(new Error(C.copyFailed));
    }, 'image/png'));
}

function openViewer({ name, url, blob, open, addToGallery }, expanded) {
    const dialog = document.createElement('dialog');
    dialog.className = 'xb-assistant-viewer';
    dialog.setAttribute('aria-label', C.preview);
    const stage = document.createElement('div');
    stage.className = 'xb-assistant-viewer-stage';
    const image = document.createElement('img');
    image.src = url;
    image.alt = name;
    stage.append(image);
    const bar = document.createElement('div');
    bar.className = 'xb-assistant-viewer-bar';
    const menu = document.createElement('div');
    menu.className = 'xb-assistant-viewer-menu';
    const status = document.createElement('output');
    dialog.append(stage, bar, menu, status);
    const close = () => dialog.close();
    function control(label, icon, action) {
        const item = document.createElement(action ? 'button' : 'a');
        item.title = label;
        item.setAttribute('aria-label', label);
        if (action) {
            item.type = 'button';
            item.addEventListener('click', observeAsyncCallback(action, { source: 'assistant-image-viewer', operation: icon }));
        }
        updateChromeIcon(item, icon);
        bar.append(item);
        return item;
    }
    control(C.close, 'close', close);
    const download = control(C.download, 'download');
    download.href = url;
    download.download = name;
    let original;
    function read() {
        original ??= blob ? Promise.resolve(blob) : fetch(url).then(response => response.blob());
        return original;
    }
    if (navigator.share && navigator.canShare && typeof File !== 'undefined') {
        let files;
        const share = control(C.share, 'share', async () => {
            try {
                await navigator.share({ files });
            } catch (error) {
                if (error.name !== 'AbortError') status.textContent = C.shareFailed;
            }
        });
        share.hidden = true;
        void read().then(data => {
            files = [new File([data], name, { type: data.type })];
            share.hidden = !navigator.canShare({ files });
        }).catch(error => { console.warn(C.shareFailed, error); });
    }
    function toggleMenu(visible) {
        menu.hidden = !visible;
        more.setAttribute('aria-expanded', String(visible));
    }
    let timer;
    const more = control(C.more, 'more', () => {
        clearTimeout(timer);
        toggleMenu(menu.hidden);
    });
    function option(key, label, action) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.imageAction = key;
        button.textContent = label;
        button.addEventListener('click', observeAsyncCallback(async () => {
            toggleMenu(false);
            status.textContent = '';
            button.disabled = true;
            try {
                await action();
            } catch (error) {
                console.warn(label, error);
                status.textContent = key === 'gallery' ? C.galleryFailed : C.unavailable;
            } finally {
                button.disabled = false;
            }
        }, { source: 'assistant-image-viewer', operation: key }));
        menu.append(button);
    }
    if (addToGallery) option('gallery', C.gallery, async () => {
        const data = await read();
        if (!dialog.open) return;
        await addToGallery({ name, blob: data });
        close();
    });
    if (open) option('workspace', C.open, () => { close(); open(); });
    if (navigator.clipboard?.write && globalThis.ClipboardItem) option('copy', C.copy, async () => {
        try {
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngCopy(image) })]);
            status.textContent = C.copied;
        } catch {
            status.textContent = C.copyFailed;
        }
    });
    more.hidden = !menu.childElementCount;
    toggleMenu(expanded && !more.hidden);
    const reset = gestures(stage, image, undefined, double => {
        clearTimeout(timer);
        status.textContent = '';
        if (!menu.hidden) toggleMenu(false);
        else if (!double) timer = setTimeout(() => { bar.hidden = !bar.hidden; }, 320);
    });
    dialog.addEventListener('keydown', event => {
        if (event.key === 'Tab') bar.hidden = false;
    });
    dialog.addEventListener('cancel', event => {
        if (!menu.hidden) {
            event.preventDefault();
            toggleMenu(false);
            more.focus();
        }
    });
    const viewport = dialog.ownerDocument.defaultView;
    viewport.addEventListener('resize', reset);
    dialog.addEventListener('close', () => {
        clearTimeout(timer);
        viewport.removeEventListener('resize', reset);
        dialog.remove();
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    return dialog;
}
