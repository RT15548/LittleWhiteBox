import { normalizeLocalSources } from './local-workspace-kernel.js';

export const WORKSPACE_RECORD_ID = 'main';

export function workspaceImageReferences(sources) {
    return new Map(sources.flatMap(source => source.files.filter(file => file.kind === 'image')
        .map(file => [file.blobId, file])));
}

// The Assistant owns one workspace, independent of conversation IDs.
export function normalizeWorkspaceState(value = {}) {
    return {
        localSources: normalizeLocalSources(value.localSources),
        ...(value.deletedCardFiles?.length ? { deletedCardFiles: value.deletedCardFiles } : {}),
        ...normalizeWorkspaceUiState(value),
    };
}

export function normalizeWorkspaceUiState(value = {}) {
    return {
        isWorkspaceOpen: !!value.isWorkspaceOpen,
        workspaceWidth: Number.isFinite(Number(value.workspaceWidth)) ? Number(value.workspaceWidth) : 520,
        workspacePanelMode: value.workspacePanelMode === 'memory' ? 'memory' : 'workspace',
        selectedSourceId: String(value.selectedSourceId || 'all'),
        selectedFilePath: String(value.selectedFilePath || ''),
        selectedTreePath: String(value.selectedTreePath || ''),
        selectedSkillFilePath: String(value.selectedSkillFilePath || ''),
        fileSearchQuery: String(value.fileSearchQuery || ''),
        showModifiedOnly: !!value.showModifiedOnly,
        viewerMode: String(value.viewerMode || 'current'),
        treeExpandedKeys: Array.isArray(value.treeExpandedKeys) ? value.treeExpandedKeys.map(item => String(item || '')).filter(Boolean) : [],
        skillTreeExpandedKeys: Array.isArray(value.skillTreeExpandedKeys) ? value.skillTreeExpandedKeys.map(item => String(item || '')).filter(Boolean) : [],
    };
}
