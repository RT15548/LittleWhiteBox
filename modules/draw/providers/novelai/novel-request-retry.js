import { ImageRequestOutcome, withImageRequestOutcome } from '../../shared/image-request-outcome.js';
import retryPolicy from './novel-image-retry-policy.cjs';

function waitForRetry(duration, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) { reject(signal.reason ?? new Error('aborted')); return; }
        const onAbort = () => {
            clearTimeout(timer);
            reject(signal.reason ?? new Error('aborted'));
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, duration);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

export async function requestNovelImageWithRetry({ request, sendMode, signal, beforeRequest,
    retryDelayMs = 0 }) {
    let previousFailure;
    const checkAdmission = () => {
        if (signal?.aborted) throw previousFailure ?? withImageRequestOutcome(
            new DOMException(signal.reason?.message, 'AbortError'), ImageRequestOutcome.NOT_SUBMITTED);
    };
    for (let attempt = 0; ; attempt++) {
        checkAdmission();
        if (await beforeRequest?.() === false) return null;
        checkAdmission();
        try {
            return await request();
        } catch (error) {
            previousFailure = error;
            // The server owns retries on both backend paths. Never repeat its POST.
            if (sendMode !== 'frontend' || signal?.aborted) throw error;
            const delay = retryPolicy.getRetryDelay(error?.status, attempt, retryDelayMs);
            if (delay === null) throw error;
            if (delay > 0) {
                try { await waitForRetry(delay, signal); }
                catch { throw error; } // Cancellation after a definite refusal is still an unbilled refusal.
            }
        }
    }
}
