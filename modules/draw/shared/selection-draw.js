import { getContext } from '../../../../../../extensions.js';
import { extensionFolderPath } from '../../../core/constants.js';
import { observeBackgroundTask } from '../../../shared/common/async-errors.js';
import { DRAW_LAYERS, ensureDrawVisuals, createDrawIcon } from './draw-visuals.js';
import { drawNotify } from './draw-toast.js';
import { isMessageBeingEdited } from './draw-common.js';
import { locateSelectionInSource } from './selection-locate.js';

const STYLE_LINK_ID = 'xb-selection-draw-css';
const BAR_ID = 'xb-selection-draw-bar';
const VIEWPORT_MARGIN = 10;
const SELECTION_GAP = 8;
const TOUCH_DEBOUNCE_MS = 220;
const TOUCH_HANDLE_PADDING_Y = 46;
const TOUCH_HANDLE_PADDING_X = 12;
const CONTEXT_ANCHOR_CHARS = 48;

let active = false;
let controller = null;

function ensureSelectionDrawStyles(doc = document) {
    ensureDrawVisuals(doc);
    if (doc.getElementById(STYLE_LINK_ID)) return;
    const link = doc.createElement('link');
    link.id = STYLE_LINK_ID;
    link.rel = 'stylesheet';
    link.href = `/${encodeURI(extensionFolderPath)}/modules/draw/shared/selection-draw.css`;
    doc.head?.appendChild(link);
}

function isCoarsePointer() {
    try {
        return window.matchMedia?.('(pointer: coarse)')?.matches === true;
    } catch {
        return false;
    }
}

function closestElement(node) {
    if (!node) return null;
    return node.nodeType === 1 ? node : node.parentElement;
}

function isInsideIgnoredArea(node) {
    const el = closestElement(node);
    if (!el) return true;
    return Boolean(
        el.closest(`#${BAR_ID}, .xb-nd-img, .edit_textarea, textarea, input, select, button, [contenteditable="true"]`),
    );
}

function getSelectionDirection(selection) {
    if (!selection || !selection.anchorNode || !selection.focusNode) return 'forward';
    if (selection.anchorNode === selection.focusNode) {
        return selection.anchorOffset <= selection.focusOffset ? 'forward' : 'backward';
    }
    const position = selection.anchorNode.compareDocumentPosition(selection.focusNode);
    return (position & Node.DOCUMENT_POSITION_PRECEDING) !== 0 ? 'backward' : 'forward';
}

function extractLocalContext(mesTextEl, range) {
    try {
        const beforeRange = document.createRange();
        beforeRange.selectNodeContents(mesTextEl);
        beforeRange.setEnd(range.startContainer, range.startOffset);
        const beforeFull = beforeRange.toString();

        const afterRange = document.createRange();
        afterRange.selectNodeContents(mesTextEl);
        afterRange.setStart(range.endContainer, range.endOffset);
        const afterFull = afterRange.toString();

        return {
            contextBefore: beforeFull.slice(-CONTEXT_ANCHOR_CHARS),
            contextAfter: afterFull.slice(0, CONTEXT_ANCHOR_CHARS),
        };
    } catch {
        return { contextBefore: '', contextAfter: '' };
    }
}

function readValidSelection() {
    const selection = window.getSelection?.();
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;

    const text = selection.toString().replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
    if (text.length < 2) return null;

    const range = selection.getRangeAt(0);
    if (isInsideIgnoredArea(range.startContainer) || isInsideIgnoredArea(range.endContainer)) {
        return null;
    }

    const startMesText = closestElement(range.startContainer)?.closest('.mes_text');
    const endMesText = closestElement(range.endContainer)?.closest('.mes_text');
    if (!startMesText || startMesText !== endMesText) return null;

    const mesEl = startMesText.closest('.mes');
    if (!mesEl || mesEl.getAttribute('is_user') === 'true') return null;

    const messageId = Number(mesEl.getAttribute('mesid'));
    if (!Number.isInteger(messageId) || messageId < 0) return null;
    if (isMessageBeingEdited(messageId)) return null;

    const { contextBefore, contextAfter } = extractLocalContext(startMesText, range);
    return {
        messageId,
        mesTextEl: startMesText,
        range: range.cloneRange(),
        text,
        contextBefore,
        contextAfter,
        direction: getSelectionDirection(selection),
    };
}

function rectOverlapArea(a, b) {
    const xOverlap = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
    const yOverlap = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
    return xOverlap * yOverlap;
}

