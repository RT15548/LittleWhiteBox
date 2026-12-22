export class MetadataConfirmationError extends Error {
    constructor(code, uncertain = false, cause) {
        super(code, { cause });
        this.code = code;
        this.uncertain = uncertain;
    }
}

// ST 1.14 group files have no header. Read the saved group only for those
// files, using the original host filename even after a chat switch.
export function savedChatWithGroupHeader(context, headers, fetcher = fetch) {
    const { groupId, hostChatId = context.chatId } = context;
    return savedChatReader(context, headers, fetcher, async signal => {
        const response = await fetcher('/api/groups/all', {
            method: 'POST', headers: headers(), cache: 'no-store', body: '{}', signal,
        });
        if (!response.ok) throw Object.assign(new Error('metadata_read_http'), { code: 'metadata_read_http', status: response.status });
        const groups = await response.json();
        const group = groups.find(item => String(item.id) === String(groupId));
        return String(group?.chat_id) === String(hostChatId) ? group.chat_metadata : group?.past_metadata?.[hostChatId];
    });
}

export function savedChatReader(context, headers, fetcher = fetch, groupMetadata) {
    const character = context.characters?.[context.characterId];
    const group = context.groupId != null;
    const endpoint = group ? '/api/chats/group/get' : '/api/chats/get';
    const body = group ? { id: context.hostChatId ?? context.chatId } : {
        ch_name: character?.name, file_name: context.hostChatId ?? character?.chat, avatar_url: character?.avatar,
    };
    if (!context.chatId || (!group && (!body.file_name || !body.avatar_url))) {
        throw new MetadataConfirmationError('metadata_target_unavailable');
    }
    return async signal => {
        const response = await fetcher(endpoint, { method: 'POST', headers: headers(), cache: 'no-store', body: JSON.stringify(body), signal });
        if (!response.ok) throw Object.assign(new Error('metadata_read_http'), { code: 'metadata_read_http', status: response.status });
        const data = await response.json();
        // ST 1.14 group files have no header; the group owns the metadata.
        // An empty array can also mean a missing file and is never evidence.
        if (group && groupMetadata && Array.isArray(data) && typeof data[0]?.mes === 'string') {
            const metadata = typeof groupMetadata === 'function' ? await groupMetadata(signal) : groupMetadata;
            if (metadata) return [{ chat_metadata: metadata }, ...data];
        }
        if (!Array.isArray(data) || !data[0]?.chat_metadata || typeof data[0].chat_metadata !== 'object'
            || Array.isArray(data[0].chat_metadata) || Object.hasOwn(data[0], 'mes')) throw Object.assign(new Error('metadata_read_invalid'), { code: 'metadata_read_invalid' });
        return data;
    };
}
