import type { Compiled, Diagnostic, EvaluatedValue, Expression, Json, Result, Success } from '../types.js';
import { equal, getAt } from '../engine/data.js';
import { diagnostic } from '../engine/diagnostics.js';
import { evaluate } from '../engine/expressions.js';
import { conditionFields, type Assertion, type Invariant, type Step } from './request.js';

export type Status = 'pass' | 'mismatch' | 'incomplete';
export type BatchPhase = 'success' | 'rejected' | 'incomplete';
export interface Check {
    status: Status; expected: unknown; actual?: unknown; issue?: Diagnostic; invariant?: number;
}
export function verdict(items: { status: Status }[]): Status {
    if (items.some(item => item.status === 'mismatch')) {return 'mismatch';}
    return items.length && items.every(item => item.status === 'pass') ? 'pass' : 'incomplete';
}

// Match evidence, not localized descriptions. An omitted observation is not contrary evidence.
function compare(expected: unknown, actual: unknown, key?: string): Status {
    if (actual === undefined) {return 'incomplete';}
    // A game value is never a partial diagnostic. Paths and data arrays are ordered;
    // only collections of reasons have one-to-one, order-independent semantics.
    if (key === 'value') {return equal(expected, actual) ? 'pass' : 'mismatch';}
    if (Array.isArray(expected) && (key === 'parameters' || key === 'conditions' || key === 'errors')) {
        return Array.isArray(actual) ? matchReasons(expected, actual, key === 'conditions' ? 'condition' : undefined) : 'mismatch';
    }
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
        if (!actual || typeof actual !== 'object' || Array.isArray(actual)) {return 'mismatch';}
        const pairs = Object.entries(expected);
        if (key === 'condition' && 'kind' in actual && typeof actual.kind === 'string' && Object.hasOwn(conditionFields, actual.kind)) {
            const fields = conditionFields[actual.kind as keyof typeof conditionFields];
            if (pairs.some(([k]) => k !== 'kind' && !Object.hasOwn(fields, k))) {return 'mismatch';}
        }
        return pairs.length ? verdict(pairs.map(([k, v]): { status: Status } => {
            if (k === 'exists' && (key === 'left' || key === 'right' || key === 'operand')) {
                return { status: compare(v, 'value' in actual && actual.value !== undefined) };
            }
            // Only a state-field operand has a time. explainCondition omits
            // the flag for a current read, while a parameter has no such flag.
            if (k === 'before' && (key === 'left' || key === 'right' || key === 'operand') && 'kind' in actual) {
                if (actual.kind !== 'field') {return { status: 'mismatch' };}
                return { status: compare(v, 'before' in actual && actual.before === true) };
            }
            const observed = (actual as Record<string, unknown>)[k];
            return { status: compare(v, observed, key === 'params' ? 'value' : k) };
        })) : 'incomplete';
    }
    return equal(expected, actual) ? 'pass' : 'mismatch';
}

// One-to-one matching: a broad expectation must not consume the only match for a specific one.
function matchReasons(expected: unknown[], actual: unknown[], key?: string): Status {
    if (expected.length !== actual.length) {return 'mismatch';}
    const matches = expected.map(item => actual.map(issue => compare(item, issue, key)));
    function covers(partial: boolean) {
        const owner = new Map<number, number>();
        function assign(row: number, seen: Set<number>): boolean {
            return matches[row].some((status, i) => {
                if (seen.has(i) || status === 'mismatch' || (!partial && status === 'incomplete')) {return false;}
                seen.add(i);
                if (owner.has(i) && !assign(owner.get(i)!, seen)) {return false;}
                owner.set(i, row);
                return true;
            });
        }
        return matches.every((_, i) => assign(i, new Set()));
    }
    return covers(false) ? 'pass' : covers(true) ? 'incomplete' : 'mismatch';
}

async function checkValue(compiled: Compiled, before: Json, state: Json, expected: Assertion): Promise<Check> {
    if ('exists' in expected) {
        const actual = getAt(state, expected.path) !== undefined;
        return { expected, actual, status: actual === expected.exists ? 'pass' : 'mismatch' };
    }
    const evaluated = new Map<Expression, EvaluatedValue>();
    try {
        const value = await evaluate(expected, { before, state, evaluated, params: {}, bundle: compiled.bundle });
        const missing = [...evaluated.values()].find(entry => entry.path && entry.value === undefined);
        if (missing) {return { expected, status: 'incomplete', issue: { code: 'expectation-missing', path: missing.path } };}
        if (typeof value !== 'boolean') {return { expected, status: 'incomplete', issue: { code: 'expectation-boolean' } };}
        const operands = expected.args?.filter(item => evaluated.has(item)).map(item => evaluated.get(item)?.value);
        const reads = [...evaluated].flatMap(([expr, read]) => read.path ?
            [{ from: expr.before ? 'before' : 'get', path: read.path, value: read.value }] : []);
        return { expected, actual: { value, operands, reads }, status: value ? 'pass' : 'mismatch' };
    } catch (error) {return { expected, status: 'incomplete', issue: diagnostic(error) };}
}

export async function checkInvariants(compiled: Compiled, before: Json, result: Success, invariants: Invariant[]) {
    const checks: Check[] = [];
    for (const [invariant, item] of invariants.entries()) {
        if (result.actions.some(action => item.exceptActions?.includes(action.id))) {continue;}
        checks.push({ invariant, ...await checkValue(compiled, before, result.state, item.check) });
    }
    return checks;
}

const business = new Set(['action-precondition', 'action-parameters', 'constraint', 'state-schema', 'target-missing-member',
    'target-exists', 'action-other-stage', 'direct-other-stage', 'direct-not-allowed', 'derived-write', 'scope-structure',
    'scope-target', 'increment-target', 'increment-overflow', 'effect-conflict']);
export const canExpectRejection = (issues: Diagnostic[]) => issues.every(issue => business.has(issue.code));

export function rejectionStatus(expect: Step['expect'], actual: Diagnostic[]): Status {
    return 'reject' in expect && canExpectRejection(actual) ? matchReasons(expect.reject, actual) : 'mismatch';
}

function unavailable(issue: Diagnostic): boolean {
    return issue.code === 'prepared-missing' || issue.code === 'cancelled' || issue.code === 'execution'
        || issue.code.startsWith('function_') || issue.code === 'extension-calculation'
        || !!(issue.cause && typeof issue.cause === 'object' && 'code' in issue.cause
            && typeof issue.cause.code === 'string' && unavailable(issue.cause as Diagnostic));
}

// The phase describes the real execution. A matched refusal is still a rejected batch.
export async function checkResult(compiled: Compiled, before: Json, result: Result, expect: Step['expect'], gap?: Diagnostic)
    : Promise<{ phase: BatchPhase; checks: Check[] }> {
    if (gap) {return { phase: 'incomplete', checks: [{ status: 'incomplete', expected: expect, issue: gap }] };}
    if (!result.ok) {
        const actual = result.diagnostics;
        const phase = actual.some(unavailable) ? 'incomplete' : 'rejected';
        const status = phase === 'incomplete' ? 'incomplete' : rejectionStatus(expect, actual);
        return { phase, checks: [{ expected: expect, actual, status }] };
    }
    if ('reject' in expect) {return { phase: 'success', checks: [{ expected: expect, actual: { ok: true }, status: 'mismatch' }] };}
    const checks = await Promise.all(expect.success.map(item => checkValue(compiled, before, result.state, item)));
    return { phase: 'success', checks };
}
