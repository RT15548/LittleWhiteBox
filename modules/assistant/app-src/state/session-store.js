import { restoreCompactions } from './compaction-history.js';
import { resetMessageWindow } from '../../../agent-core/ui/message-windowing.js';
import db, { metaTable, messagesTable, plansTable, sessionsTable, workspaceTable, workspaceImageBlobsTable } from './session-db.js';
import { workspaceRepository } from '../../shared/workspace-repository.js';
import { captureWorkspacePath, workspaceMutationScopes } from '../../shared/workspace-preconditions.js';
import { upsertLocalSourceFile } from '../../shared/local-workspace-kernel.js';
import { INTERNAL_WORKSPACE_TOOL_NAMES } from '../../shared/workspace-protocol.js';
import { COMPOSER_COPY } from '../ui/composer-copy.js';
import { describePersistenceError } from '../../shared/persistence-error.js';
import { loadedSkillIds } from '../../shared/skill-tools.js';
import { CURRENT_SESSION_META_KEY, createAssistantSessionId, assertCurrentSession } from '../../shared/session-identity.js';

const LEGACY_SESSION_ID = 'default';

// File creation joins the session transaction. A path created by another
// window since the paste must never turn this into an overwrite.
async function storeTextFiles(files) {
    const name = INTERNAL_WORKSPACE_TOOL_NAMES.BATCH_WRITE_FILES;
    const args = { files };
    const preconditions = workspaceMutationScopes(name, args).map(item => ({
        ...item, expected: captureWorkspacePath([], item.path),
    }));
    const saved = await workspaceRepository.commitWorkspaceMutation({
        name, args, preconditions,
        execute(sources) {
            let nextSources = sources;
            const observations = [];
            for (const { path, content } of files) {
                const update = upsertLocalSourceFile(nextSources, path, content);
                if (update.fileExisted) throw new Error(COMPOSER_COPY.fileExists);
                nextSources = update.nextSources;
                observations.push({ path, scope: 'entry', expected: { kind: 'file', file: update.file } });
            }
            return { nextSources, result: { observations } };
        },
    });
    if (!saved.committed) throw new Error(COMPOSER_COPY.fileExists);
    return saved.result.observations;
}
let writeQueue = Promise.resolve();

function cloneJson(value) {
    if (value === undefined) return undefined;
    try {
        return JSON.parse(JSON.stringify(value));
    } catch {
        return undefined;
    }
}

function serializeMessage(message, normalizeAttachments, normalizeThoughtBlocks, order, sessionId) {
    return {
        sessionId,
        order,
        role: message.role,
        ...(message.turnUsage && { turnUsage: message.turnUsage }),
        ...(message.localOperation === true ? { localOperation: true } : {}),
        ...(message.compactionEpoch ? { compactionEpoch: message.compactionEpoch } : {}),
        content: String(message.content || ''),
        ...(message.handoff ? { handoff: String(message.handoff) } : {}),
        ...(message.error === true ? { error: true } : {}),
        attachments: normalizeAttachments(message.attachments).map((attachment) => ({
            kind: attachment.kind,
            name: attachment.name,
            type: attachment.type,
            size: attachment.size,
        })),
        toolCallId: message.toolCallId || '',
        toolName: message.toolName || '',
        toolCalls: Array.isArray(message.toolCalls)
            ? message.toolCalls.map((toolCall) => ({
                id: toolCall.id || '',
                name: toolCall.name || '',
                arguments: String(toolCall.arguments || '{}'),
                ...(Object.prototype.hasOwnProperty.call(toolCall || {}, 'providerId')
                    ? { providerId: String(toolCall.providerId || '') }
                    : {}),
            }))
            : [],
        thoughts: normalizeThoughtBlocks(message.thoughts).map((item) => ({
            label: item.label,
            text: item.text,
        })),
        providerPayload: cloneJson(message?.providerPayload),
    };
}

