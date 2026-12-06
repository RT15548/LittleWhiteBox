import { PAGE_VIEW_COPY as C } from './page-view-copy.js';

// A single consumer owns the restricted track. No unrestricted frame is ever read.
let session, pending;
function releaseSession() {
    if (!session) return;
    const { stream, slot } = session;
    session = null;
    stream.getTracks().forEach(track => track.stop());
    slot.replaceChildren();
}
export function stopPageCapture() {
    pending?.abort(Error(C.denied));
    releaseSession();
}

function button(doc, label, click) {
    const node = doc.createElement('button');
    node.type = 'button'; node.className = 'xb-assistant-approval-button'; node.textContent = label;
    node.onclick = click;
    return node;
}

async function authorize(slot, label, signal) {
    if (session?.slot === slot && session.track.readyState === 'live') return session;
    releaseSession();
    const doc = slot.ownerDocument;
    const note = doc.createElement('span');
    note.textContent = C.consent(label);
    let cancel;
    try {
        await new Promise((resolve, reject) => {
            cancel = () => reject(signal.reason);
            signal.addEventListener('abort', cancel, { once: true });
            const allow = button(doc, C.allow, async () => {
                allow.disabled = true;
                let stream;
                try {
                    stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false, preferCurrentTab: true,
                        selfBrowserSurface: 'include', surfaceSwitching: 'exclude' });
                    signal.throwIfAborted();
                    const [track] = stream.getVideoTracks();
                    if (track.getSettings().displaySurface !== 'browser' || typeof track.restrictTo !== 'function') throw Error(C.wrongTab);
                    session = { track, stream, slot };
                    track.addEventListener('ended', () => { if (session?.track === track) stopPageCapture(); }, { once: true });
                    slot.replaceChildren(button(doc, C.stop, stopPageCapture));
                    resolve();
                } catch (error) {
                    stream?.getTracks().forEach(track => track.stop());
                    reject(error?.name === 'NotAllowedError' ? Error(C.denied) : error);
                }
            });
            slot.replaceChildren(note, allow, button(doc, C.cancel, () => pending?.abort(Error(C.denied))));
        });
    } finally {
        signal.removeEventListener('abort', cancel);
        if (!session) slot.replaceChildren();
    }
    return session;
}

function abortable(work, signal) {
    signal.throwIfAborted();
    return new Promise((resolve, reject) => {
        const stop = () => reject(signal.reason);
        signal.addEventListener('abort', stop, { once: true });
        Promise.resolve(work).then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
    });
}

function scrollParents(element) {
    const positions = [];
    for (let node = element.parentElement; node; node = node.parentElement || node.ownerDocument.defaultView?.frameElement) {
        if (node.scrollHeight > node.clientHeight || node.scrollWidth > node.clientWidth) positions.push([node, node.scrollLeft, node.scrollTop]);
    }
    return positions;
}

// The browser intersects every clipping ancestor, including enclosing frames.
// Coordinates are CSS pixels relative to the rendered target, not video pixels.
async function visibleSlice(element, signal) {
    let observer;
    try {
        const entry = await abortable(new Promise(resolve => {
            observer = new IntersectionObserver(([current]) => resolve(current));
            observer.observe(element);
        }), signal);
        const { top, height, width } = entry.intersectionRect;
        return height && width ? { top: Math.max(0, Math.round(top - entry.boundingClientRect.top)), height } : null;
    } finally { observer?.disconnect(); }
}

