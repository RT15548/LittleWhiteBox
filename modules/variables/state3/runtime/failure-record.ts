import type { Bundle, Diagnostic, ExtensionTrace, Failure, Json, SubmissionItem, UpdateStage } from '../types.js';
import type { Submission } from '../model/updater.js';
import type { Step, Timeline } from './reply-tasks.js';
import type { SettlementService } from './service.js';
import { digest } from '../definition/digest.js';
import { compileDefinition } from '../definition/compile.js';
import { assertJson, equal } from '../engine/data.js';
import { reject } from '../engine/diagnostics.js';
import { diagnosticFacts } from '../engine/diagnostic-facts.js';
import { validSyntax } from '../model/json-syntax.js';

// A stage also owns the host, pending saves and callbacks. Only borrow it until
// completion; the failure slot must never keep the running stage or chat alive.
export type Basis = Pick<Awaited<ReturnType<SettlementService['stage']>>, 'snapshot' | 'bundle' | 'roots' | 'target' | 'extensions'>;
export type AttemptPhase = 'submission' | 'input' | 'prepare' | 'settlement' | 'publish';
export type ObserveUpdate = (index: number, event: { staged: Basis } | { point: AttemptPhase; result: Failure }) => void;
export interface AttemptCheck {
    point: AttemptPhase;
    items?: Pick<SubmissionItem, 'status'>[];
    diagnostics: Diagnostic[];
}
interface Attempt {
    request?: number;
    calculations?: { at: number; reason?: string }[];
    submission?: Submission;
    check?: AttemptCheck;
    tool?: boolean;
    transport?: { code?: string; status?: number };
}
export interface FailureRecord {
    version: string;
    state: Json;
    roots: string[];
    target: Basis['target'];
    stage: UpdateStage;
    time: number;
    prepared?: Json;
    tools: Pick<ExtensionTrace, 'name' | 'input' | 'output' | 'error'>[];
    attempts: Attempt[];
    diagnostics: Diagnostic[];
    rejected: boolean;
}

// Only a deliberately exported file carries a runnable copy of the rules.
export interface FailureFile extends FailureRecord {
    format: 'state3-failure-1';
    bundle: Bundle;
}

// The stage produces preparation once. Only attempts that passed prepare
// were allowed to use it; an earlier input error never saw a later quote.
export function preparedFor(record: FailureRecord, index = record.attempts.length - 1) {
    const point = record.attempts[index]?.check?.point;
    return point === 'settlement' || point === 'publish' ? record.prepared : undefined;
}

// Never include provider bodies, undecodable response text or a host script's
// invocation context (which contains the passage and another copy of state).
function evidence(issue: Diagnostic): Diagnostic {
    const { code, reason, cause } = issue;
    if (code === 'model-request' || code === 'model-delivery-unknown') {
        const provider = cause as Diagnostic | undefined;
        return { code, cause: { code: provider?.code, status: provider?.status } };
    }
    if (code === 'model-submission' && reason !== 'conflicting-operands' && reason !== 'invalid-reason') {
        return diagnosticFacts({ code, reason, ...(issue.operation !== undefined && { operation: issue.operation }),
            ...(Array.isArray(issue.errors) && { errors: issue.errors }), ...(issue.syntax && { syntax: issue.syntax }) });
    }
    if (code === 'extension-execution') {return { code, path: issue.path, extension: issue.extension, message: issue.message };}
    return diagnosticFacts(issue);
}

export function attemptCheck(point: AttemptPhase, result: Pick<AttemptCheck, 'items' | 'diagnostics'>): AttemptCheck {
    return { point, diagnostics: result.diagnostics.map(evidence),
        items: result.items?.map(({ status }) => ({ status })) };
}

// Errors already carry a zero-based operation number. The batch and detail
// views refer to the same evidence, including multiple errors on one item.
export function itemChecks(check: AttemptCheck) {
    if (!check.items) {return;}
    const items: Omit<SubmissionItem, 'item'>[] = check.items.map(({ status }) => ({ status }));
    for (const issue of check.diagnostics) {
        if (typeof issue.operation === 'number' && items[issue.operation]) {
            (items[issue.operation].diagnostics ??= []).push(issue);
        }
    }
    return items;
}

/** Only a dispatch starts a new paid attempt. A local retry continues the last one. */
function visitAttempts(steps: Step[], visit: (step: Step, index: number) => void) {
    let index = -1;
    for (const step of steps) {
        if (step.phase === 'sent' || index < 0 && (step.submission || step.check)) {index++;}
        if (index >= 0) {visit(step, index);}
    }
}

export function failureRecord(task: Timeline, basis: Basis, diagnostics: Diagnostic[], rejected: boolean): FailureRecord {
    const attempts: Attempt[] = [];
    visitAttempts(task.steps, (step, index) => {
        const active: Attempt = attempts[index] ??= {};
        if (step.phase === 'sent') {active.request = step.request ?? index + 1;}
        if (step.submission) {active.submission = step.submission;}
        if (step.check) {active.check = step.check;}
        if (step.phase === 'resuming' || step.phase === 'calculating' && step.progress) {
            (active.calculations ??= []).push({ at: step.at, reason: step.reason });
        }
        if (step.phase === 'tool') {active.tool = true;}
        if (step.phase === 'requesting' && step.progress) {active.transport = { code: step.reason, status: step.status };}
    });
    const { target, snapshot, roots, bundle, extensions } = basis;
    return {
        version: digest(bundle), roots, target, stage: task.stage,
        time: task.steps.at(-1)!.at, state: snapshot, rejected, attempts, diagnostics,
        prepared: extensions.calls.find(call => call.kind === 'prepare')?.output,
        tools: extensions.calls.flatMap(({ kind, name, input, output, error }) => kind === 'tool' ? [{ name, input, output, error }] : []),
    };
}