function normalizeRestoredMessage(message, deps) {
    const { normalizeAttachments, normalizeThoughtBlocks, createRequestId } = deps;
    if (!message || typeof message !== 'object') return null;
    if (!['user', 'assistant', 'tool', 'notice'].includes(message.role)) return null;
    if (message.approvalRequest) return null;

    return {
        role: message.role,
        ...(message.turnUsage && { turnUsage: message.turnUsage }),
        ...(message.localOperation === true ? { localOperation: true } : {}),
        ...(message.compactionEpoch ? { compactionEpoch: message.compactionEpoch } : {}),
        content: String(message.content || ''),
        ...(message.handoff ? { handoff: String(message.handoff) } : {}),
        ...(message.error === true ? { error: true } : {}),
        attachments: normalizeAttachments(message.attachments || []),
        toolCallId: message.toolCallId ? String(message.toolCallId) : undefined,
        toolName: message.toolName ? String(message.toolName) : undefined,
        toolCalls: Array.isArray(message.toolCalls)
            ? message.toolCalls
                .filter((toolCall) => toolCall && typeof toolCall === 'object' && toolCall.name)
                .map((toolCall) => ({
                    id: String(toolCall.id || createRequestId('tool')),
                    name: String(toolCall.name || ''),
                    arguments: String(toolCall.arguments || '{}'),
                    ...(Object.prototype.hasOwnProperty.call(toolCall || {}, 'providerId')
                        ? { providerId: String(toolCall.providerId || '') }
                        : {}),
                }))
            : undefined,
        thoughts: normalizeThoughtBlocks(message.thoughts || []),
        providerPayload: cloneJson(message?.providerPayload),
    };
}

function isPersistableMessage(message) {
    if (!message || typeof message !== 'object') return false;
    if (message.streaming) return false;
    if (message.approvalRequest) return false;
    return true;
}

