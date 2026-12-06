// The host and the same-origin assistant window are separate bundles. The
// sandboxed HTML inside that window cannot reach this surface.
export const PREVIEW_SURFACE = 'xbWorkspaceHtmlPreview';
export const STOP_PAGE_CAPTURE = 'xb-assistant:stop-page-capture';
export function withPreviewManifest(manifest) {
    const path = 'st.workspacePreview.click';
    return { ...manifest, allowedPaths: [...new Set([...manifest.allowedPaths, 'st.workspacePreview', path])],
        callablePaths: [...new Set([...manifest.callablePaths, path])],
        apiSemantics: { ...manifest.apiSemantics, [path]: 'ui' },
        namespaces: { ...manifest.namespaces, st: { ...manifest.namespaces?.st, workspacePreview: [path] } } };
}
