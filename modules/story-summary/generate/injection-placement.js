// A floor identifies a source message. A depth counts request rows, including
// temporary rows from other interceptors. The two coordinates are independent.
export function captureMemoryPlacement(context, promptChat, type, maximumDepth, { floorOf, projectTurns } = {}) {
    const prefill = type === 'continue' && context.mainApi === 'openai' && context.chatCompletionSettings.continue_prefill;
    const textCompletion = context.mainApi !== 'openai';
    return boundary => depthReader(promptChat, boundary, floorOf, textCompletion ? null : projectTurns, prefill, maximumDepth, textCompletion);
}

function depthReader(promptChat, boundary, floorOf, projectTurns, prefill, maximumDepth, textCompletion) {
    // Keep the last depth for previews, without retaining a finished request.
    const live = new WeakRef(promptChat);
    let anchorIndex = promptChat.findLastIndex(message => floorOf(message) <= boundary);
    let anchor = promptChat[anchorIndex];
    let depth;
    let frozen = false;
    let restoreReverse;
    function read() {
        const chat = live.deref();
        if (!frozen && chat) {
            let suffix;
            if (projectTurns) {
                // TT 2.5 injects into tool turns, keeping calls/results atomic.
                const turns = projectTurns(chat);
                const last = turns.findLastIndex(turn => (turn.type === 'message' ? [turn.sourceIndex] : turn.sourceIndices)
                    .some(index => floorOf(chat[index]) <= boundary));
                suffix = turns.length - last - 1;
            } else {
                // Interceptors can replace rows at equal length. Ordinary reads
                // only check the retained boundary object, not the whole chat.
                if (anchor && chat[anchorIndex] !== anchor) {
                    anchorIndex = chat.findLastIndex(message => floorOf(message) <= boundary);
                    anchor = chat[anchorIndex];
                }
                suffix = chat.length - anchorIndex - 1;
            }
            depth = Math.min(maximumDepth, Math.max(2, suffix - Number(!!prefill)));
        }
        return depth;
    }
    read.dispose = () => {
        frozen = true;
        anchor = null;
        restoreReverse?.();
    };
    if (textCompletion) {
        // ST 1.14/1.18 and TT 2.5 begin text injection by reversing THIS array.
        // Seal before native prompts enter it. The one-shot method belongs only
        // to this disposable request; Array and persistent chat are untouched.
        const descriptor = Object.getOwnPropertyDescriptor(promptChat, 'reverse');
        const reverse = promptChat.reverse;
        restoreReverse = () => {
            const chat = live.deref();
            if (chat) {
                if (descriptor) Object.defineProperty(chat, 'reverse', descriptor);
                else delete chat.reverse;
            }
            restoreReverse = null;
        };
        Object.defineProperty(promptChat, 'reverse', { configurable: true, writable: true, value() {
            read();
            read.dispose();
            return reverse.call(this);
        } });
    }
    read();
    return read;
}

export function createMemoryInjection(prepared, position, placement) {
    const read = placement(prepared.boundary);
    const prompt = { value: prepared.text, position, role: prepared.role, get depth() { return read(); } };
    Object.defineProperty(prompt, 'dispose', { value: () => read.dispose?.() });
    return prompt;
}
