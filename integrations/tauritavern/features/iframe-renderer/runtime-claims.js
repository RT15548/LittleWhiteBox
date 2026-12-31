import { isMessageInRenderWindow } from '../../../../modules/iframe-renderer/code-blocks.js';

export function claimIframeRuntimes({
    content,
    claims,
    settings,
    shouldRender,
    mountRuntime,
    mesid,
    chatLength,
}) {
    if (!settings.enabled || settings.renderEnabled === false) return;
    if (!isMessageInRenderWindow(settings, mesid, chatLength)) return;

    for (const code of content.querySelectorAll('pre > code')) {
        if (shouldRender(code)) {
            claims.claim(code.parentElement, mountRuntime);
        }
    }
}
