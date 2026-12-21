import db from '../shared/session-db.js';
import { CURRENT_SESSION_META_KEY, createAssistantSessionId, assertCurrentSession } from '../shared/session-identity.js';
import { workspaceRepository } from '../shared/workspace-repository.js';
import { restoreCompactions } from '../app-src/state/compaction-history.js';

// Only the current conversation and workspace documents travel. Never export other
// meta keys, device layout, provider configuration, or orphaned image bytes.
const tables = ['meta', 'sessions', 'messages', 'plans', 'workspace', 'workspaceImageBlobs'];

export async function readBackup(sessionId) {
    return db.transaction('r', tables, async () => {
        await assertCurrentSession(db.meta, sessionId);
        const session = await db.sessions.get(sessionId);
        const { localSources, deletedCardFiles, blobs } = await workspaceRepository.readDocuments();
        const messages = await db.messages.where('sessionId').equals(sessionId).sortBy('order');
        const plans = await db.plans.where('sessionId').equals(sessionId).toArray();
        return { data: { messages: messages.map(({ sessionId: _id, order: _order, ...message }) => message),
            plans: plans.map(({ sessionId: _id, ...plan }) => plan), compactions: restoreCompactions(session),
            modelUsage: session?.modelUsage,
            archivedSkillIds: session?.archivedSkillIds ?? [], localSources, deletedCardFiles }, blobs };
    });
}

// No network, decompression or UI work inside this transaction. A failed put
// (including quota failure) rolls back documents, images, chat and its pointer together.
export async function replaceFromBackup(expectedId, { data, blobs }) {
    const sessionId = createAssistantSessionId();
    await db.transaction('rw', tables, async () => {
        await assertCurrentSession(db.meta, expectedId);
        await db.messages.where('sessionId').equals(expectedId).delete();
        await db.plans.where('sessionId').equals(expectedId).delete();
        await db.sessions.delete(expectedId);
        await workspaceRepository.replaceDocuments(data, blobs);
        await db.messages.bulkAdd(data.messages.map((message, order) => ({ ...message, order, sessionId })));
        await db.plans.bulkAdd(data.plans.map(plan => ({ ...plan, sessionId })));
        await db.sessions.add({ id: sessionId, updatedAt: Date.now(), compactions: data.compactions,
            modelUsage: data.modelUsage, archivedSkillIds: data.archivedSkillIds });
        await db.meta.put({ key: CURRENT_SESSION_META_KEY, value: sessionId, updatedAt: Date.now() });
    });
    return sessionId;
}
