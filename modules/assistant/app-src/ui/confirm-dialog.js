const CANCEL = '取消';

export function confirmDialogMarkup() {
    return `<dialog id="xb-assistant-confirm-dialog" class="xb-assistant-confirm-dialog" aria-labelledby="xb-assistant-confirm-title">
        <h2 id="xb-assistant-confirm-title"></h2>
        <div data-confirm-list hidden><p></p><ul></ul></div>
        <form method="dialog">
            <button type="submit" value="cancel" autofocus></button>
            <button type="submit" value="confirm"></button>
        </form>
    </dialog>`;
}

/** Resolves true only for the confirm button; Escape, cancel and an aborted signal resolve false. */
export function confirmInDialog(dialog, { title, listLabel = '', items = [], cancel = CANCEL, confirm }, signal) {
    signal?.throwIfAborted();
    dialog.querySelector('h2').textContent = title;
    const list = dialog.querySelector('[data-confirm-list]');
    list.hidden = !items.length;
    list.querySelector('p').textContent = listLabel;
    list.querySelector('ul').replaceChildren(...items.map(text => {
        const item = dialog.ownerDocument.createElement('li');
        item.textContent = text;
        return item;
    }));
    dialog.querySelector('[value="cancel"]').textContent = cancel;
    dialog.querySelector('[value="confirm"]').textContent = confirm;
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise(resolve => {
        const abort = () => dialog.close();
        signal?.addEventListener('abort', abort, { once: true });
        dialog.addEventListener('close', () => {
            signal?.removeEventListener('abort', abort);
            resolve(dialog.returnValue === 'confirm' && !signal?.aborted);
        }, { once: true });
    });
}