export function createSessionStore(deps) {
    const {
        state,
        createRequestId,
        normalizeAttachments,
        normalizeThoughtBlocks,
        getActiveContextMessages,
    } = deps;

    let currentSessionId = '';

    async function persistCurrentSessionId(sessionId) {
        const nextSessionId = String(sessionId || '').trim() || createAssistantSessionId();
        await metaTable.put({
            key: CURRENT_SESSION_META_KEY,
            value: nextSessionId,
            updatedAt: Date.now(),
        });
        currentSessionId = nextSessionId;
        state.assistantSessionId = currentSessionId;
        return currentSessionId;
    }

    async function resolveCurrentSessionId() {
        if (currentSessionId) return currentSessionId;

        const saved = await metaTable.get(CURRENT_SESSION_META_KEY);
        const savedSessionId = String(saved?.value || '').trim();
        if (savedSessionId) {
            currentSessionId = savedSessionId;
            state.assistantSessionId = currentSessionId;
            return currentSessionId;
        }

        const hasLegacySession = !!(await sessionsTable.get(LEGACY_SESSION_ID))
            || (await messagesTable.where('sessionId').equals(LEGACY_SESSION_ID).count()) > 0;
        return await persistCurrentSessionId(hasLegacySession ? LEGACY_SESSION_ID : createAssistantSessionId());
    }

    function getCurrentSessionIdSync() {
        if (!currentSessionId) {
            currentSessionId = String(state.assistantSessionId || '').trim() || LEGACY_SESSION_ID;
            state.assistantSessionId = currentSessionId;
        }
        return currentSessionId;
    }

    function buildSnapshot(appendedMessage) {
        const sessionId = getCurrentSessionIdSync();
        const messages = getActiveContextMessages().filter(isPersistableMessage);
        // A retry's streaming draft is not a replacement for the last saved reply.
        if (state.activeRun?.reconnectTail) messages.push(...state.activeRun.reconnectTail);
        if (isPersistableMessage(appendedMessage)) messages.push(appendedMessage);
        const activeMessages = messages.map((message, index) =>
            serializeMessage(message, normalizeAttachments, normalizeThoughtBlocks, index, sessionId));

        return {
            sessionId,
            mainUsage: state.modelUsage,
            compactions: state.compactions || [],
            archivedSkillIds: loadedSkillIds([], state.archivedSkillIds),
            messages: activeMessages,
        };
    }

    async function saveSnapshot(snapshot, files) {
        const tables = [metaTable, sessionsTable, messagesTable];
        if (files?.length) tables.push(workspaceTable, workspaceImageBlobsTable);
        return db.transaction('rw', tables, async () => {
            await assertCurrentSession(metaTable, snapshot.sessionId);
            const observations = files?.length ? await storeTextFiles(files) : null;
            await sessionsTable.put({
                id: snapshot.sessionId,
                mainUsage: snapshot.mainUsage,
                updatedAt: Date.now(),
                compactions: snapshot.compactions,
                archivedSkillIds: snapshot.archivedSkillIds,
            });
            await messagesTable.where('sessionId').equals(snapshot.sessionId).delete();
            if (snapshot.messages.length) {
                await messagesTable.bulkPut(snapshot.messages);
            }
            return observations;
        });
    }

    function persistSession(appendedMessage, files) {
        const snapshot = buildSnapshot(appendedMessage);
        writeQueue = writeQueue
            .catch((caughtError) => { console.warn({ source: import.meta.url, operation: "persistSession" }, caughtError); })
            .then(async () => {
                try {
                    const observations = await saveSnapshot(snapshot, files);
                    return observations ? { ok: true, observations } : { ok: true };
                } catch (error) {
                    console.error('[Assistant] 保存会话失败:', error);
                    return {
                        ok: false,
                        error: describePersistenceError(error),
                    };
                }
            });
        return writeQueue;
    }

    function clearSession() {
        writeQueue = writeQueue
            .catch((caughtError) => { console.warn({ source: import.meta.url, operation: "clearSession" }, caughtError); })
            .then(async () => {
                try {
                    const previousSessionId = await resolveCurrentSessionId();
                    const nextSessionId = createAssistantSessionId();
                    await db.transaction('rw', sessionsTable, messagesTable, plansTable, metaTable, async () => {
                        await assertCurrentSession(metaTable, previousSessionId);
                        await messagesTable.where('sessionId').equals(previousSessionId).delete();
                        await sessionsTable.delete(previousSessionId);
                        await plansTable.where('sessionId').equals(previousSessionId).delete();
                        await metaTable.put({ key: CURRENT_SESSION_META_KEY, value: nextSessionId, updatedAt: Date.now() });
                    });
                    currentSessionId = nextSessionId;
                    state.assistantSessionId = nextSessionId;
                    state.messages = [];
                    state.modelUsage = null;
                    state.compactions = [];
                    state.compactionPending = false;
                    state.archivedSkillIds = [];
                    resetMessageWindow(state);
                    return {
                        ok: true,
                        sessionId: nextSessionId,
                        previousSessionId,
                    };
                } catch (error) {
                    console.error('[Assistant] 清空会话失败:', error);
                    return {
                        ok: false,
                        error: describePersistenceError(error),
                    };
                }
            });
        return writeQueue;
    }

    async function restoreSession() {
        const sessionId = await resolveCurrentSessionId();
        const session = await sessionsTable.get(sessionId);
        const messages = await messagesTable.where('sessionId').equals(sessionId).toArray();
        messages.sort((left, right) => Number(left.order || 0) - Number(right.order || 0));
        adoptSession(sessionId, session, messages);
        state.sidebarCollapsed = true;
    }

    function adoptSession(sessionId, session, messages) {
        currentSessionId = sessionId;
        state.assistantSessionId = sessionId;
        // Older modelUsage totals combined main, delegate and summary calls and cannot be split.
        state.modelUsage = session?.mainUsage ?? null;
        state.messages = messages.map(message => normalizeRestoredMessage(message, {
            normalizeAttachments, normalizeThoughtBlocks, createRequestId,
        })).filter(Boolean);
        state.compactions = restoreCompactions(session);
        state.compactionPending = false;
        state.archivedSkillIds = loadedSkillIds([], session?.archivedSkillIds);
        resetMessageWindow(state);
    }

    return {
        clearSession,
        persistSession,
        restoreSession,
        adoptSession,
        waitForWrites: () => writeQueue,
    };
}
