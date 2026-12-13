import { eventSource, event_types, getRequestHeaders } from '../../../../../../script.js';
import { DOMPurify, showdown } from '../../../../../../lib.js';
import { extensionTypes } from '../../../../../extensions.js';
import { EXT_FOLDER_ID, extensionFolderPath } from '../../core/constants.js';
import manifest from '../../manifest.json' with { type: 'json' };
import { observeBackgroundTask } from '../../shared/common/async-errors.js';
import { createPluginUpdateService, PLUGIN_UPDATE_STATUS } from './update-service.js';

const UPDATE_BUTTON_ID = 'littlewhitebox-update-extension';
const UPDATE_NOTICE_CLASS = 'littlewhitebox-update-text';
const UPDATE_STYLESHEET_ID = 'littlewhitebox-plugin-update-style';
const RELOAD_DELAY_MS = 1000;

const updateService = createPluginUpdateService({
    extensionFolderId: EXT_FOLDER_ID,
    fetchImpl: (...args) => fetch(...args),
    getCachedExtensionType: extensionKey => extensionTypes?.[extensionKey],
    getRequestHeaders,
});

let initialized = false;
let renderObserver = null;
let availableUpdate = null;

function ensureStylesheet() {
    if (document.getElementById(UPDATE_STYLESHEET_ID)) return;
    const link = document.createElement('link');
    link.id = UPDATE_STYLESHEET_ID;
    link.rel = 'stylesheet';
    link.href = `${extensionFolderPath}/modules/plugin-update/plugin-update.css`;
    document.head.appendChild(link);
}

function stopRenderObserver() {
    renderObserver?.disconnect();
    renderObserver = null;
}

function hideUpdateNotice() {
    availableUpdate = null;
    stopRenderObserver();
    document.querySelectorAll(`.${UPDATE_NOTICE_CLASS}, #${UPDATE_BUTTON_ID}`).forEach(element => element.remove());
}

async function loadReleaseNotes(dialog, signal) {
    const article = dialog.querySelector('article');
    try {
        const release = await updateService.releaseNotes(availableUpdate, manifest.version, signal);
        if (release) dialog.querySelector('h2').textContent = `小白X ${release.version}`;
        if (!release?.body) {
            article.textContent = '发现新版本，暂无更新说明。';
            return;
        }
        const html = new showdown.Converter().makeHtml(release.body);
        article.innerHTML = DOMPurify.sanitize(html, {
            ALLOWED_TAGS: ['p', 'h1', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'strong', 'em', 'code', 'pre', 'br', 'blockquote', 'a'],
            ALLOWED_ATTR: ['href'],
        });
        for (const link of article.querySelectorAll('a')) {
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
        }
    } catch (error) {
        if (!dialog.open) return;
        console.warn('[LittleWhiteBox] 读取更新说明失败', error);
        article.textContent = '暂时无法读取更新说明，仍可直接更新。';
    }
}

function confirmUpdate() {
    const dialog = document.createElement('dialog');
    dialog.className = 'lwb-update-dialog';
    dialog.setAttribute('aria-labelledby', 'lwb-update-title');
    dialog.innerHTML = `
        <header>
            <h2 id="lwb-update-title">小白X 更新</h2>
            <span></span>
            <button type="button" aria-label="关闭"><i class="fa-solid fa-xmark"></i></button>
        </header>
        <article aria-live="polite" tabindex="0">正在读取更新说明…</article>
        <form method="dialog">
            <button value="later">稍后再说</button>
            <button value="install"><i class="fa-solid fa-cloud-arrow-down"></i> 立即更新</button>
        </form>`;
    dialog.querySelector('header span').textContent = `当前版本 ${manifest.version}`;
    dialog.querySelector('header button').addEventListener('click', () => dialog.close());
    document.body.append(dialog);
    dialog.showModal();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    observeBackgroundTask(loadReleaseNotes(dialog, controller.signal), { operation: '读取更新说明' });
    return new Promise(resolve => {
        dialog.addEventListener('close', () => {
            clearTimeout(timeout);
            controller.abort();
            dialog.remove();
            resolve(dialog.returnValue === 'install');
        }, { once: true });
    });
}

async function handleUpdateClick(button) {
    button.disabled = true;
    try {
        if (!await confirmUpdate()) return;
        button.classList.add('updating');
        const result = await updateService.install();
        if (result.status === PLUGIN_UPDATE_STATUS.UPDATED) {
            hideUpdateNotice();
            toastr.success('即将重新加载页面以使插件生效', '小白X更新成功');
            setTimeout(() => window.location.reload(), RELOAD_DELAY_MS);
            return;
        }
        if (result.status === PLUGIN_UPDATE_STATUS.CURRENT) {
            hideUpdateNotice();
            toastr.success('小白X已是最新版本');
            return;
        }
        toastr.error(result.errorText || '请稍后重试', '小白X更新失败', { timeOut: 5000 });
    } finally {
        if (button.isConnected) {
            button.disabled = false;
            button.classList.remove('updating');
        }
    }
}

function createUpdateButton() {
    const button = document.createElement('button');
    button.id = UPDATE_BUTTON_ID;
    button.type = 'button';
    button.className = 'menu_button interactable has-update';
    button.title = '查看小白X更新说明';
    button.setAttribute('aria-label', button.title);

    const icon = document.createElement('i');
    icon.className = 'fa-solid fa-cloud-arrow-down fa-fw';
    button.appendChild(icon);
    button.addEventListener('click', () => observeBackgroundTask(handleUpdateClick(button), { operation: '更新小白X' }));
    return button;
}

function renderUpdateNotice() {
    if (!availableUpdate) return;

    const settingsRoot = document.querySelector('.littlewhitebox');
    const drawer = settingsRoot?.closest('.inline-drawer');
    const header = drawer?.querySelector('.inline-drawer-header b');
    const masterLabel = settingsRoot?.querySelector('#xiaobaix_enabled')?.labels[0];
    if (header && !header.querySelector(`.${UPDATE_NOTICE_CLASS}`)) {
        const notice = document.createElement('small');
        notice.className = UPDATE_NOTICE_CLASS;
        notice.textContent = '(有可用更新)';
        header.appendChild(notice);
    }
    if (masterLabel && !document.getElementById(UPDATE_BUTTON_ID)) {
        masterLabel.after(createUpdateButton());
    }

    if (header && masterLabel) {
        stopRenderObserver();
    } else if (!renderObserver && document.body) {
        renderObserver = new MutationObserver(renderUpdateNotice);
        renderObserver.observe(document.body, { childList: true, subtree: true });
    }
}

async function checkForUpdate() {
    const result = await updateService.check();
    if (result.status === PLUGIN_UPDATE_STATUS.AVAILABLE) {
        availableUpdate = result.data;
        renderUpdateNotice();
    } else if (result.status === PLUGIN_UPDATE_STATUS.CURRENT) {
        hideUpdateNotice();
    }
}

export function initPluginUpdate() {
    if (initialized) return;
    initialized = true;
    ensureStylesheet();
    eventSource.on(event_types.APP_READY, () => {
        setTimeout(() => void checkForUpdate(), 2000);
    });
}
