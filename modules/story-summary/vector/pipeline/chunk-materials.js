import { chunkMessage } from './chunk-text.js';
import { inputDigest } from '../utils/vector-input-digest.js';
import { chunkIdFloor } from '../utils/chunk-id.js';

// Saved inputs own an already processed floor. Later chat additions must not
// manufacture extra chunks. Read current prose only for an absent floor or a
// missing material whose identity is still evidenced by an orphan vector.
export function collectChunkMaterials(chat, storedChunks, vectorDescriptors, floors = chat.keys()) {
    const materials = new Map(storedChunks.map(chunk => [chunk.chunkId, chunk]));
    const storedFloors = new Set(storedChunks.map(chunk => chunk.floor));
    const orphans = new Map(vectorDescriptors.filter(row => !materials.has(row.chunkId)).map(row => [row.chunkId, row]));
    const orphanFloors = new Set([...orphans.keys()].map(chunkIdFloor));
    for (const floor of floors) {
        const absentFloor = !storedFloors.has(floor) && !orphanFloors.has(floor);
        if (!absentFloor && !orphanFloors.has(floor)) continue;
        for (const chunk of chunkMessage(floor, chat[floor])) {
            if (absentFloor || orphans.get(chunk.chunkId)?.sourceHash === inputDigest('chunk', chunk.text)) materials.set(chunk.chunkId, chunk);
        }
    }
    return [...materials.values()];
}
