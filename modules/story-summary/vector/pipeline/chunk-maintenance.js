import { buildIncrementalChunks } from './chunk-builder.js';
import { repairMissingChunks } from './chunk-repair.js';
import { getMeta, hasStoredChunksAfterFloor, getChunkGapFloors } from '../storage/chunk-store.js';
import { getMemorySourceEnd } from '../../data/memory-source-end.js';
import { chunkIdFloor } from '../utils/chunk-id.js';

// Runtime worklist, owned by the loaded chat. Disk keys are the authority
// after a reopen; never use a session cursor as a persisted recall boundary.
const appendSessions = new WeakMap();
function sessionFor(owner, chatId) {
    let session = appendSessions.get(owner);
    if (session?.chatId !== chatId) {
        session = { chatId, end: null, gaps: new Set() };
        appendSessions.set(owner, session);
    }
    return session;
}

export function noteChunkInspection(owner, chatId, check) {
    const session = sessionFor(owner, chatId);
    for (const floor of check.missingChunkFloors || []) session.gaps.add(floor);
    const details = check.diagnostic?.details;
    if (details?.kind === 'chunk' && details.repairable) {
        const floor = chunkIdFloor(details.id);
        if (Number.isInteger(floor)) session.gaps.add(floor);
    }
}

async function maintainAppend(options, meta) {
    const { targetChatId: chatId, chatSnapshot: chat, appendOwner, changedFloors } = options;
    const end = getMemorySourceEnd(chat), session = sessionFor(appendOwner, chatId);
    const fresh = session.end == null || end < session.end || meta.lastChunkFloor < session.watermark || meta.fingerprint !== session.fingerprint;
    const work = fresh ? await getChunkGapFloors(chatId, end) : new Set();
    if (!fresh) for (let floor = session.end + 1; floor <= end; floor++) work.add(floor);
    for (const floor of session.gaps) work.add(floor);
    for (const floor of changedFloors || []) work.add(floor);
    let incremental = { built: 0, chunks: [] };
    if (meta.lastChunkFloor < end && !meta.legacyHeld?.chunks?.length && (fresh || session.end <= meta.lastChunkFloor)
        && !await hasStoredChunksAfterFloor(chatId, meta.lastChunkFloor, end + 1)) {
        incremental = await buildIncrementalChunks(options);
        if (!incremental.success) return incremental;
        for (let floor = incremental.startFloor; floor <= incremental.endFloor; floor++) work.delete(floor);
    }
    const floors = [...work].filter(floor => floor >= 0 && floor <= end);
    const orphans = fresh ? new Set() : new Set(session.orphans);
    for (const floor of floors) orphans.delete(floor);
    let progressLimit = Infinity;
    for (const floor of orphans) progressLimit = Math.min(progressLimit, floor - 1);
    const repair = await repairMissingChunks({
        ...options, chatId, chat, floors,
        // An unproven orphan from a previous round still pins the durable
        // boundary. Processing the new tail cannot certify that earlier gap.
        progressLimit,
    });
    if (repair.success) {
        session.end = end;
        session.watermark = repair.watermark;
        session.fingerprint = repair.fingerprint;
        for (const floor of repair.orphans) orphans.add(floor);
        session.orphans = orphans;
        for (const floor of session.gaps) if (floor <= end) session.gaps.delete(floor);
    }
    return { ...incremental, ...repair, chunks: [...(incremental.chunks || []), ...repair.chunks] };
}

export async function maintainChunks(options) {
    try {
        return await maintainAppend(options, await getMeta(options.targetChatId));
    } catch (error) {
        return {
            built: 0, chunks: [], success: false, code: 'chunk_read_failed', error,
            cancelled: options.signal?.aborted || options.shouldCancel?.() === true,
        };
    }
}
