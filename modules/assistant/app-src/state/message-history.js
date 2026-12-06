import { hasVisibleText } from '../../../agent-core/runtime/protocol.js';

export function isAssistantWithoutReply(message) {
    return message.role === 'assistant' && !message.toolCalls?.length && !hasVisibleText(message.content);
}

// The transcript also holds local status notices and thought-only display entries.
function isModelHistoryMessage(message) {
    return !message.approvalRequest && message.role !== 'notice' && !isAssistantWithoutReply(message);
}

const UNRECEIVED_RESULT = JSON.stringify({ status: 'unconfirmed', message: 'No result was received for this tool call.' });

// The transcript keeps real receipts only. Close each replayed batch before the
// next non-tool message; IDs can be reused by a different batch. Attribute the
// extra tokens to the original call row when calculating the compaction range.
export function projectModelHistory(messages, select = message => message) {
    const history = [];
    const pending = new Map();
    let callIndex;
    function finishBatch() {
        for (const call of pending.values()) {
            history.push(select({ role: 'tool', toolCallId: call.id, toolName: call.name,
                content: UNRECEIVED_RESULT, replayOnly: true }, callIndex));
        }
        pending.clear();
    }
    for (const [index, message] of messages.entries()) {
        if (!isModelHistoryMessage(message)) continue;
        if (message.role === 'tool') {
            pending.delete(message.toolCallId);
        } else {
            finishBatch();
            if (message.role === 'assistant' && message.toolCalls?.length) {
                callIndex = index;
                for (const call of message.toolCalls) pending.set(call.id, call);
            }
        }
        history.push(select(message, index));
    }
    finishBatch();
    return history;
}
