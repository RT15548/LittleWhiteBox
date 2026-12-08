// 选段生图：在 AI 消息里选中一段文字，浮出按钮，把该段交给场景规划器扩写后定点出图。
// 本文件只负责捕获选区与展示状态；生图链路完全复用各 provider 的聊天槽位管线。

const BUTTON_ID = 'xb-selection-image-btn';
const MIN_SELECTION_LENGTH = 8;
const BUSY_TIMEOUT_MS = 10 * 60 * 1000;

let initialized = false;
let busyUntil = 0;
// 按钮点击时浏览器会先清空文字选区，触发目标必须在选区阶段缓存
let pendingTarget = null;
let selectionTimer = 0;

function ensureStyle() {
    if (document.getElementById(`${BUTTON_ID}-style`)) return;
    const style = document.createElement('style');
    style.id = `${BUTTON_ID}-style`;
    style.textContent = `
#${BUTTON_ID} {
    position: absolute; z-index: 99999; display: none;
    align-items: center; gap: 6px;
    padding: 5px 10px; border: 1px solid var(--SmartThemeBorderColor, #444);
    border-radius: 8px; cursor: pointer; font-size: 12px; white-space: nowrap;
    background: var(--SmartThemeBlurTintColor, #2a2a2a);
    color: var(--SmartThemeBodyColor, #ddd);
    box-shadow: 0 2px 10px rgba(0,0,0,.35);
}
#${BUTTON_ID}:hover { filter: brightness(1.2); }
#${BUTTON_ID}.busy { cursor: wait; opacity: .75; pointer-events: none; }
`;
    document.head.appendChild(style);
}

function getButton() {
    return document.getElementById(BUTTON_ID);
}

function isEditableTarget(node) {
    return !!(node instanceof Element && node.closest('textarea, input, [contenteditable="true"]'));
}

// 只在 AI 消息正文里响应；编辑器、输入框、用户楼层一律忽略
function resolveSelectionTarget(selection) {
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    const host = range.commonAncestorContainer instanceof Element
        ? range.commonAncestorContainer
        : range.commonAncestorContainer?.parentElement;
    const mesText = host?.closest?.('.mes_text');
    const mes = mesText?.closest?.('.mes');
    if (!mesText || !mes) return null;
    const text = String(selection.toString() || '').trim();
    if (text.length < MIN_SELECTION_LENGTH) return null;
    const mesid = Number(mes.getAttribute('mesid'));
    if (!Number.isFinite(mesid) || mesid < 0) return null;
    const message = window.SillyTavern?.getContext?.().chat?.[mesid];
    if (!message || message.is_user || message.is_system) return null;
    return { mesid, text, range };
}

function placeButton(target) {
    const button = getButton();
    if (!button) return;
    const rect = target.range.getBoundingClientRect();
    const left = Math.max(8, Math.min(rect.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - button.offsetWidth - 8));
    const top = rect.top + window.scrollY - button.offsetHeight - 8;
    button.style.left = `${left}px`;
    button.style.top = `${Math.max(8, top)}px`;
    button.style.display = 'flex';
}

function hideButton() {
    const button = getButton();
    if (button) button.style.display = 'none';
}

function setBusy(button, busy) {
    if (!button) return;
    button.classList.toggle('busy', busy);
    button.innerHTML = busy
        ? '<i class="fa-solid fa-spinner fa-spin"></i> 规划中…'
        : '<i class="fa-solid fa-image"></i> 生成本段配图';
}

async function triggerGeneration(target) {
    const facade = window.xiaobaixDraw;
    if (!facade?.getStatus?.().ready) {
        window.toastr?.warning('请先开启小白X画图模块并选择画图后端');
        return;
    }
    if (typeof facade.generateSelectionImage !== 'function') {
        window.toastr?.warning('当前画图后端暂不支持选段生图');
        return;
    }
    const button = getButton();
    setBusy(button, true);
    busyUntil = Date.now() + BUSY_TIMEOUT_MS;
    try {
        const result = await facade.generateSelectionImage({ messageId: target.mesid, selectionText: target.text });
        const ok = Number(result?.success) > 0;
        if (ok) window.toastr?.success(`选段配图完成（${result.success}/${result.total}）`);
        else window.toastr?.error('选段配图未生成任何图片');
    } catch (error) {
        if (error?.name !== 'AbortError' && error?.name !== 'StoppingException') {
            console.error('[SelectionImage] 选段生图失败:', error);
            window.toastr?.error(error?.message || '选段生图失败');
        }
    } finally {
        busyUntil = 0;
        setBusy(button, false);
        hideButton();
    }
}

function handleMouseUp(event) {
    if (busyUntil && Date.now() < busyUntil) return;
    if (event.target instanceof Element && event.target.closest(`#${BUTTON_ID}`)) return;
    if (isEditableTarget(event.target)) { hideButton(); return; }
    const target = resolveSelectionTarget(window.getSelection());
    if (!target) { hideButton(); return; }
    ensureStyle();
    const button = getButton();
    if (!button) return;
    if (button.style.display === 'flex' && button.classList.contains('busy')) return;
    pendingTarget = target;
    placeButton(target);
}

// iOS/iPadOS 触屏选词只触发 selectionchange/touchend，不会触发 mouseup，需在此兜底
function handleSelectionChange() {
    clearTimeout(selectionTimer);
    selectionTimer = window.setTimeout(() => {
        if (busyUntil && Date.now() < busyUntil) return;
        const target = resolveSelectionTarget(window.getSelection());
        if (!target) { hideButton(); return; }
        ensureStyle();
        const button = getButton();
        if (!button || button.classList.contains('busy')) return;
        pendingTarget = target;
        placeButton(target);
    }, 200);
}

function ensureButton() {
    if (getButton()) return;
    ensureStyle();
    const button = document.createElement('div');
    button.id = BUTTON_ID;
    button.innerHTML = '<i class="fa-solid fa-image"></i> 生成本段配图';
    // mousedown 阻止默认，避免浏览器点击时清空文字选区
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', async (event) => {
        event.stopPropagation();
        const target = pendingTarget || resolveSelectionTarget(window.getSelection());
        pendingTarget = null;
        if (!target || button.classList.contains('busy')) { hideButton(); return; }
        await triggerGeneration(target);
    });
    document.body.appendChild(button);
    document.addEventListener('scroll', hideButton, true);
    window.addEventListener('resize', hideButton);
}

export function initSelectionImage() {
    if (initialized) return;
    initialized = true;
    ensureButton();
    document.addEventListener('mouseup', handleMouseUp);
    document.addEventListener('selectionchange', handleSelectionChange);
    document.addEventListener('touchend', handleSelectionChange);
}

export function cleanupSelectionImage() {
    if (!initialized) return;
    initialized = false;
    busyUntil = 0;
    pendingTarget = null;
    clearTimeout(selectionTimer);
    document.removeEventListener('mouseup', handleMouseUp);
    document.removeEventListener('selectionchange', handleSelectionChange);
    document.removeEventListener('touchend', handleSelectionChange);
    document.removeEventListener('scroll', hideButton, true);
    window.removeEventListener('resize', hideButton);
    getButton()?.remove();
    document.getElementById(`${BUTTON_ID}-style`)?.remove();
}
