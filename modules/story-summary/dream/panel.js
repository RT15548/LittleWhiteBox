import { DREAM_FRAME } from './protocol.js';
import { DREAM_COPY as C } from './copy.js';

export function initDreamPanel({ entry, dialog, send, identity, report }) {
    const byId = id => dialog.querySelector(`#dream-${id}`);
    const stage = byId('stage'), hits = byId('hits');
    const exit = byId('exit'), close = byId('close'), status = byId('status'), retry = byId('retry');
    const reader = byId('reader'), body = byId('body'), recap = byId('recap'), list = byId('floor-list');
    const history = byId('history'), historyTitle = byId('history-title'), members = byId('members'), excerpt = byId('excerpt');
    const back = byId('back'), previous = byId('prev'), next = byId('next'), floorInput = byId('floor');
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
    floorInput.setAttribute('aria-label', C.floorLabel);
    floorInput.placeholder = C.floorLabel;
    close.textContent = C.close;
    back.textContent = C.back;
    retry.textContent = C.retry;
    byId('jump').textContent = C.jump;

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
        if (!reading) {
            recap.onclick = null;
            list.removeAttribute('aria-busy');
        }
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
        state.read?.proseResize?.disconnect();
        state.space?.dispose();
        state.canvas?.remove();
        if (notify) send(DREAM_FRAME.close, { session: state.session });
        setReading(false);
        reader.replaceChildren(body, recap, list);
        body.replaceChildren();
        list.replaceChildren();
        members.replaceChildren();
        excerpt.textContent = '';
        history.hidden = true;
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
    // Stream the first visit. For subsequent views, keep the old floor intact until the replacement is complete.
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
        const state = { session: ++serial, identity: identity(), pending: new Map(), frame: 0, floor: null, last: -1, transition: true };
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
        state.last = data.last;
        if (state.floor == null && !data.rows.length && data.next == null) {
            state.space?.add([], true);
            notice(C.empty);
            return;
        }
        state.space ??= state.makeSpace({
            stage, canvas: state.canvas, hits, label: C.unlabelled,
            onRead: id => read(state, id), onNearby: ids => captions(state, ids),
            onLoss: () => {
                if (!same(state)) return;
                closeRead(state, false);
                history.hidden = true;
                stage.inert = true;
                state.lost = true;
                notice(C.loss, open);
                retry.focus({ preventScroll: true });
            },
        });
        if (!state.space) { notice(C.unavailable); return; }
        notice('');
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
            history.hidden = page.floor == null;
            applyPage(state, page);
            if (page.history) renderHistory(state, page.history);
            if (selection && selection === state.read) {
                if (page.detail) await selection.update?.(page.detail);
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
    async function captions(state, ids) {
        if (!same(state) || state.captionJob?.frame === state.frame) return;
        const frame = state.frame;
        const job = { frame };
        state.captionJob = job;
        try {
            const values = await request(state, 'captions', { ids, floor: state.floor });
            if (same(state, frame) && values) state.space.captions(values);
        } catch (cause) {
            if (same(state, frame)) {
                state.space.captions(ids.map(id => [id, null]));
                error(state, cause, open);
            }
        } finally {
            if (state.captionJob === job) state.captionJob = null;
        }
    }
    function createReadingBody(state) {
        let main, sources, current, event, expanded = false;
        const selection = state.read;
        function showPart(part, focus = false) {
            if (current !== part) expanded = false;
            current = part;
            const index = sources.indexOf(part);
            selection.proseResize?.disconnect();
            body.replaceChildren();
            if (index >= 0) {
                const pages = text('div', '', 'dream-pages');
                const backToMain = button(C.returnToMemory, () => showPart(main, true));
                if (sources.length > 1) {
                    const prev = button('‹', () => showPart(sources[index - 1], true));
                    const next = button('›', () => showPart(sources[index + 1], true));
                    label(prev, C.prevPart);
                    label(next, C.nextPart);
                    prev.disabled = index === 0;
                    next.disabled = index === sources.length - 1;
                    pages.append(prev, text('span', `${index + 1} / ${sources.length}`), next);
                }
                pages.append(backToMain);
                body.append(pages);
            }
            if (part.title) body.append(text('h2', part.title));
            if (part !== event || !part.title) {
                const heading = part === event ? C.event : part.anchor ? C.anchor
                    : [C.excerpt, part.author, Number.isInteger(part.floor) ? C.floor(part.floor + 1) : ''].filter(Boolean).join(' · ');
                body.append(text('small', heading, 'dream-source'));
            }
            if (part.status) body.append(text('p', C[part.status], 'dream-source'));
            if (part.text) {
                const prose = text('p', part.text);
                const more = button('', () => {
                    expanded = !expanded;
                    updateLength();
                    if (!expanded) reader.scrollTop = 0;
                });
                function updateLength() {
                    prose.classList.toggle('dream-short', !expanded);
                    more.textContent = expanded ? C.collapse : C.expand;
                    more.setAttribute('aria-expanded', String(expanded));
                    more.hidden = !expanded && prose.scrollHeight <= prose.clientHeight + 1;
                }
                body.append(prose, more);
                updateLength();
                selection.proseResize = new ResizeObserver(updateLength);
                selection.proseResize.observe(prose);
            }
            if (index < 0 && sources.length) {
                body.append(button(event ? C.sources : C.otherExcerpts, () => showPart(sources[0], true)));
            }
            if (focus) {
                reader.scrollTop = 0;
                body.querySelector('button:not([disabled]):not([hidden])')?.focus({ preventScroll: true });
            }
        }
        return function renderReadText(data) {
            const wasMain = current === main;
            event = data.event;
            const line = state.space.captionFor(data.id);
            const matching = line && data.parts.find(part => !part.anchor && part.text?.includes(line));
            main = event || matching || data.parts.find(part => part.text) || data.parts[0];
            sources = data.parts.filter(part => part !== main && part !== matching);
            if (matching && matching !== main) sources.unshift(matching);
            current = wasMain ? main : sources.find(part =>
                part.text === current.text && part.floor === current.floor && part.anchor === current.anchor && part.status === current.status);
            showPart(current ?? main);
            recap.hidden = data.count === 0;
            recap.textContent = `${C.recap} · ${C.recurrences(data.count)}`;
        };
    }
    function renderRead(state, data) {
        list.replaceChildren();
        list.hidden = true;
        recap.setAttribute('aria-expanded', 'false');
        const selection = state.read;
        const renderReadText = createReadingBody(state);
        renderReadText(data);
        let pageTicket = 0, pageOffset = 0;
        const seek = document.createElement('form');
        seek.className = 'dream-recall-seek';
        const input = document.createElement('input');
        input.type = 'number';
        input.inputMode = 'numeric';
        input.min = '1';
        input.max = String((state.floor ?? state.last) + 1);
        input.required = true;
        input.setAttribute('aria-label', C.floorLabel);
        input.placeholder = C.floorLabel;
        const go = text('button', C.jump);
        go.type = 'submit';
        seek.append(input, go);
        seek.onsubmit = e => {
            e.preventDefault();
            return lookBack(state, input.valueAsNumber - 1);
        };
        async function showPage(offset, focus, updating = false) {
            pageOffset = offset;
            const ticket = ++pageTicket;
            const current = () => same(state) && state.read === selection && !list.hidden && ticket === pageTicket;
            list.setAttribute('aria-busy', 'true');
            try {
                const page = await request(state, 'recalls', { id: data.id, floor: state.floor, offset });
                if (!current() || !page) return;
                const floors = page.floors.map(floor => button(C.floor(floor + 1), () => lookBack(state, floor)));
                const newer = page.previous == null ? null : button(C.newer, () => showPage(page.previous, true));
                const older = page.next == null ? null : button(C.older, () => showPage(page.next, true));
                const focused = document.activeElement;
                const wasInList = updating && list.contains(focused);
                list.replaceChildren(seek, ...[newer, ...floors, older].filter(Boolean));
                if (focus) (floors[0] ?? recap).focus({ preventScroll: true });
                else if (wasInList) (focused.isConnected ? focused : floors[0] ?? recap).focus({ preventScroll: true });
                if (!updating) list.scrollIntoView({ block: 'start' });
            } catch (cause) {
                if (!current()) return;
                report(cause);
                list.replaceChildren(seek, text('p', C.failed), button(C.retry, () => showPage(offset, true)));
            } finally {
                if (current()) list.removeAttribute('aria-busy');
            }
        }
        recap.onclick = () => {
            if (!list.hidden) {
                pageTicket++;
                list.hidden = true;
                list.removeAttribute('aria-busy');
                recap.setAttribute('aria-expanded', 'false');
                return;
            }
            list.replaceChildren(seek);
            list.hidden = false;
            recap.setAttribute('aria-expanded', 'true');
            return showPage(0, false);
        };
        selection.update = async latest => {
            const position = reader.scrollTop;
            renderReadText(latest);
            input.max = String((state.floor ?? state.last) + 1);
            if (!list.hidden) await showPage(pageOffset, false, true);
            if (state.read === selection) reader.scrollTop = position;
        };
        reader.scrollTop = 0;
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
        recap.hidden = true;
        list.hidden = true;
        setReading(true);
        state.space.aim(id, true);
        close.focus({ preventScroll: true });
        try {
            const data = await request(state, 'read', { floor: state.floor, id });
            if (!same(state) || state.read !== selection) return;
            if (!data) throw new Error('Dream memory is no longer in view');
            renderRead(state, data);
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
        if (focus && readState.jump != null && state.transition === readState.jump) {
            state.frame++;
            state.transition = null;
        }
        state.read = null;
        readState.proseResize?.disconnect();
        setReading(false);
        body.replaceChildren();
        list.replaceChildren();
        if (focus) (state.floor != null ? back : exit).focus({ preventScroll: true });
        state.space.restore(readState.camera, focus ? readState.id : null);
    }
    function renderHistory(state, data) {
        state.space.captions(data.members.map(({ id, caption }) => [id, caption]));
        historyTitle.textContent = C.floor(data.floor + 1);
        floorInput.max = state.last + 1;
        previous.disabled = data.floor <= 0;
        next.disabled = data.floor >= state.last;
        excerpt.textContent = data.excerpt;
        excerpt.hidden = !data.excerpt;
        members.replaceChildren(...(data.members.length ? data.members.map(item =>
            button(state.space.inscription(item.caption) || item.caption?.title || C.unnamed, () => state.space.aim(item.id, false)))
            : [text('p', data.recorded ? C.noMemories : C.unrecorded)]));
        history.hidden = false;
    }
    async function lookBack(state, floor) {
        if (!same(state) || !Number.isInteger(floor) || floor < 0 || floor > state.last) return;
        const frame = ++state.frame;
        state.transition = frame;
        if (state.read) state.read.jump = frame;
        try {
            const [data, page] = await Promise.all([request(state, 'history', { floor }), request(state, 'view', { floor, offset: 0 })]);
            if (!same(state, frame) || !data || !page) return;
            await pages(state, frame, page, floor);
            if (!same(state, frame)) return;
            state.last = page.last;
            if (!state.backCamera) state.backCamera = state.read?.camera || state.space.copyCamera();
            closeRead(state, false);
            state.floor = floor;
            state.space.add(page.rows, true);
            state.space.pulse();
            renderHistory(state, data);
            floorInput.value = '';
            history.scrollTop = 0;
            notice('');
            if (!history.contains(document.activeElement)) back.focus({ preventScroll: true });
        } catch (cause) {
            if (same(state, frame)) error(state, cause, () => lookBack(state, floor));
        } finally {
            if (state.transition === frame) state.transition = null;
            await refresh(state);
        }
    }
    async function backToNow(state) {
        const frame = ++state.frame;
        state.transition = frame;
        try {
            const page = await request(state, 'view', { floor: null, offset: 0 });
            if (!same(state, frame) || !page) return;
            await pages(state, frame, page, null);
            if (!same(state, frame)) return;
            state.last = page.last;
            history.hidden = true;
            state.floor = null;
            state.space.add(page.rows, true);
            state.space.restore(state.backCamera);
            state.backCamera = null;
            notice('');
            exit.focus({ preventScroll: true });
        } catch (cause) {
            if (same(state, frame)) error(state, cause, () => backToNow(state));
        } finally {
            if (state.transition === frame) state.transition = null;
            await refresh(state);
        }
    }
    function escape() {
        const state = active;
        if (state?.lost) teardown();
        else if (state?.read) closeRead(state);
        else if (state?.floor != null) return backToNow(state);
        else teardown();
    }

    entry.onclick = open;
    exit.onclick = () => teardown();
    close.onclick = () => { if (active) closeRead(active); };
    back.onclick = () => active && backToNow(active);
    previous.onclick = () => active && lookBack(active, active.floor - 1);
    next.onclick = () => active && lookBack(active, active.floor + 1);
    byId('seek').onsubmit = e => {
        e.preventDefault();
        if (active) return lookBack(active, floorInput.valueAsNumber - 1);
    };
    dialog.oncancel = e => { e.preventDefault(); return escape(); };
    dialog.onkeydown = e => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            return escape();
        } else if (e.key === 'Tab') {
            const focusable = [...dialog.querySelectorAll('button, input')].filter(el => !el.disabled && el.getClientRects().length);
            const boundary = e.shiftKey ? focusable.at(0) : focusable.at(-1);
            if (document.activeElement === boundary) {
                e.preventDefault();
                (e.shiftKey ? focusable.at(-1) : focusable.at(0))?.focus();
            }
        } else if (e.target.tagName !== 'INPUT' && active?.space?.key(e.key)) {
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
