import { DOMPurify } from '../../../../../lib.js';
import { extension_settings, getContext } from '../../../../extensions.js';
import { IFRAME_SOURCE, extractExternalUrl, isMessageInRenderWindow, markFormattedCode } from './iframe-renderer/code-blocks.js';
import { CODE_VIEW_SELECTOR, createHistoryViews } from './iframe-renderer/history-views.js';
import { createHeightUpdates, preserveHistoryPosition, resizeViews } from './iframe-renderer/view-sizing.js';
import { createExternalLoads } from './iframe-renderer/external-loads.js';
import { createModuleEvents, event_types } from "../core/event-manager.js";
import { EXT_ID } from "../core/constants.js";
import { xbLog, CacheRegistry } from "../core/debug-core.js";
import { replaceXbGetVarInString } from "./variables/var-commands.js";
import { executeSlashCommand } from "../core/slash-command.js";
import { default_user_avatar, default_avatar } from "../../../../../script.js";
import { getIframeBaseScript, getWrapperScript } from "../core/wrapper-inline.js";
import { postToIframe, getIframeTargetOrigin, getTrustedOrigin } from "../core/iframe-messaging.js";
import { observeBackgroundTask } from '../shared/common/async-errors.js';
import { instrumentPageHtml } from './live-page-inspection/instrument.ts';
import { startLivePageInspection, clearLivePageInspection, stopLivePageInspection } from './live-page-inspection/service.ts';

const MODULE_ID = 'iframeRenderer';
const events = createModuleEvents(MODULE_ID);
const FORMAT_HOOK = 'afterSanitizeAttributes';
const historyViews = createHistoryViews({
    policyFor: blockPolicy,
    mount: mountBlock,
    release: releaseBlock,
    hash: djb2,
});

let isGenerating = false;
// Reformatting a message removes its old iframe without calling our renderer.
// The mapping must not keep that detached window and document alive.
let winMap = new WeakMap();
const heightUpdates = createHeightUpdates();
const blobUrls = new WeakMap();
const externalLoads = createExternalLoads();
const hashToBlobUrl = new Map();
const hashToBlobBytes = new Map();
const blobLRU = [];
const BLOB_CACHE_LIMIT = 32;
let messageListenerBound = false;
let leasedRuntimeCount = 0;

CacheRegistry.register(MODULE_ID, {
    name: 'Blob URL 缓存',
    getSize: () => hashToBlobUrl.size,
    getBytes: () => {
        let bytes = 0;
        hashToBlobBytes.forEach(v => { bytes += Number(v) || 0; });
        return bytes;
    },
    clear: () => {
        clearBlobCaches();
        hashToBlobBytes.clear();
    },
    getDetail: () => Array.from(hashToBlobUrl.keys()),
});

function getSettings() {
    return extension_settings[EXT_ID] || {};
}

function djb2(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) {
        h = ((h << 5) + h) ^ str.charCodeAt(i);
    }
    return (h >>> 0).toString(16);
}

