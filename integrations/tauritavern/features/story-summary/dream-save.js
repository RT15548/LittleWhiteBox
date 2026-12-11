import { findDreamWrites } from '../../../../modules/story-summary/dream/save-proof.js';

// TauriTavern 2.5 sends JSONL to a target-bound commit session, not to fetch.
// Match write IDs across byte frames, then wait for that session's native finish.
export function observeTauriDreamSave(target, pendingIds, confirm, core = globalThis.__TAURI__?.core) {
    const file = target.filename.replace(/\.jsonl$/, '');
    const group = target.groupId != null;
    const owns = dest => group
        ? dest?.kind === 'group' && dest.chatId === file
        : dest?.kind === 'character' && dest.fileName === file && dest.characterId === target.avatar.slice(0, -4);
    const original = core?.invoke;
    if (typeof original !== 'function') throw new Error('Dream chat commit bridge unavailable');
    const sessions = new Map();
    let active = true;
    function observe(command, args, options) {
        const result = original.call(this, command, args, options);
        if (!active) return result;
        if (command === 'begin_chat_commit' && args?.operation?.kind === 'payload' && owns(args.target)) {
            void result.then(session => {
                if (active && session?.sessionId) sessions.set(session.sessionId, {
                    decoder: new TextDecoder(), tail: '', matched: new Set(),
                });
            }, () => {});
        } else if (command === 'append_chat_commit_chunk') {
            const session = sessions.get(options?.headers?.['session-id']);
            if (session) {
                try {
                    const bytes = options.headers['chunk-encoding'] === 'base64'
                        ? Uint8Array.from(atob(args.data), char => char.charCodeAt(0)) : args;
                    const text = session.tail + session.decoder.decode(bytes, { stream: true });
                    for (const id of findDreamWrites(text, pendingIds())) session.matched.add(id);
                    session.tail = text.slice(-96); // Enough overlap for the ASCII receipt marker.
                } catch {
                    // An unreadable frame cannot establish proof. The original IPC still runs.
                    sessions.delete(options.headers['session-id']);
                }
            }
        } else if (command === 'finish_chat_commit' || command === 'abort_chat_commit') {
            const session = sessions.get(args?.sessionId);
            sessions.delete(args?.sessionId);
            if (command === 'finish_chat_commit' && session?.matched.size) {
                void result.then(() => confirm(session.matched), () => {});
            }
        }
        return result;
    }
    core.invoke = observe;
    return () => {
        active = false;
        sessions.clear();
        if (core.invoke === observe) core.invoke = original;
    };
}
