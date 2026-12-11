import { savedChatReader, METADATA_CONFIRMATION_TIMEOUT_MS } from './metadata-confirmation.js';
import { mergeAbortSignals } from '../../../shared/common/abort-utils.js';

// ST's single-message delete schedules a save and then emits MESSAGE_DELETED.
// A completed host request is only a wake-up: only the captured file is evidence.
export async function confirmSavedDeletion(context, current, owns, headers, signal) {
    const read = savedChatReader(context, headers);
    const endpoint = context.groupId != null ? '/api/chats/group/save' : '/api/chats/save';
    let saved = false, wake;
    const notify = () => { saved = true; wake?.(); };
    const observer = new PerformanceObserver(list => {
        if (list.getEntries().some(entry => new URL(entry.name).pathname === endpoint)) notify();
    });
    const timeout = AbortSignal.timeout(METADATA_CONFIRMATION_TIMEOUT_MS);
    const stop = mergeAbortSignals(timeout, signal);
    observer.observe({ entryTypes: ['resource'] });
    stop.addEventListener('abort', notify);
    try {
        while (!stop.aborted && owns(current())) {
            saved = false;
            const rows = await read(stop);
            const now = current();
            if (stop.aborted || !owns(now) || (context.chatMetadata?.integrity && rows[0].chat_metadata.integrity !== context.chatMetadata.integrity)) return null;
            if (rows.length === 1) return owns;
            // A user can send a new first message before the debounced save.
            // owns() accepts a nonempty chat only after the native MESSAGE_SENT(0).
            const first = now.chat[0], disk = rows[1];
            if (first?.send_date != null && first.send_date === disk.send_date && first.is_user === disk.is_user
                && first.name === disk.name && first.mes === disk.mes) return owns;
            if (!saved) await new Promise(resolve => { wake = resolve; });
            wake = null;
        }
        return null;
    } catch (error) {
        if (stop.aborted) return null;
        throw error;
    } finally {
        observer.disconnect();
        stop.removeEventListener('abort', notify);
    }
}
