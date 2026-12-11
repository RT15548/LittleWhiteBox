import { getAllChunks, getChunksByFloors, getChunkVectorDescriptors, getMeta, updateMeta, saveChunks, saveChunkVectors } from '../storage/chunk-store.js';
import { chunkIdFloor } from '../utils/chunk-id.js';
import { collectChunkMaterials } from './chunk-materials.js';
import { getContext } from '../../data/memory-context.js';
import { getChatIdentity } from '../../data/chat-identity.js';
import { getEngineFingerprint } from '../utils/embedder.js';
import { embedForStorage, acknowledgeStoredEmbeddings } from '../runtime/embedding-receipts.js';
import { getEmbeddingFailureDetails } from '../llm/embedding-failure.js';
import { selectChunksForRepair } from './chunk-repair-policy.js';
import { inputDigest } from '../utils/vector-input-digest.js';
import { trackVectorActivity } from '../runtime/vector-activity.js';

import { getMemorySourceEnd } from '../../data/memory-source-end.js';

const REPAIR_BATCH_SIZE = 20;

/** 自动维护与手动补齐共用：按已保存材料补向量，不重新解释已有楼层。 */
export async function repairMissingChunks(options) {
    return trackVectorActivity({ chatId: options.chatId, phase: 'l1-vector-repair', api: options.vectorConfig?.embeddingApi, unit: 'chunks' },
        activity => repairMissingChunksInner(options, activity));
}

async function repairMissingChunksInner({ chatId, chat, vectorConfig, signal, shouldCancel, onProgress, retryFailed = false, commit = task => task(), floors, progressLimit = Infinity }, activity) {
    const identity = getChatIdentity(getContext());
    const isCancelled = () => signal?.aborted || shouldCancel?.() === true
        || getChatIdentity(getContext()) !== identity;
    let repaired = 0;
    const chunks = [];
    let phase = 'read';
    const cancelled = () => ({ success: false, cancelled: true, repaired, chunks });
    try {
        if (isCancelled()) return cancelled();
        if (!identity) return { success: false, repaired, chunks, code: 'no_active_chat' };
        const fingerprint = getEngineFingerprint(vectorConfig);
        const meta = await getMeta(chatId);
        if (meta.fingerprint && meta.fingerprint !== fingerprint) {
            return { success: false, repaired, chunks, code: 'fingerprint_mismatch' };
        }
        const [stored, vectors] = floors?.length === 0 ? [[], []] : await Promise.all([
            floors ? getChunksByFloors(chatId, floors) : getAllChunks(chatId), getChunkVectorDescriptors(chatId, floors),
        ]);
        if (isCancelled()) return cancelled();
        const endFloor = getMemorySourceEnd(chat);
        const materials = collectChunkMaterials(chat, stored, vectors, floors);
        const held = new Set(meta.legacyHeld?.chunks);
        const eligible = materials.filter(chunk => chunk.floor <= endFloor && !held.has(chunk.chunkId));
        const missing = selectChunksForRepair(eligible, vectors, fingerprint);
        activity.update({ total: missing.length });
        const storedIds = new Set(stored.map(chunk => chunk.chunkId));
        const newMaterials = eligible.filter(chunk => !storedIds.has(chunk.chunkId));
        if (newMaterials.length) {
            phase = 'materials';
            await commit(() => saveChunks(chatId, newMaterials));
            chunks.push(...newMaterials);
            if (isCancelled()) return cancelled();
        }
        onProgress?.(0, missing.length);
        for (let i = 0; i < missing.length; i += REPAIR_BATCH_SIZE) {
            if (isCancelled()) return cancelled();
            const batch = missing.slice(i, i + REPAIR_BATCH_SIZE);
            phase = 'embedding';
            activity.update({ state: 'embedding', activeUnits: batch.length });
            const texts = batch.map(chunk => chunk.text);
            const embeddings = await embedForStorage(texts, vectorConfig, { chatId: identity, signal, retryFailed });
            if (isCancelled()) return cancelled();
            phase = 'write';
            activity.update({ state: 'saving', activeUnits: 0 });
            await commit(() => saveChunkVectors(chatId, batch.map((chunk, index) => ({
                chunkId: chunk.chunkId, vector: embeddings[index], sourceHash: inputDigest('chunk', chunk.text),
            })), fingerprint));
            acknowledgeStoredEmbeddings(texts, vectorConfig, { chatId: identity });
            repaired += batch.length;
            activity.update({ completed: repaired });
            onProgress?.(repaired, missing.length);
        }
        if (isCancelled()) return cancelled();
        phase = 'metadata';
        const materialIds = new Set(materials.map(chunk => chunk.chunkId));
        const orphans = new Set();
        for (const row of vectors) if (!materialIds.has(row.chunkId)) {
            held.add(row.chunkId);
            orphans.add(chunkIdFloor(row.chunkId));
        }
        let firstHeld = Infinity;
        for (const id of held) {
            const floor = chunkIdFloor(id);
            if (Number.isInteger(floor)) firstHeld = Math.min(firstHeld, floor);
        }
        const progress = Math.min(endFloor, firstHeld - 1, progressLimit);
        if (meta.lastChunkFloor < progress || meta.fingerprint !== fingerprint) {
            await commit(() => updateMeta(chatId, { lastChunkFloor: Math.max(meta.lastChunkFloor, progress), fingerprint }));
        }
        return { success: true, repaired, chunks, ...(floors && { watermark: Math.max(meta.lastChunkFloor, progress), fingerprint, orphans }) };
    } catch (error) {
        if (isCancelled()) return cancelled();
        if (phase === 'embedding') {
            return { success: false, repaired, chunks, ...getEmbeddingFailureDetails(error), error };
        }
        const code = phase === 'materials'
            ? 'chunk_write_failed'
            : phase === 'write'
                ? 'vector_write_failed'
                : phase === 'metadata'
                    ? 'metadata_write_failed'
                    : 'chunk_read_failed';
        return { success: false, repaired, chunks, code, error };
    }
}
