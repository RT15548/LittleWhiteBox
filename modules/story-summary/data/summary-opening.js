import { EXT_ID } from '../../../core/constants.js';

// A chat preference, independent of the summary and its undo history.
const OPENING_FLOORS_KEY = 'storySummaryOpeningFloors';

export function getOpeningFloors(metadata) {
    const value = metadata?.extensions?.[EXT_ID]?.[OPENING_FLOORS_KEY];
    return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export function setOpeningFloors(metadata, count) {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError('invalid_opening_floors');
    if (!count) {
        delete metadata.extensions?.[EXT_ID]?.[OPENING_FLOORS_KEY];
        return;
    }
    metadata.extensions ||= {};
    (metadata.extensions[EXT_ID] ||= {})[OPENING_FLOORS_KEY] = count;
}

// Progress is an absolute, zero-based floor, even when the opening was skipped.
export function getSummarySourceStart(lastSummarized, metadata) {
    return Math.max((lastSummarized ?? -1) + 1, getOpeningFloors(metadata));
}
