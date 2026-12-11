import { createIdentifier } from '../../../shared/common/identifier.js';
import { sha256 } from '../../../libs/js-sha256.mjs';

export const DREAM_EVENT_SOURCE_KEY = 'littleWhiteBoxDreamSource';

function eventDigest({ title, timeLabel, summary, participants }) {
    return sha256(JSON.stringify([title, timeLabel, summary, participants]));
}

/**
 * The caller owns the current summary transaction and provides its writable
 * draft. Do not allocate an identity on a filtered/borrowed recall object.
 */
export function bindDreamEventSource(admitted, currentEvent, draftEvent) {
    if (currentEvent !== admitted.event || eventDigest(currentEvent) !== admitted.digest
        || !draftEvent || draftEvent.id !== admitted.id || eventDigest(draftEvent) !== admitted.digest) return null;
    const id = draftEvent[DREAM_EVENT_SOURCE_KEY] ||= createIdentifier();
    return { id, digest: admitted.digest };
}

/** Locator for the captured summary generation, not a persisted identity. */
export function captureDreamEventSource(event) {
    return { event, id: event.id, digest: eventDigest(event) };
}

export function readDreamEventSource(event, source) {
    if (!event || event[DREAM_EVENT_SOURCE_KEY] !== source.id || eventDigest(event) !== source.digest) return null;
    return event;
}
