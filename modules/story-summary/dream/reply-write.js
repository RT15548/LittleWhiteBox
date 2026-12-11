import { captureDreamReplyTarget } from './reply-target.js';
import { createDreamReceipt, DREAM_RECEIPT_KEY } from './save-proof.js';

function mergeSources(previous, sources) {
    return [...new Map([...previous, ...sources].map(source => [JSON.stringify(source), source])).values()];
}

/**
 * One adopted, foreground generation in ST 1.19.1. The caller resolves the
 * source list against its owning chat before this writer appends a receipt.
 * Receipt publication remains separate from inserting it into the next save.
 */
export function createDreamReplyWrite({ context, type, signal, resolveSources }) {
    const match = captureDreamReplyTarget(context, type, signal);
    if (!match) return null;
    const previousSwipeCount = type === 'swipe' || type === 'continue' ? (context.chat.at(-1)?.swipes?.length ?? 0) : 0;

    return {
        receive(event) {
            const message = match(event);
            if (!message) return null;
            const sources = resolveSources(event.context);
            if (!sources) return null;
            const extra = message.extra ||= {};
            const previous = extra[DREAM_RECEIPT_KEY];
            const receipt = createDreamReceipt(type === 'continue' && previous?.version === 1
                ? mergeSources(previous.sources, sources) : sources);
            extra[DREAM_RECEIPT_KEY] = receipt;
            // On regular completion the host clones extra after this event.
            // A finished stream has already cloned its current and new alternatives.
            if (event.stream) {
                for (const [index, info] of (message.swipe_info ?? []).entries()) {
                    if (info && (index === message.swipe_id || index >= previousSwipeCount)) {
                        (info.extra ||= {})[DREAM_RECEIPT_KEY] = receipt;
                    }
                }
            }
            return { receipt, prior: type === 'continue' && previous?.version === 1 ? previous : null };
        },
    };
}
