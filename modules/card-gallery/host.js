import { charDragDropHandler } from '../../../../../../script.js';
import { getCurrentUserHandle, currentUser, accountsEnabled } from '../../../../../user.js';
import { connectLibrary, current } from './service.js';
import { registerDrawingTarget } from './drawing-entry.js';
import { importTags } from '../../../../../tags.js';
import { isGenerating } from '../../shared/common/sillytavern-generation-state.js';
import { connectImports } from './native-import.js';
import { createRuntime } from './runtime.js';
import styles from './gallery.css?inline';
import { mountTasks } from './tasks.js';
import { choosePackage } from './controls.js';

let cleanup;
export function initCardGallery() {
    if (cleanup) return;
    const { eventSource, eventTypes } = SillyTavern.getContext();
    const button = document.getElementById('xiaobaix_card_gallery');
    const menu = document.getElementById('char-management-dropdown');
    const option = new Option('小白X · 角色卡图库', 'lwb-card-gallery');
    option.id = option.value;
    menu?.append(option);
    let app, closed = false;
    function open(importing = false) {
        if (importing === true) {
            choosePackage(open);
            return;
        }
        import('./ui.js').then(({ openGallery }) => {
            if (!closed) app = openGallery(importing);
        }).catch(error => {
            console.error(error);
            toastr.error('无法打开角色卡图库，请刷新酒馆后重试。');
        });
    }
    const click = () => open();
    const detachDrawings = registerDrawingTarget(async source => {
        const { openGallery } = await import('./ui.js');
        if (!closed) app = openGallery(false, source);
    });
    const select = id => { if (id === option.id) open(); };
    const disconnectLibrary = connectLibrary(accountsEnabled ? currentUser?.handle : getCurrentUserHandle());
    const unmountTasks = mountTasks(styles);
    const runtime = createRuntime(open);
    const disconnectImports = connectImports(document.getElementById('character_import_file'), charDragDropHandler, isGenerating, {
        importTags, selected: () => current()?.avatar, notifyPicker: input => $(input).triggerHandler('change'),
    });
    window.xiaobaixCardGallery = runtime.api;
    button?.addEventListener('click', click);
    if (eventTypes.CHARACTER_MANAGEMENT_DROPDOWN) eventSource.on(eventTypes.CHARACTER_MANAGEMENT_DROPDOWN, select);
    else menu?.addEventListener('change', onMenu, true);
    function onMenu() { select(menu.selectedOptions[0]?.id); }
    eventSource.on(eventTypes.CHAT_CHANGED, runtime.reset);
    runtime.reset();
    cleanup = () => {
        closed = true;
        detachDrawings();
        disconnectImports();
        app?.close();
        runtime.dispose();
        disconnectLibrary();
        unmountTasks();
        button?.removeEventListener('click', click);
        option.remove();
        if (eventTypes.CHARACTER_MANAGEMENT_DROPDOWN) eventSource.removeListener(eventTypes.CHARACTER_MANAGEMENT_DROPDOWN, select);
        else menu?.removeEventListener('change', onMenu, true);
        eventSource.removeListener(eventTypes.CHAT_CHANGED, runtime.reset);
        if (window.xiaobaixCardGallery === runtime.api) delete window.xiaobaixCardGallery;
    };
}

export function cleanupCardGallery() {
    cleanup?.();
    cleanup = undefined;
}
