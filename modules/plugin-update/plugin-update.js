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
const AVAILABLE_NOTICE = '(有可用更新)';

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
            article.textContent = '暂无更新说明。';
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
        if (!dialog.isConnected) return;
        console.warn('[LittleWhiteBox] 读取更新说明失败', error);
        article.textContent = '暂时无法读取更新说明。';
    }
}

function setUpdateEntry(button, running) {
    button.title = running ? '查看小白X更新进度' : '查看小白X更新说明';
    button.setAttribute('aria-label', button.title);
    button.firstElementChild.className = running
        ? 'fa-solid fa-spinner fa-spin fa-fw'
        : 'fa-solid fa-cloud-arrow-down fa-fw';
    const notice = document.querySelector(`.${UPDATE_NOTICE_CLASS}`);
    if (notice) notice.textContent = running ? '(更新中…)' : AVAILABLE_NOTICE;
}

function showUpdateDialog(button) {
    const existing = document.querySelector('.lwb-update-dialog');
    if (existing) {
        existing.showModal();
        return;
    }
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
        <footer>
            <div id="lwb-update-status" role="status" tabindex="-1"></div>
            <progress aria-labelledby="lwb-update-status" hidden></progress>
            <button type="button" value="later">稍后再说</button>
            <button type="button" value="install"><i class="fa-solid fa-cloud-arrow-down"></i> 立即更新</button>
        </footer>`;
    const close = dialog.querySelector('header button');
    const later = dialog.querySelector('button[value="later"]');
    const install = dialog.querySelector('button[value="install"]');
    const status = dialog.querySelector('[role="status"]');
    const progress = dialog.querySelector('progress');
    dialog.querySelector('header span').textContent = `当前版本 ${manifest.version}`;
    close.addEventListener('click', () => dialog.close());
    later.addEventListener('click', () => dialog.close());
    install.addEventListener('click', () => observeBackgroundTask(runUpdate(), { operation: '更新小白X' }));
    document.body.append(dialog);
    dialog.showModal();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    observeBackgroundTask(loadReleaseNotes(dialog, controller.signal), { operation: '读取更新说明' });
    dialog.addEventListener('close', removeIfIdle);

    function removeIfIdle() {
        if (dialog.open || !progress.hidden) return;
        clearTimeout(timeout);
        controller.abort();
        dialog.remove();
    }

    async function runUpdate() {
        if (!progress.hidden) return;
        setUpdateEntry(button, true);
        install.hidden = true;
        later.hidden = true;
        status.textContent = '正在更新小白X，完成后将自动刷新页面…';
        progress.hidden = false;
        close.title = '关闭后仍会继续更新';
        status.focus();
        const result = await updateService.install(availableUpdate.currentCommitHash);
        progress.hidden = true;
        removeIfIdle();
        close.removeAttribute('title');
        later.textContent = '关闭';
        if (result.status === PLUGIN_UPDATE_STATUS.FAILED) {
            setUpdateEntry(button, false);
            if (result.errorText) console.warn('[LittleWhiteBox] 更新失败', result.errorText);
            const message = `小白X 更新失败：${result.message}`;
            if (!dialog.open) {
                toastr.error(message);
                return;
            }
            status.textContent = message;
            later.hidden = false;
            install.textContent = '重新尝试';
            install.hidden = false;
            install.focus();
            return;
        }
        hideUpdateNotice();
        const updated = result.status === PLUGIN_UPDATE_STATUS.UPDATED;
        const message = updated ? '小白X 更新成功，即将自动刷新页面…' : '小白X 已是最新版本';
        if (dialog.open) status.textContent = message;
        else toastr.success(message);
        if (updated) {
            setTimeout(() => window.location.reload(), RELOAD_DELAY_MS);
        } else {
            later.hidden = false;
        }
    }
}

function createUpdateButton() {
    const button = document.createElement('button');
    button.id = UPDATE_BUTTON_ID;
    button.type = 'button';
    button.className = 'menu_button interactable has-update';
    button.appendChild(document.createElement('i'));
    setUpdateEntry(button, false);
    button.addEventListener('click', () => showUpdateDialog(button));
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
        notice.textContent = AVAILABLE_NOTICE;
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