function generateUniqueId() {
    return `xiaobaix-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}

function setIframeBlobHTML(iframe, fullHTML, codeHash) {
    const existing = hashToBlobUrl.get(codeHash);
    if (existing) {
        iframe.src = existing;
        blobUrls.set(iframe, existing);
        return;
    }
    const blob = new Blob([fullHTML], { type: 'text/html' });
    const url = URL.createObjectURL(blob);
    iframe.src = url;
    blobUrls.set(iframe, url);
    hashToBlobUrl.set(codeHash, url);
    try { hashToBlobBytes.set(codeHash, blob.size || 0); } catch (caughtError) { console.warn({ source: import.meta.url, operation: "setIframeBlobHTML" }, caughtError); }
    blobLRU.push(codeHash);
    while (blobLRU.length > BLOB_CACHE_LIMIT) {
        const old = blobLRU.shift();
        const u = hashToBlobUrl.get(old);
        hashToBlobUrl.delete(old);
        hashToBlobBytes.delete(old);
        try { URL.revokeObjectURL(u); } catch (e) { console.warn({ source: import.meta.url, operation: "setIframeBlobHTML" }, e); }
    }
}

function releaseIframeBlob(iframe) {
    try {
        blobUrls.delete(iframe);
    } catch (e) { console.warn({ source: import.meta.url, operation: "releaseIframeBlob" }, e); }
}

export function clearBlobCaches() {
    try { xbLog.info(MODULE_ID, '清空 Blob 缓存'); } catch (error) { console.warn({ source: import.meta.url, operation: 'clearBlobCaches' }, error); }
    hashToBlobUrl.forEach(u => { try { URL.revokeObjectURL(u); } catch (caughtError) { console.warn({ source: import.meta.url, operation: "clearBlobCaches" }, caughtError); } });
    hashToBlobUrl.clear();
    hashToBlobBytes.clear();
    blobLRU.length = 0;
}

function buildResourceHints(html) {
    const urls = Array.from(new Set((html.match(/https?:\/\/[^"'()\s]+/gi) || [])
        .map(u => { try { return new URL(u).origin; } catch { return null; } })
        .filter(Boolean)));
    let hints = "";
    const maxHosts = 6;
    for (let i = 0; i < Math.min(urls.length, maxHosts); i++) {
        const origin = urls[i];
        hints += `<link rel="dns-prefetch" href="${origin}">`;
        hints += `<link rel="preconnect" href="${origin}" crossorigin>`;
    }
    let preload = "";
    const font = (html.match(/https?:\/\/[^"'()\s]+\.(?:woff2|woff|ttf|otf)/i) || [])[0];
    if (font) {
        const type = font.endsWith(".woff2") ? "font/woff2" : font.endsWith(".woff") ? "font/woff" : font.endsWith(".ttf") ? "font/ttf" : "font/otf";
        preload += `<link rel="preload" as="font" href="${font}" type="${type}" crossorigin fetchpriority="high">`;
    }
    const css = (html.match(/https?:\/\/[^"'()\s]+\.css/i) || [])[0];
    if (css) {
        preload += `<link rel="preload" as="style" href="${css}" crossorigin fetchpriority="high">`;
    }
    const img = (html.match(/https?:\/\/[^"'()\s]+\.(?:png|jpg|jpeg|webp|gif|svg)/i) || [])[0];
    if (img) {
        preload += `<link rel="preload" as="image" href="${img}" crossorigin fetchpriority="high">`;
    }
    return hints + preload;
}

async function fetchExternalHtml(url, signal) {
    try {
        const r = await fetch(url, { mode: 'cors', signal });
        if (r.ok) return await r.text();
    } catch (error) {
        if (!signal?.aborted) console.warn({ source: import.meta.url, operation: 'fetchExternalHtml' }, error);
    }
    return null;
}

async function loadExternalUrl(iframe, url, settings, { signal, scheduleTimeout = setTimeout, isCurrent = () => !signal.aborted }) {
    try {
        iframe.srcdoc = '<!DOCTYPE html><html><body style="display:flex;justify-content:center;align-items:center;height:100px;color:#888;font-family:sans-serif;background:transparent">加载中...</body></html>';

        let html = await fetchExternalHtml(url, signal);
        if (!isCurrent()) return;

        if (html && settings.variablesCore?.enabled && typeof replaceXbGetVarInString === 'function') {
            try {
                html = replaceXbGetVarInString(html);
            } catch (e) {
                console.warn('xbgetvar 宏替换失败:', e);
            }
        }

        if (html) {
            setIframeContent(iframe, html, settings);
            scheduleTimeout(() => {
                if (!isCurrent()) return;
                try {
                    const targetOrigin = getIframeTargetOrigin(iframe);
                    postToIframe(iframe, { type: 'probe' }, null, targetOrigin);
                } catch (e) { console.warn({ source: import.meta.url, operation: "loadExternalUrl" }, e); }
            }, 100);
            return;
        }
    } catch (err) {
        if (!isCurrent()) return;
        console.error('[iframeRenderer] 外部URL加载失败:', err);
    }
    iframe.removeAttribute('srcdoc');
    iframe.src = url;
    const expand = () => { iframe.style.minHeight = '800px'; };
    if (iframe.parentElement?.matches(CODE_VIEW_SELECTOR)) resizeViews([iframe], expand);
    else expand();
    iframe.setAttribute('scrolling', 'auto');
}

function buildWrappedHtml(html) {
    const settings = getSettings();
    const origin = typeof location !== 'undefined' && location.origin ? location.origin : '';
    const baseTag = settings.useBlob ? `<base href="${origin}/">` : "";
    const headHints = buildResourceHints(html);
    const vhFix = `<style>html,body{height:auto!important;min-height:0!important;max-height:none!important}.profile-container,[style*="100vh"]{height:auto!important;min-height:600px!important}[style*="height:100%"]{height:auto!important;min-height:100%!important}</style>`;
    
    // 内联脚本，按顺序：wrapper(callGenerate) -> base(高度+STscript)
    const scripts = `<script>${getWrapperScript()}${getIframeBaseScript()}</script>`;
    
    if (html.includes('<html') && html.includes('</html')) {
        if (html.includes('<head>')) 
            return html.replace('<head>', `<head>${scripts}${baseTag}${headHints}${vhFix}`);
        if (html.includes('</head>')) 
            return html.replace('</head>', `${scripts}${baseTag}${headHints}${vhFix}</head>`);
        return html.replace('<body', `<head>${scripts}${baseTag}${headHints}${vhFix}</head><body`);
    }
    
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${scripts}
${baseTag}
${headHints}
${vhFix}
<style>html,body{margin:0;padding:0;background:transparent}</style>
</head>
<body>${html}</body></html>`;
}

