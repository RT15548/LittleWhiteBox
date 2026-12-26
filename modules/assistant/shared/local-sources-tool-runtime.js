import {
    INTERNAL_WORKSPACE_TOOL_NAMES,
    WORKSPACE_KERNEL_VERSION,
    WORKSPACE_SOURCES,
    buildWorkspaceOpMeta,
    isWorkspaceMutationTool,
} from './workspace-protocol.js';
import { getWorkspaceMutationPermissionError } from './workspace-mutation-policy.js';
import { captureWorkspacePath, workspaceMutationScopes, workspacePathRead } from './workspace-preconditions.js';
import { LOOKUP_SCOPE_LOCAL, normalizeLookupScope } from './lookup-scope.js';
import { stageWorkspaceImageBatch, workspaceImageObservations } from './workspace-images.js';
import { numberedConflictContext } from '../../agent-core/tools/patch-context.js';
import { normalizeLocalSourcePath } from './local-workspace-kernel.js';
import { parseNumberedQuote } from '../../agent-core/tools/numbered-lines.js';
import { splitSourceLines } from './read-window.js';

const MISSING_READ_ERRORS = new Set(['local_file_not_found', 'directory_not_found']);

// Record only complete lines actually present in the tool receipt (long lines may be clipped).
function readObservation(path, expected, result) {
    if (expected.file?.kind === 'image') return workspaceImageObservations([expected.file]);
    if (expected.kind !== 'file') return [{ path, scope: 'entry', expected }];
    const source = expected.file.content === '' ? [] : splitSourceLines(expected.file.content);
    const quote = result.contentFormat === 'numbered_lines' && parseNumberedQuote(result.content ?? '');
    const rows = (quote?.content ?? []).map((text, i) => [quote.first + i, text])
        .filter(([line, text]) => source[line - 1] === text);
    if (result.contentFormat === 'numbered_lines' && rows.length === source.length) return [{ path, scope: 'entry', expected }];
    return [{ path, scope: 'lines', rows, totalLines: result.totalLines, startLine: result.startLine, endLine: result.endLine }];
}

