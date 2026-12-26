import { ACTIVITY_COPY } from '../ui/activity-copy.js';
import { MODEL_RETRY_LIMIT, createModelRetryBudget, modelErrorKind, modelRetryInfo, waitForModelRetry, createModelTransport } from '../../../agent-core/runtime/model-retry.js';

export { MODEL_RETRY_LIMIT, waitForModelRetry };
export const isRetryableModelError = error => modelErrorKind(error) !== null;
export const isModelRefusal = error => modelErrorKind(error) === 'refusal';

// One controller per logical request sequence; successful chat resets the budget.
// Call only around adapter.chat, never around tools, compaction, or persistence.
export function createModelRequestRetry({ wait = waitForModelRetry, random = Math.random, onRetry, onReset } = {}) {
    let budget = createModelRetryBudget(wait, random);
    let manual = false;
    function newTransport() {
        return createModelTransport(() => {
            if (manual) return false;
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
        get retrying() { return manual || budget.attempts > 0; },
        reset() {
            const hadRetry = !manual && budget.used > 0;
            manual = false;
            budget = createModelRetryBudget(wait, random);
            transport = newTransport();
            if (hadRetry) onReset?.();
        },
        async wait(error, signal, beforeWait, reconnect) {
            signal?.throwIfAborted();
            let cooldown;
            if (!manual && await budget.retry(modelRetryInfo(error, transport), signal, progress => {
                beforeWait?.();
                onRetry?.(progress);
            }, retryAfterMs => {
                cooldown = Object.assign(new Error(ACTIVITY_COPY.modelCooldown(retryAfterMs), { cause: error }), { retryAfterMs });
            })) return true;
            if (!reconnect) {
                if (cooldown) throw cooldown;
                return false;
            }
            signal?.throwIfAborted();
            // A click authorizes one more attempt, not another automatic budget.
            if (!manual && budget.used) onReset?.();
            manual = true;
            return reconnect(cooldown ?? error);
        },
    };
}
