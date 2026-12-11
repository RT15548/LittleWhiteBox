// This native command splices synchronously, then saves and reloads without
// MESSAGE_DELETED. Observe only its call; never intercept general chat saves.
export function observeDelname(command, snapshot, getContext, apply) {
    if (!command) return;
    const original = command.callback;
    async function observed(...args) {
        const capture = snapshot();
        const result = original.apply(this, args);
        const confirm = capture?.(getContext());
        const output = await result;
        if (confirm) await apply(confirm);
        return output;
    }
    command.callback = observed;
    return () => { if (command.callback === observed) command.callback = original; };
}
