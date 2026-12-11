import { createIdentifier } from '../../../shared/common/identifier.js';

export const DREAM_RECEIPT_KEY = 'littleWhiteBoxDream';

export function createDreamReceipt(sources) {
    return { version: 1, writeId: createIdentifier(), sources };
}

// JSON-string escaping keeps user prose from matching this serialized property.
export const DREAM_WRITE_MARKER = new RegExp(`"${DREAM_RECEIPT_KEY}":\\{"version":1,"writeId":"([0-9a-f-]{36})",`, 'g');

export function findDreamWrites(text, pendingIds) {
    const ids = new Set();
    for (const [, id] of text.matchAll(DREAM_WRITE_MARKER)) {
        if (pendingIds.has(id)) ids.add(id);
    }
    return ids;
}

export function observeDreamHttpSave(target, pendingIds, confirm) {
    const group = target.groupId != null;
    const path = group ? '/api/chats/group/save' : '/api/chats/save';
    const header = group ? { id: target.filename } : { ch_name: target.characterName, file_name: target.filename };
    const prefix = JSON.stringify(header).slice(0, -1) + ',"chat":[';
    const avatar = group ? '' : `,"avatar_url":${JSON.stringify(target.avatar)}`;
    const original = globalThis.fetch;
    let active = true;
    function observe(input, init) {
        const response = original.call(this, input, init);
        const body = init?.body;
        // ST 1.14 group saves have no force field. A gzip body stays opaque.
        if (active && input === path && init.method === 'POST' && typeof body === 'string' && body.startsWith(prefix)
            && (body.endsWith(`]${avatar},"force":false}`) || body.endsWith(`]${avatar},"force":true}`) || group && body.endsWith(']}'))) {
            const ids = findDreamWrites(body, pendingIds());
            if (ids.size) void response.then(async result => {
                if (!result.ok || result.redirected) return;
                const saved = await result.clone().json().catch(() => null);
                // The 1.14 character endpoint returns {result:'ok'} after writing.
                if (saved?.ok === true || !group && saved?.result === 'ok') confirm(ids);
            }, () => undefined); // The host owns error reporting for its save.
        }
        return response;
    }
    globalThis.fetch = observe;
    return () => {
        active = false;
        if (globalThis.fetch === observe) globalThis.fetch = original;
    };
}
