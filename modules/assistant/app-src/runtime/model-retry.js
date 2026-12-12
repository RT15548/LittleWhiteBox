import { ACTIVITY_COPY } from '../ui/activity-copy.js';
import { MODEL_RETRY_LIMIT, REFUSAL_RETRY_LIMIT, MAX_DELAY_MS, modelErrorKind, retryAfterMs, retryDelayMs, waitForModelRetry, createModelTransport } from '../../../agent-core/runtime/model-retry.js';

export { MODEL_RETRY_LIMIT, waitForModelRetry };
export const isRetryableModelError = error => modelErrorKind(error) !== null;
export const isModelRefusal = error => modelErrorKind(error) === 'refusal';

// One controller per logical request sequence; successful chat resets the budget.
// Call only around adapter.chat, never around tools, compaction, or persistence.
export function createModelRequestRetry({ wait = waitForModelRetry, random = Math.random, onRetry, onReset } = {}) {
    let attempts = 0, refusalAttempts = 0, fallbacks = 0;
    const usedRetries = () => attempts + fallbacks;
    // Only the owner of this logical request sees its format choice and wire budget.
    function newTransport() {
        return createModelTransport(() => {
            if (usedRetries() >= MODEL_RETRY_LIMIT) return false;
            fallbacks++;
            onRetry?.({ kind: 'compatibility', attempt: usedRetries(), limit: MODEL_RETRY_LIMIT, delayMs: 0 });
            return true;
        });
    }
    let transport = newTransport();
    return {
        get transport() { return transport; },
        get attempts() { return attempts; },
        reset() {
            const hadRetry = usedRetries() > 0;
            attempts = 0; refusalAttempts = 0; fallbacks = 0; transport = newTransport();
            if (hadRetry) onReset?.();
        },
        async wait(error, signal, beforeWait) {
            signal?.throwIfAborted();
            const kind = modelErrorKind(error);
            const advised = retryAfterMs(error) ?? transport.cooldown;
            if (!kind) return false;
            if (advised > MAX_DELAY_MS) throw Object.assign(new Error(ACTIVITY_COPY.modelCooldown(advised), { cause: error }), { retryAfterMs: advised });
            if (usedRetries() >= MODEL_RETRY_LIMIT || (kind === 'refusal' && refusalAttempts >= REFUSAL_RETRY_LIMIT)) return false;
            const delayMs = advised ?? retryDelayMs(attempts, random);
            attempts += 1;
            if (kind === 'refusal') refusalAttempts += 1;
            const attempt = usedRetries();
            const limit = kind === 'refusal' ? Math.min(MODEL_RETRY_LIMIT, attempt + REFUSAL_RETRY_LIMIT - refusalAttempts) : MODEL_RETRY_LIMIT;
            beforeWait?.();
            // The assistant retries both transport outcomes with the same status.
            // Other callers use the shared classification to avoid resending.
            onRetry?.({ kind: kind === 'uncertain' ? 'transient' : kind, attempt, limit, delayMs });
            await wait(delayMs, signal);
            signal?.throwIfAborted();
            return true;
        },
    };
}