// Keep the timeline independent of the host and the caller. A partial edit
// already shares unchanged items; whole replacements can reuse them too.
export function detachFailure(source: FailureRecord): FailureRecord {
    let previous: Attempt | undefined;
    const attempts = source.attempts.map(({ request, check, submission, calculations, tool, transport }) => {
        const next: Attempt = { request, calculations, tool, transport };
        if (submission) {
            const prior = previous?.submission?.state;
            const state = submission.state.map((item, index) => prior && equal(item, prior[index]) ? prior[index] : item);
            const { findings, noChangeReason, local } = submission;
            next.submission = { state, findings, noChangeReason, local };
        }
        if (check) {next.check = previous?.check && equal(check, previous.check) ? previous.check : check;}
        previous = next;
        return next;
    });
    const last = attempts.at(-1)?.check?.diagnostics;
    const final = source.diagnostics.map(evidence);
    const { version, roots, target, stage, time, state, rejected, prepared, tools } = source;
    return structuredClone({ version, roots, target, stage, time, state, rejected, prepared, tools, attempts,
        diagnostics: last && equal(last, final) ? last : final });
}

/** The live timeline borrows the slot's detached submissions, never the model's draft. */
export function shareAttempts(task: Timeline, attempts: Attempt[]) {
    visitAttempts(task.steps, (step, index) => {
        const attempt = attempts[index];
        if (step.submission) {step.submission = attempt.submission;}
        if (step.check) {step.check = attempt.check;}
        if (step.issue && attempt.check) {step.issue = attempt.check.diagnostics[0];}
    });
}

export function lastAttempt(task: Timeline) {
    return [...task.steps].reverse().find(item => item.submission || item.phase === 'sent' || item.phase === 'local');
}

export function checkedBatch(step?: Pick<Step, 'submission' | 'check'>): Failure | undefined {
    if (!step) {return;}
    const { submission, check } = step;
    if (!check) {return;}
    return { ok: false, diagnostics: check.diagnostics,
        items: itemChecks(check)?.map((item, index) => ({ item: submission!.state[index], ...item })) };
}

export function parseFailureFile(text: string): FailureFile {
    let value: FailureFile;
    try {value = JSON.parse(text);} catch {reject('failure-file');}
    const issues = (list: Diagnostic[]) => Array.isArray(list) && list.length > 0
        && list.every(item => typeof item?.code === 'string' && item.code.length > 0
            && (item.syntax === undefined || item.reason === 'invalid-json' && validSyntax(item.syntax)));
    if (value?.format !== 'state3-failure-1' || !['before', 'after'].includes(value.stage)
        || !Number.isSafeInteger(value.target?.floor) || !Number.isSafeInteger(value.target?.swipeId)
        || value.target.floor < 0 || value.target.swipeId < 0
        || !Number.isSafeInteger(value.time) || typeof value.rejected !== 'boolean'
        || !value.state || typeof value.state !== 'object' || Array.isArray(value.state)
        || !Array.isArray(value.roots) || value.roots.some(root => typeof root !== 'string')
        || !issues(value.diagnostics) || !Array.isArray(value.attempts) || !Array.isArray(value.tools)
        || value.tools.some(tool => typeof tool?.name !== 'string' || !Object.hasOwn(tool, 'input'))) {reject('failure-file');}
    assertJson(value as unknown);
    // Earlier state3-failure-1 exports classified every failed precondition as
    // bad input. Discard that attribution on import, not the refusal evidence.
    const normalize = (issue: Diagnostic) => {
        if (issue.code === 'action-precondition' && issue.blame === 'input') {delete issue.blame;}
    };
    value.diagnostics.forEach(normalize);
    for (const attempt of value.attempts) {
        if (!attempt || typeof attempt !== 'object' || Array.isArray(attempt)
            || attempt.request !== undefined && !Number.isSafeInteger(attempt.request)
            || attempt.calculations !== undefined && (!Array.isArray(attempt.calculations)
                || attempt.calculations.some(item => !Number.isSafeInteger(item?.at) || item.reason !== undefined && typeof item.reason !== 'string'))
            || attempt.tool !== undefined && typeof attempt.tool !== 'boolean'
            || attempt.submission !== undefined && !Array.isArray(attempt.submission?.state)) {reject('failure-file');}
        const check = attempt.check;
        if (check === undefined) {continue;}
        if (!['settlement', 'input', 'submission', 'publish', 'prepare'].includes(check?.point) || !issues(check.diagnostics)
            || check.items !== undefined && (!Array.isArray(check.items) || check.items.length !== attempt.submission?.state.length
                || check.items.some(item => !['static-passed', 'passed', 'rejected', 'unchecked'].includes(item?.status)))) {reject('failure-file');}
        check.diagnostics.forEach(normalize);
        attempt.check = attemptCheck(check.point, check);
    }
    if (digest(compileDefinition(value.bundle).bundle) !== value.version) {reject('failure-file');}
    return value;
}
