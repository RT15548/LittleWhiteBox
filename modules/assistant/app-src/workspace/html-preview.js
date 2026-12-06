import { PAGE_VIEW_COPY as C } from '../../../live-page-inspection/page-view-copy.js';
import { storedCardWorkspacePath } from '../../../card-workspace/paths.js';

// Serialized into the opaque-origin document; all DOM checks run in its own viewport.
function installPreviewBridge(documentId) {
    function click(selector) {
        const matches = document.querySelectorAll(selector);
        const control = matches[0];
        if (matches.length !== 1 || typeof control.click !== 'function') return 'noControl';
        const disabled = ':disabled, [inert], [aria-disabled="true" i]';
        if (control.closest(disabled)) return 'disabledControl';
        if (!control.getClientRects().length || getComputedStyle(control).visibility !== 'visible') return 'hiddenControl';
        for (let node = control; node; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (style.opacity === '0' || style.contentVisibility === 'hidden') return 'hiddenControl';
        }
        control.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
        for (const rect of control.getClientRects()) {
            const left = Math.max(0, rect.left), right = Math.min(innerWidth, rect.right);
            const top = Math.max(0, rect.top), bottom = Math.min(innerHeight, rect.bottom);
            if (right <= left || bottom <= top) continue;
            for (const x of [0.5, 0.1, 0.9]) for (const y of [0.5, 0.1, 0.9]) {
                const clientX = left + (right - left) * x, clientY = top + (bottom - top) * y;
                const hit = document.elementFromPoint(clientX, clientY);
                if (!control.contains(hit) || hit.closest(disabled)) continue;
                hit.dispatchEvent(new MouseEvent('click', { view: window, bubbles: true, cancelable: true, composed: true, clientX, clientY, detail: 1 }));
                return null;
            }
        }
        return 'unreachableControl';
    }
    // eslint-disable-next-line no-restricted-syntax -- Only the immediate parent can send a command; replies stay on its private port.
    window.addEventListener('message', event => {
        if (event.source !== parent || event.data?.type !== 'preview-connect' || !event.ports[0]) return;
        const port = event.ports[0];
        port.postMessage({ documentId });
        port.onmessage = async ({ data }) => {
            try {
                if (data.type === 'viewport') {
                    const root = document.scrollingElement;
                    if (data.top !== undefined && (data.ifTop === undefined || data.ifTop === root.scrollTop)) {
                        window.scrollTo({ top: data.top, behavior: 'instant' });
                    }
                    port.postMessage({ viewport: { top: root.scrollTop, height: root.scrollHeight, viewportHeight: innerHeight } });
                } else {
                    await new Promise(resolve => window.requestAnimationFrame(() => window.requestAnimationFrame(resolve)));
                    port.postMessage({ error: click(data.selector) });
                }
            }
            catch { port.postMessage({ error: 'noControl' }); }
            finally { port.close(); }
        };
    });
}

const mounts = new WeakMap();
export function isPreviewFile(path) { return /\.html$/i.test(path || ''); }

export function mountHtmlPreview(mount, file) {
    const previous = mounts.get(mount);
    if (previous?.path === file.path && previous.content === file.content) return previous;
    return createPreview(mount, file);
}

function createPreview(mount, file) {
    const frame = document.createElement('iframe');
    frame.title = file.path;
    frame.setAttribute('sandbox', 'allow-scripts allow-forms');
    frame.referrerPolicy = 'no-referrer';
    const id = crypto.getRandomValues(new Uint32Array(4)).join('-');
    const ready = new Promise(resolve => frame.addEventListener('load', resolve, { once: true }));
    const content = String(file.content ?? '');
    const doctype = content.match(/^\s*<!doctype\s+html[^>]*>/i)?.[0] || '';
    const policy = "default-src 'none'; script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; img-src data: https:; font-src data: https:; media-src data: https:; frame-src https:; base-uri about:; form-action 'none'";
    frame.srcdoc = (doctype || '<!doctype html>') + '<meta http-equiv="Content-Security-Policy" content="' + policy + '"><base href="about:srcdoc"><script>(' + installPreviewBridge.toString() + ')(' + JSON.stringify(id) + ')</script>' + content.slice(doctype.length);
    const view = { path: file.path, content: file.content, frame, ready, mount, id,
        isCurrent: () => frame.isConnected && mount.contains(frame),
        isShowingFile: () => mount.isConnected && mounts.get(mount)?.path === file.path,
        viewport: (top, ifTop) => contactPreview(view, { type: 'viewport', top, ifTop }) };
    mounts.set(mount, view);
    mount.replaceChildren(frame);
    return view;
}

export function openHtmlPreview(doc, path, reveal) {
    if (!isPreviewFile(path) || !path.startsWith('local/')) throw Error(C.previewMissing);
    path = storedCardWorkspacePath(path);
    const current = () => mounts.get(doc.querySelector('[data-workspace-html-preview]'));
    if (current()?.path !== path && !reveal(path, { reveal: true, viewerMode: 'current' })) throw Error(C.previewMissing);
    const view = current();
    if (!view || view.path !== path) throw Error(C.previewMissing);
    return view;
}

async function contactPreview(view, command) {
    if (!view.isCurrent()) throw Error(C.changed);
    const channel = new MessageChannel();
    let timer, active = true;
    try {
        const result = new Promise((resolve, reject) => {
            let connected = false;
            timer = setTimeout(() => {
                reject(Error(connected ? C.clickUnconfirmed : C.changed));
            }, 3000);
            channel.port1.onmessage = ({ data }) => {
                if (connected) {
                    if (data.error) reject(Error(C[data.error]));
                    else if (!view.isCurrent()) reject(Error(C.changed));
                    else resolve(data.viewport ?? { ok: true });
                } else if (data?.documentId !== view.id) reject(Error(C.changed));
                else if (!view.isCurrent()) reject(Error(C.changed));
                else { connected = true; channel.port1.postMessage(command); }
            };
            // Only commands need the script. A visible screenshot never waits for page load.
            void view.ready.then(() => {
                if (!active) return;
                if (!view.isCurrent()) throw Error(C.changed);
                // eslint-disable-next-line no-restricted-syntax -- This sandboxed window has an opaque origin.
                view.frame.contentWindow.postMessage({ type: 'preview-connect' }, '*', [channel.port2]);
            }).catch(reject);
        });
        return await result;
    } finally { active = false; clearTimeout(timer); channel.port1.close(); }
}

export function clickHtmlPreview(view, selector) { return contactPreview(view, { selector }); }
