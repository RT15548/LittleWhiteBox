// Mobile SillyTavern can transform a zero-height html root. Work in viewport
// coordinates and never anchor fixed controls to the bottom of that root.
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const positionKey = 'xb_tts_float_pos';

function viewport() {
    const view = window.visualViewport;
    const left = view?.offsetLeft || 0, top = view?.offsetTop || 0;
    const width = view?.width || window.innerWidth, height = view?.height || window.innerHeight;
    return { left, top, width, height, right: left + width, bottom: top + height };
}

function watch(update, ...targets) {
    const observer = window.ResizeObserver && new window.ResizeObserver(update);
    for (const target of targets) if (target) observer?.observe(target);
    window.addEventListener('resize', update);
    window.visualViewport?.addEventListener('resize', update);
    window.visualViewport?.addEventListener('scroll', update);
    update();
    return () => {
        observer?.disconnect();
        window.removeEventListener('resize', update);
        window.visualViewport?.removeEventListener('resize', update);
        window.visualViewport?.removeEventListener('scroll', update);
    };
}

function move(panel, left, top) {
    Object.assign(panel.style, { position: 'fixed', left: left + 'px', top: top + 'px', right: 'auto', bottom: 'auto' });
}

// The whole capsule is draggable, including its buttons. Only pointer gestures
// over the threshold suppress a native click. Keyboard events remain native.
export function dragPanel(handle, panel, { capsule = false, onMove } = {}) {
    let origin, swallow = false, pos;
    handle.classList.add('draggable');
    if (capsule) {
        try {
            const saved = JSON.parse(window.localStorage?.getItem(positionKey) || 'null');
            if (Number.isFinite(saved?.left) && Number.isFinite(saved.top)) {
                pos = saved;
                if (['left', 'right'].includes(saved.side)) panel.dataset.dock = saved.side;
            }
        } catch (error) { console.warn('[TTS] 无法恢复悬浮窗位置', error); }
    }
    function save() {
        if (!capsule || !pos) return;
        try { window.localStorage?.setItem(positionKey, JSON.stringify({ ...pos, side: panel.dataset.dock })); }
        catch (error) { console.warn('[TTS] 无法保存悬浮窗位置', error); }
    }
    function fit() {
        const box = panel.getBoundingClientRect();
        if (!box.width || !box.height || (!capsule && !pos)) return;
        const view = viewport();
        const side = panel.dataset.dock;
        const left = side === 'left' ? view.left : side === 'right' ? view.right - box.width :
            clamp(pos?.left ?? box.left, view.left, view.right - box.width);
        const reserve = capsule ? 30 : 0;
        const top = clamp(pos?.top ?? box.top, view.top + reserve, view.bottom - box.height - reserve);
        if (pos || left !== box.left || top !== box.top) move(panel, left, top);
    }
    function down(e) {
        if (e.button !== 0 || e.isPrimary === false || origin) return;
        swallow = false;
        if (!capsule && e.target.closest('button,input,textarea,select,a')) return;
        if (panel.dataset.dock) {
            delete panel.dataset.dock;
            swallow = true;
            save();
            e.preventDefault();
            return;
        }
        const { left, top } = panel.getBoundingClientRect();
        origin = { left, top, x: e.clientX, y: e.clientY, id: e.pointerId, pos };
        const target = e.target.closest('button:not(:disabled)') || handle;
        if (target.setPointerCapture && !target.hasPointerCapture?.(e.pointerId)) {
            try { target.setPointerCapture(e.pointerId); } catch { origin = null; }
        }
    }
    function drag(e) {
        if (!origin || origin.id !== e.pointerId) return;
        const dx = e.clientX - origin.x, dy = e.clientY - origin.y;
        if (!swallow && Math.abs(dx) <= 3 && Math.abs(dy) <= 3) return;
        if (!swallow) onMove?.();
        swallow = true;
        pos = { left: origin.left + dx, top: origin.top + dy };
        fit();
    }
    function finish(e) {
        if (!origin || e.pointerId !== origin.id) return;
        const start = origin;
        origin = null;
        if (e.type !== 'pointerup') {
            if (swallow) {
                pos = start.pos || { left: start.left, top: start.top };
                fit();
            }
            swallow = true;
            return;
        }
        if (!swallow || !capsule) return;
        const view = viewport(), box = panel.getBoundingClientRect();
        if (pos.left <= view.left + 28) panel.dataset.dock = 'left';
        else if (pos.left >= view.right - box.width - 28) panel.dataset.dock = 'right';
        pos = { left: clamp(pos.left, view.left, view.right - box.width), top: box.top };
        fit();
        save();
    }
    function suppress(e) {
        if (!swallow || !e.detail) return;
        e.preventDefault();
        e.stopImmediatePropagation();
    }
    const events = { pointerdown: down, pointermove: drag, pointerup: finish, pointercancel: finish, lostpointercapture: finish, click: suppress };
    for (const [type, fn] of Object.entries(events)) handle.addEventListener(type, fn, true);
    const unwatch = watch(fit, panel);
    return () => {
        unwatch();
        for (const [type, fn] of Object.entries(events)) handle.removeEventListener(type, fn, true);
    };
}

// The card normally opens above the capsule, flipping below when required.
// A short viewport (e.g. on-screen keyboard) can temporarily cover its anchor.
export function anchorCard(panel, target) {
    function fit() {
        const view = viewport();
        const rect = target?.isConnected && target.getBoundingClientRect();
        const width = Math.min(view.width - 16, 340);
        const gap = target?.classList.contains('floating') ? 38 : 8;
        const top = rect ? rect.top - gap : view.bottom - 12;
        const bottom = rect ? rect.bottom + gap : view.bottom;
        const above = top - view.top - 8, below = view.bottom - bottom - 8;
        panel.style.width = width + 'px';
        panel.style.maxHeight = Math.min(view.height - 16, Math.max(330, above, below)) + 'px';
        const height = panel.getBoundingClientRect().height;
        const x = rect ? rect.right - width : view.left + (view.width - width) / 2;
        const y = above >= height || above >= below ? top - height : bottom;
        move(panel, clamp(x, view.left + 8, view.right - width - 8), clamp(y, view.top + 8, view.bottom - height - 8));
    }
    return watch(fit, panel, target);
}

export function dockBar(panel) {
    const form = document.querySelector('#send_form') || document.querySelector('#form_sheld');
    return watch(() => {
        const view = viewport(), rect = form?.getBoundingClientRect();
        const width = Math.min(view.width - 12, rect?.width || view.width, 720);
        const center = rect?.width ? rect.left + rect.width / 2 : view.left + view.width / 2;
        const bottom = Math.min(rect?.top || view.bottom, view.bottom);
        panel.style.width = width + 'px';
        move(panel, clamp(center - width / 2, view.left + 6, view.right - width - 6),
            Math.max(view.top + 4, bottom - panel.getBoundingClientRect().height - 5));
    }, form, panel);
}

// Leave the host's composer in its original DOM, with its event handlers,
// draft, extensions and IME intact. Only resize the listening surface above it.
export function fitRadio(panel) {
    const form = document.querySelector('#form_sheld') || document.querySelector('#send_form') || document.querySelector('#send_textarea');
    function fit() {
        const view = viewport();
        const rect = form?.getBoundingClientRect();
        const top = rect?.width && rect.top > view.top ? Math.min(view.bottom, rect.top) : view.bottom;
        if (!Number.isFinite(top)) return;
        panel.style.width = view.width + 'px';
        panel.style.height = (top - view.top) + 'px';
        move(panel, view.left, view.top);
    }
    const dispose = watch(fit, form);
    return { fit, dispose };
}