function acquireLeasedRuntimeMessageListener() {
    if (!messageListenerBound) {
        // eslint-disable-next-line no-restricted-syntax -- messages require an exact live iframe winMap entry.
        window.addEventListener('message', handleIframeMessage);
        messageListenerBound = true;
    }
    leasedRuntimeCount += 1;
}

function releaseLeasedRuntimeMessageListener() {
    leasedRuntimeCount -= 1;
    if (leasedRuntimeCount === 0 && messageListenerBound) {
        window.removeEventListener('message', handleIframeMessage);
        messageListenerBound = false;
    }
}

function createRenderIframe() {
    startLivePageInspection();
    const iframe = document.createElement('iframe');
    iframe.id = generateUniqueId();
    iframe.className = 'xiaobaix-iframe';
    iframe.style.cssText = 'width:100%;border:none;background:transparent;overflow:hidden;height:0;margin:0;padding:0;display:block;contain:layout paint style;will-change:height;min-height:50px';
    iframe.setAttribute('frameborder', '0');
    iframe.setAttribute('scrolling', 'no');
    iframe.loading = 'eager';
    return iframe;
}

function holdRuntimePlaceholder(wrapper, iframe) {
    const existingHeight = Number(wrapper.dataset.ttRuntimePlaceholderHeight);
    if (existingHeight > 0) return true;
    if (!(iframe instanceof HTMLIFrameElement)) return false;

    const wrapperHeight = Math.ceil(wrapper.getBoundingClientRect().height);
    const iframeHeight = Math.ceil(iframe.getBoundingClientRect().height);
    if (wrapperHeight <= 0 || iframeHeight <= 0) return false;

    wrapper.dataset.ttRuntimePlaceholderHeight = String(wrapperHeight);
    wrapper.dataset.ttRuntimeIframeHeight = String(iframeHeight);
    wrapper.style.height = `${wrapperHeight}px`;
    wrapper.style.visibility = 'hidden';
    wrapper.setAttribute('inert', '');
    wrapper.setAttribute('aria-hidden', 'true');
    return true;
}

