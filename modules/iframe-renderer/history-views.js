import { markIframeSource } from './code-blocks.js';
import { resizeViews } from './view-sizing.js';

const LOAD_LABEL = '点击加载界面';
const RETRY_LABEL = '加载失败，点击重试';
const LOAD_CLASS = 'xb-load-history-view';
const READING_MARGIN = 600;
const JUMP_GRACE_MS = 5_000;

const CODE_VIEW = 'xb-code-view';
export const CODE_VIEW_SELECTOR = '.' + CODE_VIEW;

export function createHistoryViews({ policyFor, mount, release, hash }) {
    // A host repaint can detach the frame without calling the renderer.
    // Never carry a manual request to another block or another chat.
    let manual = new WeakMap();
    let observer;

    function track(iframe, pre) {
        const chat = pre.closest('#chat');
        if (!chat) return;
        observer ??= new chat.ownerDocument.defaultView.IntersectionObserver(entries => {
            // A quick round trip can queue both an exit and a return together.
            const latest = new Map(entries.map(entry => [entry.target, entry.isIntersecting]));
            for (const [target, isIntersecting] of latest) {
                const request = manual.get(target);
                if (!request) continue;
                if (!target.isConnected || !request.pre.isConnected) {
                    forget(target);
                    release(target);
                } else if (isIntersecting) {
                    request.seen = true;
                } else if (request.seen) {
                    forget(target);
                    refresh(request.pre);
                }
            }
        }, { root: chat, rootMargin: `${READING_MARGIN}px 0px` });
        const source = pre.querySelector(':scope > code')?.textContent;
        manual.set(iframe, { pre, source, seen: false, waitUntil: Date.now() + JUMP_GRACE_MS });
        observer.observe(iframe);
    }

    function keepManual(iframe, pre, html) {
        const request = manual.get(iframe);
        if (!request || request.pre !== pre || request.source !== html) return false;
        if (request.seen || Date.now() < request.waitUntil) return true;
        // The next ordinary scan retires an abandoned jump. An intersection
        // notification can still be queued when the reader has just arrived.
        const root = pre.closest('#chat')?.getBoundingClientRect();
        const rect = iframe.getBoundingClientRect();
        if (root?.height && rect.height && rect.bottom >= root.top - READING_MARGIN && rect.top <= root.bottom + READING_MARGIN) return true;
        forget(iframe);
        return false;
    }

    function forget(iframe) {
        if (manual.delete(iframe)) observer.unobserve(iframe);
    }

    function slotFor(pre) {
        const previous = pre.previousElementSibling;
        if (previous?.matches(CODE_VIEW_SELECTOR)) return previous;
        const slot = pre.ownerDocument.createElement('div');
        slot.className = CODE_VIEW;
        pre.before(slot);
        return slot;
    }

    function clear(slot) {
        slot.classList.remove('xiaobaix-iframe-wrapper');
        delete slot.dataset.xbHash;
        for (const iframe of slot.querySelectorAll('iframe.xiaobaix-iframe')) {
            forget(iframe);
            release(iframe);
        }
        slot.replaceChildren();
    }

    function show(html, pre, requested) {
        const slot = slotFor(pre);
        const render = () => mountView(slot, html, pre, requested);
        return requested || slot.firstElementChild ? resizeViews([slot], render) : render();
    }

    function mountView(slot, html, pre, requested) {
        clear(slot);
        slot.classList.add('xiaobaix-iframe-wrapper');
        slot.dataset.xbHash = hash(html);
        const iframe = mount(html, pre, slot);
        if (iframe) {
            if (requested) track(iframe, pre);
        } else {
            clear(slot);
            defer(slot, pre, true);
        }
        return iframe;
    }

    function refresh(pre, requested = false) {
        const code = pre.querySelector(':scope > code');
        const policy = policyFor(pre);
        if (code && policy) reconcile(code, policy, requested);
    }

    function reconcile(code, policy, requested = false) {
        const pre = code.parentElement;
        const previous = pre.previousElementSibling;
        const slot = previous?.matches(CODE_VIEW_SELECTOR) ? previous : null;
        if (!markIframeSource(code) || !policy.ready) {
            if (slot) remove(slot);
            return;
        }
        const html = code.textContent;
        const iframe = slot?.querySelector('iframe.xiaobaix-iframe');
        if (keepManual(iframe, pre, html)) return;
        if (!requested && !policy.auto) {
            defer(slot || slotFor(pre), pre);
            return;
        }
        if (iframe && slot.dataset.xbHash === hash(html)) return;
        show(html, pre, requested);
    }

    function remove(slot) {
        clear(slot);
        slot.remove();
    }

    function defer(wrapper, pre, failed = false) {
        if (wrapper.firstElementChild?.classList.contains(LOAD_CLASS)) return;
        const button = pre.ownerDocument.createElement('button');
        button.type = 'button';
        button.className = LOAD_CLASS;
        button.textContent = failed ? RETRY_LABEL : LOAD_LABEL;
        button.addEventListener('click', () => {
            if (button.isConnected && wrapper.nextElementSibling === pre) refresh(pre, true);
        });
        if (!wrapper.firstElementChild) {
            wrapper.append(button);
            return;
        }
        resizeViews([wrapper], () => {
            clear(wrapper);
            wrapper.append(button);
        });
    }

    function reset() {
        observer?.disconnect();
        observer = undefined;
        manual = new WeakMap();
    }

    return { open: (html, pre) => show(html, pre, true), refresh, reconcile, remove, reset };
}
