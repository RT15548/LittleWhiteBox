import { renderComposerActions } from './composer.js';
import { ACTIVITY_COPY as C } from './activity-copy.js';
import { renderApiSummary } from './api-entry.js';
import { updateChromeIcon } from './chrome-icons.js';
import { COMPOSER_COPY } from './composer-copy.js';
import { ASSISTANT_NARROW_QUERY, isAssistantMobileDevice } from '../../shared/window-layout.js';

function appendSvgPath(svg, d) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d);
    svg.append(path);
}

function createSaveIcon(status = 'idle') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    if (status === 'saving') {
        const spinner = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        spinner.setAttribute('class', 'xb-assistant-save-spinner');
        spinner.setAttribute('d', 'M12 3a9 9 0 1 1-8.2 5.3');
        svg.append(spinner);
        return svg;
    }
    if (status === 'success') {
        appendSvgPath(svg, 'M20 6 9 17l-5-5');
        return svg;
    }
    if (status === 'error') {
        appendSvgPath(svg, 'M18 6 6 18');
        appendSvgPath(svg, 'M6 6l12 12');
        return svg;
    }
    appendSvgPath(svg, 'M5 21h14a1 1 0 0 0 1-1V7.5L16.5 4H5a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1Z');
    appendSvgPath(svg, 'M8 21v-7h8v7');
    appendSvgPath(svg, 'M8 4v5h7');
    return svg;
}

export function resolveWorkspaceWidth(mainBody, requestedWidth) {
    const numericWidth = Number(requestedWidth);
    const desiredWidth = Number.isFinite(numericWidth) ? Math.round(numericWidth) : 520;
    const minWorkspaceWidth = 360;
    const minConversationWidth = 336;

    if (!mainBody) {
        return Math.max(minWorkspaceWidth, Math.min(960, desiredWidth));
    }

    const maxWorkspaceWidth = Math.max(0, Math.round(mainBody.clientWidth - minConversationWidth));
    return Math.min(maxWorkspaceWidth, Math.max(minWorkspaceWidth, desiredWidth));
}