function releaseRuntimePlaceholder(wrapper, iframe) {
    const wrapperHeight = Number(wrapper.dataset.ttRuntimePlaceholderHeight);
    const iframeHeight = Number(wrapper.dataset.ttRuntimeIframeHeight);
    if (!(wrapperHeight > 0) || !(iframeHeight > 0)) return;

    iframe.style.height = `${iframeHeight}px`;
    delete wrapper.dataset.ttRuntimePlaceholderHeight;
    delete wrapper.dataset.ttRuntimeIframeHeight;
    wrapper.style.removeProperty('height');
    wrapper.style.removeProperty('visibility');
    wrapper.removeAttribute('inert');
    wrapper.removeAttribute('aria-hidden');
}

function setIframeContent(iframe, html, settings) {
    const full = instrumentPageHtml(buildWrappedHtml(html));
    if (settings.useBlob) {
        setIframeBlobHTML(iframe, full, djb2(html));
    } else {
        iframe.srcdoc = full;
    }
}

export function mountLeasedIframeRuntime({ source, signal }) {
    if (!(source instanceof HTMLPreElement) || !source.isConnected || !source.parentNode) {
        throw new Error('LittleWhiteBox leased runtime source is not a live <pre>');
    }

    const settings = getSettings();
    const code = source.querySelector(':scope > code');
    if (!code) throw new Error('LittleWhiteBox leased runtime source lost its <code>');
    const html = code.textContent || '';
    const externalUrl = extractExternalUrl(html);
    const controller = new AbortController();
    const timeouts = new Set();
    const animationFrames = new Set();
    const previousDisplay = source.style.display;
    const wrapper = getOrCreateWrapper(source);
    const hadPlaceholder = Number(wrapper.dataset.ttRuntimePlaceholderHeight) > 0;
    const iframe = createRenderIframe();
    let mappedWindow = null;
    let mappedRecord = null;
    let disposed = false;
    let pendingRuntimeHeight = 0;
    let heightFrame = null;
    let hostAbortBound = false;
    let messageListenerAcquired = false;

    const scheduleTimeout = (callback, delay) => {
        const id = setTimeout(() => {
            timeouts.delete(id);
            if (!controller.signal.aborted) callback();
        }, delay);
        timeouts.add(id);
        return id;
    };
    const scheduleHeight = (height) => {
        pendingRuntimeHeight = height;
        if (heightFrame !== null) return;
        heightFrame = requestAnimationFrame(() => {
            animationFrames.delete(heightFrame);
            heightFrame = null;
            if (!controller.signal.aborted) iframe.style.height = `${pendingRuntimeHeight}px`;
        });
        animationFrames.add(heightFrame);
    };
    const abort = () => controller.abort(signal.reason);

    const dispose = (preservePlaceholder) => {
        if (disposed) return;
        disposed = true;
        const placeholderHeld = preservePlaceholder && holdRuntimePlaceholder(wrapper, iframe);
        let firstError;
        const run = callback => {
            try { callback(); } catch (error) { firstError ??= error; }
        };

        run(() => controller.abort('runtime disposed'));
        if (hostAbortBound) run(() => signal.removeEventListener('abort', abort));
        timeouts.forEach(id => run(() => clearTimeout(id)));
        timeouts.clear();
        animationFrames.forEach(id => run(() => cancelAnimationFrame(id)));
        animationFrames.clear();
        heightFrame = null;
        if (mappedWindow && winMap.get(mappedWindow) === mappedRecord) {
            run(() => winMap.delete(mappedWindow));
        }
        run(() => { iframe.src = 'about:blank'; });
        run(() => iframe.removeAttribute('srcdoc'));
        // The extension-scoped 32-entry hash cache, not one runtime, owns URL revocation.
        run(() => releaseIframeBlob(iframe));
        run(() => iframe.remove());
        if (placeholderHeld) {
            run(() => { source.style.display = 'none'; });
        } else {
            run(() => wrapper.remove());
            run(() => { source.style.display = previousDisplay; });
        }
        if (messageListenerAcquired) run(releaseLeasedRuntimeMessageListener);

        if (firstError !== undefined) throw firstError;
    };

    try {
        signal.addEventListener('abort', abort, { once: true });
        hostAbortBound = true;
        acquireLeasedRuntimeMessageListener();
        messageListenerAcquired = true;
        wrapper.replaceChildren(iframe);
        mappedWindow = iframe.contentWindow;
        if (!mappedWindow) throw new Error('LittleWhiteBox leased iframe has no contentWindow');
        mappedRecord = { iframe, wrapper, scheduleHeight };
        winMap.set(mappedWindow, mappedRecord);

        if (externalUrl) {
            observeBackgroundTask(loadExternalUrl(iframe, externalUrl, settings, {
                signal: controller.signal,
                scheduleTimeout,
            }), { source: import.meta.url, operation: "mountLeasedIframeRuntime" });
        } else {
            let renderedHtml = html;
            if (settings.variablesCore?.enabled && typeof replaceXbGetVarInString === 'function') {
                try { renderedHtml = replaceXbGetVarInString(renderedHtml); } catch (error) {
                    console.warn('xbgetvar 宏替换失败:', error);
                }
            }
            setIframeContent(iframe, renderedHtml, settings);
            scheduleTimeout(() => {
                try {
                    const targetOrigin = getIframeTargetOrigin(iframe);
                    postToIframe(iframe, { type: 'probe' }, null, targetOrigin);
                } catch (caughtError) { console.warn({ source: import.meta.url, operation: "mountLeasedIframeRuntime" }, caughtError); }
            }, 0);
        }

        source.style.display = 'none';
        releaseRuntimePlaceholder(wrapper, iframe);
        return () => dispose(true);
    } catch (error) {
        try { dispose(hadPlaceholder); } catch (cleanupError) {
            const failure = new Error('LittleWhiteBox leased runtime activation and cleanup failed');
            failure.cause = error;
            failure.cleanupError = cleanupError;
            throw failure;
        }
        throw error;
    }
}

