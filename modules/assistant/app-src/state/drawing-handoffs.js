import { DRAW_IMAGE, SAVE_DRAW_IMAGES } from '../../../draw/assistant/contract.js';
import { imageResultFiles } from '../../shared/image-tools.js';
import { DELEGATE_RUN } from '../../shared/plan-contract.js';

function readJson(text) {
    try { return JSON.parse(text); } catch { return null; }
}

// A save returns files, not the paid batch ID. Match it to the actual call in this batch only.
export function archivedDrawingHandoffs(messages) {
    const handoffs = new Map();
    let saves = new Map();
    for (const message of messages) {
        if (message.role === 'user' || message.role === 'assistant') {
            saves = new Map((message.toolCalls || []).filter(call => call.name === SAVE_DRAW_IMAGES)
                .map(call => [call.id, readJson(call.arguments)?.receiptId]));
        }
        if (message.role !== 'tool' || ![DELEGATE_RUN, DRAW_IMAGE, SAVE_DRAW_IMAGES].includes(message.toolName)) continue;
        const result = readJson(message.content);
        const images = imageResultFiles(result).map(file => file.path);
        if (message.toolName === SAVE_DRAW_IMAGES) {
            const savedReceiptId = saves.get(message.toolCallId);
            saves.delete(message.toolCallId);
            // Partial generation can report ok:false even though the received images are now saved.
            if (images.length && typeof savedReceiptId === 'string' && savedReceiptId) {
                handoffs.set(message, { images, drawingFailures: [], savedReceiptId });
            }
            continue;
        }
        // DrawImage returns a pending save on the receipt itself. An error with
        // saved images is a partial generation, not a batch awaiting a save.
        const failures = message.toolName === DRAW_IMAGE
            ? (result?.ok === false && result.receiptId && !images.length ? [result] : [])
            : (Array.isArray(result?.drawingFailures) ? result.drawingFailures : []);
        const drawingFailures = failures.filter(Boolean).map(({ error, receiptId, receivedCount }) => ({ error, receiptId, receivedCount }));
        if (images.length || drawingFailures.length) handoffs.set(message, { images, drawingFailures });
    }
    return handoffs;
}

// Resolve after selecting the archive prefix. A save in the discarded turn cannot change the earlier view.
export function activeDrawingHandoffs(handoffs = [], retained = []) {
    if (!handoffs.some(item => item.drawingFailures.some(failure => failure.receiptId))) return handoffs;
    const saved = new Set(handoffs.map(item => item.savedReceiptId).filter(Boolean));
    // Retained receipts replay their own paths and still belong to the raw history, not the checkpoint.
    if (retained.some(message => message.toolName === SAVE_DRAW_IMAGES)) {
        for (const item of archivedDrawingHandoffs(retained).values()) {
            if (item.savedReceiptId) saved.add(item.savedReceiptId);
        }
    }
    if (!saved.size) return handoffs;
    return handoffs.map(item => ({ ...item, drawingFailures: item.drawingFailures.filter(failure => !saved.has(failure.receiptId)) }))
        .filter(item => item.images.length || item.drawingFailures.length);
}
