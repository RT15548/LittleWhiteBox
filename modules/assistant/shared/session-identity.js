export const CURRENT_SESSION_META_KEY = 'currentSessionId';

export function createAssistantSessionId() {
    return `asst-session-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// Read under the same transaction as the write. An old tab must not revive
// a cleared or replaced conversation, even if its last model request finishes later.
export async function assertCurrentSession(meta, expected) {
    const pointer = await meta.get(CURRENT_SESSION_META_KEY);
    if (pointer && pointer.value !== expected) throw new Error('助手会话已在其他窗口更换，请重新打开助手。');
}