function getOrCreateWrapper(preEl) {
    let wrapper = preEl.previousElementSibling;
    if (!wrapper?.classList.contains('xiaobaix-iframe-wrapper')) {
        wrapper = document.createElement('div');
        wrapper.className = 'xiaobaix-iframe-wrapper';
        wrapper.style.cssText = 'margin:0;';
        preEl.parentNode.insertBefore(wrapper, preEl);
    }
    return wrapper;
}

function registerIframeMapping(iframe, wrapper) {
    const tryMap = () => {
        try {
            if (iframe && iframe.contentWindow) {
                winMap.set(iframe.contentWindow, { iframe, wrapper });
                return true;
            }
        } catch (e) { console.warn({ source: import.meta.url, operation: "tryMap" }, e); }
        return false;
    };
    if (tryMap()) return;
    let tries = 0;
    const t = setInterval(() => {
        tries++;
        if (tryMap() || tries > 20) clearInterval(t);
    }, 25);
}

function resolveAvatarUrls() {
    const origin = typeof location !== 'undefined' && location.origin ? location.origin : '';
    const toAbsUrl = (relOrUrl) => {
        if (!relOrUrl) return '';
        const s = String(relOrUrl);
        if (/^(data:|blob:|https?:)/i.test(s)) return s;
        if (s.startsWith('User Avatars/')) {
            return `${origin}/${s}`;
        }
        const encoded = s.split('/').map(seg => encodeURIComponent(seg)).join('/');
        return `${origin}/${encoded.replace(/^\/+/, '')}`;
    };
    const pickSrc = (selectors) => {
        for (const sel of selectors) {
            const el = document.querySelector(sel);
            if (el) {
                const highRes = el.getAttribute('data-izoomify-url');
                if (highRes) return highRes;
                if (el.src) return el.src;
            }
        }
        return '';
    };
    let user = pickSrc([
        '#user_avatar_block img',
        '#avatar_user img',
        '.user_avatar img',
        'img#avatar_user',
        '.st-user-avatar img'
    ]) || default_user_avatar;
    const m = String(user).match(/\/thumbnail\?type=persona&file=([^&]+)/i);
    if (m) {
        user = `User Avatars/${decodeURIComponent(m[1])}`;
    }
    const ctx = getContext?.() || {};
    const chId = ctx.characterId ?? ctx.this_chid;
    const ch = Array.isArray(ctx.characters) ? ctx.characters[chId] : null;
    let char = ch?.avatar || default_avatar;
    if (char && !/^(data:|blob:|https?:)/i.test(char)) {
        char = String(char).includes('/') ? char.replace(/^\/+/, '') : `characters/${char}`;
    }
    return { user: toAbsUrl(user), char: toAbsUrl(char) };
}

