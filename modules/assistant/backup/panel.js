import { BACKUP_COPY as C } from './copy.js';
import { chromeIcon } from '../app-src/ui/chrome-icons.js';

export function backupButton() {
    return `<button id="xb-assistant-backup" type="button" class="xb-assistant-chrome-button" aria-haspopup="dialog" aria-label="${C.title}" title="${C.title}">${chromeIcon('cloud')}</button>`;
}

export function backupDialog() {
    return `<dialog id="xb-assistant-backup-dialog" class="xb-assistant-backup-dialog" aria-labelledby="xb-backup-title">
        <h2 id="xb-backup-title"></h2><p data-detail role="status"></p>
        <div data-download hidden><span></span><progress max="100" aria-labelledby="xb-backup-title"></progress></div>
        <div data-choices><button type="button" data-action="upload">${C.upload}</button><button type="button" data-action="restore">${C.restore}</button></div>
        <footer><button type="button" data-dismiss></button><button type="button" data-confirm></button></footer>
    </dialog>`;
}

export function bindBackup(root, { run, showToast }) {
    const dialog = root.querySelector('#xb-assistant-backup-dialog');
    const title = dialog.querySelector('h2'), detail = dialog.querySelector('[data-detail]');
    const download = dialog.querySelector('[data-download]'), sizes = download.querySelector('span'), bar = download.querySelector('progress');
    const choices = dialog.querySelector('[data-choices]'), dismiss = dialog.querySelector('[data-dismiss]'), confirm = dialog.querySelector('[data-confirm]');
    let direction = '', controller = null;
    function display() {
        const upload = direction === 'upload';
        title.textContent = direction ? C[direction] : C.title;
        detail.textContent = direction ? upload ? C.uploadConfirm : C.restoreConfirm : '';
        detail.hidden = !direction;
        choices.hidden = !!direction;
        confirm.hidden = !direction;
        confirm.textContent = upload ? C.save : C.replace;
        dismiss.hidden = false;
        dismiss.textContent = direction ? C.cancel : C.close;
    }
    root.querySelector('#xb-assistant-backup').addEventListener('click', () => {
        direction = '';
        display();
        dialog.showModal();
    });
    for (const button of choices.querySelectorAll('button')) button.addEventListener('click', () => {
        direction = button.dataset.action;
        display();
        dismiss.focus();
    });
    function dismissDialog() {
        if (controller) {
            if (!dismiss.hidden) controller.abort();
        } else dialog.close();
    }
    dismiss.addEventListener('click', dismissDialog);
    dialog.addEventListener('cancel', event => { event.preventDefault(); dismissDialog(); });
    confirm.addEventListener('click', async () => {
        if (!direction || controller) return;
        controller = new AbortController();
        confirm.hidden = true;
        dismiss.textContent = direction === 'upload' ? C.stopWaiting : C.cancel;
        detail.textContent = direction === 'upload' ? C.saving : C.restoring;
        let latestReceived = 0, refreshTimer;
        function paintDownload(total) {
            refreshTimer = undefined;
            const percent = Math.floor(100 * latestReceived / total);
            sizes.textContent = C.downloadProgress(latestReceived, total, percent);
            bar.value = percent;
            download.hidden = false;
        }
        function hideDownload() {
            clearTimeout(refreshTimer);
            download.hidden = true;
        }
        try {
            await run(direction, controller.signal, {
                onDownload(received, total) {
                    if (!total) return;
                    latestReceived = received;
                    if (download.hidden || received === total) {
                        clearTimeout(refreshTimer);
                        paintDownload(total);
                    } else {
                        refreshTimer ??= setTimeout(paintDownload, 500, total);
                    }
                },
                onUnpack() { hideDownload(); detail.textContent = C.unpacking; },
                onApply() { detail.textContent = C.applying; dismiss.hidden = true; },
            });
            dialog.close();
            showToast(direction === 'upload' ? C.uploaded : C.restored);
        } catch (error) {
            if (error?.name === 'AbortError') { dialog.close(); return; }
            detail.textContent = String(error?.message || error);
            dismiss.hidden = false;
            dismiss.textContent = C.close;
            dismiss.focus();
        } finally {
            hideDownload();
            controller = null;
        }
    });
}
