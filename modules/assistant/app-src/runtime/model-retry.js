import { ACTIVITY_COPY } from '../ui/activity-copy.js';
import { MODEL_RETRY_LIMIT, createModelRetryBudget, modelErrorKind, modelRetryInfo, waitForModelRetry, createModelTransport } from '../../../agent-core/runtime/model-retry.js';

export { MODEL_RETRY_LIMIT, waitForModelRetry };
export const isRetryableModelError = error => modelErrorKind(error) !== null;
export const isModelRefusal = error => modelErrorKind(error) === 'refusal';

// One controller per logical request sequence; successful chat resets the budget.
// Call only around adapter.chat, never around tools, compaction, or persistence.
export function createModelRequestRetry({ wait = waitForModelRetry, random = Math.random, onRetry, onReset } = {}) {
    let budget = createModelRetryBudget(wait, random);
    function newTransport() {
        return createModelTransport(() => {
            const progress = budget.claim();
            if (!progress) return false;
            onRetry?.({ kind: 'compatibility', ...progress, delayMs: 0 });
            return true;
        });
    }
    let transport = newTransport();
    return {
        get transport() { return transport; },
        get attempts() { return budget.attempts; },
        reset() {
            const hadRetry = budget.used > 0;
            budget = createModelRetryBudget(wait, random);
            transport = newTransport();
            if (hadRetry) onReset?.();
        },
        wait(error, signal, beforeWait) {
            return budget.retry(modelRetryInfo(error, transport), signal, progress => {
                beforeWait?.();
                onRetry?.(progress);
            }, retryAfterMs => {
                throw Object.assign(new Error(ACTIVITY_COPY.modelCooldown(retryAfterMs), { cause: error }), { retryAfterMs });
            });
        },
    };
}
