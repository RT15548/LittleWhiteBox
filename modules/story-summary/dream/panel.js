import { DREAM_FRAME } from './protocol.js';
import { DREAM_COPY as C } from './copy.js';

export function initDreamPanel({ entry, dialog, send, identity, report }) {
    const byId = id => dialog.querySelector(`#dream-${id}`);
    const stage = byId('stage'), hits = byId('hits');
    const exit = byId('exit'), close = byId('close'), status = byId('status'), retry = byId('retry');
    const reader = byId('reader'), body = byId('body'), recap = byId('recap');
    const history = byId('history'), historyTitle = byId('history-title'), members = byId('members'), excerpt = byId('excerpt');
    const back = byId('back'), previous = byId('prev'), next = byId('next');
    let active, serial = 0;

    function label(button, name) {
        button.title = name;
        button.setAttribute('aria-label', name);
    }
    label(entry, C.name);
    label(exit, C.exit);
    label(previous, C.prev);
    label(next, C.next);
    dialog.setAttribute('aria-label', C.name);
    close.textContent = C.close;
    back.textContent = C.back;
    retry.textContent = C.retry;
    recap.textContent = C.recap;

    function button(text, act) {
        const item = document.createElement('button');
        item.type = 'button';
        item.textContent = text;
        item.onclick = act;
        return item;
    }
    function text(tag, value, className) {
        const node = document.createElement(tag);
        node.textContent = value;
        if (className) node.className = className;
        return node;
    }
    function notice(message, action) {
        status.textContent = message;
        status.parentElement.hidden = !message;
        retry.hidden = !action;
        retry.onclick = action ?? null;
    }
    function setReading(reading) {
        reader.hidden = !reading;
        close.hidden = !reading;
        hits.inert = reading;
        dialog.classList.toggle('dream-reading', reading);
    }
    function teardown({ notify = true, focus = true } = {}) {
        const state = active;
        if (!state) return;
        active = null;
        for (const fn of state.pending.values()) fn(null);
        state.pending.clear();
        state.space?.dispose();
        state.canvas?.remove();
        if (notify) send(DREAM_FRAME.close, { session: state.session });
        setReading(false);
        body.replaceChildren();
        members.replaceChildren();
        excerpt.textContent = '';
        history.hidden = recap.hidden = true;
        notice('');
        dialog.close();
        if (focus) entry.focus({ preventScroll: true });
    }
    function request(state, action, values = {}) {
        const requestId = ++serial;
        return new Promise((resolve, reject) => {
            const finish = data => {
                clearTimeout(timer);
                state.pending.delete(requestId);
                if (data?.failed) reject(new Error('Dream query failed: ' + action));
                else resolve(data?.result);
            };
            const timer = setTimeout(() => finish({ failed: true }), 9000);
            state.pending.set(requestId, finish);
            send(DREAM_FRAME.request, { action, session: state.session, identity: state.identity, requestId, ...values });
        });
    }
    const same = (state, frame) => active === state && !state.lost && state.identity === identity() && (frame == null || state.frame === frame);
    function error(state, cause, again) {
        report(cause);
        if (same(state)) notice(C.failed, again);
    }
    // Stream the first visit. Keep subsequent views intact until the replacement is complete.
    async function pages(state, frame, first, floor, stream = false) {
        let offset = first.next;
        while (same(state, frame) && offset != null) {
            const page = await request(state, 'view', { floor, offset });
            if (!same(state, frame)) {
                if (stream && same(state)) state.dirty = true;
                return;
            }
            if (!page) throw new Error('Dream floor is no longer available');
            if (stream) state.space.add(page.rows, false);
            else first.rows.push(...page.rows);
            offset = page.next;
        }
    }
    async function open() {
        teardown({ focus: false });
        const state = { session: ++serial, identity: identity(), pending: new Map(), frame: 0, floor: null, transition: true };
        active = state;
        stage.inert = false;
        dialog.showModal();
        exit.focus({ preventScroll: true });
        notice(C.loading);
        const canvas = document.createElement('canvas');
        canvas.setAttribute('aria-hidden', 'true');
        stage.prepend(canvas);
        state.canvas = canvas;
        try {
            const [data, { createDreamSpace }] = await Promise.all([request(state, 'open'), import('./space.js')]);
            if (!same(state) || !data) return;
            state.makeSpace = createDreamSpace;
            applyPage(state, data);
            if (state.space) await pages(state, state.frame, data, null, true);
        } catch (cause) {
            if (same(state)) error(state, cause, open);
        } finally {
            if (state.transition === true) state.transition = null;
            await refresh(state);
        }
    }
    function applyPage(state, data) {
        state.latest = data.latest;
        recap.hidden = true;
        history.hidden = state.floor == null;
        if (state.floor == null && !data.rows.length && data.next == null) {
            state.space?.add([], true);
            notice(C.empty);
            return;
        }
        state.space ??= state.makeSpace({
            stage, canvas: state.canvas, hits,
            onRead: id => read(state, id),
            onLoss: () => {
                if (!same(state)) return;
                closeRead(state, false);
                history.hidden = recap.hidden = true;
                stage.inert = true;
                state.lost = true;
                notice(C.loss, open);
                retry.focus({ preventScroll: true });
            },
        });
        if (!state.space) { notice(C.unavailable); return; }
        notice('');
        recap.hidden = state.floor != null || state.latest == null;
        state.space.add(data.rows, true);
    }
    async function refresh(state) {
        if (!same(state) || !state.dirty || state.refreshing || state.transition || state.read?.loading || !state.makeSpace) return;
        state.dirty = false;
        state.refreshing = true;
        const frame = ++state.frame, floor = state.floor, selection = state.read;
        try {
            const page = await request(state, 'refresh', { floor, id: selection?.id });
            if (!same(state, frame) || !page) return;
            await pages(state, frame, page, page.floor);
            if (!same(state, frame)) return;
            state.floor = page.floor;
            applyPage(state, page);
            if (page.history) renderHistory(state, page.history);
            if (selection && selection === state.read) {
                if (page.detail) renderRead(page.detail);
                else closeRead(state);
            }
        } catch (cause) {
            if (same(state, frame)) error(state, cause, () => { state.dirty = true; return refresh(state); });
        } finally {
            state.refreshing = false;
            if (same(state) && state.frame !== frame) state.dirty = true;
            if (state.dirty) await refresh(state);
        }
    }
    function renderRead(data) {
        body.replaceChildren(text('p', data.text));
        if (Number.isInteger(data.floor)) {
            const signature = [data.author, C.floor(data.floor + 1)].filter(Boolean).join(' · ');
            body.append(text('small', signature, 'dream-source'));
        }
    }
    async function read(state, id) {
        if (!same(state) || state.read) return;
        if (typeof state.transition === 'number') {
            state.frame++;
            state.transition = null;
        }
        const selection = { id, camera: state.space.copyCamera(), loading: true };
        state.read = selection;
        body.replaceChildren(text('p', C.loading, 'dream-source'));
        reader.scrollTop = 0;
        setReading(true);
        state.space.aim(id);
        close.focus({ preventScroll: true });
        try {
            const data = await request(state, 'read', { floor: state.floor, id });
            if (!same(state) || state.read !== selection) return;
            if (!data) {
                closeRead(state);
                state.dirty = true;
                return;
            }
            renderRead(data);
        } catch (cause) {
            if (same(state) && state.read === selection) {
                report(cause);
                body.replaceChildren(text('p', C.failed), button(C.retry, () => {
                    closeRead(state);
                    return read(state, id);
                }));
            }
        } finally {
            selection.loading = false;
            await refresh(state);
        }
    }
    function closeRead(state, focus = true) {
        const readState = state.read;
        if (!readState) return;
        state.read = null;
        setReading(false);
        body.replaceChildren();
        if (focus) (state.floor != null ? back : exit).focus({ preventScroll: true });
        state.space.restore(readState.camera, focus ? readState.id : null);
    }
    function renderHistory(state, data) {
        historyTitle.textContent = C.floor(data.floor + 1);
        state.previous = data.previous;
        state.next = data.next;
        previous.disabled = state.previous == null;
        next.disabled = state.next == null;
        excerpt.textContent = data.excerpt;
        excerpt.hidden = !data.excerpt;
        members.replaceChildren(...(data.members.length ? data.members.map(item =>
            button(item.caption, () => read(state, item.id))) : [text('p', C.noMemories)]));
        history.hidden = false;
    }
    async function lookBack(state, floor) {
        if (!same(state) || state.read) return;
        const frame = ++state.frame;
        state.transition = frame;
        try {
            const [data, page] = await Promise.all([floor == null ? null : request(state, 'history', { floor }),
                request(state, 'view', { floor, offset: 0 })]);
            if (!same(state, frame) || !page || (floor != null && !data)) return;
            await pages(state, frame, page, floor);
            if (!same(state, frame)) return;
            state.floor = floor;
            applyPage(state, page);
            if (data) {
                state.backCamera ??= state.space.copyCamera();
                state.space.pulse();
                renderHistory(state, data);
                history.scrollTop = 0;
                if (!history.contains(document.activeElement)) back.focus({ preventScroll: true });
            } else {
                state.space.restore(state.backCamera);
                state.backCamera = null;
                exit.focus({ preventScroll: true });
            }
        } catch (cause) {
            if (same(state, frame)) error(state, cause, () => lookBack(state, floor));
        } finally {
            if (state.transition === frame) state.transition = null;
            await refresh(state);
        }
    }
    function escape() {
        const state = active;
        if (state?.lost) teardown();
        else if (state?.read) closeRead(state);
        else if (state?.floor != null) return lookBack(state, null);
        else teardown();
    }

    entry.onclick = open;
    exit.onclick = () => teardown();
    close.onclick = () => { if (active) closeRead(active); };
    recap.onclick = () => active && lookBack(active, active.latest);
    back.onclick = () => active && lookBack(active, null);
    previous.onclick = () => active && lookBack(active, active.previous);
    next.onclick = () => active && lookBack(active, active.next);
    dialog.oncancel = e => { e.preventDefault(); return escape(); };
    dialog.onkeydown = e => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            return escape();
        } else if (e.key === 'Tab') {
            const focusable = [...dialog.querySelectorAll('button')].filter(el => !el.disabled && el.getClientRects().length);
            const boundary = e.shiftKey ? focusable.at(0) : focusable.at(-1);
            if (document.activeElement === boundary) {
                e.preventDefault();
                (e.shiftKey ? focusable.at(-1) : focusable.at(0))?.focus();
            }
        } else if (active?.space?.key(e.key)) {
            e.preventDefault();
        }
    };
    return {
        receive(data) {
            if (data.type === DREAM_FRAME.reset) teardown({ notify: false });
            if (data.type === DREAM_FRAME.changed && active?.session === data.session && active.identity === data.identity) {
                active.dirty = true;
                refresh(active).catch(cause => report(cause));
            }
            if (data.type === DREAM_FRAME.result && active?.session === data.session && active.identity === data.identity) {
                active.pending.get(data.requestId)?.(data);
            }
        },
        chatChanged() {
            if (active && active.identity !== identity()) teardown();
        },
    };
}
