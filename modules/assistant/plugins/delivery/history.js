import { TOOL_DELIVER, TOOL_READ, TOOL_APPROVAL } from './protocol.js';

export const DELIVERY_PRELUDE_ID_PREFIX = 'delivery';

// Cache the payload, not the pairing: the same ID may belong to a different batch.
const records = new WeakMap();
function parseRecord(source, content) {
    const cached = records.get(source);
    if (cached && cached.content === content) return cached.value;
    let value;
    try {
        value = JSON.parse(content);
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
    }
    records.set(source, { content, value });
    return value;
}

function isSuccessfulReceipt(message, name) {
    return message?.role === 'tool' && message.toolName === name && !message.error && parseRecord(message, message.content)?.ok === true;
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
function successfulDelivery(messages, index) {
    const message = messages[index];
    if (!isSuccessfulReceipt(message, TOOL_DELIVER)) return undefined;
    // IDs may be reused in later batches. Only this batch can own the receipt.
    let owner = index - 1;
    while (owner >= 0 && messages[owner].role === 'tool') owner--;
    const request = messages[owner];
    const call = request?.role === 'assistant' && request.toolCalls?.find(item => item.id === message.toolCallId && item.name === TOOL_DELIVER);
    if (!call) return undefined;
    const body = parseRecord(call, call.arguments)?.body;
    if (typeof body === 'string' && body.trim()) return { body, owner, call };
}

export function deliveredText(messages, index) {
    return successfulDelivery(messages, index)?.body;
}

// Give the summary writer the same answer as the reader. Other calls in
// the batch, including unsuccessful deliveries, remain ordinary evidence.
export function projectDeliveredAnswers(messages) {
    const projected = messages.slice();
    for (const [index, message] of messages.entries()) {
        if (message.toolName !== TOOL_DELIVER) continue;
        const delivery = successfulDelivery(messages, index);
        if (!delivery) continue;
        const { owner, call, body } = delivery;
        const request = projected[owner];
        projected[owner] = { ...request, toolCalls: request.toolCalls.filter(item => item !== call) };
        projected[index] = { role: 'assistant', content: body };
    }
    return projected;
}
