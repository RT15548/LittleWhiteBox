import { event_types } from '../../../../../../script.js';
import { getContext } from '../../../../../extensions.js';
import { createModuleEvents } from '../../core/event-manager.js';
import { getChatIdentity, ownerParts } from './data/chat-identity.js';
import { hasStoredEmbeddings, forgetStoredEmbeddings } from './vector/runtime/embedding-receipts.js';

const MODULE_ID = 'storySummary:chat-deletion';
const DELETION_CHECK_FAILED = 'Could not verify deleted chat before clearing embedding receipts';

async function forgetDeletedChat(chatId, isGroup, onChatDeleted, cacheIds) {
    // Host 1.14/1.18 deletion events contain only a filename. The selected chat
    // may already have changed, and named deletion can target an inactive owner.
    const context = getContext();
    const targets = isGroup
        ? [{ identities: context.groups.map(group => getChatIdentity({ ...context, chatId, groupId: group.id })),
            body: { is_group: true } }]
        : context.characters.map((character, characterId) => ({
            identities: [getChatIdentity({ ...context, chatId, groupId: null, characterId })],
            body: { is_group: false, avatar_url: character.avatar },
        }));
    for (const target of targets) target.identities = target.identities.filter(id => cacheIds.has(id) || hasStoredEmbeddings(id));
    const missing = (await Promise.all(targets.filter(target => target.identities.length).map(async ({ identities, body }) => {
        // This read-only host endpoint distinguishes missing files (404) from
        // empty/corrupt existing files and server failures. Group chat files are
        // shared by filename; character chat files are scoped by avatar.
        const response = await fetch('/api/chats/export', {
            method: 'POST', headers: context.getRequestHeaders(),
            body: JSON.stringify({ ...body, file: `${chatId}.jsonl`, exportfilename: `${chatId}.jsonl`, format: 'jsonl' }),
        });
        await response.body?.cancel();
        if (response.status === 404) return identities;
        if (!response.ok) {
            throw new Error(`${DELETION_CHECK_FAILED}: HTTP ${response.status}`);
        }
        return [];
    }))).flat();
    if (missing.length === 1) {
        await onChatDeleted(missing[0]);
        forgetStoredEmbeddings(missing[0]);
    }
}

export function initChatDeletionLifecycle(onChatDeleted, getOwnerIds, onRename, getBackupOwners = async () => []) {
    const deletionEvents = createModuleEvents(MODULE_ID);
    const deleted = async (chatId, isGroup) => forgetDeletedChat(chatId, isGroup, onChatDeleted,
        new Set([...(await getOwnerIds()), ...(await getBackupOwners())]));
    const renamed = ({ avatarId, groupId, oldFileName, newFileName }) => {
        if (!oldFileName || !newFileName || (!avatarId && groupId == null)) return;
        const owner = filename => getChatIdentity({ groupId, characterId: 0, characters: [{ avatar: avatarId }],
            chatId: filename.replace(/\.jsonl$/, '') });
        return onRename(owner(oldFileName), owner(newFileName));
    };
    const characterRenamed = async (oldAvatar, newAvatar) => {
        if (!oldAvatar || !newAvatar || oldAvatar === newAvatar) return;
        const filenames = new Set();
        const errors = [];
        let backups;
        try { backups = new Set(await getBackupOwners()); } catch (error) { errors.push(error); }
        for (const id of [...await getOwnerIds(), ...(backups || [])]) {
            const parts = ownerParts(id);
            if (parts?.[0] === 'character' && parts[1] === oldAvatar) filenames.add(parts[2]);
        }
        const owner = (avatar, chatId) => getChatIdentity({ characterId: 0, characters: [{ avatar }], chatId });
        // A tab can hold a pending paid request without having any cache yet.
        try {
            const res = await fetch('/api/characters/chats', { method: 'POST', headers: getContext().getRequestHeaders(),
                body: JSON.stringify({ avatar_url: newAvatar, simple: true }) });
            if (!res.ok) throw new Error('character_chats_read_failed: ' + res.status);
            for (const row of Object.values(await res.json())) {
                const name = row.file_name?.replace(/\.jsonl$/, '');
                if (name && hasStoredEmbeddings(owner(oldAvatar, name))) filenames.add(name);
            }
        } catch (error) { errors.push(error); }
        for (const name of filenames) {
            const from = owner(oldAvatar, name);
            try { await onRename(from, owner(newAvatar, name), backups?.has(from) ?? false); }
            catch (error) { errors.push(error); }
        }
        if (errors.length) throw new AggregateError(errors, 'character_memory_rename_failed');
    };
    const register = () => {
        if (deletionEvents.count()) return;
        if (event_types.CHAT_RENAMED) deletionEvents.on(event_types.CHAT_RENAMED, renamed);
        if (event_types.CHARACTER_RENAMED) deletionEvents.on(event_types.CHARACTER_RENAMED, characterRenamed);
        deletionEvents.on(event_types.CHAT_DELETED, chatId => deleted(chatId, false));
        deletionEvents.on(event_types.GROUP_CHAT_DELETED, chatId => deleted(chatId, true));
        window.registerModuleCleanup?.(MODULE_ID, () => deletionEvents.cleanup());
    };

    // This page-lifetime bridge survives EventCenter.cleanupAll(), so a master
    // off/on restores deletion handling even while summary generation is off.
    document.addEventListener('xiaobaixEnabledChanged', event => {
        if (event.detail?.enabled) register();
    });
    if (window.isXiaobaixEnabled !== false) register();
}
