import { DREAM_RECEIPT_KEY } from './save-proof.js';
import { DREAM_MESSAGE_SOURCE_KEY } from './message-source.js';

function* versionExtras(message) {
    if (message.extra) yield message.extra;
    for (const info of message.swipe_info ?? []) if (info?.extra) yield info.extra;
}

// ST has no message-copied event. Its copy dialog inserts one deep clone directly
// after the edited message, then immediately hands the array to the save backend.
// Scope this interception to that array and that one pending native insertion.
export function isolateDreamCopy(chat, floor) {
    const source = chat[floor];
    if (!source) return;
    const identities = new Set();
    for (const extra of versionExtras(source)) {
        if (extra[DREAM_RECEIPT_KEY]) identities.add(extra[DREAM_RECEIPT_KEY].writeId);
        if (extra[DREAM_MESSAGE_SOURCE_KEY]) identities.add(extra[DREAM_MESSAGE_SOURCE_KEY]);
    }
    if (!identities.size) return;
    const descriptor = Object.getOwnPropertyDescriptor(chat, 'splice');
    const splice = chat.splice;
    function release() {
        if (chat.splice !== insert) return;
        if (descriptor) Object.defineProperty(chat, 'splice', descriptor);
        else delete chat.splice;
    }
    function insert(...args) {
        const [at, remove, copy] = args;
        if (this === chat && args.length === 3 && at === floor + 1 && remove === 0
            && chat[floor] === source && copy && copy !== source && Array.from(versionExtras(copy)).some(extra =>
                identities.has(extra[DREAM_RECEIPT_KEY]?.writeId) || identities.has(extra[DREAM_MESSAGE_SOURCE_KEY]))) {
            release();
            for (const extra of versionExtras(copy)) {
                delete extra[DREAM_RECEIPT_KEY];
                delete extra[DREAM_MESSAGE_SOURCE_KEY];
            }
        }
        return Reflect.apply(splice, this, args);
    }
    Object.defineProperty(chat, 'splice', { configurable: true, writable: true, value: insert });
    return release;
}

export function watchNativeDreamCopy(getContext) {
    // Window bubble runs after the host's document handler has opened its confirmation.
    window.addEventListener('click', event => {
        const row = event.target.closest?.('.mes_edit_copy')?.closest('.mes[mesid]');
        if (!row) return;
        const { chat, Popup } = getContext();
        const dialog = Popup.util.popups.at(-1)?.dlg;
        if (!dialog?.open) return;
        const release = isolateDreamCopy(chat, Number(row.getAttribute('mesid')));
        if (release) dialog.addEventListener('close', release, { once: true });
    });
}
