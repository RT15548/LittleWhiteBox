// Live selection is bound to the visible panel, file and view. Sending freezes
// that selection into the user message; focusing the composer does not change it.
const SNIPPET_LIMIT = 600;

function boundedSnippet(text) {
    return text.length <= SNIPPET_LIMIT ? text : `${text.slice(0, SNIPPET_LIMIT)}...`;
}

export function clearWorkspaceSelection(state) {
    state.workspaceSelectionContext = null;
}

export function workspaceLocation(state) {
    const panelMode = state.workspacePanelMode === 'memory' ? 'memory' : 'workspace';
    const filePath = String((panelMode === 'memory' ? state.selectedSkillFilePath : state.selectedFilePath) || '').trim();
    return { panelMode, filePath, viewerMode: state.viewerMode || 'current' };
}

function sameLocation(left, right) {
    return !!left && !!right.filePath && left.filePath === right.filePath
        && left.viewerMode === right.viewerMode && left.panelMode === right.panelMode;
}

export function currentWorkspaceSelection(state) {
    return state.isWorkspaceOpen && sameLocation(state.workspaceSelectionContext, workspaceLocation(state))
        ? state.workspaceSelectionContext : null;
}

export function reconcileWorkspaceSelection(state) {
    if (state.workspaceSelectionContext && !currentWorkspaceSelection(state)) clearWorkspaceSelection(state);
}

function lineAt(value, index) {
    return value.slice(0, index).split('\n').length;
}

export function updateSelectionFromEditor(state, payload) {
    const location = workspaceLocation(state);
    if (!state.isWorkspaceOpen || !sameLocation(payload, location)) return;
    const value = payload.value;
    const clamp = index => Math.max(0, Math.min(value.length, index));
    const from = clamp(Math.min(payload.selectionStart, payload.selectionEnd));
    const to = clamp(Math.max(payload.selectionStart, payload.selectionEnd));
    if (from === to && !payload.userInteracted) {
        clearWorkspaceSelection(state);
        return;
    }
    state.workspaceSelectionContext = { ...location, text: boundedSnippet(value.slice(from, to)),
        lineStart: lineAt(value, from), lineEnd: lineAt(value, to > from ? to - 1 : to) };
}

function rangeForRows(rows, side) {
    const numbers = rows.map(row => Number(row.dataset[side])).filter(number => number > 0);
    return numbers.length && { start: numbers[0], end: numbers.at(-1) };
}

// DOM selection can span line-number gutters and both versions of a diff. Take
// only the selected code from each row and keep original/current coordinates separate.
export function updateSelectionFromDom(state, selection, panel) {
    const location = workspaceLocation(state);
    if (!state.isWorkspaceOpen || !location.filePath || location.viewerMode !== 'diff' || !selection?.rangeCount) return;
    const diff = panel?.querySelector('.xb-assistant-workspace-code.mode-diff');
    const range = selection.getRangeAt(0);
    if (!diff?.contains(range.startContainer) || !diff.contains(range.endContainer)) return;
    if (range.collapsed) {
        clearWorkspaceSelection(state);
        return;
    }

    const rows = [], chunks = [];
    for (const code of diff.querySelectorAll('.xb-assistant-workspace-code-text')) {
        const row = code.parentElement;
        if ((!row.dataset.leftLineNumber && !row.dataset.rightLineNumber) || !range.intersectsNode(code)) continue;
        const bounds = range.cloneRange();
        bounds.selectNodeContents(code);
        const textRange = range.cloneRange();
        if (range.compareBoundaryPoints(Range.START_TO_START, bounds) < 0) textRange.setStart(bounds.startContainer, bounds.startOffset);
        const crossesRow = range.compareBoundaryPoints(Range.END_TO_END, bounds) > 0;
        if (crossesRow) textRange.setEnd(bounds.endContainer, bounds.endOffset);
        const chunk = textRange.toString();
        chunks.push(chunk);
        // The end names the first unselected character, like the editor: a row
        // counts once the range passes its end or selects some of its text.
        // An end at the next row's start adds a newline but not that row.
        if (crossesRow || chunk) rows.push(row);
    }
    const text = chunks.join('\n');
    if (!text) {
        clearWorkspaceSelection(state);
        return;
    }
    const original = rangeForRows(rows.filter(row => !row.dataset.rightLineNumber), 'leftLineNumber');
    const current = rangeForRows(rows, 'rightLineNumber');
    state.workspaceSelectionContext = { ...location, text: boundedSnippet(text), original, current };
}
