const RECENT_INPUT_SHARE = 0.15;

// Each assistant call and all of its parallel results form one indivisible unit.
// Keep a chronological tail across turns. The latest user request and its
// pinned tool exchanges are already priced in the fixed request budget.
export function selectCompactionRange(messages, costs, inputLimit, tailCapacity = inputLimit, pinnedMessages = [], { requireArchive = false } = {}) {
    const pinnedUser = messages.findLastIndex(message => message.role === 'user');
    const afterUser = pinnedUser + 1;
    const pinned = new Set(pinnedMessages);
    const isPinned = (index) => index === pinnedUser || (index >= afterUser && pinned.has(messages[index]));
    // When only the post-checkpoint replay fits, archive at least the oldest eligible batch.
    const mustArchiveIndex = requireArchive ? costs.findIndex((cost, i) => cost > 0 && !isPinned(i)) : -1;
    let remaining = Math.min(Math.floor(inputLimit * RECENT_INPUT_SHARE), tailCapacity);
    let end = messages.length;
    while (end > 0) {
        let start = end - 1;
        while (start > 0 && messages[start].role === 'tool') start--;
        if (start <= mustArchiveIndex) break;
        if (!isPinned(start)) {
            for (let i = start; i < end; i++) remaining -= costs[i];
            if (remaining < 0) break;
        }
        end = start;
    }
    return {
        priorCount: pinnedUser < 0 ? end : Math.min(end, pinnedUser),
        archived: messages.slice(0, end).filter((_, i) => !isPinned(i)),
        retained: messages.filter((_, i) => isPinned(i) || i >= end),
    };
}
