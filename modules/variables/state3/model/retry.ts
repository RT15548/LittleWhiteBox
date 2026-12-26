import { createModelRetryBudget, createModelAttempts, modelErrorKind, retryDelayMs, waitForModelRetry } from '../../../agent-core/runtime/model-retry.js';
import { calculationCause, diagnostic, reject, retryableCalculation } from '../engine/diagnostics.js';
import { diagnosticFacts } from '../engine/diagnostic-facts.js';
import type { Result, Success, Diagnostic } from '../types.js';
import type { ValidateFunction } from 'ajv';
import { createSyntaxHistory, type JsonSyntax } from './json-syntax.js';

type RejectedCall = { name: string } & ({ args: Record<string, unknown>; validate: ValidateFunction; malformed?: never }
    | { malformed: { raw: string; field: JsonSyntax['field'] } });

export type RetryProgress = { attempt: number; limit: number };
type RetryPhase = 'requesting' | 'correcting' | 'calculating' | 'saving';
const LOCAL_RETRY_LIMIT = 3;

/** Paid retries share one budget across tool turns, transport errors and rejected submissions. */
export function createUpdateRetries(signal: AbortSignal, show: (phase: RetryPhase, progress: RetryProgress, issue?: Diagnostic) => void,
    sent?: (sends: number, corrections: number) => void) {
    const budget = createModelRetryBudget();
    const syntax = createSyntaxHistory();
    let sends = 0;
    let corrections = 0, correcting = false, dispatched = false;
    function dispatch() {
        dispatched = true;
        if (correcting) {corrections++; correcting = false;}
        sends++;
        sent?.(sends, corrections);
    }
    const attempts = createModelAttempts(() => {
        const progress = !signal.aborted && budget.claim();
        if (!progress) {return false;}
        show('requesting', progress);
        return true;
    }, dispatch);
    return {
        get sends() {return sends;},
        get rejectedCall(): RejectedCall | undefined {
            return attempts.rejectedCall;
        },
        syntax(raw: string, field: JsonSyntax['field'] = 'arguments') {return syntax(raw, field, sends);},
        bind<T extends object>(input: T): T {
            dispatched = false;
            return attempts.bind(input);
        },
        received() {if (!dispatched) {dispatch();}},
        async request(error: unknown) {
            const info = attempts.info(error);
            const retry = await budget.retry(info, signal, ({ attempt, limit }: RetryProgress) => {
                show('requesting', { attempt, limit }, diagnostic(error));
            }, (retryAfterMs: number) => reject('model-request', { cause: diagnostic(error), retryAfterMs }));
            if (!retry && info.kind === 'uncertain') {reject('model-delivery-unknown', { cause: diagnostic(error) });}
            return retry;
        },
        correct(issue: Diagnostic) {
            const progress = budget.claim();
            if (!progress) {return false;}
            correcting = true;
            show('correcting', progress, diagnosticFacts(issue));
            return true;
        },
        environmentFailure(result: Result) {
            return !result.ok && result.diagnostics.length > 0 && result.diagnostics.every(retryableCalculation);
        },
        calculate(attempt: number, issue: Diagnostic) {
            if (attempt > LOCAL_RETRY_LIMIT) {return false;}
            show('calculating', { attempt, limit: LOCAL_RETRY_LIMIT }, calculationCause(issue));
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