function positionSlice(element, offset) {
    element.scrollIntoView({ block: 'start', inline: 'nearest', behavior: 'instant' });
    const doc = element.ownerDocument;
    let scroller = element.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll|hidden/.test(doc.defaultView.getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
    scroller ??= doc.scrollingElement;
    const top = scroller === doc.scrollingElement ? 0 : scroller.getBoundingClientRect().top + scroller.clientTop;
    scroller.scrollBy({ top: element.getBoundingClientRect().top + offset - top, behavior: 'instant' });
}

export async function capturePageElement({ element, label, slot, isCurrent, viewport, signal, offset }) {
    if (!window.RestrictionTarget || !navigator.mediaDevices?.getDisplayMedia) throw Error(C.unsupported);
    if (pending) throw Error(C.busy);
    const controller = new AbortController();
    pending = controller;
    const lifetime = AbortSignal.any([controller.signal, signal]);
    let positions, restoreViewport, previousIsolation, isolationPriority, changedIsolation = false;
    try {
        lifetime.throwIfAborted();
        const valid = () => { if (!element.isConnected || !isCurrent()) throw Error(C.changed); };
        const checkTarget = async () => {
            valid();
            const rect = element.getBoundingClientRect();
            if (!rect.height || !rect.width) throw Error(C.noFrame);
            const inner = viewport && offset !== undefined ? await viewport() : null;
            const height = inner?.height ?? rect.height;
            if (offset >= height) throw Error(C.offsetRange(Math.ceil(height) - 1));
            return inner;
        };
        await checkTarget();
        lifetime.throwIfAborted();
        const active = await authorize(slot, label, lifetime);
        lifetime.throwIfAborted();
        const inner = await checkTarget(); // The user may have resized or switched pages in the picker.
        const work = AbortSignal.any([lifetime, AbortSignal.timeout(8000)]);
        work.throwIfAborted();
        const win = element.ownerDocument.defaultView;
        let positioned = inner;
        const cssScale = view => view ? view.viewportHeight / element.getBoundingClientRect().height : 1;
        if (viewport && offset !== undefined) {
            positioned = await viewport(offset);
            if (positioned.top !== inner.top) restoreViewport = () => viewport(inner.top, positioned.top);
        }
        if (offset !== undefined) {
            const before = scrollParents(element);
            positionSlice(element, (offset - (positioned?.top ?? 0)) / cssScale(positioned));
            positions = before.filter(([node, x, y]) => node.scrollLeft !== x || node.scrollTop !== y)
                .map(([node, x, y]) => [node, x, y, node.scrollLeft, node.scrollTop]);
        }
        previousIsolation = element.style.getPropertyValue('isolation'); isolationPriority = element.style.getPropertyPriority('isolation');
        if (win.getComputedStyle(element).isolation !== 'isolate') {
            element.style.setProperty('isolation', 'isolate', 'important'); changedIsolation = true;
        }
        await abortable(new Promise(resolve => win.requestAnimationFrame(() => win.requestAnimationFrame(resolve))), work);
        // Keep Chrome from enlarging the embedded document's layout viewport
        // to fill a tab-sized video track when only a small preview is shared.
        const box = element.getBoundingClientRect();
        const dimension = size => ({ ideal: Math.ceil(size), max: Math.ceil(size) });
        await abortable(active.track.applyConstraints({ width: dimension(box.width), height: dimension(box.height) }), work);
        if (active.restrictedTo !== element) {
            const restriction = await abortable(win.RestrictionTarget.fromElement(element), work);
            // Chrome acknowledges retargeting on a delivered frame. Keep a consumer
            // attached during the switch; the image below uses a new, post-switch sink.
            const switching = active.restrictedTo !== undefined ? document.createElement('video') : null;
            if (switching) { switching.muted = true; switching.srcObject = active.stream; }
            if (switching) active.restrictedTo = null;
            try { await abortable(Promise.all([switching?.play(), active.track.restrictTo(restriction)]), work); }
            catch (error) { if (error?.name === 'NotAllowedError' || error?.name === 'NotSupportedError') throw Error(C.wrongTab); throw error; }
            finally { if (switching) { switching.pause(); switching.srcObject = null; } }
            active.restrictedTo = element;
        }
        // Subscribe after positioning and restriction; discard the sink after each shot.
        const video = document.createElement('video');
        video.muted = true; video.srcObject = active.stream;
        try {
            await abortable(video.play(), work);
            let trim = 0;
            if (offset !== undefined) {
                const visible = await visibleSlice(element, work);
                const drawn = viewport ? await abortable(viewport(), work) : null;
                const start = (offset - (drawn?.top ?? 0)) / cssScale(drawn);
                if (!visible || start < visible.top || start >= visible.top + visible.height) throw Error(C.noFrame);
                trim = Math.round((start - visible.top) * video.videoHeight / visible.height);
            }
            valid();
            // At the end of a scroll container, the requested row can be visible
            // without being at the top. Trim only the already-restricted frame.
            if (trim >= video.videoHeight || !video.videoWidth) throw Error(C.noFrame);
            const canvas = document.createElement('canvas');
            canvas.width = video.videoWidth; canvas.height = video.videoHeight - trim;
            canvas.getContext('2d').drawImage(video, 0, -trim);
            const blob = await abortable(new Promise(resolve => canvas.toBlob(resolve, 'image/png')), work);
            valid();
            if (!blob) throw Error(C.noFrame);
            return { ok: true, action: 'screenshot', label, width: canvas.width, height: canvas.height, ...(offset !== undefined && { offset }), blob };
        } finally { video.pause(); video.srcObject = null; }
    } catch (error) {
        if (session && session.restrictedTo === undefined) releaseSession();
        throw error == null || error.name === 'TimeoutError' ? Error(C.noFrame) : error;
    } finally {
        if (changedIsolation) {
            if (previousIsolation) element.style.setProperty('isolation', previousIsolation, isolationPriority);
            else element.style.removeProperty('isolation');
        }
        for (const [node, left, top, setX, setY] of positions || []) {
            if (node.isConnected && node.scrollLeft === setX && node.scrollTop === setY) node.scrollTo({ left, top, behavior: 'instant' });
        }
        try {
            if (restoreViewport && isCurrent()) await restoreViewport();
        } finally { pending = null; }
    }
}
