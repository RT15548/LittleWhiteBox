import { getRequestHeaders } from '../../../../../../../script.js';
import { RECORD_KEY, ownedRoots, readRecords } from '../state2/records.js';
import { managedState } from '../state2/rebuild.js';
import { captureReplyVersion } from '../shared/reply-version.js';
import { COPY } from './copy.js';

// The host catches save errors internally. Confirm our record in the captured
// chat, rather than interpreting its resolved promise as a save receipt.
export async function saveUpdate(ctx, target, signal) {
    const character = ctx.characters?.[ctx.characterId];
    const group = ctx.groupId != null;
    const body = group ? { id: ctx.chatId } : {
        ch_name: character.name, file_name: character.chat, avatar_url: character.avatar,
    };
    const expected = JSON.stringify(target.message.extra?.[RECORD_KEY]);
    const roots = ownedRoots(readRecords(ctx.chat)), swipe = target.message.swipe_id ?? 0;
    const sameVersion = captureReplyVersion(target.message);
    const expectedState = JSON.stringify(managedState(ctx.chatMetadata, roots));
    await ctx.saveChat();
    signal?.throwIfAborted();
    const response = await fetch(group ? '/api/chats/group/get' : '/api/chats/get', {
        method: 'POST', headers: getRequestHeaders(), body: JSON.stringify(body), cache: 'no-store', signal,
    });
    if (!response.ok) throw new Error(`${COPY.saveUnconfirmed} (HTTP ${response.status})`);
    const saved = await response.json();
    const message = saved[target.floor + 1];
    const savedSwipe = message?.swipe_id ?? 0;
    if (!message || !sameVersion() || savedSwipe !== swipe && savedSwipe !== (target.message.swipe_id ?? 0)
        || JSON.stringify(message.extra?.[RECORD_KEY]) !== expected
        || !saved[0]?.chat_metadata || JSON.stringify(managedState(saved[0].chat_metadata, roots)) !== expectedState) throw new Error(COPY.saveUnconfirmed);
}
