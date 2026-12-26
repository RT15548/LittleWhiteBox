import { COMPOSER_COPY as C } from './composer-copy.js';
import { updateChromeIcon } from './chrome-icons.js';

function button(label, action, icon) {
    const node = document.createElement('button');
    node.type = 'button';
    node.setAttribute('aria-label', label);
    if (icon) {
        updateChromeIcon(node, icon);
        node.title = label;
    } else node.textContent = label;
    node.addEventListener('click', action);
    return node;
}

function previewText(root, file) {
    const dialog = document.createElement('dialog');
    dialog.className = 'xb-assistant-text-preview';
    dialog.setAttribute('aria-label', file.name);
    const title = document.createElement('strong');
    title.textContent = file.name;
    const text = document.createElement('pre');
    text.textContent = file.content;
    text.tabIndex = 0;
    dialog.append(title, button(C.closePreview, () => dialog.close(), 'close'), text);
    dialog.addEventListener('close', () => dialog.remove(), { once: true });
    root.append(dialog);
    dialog.showModal();
}

export function renderTextDrafts(root, state, render) {
    const gallery = root.querySelector('#xb-assistant-text-drafts');
    const files = state.draftTextFiles;
    gallery.hidden = files.length === 0;
    if (gallery.children.length === files.length && files.every((file, i) => gallery.children[i].dataset.path === file.path)) return;
    const input = root.querySelector('#xb-assistant-input');
    gallery.replaceChildren(...files.map(file => {
        const card = document.createElement('div');
        card.dataset.path = file.path;
        const preview = button(C.previewFile(file.name), () => previewText(root, file), 'file');
        const label = document.createElement('span');
        label.textContent = file.name;
        const size = document.createElement('small');
        size.textContent = C.fileSize(file.content.length);
        preview.append(label, size);
        const remove = () => {
            state.draftTextFiles = state.draftTextFiles.filter(item => item !== file);
            render();
            input.focus();
        };
        const restore = () => {
            const at = input.selectionEnd;
            input.setRangeText(file.content, at, at, 'end');
            input.dispatchEvent(new Event('input', { bubbles: true }));
            remove();
        };
        card.append(preview, button(C.restoreText, restore), button(C.removeFile(file.name), remove, 'close'));
        return card;
    }));
}