function handleIframeMessage(event) {
    const data = event.data || {};
    let rec = winMap.get(event.source);
    
    if (!rec || !rec.iframe) {
        const iframes = document.querySelectorAll('iframe.xiaobaix-iframe');
        for (const iframe of iframes) {
            if (iframe.contentWindow === event.source) {
                rec = { iframe, wrapper: iframe.parentElement };
                winMap.set(event.source, rec);
                break;
            }
        }
    }
    if (!rec?.iframe) return;
    
    if (typeof data.height === 'number') {
        const next = Math.max(0, Number(data.height) || 0);
        if (next < 1) return;
        if (rec.scheduleHeight) {
            rec.scheduleHeight(next);
            return;
        }
        heightUpdates.schedule(rec.iframe, next, data.force);
        return;
    }
    
    if (data && data.type === 'runCommand') {
        const replyOrigin = (typeof event.origin === 'string' && event.origin) ? event.origin : getTrustedOrigin();
        executeSlashCommand(data.command)
            .then(result => event.source.postMessage({
                source: 'xiaobaix-host',
                type: 'commandResult',
                id: data.id,
                result
            }, replyOrigin))
            .catch(err => event.source.postMessage({
                source: 'xiaobaix-host',
                type: 'commandError',
                id: data.id,
                error: err.message || String(err)
            }, replyOrigin));
        return;
    }
    
    if (data && data.type === 'getAvatars') {
        const replyOrigin = (typeof event.origin === 'string' && event.origin) ? event.origin : getTrustedOrigin();
        try {
            const urls = resolveAvatarUrls();
            event.source?.postMessage({ source: 'xiaobaix-host', type: 'avatars', urls }, replyOrigin);
        } catch (e) {
            event.source?.postMessage({ source: 'xiaobaix-host', type: 'avatars', urls: { user: '', char: '' } }, replyOrigin);
        }
        return;
    }
}

export function renderHtmlInIframe(htmlContent, container, preElement) {
    if (!blockPolicy(preElement)?.ready) return null;
    return historyViews.open(htmlContent, preElement);
}

