import { getSafeViewportStyles, observeViewport } from '../../shared/common/viewport.js';
import { observeBackgroundTask } from '../../shared/common/async-errors.js';
import { MASCOT_MARK_URL } from '../xiaobai-os/brand/mascot/assets.js';
import { updateChromeIcon } from './app-src/ui/chrome-icons.js';
import { ASSISTANT_ACTION_ICON_SIZE, ASSISTANT_HEADER_HEIGHT, ASSISTANT_WINDOW_CONTROLS_WIDTH, ASSISTANT_WINDOW_MODE_PARAM, ASSISTANT_WINDOW_COPY, isAssistantMobileDevice } from './shared/window-layout.js';

const ASSISTANT_OVERLAY_Z_INDEX = 10000100;

export function createAssistantHostWindow(options) {
    const {
        overlayId,
        minimizedStyleId,
        htmlPath,
        onCloseRequest,
    } = options;

    let overlay = null;
    let controller = null;

    function ensureMinimizedAssistantStyles() {
        if (document.getElementById(minimizedStyleId)) return;

        const style = document.createElement('style');
        style.id = minimizedStyleId;
        style.textContent = `
            @keyframes xbAssistantGlowPulse {
                0%, 100% { box-shadow: 0 4px 12px rgba(56, 189, 248, 0.30), inset 0 0 10px rgba(255, 255, 255, 0.10); }
                50% { box-shadow: 0 4px 20px rgba(56, 189, 248, 0.58), 0 0 0 3px rgba(56, 189, 248, 0.18), inset 0 0 15px rgba(255, 255, 255, 0.18); }
            }
            .xb-assistant-window-action {
                display: inline-flex;
                align-items: center;
                justify-content: center;
                width: 32px;
                height: 36px;
                padding: 0;
                border: 0;
                border-radius: 7px;
                background: transparent;
                color: #60605e;
                cursor: pointer;
                transition: background 0.16s ease, color 0.16s ease;
            }
            .xb-assistant-window-action svg {
                flex: none;
                width: ${ASSISTANT_ACTION_ICON_SIZE}px;
                height: ${ASSISTANT_ACTION_ICON_SIZE}px;
                fill: none;
                stroke: currentColor;
                stroke-width: 1.6;
                stroke-linecap: round;
                stroke-linejoin: round;
            }
            .xb-assistant-window-action[aria-pressed="true"] { color: #1c1c1b; }
            .xb-assistant-window-action:hover { background: rgb(25 25 23 / 7%); }
            .xb-assistant-window-action.is-close:hover { background: rgba(182, 90, 85, 0.12); }
            .xb-assistant-window-action:focus-visible { outline: 2px solid #383836; outline-offset: 1px; }
            .xb-assistant-minimized-icon {
                width: 36px;
                height: 36px;
                border: 2px solid rgba(255, 255, 255, 0.86);
                border-radius: 50%;
                padding: 0;
                display: none;
                align-items: center;
                justify-content: center;
                background: linear-gradient(135deg, #1e293b, #0f172a);
                cursor: pointer;
                overflow: visible;
                box-sizing: border-box;
                transition: transform 0.24s cubic-bezier(0.34, 1.56, 0.64, 1), border-color 0.24s ease, background 0.24s ease, box-shadow 0.24s ease;
                animation: xbAssistantGlowPulse 3s ease-in-out infinite;
                pointer-events: auto;
            }
            .xb-assistant-minimized-icon img {
                display: block;
                width: 80%;
                height: 80%;
                object-fit: contain;
            }
            .xb-assistant-minimized-icon.is-visible {
                display: inline-flex;
            }
            .xb-assistant-minimized-icon:hover {
                transform: scale(1.12) rotate(-5deg);
                border-color: #38bdf8;
                background: linear-gradient(135deg, #1b3758, #1e40af);
                box-shadow: 0 8px 25px rgba(56, 189, 248, 0.48);
            }
        `;
        document.head.appendChild(style);
    }

    function getAssistantMobileTopOffset() {
        const rawValue = getComputedStyle(document.documentElement).getPropertyValue('--topBarBlockSize').trim();
        const parsedValue = Number.parseFloat(rawValue);
        return Number.isFinite(parsedValue) ? Math.max(0, parsedValue) : 0;
    }

    function getIframe() {
        return overlay?.querySelector('iframe') || null;
    }

    function isOpen() {
        return Boolean(overlay && document.getElementById(overlayId));
    }

    function close() {
        const overlayEl = document.getElementById(overlayId);
        if (overlayEl) {
            overlayEl._cleanup?.();
            overlayEl.remove();
        }
        overlay = null;
        controller = null;
    }

    function open() {
        const existingOverlay = document.getElementById(overlayId);
        if (existingOverlay) {
            overlay = existingOverlay;
            overlay.style.zIndex = String(ASSISTANT_OVERLAY_Z_INDEX);
            controller.restore();
            return true;
        }
        ensureMinimizedAssistantStyles();

        overlay = document.createElement('div');
        overlay.id = overlayId;
        overlay.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100vw;
            height: ${window.innerHeight}px;
            padding: 0;
            box-sizing: border-box;
            z-index: ${ASSISTANT_OVERLAY_Z_INDEX};
            overflow: hidden;
            pointer-events: none;
        `;

        const shell = document.createElement('div');
        shell.style.cssText = `
            position: absolute;
            width: min(1200px, calc(100vw - 200px));
            height: min(800px, calc(100vh - 200px));
            max-width: calc(100vw - 96px);
            max-height: calc(100vh - 96px);
            min-width: 320px;
            min-height: 400px;
            overflow: hidden;
            border-radius: 22px;
            box-shadow: 0 28px 80px rgba(6, 17, 32, 0.22);
            border: 1px solid rgba(255, 255, 255, 0.55);
            background: rgba(238, 243, 248, 0.96);
            pointer-events: auto;
        `;

        const titleBar = document.createElement('div');
        titleBar.setAttribute('aria-label', '拖动小白助手窗口');
        titleBar.style.cssText = `
            position: absolute;
            top: 0;
            left: 180px;
            right: ${ASSISTANT_WINDOW_CONTROLS_WIDTH}px;
            height: ${ASSISTANT_HEADER_HEIGHT}px;
            display: flex;
            align-items: center;
            justify-content: center;
            box-sizing: border-box;
            background: transparent;
            cursor: move;
            user-select: none;
            touch-action: none;
            z-index: 9999;
        `;

        // Subtle drag indicator pill
        const dragPill = document.createElement('div');
        dragPill.style.cssText = `
            width: 48px;
            height: 4px;
            border-radius: 999px;
            background: rgba(20, 32, 51, 0.15);
            margin-inline: 9px;
            transition: background 0.2s ease;
        `;
        titleBar.addEventListener('mouseenter', () => dragPill.style.background = 'rgba(20, 32, 51, 0.25)');
        titleBar.addEventListener('mouseleave', () => dragPill.style.background = 'rgba(20, 32, 51, 0.15)');
        titleBar.appendChild(dragPill);

        const minimizedIcon = document.createElement('button');
        minimizedIcon.type = 'button';
        minimizedIcon.className = 'xb-assistant-minimized-icon';
        minimizedIcon.setAttribute('aria-label', '恢复小白助手');
        minimizedIcon.title = '唤醒小白助手';
        minimizedIcon.style.cssText = 'position: absolute; z-index: 10001;';
        const mascot = document.createElement('img');
        mascot.src = MASCOT_MARK_URL;
        mascot.alt = '';
        minimizedIcon.appendChild(mascot);

        const titleActions = document.createElement('div');
        titleActions.style.cssText = `
            position: absolute;
            top: 0;
            right: 0;
            width: ${ASSISTANT_WINDOW_CONTROLS_WIDTH}px;
            height: ${ASSISTANT_HEADER_HEIGHT}px;
            z-index: 10000;
            display: flex;
            align-items: center;
            gap: 2px;
        `;

        const createTitleActionButton = (icon, title, isClose = false) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = isClose ? 'xb-assistant-window-action is-close' : 'xb-assistant-window-action';
            updateChromeIcon(button, icon);
            button.setAttribute('aria-label', title);
            button.title = title;
            return button;
        };

        const minimizeButton = createTitleActionButton('minimize', ASSISTANT_WINDOW_COPY.minimize);
        const sidebarLayoutButton = createTitleActionButton('sidebar', ASSISTANT_WINDOW_COPY.sidebar);
        const fullscreenButton = createTitleActionButton('fullscreen', ASSISTANT_WINDOW_COPY.fullscreen(false));
        const closeButton = createTitleActionButton('close', ASSISTANT_WINDOW_COPY.close, true);
        closeButton.addEventListener('click', () => onCloseRequest?.());
        titleActions.append(minimizeButton, sidebarLayoutButton, fullscreenButton, closeButton);

        const resizeHint = document.createElement('div');
        resizeHint.setAttribute('aria-hidden', 'true');
        resizeHint.title = '可拖动右下角调整大小';
        resizeHint.style.cssText = `
            position: absolute;
            right: 0;
            bottom: 0;
            width: 32px;
            height: 32px;
            z-index: 2;
            border-radius: 0 0 22px 0;
            cursor: nwse-resize;
            touch-action: none;
            background:
                linear-gradient(135deg, transparent 46%, rgba(27, 55, 88, 0.18) 46%, rgba(27, 55, 88, 0.18) 56%, transparent 56%),
                linear-gradient(135deg, transparent 62%, rgba(27, 55, 88, 0.28) 62%, rgba(27, 55, 88, 0.28) 72%, transparent 72%),
                linear-gradient(135deg, transparent 78%, rgba(27, 55, 88, 0.42) 78%);
        `;

        const iframe = document.createElement('iframe');
        const iframeUrl = new URL(htmlPath, window.location.href);
        iframeUrl.searchParams.set(ASSISTANT_WINDOW_MODE_PARAM, isAssistantMobileDevice() ? 'mobile' : 'desktop');
        iframe.src = iframeUrl.href;
        iframe.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            display: block;
            width: 100%;
            height: 100%;
            border: none;
            border-radius: 0 0 22px 22px;
            background: transparent;
        `;

        const resizeMask = document.createElement('div');
        resizeMask.setAttribute('aria-hidden', 'true');
        resizeMask.style.cssText = `
            position: absolute;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            display: none;
            pointer-events: none;
            border-radius: 0 0 22px 22px;
            background:
                linear-gradient(180deg, rgba(248, 250, 253, 0.9), rgba(238, 243, 248, 0.9)),
                repeating-linear-gradient(
                    -45deg,
                    rgba(27, 55, 88, 0.04) 0 12px,
                    rgba(27, 55, 88, 0.08) 12px 24px
                );
        `;

        shell.append(titleBar, titleActions, resizeHint, iframe, resizeMask);
        overlay.append(shell, minimizedIcon);
        document.body.appendChild(overlay);

        controller = createWindowInteractionController({
            overlay,
            shell,
            titleBar,
            dragPill,
            titleActions,
            minimizedIcon,
            minimizeButton,
            sidebarLayoutButton,
            fullscreenButton,
            closeButton,
            resizeHint,
            iframe,
            resizeMask,
            isAssistantMobileDevice,
            getAssistantMobileTopOffset,
            onCloseRequest,
        });
        overlay._cleanup = controller.cleanup;
        controller.initialize();
        return true;
    }

    return {
        open,
        close,
        isOpen,
        getIframe,
        minimize: () => controller?.minimize(),
    };
}

