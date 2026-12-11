import { inputDigest } from '../utils/vector-input-digest.js';
import { matchesVectorSource } from '../utils/vector-source.js';

/** 从统一的材料集合中挑出缺失或无效的配对。 */
export function selectChunksForRepair(materials, vectorDescriptors, fingerprint) {
    const byId = new Map(vectorDescriptors.map(item => [item.chunkId, item]));
    return materials
        .filter(chunk => {
            const vector = byId.get(chunk.chunkId);
            return !vector?.valid || vector.fingerprint !== fingerprint
                || !matchesVectorSource(vector, { sourceHash: inputDigest('chunk', chunk.text) });
        });
}
