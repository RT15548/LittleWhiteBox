export { memoryDigest, memoryPolicy } from '../data/memory-policy.js';
import { ARC_PROGRESS_MAX } from '../generate/arc-progress.js';
import { DREAM_EVENT_SOURCE_KEY } from '../dream/event-source.js';

// A foreground reply can bind a dream to an event without changing the story.
export function maintenanceContent(collection, value) {
    if (collection !== 'events' || !value || !Object.hasOwn(value, DREAM_EVENT_SOURCE_KEY)) return value;
    const content = { ...value };
    delete content[DREAM_EVENT_SOURCE_KEY];
    return content;
}

// A rollback changes story fields. Keep the current locator only for the same event.
export function restoreRecord(collection, previous, current) {
    const restored = structuredClone(previous);
    if (collection === 'events' && restored?.id && restored.id === current?.id && current[DREAM_EVENT_SOURCE_KEY]) {
        restored[DREAM_EVENT_SOURCE_KEY] = current[DREAM_EVENT_SOURCE_KEY];
    }
    return restored;
}

export const recordHandle = record => `${record.collection}:${record.key}`;

// Reading and merging use the same order, including after a cursor card disappears.
const cardOrder = new Intl.Collator('en', { numeric: true });
export function compareHandles(left, right) {
    if (left === right) return 0;
    return left < right ? -1 : 1;
}
export const compareCards = (left, right) => cardOrder.compare(left, right) || compareHandles(left, right);

export function projectEventCard({ collection, key, value }) {
    const { title, timeLabel, participants, memoryRole, summary } = value;
    return { collection, key, title, timeLabel, participants: structuredClone(participants), memoryRole, summary };
}

// Model I/O uses one-based source floors and the generation progress scale.
// Bookkeeping is exposed as read-only provenance, not editable story content.
export function projectMemoryRecord(record, history = [], ownership) {
    const value = structuredClone(maintenanceContent(record.collection, record.value));
    if (value && typeof value === 'object') {
        delete value._addedAt;
        delete value.quality;
        delete value.source;
        delete value.atomId;
        delete value.id;
        if (record.collection === 'anchors') value.floor += 1;
        if (record.collection === 'facts' && value.since != null) {
            delete value.since;
        }
        if (record.collection === 'facts') delete value.retracted;
        if (Object.hasOwn(value, '_isState')) { value.isState = value._isState; delete value._isState; }
        if (record.collection === 'arcs') {
            value.progress = Math.round(value.progress * ARC_PROGRESS_MAX);
            value.moments = (value.moments || []).map(moment => typeof moment === 'string' ? moment : moment.text);
        }
    }
    const batch = ownership?.batch || (record.collection !== 'anchors' && history.find(item => item.kind === 'batch' && item.endMesId === record.value?._addedAt));
    return { collection: record.collection, key: record.key, value,
        ...(batch ? { generatedBy: { from: batch.previousEndMesId + 2, to: batch.endMesId + 1 } } : {}),
        ...(ownership ? { maintenanceRange: ownership.range } : {}) };
}

export function eventSourceRange(event) {
    const matches = [...String(event?.summary || '').matchAll(/\(#(\d+)(?:-(\d+))?\)/gu)];
    return matches.length ? { from: Math.min(...matches.map(match => Number(match[1]))),
        to: Math.max(...matches.map(match => Number(match[2] || match[1]))) } : null;
}
