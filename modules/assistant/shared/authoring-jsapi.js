// The script runs on the host; the assistant window owns the editor and file writes.
export const WORKSPACE_SCRIPT_SURFACE = 'xbAssistantWorkspaceScript';

export function withAuthoringJsApiManifest(manifest) {
    const groups = {
        workspace: { list: 'read', read: 'read', write: 'write' },
        javascript: { check: 'read' },
        cardFiles: { testRegex: 'exec' }, // Host regex replacement can expand live macros.
    };
    const namespaces = {}, semantics = {};
    for (const [group, methods] of Object.entries(groups)) {
        namespaces[group] = Object.entries(methods).map(([name, effect]) => {
            const path = `st.${group}.${name}`;
            semantics[path] = effect;
            return path;
        });
    }
    const calls = Object.keys(semantics);
    return { ...manifest,
        allowedPaths: [...new Set([...manifest.allowedPaths, ...Object.keys(groups).map(group => `st.${group}`), ...calls])],
        callablePaths: [...new Set([...manifest.callablePaths, ...calls])],
        asyncPaths: [...new Set([...(manifest.asyncPaths || []), ...namespaces.workspace])],
        asyncValueTypes: { ...manifest.asyncValueTypes, 'st.workspace.list': 'string[]', 'st.workspace.read': 'string', 'st.workspace.write': 'string[]' },
        apiSemantics: { ...manifest.apiSemantics, ...semantics },
        namespaces: { ...manifest.namespaces, st: { ...manifest.namespaces?.st, ...namespaces } },
    };
}
