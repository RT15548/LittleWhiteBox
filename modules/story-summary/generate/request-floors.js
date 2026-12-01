// Symbol keys survive host spread copies; JSON saves and requests omit them.
export function createRequestFloorTracker(nativeFloor) {
    let pending = null;
    function clear() {
        if (!pending) return;
        pending.signal?.removeEventListener('abort', clear);
        for (const message of pending.messages) delete message[pending.key];
        pending = null;
    }
    function refresh(context) {
        if (!pending || pending.chat !== context.chat || pending.chatId !== context.chatId) return;
        context.chat.forEach((message, floor) => {
            message[pending.key] = floor;
            pending.messages.add(message);
        });
    }
    return {
        begin(context, signal) {
            clear();
            if (nativeFloor || signal?.aborted) return;
            pending = { chat: context.chat, chatId: context.chatId, key: Symbol('memory-floor'), messages: new Set(), signal };
            signal?.addEventListener('abort', clear, { once: true });
            refresh(context);
        },
        refresh,
        take() {
            const key = nativeFloor || pending?.key;
            clear(); // Request copies already contain the values independently.
            return message => key ? message[key] : undefined;
        },
        clear,
    };
}