function getViewportBounds() {
    const vv = window.visualViewport;
    if (vv) {
        return {
            left: vv.offsetLeft,
            top: vv.offsetTop,
            width: vv.width,
            height: vv.height,
            right: vv.offsetLeft + vv.width,
            bottom: vv.offsetTop + vv.height,
        };
    }
    return {
        left: 0,
        top: 0,
        width: window.innerWidth,
        height: window.innerHeight,
        right: window.innerWidth,
        bottom: window.innerHeight,
    };
}

function getDesktopTargetRect(range, direction) {
    const rects = Array.from(range.getClientRects()).filter(r => r.width > 0 || r.height > 0);
    if (rects.length === 0) return range.getBoundingClientRect();
    return direction === 'backward' ? rects[0] : rects[rects.length - 1];
}

function isRectVisibleInChat(rect) {
    const chatEl = document.getElementById('chat');
    if (!chatEl) return true;
    const chatRect = chatEl.getBoundingClientRect();
    return rect.bottom > chatRect.top + 4 && rect.top < chatRect.bottom - 4;
}

function computeDesktopPosition(range, direction, barWidth, barHeight) {
    const targetRect = getDesktopTargetRect(range, direction);
    if (!targetRect || (targetRect.width === 0 && targetRect.height === 0)) return null;
    if (!isRectVisibleInChat(targetRect)) return null;

    const vp = getViewportBounds();
    const centerX = targetRect.left + targetRect.width / 2;
    const left = Math.min(
        Math.max(vp.left + VIEWPORT_MARGIN, centerX - barWidth / 2),
        Math.max(vp.left + VIEWPORT_MARGIN, vp.right - barWidth - VIEWPORT_MARGIN),
    );

    const aboveTop = targetRect.top - barHeight - SELECTION_GAP;
    const belowTop = targetRect.bottom + SELECTION_GAP;
    let top = aboveTop;
    if (aboveTop < vp.top + VIEWPORT_MARGIN && belowTop + barHeight <= vp.bottom - VIEWPORT_MARGIN) {
        top = belowTop;
    } else {
        top = Math.min(
            Math.max(vp.top + VIEWPORT_MARGIN, aboveTop),
            Math.max(vp.top + VIEWPORT_MARGIN, vp.bottom - barHeight - VIEWPORT_MARGIN),
        );
    }

    return { left: Math.round(left), top: Math.round(top) };
}

function collectTouchObstacles(range) {
    const obstacles = [];
    const selRect = range.getBoundingClientRect();
    if (selRect && (selRect.width > 0 || selRect.height > 0)) {
        obstacles.push({
            left: selRect.left - TOUCH_HANDLE_PADDING_X,
            top: selRect.top - TOUCH_HANDLE_PADDING_Y,
            right: selRect.right + TOUCH_HANDLE_PADDING_X,
            bottom: selRect.bottom + TOUCH_HANDLE_PADDING_Y,
        });
    }
    const floatingBall = document.getElementById('nd-floating-global');
    if (floatingBall) {
        const ballRect = floatingBall.getBoundingClientRect();
        if (ballRect.width > 0 && ballRect.height > 0) {
            obstacles.push({
                left: ballRect.left - 8,
                top: ballRect.top - 8,
                right: ballRect.right + 8,
                bottom: ballRect.bottom + 8,
            });
        }
    }
    return obstacles;
}

function computeTouchPosition(range, barWidth, barHeight) {
    const vp = getViewportBounds();
    let bottomLimit = vp.bottom - VIEWPORT_MARGIN;
    const sendForm = document.getElementById('send_form');
    if (sendForm) {
        const formRect = sendForm.getBoundingClientRect();
        if (formRect.height > 0 && formRect.top > vp.top + 80 && formRect.top < vp.bottom) {
            bottomLimit = Math.min(bottomLimit, formRect.top - VIEWPORT_MARGIN);
        }
    }

    const topLimit = vp.top + VIEWPORT_MARGIN + 44;
    const rightX = Math.max(vp.left + VIEWPORT_MARGIN, vp.right - barWidth - VIEWPORT_MARGIN);
    const leftX = vp.left + VIEWPORT_MARGIN;
    const bottomY = Math.max(topLimit, bottomLimit - barHeight);
    const topY = topLimit;

    const candidates = [
        { left: rightX, top: bottomY },
        { left: leftX, top: bottomY },
        { left: rightX, top: topY },
        { left: leftX, top: topY },
    ];
    const obstacles = collectTouchObstacles(range);

    let best = candidates[0];
    let bestOverlap = Infinity;
    for (const candidate of candidates) {
        const box = {
            left: candidate.left,
            top: candidate.top,
            right: candidate.left + barWidth,
            bottom: candidate.top + barHeight,
        };
        const overlap = obstacles.reduce((sum, obstacle) => sum + rectOverlapArea(box, obstacle), 0);
        if (overlap < bestOverlap) {
            best = candidate;
            bestOverlap = overlap;
            if (overlap === 0) break;
        }
    }

    return { left: Math.round(best.left), top: Math.round(best.top) };
}

