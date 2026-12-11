import { TOOL_DELIVER, TOOL_READ, TOOL_APPROVAL } from './protocol.js';

export const DELIVERY_PRELUDE_ID_PREFIX = 'delivery';

function parseRecord(content) {
    try {
        return JSON.parse(content);
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        return undefined;
    }
}

function isSuccessfulReceipt(message, name) {
    return message?.role === 'tool' && message.toolName === name && !message.error && parseRecord(message.content)?.ok === true;
}

// Local IDs distinguish the saved preparation from real model calls to the same tools.
const preludeTools = [TOOL_READ, TOOL_APPROVAL];

export function deliveryPreludeLengthAt(messages, start, end) {
    const length = preludeTools.length * 2;
    if (start + length > end) return 0;
    const complete = preludeTools.every((name, index) => {
        const request = messages[start + index * 2];
        if (request.role !== 'assistant' || request.toolCalls?.length !== 1) return false;
        const [call] = request.toolCalls;
        const receipt = messages[start + index * 2 + 1];
        return call.name === name && call.id?.startsWith(`${DELIVERY_PRELUDE_ID_PREFIX}-`)
            && receipt.toolCallId === call.id && isSuccessfulReceipt(receipt, name);
    });
    return complete ? length : 0;
}

/** Read only a completed tool result; an argument draft is not a delivered reply. */
export function deliveredText(messages, index) {
    const message = messages[index];
    if (!isSuccessfulReceipt(message, TOOL_DELIVER)) return undefined;
    // IDs may be reused in later batches. Only this batch can own the receipt.
    let owner = index - 1;
    while (owner >= 0 && messages[owner].role === 'tool') owner--;
    const request = messages[owner];
    const call = request?.role === 'assistant' && request.toolCalls?.find(item => item.id === message.toolCallId && item.name === TOOL_DELIVER);
    if (!call) return undefined;
    const body = parseRecord(call.arguments)?.body;
    return typeof body === 'string' && body.trim() ? body : undefined;
}
