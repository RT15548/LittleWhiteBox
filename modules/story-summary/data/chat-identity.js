export function getChatIdentity(context) {
    const filename = context?.hostChatId ?? context?.chatId;
    if (!filename) return null;
    return JSON.stringify(context.groupId != null
        ? ['group', context.groupId, filename]
        : ['character', context.characters?.[context.characterId]?.avatar ?? context.characterId, filename]);
}

export function ownerParts(id) {
    if (typeof id !== 'string' || !id.startsWith('[')) return null;
    try {
        const parts = JSON.parse(id);
        if (Array.isArray(parts) && parts.length === 3 && ['group','character'].includes(parts[0])) return parts;
    } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    return null;
}
