import { previewToolResult } from '../../../agent-core/runtime/tool-result-pages.js';

const isRecoveryHandle = id => typeof id === 'string' && id.length > 0 && id.length <= 160;

// The full list lives in the diagnostic; keep the first outcomes and their save handles visible.
function drawingRecovery(failures) {
    if (!Array.isArray(failures) || !failures.length) return {};
    const head = failures.slice(0, 12).map(({ receiptId, error, receivedCount }) =>
        ({ receiptId: isRecoveryHandle(receiptId) ? receiptId : undefined, error: typeof error === 'string' ? error.slice(0, 160) : undefined,
            receivedCount: Number.isSafeInteger(receivedCount) ? receivedCount : undefined }));
    return { drawingFailureCount: failures.length, drawingFailures: head };
}

// A completed delegation keeps its actual answer and artwork. Only the failed tool evidence
// competes for space, in the parent's store (the child can no longer serve its pages).
export function projectDelegateHandoff(results, result) {
    const { drawingFailures, toolTrace, ...outcome } = result;
    if (!result.ok || (!drawingFailures?.length && !toolTrace?.some(step => step.ok === false))) return result;
    const diagnostics = { toolTrace, ...(drawingFailures ? { drawingFailures } : {}) };
    const page = results.pageLarge(diagnostics);
    return page === diagnostics ? result : { ...outcome, ...drawingRecovery(drawingFailures), diagnostics: page };
}

// Keep the outcome and recovery handles visible even when the diagnostic itself needs pages.
export function projectToolFailure(results, result) {
    if (result?.ok !== false) return result;
    const page = results ? results.pageLarge(result) : previewToolResult(result);
    if (page === result) return result;
    const message = result.message || result.execution?.errorMessage || result.execution?.validationErrors?.[0] || result.issue?.message || result.summary;
    const images = result.images;
    const execution = result.execution;
    const { ok, status, ...details } = page;
    return { ok, status: images?.length ? 'partial' : typeof status === 'string' ? status.slice(0, 80)
        : Number.isInteger(status) ? status : undefined,
        ...(typeof result.error === 'string' ? { error: result.error.slice(0, 160) } : {}),
        ...(typeof message === 'string' ? { message: message.slice(0, 400) } : {}),
        ...(result.executed === false ? { executed: false } : {}),
        ...(result.skipped || result.approved === false ? { skipped: true } : {}),
        ...(typeof result.note === 'string' && result.note ? { note: result.note.slice(0, 400) } : {}),
        ...(execution?.errorCode || execution?.isAborted ? { execution: {
            ...(typeof execution.errorCode === 'string' ? { errorCode: execution.errorCode.slice(0, 160) } : {}),
            ...(execution.isAborted ? { isAborted: true, abortReason: String(execution.abortReason || '').slice(0, 400) } : {}),
        } } : {}),
        ...(isRecoveryHandle(result.receiptId) ? { receiptId: result.receiptId } : {}),
        ...(Array.isArray(images) && images.length ? (images.length <= 20 && JSON.stringify(images).length <= 4000
            ? { images } : { imageCount: images.length }) : {}),
        ...drawingRecovery(result.drawingFailures),
        ...details,
    };
}