export function renderAppChrome(root, state, options = {}) {
    if (!root) return;

    const {
        maxImageAttachments = 3,
        getWorkspaceSummary = () => ({ fileCount: 0, modifiedFileCount: 0 }),
        renderAttachmentGallery = () => {},
        renderWorkspace = () => {},
        apiSummary,
        onRemoveDraftAttachment = () => {},
    } = options;

    const sendButton = root.querySelector('#xb-assistant-send');
    sendButton.disabled = !!state.isClearingConversation || !!state.isClosingAssistant || (!state.isBusy && state.configSave.status === 'saving');
    sendButton.classList.toggle('is-busy', state.isBusy);
    updateChromeIcon(sendButton, state.isBusy ? 'stop' : 'send');
    renderComposerActions(root, state);
    const sendLabel = state.isBusy ? COMPOSER_COPY.stop : COMPOSER_COPY.send;
    sendButton.title = sendLabel;
    sendButton.setAttribute('aria-label', sendLabel);

    const composeMenuToggle = root.querySelector('#xb-assistant-compose-menu-toggle');
    const composeMenu = root.querySelector('#xb-assistant-compose-menu');
    if (state.isBusy && state.composeMenuOpen) {
        state.composeMenuOpen = false;
    }
    composeMenuToggle.disabled = state.isBusy;
    composeMenuToggle.setAttribute('aria-expanded', state.composeMenuOpen ? 'true' : 'false');
    composeMenu.toggleAttribute('hidden', !state.composeMenuOpen);

    const addImageButton = root.querySelector('#xb-assistant-add-image');
    addImageButton.disabled = state.isBusy || state.draftAttachments.length >= maxImageAttachments;
    const addImageLabel = addImageButton.querySelector('.xb-assistant-compose-menu-label');
    addImageLabel.textContent = state.draftAttachments.length
        ? `发送图片（${state.draftAttachments.length}/${maxImageAttachments}）`
        : '发送图片';

    const localSourceSummary = getWorkspaceSummary();
    const addLocalFilesButton = root.querySelector('#xb-assistant-add-local-files');
    addLocalFilesButton.disabled = state.isBusy;
    const addLocalFilesLabel = addLocalFilesButton.querySelector('.xb-assistant-compose-menu-label');
    addLocalFilesLabel.textContent = localSourceSummary.fileCount
        ? `选择文件（${localSourceSummary.fileCount}）`
        : '选择文件';

    const addLocalDirectoryButton = root.querySelector('#xb-assistant-add-local-directory');
    const directoryInput = root.querySelector('#xb-assistant-local-directory-input');
    const supportsDirectoryImport = directoryInput && 'webkitdirectory' in directoryInput;
    addLocalDirectoryButton.disabled = state.isBusy || !supportsDirectoryImport;
    addLocalDirectoryButton.hidden = !supportsDirectoryImport;
    addLocalDirectoryButton.title = supportsDirectoryImport ? '导入本地文件夹源码' : '当前环境不支持文件夹导入';

    const clearButton = root.querySelector('#xb-assistant-clear');
    clearButton.disabled = state.isBusy || state.isPreparingRun || state.isClearingConversation || (!state.messages.length && !state.compactions?.length);

    renderApiSummary(root, apiSummary);

    const deletePresetButton = root.querySelector('#xb-assistant-delete-preset');
    deletePresetButton.disabled = state.isBusy || (state.config?.presetNames || []).length <= 1;

    const saveButton = root.querySelector('#xb-assistant-save');
    const saveState = state.configSave.status;
    saveButton.classList.add('xb-assistant-save-button');
    saveButton.classList.toggle('is-saving', saveState === 'saving');
    saveButton.classList.toggle('is-success', saveState === 'success');
    saveButton.classList.toggle('is-error', saveState === 'error');
    saveButton.disabled = state.isBusy || saveState === 'saving';
    const normalizedSaveIconState = ['saving', 'success', 'error'].includes(saveState) ? saveState : 'idle';
    if (saveButton.dataset.iconState !== normalizedSaveIconState) {
        saveButton.replaceChildren(createSaveIcon(normalizedSaveIconState));
        saveButton.dataset.iconState = normalizedSaveIconState;
    }
    if (saveState === 'saving') {
        saveButton.title = '正在保存配置';
        saveButton.setAttribute('aria-label', '正在保存配置');
    } else if (saveState === 'success') {
        saveButton.title = '配置已保存';
        saveButton.setAttribute('aria-label', '配置已保存');
    } else if (saveState === 'error') {
        saveButton.title = state.configSave.error || '保存失败';
        saveButton.setAttribute('aria-label', state.configSave.error || '保存失败');
    } else {
        saveButton.title = '保存配置';
        saveButton.setAttribute('aria-label', '保存配置');
    }

    const pullButton = root.querySelector('#xb-assistant-pull-models');
    pullButton.disabled = state.isBusy;

    const toast = root.querySelector('#xb-assistant-toast');
    toast.textContent = state.toast || '';
    toast.classList.toggle('visible', !!state.toast);

    applySidebarLayout(root, state);
    root.querySelector('#xb-assistant-sidebar-toggle').classList.toggle('has-changes', localSourceSummary.modifiedFileCount > 0);

    const draftGallery = root.querySelector('#xb-assistant-draft-gallery');
    renderAttachmentGallery(draftGallery, state.draftAttachments, {
        onRemove: (index) => {
            const hadFocus = draftGallery.contains(root.ownerDocument.activeElement);
            onRemoveDraftAttachment(index);
            if (hadFocus) {
                const buttons = draftGallery.querySelectorAll('.xb-assistant-attachment-remove');
                (buttons[Math.min(index, buttons.length - 1)] ?? composeMenuToggle).focus();
            }
        },
    });


    const importProgress = root.querySelector('#xb-assistant-import-progress');
    const importState = state.localImportProgress || {};
    if (importProgress) {
        importProgress.toggleAttribute('hidden', !importState.active);
        if (importState.active) {
            importProgress.replaceChildren();

            const header = document.createElement('div');
            header.className = 'xb-assistant-import-progress-header';

            const title = document.createElement('strong');
            title.className = 'xb-assistant-import-progress-title';
            title.textContent = importState.label || '正在导入';
            header.appendChild(title);

            const percent = document.createElement('span');
            percent.className = 'xb-assistant-import-progress-percent';
            percent.textContent = `${Math.max(0, Math.min(100, Math.round(Number(importState.percent) || 0)))}%`;
            header.appendChild(percent);

            importProgress.appendChild(header);

            if (importState.detail) {
                const detail = document.createElement('div');
                detail.className = 'xb-assistant-import-progress-detail';
                detail.textContent = importState.detail;
                importProgress.appendChild(detail);
            }

            const bar = document.createElement('div');
            bar.className = 'xb-assistant-import-progress-bar';
            const fill = document.createElement('div');
            fill.className = 'xb-assistant-import-progress-fill';
            fill.style.width = `${Math.max(0, Math.min(100, Math.round(Number(importState.percent) || 0)))}%`;
            bar.appendChild(fill);
            importProgress.appendChild(bar);
        } else {
            importProgress.replaceChildren();
        }
    }

    renderWorkspace({ disabled: state.isBusy || state.isClosingAssistant });
    applyWorkspaceLayout(root, state);

    const toggleKey = root.querySelector('#xb-assistant-toggle-key');
    const apiKeyInput = root.querySelector('#xb-assistant-api-key');
    toggleKey.textContent = apiKeyInput.type === 'password' ? '显示' : '隐藏';
}