function buildCapsuleElement({ onDraw, onTag, onClose }) {
    const bar = document.createElement('div');
    bar.id = BAR_ID;
    bar.className = 'xb-sel-draw-bar';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', '划词补图');
    bar.style.zIndex = String(DRAW_LAYERS.floating);

    const preventClear = event => {
        event.preventDefault();
        event.stopPropagation();
    };

    const drawBtn = document.createElement('button');
    drawBtn.type = 'button';
    drawBtn.className = 'xb-sel-draw-btn xb-sel-draw-btn-primary';
    drawBtn.title = '针对选中段落生成插图';
    drawBtn.append(createDrawIcon('palette'), document.createTextNode('补图'));
    drawBtn.addEventListener('pointerdown', preventClear);
    drawBtn.addEventListener('mousedown', preventClear);
    drawBtn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        onDraw();
    });

    const sep1 = document.createElement('span');
    sep1.className = 'xb-sel-draw-sep';

    const tagBtn = document.createElement('button');
    tagBtn.type = 'button';
    tagBtn.className = 'xb-sel-draw-btn';
    tagBtn.title = '仅针对选中段落生成 TAG 槽位，不立即出图';
    tagBtn.textContent = 'TAG';
    tagBtn.addEventListener('pointerdown', preventClear);
    tagBtn.addEventListener('mousedown', preventClear);
    tagBtn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        onTag();
    });

    const sep2 = document.createElement('span');
    sep2.className = 'xb-sel-draw-sep';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'xb-sel-draw-btn xb-sel-draw-btn-close';
    closeBtn.title = '关闭';
    closeBtn.setAttribute('aria-label', '关闭划词补图浮条');
    closeBtn.append(createDrawIcon('xmark'));
    closeBtn.addEventListener('pointerdown', preventClear);
    closeBtn.addEventListener('mousedown', preventClear);
    closeBtn.addEventListener('click', event => {
        event.preventDefault();
        event.stopPropagation();
        onClose();
    });

    bar.append(drawBtn, sep1, tagBtn, sep2, closeBtn);
    return bar;
}

export function isSelectionDrawActive() {
    return active;
}

export function cleanupSelectionDraw() {
    if (!controller) {
        active = false;
        return;
    }
    controller.destroy();
    controller = null;
    active = false;
}

function clearWindowSelection() {
    const selection = window.getSelection?.();
    if (!selection || selection.rangeCount === 0) return;
    selection.removeAllRanges();
}

