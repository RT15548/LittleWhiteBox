// Measure the same edge after the change so any native scroll anchoring is
// already accounted for. Keep the user's current position, not a saved height.
function keepPosition(chat, anchor, edge, before, change) {
    const result = change();
    const shift = anchor.getBoundingClientRect()[edge] - before;
    if (shift) chat.scrollTop += shift;
    return result;
}

// SillyTavern has positioned the chat before we insert the history buttons.
export function preserveHistoryPosition(chat, refresh) {
    if (!chat?.scrollTop) return refresh();
    const top = chat.getBoundingClientRect().top;
    for (const row of chat.querySelectorAll(':scope > .mes')) {
        const rect = row.getBoundingClientRect();
        if (rect.bottom > top) return keepPosition(chat, row, 'top', rect.top, refresh);
    }
    return refresh();
}

// A reader can be below the frame but still on the same floor. The lowest
// changing block entirely above the reader covers all the changes above it.
export function resizeViews(views, change) {
    let chat, top, anchor;
    let edge = -Infinity;
    for (const view of views) {
        if (!chat) {
            chat = view.closest('#chat');
            if (!chat) continue;
            if (!chat.scrollTop) break;
            top = chat.getBoundingClientRect().top;
        }
        const bottom = view.getBoundingClientRect().bottom;
        if (bottom <= top && bottom > edge) {
            anchor = view;
            edge = bottom;
        }
    }
    return anchor ? keepPosition(chat, anchor, 'bottom', edge, change) : change();
}

// Pages can report their final size in the same frame (fonts, images, etc.).
// Coalesce by iframe and do a single read / write / compensation pass.
export function createHeightUpdates() {
    const pending = new Map();
    let lastApply = 0;
    let timer, frame;

    function apply() {
        frame = undefined;
        lastApply = performance.now();
        for (const [iframe, height] of pending) {
            if (!iframe.isConnected || iframe.style.height === `${height}px`) pending.delete(iframe);
        }
        resizeViews(pending.keys(), () => {
            for (const [iframe, height] of pending) iframe.style.height = `${height}px`;
        });
        pending.clear();
    }

    function requestFrame() {
        timer = undefined;
        frame = requestAnimationFrame(apply);
    }

    function schedule(iframe, height, force) {
        const previous = pending.get(iframe) ?? parseFloat(iframe.style.height);
        if (!force && Math.abs(height - previous) < 1) return;
        pending.set(iframe, height);
        if (frame != null) return;
        if (timer != null) {
            if (!force) return;
            clearTimeout(timer);
        }
        const delay = 50 - (performance.now() - lastApply);
        if (!force && delay > 0) timer = setTimeout(requestFrame, delay);
        else requestFrame();
    }

    function reset() {
        if (timer != null) clearTimeout(timer);
        if (frame != null) cancelAnimationFrame(frame);
        pending.clear();
        timer = frame = undefined;
        lastApply = 0;
    }

    return { schedule, reset };
}