export function applySidebarLayout(root, state) {
    const narrow = window.matchMedia(ASSISTANT_NARROW_QUERY).matches;
    const collapsed = narrow || isAssistantMobileDevice()
        ? state.sidebarCollapsed || state.isWorkspaceOpen : state.desktopSidebarCollapsed;
    root.querySelector('.xb-assistant-shell').classList.toggle('sidebar-collapsed', collapsed);
    root.querySelector('.xb-assistant-sidebar').classList.toggle('is-collapsed', collapsed);
    root.querySelector('#xb-assistant-mobile-backdrop').hidden = !narrow || collapsed;
    const toggle = root.querySelector('#xb-assistant-sidebar-toggle');
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.title = C.sidebarToggle(collapsed);
    toggle.setAttribute('aria-label', toggle.title);
}

// The viewer column exists only while a file is open (isWorkspaceOpen).
export function applyWorkspaceLayout(root, state) {
    const workspaceShell = root.querySelector('#xb-assistant-workspace');
    const workspaceBackdrop = root.querySelector('#xb-assistant-workspace-backdrop');
    const mainBody = root.querySelector('.xb-assistant-main-body');
    if (!workspaceShell || !mainBody) return;
    const isMobile = window.matchMedia(ASSISTANT_NARROW_QUERY).matches;
    const open = !!state.isWorkspaceOpen;
    const workspaceWidth = resolveWorkspaceWidth(mainBody, state.workspaceWidth);
    mainBody.classList.toggle('workspace-open', open);
    mainBody.style.setProperty('--xb-assistant-workspace-width', `${workspaceWidth}px`);
    workspaceShell.classList.toggle('is-open', open);
    workspaceShell.setAttribute('aria-hidden', open ? 'false' : 'true');
    workspaceShell.toggleAttribute('inert', !open);
    workspaceShell.style.setProperty('--xb-assistant-workspace-width', `${workspaceWidth}px`);
    workspaceBackdrop?.classList.toggle('is-open', open && isMobile);
    workspaceBackdrop?.toggleAttribute('hidden', !(open && isMobile));
}
