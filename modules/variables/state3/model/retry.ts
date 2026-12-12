import { MAX_DELAY_MS, MODEL_RETRY_LIMIT, REFUSAL_RETRY_LIMIT, createModelAttempts, modelErrorKind, retryDelayMs, waitForModelRetry } from '../../../agent-core/runtime/model-retry.js';
import { diagnostic, reject } from '../engine/diagnostics.js';
import type { Success, Diagnostic } from '../types.js';

export type RetryProgress = { attempt: number; limit: number };
type RetryPhase = 'requesting' | 'correcting' | 'calculating' | 'saving';
const LOCAL_RETRY_LIMIT = 3;

/** Paid retries share one budget across tool turns, transport errors and rejected submissions. */
export function createUpdateRetries(signal: AbortSignal, show: (phase: RetryPhase, progress: RetryProgress, issue?: Diagnostic) => void,
    sent?: (sends: number, corrections: number) => void) {
    let paid = 0, refusals = 0, sends = 0;
    let corrections = 0, correcting = false, dispatched = false;
    function dispatch() {
        dispatched = true;
        if (correcting) {corrections++; correcting = false;}
        sends++;
        sent?.(sends, corrections);
    }
    const attempts = createModelAttempts(() => {
        if (signal.aborted || paid >= MODEL_RETRY_LIMIT) {return false;}
        show('requesting', { attempt: ++paid, limit: MODEL_RETRY_LIMIT });
        return true;
    }, dispatch);
    return {
        get sends() {return sends;},
        bind<T extends object>(input: T): T {
            dispatched = false;
            return attempts.bind(input);
        },
        received() {if (!dispatched) {dispatch();}},
        async request(error: unknown) {
            const { kind, delayMs } = attempts.info(error);
            if (kind === 'uncertain') {reject('model-delivery-unknown', { cause: diagnostic(error) });}
            if (!kind || paid >= MODEL_RETRY_LIMIT || delayMs > MAX_DELAY_MS) {return false;}
            const refusal = kind === 'refusal';
            if (refusal && refusals >= REFUSAL_RETRY_LIMIT) {return false;}
            const limit = refusal ? Math.min(MODEL_RETRY_LIMIT, paid + REFUSAL_RETRY_LIMIT - refusals) : MODEL_RETRY_LIMIT;
            const delay = delayMs ?? retryDelayMs(paid);
            if (refusal) {refusals++;}
            show('requesting', { attempt: ++paid, limit }, diagnostic(error));
            await waitForModelRetry(delay, signal);
            return true;
        },
        correct(issue: Diagnostic) {
            if (paid >= MODEL_RETRY_LIMIT) {return false;}
            correcting = true;
            show('correcting', { attempt: ++paid, limit: MODEL_RETRY_LIMIT }, issue);
            return true;
        },
        calculate(attempt: number, issue: Diagnostic) {
            if (attempt > LOCAL_RETRY_LIMIT) {return false;}
            show('calculating', { attempt, limit: LOCAL_RETRY_LIMIT }, issue.code === 'extension-calculation' ? issue.cause as Diagnostic : issue);
            return true;
        },
        async save(result: Success, saveAgain: () => Promise<void>) {
            for (let attempt = 1; attempt <= LOCAL_RETRY_LIMIT && !signal.aborted; attempt++) {
                const issue = result.persistence;
                if (issue?.status && !modelErrorKind(issue)) {break;}
                show('saving', { attempt, limit: LOCAL_RETRY_LIMIT }, issue);
                try {
                    await waitForModelRetry(retryDelayMs(attempt - 1), signal);
                    signal.throwIfAborted();
                    await saveAgain();
                    result.saved = true; delete result.persistence;
                    break;
                } catch (error) {
                    const cause = diagnostic(error);
                    if (signal.aborted || cause.code === 'stale-target' || cause.code === 'nothing-to-save') {break;}
                    result.persistence = cause.code === 'save-unconfirmed' ? cause : { code: 'save-unconfirmed', cause };
                }
            }
            return result;
        },
    };
}