function mountBlock(htmlContent, preElement, wrapper) {
    const settings = getSettings();
    try {
        const externalUrl = extractExternalUrl(htmlContent);
        const iframe = createRenderIframe();
        wrapper.appendChild(iframe);
        preElement.toggleAttribute(IFRAME_SOURCE, true);
        registerIframeMapping(iframe, wrapper);

        if (externalUrl) {
            observeBackgroundTask(externalLoads.run(iframe, preElement, options =>
                loadExternalUrl(iframe, externalUrl, settings, options)), { source: import.meta.url, operation: 'renderHtmlInIframe' });
        } else {
            if (settings.variablesCore?.enabled && typeof replaceXbGetVarInString === 'function') {
                try {
                    htmlContent = replaceXbGetVarInString(htmlContent);
                } catch (e) {
                    console.warn('xbgetvar 宏替换失败:', e);
                }
            }

            setIframeContent(iframe, htmlContent, settings);

            try {
                const targetOrigin = getIframeTargetOrigin(iframe);
                postToIframe(iframe, { type: 'probe' }, null, targetOrigin);
            } catch (e) { console.warn({ source: import.meta.url, operation: "renderHtmlInIframe" }, e); }
        }

        return iframe;
    } catch (err) {
        console.error('[iframeRenderer] 渲染失败:', err);
        return null;
    }
}

function releaseBlock(iframe) {
    externalLoads.cancel(iframe);
    winMap.delete(iframe.contentWindow);
    releaseIframeBlob(iframe);
}

function blockPolicy(messageElement, forceFinal = true) {
    const settings = getSettings();
    if (!settings.enabled || settings.renderEnabled === false) return null;
    const { chat, streamingProcessor } = getContext();
    const mesId = Number(messageElement.closest('.mes')?.getAttribute('mesid'));
    // Streaming can create a temporary closing fence. Don't offer to run it.
    const streaming = streamingProcessor?.messageId === mesId && !streamingProcessor.isFinished;
    return {
        ready: !streaming && (forceFinal || !isGenerating || mesId !== chat.length - 1),
        auto: isMessageInRenderWindow(settings, mesId, chat.length),
    };
}

export function processCodeBlocks(messageElement, forceFinal = true) {
    try {
        const policy = blockPolicy(messageElement, forceFinal);
        if (!policy) return;
        for (const code of messageElement.querySelectorAll('pre > code')) historyViews.reconcile(code, policy);
    } catch (err) {
        console.error('[iframeRenderer] processCodeBlocks 失败:', err);
    }
}

export function processExistingMessages() {
    const settings = getSettings();
    if (!settings.enabled || settings.renderEnabled === false) return;
    externalLoads.prune();
    document.querySelectorAll('#chat .mes[mesid] .mes_text').forEach(el => processCodeBlocks(el));
}

function renderHistory() {
    preserveHistoryPosition(document.getElementById('chat'), processExistingMessages);
}

function refreshMessage(messageId, forceFinal = true) {
    externalLoads.prune();
    const messageElement = document.querySelector(`#chat .mes[mesid="${messageId}"] .mes_text`);
    if (!messageElement) return false;
    processCodeBlocks(messageElement, forceFinal);
    return true;
}

export function processMessageById(messageId, forceFinal = true) {
    if (refreshMessage(messageId, forceFinal)) shrinkRenderedWindow();
}

export function invalidateAll() {
    externalLoads.reset();
    historyViews.reset();
    clearLivePageInspection();
    document.querySelectorAll(CODE_VIEW_SELECTOR).forEach(historyViews.remove);
    clearBlobCaches();
    winMap = new WeakMap();
    heightUpdates.reset();
}

function shrinkRenderedWindow() {
    const settings = getSettings();
    if (!settings.enabled || settings.renderEnabled === false) return;
    const { chat } = getContext();
    for (const iframe of document.querySelectorAll(`#chat .mes_text ${CODE_VIEW_SELECTOR} > iframe.xiaobaix-iframe`)) {
        const wrapper = iframe.parentElement;
        const mesId = Number(wrapper.closest('.mes')?.getAttribute('mesid'));
        if (isMessageInRenderWindow(settings, mesId, chat.length)) continue;
        const pre = wrapper.nextElementSibling;
        if (pre?.matches('pre')) historyViews.refresh(pre);
        else historyViews.remove(wrapper);
    }
}

