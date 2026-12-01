// ST keeps the message object on swipe and can reuse a deleted branch's index.
// Prose and swipe metadata may also be rewritten in place during continuation.
const selections = new WeakMap();

export function leaveReplyVersion(message) {
    selections.delete(message);
}

function locate(message) {
    const index = message.swipe_id ?? 0;
    return { index, count: message.swipes?.length ?? 0, holder: message.swipe_info?.[index] };
}

function matches({ index, count, holder }, owner) {
    return Boolean(holder && holder === owner.holder) || index === owner.index && count >= owner.count;
}

// ST has already spliced the arrays when it announces a deletion. An earlier
// deletion only renumbers this owner; deleting the owner retires it for good.
export function trackSwipeDeletion(message, removed) {
    const owner = selections.get(message);
    if (!owner || !Number.isInteger(removed)) return false;
    const current = locate(message);
    // 1.14 selects the deleted slot's neighbour even when a different reply
    // was active. Only rebase if the host actually kept this reply selected.
    const survivor = owner.index - Number(removed < owner.index);
    if (!(current.holder && current.holder === owner.holder) && (removed === owner.index || current.index !== survivor)) {
        leaveReplyVersion(message); return false;
    }
    Object.assign(owner, current);
    return true;
}

export function captureReplyVersion(message) {
    let owner = selections.get(message);
    const current = locate(message);
    if (!owner || !matches(current, owner)) { owner = current; selections.set(message, owner); }
    else Object.assign(owner, current);
    return () => selections.get(message) === owner && matches(locate(message), owner);
}
