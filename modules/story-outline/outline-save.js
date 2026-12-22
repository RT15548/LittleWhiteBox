import { getRequestHeaders, chat_metadata } from '../../../../../../script.js';
import { saveGroupChat, editGroup } from '../../../../../group-chats.js';
import { EXT_ID } from '../../core/constants.js';
import { savedChatWithGroupHeader } from '../../shared/common/saved-chat-reader.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function prepareChatSave(job, original, cardSms) {
    const { ctx } = job;
    const previous = { ...original };
    const previousSms = chat_metadata.LittleWhiteBox_StoryOutline;
    const smsChanged = !same(job.cardSms, cardSms);
    let unconfirmed = false;
    async function confirm(read) {
        let saved;
        try {
            const [header] = await read(job.signal);
            saved = header.chat_metadata;
        } catch (cause) {
            job.check();
            throw new Error('暂时无法核对聊天存档。请恢复连接后重试，或刷新页面读取实际存档。', { cause });
        }
        job.check();
        unconfirmed = false;
        if (same(saved.extensions?.[EXT_ID]?.storyOutline, job.store) &&
            (!smsChanged || same(saved.LittleWhiteBox_StoryOutline?.characterContactSmsHistory, job.cardSms))) return true;
        rollback();
        return false;
    }

    function rollback() {
        job.check();
        if (!Object.hasOwn(previous, 'updatedAt')) delete original.updatedAt;
        Object.assign(original, previous);
        if (smsChanged) {
            if (previousSms === undefined) delete chat_metadata.LittleWhiteBox_StoryOutline;
            else chat_metadata.LittleWhiteBox_StoryOutline = previousSms;
        }
    }

    return async discard => {
        if (discard && !unconfirmed) return false;
        const read = savedChatWithGroupHeader(ctx, getRequestHeaders);
        // A lost receipt is not a failed write. Reconcile before retrying or
        // discarding, against the snapshot from before the very first attempt.
        if (unconfirmed && await confirm(read)) return true;
        if (discard) return false;
        if (smsChanged) chat_metadata.LittleWhiteBox_StoryOutline = { ...previousSms, characterContactSmsHistory: job.cardSms };
        job.store.updatedAt = Date.now();
        Object.assign(original, job.store);
        unconfirmed = true;
        if (ctx.groupId != null) {
            await Promise.all([saveGroupChat(ctx.groupId, false), editGroup(ctx.groupId, true, false)]);
        } else await ctx.saveMetadata();
        job.check();
        if (!await confirm(read)) throw new Error('聊天存档未保存本次更改，请检查酒馆连接。');
        return true;
    };
}

// Paid work is finished. Retry only the unfinished destinations, never the
// model, and avoid a chat write for a book-only SMS.
export function prepareSave(job, original, cardSms) {
    const needsChat = !same(original, job.store) || !same(cardSms, job.cardSms);
    const saveChat = needsChat && prepareChatSave(job, original, cardSms);
    return async (discard = false) => {
        job.check();
        if (job.saveBook) {
            if (!await job.saveBook(discard)) return false;
            job.bookSaved = true;
            job.saveBook = null;
            job.check();
        }
        if (saveChat && !await saveChat(discard)) return false;
        job.check();
        return true;
    };
}
