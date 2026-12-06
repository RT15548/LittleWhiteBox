import { capturePageElement } from './element-capture.js';
import { PAGE_VIEW_COPY as C } from './page-view-copy.js';
import { PREVIEW_SURFACE } from './preview-api.js';
import { readableCardWorkspacePath } from '../card-workspace/paths.js';

export async function captureInspectionPage(args, { app, inspection, getContext, signal }) {
    if (!!args.path === !!args.frameId || (args.viewportOffset !== undefined && (!Number.isSafeInteger(args.viewportOffset) || args.viewportOffset < 0))) throw Error(C.target);
    const slot = app?.contentDocument?.getElementById('xb-page-capture');
    if (!slot) throw Error(C.changed);
    const { chat, chatId } = getContext();
    let element, label, isCurrent, viewport;
    if (args.path) {
        const view = await app.contentWindow[PREVIEW_SURFACE].open(args.path);
        element = view.mount; label = readableCardWorkspacePath(view.path);
        isCurrent = args.viewportOffset === undefined ? view.isShowingFile : view.isCurrent;
        viewport = view.viewport;
    } else {
        const target = inspection().captureTarget(args.frameId);
        element = target.element; label = C.floor(target.floor); isCurrent = target.isCurrent;
    }
    return capturePageElement({ element, slot, label, signal, offset: args.viewportOffset, viewport, isCurrent: () => {
        const current = getContext();
        return isCurrent() && app.isConnected && current.chat === chat && current.chatId === chatId;
    } });
}
