// Drawing records stay in their own store. Chat attachments are handed over
// as immutable Blobs; only the gallery chooses a character and saves a copy.
let open;

export function registerDrawingTarget(handler) {
    open = handler;
    return () => { if (open === handler) open = undefined; };
}

function handoff(source) {
    if (!open) throw new Error('请先启用小白X的角色卡图库。');
    return open(source);
}

export function addDrawings(ids) {
    return handoff({ ids });
}

export function addAssistantImage({ name, blob }) {
    return handoff({ records: [{ name, source: '小白助手', read: () => blob }] });
}
