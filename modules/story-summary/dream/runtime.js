import { createDreamReplyWrite } from './reply-write.js';
import { DREAM_MESSAGE_SOURCE_KEY } from './message-source.js';
import { DREAM_RECEIPT_KEY, observeDreamHttpSave } from './save-proof.js';

function saveTarget(context) {
    const filename = context.hostChatId;
    if (!filename) return null;
    if (context.groupId != null) return { groupId: context.groupId, filename };
    const character = context.characters?.[context.characterId];
    return character?.chat === filename && character.avatar
        ? { filename, characterName: character.name, avatar: character.avatar } : null;
}

// A retry may save only the newest continuation. Older pending writes are
// needed only for a live message, a swipe, or its last confirmed fallback.
function pruneSupersededWrites(records, chat) {
    const stale = new Set(records.keys());
    function keep(receipt) {
        while (receipt && stale.delete(receipt.writeId)) receipt = records.get(receipt.writeId);
    }
    for (const message of chat) {
        keep(message?.extra?.[DREAM_RECEIPT_KEY]);
        for (const swipe of message?.swipe_info ?? []) keep(swipe?.extra?.[DREAM_RECEIPT_KEY]);
        if (!stale.size) return;
    }
    for (const id of stale) records.delete(id);
}

export function createDreamRuntime({ getContext, getStream, bindEvents, onError, onConfirmed, observeSave = observeDreamHttpSave }) {
    let pending;
    let observer;
    // The host replaces the loaded metadata object on reload. An on-disk
    // receipt from that fresh load is evidence even for an opaque save body.
    const unconfirmed = new WeakMap();

    function closeObserver() {
        observer?.();
        observer = null;
    }

    function clear() {
        pending = null;
        closeObserver();
    }

    return {
        begin(type) {
            pending = null;
            if (type !== 'swipe') return;
            const reply = getContext()?.chat?.at(-1);
            // On an overswipe ST already copied the previous version into
            // swipe_info, but the new slot still carries its live extra.
            if (!reply?.extra || !Array.isArray(reply.swipes) || reply.swipe_id !== reply.swipes.length) return;
            delete reply.extra[DREAM_RECEIPT_KEY];
            delete reply.extra[DREAM_MESSAGE_SOURCE_KEY];
        },
        adopt(type, signal, sourcePlan) {
            pending = null;
            if (!sourcePlan) return;
            const context = getContext();
            const target = saveTarget(context);
            if (!target) return;
            const writer = createDreamReplyWrite({
                context, type, signal,
                resolveSources: live => sourcePlan(live, events => bindEvents(live.chatId, events)),
            });
            if (writer) pending = { writer, target };
        },
        receive(messageId, messageType) {
            if (!pending) return;
            const context = getContext();
            const { writer, target } = pending;
            const stream = getStream();
            let staged;
            try {
                staged = writer.receive({ context, messageId, messageType, stream });
            } catch (error) {
                pending = null;
                onError(error);
                return;
            }
            if (!staged) return;
            const { receipt, prior } = staged;
            pending = null;
            let unconfirmedInChat = unconfirmed.get(context.chatMetadata);
            if (!unconfirmedInChat) unconfirmed.set(context.chatMetadata, unconfirmedInChat = new Map());
            unconfirmedInChat.set(receipt.writeId, prior);
            if (observer?.records !== unconfirmedInChat) closeObserver();
            if (!observer) {
                try {
                    const records = unconfirmedInChat;
                    const owner = context.chatId;
                    const stop = observeSave(target, () => records, ids => {
                        let changed = false;
                        for (const id of ids) if (records.delete(id)) changed = true;
                        if (!changed) return;
                        if (records.size) {
                            const live = getContext();
                            if (live?.chatId === owner && unconfirmed.get(live.chatMetadata) === records) {
                                pruneSupersededWrites(records, live.chat);
                            }
                        }
                        if (!records.size && observer?.records === records) closeObserver();
                        onConfirmed?.(owner);
                    });
                    observer = Object.assign(stop, { records });
                } catch (error) {
                    onError(error);
                }
            }
        },
        read(context, message) {
            let record = message.extra?.[DREAM_RECEIPT_KEY];
            const pendingInChat = unconfirmed.get(context.chatMetadata);
            while (record && pendingInChat?.has(record.writeId)) record = pendingInChat.get(record.writeId);
            return record?.version === 1 ? record : null;
        },
        cancel() { pending = null; },
        clear,
    };
}
