import { EXT_ID } from '../../../core/constants.js';
import { sameMemory } from '../maintenance/domain.js';

let observing = false;

// ST 1.19's character/group save returns {ok:true} only after the file
// write. Observe just this save, without cloning/decoding its message body.
// Compressed or unfamiliar requests retain the existing confirmed readback.
export function observeSourceSave(context, expected) {
    // Concurrent saves can belong to different chats. The other writer keeps
    // its own captured readback instead of installing nested fetch observers.
    if (observing) return null;
    const metadata = context.chatMetadata;
    const memory = metadata?.extensions?.[EXT_ID];
    if (!memory || !Object.keys(expected).every(key => sameMemory(expected[key], memory[key]))) return null;
    const group = context.groupId != null;
    const character = context.characters?.[context.characterId];
    const filename = context.hostChatId ?? context.chatId;
    if (!filename || !group && (!character?.avatar || character.chat !== filename)) return null;
    const path = group ? '/api/chats/group/save' : '/api/chats/save';
    const target = group ? { id: filename } : { ch_name: character.name, file_name: filename };
    let prefix = JSON.stringify(target).slice(0, -1) + ',"chat":[{"chat_metadata":' + JSON.stringify(metadata) + ',';
    const suffix = group ? '],"force":false}' : '],"avatar_url":' + JSON.stringify(character.avatar) + ',"force":false}';
    let receipt, active = true;
    const original = globalThis.fetch;
    function observer(input, init) {
        const result = original.call(this, input, init);
        if (active && input === path && init?.method === 'POST' && typeof init.body === 'string'
            && init.body.startsWith(prefix) && init.body.endsWith(suffix)) {
            receipt = result.then(async response => response.ok && !response.redirected
                && (await response.clone().json()).ok === true).catch(() => false);
        }
        return result;
    }
    observing = true;
    globalThis.fetch = observer;
    return {
        accepted: () => receipt,
        close() {
            if (!active) return;
            active = false;
            observing = false;
            prefix = '';
            if (globalThis.fetch === observer) globalThis.fetch = original;
        },
    };
}
