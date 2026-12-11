import { EXT_ID } from '../../../core/constants.js';
import { sameMemory } from '../maintenance/domain.js';
import { savedChatReader, METADATA_CONFIRMATION_TIMEOUT_MS } from './metadata-confirmation.js';
import { runWithAbortDeadline } from '../../../shared/common/abort-utils.js';
import { projectSummarySources } from './source-read.js';

const memoryOf = metadata => metadata?.extensions?.[EXT_ID];
const sameMessage = (a, b) => a && b && a.send_date === b.send_date && a.is_user === b.is_user && a.mes === b.mes;

// A fork gets a copy of the parent's metadata, unlike its scoped vector DB.
// Only inherited records are trimmed. An older branch can already have its
// own paid results under the same floor numbers; those belong to the child.
function inherit(child, parent, end, inheritedFrom, parentName) {
    const store = child.storySummary || {};
    let next = { ...store };
    // At the saved fork tip all later floors belong to the parent, even
    // if it has since produced another summary. Never clip a grown child
    // purely from its length; it can have paid for its own later floors.
    if (store.lastSummarizedMesId >= end && (store.lastSummarizedMesId >= inheritedFrom || sameMemory(store.json, parent.storySummary?.json)
        && sameMemory(store.summaryHistory, parent.storySummary?.summaryHistory))) {
        next = projectSummarySources(store, child.stateAtoms || [], { length: end });
    }
    const inheritedOps = new Set(parent.storySummary?.sourceOperations?.map(op => op.id));
    if (next.sourceOperations && inheritedOps.size) {
        next = { ...next, sourceOperations: next.sourceOperations.filter(op => !inheritedOps.has(op.id)) };
        if (!next.sourceOperations.length) delete next.sourceOperations;
    }
    const atoms = new Map(parent.stateAtoms?.map(atom => [atom.atomId, atom]));
    const stateAtoms = (child.stateAtoms || []).filter(atom => atom.floor < end || (atom.floor < inheritedFrom && !sameMemory(atom, atoms.get(atom.atomId))));
    const retained = new Set(stateAtoms.map(atom => atom.floor));
    const byFloor = { ...child.l0Index?.byFloor };
    for (const [floor, value] of Object.entries(byFloor)) {
        if (Number(floor) >= end && !retained.has(Number(floor)) && (Number(floor) >= inheritedFrom || sameMemory(value, parent.l0Index?.byFloor?.[floor]))) delete byFloor[floor];
    }
    return { ...child, storySummary: { ...next, branchParent: parentName },
        stateAtoms,
        l0Index: { ...child.l0Index, version: 1, byFloor } };
}

export async function initializeBranchMemory(context, liveParent, current, writable = () => true) {
    const { hostChatId, chatMetadata, chatId } = context;
    const parentName = chatMetadata?.main_chat, child = memoryOf(chatMetadata);
    if (!parentName || !hostChatId || parentName === hostChatId || !child || child.storySummary?.branchParent === parentName) return;
    const group = context.groups?.find(g => g.id === context.groupId);
    const read = (filename, metadata) => runWithAbortDeadline(
        savedChatReader({ ...context, hostChatId: filename }, context.getRequestHeaders, fetch, metadata),
        { timeoutMs: METADATA_CONFIRMATION_TIMEOUT_MS });
    const childFile = await read(hostChatId, chatMetadata);
    const messages = childFile.slice(1);
    const persisted = memoryOf(childFile[0].chat_metadata);
    if (!persisted || childFile[0].chat_metadata.main_chat !== parentName) return;
    if (!liveParent) {
        const file = await read(parentName, group?.past_metadata?.[parentName]);
        liveParent = { messages: file.slice(1), metadata: file[0].chat_metadata };
    }
    const parent = memoryOf(liveParent.metadata);
    if (!parent) return;
    const marked = liveParent.messages.findIndex(row => row.extra?.branches?.includes(hostChatId) || row.extra?.bookmark_link === hostChatId);
    // A parent can have been edited after the fork. Its current length or
    // first differing sentence does not tell us where the child branched.
    const source = liveParent.messages[marked], tip = messages[marked];
    const selectedSwipe = tip && source?.swipes?.[tip.swipe_id] === tip.mes && sameMemory(source.swipes, tip.swipes);
    const sameTip = sameMessage(source, tip);
    const end = sameTip ? marked + 1 : selectedSwipe ? marked : messages.length;
    // An older child may already have its own paid anchor on the alternate swipe itself.
    const inheritedFrom = marked === messages.length - 1 && (sameTip || selectedSwipe) ? messages.length : Infinity;
    const now = current();
    if (now.chatId !== chatId || now.chatMetadata !== chatMetadata || memoryOf(chatMetadata) !== child || !writable() || now.chat.length !== messages.length
        || !messages.every((m, i) => sameMessage(m, now.chat[i])) || !sameMemory(child, persisted)) return;
    // Replace the child shell. Old group hosts shallow-copy extensions across
    // branches. In-place mutation here would also change the parent's memory.
    chatMetadata.extensions = { ...chatMetadata.extensions,
        [EXT_ID]: inherit(child, parent, end, inheritedFrom, parentName) };
}
