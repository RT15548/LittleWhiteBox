import { captureDreamEventSource } from './event-source.js';
import { captureDreamAnchorSource } from './anchor-source.js';

/**
 * Describe the final assembly without rendering, resolving or writing sources.
 * Floors and card IDs here are only locators within the preparing generation;
 * the version writer must resolve them before a receipt can be persisted.
 */
export function captureDreamAdmission(owners, scatteredGroups, causalByEvent, eventIndex) {
    const chunks = groups => groups.flatMap(group => group.l1Chunks.map(chunk => ({
        floor: chunk.floor,
        index: chunk.chunkIdx,
        id: chunk.chunkId,
        text: String(chunk.text || '').trim(),
    })));

    return {
        events: owners.map(({ event, evidenceGroups }) => ({
            event: captureDreamEventSource(event),
            excerpts: chunks(evidenceGroups),
            anchors: evidenceGroups.flatMap(group => group.l0Atoms.map(captureDreamAnchorSource)).filter(Boolean),
            causal: (causalByEvent.get(event.id) || []).map(({ eventId, direction }) => ({
                event: captureDreamEventSource(eventIndex.get(eventId)), direction,
            })),
        })),
        excerpts: chunks(scatteredGroups),
    };
}
