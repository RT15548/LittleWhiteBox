// SillyTavern 1.14–1.19 removes the first ".png" and appends the suffix
// again on edit, merge and avatar writes. Reject a different destination
// before sending any of these requests; readback would be too late.
export function assertCharacterWriteTarget(avatar) {
    if (avatar.replace('.png', '') + '.png' !== avatar) {
        throw new Error('酒馆会把这次修改写到其他文件。请先重命名角色卡，名称里不要带「.png」，再试一次。');
    }
}

// ST posts a complete form; our editors merge just a few attributes. Reserve
// the card synchronously, before either writer starts reading, and release on
// both success and failure. Never keep card contents in the queue.
const writers = new Map();

function enqueue(avatar, merge, run) {
    const previous = writers.get(avatar);
    const writer = { merge: merge || !!previous?.merge };
    const work = (previous?.tail ?? Promise.resolve()).then(() => run(!!previous?.merge));
    const release = () => {
        if (writers.get(avatar) === writer) writers.delete(avatar);
    };
    writer.tail = work.then(release, release);
    writers.set(avatar, writer);
    return work;
}

export function runCardMerge(avatar, run) {
    return enqueue(avatar, true, run);
}

export function submitNativeEdit(avatar, run) {
    return enqueue(avatar, false, run);
}
