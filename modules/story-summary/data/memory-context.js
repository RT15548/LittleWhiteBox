import { getContext as getHostContext } from '../../../../../../extensions.js';
import { getChatIdentity } from './chat-identity.js';

// A host filename is scoped to a character directory. Inside Story Summary
// every storage, scheduler and worker key carries that directory with it.
// Host I/O and portable filenames use hostChatId explicitly at the boundary.
export function getContext() {
    const host = getHostContext();
    if (!host) return host;
    return { ...host, hostChatId: host.chatId, chatId: getChatIdentity(host) };
}