export function initSelectionDraw({ isEnabled, runSelectionDraw }) {
    cleanupSelectionDraw();
    if (typeof document === 'undefined' || typeof window === 'undefined') return false;

    ensureSelectionDrawStyles(document);

    const inFlightMessages = new Set();
    let currentSelection = null;
    let debounceTimer = null;
    let rafId = 0;

    const clearPendingTimers = () => {
        if (debounceTimer !== null) {
            window.clearTimeout(debounceTimer);
            debounceTimer = null;
        }
        if (rafId) {
            window.cancelAnimationFrame(rafId);
            rafId = 0;
        }
    };

    const hideBar = () => {
        currentSelection = null;
        bar.classList.remove('is-visible');
    };

    const triggerSelectionAction = async (manual) => {
        const snapshot = currentSelection;
        hideBar();
        clearWindowSelection();
        if (!snapshot) return;
        if (typeof isEnabled === 'function' && !isEnabled()) return;

        const { messageId, text, contextBefore, contextAfter } = snapshot;
        if (inFlightMessages.has(messageId)) {
            drawNotify.warning('当前楼层已有划词补图任务正在执行');
            return;
        }

        const ctx = getContext();
        const message = ctx?.chat?.[messageId];
        if (!message || message.is_user) {
            drawNotify.warning('未找到对应的 AI 消息楼层');
            return;
        }

        const located = locateSelectionInSource(
            message.mes,
            text,
            contextBefore,
            contextAfter,
            { maxImages: 1, manual },
        );
        if (!located) {
            drawNotify.warning('未能将选中文字精确定位到消息原文，请尝试调整划选范围');
            return;
        }

        inFlightMessages.add(messageId);
        try {
            await runSelectionDraw({ messageId, selection: located });
        } catch (error) {
            if (!error?.drawTaskReported && error?.type !== 'aborted' && error?.name !== 'AbortError') {
                console.error('[SelectionDraw] 划词补图失败:', error);
                drawNotify.error(error?.message || '划词补图失败');
            }
        } finally {
            inFlightMessages.delete(messageId);
        }
    };

    const bar = buildCapsuleElement({
        onDraw: () => {
            observeBackgroundTask(triggerSelectionAction(false), { source: import.meta.url, operation: 'selectionDraw' });
        },
        onTag: () => {
            observeBackgroundTask(triggerSelectionAction(true), { source: import.meta.url, operation: 'selectionDrawTag' });
        },
        onClose: () => {
            hideBar();
            clearWindowSelection();
        },
    });
    document.body.appendChild(bar);

    const positionBar = () => {
        if (!active || (typeof isEnabled === 'function' && !isEnabled())) {
            hideBar();
            return;
        }
        const info = readValidSelection();
        if (!info) {
            hideBar();
            return;
        }

        currentSelection = info;
        const touch = isCoarsePointer();
        bar.classList.toggle('is-touch', touch);

        // Measure intrinsic dimensions before placing.
        const rect = bar.getBoundingClientRect();
        const barWidth = rect.width || (touch ? 154 : 142);
        const barHeight = rect.height || (touch ? 32 : 30);

        const pos = touch
            ? computeTouchPosition(info.range, barWidth, barHeight)
            : computeDesktopPosition(info.range, info.direction, barWidth, barHeight);
        if (!pos) {
            hideBar();
            return;
        }

        bar.style.left = `${pos.left}px`;
        bar.style.top = `${pos.top}px`;
        bar.classList.add('is-visible');
    };

    const schedulePosition = (delayMs = 0) => {
        clearPendingTimers();
        if (delayMs > 0) {
            debounceTimer = window.setTimeout(() => {
                debounceTimer = null;
                positionBar();
            }, delayMs);
            return;
        }
        rafId = window.requestAnimationFrame(() => {
            rafId = 0;
            positionBar();
        });
    };

    const onPointerUp = event => {
        if (event.target instanceof Node && bar.contains(event.target)) return;
        schedulePosition(isCoarsePointer() ? TOUCH_DEBOUNCE_MS : 0);
    };

    const onKeyUp = event => {
        if (event.key === 'Escape') {
            hideBar();
            return;
        }
        if (event.shiftKey || event.key.startsWith('Arrow')) {
            schedulePosition(0);
        }
    };

    const onSelectionChange = () => {
        const selection = window.getSelection?.();
        if (!selection || selection.isCollapsed) {
            hideBar();
            return;
        }
        if (isCoarsePointer()) {
            schedulePosition(TOUCH_DEBOUNCE_MS);
        }
    };

    const onPointerDownOutside = event => {
        if (event.target instanceof Node && bar.contains(event.target)) return;
        if (!isCoarsePointer()) hideBar();
    };

    const onViewportChange = () => {
        if (!currentSelection) return;
        schedulePosition(0);
    };

    const chatEl = document.getElementById('chat');
    document.addEventListener('mouseup', onPointerUp, true);
    document.addEventListener('touchend', onPointerUp, true);
    document.addEventListener('keyup', onKeyUp, true);
    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('mousedown', onPointerDownOutside, true);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    chatEl?.addEventListener('scroll', onViewportChange, { passive: true });
    window.visualViewport?.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('scroll', onViewportChange);

    controller = {
        destroy() {
            clearPendingTimers();
            document.removeEventListener('mouseup', onPointerUp, true);
            document.removeEventListener('touchend', onPointerUp, true);
            document.removeEventListener('keyup', onKeyUp, true);
            document.removeEventListener('selectionchange', onSelectionChange);
            document.removeEventListener('mousedown', onPointerDownOutside, true);
            window.removeEventListener('resize', onViewportChange);
            window.removeEventListener('scroll', onViewportChange, true);
            chatEl?.removeEventListener('scroll', onViewportChange);
            window.visualViewport?.removeEventListener('resize', onViewportChange);
            window.visualViewport?.removeEventListener('scroll', onViewportChange);
            inFlightMessages.clear();
            currentSelection = null;
            bar.remove();
        },
    };
    active = true;
    return true;
}
