import type { Bundle, Condition, Diagnostic, Result } from '../types.js';
import { preparedFor, type FailureRecord } from '../runtime/failure-record.js';
import { digest } from '../definition/digest.js';
import { compileDefinition } from '../definition/compile.js';
import { equal } from '../engine/data.js';
import { calculationCause, diagnostic, reject, retryableCalculation } from '../engine/diagnostics.js';
import { diagnosticFacts } from '../engine/diagnostic-facts.js';
import { assertOwnedRoots } from '../engine/validation.js';
import { inspectInput } from '../engine/input.js';
import { settle } from '../engine/settle.js';
import { checkOperands } from '../model/tools.js';
import { activeScript } from '../extensions/definition.js';
import { checkResult, canExpectRejection, rejectionStatus, verdict } from './expect.js';
import { parseRequest, type ExpectedCondition, type Step } from './request.js';
import { replayTrace, type TraceOptions } from './replay-trace.js';
import { startingIssue, verify } from './runner.js';

export interface ReplayOptions extends TraceOptions { attempt?: number; signal?: AbortSignal; expect?: Step['expect'] }

// Keep structural evidence. Localized titles, field labels and descriptions
// do not belong in a verifyDraft expectation.
function conditionReason(condition: Condition): ExpectedCondition {
    if (condition.kind === 'function') {
        return { kind: condition.kind, id: condition.id, expected: condition.expected,
            ...(condition.denial ? { denial: { code: condition.denial.code } } : {}) };
    }
    if (condition.kind === 'any') {return { kind: condition.kind, conditions: condition.conditions.map(conditionReason) };}
    const operand = ({ kind, path, value, before, omitted }: Extract<Condition, {kind: 'value'}>['operand']) =>
        ({ kind, path, ...(value === undefined ? { exists: !!omitted } : { value }), ...(kind === 'field' ? { before: !!before } : {}) });
    if (condition.kind === 'comparison') {return { ...condition, left: operand(condition.left), right: operand(condition.right) };}
    return { ...condition, operand: operand(condition.operand) };
}

function reason({ code, operation, action, rule, path, member, condition, parameters, errors }: Diagnostic) {
    return { code, operation, action, rule, member, path: Array.isArray(path) && path.length ? path : undefined,
        condition: condition && conditionReason(condition),
        parameters: parameters?.map(({ keyword, path, params }) => ({ keyword, path, ...(Object.keys(params).length ? { params } : {}) })),
        errors: Array.isArray(errors) ? errors.map(({ keyword, schemaPath, instancePath, params }) => ({
            keyword, schemaPath, instancePath, ...(params && Object.keys(params).length ? { params } : {}),
        })) : undefined };
}

function evidence(input: Diagnostic): object {
    const issue = diagnosticFacts(input);
    const { origin, path, functionId, reason: detail, cause, field, target, actual, blame, stage, conflicting } = issue;
    return { ...reason(issue), origin, path, functionId, detail, field, target, actual, blame, stage, conflicting,
        cause: cause && typeof cause === 'object' && 'code' in cause ? evidence(cause as Diagnostic) : undefined };
}

function request(record: FailureRecord, input: unknown[], expect: unknown, attempt?: number) {
    const { target, state, stage } = record;
    const prepared = preparedFor(record, attempt);
    return parseRequest(JSON.parse(JSON.stringify({ cases: [{ name: stage + '-' + (target.floor + 1), state,
        steps: [{ stage, input, prepared, expect }] }] })));
}

export function hasCheckCandidate(record: FailureRecord) {
    const attempt = record.attempts.at(-1);
    const check = attempt?.check;
    return !!attempt?.submission && !!check && ['input', 'settlement'].includes(check.point)
        && canExpectRejection(check.diagnostics);
}

export async function regressionCase(record: FailureRecord, bundle: Bundle) {
    if (digest(bundle) !== record.version) {reject('failure-rules-changed');}
    if (!hasCheckCandidate(record)) {reject('failure-no-check');}
    const attempt = record.attempts.at(-1)!;
    const input = attempt.submission!.state, recorded = attempt.check!.diagnostics;
    // First check the retained evidence against the original rules. Verification
    // also checks the starting state and preparation, and returns the full refusal.
    const report = await verify(bundle, request(record, input, { reject: recorded.map(reason) }));
    if (!report.ok) {
        const scenario = report.cases[0];
        const cause = report.diagnostics[0] ?? scenario?.diagnostics?.[0] ?? scenario?.steps[0]?.checks?.[0]?.issue;
        if (cause?.code === 'verification-state') {reject('failure-check-state');}
        if (cause?.code === 'prepared-missing') {reject('failure-check-prepared', { path: cause.path });}
        reject('failure-no-check', { cause });
    }
    const actual = report.cases[0].steps[0].result?.diagnostics;
    if (!actual || !equal(actual.map(evidence), recorded.map(evidence))) {reject('failure-no-check');}
    // Restore only condition operands, not the validator's copies of entire
    // catalogs. Check the serialized expectations against this same execution.
    const exact = actual.map(({ condition }, i) => reason({ ...recorded[i], condition }));
    const candidate = request(record, input, { reject: exact });
    if (rejectionStatus(candidate.cases[0].steps[0].expect, actual) !== 'pass') {reject('failure-no-check');}
    return candidate;
}

