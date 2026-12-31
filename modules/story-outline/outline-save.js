import { chat_metadata, getRequestHeaders, isChatSaving } from '../../../../../../script.js';
import { waitUntilCondition } from '../../../../../utils.js';
import { EXT_ID } from '../../core/constants.js';
import { savedChatReader } from '../../shared/common/saved-chat-reader.js';
import { newBoard } from './outline-world.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const conflict = '聊天存档或小白板已变化，已停止覆盖。请重新打开聊天核对存档。';
const unavailable = '暂时无法核对聊天存档。请恢复连接后重试，或刷新页面读取实际存档。';
const notSaved = '聊天存档未保存本次更改，请检查酒馆连接。';
const busy = '酒馆正在保存聊天，请稍后重试。';
const boardOf = metadata => metadata.extensions?.[EXT_ID]?.storyOutline;
const smsOf = metadata => metadata.LittleWhiteBox_StoryOutline?.characterContactSmsHistory;

// Object property order is not part of the chat format. Preserve array
// order, including that of messages, nodes and rooms.
function snapshot(board, history) {
    return JSON.stringify([board, history], (_, item) =>
        item && typeof item === 'object' && !Array.isArray(item)
            ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

export function boardSource(metadata = chat_metadata) {
    return snapshot(boardOf(metadata) ?? newBoard(), smsOf(metadata));
}

// Merge only the two fields owned by this feature. Neither the live chat nor
// a group's cached metadata may contain a candidate during asynchronous I/O.
function overlay(metadata, job, smsChanged) {
    const extensions = metadata.extensions;
    const patch = { extensions: { ...extensions, [EXT_ID]: { ...extensions?.[EXT_ID], storyOutline: job.store } } };
    if (smsChanged) {
        patch.LittleWhiteBox_StoryOutline = { ...metadata.LittleWhiteBox_StoryOutline, characterContactSmsHistory: job.cardSms };
    }
    return patch;
}

// sendMessageAs appends to the live chat, then saves that whole chat.
// Compare the actual turns, not host-only decorations added during rendering.
function sameTurns(rows, chat) {
    return rows.length === chat.length + 1 && chat.every((message, index) => {
        const saved = rows[index + 1];
        return saved?.mes === message.mes && saved.name === message.name &&
            !!saved.is_user === !!message.is_user && (saved.swipe_id ?? 0) === (message.swipe_id ?? 0);
    });
}

async function idle(job) {
    if (isChatSaving) {
        try { await waitUntilCondition(() => !isChatSaving || job.signal.aborted, 5000); }
        catch (cause) { throw new Error(busy, { cause }); }
    }
    job.check();
}

// Only pre-header group files (ST 1.14) use the group as the save target.
// Read the matching record afresh, never the group selected after the await.
async function readTarget(job) {
    const { ctx, signal } = job;
    let legacyGroup;
    const read = savedChatReader(ctx, getRequestHeaders, fetch, async () => {
        const response = await fetch('/api/groups/all', {
            method: 'POST', headers: getRequestHeaders(), body: '{}', cache: 'no-store', signal,
        });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const groups = await response.json();
        legacyGroup = groups.find(group => String(group.id) === String(ctx.groupId) && group.chat_id === ctx.chatId);
        return legacyGroup?.chat_metadata;
    });
    let rows;
    try { rows = await read(signal); }
    catch (cause) {
        job.check();
        throw new Error(unavailable, { cause });
    }
    job.check();
    return { metadata: rows[0].chat_metadata, rows, legacyGroup };
}

async function writeTarget(job, { metadata, rows, legacyGroup }, smsChanged) {
    // The host saves a whole file. Patch only the freshly read header, never
    // replay the open tab's older messages or cancel its pending autosave.
    const { ctx } = job;
    const next = { ...metadata, ...overlay(metadata, job, smsChanged) };
    const group = ctx.groupId != null;
    const character = ctx.characters?.[ctx.characterId];
    const address = group ? { id: ctx.chatId }
        : { ch_name: character.name, file_name: ctx.chatId, avatar_url: character.avatar };
    const path = legacyGroup ? '/api/groups/edit' : group ? '/api/chats/group/save' : '/api/chats/save';
    rows[0].chat_metadata = next;
    const body = legacyGroup ? { ...legacyGroup, chat_metadata: next } : { ...address, chat: rows, force: false };
    const response = await fetch(path, {
        method: 'POST', headers: getRequestHeaders(), body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(notSaved + ' HTTP ' + response.status);
}

function prepareChatSave(job, original, cardSms) {
    const smsChanged = !same(job.cardSms, cardSms);
    job.store.updatedAt = Date.now();
    const candidate = snapshot(job.store, smsChanged ? job.cardSms : smsOf(chat_metadata));
    let attempted = false;

    function inspect(target, discard = false) {
        const { metadata, legacyGroup } = target;
        job.check();
        if (isChatSaving) throw new Error(busy);
        const unchanged = job.source === boardSource() && (!metadata.integrity || metadata.integrity === chat_metadata.integrity);
        const saved = boardSource(metadata);
        if (unchanged && attempted && saved === candidate) {
            if (job.narration && !sameTurns(target.rows, job.ctx.chat)) job.skipNarration = true;
            Object.assign(original, job.store);
            if (smsChanged) chat_metadata.LittleWhiteBox_StoryOutline = overlay(chat_metadata, job, true).LittleWhiteBox_StoryOutline;
            if (legacyGroup) {
                const group = job.ctx.groups?.find(g => g.id === legacyGroup.id && g.chat_id === legacyGroup.chat_id);
                if (group) group.chat_metadata = { ...group.chat_metadata, ...overlay(group.chat_metadata ?? metadata, job, smsChanged) };
            }
            return true;
        }
        if (!discard && (!unchanged || saved !== job.source)) throw new Error(conflict);
        return false;
    }

    return async discard => {
        if (discard && !attempted) return false;
        await idle(job);
        const target = await readTarget(job);
        if (inspect(target, discard)) return true;
        if (discard) return false;
        attempted = true;
        let writeError;
        try { await writeTarget(job, target, smsChanged); }
        catch (error) { writeError = error; }
        // A lost receipt is not a failed write. Only a matching read-back
        // publishes the candidate; retry and discard both reconcile first.
        await idle(job);
        if (inspect(await readTarget(job))) return true;
        throw new Error(notSaved, { cause: writeError });
    };
}

// Paid work is finished. Retry only the unfinished destinations, never the
// model, and avoid a chat write for a book-only SMS.
export function prepareSave(job, original, cardSms, board) {
    const needsChat = !same(board, job.store) || !same(cardSms, job.cardSms);
    const saveBoard = needsChat && prepareChatSave(job, original, cardSms);
    return async (discard = false) => {
        job.check();
        if (job.saveBook) {
            if (!await job.saveBook(discard)) return false;
            job.bookSaved = true;
            job.saveBook = null;
            job.check();
        }
        if (saveBoard && !await saveBoard(discard)) return false;
        job.check();
        return true;
    };
}
