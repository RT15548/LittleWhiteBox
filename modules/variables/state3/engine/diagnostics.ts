import type { Diagnostic } from '../types.js';
import { errorDetails } from '../../../../shared/common/error-details.js';
export class SettlementError extends Error {
    constructor(public code: string, public details: Record<string, unknown> = {}) {
        super(code);
        this.name = 'SettlementError';
    }
}
export function reject(code: string, details?: Record<string, unknown>): never { throw new SettlementError(code, details); }
export function diagnostic(error: unknown): Diagnostic {
    if (error instanceof SettlementError) {return { code: error.code, ...error.details };}
    return { code: 'execution', ...errorDetails(error) } as Diagnostic;
}

// The calculation script wraps worker errors; callers still need the actual
// execution failure to decide whether the trial ran and whether it can retry.
export function calculationCause(issue: Diagnostic): Diagnostic {
    return issue.code === 'extension-calculation' && issue.cause && typeof issue.cause === 'object' && 'code' in issue.cause
        ? calculationCause(issue.cause as Diagnostic) : issue;
}
export function retryableCalculation(issue: Diagnostic) {
    return ['function_startup_failed', 'function_worker_error', 'function_worker_unresponsive', 'function_message_error']
        .includes(calculationCause(issue).code);
}
