import { binding, cssVariable, isGallery, publicItem } from './model.js';
import { imageUrl } from './sprites.js';
import { checkBook, current, linkedBook, store, updates } from './service.js';

const selector = '[data-xb-image],[data-xb-background]';
const report = error => console.warn('[CardGallery]', error);

export function createRuntime(open) {
    let session, dismissed, disposed = false;
    const callbacks = new Set(), documents = new Map();
    const notice = document.createElement('aside');
    notice.className = 'lwb-gallery-notice';
    notice.setAttribute('role', 'status');
    function prompt(state, status) {
        notice.remove();
        if (state.avatar === dismissed || status.ready || !state.link) return;
        const message = document.createElement('span');
        message.textContent = !status.installed ? '此角色卡需要图片资源包'
            : status.missing.length ? '此角色卡缺少 ' + status.missing.length + ' 张图片' : '此角色卡需要新版图片资源包';
        notice.replaceChildren(message);
        for (const [text, run] of [
            ['导入资源包', () => open(true)], ['查看图库', () => open(false)],
            ['暂时忽略', () => { dismissed = state.avatar; notice.remove(); }],
        ]) {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = text;
            button.onclick = run;
            notice.append(button);
        }
        document.body.append(notice);
    }

    function render(root, state) {
        if (!state?.link || state !== session) return;
        const set = element => {
            if (!element.matches(selector)) return;
            const key = element.dataset.xbImage ?? element.dataset.xbBackground;
            const url = state.urls.get(key);
            if (element.hasAttribute('data-xb-image')) {
                if (url) element.setAttribute('src', url);
                else element.removeAttribute('src');
            } else element.style.backgroundImage = url ? 'url("' + url + '")' : '';
            element.toggleAttribute('data-xb-missing', !url);
        };
        if (root.matches?.(selector)) set(root);
        root.querySelectorAll?.(selector).forEach(set);
    }

    function observe(doc) {
        if (!doc?.documentElement || documents.has(doc) || !session.status) return;
        const style = doc.documentElement.style;
        const variables = [];
        for (const [key, url] of session.urls) {
            const variable = cssVariable(key);
            style.setProperty(variable, 'url("' + url + '")');
            variables.push(variable);
        }
        const observer = new MutationObserver(records => {
            for (const record of records) {
                if (record.type === 'attributes') render(record.target, session);
                for (const node of record.addedNodes) if (node.nodeType === 1) render(node, session);
            }
            for (const [page, watcher] of documents) {
                if (page !== document && !page.defaultView?.frameElement?.isConnected) {
                    watcher.disconnect();
                    documents.delete(page);
                }
            }
        });
        observer.observe(doc, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-xb-image', 'data-xb-background'] });
        documents.set(doc, { disconnect() {
            observer.disconnect();
            for (const variable of variables) style.removeProperty(variable);
        } });
        render(doc, session);
    }

    function onLoad(event) {
        if (event.target?.matches?.('iframe.xiaobaix-iframe') && session?.link) observe(event.target.contentDocument);
    }

    async function refresh(state) {
        const signal = state.controller.signal;
        const book = state.link && linkedBook(await store.list(state.link.id, signal), state.link);
        const status = await checkBook(book, state.link, false, signal);
        if (session !== state || disposed || current()?.avatar !== state.avatar) return;
        state.book = book;
        state.status = status;
        const items = book?.items.filter(item => !status.missing.includes(item.key)) ?? [];
        // CSS custom properties can be referenced without a matching DOM
        // node. Create handles only, never decode or arrayBuffer all images.
        for (let i = 0; i < items.length; i += 24) {
            signal.throwIfAborted();
            await Promise.all(items.slice(i, i + 24).map(async item => {
                const url = store.url ? await store.url(book, item) : imageUrl(book, item);
                if (!url) return;
                if (signal.aborted) URL.revokeObjectURL(url);
                else state.urls.set(item.key, new URL(url, location.origin).href);
            }));
        }
        signal.throwIfAborted();
        if (state.link) {
            observe(document);
            for (const frame of document.querySelectorAll('iframe.xiaobaix-iframe')) observe(frame.contentDocument);
        }
        prompt(state, status);
        for (const callback of callbacks) {
            try { Promise.resolve(callback(structuredClone(status))).catch(report); }
            catch (error) { report(error); }
        }
    }

    function clearSession() {
        session?.controller.abort();
        for (const url of session?.urls.values() ?? []) if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    }

    function reset() {
        const card = current(), link = binding(card);
        if (session?.avatar !== card?.avatar) {
            dismissed = undefined;
            for (const doc of documents.keys()) {
                for (const element of doc.querySelectorAll(selector)) {
                    if (element.hasAttribute('data-xb-image')) element.removeAttribute('src');
                    else element.style.backgroundImage = '';
                }
            }
        }
        clearSession();
        const state = { avatar: card?.avatar, link: isGallery(link) ? link : undefined, urls: new Map(), controller: new AbortController() };
        notice.remove();
        for (const watcher of documents.values()) watcher.disconnect();
        documents.clear();
        session = state;
        state.ready = Promise.resolve().then(() => refresh(state));
        state.ready.catch(error => {
            if (state.controller.signal.aborted) return;
            report(error);
            if (session === state && !disposed) toastr.warning('角色卡图库读取失败，请打开图库重试。');
        });
    }
    async function ready() {
        if (disposed) throw new Error('角色卡图库已关闭。');
        const card = current();
        if (!session || session.avatar !== card?.avatar || session.link !== (isGallery(binding(card)) ? binding(card) : undefined)) reset();
        const state = session;
        await state.ready;
        if (state !== session || disposed || current()?.avatar !== state.avatar) throw new Error('角色卡已切换。');
        return state;
    }
    const api = Object.freeze({
        getStatus: async () => structuredClone((await ready()).status),
        list: async ({ group } = {}) => ((await ready()).book?.items ?? []).filter(item => group === undefined || item.group === group).map(publicItem),
        groups: async () => [...((await ready()).book?.groups ?? [])],
        url: async key => (await ready()).urls.get(key),
        has: async key => (await ready()).urls.has(key),
        info: async key => (await api.list()).find(item => item.key === key),
        async get(key) {
            const state = await ready();
            const item = state.book?.items.find(row => row.key === key);
            if (!item || !state.urls.has(key)) return;
            const bytes = await store.read(state.book, item, state.controller.signal);
            if (state === session && !disposed) return new Blob([bytes], { type: item.mime });
        },
        onChange(callback) {
            callbacks.add(callback);
            return () => callbacks.delete(callback);
        },
    });
    updates.addEventListener('changed', reset);
    document.addEventListener('load', onLoad, true);
    return { api, reset, dispose() {
        disposed = true;
        clearSession();
        notice.remove();
        callbacks.clear();
        updates.removeEventListener('changed', reset);
        document.removeEventListener('load', onLoad, true);
        for (const watcher of documents.values()) watcher.disconnect();
        documents.clear();
    } };
}
