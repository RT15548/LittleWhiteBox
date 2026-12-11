const REPLY_TYPES = new Set(['normal', 'regenerate', 'swipe', 'continue']);

/**
 * Capture the reply slot before the host has appended or updated it. The
 * returned matcher is single-use, and belongs to this generation, not a floor.
 */
export function captureDreamReplyTarget({ chat, chatId }, type, signal) {
    if (!REPLY_TYPES.has(type) || !chatId || signal?.aborted) return null;
    const last = chat.at(-1);
    const inPlace = type === 'swipe' || type === 'continue';
    if (inPlace && (!last || last.is_user || last.is_system)) return null;
    const swipe = last?.swipe_id;
    const started = last?.gen_started;
    const floor = chat.length - Number(inPlace);
    let used = false;

    return ({ context, messageId, messageType, stream }) => {
        if (used || signal?.aborted || context.chatId !== chatId || context.chat !== chat
            || Number(messageId) !== floor) return null;
        const message = chat[floor];
        if (!message || message.is_user || message.is_system || !message.gen_started
            || !message.mes?.trim() || message.mes === '...') return null;
        if (stream && (stream.messageId !== floor || stream.type !== type
            || !stream.isFinished || stream.isStopped || stream.abortController.signal.aborted)) return null;
        if (inPlace) {
            if (message !== last || message.swipe_id !== swipe || message.gen_started === started) return null;
            if (!stream && messageType !== (type === 'continue' ? 'appendFinal' : 'swipe')) return null;
        } else {
            if (message === last || (floor > 0 && chat[floor - 1] !== last)) return null;
            if (!stream && messageType !== type && messageType !== 'normal') return null;
        }
        used = true;
        return message;
    };
}
