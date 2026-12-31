export const IFRAME_SOURCE = 'data-xb-render';

export function extractExternalUrl(content) {
    const trimmed = (content || '').trim();
    if (!trimmed) return null;
    if (/^https?:\/\/[^\s]+$/i.test(trimmed)) return trimmed;
    const match = trimmed.match(/<!--\s*xb-src:\s*(https?:\/\/[^\s>]+)\s*-->/i);
    return match ? match[1] : null;
}

const fragmentStartPattern = /^\s*(?:<!--[\s\S]*?-->\s*)*<(?:style|link|meta|svg|iframe|canvas|img|video|audio|picture|div|section|main|article|header|footer|nav|aside|p|span|button|input|textarea|select|label|ul|ol|li|table|thead|tbody|tr|td|th|form|figure|figcaption|details|summary|dialog|h[1-6])\b/i;

export function shouldRenderCodeBlock(codeBlock) {
    const content = (codeBlock?.textContent || '').trim();
    if (!content) return false;
    return Boolean(extractExternalUrl(content))
        || /<!doctype|<html|<script/i.test(content)
        || fragmentStartPattern.test(content);
}

// Classification controls only the source's visibility. Never authorize a
// runtime from an attribute supplied by a message or a previous formatting pass.
export function markIframeSource(code) {
    const render = shouldRenderCodeBlock(code);
    code.parentElement.toggleAttribute(IFRAME_SOURCE, render);
    return render;
}

// SillyTavern runs this step after regex and Markdown, before inserting either
// streaming or final HTML. Only annotate the detached message; never run it here.
export function markFormattedCode(node, _data, config) {
    if (node.nodeName !== 'CODE' || node.parentElement?.nodeName !== 'PRE' || !config.MESSAGE_SANITIZE) return;
    markIframeSource(node);
}

export function isMessageInRenderWindow(settings, mesid, chatLength) {
    const max = settings.maxRenderedMessages;
    if (!Number.isFinite(max) || max <= 0) return true;
    return mesid >= Math.max(0, chatLength - max);
}
