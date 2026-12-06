import db, { workspaceImageBlobsTable, workspaceTable } from './session-db.js';
import { reconcileDeletedCardFiles } from '../../card-workspace/deleted-files.js';
import { normalizeWorkspaceState, normalizeWorkspaceUiState, WORKSPACE_RECORD_ID, workspaceImageReferences } from './workspace-state.js';
import { findLocalSourceFileByPath, normalizeLocalSources, validateLocalSourcesSnapshot } from './local-workspace-kernel.js';
import { applyWorkspaceObservations, findWorkspaceConflicts, reconcileEditorWriteRetry, verifiedPatchPaths, WORKSPACE_CONFLICT } from './workspace-preconditions.js';

const CONFLICT_HINT = Object.freeze({
    appeared: '目标路径原先不存在。请先读取新出现的内容，再决定如何修改。',
    changed: '目标路径已被其他操作修改。请重新读取最新内容，再决定如何修改。',
});

export function createWorkspaceRepository(database = db) {
    const table = database.table(workspaceTable.name);
    const imageTable = database.table(workspaceImageBlobsTable.name);

    async function readWorkspaceImageById(id) {
        const entry = await imageTable.get(id);
        if (!entry) throw new Error('workspace_image_blob_not_found');
        return entry.blob;
    }

    async function readWorkspaceImage(path) {
        return database.transaction('r', table, imageTable, async () => {
            const { localSources } = await readWorkspace();
            const file = findLocalSourceFileByPath(path, localSources);
            if (!file) throw new Error('local_file_not_found');
            if (file.kind !== 'image') throw new Error('workspace_image_required');
            return { file, blob: await readWorkspaceImageById(file.blobId) };
        });
    }

    async function readWorkspace() {
        return normalizeWorkspaceState(await table.get(WORKSPACE_RECORD_ID));
    }

    // These participate in the caller's wider conversation+workspace transaction.
    async function readDocuments() {
        const workspace = await table.get(WORKSPACE_RECORD_ID);
        const localSources = workspace?.localSources ?? [];
        const refs = workspaceImageReferences(localSources);
        const images = await imageTable.bulkGet([...refs.keys()]);
        return { localSources, deletedCardFiles: workspace?.deletedCardFiles ?? [], blobs: images.map(row => row?.blob) };
    }

    async function replaceDocuments({ localSources, deletedCardFiles }, blobs) {
        const ui = normalizeWorkspaceUiState(await table.get(WORKSPACE_RECORD_ID));
        const ids = [...workspaceImageReferences(localSources).keys()];
        await imageTable.clear();
        await imageTable.bulkAdd(ids.map((id, i) => ({ id, blob: blobs[i] })));
        await table.put({ ...ui, id: WORKSPACE_RECORD_ID, updatedAt: Date.now(), localSources,
            ...(deletedCardFiles.length ? { deletedCardFiles } : {}) });
    }

    async function saveWorkspaceUiState(value) {
        const ui = normalizeWorkspaceUiState(value);
        await database.transaction('rw', table, async () => {
            const current = await table.get(WORKSPACE_RECORD_ID);
            await table.put({ ...normalizeWorkspaceState(current), ...ui, id: WORKSPACE_RECORD_ID, updatedAt: Date.now() });
        });
    }

    async function commitWorkspaceMutation({ name, args, preconditions, execute, signal, retryContent }) {
        return database.transaction('rw', table, imageTable, async () => {
            const current = normalizeWorkspaceState(await table.get(WORKSPACE_RECORD_ID));
            if (signal?.aborted) throw new Error('tool_aborted');
            let conflictPaths = findWorkspaceConflicts(name, args, preconditions, current.localSources);
            const rebasedPaths = name === 'apply_patch' && conflictPaths.length
                ? verifiedPatchPaths(args, conflictPaths, preconditions, current.localSources) : [];
            if (rebasedPaths.length) conflictPaths = conflictPaths.filter(path => !rebasedPaths.includes(path));
            let replaySources = null;
            if (conflictPaths.length && name === 'Write' && typeof retryContent === 'string') {
                const reconciled = reconcileEditorWriteRetry(args.path ?? args.filePath, retryContent, preconditions, current.localSources);
                conflictPaths = findWorkspaceConflicts(name, args, reconciled, current.localSources);
                if (!conflictPaths.length && reconciled !== preconditions && args.content === retryContent) {
                    // Recreate the original receipt with the existing handler,
                    // without rewriting a confirmed file or its original content.
                    replaySources = applyWorkspaceObservations(current.localSources, preconditions);
                }
            }
            if (conflictPaths.length) {
                const reasons = conflictPaths.map(path => preconditions.find(p => p.path === path)?.expected.kind === 'absent' ? 'appeared' : 'changed');
                return {
                    result: { ok: false, error: WORKSPACE_CONFLICT, conflictPaths, message: [...new Set(reasons)].map(key => CONFLICT_HINT[key]).join(' ') },
                    conflictSnapshot: current.localSources,
                    committed: false,
                };
            }
            // Mutation handlers stage changes from this snapshot only; no fetch,
            // UI callback, or host message may run inside this transaction.
            const { result, nextSources, newImageBlobs, cardSync, filesUnchanged } = await execute(replaySources ?? current.localSources);
            if (signal?.aborted) throw new Error('tool_aborted');
            if (result?.ok === false || nextSources === null) return { result, committed: false };
            if (replaySources) return { result, committed: true, localSources: current.localSources };
            const localSources = filesUnchanged ? current.localSources : normalizeLocalSources(nextSources);
            const deleted = reconcileDeletedCardFiles(current.deletedCardFiles || [], current.localSources, localSources, cardSync);
            if (filesUnchanged && deleted.length === (current.deletedCardFiles?.length || 0)
                && deleted.every((path, index) => path === current.deletedCardFiles[index])) return { result, committed: true, localSources };
            const validation = validateLocalSourcesSnapshot(localSources);
            if (!validation.ok) throw new Error('workspace_invariant_failed');
            const previousImages = workspaceImageReferences(current.localSources);
            const nextImages = workspaceImageReferences(localSources);
            for (const [id, file] of nextImages) {
                const previous = previousImages.get(id);
                if (previous) {
                    if (previous.mimeType !== file.mimeType || previous.sizeBytes !== file.sizeBytes) throw new Error('workspace_invariant_failed');
                    continue;
                }
                const blob = newImageBlobs?.get(id);
                if (!(blob instanceof Blob) || blob.type !== file.mimeType || blob.size !== file.sizeBytes) {
                    throw new Error('workspace_image_blob_required');
                }
                await imageTable.add({ id, blob });
            }
            const removedIds = [...previousImages.keys()].filter(id => !nextImages.has(id));
            if (removedIds.length) await imageTable.bulkDelete(removedIds);
            if (signal?.aborted) throw new Error('tool_aborted');
            const record = { ...current, localSources, id: WORKSPACE_RECORD_ID, updatedAt: Date.now() };
            if (deleted.length) record.deletedCardFiles = deleted;
            else delete record.deletedCardFiles;
            await table.put(record);
            if (signal?.aborted) throw new Error('tool_aborted');
            return { result, committed: true, localSources, rebasedPaths };
        });
    }

    return { readWorkspace, readDocuments, replaceDocuments, saveWorkspaceUiState, commitWorkspaceMutation, readWorkspaceImage, readWorkspaceImageById };
}

export const workspaceRepository = createWorkspaceRepository();