export function initRenderer() {
    const settings = getSettings();
    if (!settings.enabled || settings.renderEnabled === false || events.count()) return;

    try { xbLog.info(MODULE_ID, 'initRenderer'); } catch (error) { console.warn({ source: import.meta.url, operation: 'initRenderer' }, error); }
    DOMPurify.addHook(FORMAT_HOOK, markFormattedCode);
    document.body.classList.add('xiaobaix-active');

    events.on(event_types.GENERATION_STARTED, () => {
        isGenerating = true;
    });
    
    events.on(event_types.GENERATION_ENDED, () => {
        isGenerating = false;
        const ctx = getContext();
        const lastId = ctx.chat?.length - 1;
        if (lastId != null && lastId >= 0) {
            setTimeout(() => {
                processMessageById(lastId, true);
            }, 60);
        }
    });
    
    events.on(event_types.MESSAGE_RECEIVED, (data) => {
        setTimeout(() => {
            const messageId = typeof data === 'object' ? data.messageId : data;
            if (messageId != null) {
                processMessageById(messageId, true);
            }
        }, 300);
    });
    
    events.on(event_types.MESSAGE_UPDATED, (data) => {
        const messageId = typeof data === 'object' ? data.messageId : data;
        if (messageId != null) {
            processMessageById(messageId, true);
        }
    });
    
    events.on(event_types.MESSAGE_EDITED, (data) => {
        const messageId = typeof data === 'object' ? data.messageId : data;
        if (messageId != null) {
            processMessageById(messageId, true);
        }
    });
    
    events.on(event_types.MESSAGE_DELETED, processExistingMessages);

    // The host replaces this message's body without changing the render window.
    events.on(event_types.MESSAGE_REASONING_DELETED, messageId => {
        refreshMessage(messageId);
    });
    
    events.on(event_types.MESSAGE_SWIPED, (data) => {
        setTimeout(() => {
            const messageId = typeof data === 'object' ? data.messageId : data;
            if (messageId != null) {
                processMessageById(messageId, true);
            }
        }, 10);
    });
    
    events.on(event_types.USER_MESSAGE_RENDERED, (data) => {
        setTimeout(() => {
            const messageId = typeof data === 'object' ? data.messageId : data;
            if (messageId != null) {
                processMessageById(messageId, true);
            }
        }, 10);
    });
    
    events.on(event_types.CHARACTER_MESSAGE_RENDERED, (data) => {
        setTimeout(() => {
            const messageId = typeof data === 'object' ? data.messageId : data;
            if (messageId != null) {
                processMessageById(messageId, true);
            }
        }, 10);
    });
    
    events.on(event_types.MORE_MESSAGES_LOADED, renderHistory);
    events.on(event_types.CHAT_CHANGED, () => {
        isGenerating = false;
        invalidateAll();
        setTimeout(renderHistory, 100);
    });
    
    if (!messageListenerBound) {
        // eslint-disable-next-line no-restricted-syntax -- message bridge for iframe renderers.
        window.addEventListener('message', handleIframeMessage);
        messageListenerBound = true;
    }
    
    renderHistory();
}

export function cleanupRenderer() {
    try { xbLog.info(MODULE_ID, 'cleanupRenderer'); } catch (error) { console.warn({ source: import.meta.url, operation: 'cleanupRenderer' }, error); }
    events.cleanup();
    if (messageListenerBound) {
        window.removeEventListener('message', handleIframeMessage);
        messageListenerBound = false;
    }

    DOMPurify.removeHook(FORMAT_HOOK, markFormattedCode);
    document.body.classList.remove('xiaobaix-active');
    for (const pre of document.querySelectorAll(`#chat .mes_text pre[${IFRAME_SOURCE}]`)) {
        pre.removeAttribute(IFRAME_SOURCE);
    }

    invalidateAll();
    stopLivePageInspection();
    isGenerating = false;
}

export function isCurrentlyGenerating() {
    return isGenerating;
}