export function createLocalSourcesToolRuntime(deps) {
    const { getLocalSources, setLocalSources, normalizeLocalSourcesSnapshot, executeToolCall, repository } = deps;
    let stateWriteQueue = Promise.resolve();
    let workspaceVersion = 0;
    const recentOpIds = new Map();

    function enqueueStateWrite(task) {
        const queued = stateWriteQueue.then(task, task);
        stateWriteQueue = queued.then(() => undefined, (caughtError) => { console.warn({ source: import.meta.url, operation: "enqueueStateWrite" }, caughtError); });
        return queued;
    }

    function getSnapshot() {
        return normalizeLocalSourcesSnapshot(getLocalSources());
    }

    function getWorkspaceState() {
        return { version: workspaceVersion, kernelVersion: WORKSPACE_KERNEL_VERSION, snapshot: getSnapshot() };
    }

    function hydrateLocalSources(sources) {
        // Hydration is the window's observed snapshot, never a database write.
        return enqueueStateWrite(() => setLocalSources(normalizeLocalSourcesSnapshot(sources)));
    }

    function clearLocalSources() {
        setLocalSources([]);
        workspaceVersion = 0;
        recentOpIds.clear();
    }

    async function execute(name, args, options = {}) {
        const mutation = isWorkspaceMutationTool(name);
        const run = async () => {
            if (options.signal?.aborted) throw new Error('tool_aborted');
            const meta = buildWorkspaceOpMeta(options.workspaceMeta, {
                source: mutation ? WORKSPACE_SOURCES.TOOL : WORKSPACE_SOURCES.HYDRATE,
            });
            const permissionError = getWorkspaceMutationPermissionError(name, meta, args);
            if (permissionError) return { ok: false, error: permissionError };
            if (mutation && meta.opId && recentOpIds.has(meta.opId)) return recentOpIds.get(meta.opId);

            const binaryImport = name === INTERNAL_WORKSPACE_TOOL_NAMES.BATCH_WRITE_FILES
                && Array.isArray(args.files) && args.files.some(file => file && Object.hasOwn(file, 'blob'));
            if (binaryImport && meta.source !== WORKSPACE_SOURCES.UI_ACTION) {
                return { ok: false, error: 'workspace_source_permission_denied' };
            }
            let result;
            if (mutation) {
                const saved = await repository.commitWorkspaceMutation({
                    name, args, preconditions: meta.preconditions, signal: options.signal,
                    retryContent: meta.source === WORKSPACE_SOURCES.EDITOR ? meta.retryContent : undefined,
                    execute: async localSources => {
                        if (binaryImport) {
                            const staged = stageWorkspaceImageBatch(localSources, args.files);
                            return {
                                ...staged,
                                result: { ok: true, mode: 'batch_write', fileCount: staged.files.length, paths: staged.files.map(file => file.path) },
                            };
                        }
                        let nextSources = null;
                        const result = await executeToolCall(name, args, {
                            ...options, localSources, workspaceMeta: meta,
                            onLocalSourcesUpdated: value => { nextSources = value; },
                        });
                        return { result, nextSources };
                    },
                });
                result = saved.result;
                if (saved.conflictSnapshot) {
                    options.onWorkspaceConflict?.(saved.conflictSnapshot);
                    if (name === 'apply_patch') {
                        const current = path => captureWorkspacePath(saved.conflictSnapshot, path);
                        const files = args.files.map(file => ({ ...file, path: normalizeLocalSourcePath(file.path) }));
                        const issue = numberedConflictContext(files, result.conflictPaths, path => current(path).file?.content,
                            path => meta.preconditions.find(p => p.path === path && p.scope === 'entry')?.expected.file?.content);
                        result = { ...result, phase: 'failed', issue: issue ?? {
                            path: result.conflictPaths[0], message: 'Read the changed workspace path before retrying this edit.',
                        } };
                    }
                }
                if (saved.committed) {
                    setLocalSources(saved.localSources);
                    workspaceVersion += 1;
                    options.onLocalSourcesUpdated?.(saved.localSources, getWorkspaceState());
                    // A targeted merge never showed the rest of the changed file
                    // to the model. A queued line-number edit still has its old baseline.
                    options.onWorkspaceObserved?.(workspaceMutationScopes(name, args).filter(item => !saved.rebasedPaths?.includes(item.path)).map(item => ({
                        ...item, expected: captureWorkspacePath(saved.localSources, item.path, item.scope),
                    })));
                }
            } else {
                const readsWorkspace = ['Read', 'Glob', 'Grep'].includes(name)
                    && normalizeLookupScope(args?.scope) === LOOKUP_SCOPE_LOCAL;
                const localSources = readsWorkspace ? (await repository.readWorkspace()).localSources : getSnapshot();
                const lookupSources = name === 'Grep' ? localSources.map(source => ({
                    ...source, files: source.files.filter(file => file.kind !== 'image'),
                })) : localSources;
                result = await executeToolCall(name, args, { ...options, localSources: lookupSources, workspaceMeta: meta });
                const path = String(result?.path || '').replace(/\/+$/, '');
                if (name === 'Read' && (path === 'local' || path.startsWith('local/'))) {
                    if (result?.ok !== false) {
                        const expected = captureWorkspacePath(localSources, path);
                        options.onWorkspaceObserved?.(readObservation(path, expected, result));
                    } else if (MISSING_READ_ERRORS.has(result.error)) {
                        // Missing ancestors may need recreating too. A parent file's contents
                        // were not returned by this failed read and must remain unobserved.
                        options.onWorkspaceObserved?.(workspacePathRead(localSources, path).observations
                            .filter(item => item.expected.kind !== 'file'));
                    }
                }
            }
            const nextResult = result && typeof result === 'object'
                ? { ...result, workspaceVersion, kernelVersion: WORKSPACE_KERNEL_VERSION }
                : result;
            if (mutation && meta.opId && result?.ok !== false) {
                recentOpIds.set(meta.opId, nextResult);
                if (recentOpIds.size > 64) recentOpIds.delete(recentOpIds.keys().next().value);
            }
            return nextResult;
        };
        return mutation ? enqueueStateWrite(run) : run();
    }

    return { hydrateLocalSources, clearLocalSources, getSnapshot, getWorkspaceState, execute, flush: () => stateWriteQueue };
}
