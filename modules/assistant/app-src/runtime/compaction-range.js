const RECENT_TARGET = 0.15;
const REQUEST_TARGET = 0.25;
const UNSEEN_CEILING = 0.40;

// Each assistant call and all of its parallel results form one indivisible unit.
// Keep a chronological tail across turns. The latest user request and its
// pinned tool exchanges are already priced in the fixed request budget.
export function selectCompactionRange(messages, costs, inputLimit, tailCapacity = inputLimit, pinnedMessages = [],
    { requireArchive = false, fixed = 0, unseenBatchSize = 0 } = {}) {
    const pinnedUser = messages.findLastIndex(message => message.role === 'user');
    const afterUser = pinnedUser + 1;
    const pinned = new Set(pinnedMessages);
    const isPinned = (index) => index === pinnedUser || (index >= afterUser && pinned.has(messages[index]));
    // When only the post-checkpoint replay fits, archive at least the oldest eligible batch.
    const mustArchiveIndex = requireArchive ? costs.findIndex((cost, i) => cost > 0 && !isPinned(i)) : -1;
    const target = Math.floor(inputLimit * RECENT_TARGET);
    const normal = Math.floor(inputLimit * REQUEST_TARGET);
    const ceiling = Math.floor(inputLimit * UNSEEN_CEILING);
    let retainedTokens = 0;
    let unseenTokens = 0;
    let end = messages.length;
    while (end > 0) {
        let start = end - 1;
        while (start > 0 && messages[start].role === 'tool') start--;
        if (start <= mustArchiveIndex) break;
        if (!isPinned(start)) {
            // Only the newest unread exchange can spend the extra room, never older history.
            if (retainedTokens >= target) break;
            let batch = 0;
            for (let i = start; i < end; i++) batch += costs[i];
            const unseen = end === messages.length && end - start === unseenBatchSize;
            const capacity = Math.min(tailCapacity, (unseen ? ceiling : normal) - fixed);
            if (retainedTokens + batch > capacity) break;
            if (unseen) unseenTokens = batch;
            retainedTokens += batch;
        }
        end = start;
    }
    return {
        retainedTokens,
        unseenTokens,
        requestTarget: unseenTokens && retainedTokens === unseenTokens ? ceiling : normal,
        priorCount: pinnedUser < 0 ? end : Math.min(end, pinnedUser),
        archived: messages.slice(0, end).filter((_, i) => !isPinned(i)),
        retained: messages.filter((_, i) => isPinned(i) || i >= end),
    };
}
