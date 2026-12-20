const RECENT_TARGET = 0.15;
const RECENT_CEILING = 0.25;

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
    const target = Math.floor(inputLimit * RECENT_TARGET);
    const capacity = Math.min(Math.floor(inputLimit * RECENT_CEILING), tailCapacity);
    let retainedTokens = 0;
    let end = messages.length;
    while (end > 0) {
        let start = end - 1;
        while (start > 0 && messages[start].role === 'tool') start--;
        if (start <= mustArchiveIndex) break;
        if (!isPinned(start)) {
            // Only the complete batch crossing the target may use the extra room.
            if (retainedTokens >= target) break;
            let batch = 0;
            for (let i = start; i < end; i++) batch += costs[i];
            if (retainedTokens + batch > capacity) break;
            retainedTokens += batch;
        }
        end = start;
    }
    return {
        retainedTokens,
        priorCount: pinnedUser < 0 ? end : Math.min(end, pinnedUser),
        archived: messages.slice(0, end).filter((_, i) => !isPinned(i)),
        retained: messages.filter((_, i) => isPinned(i) || i >= end),
    };
}
