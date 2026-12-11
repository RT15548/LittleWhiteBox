import { createIdentifier } from '../../../shared/common/identifier.js';
import { sha256 } from '../../../libs/js-sha256.mjs';

export const DREAM_MESSAGE_SOURCE_KEY = 'littleWhiteBoxDreamSource';

export function* dreamMessageSourceIds(message) {
    if (message.extra?.[DREAM_MESSAGE_SOURCE_KEY]) yield message.extra[DREAM_MESSAGE_SOURCE_KEY];
    for (const info of message.swipe_info ?? []) {
        if (info?.extra?.[DREAM_MESSAGE_SOURCE_KEY]) yield info.extra[DREAM_MESSAGE_SOURCE_KEY];
    }
}

function getVersionText(message, swipe) {
    if (swipe === message.swipe_id) return message.mes;
    return message.swipes?.[swipe];
}

/**
 * Borrow the actual source object while preparing the reply. The temporary
 * reference is never serialized, and a moved/deleted candidate cannot borrow
 * the identity of another version that happens to occupy its old array slot.
 */
export function captureDreamMessageSource(message, excerpt, chunkAt) {
    if (!message) return null;
    const text = message.mes;
    const swipe = message.swipe_id;
    const swipeInfo = message.swipe_info?.[swipe];
    const chunk = chunkAt(message, excerpt.index);
    if (chunk?.text.trim() !== excerpt.text) return null;
    const digest = sha256(text);
    const chunkDigest = sha256(excerpt.text);
    const isCurrent = () => message.swipe_id === swipe && getVersionText(message, swipe) === text
        && message.swipe_info?.[swipe] === swipeInfo;

    return {
        message,
        isCurrent,
        bind() {
            // The active extra and its saved swipe copy describe one version.
            // No fallback to a neighboring candidate when that version went away.
            if (!isCurrent()) return null;
            const extra = message.extra ||= {};
            const id = extra[DREAM_MESSAGE_SOURCE_KEY] ||= createIdentifier();
            if (swipeInfo) (swipeInfo.extra ||= {})[DREAM_MESSAGE_SOURCE_KEY] = id;
            return { id, digest, index: excerpt.index, excerptDigest: chunkDigest };
        },
    };
}

/** Read a single referenced version, with no lookup by historical floor. */
export function readDreamMessageExcerpt(message, source, chunkAt) {
    let version = message;
    if (message.extra?.[DREAM_MESSAGE_SOURCE_KEY] !== source.id) {
        const offset = message.swipe_info?.findIndex(info => info?.extra?.[DREAM_MESSAGE_SOURCE_KEY] === source.id) ?? -1;
        if (offset < 0) return null;
        version = { ...message, mes: message.swipes?.[offset], extra: message.swipe_info[offset].extra };
    }
    if (typeof version.mes !== 'string' || sha256(version.mes) !== source.digest) return null;
    const text = chunkAt(version, source.index)?.text.trim();
    return text && sha256(text) === source.excerptDigest ? text : null;
}
