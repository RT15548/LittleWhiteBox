import { readableCardWorkspacePath, storedCardWorkspacePath } from '../../../card-workspace/paths.js';
import { normalizeLocalDirectoryPath } from '../../shared/local-workspace-kernel.js';
import { observeRunWorkspace, workspacePathRead } from '../../shared/workspace-preconditions.js';
import { INTERNAL_WORKSPACE_TOOL_NAMES } from '../../shared/workspace-protocol.js';

export function createWorkspaceScriptFiles({ run, signal, readWorkspace, flush, callHostTool }) {
    const batch = INTERNAL_WORKSPACE_TOOL_NAMES.BATCH_WRITE_FILES;
    return Object.freeze({
        async list(directory = 'local/') {
            const prefix = normalizeLocalDirectoryPath(storedCardWorkspacePath(directory));
            if (!prefix) throw new Error(`local_path_required: ${directory}`);
            const { localSources } = await readWorkspace();
            return localSources.flatMap(source => source.files.filter(file => file.path.startsWith(prefix))
                .map(file => readableCardWorkspacePath(file.path)));
        },
        async read(publicPath) {
            const path = storedCardWorkspacePath(publicPath);
            if (!await flush({ toolName: 'Write', args: { path } })) throw new Error(`workspace_unsaved_changes: ${publicPath}`);
            const { localSources } = await readWorkspace();
            const { target: { kind, file }, observations } = workspacePathRead(localSources, path);
            if (file?.kind === 'image') throw new Error(`unsupported_text_file: ${publicPath}`);
            observeRunWorkspace(run, observations);
            if (kind === 'directory') throw new Error(`Expected a text file, found a directory: ${publicPath}`);
            if (kind === 'absent') throw new Error(`local_file_not_found: ${publicPath}`);
            return file.content;
        },
        async write(files) {
            if (!Array.isArray(files)) throw new TypeError('Expected an array of { path, content }.');
            const args = { files: files.map(({ path, content }) => {
                if (typeof content !== 'string') throw new TypeError(`Expected text content: ${path}`);
                return { path: storedCardWorkspacePath(path), content };
            }) };
            const result = await callHostTool(batch, args, { runId: run?.id, signal });
            if (!result.ok) {
                const paths = (result.conflictPaths || []).map(readableCardWorkspacePath);
                throw Object.assign(new Error([result.error, ...paths, result.message].filter(Boolean).join(': ')), { code: result.error, details: { paths } });
            }
            return result.paths.map(readableCardWorkspacePath);
        },
    });
}
