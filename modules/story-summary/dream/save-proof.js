import { createIdentifier } from '../../../shared/common/identifier.js';
import { observeBackgroundTask } from '../../../shared/common/async-errors.js';

export const DREAM_RECEIPT_KEY = 'littleWhiteBoxDream';

export function createDreamReceipt(sources) {
    return { version: 1, writeId: createIdentifier(), sources };
}

// JSON-string escaping keeps user prose from matching this serialized property.
export const DREAM_WRITE_MARKER = new RegExp(`"${DREAM_RECEIPT_KEY}":\\{"version":1,"writeId":"([0-9a-f-]{36})",`, 'g');

export function findDreamWrites(text, pendingIds) {
    const ids = new Set();
    // Usually only the last reply is pending. Search from the end without
    // allocating a regex match for every historical receipt and swipe.
    if (pendingIds.size === 1) {
        const id = pendingIds.keys().next().value;
        if (text.lastIndexOf(`"${DREAM_RECEIPT_KEY}":{"version":1,"writeId":"${id}",`) >= 0) ids.add(id);
        return ids;
    }
    for (const [, id] of text.matchAll(DREAM_WRITE_MARKER)) {
        if (pendingIds.has(id)) ids.add(id);
    }
    return ids;
}

// Check the serialized target and receipt markers without materializing a
// second copy of the full chat. A marker can straddle two decoded chunks.
async function findCompressedWrites(blob, pending, prefix, suffixes) {
    const reader = blob.stream().pipeThrough(new DecompressionStream('gzip'))
        .pipeThrough(new TextDecoderStream('utf-8', { fatal: true })).getReader();
    const ids = new Set();
    const overlap = Math.max(96, ...suffixes.map(suffix => suffix.length));
    let head = '';
    let tail = '';
    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (head.length < prefix.length) head += value.slice(0, prefix.length - head.length);
        const text = tail + value;
        for (const id of findDreamWrites(text, pending)) ids.add(id);
        tail = text.slice(-overlap);
    }
    return head === prefix && suffixes.some(suffix => tail.endsWith(suffix)) ? ids : null;
}

export function observeDreamHttpSave(target, pendingIds, confirm) {
    const group = target.groupId != null;
    const path = group ? '/api/chats/group/save' : '/api/chats/save';
    const header = group ? { id: target.filename } : { ch_name: target.characterName, file_name: target.filename };
    const prefix = JSON.stringify(header).slice(0, -1) + ',"chat":[';
    const avatar = group ? '' : `,"avatar_url":${JSON.stringify(target.avatar)}`;
    const suffixes = [`]${avatar},"force":false}`, `]${avatar},"force":true}`];
    if (group) suffixes.push(']}'); // ST 1.14 group saves have no force field.
    const original = globalThis.fetch;
    let active = true;
    async function checkSave(response, init) {
        let ids;
        try {
            const body = init.body;
            let compressed;
            if (typeof body === 'string') {
                if (!body.startsWith(prefix) || !suffixes.some(suffix => body.endsWith(suffix))) return;
                ids = findDreamWrites(body, pendingIds());
                if (!ids.size) return;
            } else {
                if (!(body instanceof Uint8Array) || typeof DecompressionStream !== 'function'
                    || typeof TextDecoderStream !== 'function' || new Headers(init.headers).get('Content-Encoding') !== 'gzip') return;
                compressed = new Blob([body]);
            }
            const result = await response;
            if (!result.ok || result.redirected) return;
            const saved = await result.clone().json();
            // The 1.14 character endpoint returns {result:'ok'} after writing.
            if (saved?.ok !== true && (group || saved?.result !== 'ok')) return;
            if (compressed) ids = await findCompressedWrites(compressed, pendingIds(), prefix, suffixes);
        } catch {
            // A rejected request or an unreadable payload cannot prove a write.
            return;
        }
        if (ids?.size) confirm(ids);
    }
    function observe(input, init) {
        const response = original.call(this, input, init);
        if (active && input === path && init?.method === 'POST') {
            observeBackgroundTask(checkSave(response, init), { source: import.meta.url, operation: 'checkSave' });
        }
        return response;
    }
    globalThis.fetch = observe;
    return () => {
        active = false;
        if (globalThis.fetch === observe) globalThis.fetch = original;
    };
}