// Same AI operand checks, settlement and live root ownership. No host, tools,
// prepare/committed invocation, publication, network request or retry.
export async function replayRecord(record: FailureRecord, source: Bundle | (() => Bundle), options: ReplayOptions = {}, draft = false) {
    const { attempt = record.attempts.length - 1, signal, expect } = options;
    const turn = record.attempts[attempt];
    const check = turn?.check;
    if (!turn?.submission || !check || !['input', 'settlement'].includes(check.point)) {
        const diagnostics: Diagnostic[] = check?.diagnostics ?? (attempt === record.attempts.length - 1 ? record.diagnostics
            : [{ code: turn ? 'failure-no-submission' : 'failure-attempt' }]);
        return { status: 'incomplete' as const, attempt, mode: 'diagnose' as const, version: record.version,
            diagnostics: structuredClone(diagnostics) };
    }
    const bundle = typeof source === 'function' ? source() : source;
    const version = digest(bundle);
    const mode = draft || version !== record.version ? 'verify' as const : 'replay' as const;
    const incomplete = (diagnostics: Diagnostic[]) => ({ status: 'incomplete' as const, attempt, version, mode,
        diagnostics: diagnostics.map(diagnosticFacts) });
    const input = turn.submission.state;
    const { stage, state, roots } = record;
    const prepared = structuredClone(preparedFor(record, attempt));
    try {
        signal?.throwIfAborted();
        const compiled = compileDefinition(bundle);
        // The original settlement can explain an invalid live state; a draft
        // must not pass by rejecting an operation before that state is checked.
        const invalid = mode === 'verify' && startingIssue(compiled, state);
        if (invalid) {return incomplete([invalid]);}
        const trace = replayTrace(options);
        const inspected = inspectInput(structuredClone(input), compiled, stage, checkOperands);
        let result: Result;
        if (inspected.ok) {
            const prepares = activeScript(compiled.bundle, 'prepare');
            if (prepares && prepared === undefined || !prepares && prepared !== undefined) {return incomplete([{ code: 'prepared-missing' }]);}
            result = await settle(compiled, state, input, { stage, signal, prepared }, trace.watch);
            if (result.ok) {assertOwnedRoots(result.state, roots);}
        } else {result = inspected;}
        signal?.throwIfAborted();
        const { diagnostics } = result;
        // The original run can faithfully reproduce an absent field. A new
        // draft cannot claim success (or an intended refusal) on that basis.
        if (mode === 'verify' && trace.missingPreparation) {
            return { ...incomplete([trace.missingPreparation]), trace: trace.report() };
        }
        if (diagnostics.some(item => retryableCalculation(item)
            || ['function_worker_unavailable', 'function_aborted', 'prepared-missing', 'cancelled'].includes(calculationCause(item).code))) {
            return incomplete(diagnostics);
        }
        const matched = mode === 'replay' && !result.ok && check.point === (inspected.ok ? 'settlement' : 'input')
            && equal(diagnostics.map(evidence), check.diagnostics.map(evidence))
            && equal(result.items?.map(item => item.status), check.items?.map(item => item.status));
        const checked = expect && await checkResult(compiled, state, result, request(record, input, expect, attempt).cases[0].steps[0].expect);
        const status = mode === 'verify' ? checked ? verdict(checked.checks) : result.ok ? 'accepted' : 'rejected' : matched ? 'reproduced' : 'different';
        return { status, mode, attempt, version, ...(mode === 'replay' && { matched }),
            diagnostics: diagnostics.map(diagnosticFacts), checks: checked?.checks, trace: trace.report(),
            ...(result.ok ? { changes: result.changes } : { statuses: result.items?.map(item => item.status) }) };
    } catch (error) {
        return incomplete([signal?.aborted ? { code: 'cancelled' } : diagnostic(error)]);
    }
}
