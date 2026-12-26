import { readableCardWorkspacePath } from '../../../card-workspace/paths.js';
import { describeMemoryFile, findMemoryFileByPath } from '../memory/memory-files.js';
import { currentWorkspaceSelection, workspaceLocation } from './workspace-selection.js';

// Where the user was when sending: what the SillyTavern page handed over (card workspace entry or
// window.xiaobaixAssistant.setEditorContext) and where the user stood in the assistant workspace.
// Sending freezes this text into that user message, so a request prefix already sent never changes.

function rangeLabel(lineStart, lineEnd) {
    return lineEnd && lineEnd !== lineStart ? `第 ${lineStart} 到 ${lineEnd} 行` : `第 ${lineStart} 行`;
}

function hostLines(context) {
    const filePath = readableCardWorkspacePath(context.filePath);
    const lines = ['来自酒馆页面：'];
    if (context.filePath) lines.push(`打开的文件：${filePath}`);
    if (context.lineStart) {
        const range = rangeLabel(context.lineStart, context.lineEnd);
        lines.push(context.filePath ? `选中了 ${filePath} 的${range}：` : `选中了${range}：`);
    }
    if (context.selectionText) lines.push(context.selectionText);
    if (context.note) lines.push(context.note);
    return lines.length > 1 ? lines : [];
}

function workspaceLines(state) {
    if (!state.isWorkspaceOpen) return [];
    const { panelMode, filePath, viewerMode } = workspaceLocation(state);
    const memory = panelMode === 'memory';
    const treePath = memory ? '' : String(state.selectedTreePath || '').trim();
    const lines = ['来自助手工作区：'];
    const memoryFile = memory && filePath ? describeMemoryFile(findMemoryFileByPath(state.skillFiles, filePath), filePath) : null;
    if (treePath.endsWith('/') && treePath !== filePath) {
        lines.push(`聚焦的目录：${readableCardWorkspacePath(treePath)}`);
        if (filePath) lines.push(`代码区显示的文件：${readableCardWorkspacePath(filePath)}`);
    } else if (filePath) {
        lines.push(memoryFile ? `打开的记忆区${memoryFile.kindLabel}：${memoryFile.displayName}`
            : `打开的文件：${readableCardWorkspacePath(filePath)}`);
        lines.push(`查看模式：${viewerMode}`);
    }
    const selection = currentWorkspaceSelection(state);
    if (selection) {
        const target = memoryFile ? `这个${memoryFile.kindLabel}` : readableCardWorkspacePath(filePath);
        if (!selection.text) {
            lines.push(`光标在 ${target} 的第 ${selection.lineStart} 行。`);
        } else {
            const range = selection.lineStart ? rangeLabel(selection.lineStart, selection.lineEnd) : [
                selection.original && `原版${rangeLabel(selection.original.start, selection.original.end)}`,
                selection.current && `当前版${rangeLabel(selection.current.start, selection.current.end)}`,
            ].filter(Boolean).join('、');
            lines.push(range ? `选中了 ${target} 的${range}：` : `选中了 ${target} 中的一段内容：`, selection.text);
        }
    }
    return lines.length > 1 ? lines : [];
}

// Freezes the page handoff and the workspace position as they are now.
export function captureHandoff(state) {
    const host = state.pendingHandoff;
    const sections = [host ? hostLines(host.context) : [], workspaceLines(state)].filter(lines => lines.length);
    if (!sections.length) return { text: '', hostId: null };
    return {
        text: ['[发送这条消息时的位置]', ...sections.map(lines => lines.join('\n')),
            '这些信息可能与当前任务有关，也可能无关，请自然地了解即可。'].join('\n\n'),
        hostId: host?.id ?? null,
    };
}

// Adds the user's message only once it is saved. A failed save leaves no message and keeps the
// page handoff, so sending again produces exactly one message. Only a saved message consumes
// the handoff; one that arrived while saving stays pending. The caller may pass the handoff
// frozen when the message was first sent, so a retry keeps its original position.
export async function commitUserTurn({ state, pushMessage, post, content, attachments, files, handoff = captureHandoff(state) }) {
    // A new user turn consumes the previous run's status in the same session write.
    const notice = state.messages.at(-1)?.role === 'notice' ? state.messages.pop() : null;
    const index = state.messages.length;
    let saved, message;
    try {
        const persisted = pushMessage({ role: 'user', content, attachments, ...(handoff.text ? { handoff: handoff.text } : {}) }, files);
        message = state.messages[index];
        saved = await persisted;
    } catch (error) {
        // A synchronous snapshot error can occur after the append, before a promise is returned.
        if (!message) message = state.messages[index];
        throw error;
    } finally {
        if (!saved?.ok) {
            if (message) state.messages = state.messages.filter(item => item !== message);
            if (notice) state.messages.splice(index, 0, notice);
        }
    }
    if (!saved?.ok) return saved || { ok: false };
    if (handoff.hostId !== null) {
        if (state.pendingHandoff?.id === handoff.hostId) state.pendingHandoff = null;
        post('xb-assistant:handoff-stored', { id: handoff.hostId });
    }
    return saved;
}
