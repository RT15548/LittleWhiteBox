import { movedAtomId, projectFloor, swappedFloor } from '../../data/source-operation.js';
import { chunkIdFloor, makeChunkId } from '../utils/chunk-id.js';

// Both scoped vectors and unresolved old records use the same floor map.
export function sourcePosition(kind, id, floor, operations) {
    if (kind === 'events') return { id, floor };
    if (kind === 'chunks') floor = chunkIdFloor(id);
    for (const { move, swap, floor: changed } of operations) {
        const to = swap ? swappedFloor(swap, floor) : move ? projectFloor(move, floor) : floor === changed ? null : floor;
        if (to === null || kind === 'states' && move?.dependent?.includes(floor)) return null;
        if (to !== floor) id = kind === 'states' ? movedAtomId(id, floor, to) : makeChunkId(to, Number(id.split('-')[2]));
        floor = to;
    }
    return { id, floor };
}