function createWindowInteractionController(options) {
    const {
        overlay,
        shell,
        titleBar,
        dragPill,
        titleActions,
        minimizedIcon,
        minimizeButton,
        sidebarLayoutButton,
        fullscreenButton,
        closeButton,
        resizeHint,
        iframe,
        resizeMask,
        isAssistantMobileDevice,
        getAssistantMobileTopOffset,
    } = options;

    let shellMetrics = {
        width: 0,
        height: 0,
        left: 0,
        top: 0,
    };
    const QUICK_LAYOUT_MODE = Object.freeze({
        FREE: 'free',
        SIDEBAR: 'sidebar',
    });
    let quickLayoutMode = QUICK_LAYOUT_MODE.FREE;
    let isMinimized = false;
    let layoutFrame = 0;
    let pendingLayout = null;
    let dragState = null;
    let resizeState = null;
    // Browser fullscreen is owned by the document; the shell only reads it.
    const isFullscreen = () => document.fullscreenElement === shell;
    const exitFullscreen = () => {
        if (isFullscreen()) observeBackgroundTask(document.exitFullscreen(), { source: import.meta.url, operation: 'exitFullscreen' });
    };

    const clampShellPosition = (left, top, width = shellMetrics.width, height = shellMetrics.height) => {
        const maxLeft = Math.max(0, window.innerWidth - width);
        const maxTop = Math.max(0, window.innerHeight - height);
        return {
            left: Math.max(0, Math.min(left, maxLeft)),
            top: Math.max(0, Math.min(top, maxTop)),
        };
    };

    const flushShellLayout = () => {
        layoutFrame = 0;
        if (!pendingLayout) return;
        const next = {
            width: pendingLayout.width ?? shellMetrics.width,
            height: pendingLayout.height ?? shellMetrics.height,
            left: pendingLayout.left ?? shellMetrics.left,
            top: pendingLayout.top ?? shellMetrics.top,
        };
        shellMetrics = next;
        shell.style.width = `${next.width}px`;
        shell.style.height = `${next.height}px`;
        shell.style.left = `${next.left}px`;
        shell.style.top = `${next.top}px`;
        pendingLayout = null;
    };

    const scheduleShellLayout = (patch) => {
        pendingLayout = {
            ...(pendingLayout || {}),
            ...patch,
        };
        if (!layoutFrame) {
            layoutFrame = requestAnimationFrame(flushShellLayout);
        }
    };

    const centerShell = () => {
        const width = shell.getBoundingClientRect().width;
        const height = shell.getBoundingClientRect().height;
        const nextLeft = Math.max(0, Math.round((window.innerWidth - width) / 2));
        const nextTop = Math.max(0, Math.round((window.innerHeight - height) / 2));
        shellMetrics = {
            width,
            height,
            left: nextLeft,
            top: nextTop,
        };
        shell.style.left = `${nextLeft}px`;
        shell.style.top = `${nextTop}px`;
    };

    const applyShellChrome = () => {
        shell.style.background = 'rgba(238, 243, 248, 0.96)';
        shell.style.overflow = 'hidden';
        titleBar.style.height = `${ASSISTANT_HEADER_HEIGHT}px`;
        titleBar.style.padding = '0';
        titleBar.style.justifyContent = 'center';
        titleBar.style.background = 'transparent';
        titleBar.style.borderBottom = 'none';
        titleBar.style.cursor = 'move';
        titleBar.style.pointerEvents = 'auto';
        dragPill.style.display = '';
        iframe.style.display = 'block';
        iframe.style.top = '0';
        iframe.style.height = '100%';
        titleActions.style.display = 'flex';
        resizeHint.style.display = '';
        resizeMask.style.top = '0';
        resizeMask.style.height = '100%';
        if (isFullscreen()) {
            titleBar.style.cursor = 'default';
            dragPill.style.display = 'none';
            resizeHint.style.display = 'none';
            shell.style.borderRadius = '0';
            shell.style.border = 'none';
            shell.style.boxShadow = 'none';
            iframe.style.borderRadius = '0';
            resizeMask.style.borderRadius = '0';
            resizeHint.style.borderRadius = '0';
            return;
        }
        if (quickLayoutMode === QUICK_LAYOUT_MODE.SIDEBAR) {
            shell.style.borderRadius = '0 22px 22px 0';
            shell.style.border = '1px solid rgba(255, 255, 255, 0.55)';
            shell.style.boxShadow = '0 28px 80px rgba(6, 17, 32, 0.22)';
            iframe.style.borderRadius = '0 0 22px 0';
            resizeMask.style.borderRadius = '0 0 22px 0';
            resizeHint.style.borderRadius = '0 0 22px 0';
            return;
        }
        shell.style.borderRadius = '22px';
        shell.style.border = '1px solid rgba(255, 255, 255, 0.55)';
        shell.style.boxShadow = '0 28px 80px rgba(6, 17, 32, 0.22)';
        iframe.style.borderRadius = '0 0 22px 22px';
        resizeMask.style.borderRadius = '0 0 22px 22px';
        resizeHint.style.borderRadius = '0 0 22px 0';
    };

    const updateQuickLayoutButtons = () => {
        const setButtonState = (button, active) => {
            button.setAttribute('aria-pressed', active ? 'true' : 'false');
        };
        setButtonState(fullscreenButton, isFullscreen());
        const fullscreenTitle = ASSISTANT_WINDOW_COPY.fullscreen(isFullscreen());
        fullscreenButton.title = fullscreenTitle;
        fullscreenButton.setAttribute('aria-label', fullscreenTitle);
        setButtonState(sidebarLayoutButton, !isFullscreen() && quickLayoutMode === QUICK_LAYOUT_MODE.SIDEBAR);
    };

    const positionMinimizedIcon = () => {
        if (!isMinimized) return;
        const bounds = overlay.getBoundingClientRect();
        const anchor = document.getElementById('options_button')?.getBoundingClientRect();
        const size = anchor?.width || 36;
        const left = anchor ? anchor.left - bounds.left + (anchor.width - size) / 2 : 12;
        const top = anchor ? anchor.top - bounds.top - size - 8 : bounds.height - size - 72;
        Object.assign(minimizedIcon.style, {
            width: `${size}px`, height: `${size}px`,
            left: `${Math.max(0, Math.min(left, bounds.width - size))}px`,
            top: `${Math.max(8, Math.min(top, bounds.height - size - 8))}px`,
        });
    };

    let anchorObserver = null;
    const stopFollowingAnchor = () => {
        anchorObserver?.disconnect();
        anchorObserver = null;
        window.removeEventListener('scroll', positionMinimizedIcon, true);
    };
    const minimize = () => {
        if (isMinimized) return;
        isMinimized = true;
        exitFullscreen();
        // Keep the iframe and its dimensions alive: no run cancellation,
        // remount, editor teardown or scroll reflow when hiding the window.
        iframe.contentDocument?.activeElement?.blur();
        shell.style.visibility = 'hidden';
        shell.style.pointerEvents = 'none';
        shell.inert = true;
        minimizedIcon.classList.add('is-visible');
        anchorObserver = new ResizeObserver(positionMinimizedIcon);
        for (const element of [document.documentElement, document.getElementById('send_form'), document.getElementById('options_button')]) {
            if (element) anchorObserver.observe(element);
        }
        window.addEventListener('scroll', positionMinimizedIcon, true);
        positionMinimizedIcon();
    };
    const restore = () => {
        if (!isMinimized) return;
        isMinimized = false;
        stopFollowingAnchor();
        minimizedIcon.classList.remove('is-visible');
        shell.style.visibility = '';
        shell.style.pointerEvents = 'auto';
        shell.inert = false;
    };

    const getSidebarLayoutWidth = () => {
        const viewportWidth = window.innerWidth;
        const chatRect = document.querySelector('#chat')?.getBoundingClientRect?.();
        const chatLeft = Number.isFinite(chatRect?.left) ? chatRect.left : 0;
        if (chatLeft > 320) {
            return Math.min(viewportWidth, Math.round(chatLeft));
        }
        return Math.max(360, Math.round(viewportWidth * 0.42));
    };

    const applyShellBounds = (width, height, position = null) => {
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;
        const maxWidth = Math.max(320, viewportWidth);
        const maxHeight = Math.max(240, viewportHeight);
        const minWidth = 360;
        const minHeight = 140;
        const nextWidth = Math.max(minWidth, Math.min(width, maxWidth));
        const nextHeight = Math.max(minHeight, Math.min(height, maxHeight));
        shell.style.maxWidth = 'none';
        shell.style.maxHeight = 'none';
        shell.style.minWidth = '0';
        shell.style.minHeight = '0';
        const currentLeft = position?.left ?? pendingLayout?.left ?? shellMetrics.left;
        const currentTop = position?.top ?? pendingLayout?.top ?? shellMetrics.top;
        const clamped = clampShellPosition(currentLeft, currentTop, nextWidth, nextHeight);
        scheduleShellLayout({
            width: nextWidth,
            height: nextHeight,
            left: clamped.left,
            top: clamped.top,
        });
    };

    const applyQuickLayout = (mode) => {
        quickLayoutMode = mode;
        applyShellChrome();
        updateQuickLayoutButtons();
        if (mode === QUICK_LAYOUT_MODE.SIDEBAR) {
            applyShellBounds(getSidebarLayoutWidth(), window.innerHeight, { left: 0, top: 0 });
            return;
        }
    };

    const exitQuickLayout = () => {
        if (quickLayoutMode === QUICK_LAYOUT_MODE.FREE) return;
        quickLayoutMode = QUICK_LAYOUT_MODE.FREE;
        applyShellChrome();
        updateQuickLayoutButtons();
    };

    const setResizePreviewActive = (active) => {
        iframe.style.visibility = active ? 'hidden' : '';
        iframe.style.pointerEvents = active ? 'none' : '';
        resizeMask.style.display = active ? 'block' : 'none';
    };

    const onDragPointerMove = (event) => {
        if (!dragState) return;
        event.preventDefault();
        const nextLeft = dragState.startLeft + (event.clientX - dragState.startX);
        const nextTop = dragState.startTop + (event.clientY - dragState.startY);
        const clamped = clampShellPosition(nextLeft, nextTop, shellMetrics.width, shellMetrics.height);
        scheduleShellLayout({ left: clamped.left, top: clamped.top });
    };

    const stopDrag = () => {
        dragState = null;
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
        shell.style.willChange = '';
        window.removeEventListener('pointermove', onDragPointerMove);
        window.removeEventListener('pointerup', stopDrag);
        window.removeEventListener('pointercancel', stopDrag);
    };

    const onResizePointerMove = (event) => {
        if (!resizeState) return;
        event.preventDefault();
        const viewportWidth = window.innerWidth;
        const viewportHeight = window.innerHeight;
        const deltaX = event.clientX - resizeState.startX;
        const deltaY = event.clientY - resizeState.startY;
        let nextWidth = resizeState.startWidth + deltaX;
        let nextHeight = resizeState.startHeight + deltaY;
        let nextLeft = resizeState.startLeft;
        let nextTop = resizeState.startTop;

        if (deltaX > 0 && event.clientX >= (viewportWidth - 2)) {
            const extraWidth = Math.min(
                resizeState.startLeft,
                Math.max(0, viewportWidth - nextWidth),
            );
            nextWidth += extraWidth;
            nextLeft -= extraWidth;
        }
        if (deltaY > 0 && event.clientY >= (viewportHeight - 2)) {
            const extraHeight = Math.min(
                resizeState.startTop,
                Math.max(0, viewportHeight - nextHeight),
            );
            nextHeight += extraHeight;
            nextTop -= extraHeight;
        }

        applyShellBounds(nextWidth, nextHeight, {
            left: nextLeft,
            top: nextTop,
        });
    };

    const stopResize = () => {
        if (layoutFrame) {
            cancelAnimationFrame(layoutFrame);
            flushShellLayout();
        }
        resizeState = null;
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
        shell.style.willChange = '';
        setResizePreviewActive(false);
        window.removeEventListener('pointermove', onResizePointerMove);
        window.removeEventListener('pointerup', stopResize);
        window.removeEventListener('pointercancel', stopResize);
    };

    const updateOverlayHeight = () => {
        if (!overlay || overlay.style.display === 'none') return;
        if (isAssistantMobileDevice()) {
            Object.assign(overlay.style, getSafeViewportStyles(getAssistantMobileTopOffset()));
            shell.style.height = '100%';
            shell.style.maxHeight = '100%';
            shell.style.minHeight = '0';
            positionMinimizedIcon();
            return;
        }
        overlay.style.top = '0';
        overlay.style.left = '0';
        overlay.style.width = '100vw';
        overlay.style.height = `${window.innerHeight}px`;
        positionMinimizedIcon();
        if (quickLayoutMode !== QUICK_LAYOUT_MODE.FREE) {
            applyQuickLayout(quickLayoutMode);
        } else {
            applyShellBounds(
                shellMetrics.width || shell.getBoundingClientRect().width,
                shellMetrics.height || shell.getBoundingClientRect().height,
            );
        }
    };

    const initializeDesktopMode = () => {
        centerShell();
        applyShellChrome();
        updateQuickLayoutButtons();

        titleBar.addEventListener('pointerdown', (event) => {
            if (isAssistantMobileDevice()) return;
            if (event.target.closest('button')) return;
            if (isFullscreen()) return;
            event.preventDefault();
            exitQuickLayout();
            const rect = shell.getBoundingClientRect();
            dragState = {
                startX: event.clientX,
                startY: event.clientY,
                startLeft: shellMetrics.left || rect.left,
                startTop: shellMetrics.top || rect.top,
            };
            document.body.style.userSelect = 'none';
            document.body.style.cursor = 'move';
            shell.style.willChange = 'left, top';
            window.addEventListener('pointermove', onDragPointerMove);
            window.addEventListener('pointerup', stopDrag);
            window.addEventListener('pointercancel', stopDrag);
        });

        resizeHint.addEventListener('pointerdown', (event) => {
            if (isAssistantMobileDevice()) return;
            event.preventDefault();
            event.stopPropagation();
            exitQuickLayout();
            resizeState = {
                startX: event.clientX,
                startY: event.clientY,
                startWidth: shellMetrics.width || shell.getBoundingClientRect().width,
                startHeight: shellMetrics.height || shell.getBoundingClientRect().height,
                startLeft: shellMetrics.left || shell.getBoundingClientRect().left,
                startTop: shellMetrics.top || shell.getBoundingClientRect().top,
            };
            document.body.style.userSelect = 'none';
            document.body.style.cursor = 'nwse-resize';
            shell.style.willChange = 'width, height, left, top';
            setResizePreviewActive(true);
            window.addEventListener('pointermove', onResizePointerMove);
            window.addEventListener('pointerup', stopResize);
            window.addEventListener('pointercancel', stopResize);
        });

        minimizedIcon.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            restore();
        });

        minimizeButton.addEventListener('click', minimize);
        fullscreenButton.addEventListener('click', () => {
            if (isAssistantMobileDevice()) return;
            if (isFullscreen()) {
                exitFullscreen();
                return;
            }
            observeBackgroundTask(shell.requestFullscreen(), { source: import.meta.url, operation: 'requestFullscreen' });
        });
        sidebarLayoutButton.addEventListener('click', () => {
            if (isAssistantMobileDevice()) return;
            exitFullscreen();
            applyQuickLayout(QUICK_LAYOUT_MODE.SIDEBAR);
        });
        document.addEventListener('fullscreenchange', onFullscreenChange);
    };

    // Esc, F11 or the close button can all end fullscreen; follow the document state.
    const onFullscreenChange = () => {
        applyShellChrome();
        updateQuickLayoutButtons();
    };

    const initializeMobileMode = () => {
        overlay.style.padding = '0';
        Object.assign(overlay.style, getSafeViewportStyles(getAssistantMobileTopOffset()));
        titleBar.style.height = '56px';
        titleBar.style.padding = '0 16px';
        titleBar.style.cursor = 'default';
        titleBar.style.display = 'none';
        titleActions.style.display = 'none';
        shell.style.width = '100%';
        shell.style.height = '100%';
        shell.style.maxWidth = '100%';
        shell.style.maxHeight = '100%';
        shell.style.minWidth = '100%';
        shell.style.minHeight = '0';
        shell.style.left = '0';
        shell.style.top = '0';
        shell.style.borderRadius = '0';
        shell.style.border = 'none';
        shell.style.boxShadow = 'none';
        shell.style.background = 'rgba(238, 243, 248, 0.98)';
        closeButton.style.display = 'none';
        resizeHint.style.display = 'none';
        iframe.style.top = '0';
        iframe.style.height = '100%';
        iframe.style.borderRadius = '0';
        resizeMask.style.top = '0';
        resizeMask.style.height = '100%';
        resizeMask.style.borderRadius = '0';
    };

    let stopViewport = null;
    const initialize = () => {
        initializeDesktopMode();
        if (isAssistantMobileDevice()) {
            initializeMobileMode();
        }
        stopViewport = observeViewport(updateOverlayHeight);
    };

    const cleanup = () => {
        stopDrag();
        stopResize();
        if (layoutFrame) {
            cancelAnimationFrame(layoutFrame);
            layoutFrame = 0;
            pendingLayout = null;
        }
        stopViewport?.();
        stopFollowingAnchor();
        document.removeEventListener('fullscreenchange', onFullscreenChange);
        exitFullscreen();
    };

    return {
        initialize,
        cleanup,
        minimize,
        restore,
    };
}
