import type { Compiled, Diagnostic, Json, Result, UpdateStage } from '../types.js';
import { waitForAbortableDelay } from '../../../../shared/common/abort-utils.js';
import { inspectDefinition } from '../definition/inspection.js';
import { digest } from '../definition/digest.js';
import { diagnostic } from '../engine/diagnostics.js';
import { checkAction } from '../engine/permissions.js';
import { checkOpenings, initialize, settleDraft } from '../engine/settle.js';
import { checkFunctionCompatibility } from '../engine/functions.js';
import { activeScript } from '../extensions/definition.js';
import { checkInvariants, checkResult, verdict, type Check, type Status } from './expect.js';
import { Explorer, type Trial } from './exploration.js';
import { parseRequest, type Invariant, type Scenario, type Step } from './request.js';
import { Coverage, Observations } from './observations.js';

interface StepReport {
    stage: UpdateStage; skipped?: 'previous-step' | 'opening' | 'state' | 'interrupted';
    status: Status; result?: Partial<Result>; checks?: Check[]; evidence?: ReturnType<Observations['report']>;
}
interface CaseReport {
    name: string; status: Status; start: 'state' | number; steps: StepReport[];
    diagnostics?: Diagnostic[];
    opening?: { ok: boolean; diagnostics: Diagnostic[]; evidence: ReturnType<Observations['report']> };
}
interface Report {
    ok: boolean; status: Status; version?: string; cases: CaseReport[]; diagnostics: Diagnostic[];
    warnings: Diagnostic[]; coverage: ReturnType<Coverage['summary']>;
    exploration?: Awaited<ReturnType<Explorer['run']>>;
}
export const unavailable = (error: unknown): Report => ({
    ok: false, status: 'incomplete', diagnostics: [diagnostic(error)], warnings: [], cases: [], coverage: [],
});

export async function checkRules(bundle: unknown, signal?: AbortSignal): Promise<Result> {
    const { compiled, warnings } = inspectDefinition(bundle);
    const result = await checkOpenings(compiled, { signal });
    if (warnings.length) {result.warnings = warnings;}
    return result;
}

// Resolved promises alone do not let a queued cancel event run. Share the
// budget across routes and steps, yielding only between isolated settlements.
function checkpoints(signal?: AbortSignal) {
    const sliceMs = 16;
    let deadline = performance.now() + sliceMs;
    return async () => {
        signal?.throwIfAborted();
        if (signal && performance.now() >= deadline) {
            await waitForAbortableDelay(0, signal);
            signal.throwIfAborted();
            deadline = performance.now() + sliceMs;
        }
    };
}

interface Run {
    compiled: Compiled; coverage: Coverage; details: boolean; limit: number;
    invariants?: Invariant[]; explorer?: Explorer;
    signal?: AbortSignal; checkpoint: ReturnType<typeof checkpoints>;
}

async function trial(run: Run, state: Json, batch: Omit<Step, 'expect'>, watch: Observations): Promise<Trial> {
    const { compiled, signal } = run;
    const { stage, prepared, input } = batch;
    const prepares = activeScript(compiled.bundle, 'prepare');
    // Without a host producer, calculate can receive only null. Never run an
    // impossible simulation, even if its assertion or expected refusal would pass.
    if (!prepares && prepared !== undefined && prepared !== null) {
        return { gap: { code: 'verification-prepared-unavailable', path: ['prepared'] }, invariants: [] };
    }
    const result = await settleDraft(compiled, state, input, { stage, prepared: prepares ? prepared : undefined, signal,
        checkItem: run.explorer?.operandCheck(stage) }, watch);
    // A calculation is opaque. Only an actual call needs a simulated host result.
    const calculation = prepares && prepared === undefined ? result.extensions?.calls.find(call => call.kind === 'calculate') : undefined;
    const gap = watch.missingPreparation ?? (calculation ? { code: 'prepared-missing', origin: calculation.path } : undefined);
    const invariants = !gap && result.ok && run.invariants ? await checkInvariants(compiled, state, result, run.invariants) : [];
    return { result, gap, invariants };
}

async function runStep(run: Run, state: Json, step: Step): Promise<{ report: StepReport; next: Json }> {
    const { compiled, coverage, details, limit } = run;
    const { stage, expect } = step;
    const watch = Observations.forStep(coverage, limit, compiled, step);
    const { result, gap, invariants } = await trial(run, state, step, watch);
    if (!result) {
        return { next: state, report: { stage, status: 'incomplete', checks: [{ status: 'incomplete', expected: expect, issue: gap }] } };
    }
    const { phase, checks } = await checkResult(compiled, state, result, expect, gap);
    checks.push(...invariants);
    const status = verdict(checks);
    return {
        next: status === 'pass' && result.ok ? result.state : state,
        report: { stage, status, checks, evidence: watch.report(phase),
            result: details || !result.ok ? result : { ok: true, changes: result.changes, actions: result.actions } },
    };
}

/** A supplied snapshot must be a valid start before a draft can pass any expectation. */
export function startingIssue(compiled: Compiled, state: Json): Diagnostic | undefined {
    if (!compiled.validate(state)) {return { code: 'verification-state', errors: structuredClone(compiled.validate.errors) };}
}

async function runCase(run: Run, scenario: Scenario, report: CaseReport, caseIndex: number) {
    const { compiled, coverage, limit, signal } = run;
    let state: Json | undefined = scenario.state;
    if (state === undefined) {
        const watch = new Observations(coverage, limit);
        const start = await initialize(compiled, { opening: scenario.opening, signal }, watch);
        report.opening = { ok: start.ok, diagnostics: start.diagnostics, evidence: watch.report(start.ok ? 'opening' : 'incomplete') };
        if (!start.ok) {
            for (const item of report.steps) {item.skipped = 'opening';}
            return;
        }
        state = start.state;
    } else {
        const issue = startingIssue(compiled, state);
        if (issue) {
            report.diagnostics = [issue];
            for (const item of report.steps) {item.skipped = 'state';}
            return;
        }
    }
    let observed = run.explorer?.seed(state, caseIndex, 0);
    for (const [index, step] of scenario.steps.entries()) {
        if (index || report.opening) {await run.checkpoint();}
        const outcome = await runStep(run, state, step);
        report.steps[index] = outcome.report;
        if (signal?.aborted) {return;}
        if (outcome.report.status !== 'pass') {
            for (const item of report.steps.slice(index + 1)) {item.skipped = 'previous-step';}
            break;
        }
        state = outcome.next;
        if (run.explorer && outcome.report.result?.ok) {
            run.explorer.observe(step, observed);
            observed = run.explorer.seed(state, caseIndex, index + 1);
        }
    }
    report.status = verdict(report.steps);
}

/** No host adapter, persistence, model or task registration. One immutable definition per request. */
export async function verify(bundle: unknown, input: unknown, signal?: AbortSignal): Promise<Report> {
    const coverage = new Coverage();
    const report: Report = { ok: false, status: 'incomplete', cases: [], diagnostics: [], warnings: [], coverage: [] };
    try {
        const request = parseRequest(input);
        report.cases = request.cases.map(scenario => ({ name: scenario.name, status: 'incomplete',
            start: scenario.state === undefined ? scenario.opening ?? 0 : 'state',
            steps: scenario.steps.map(step => ({ stage: step.stage, status: 'incomplete', skipped: 'interrupted' })) }));
        signal?.throwIfAborted();
        const { compiled, warnings } = inspectDefinition(bundle, (expr, at) => coverage.declare(expr, at));
        report.version = digest(compiled.bundle);
        report.warnings = warnings;
        const failure = await checkFunctionCompatibility(compiled.bundle.functions, signal);
        if (failure) {report.diagnostics = failure.diagnostics;}
        else {
            for (const item of request.invariants ?? []) {
                for (const id of item.exceptActions ?? []) {checkAction(compiled, id);}
            }
            const explorer = request.explore && new Explorer(compiled, request.explore);
            const run: Run = { compiled, coverage, details: !!request.details, limit: request.details ? 256 : 32,
                signal, checkpoint: checkpoints(signal), invariants: request.invariants, explorer };
            for (const [i, scenario] of request.cases.entries()) {
                await run.checkpoint();
                await runCase(run, scenario, report.cases[i], i);
            }
            if (explorer) {
                report.exploration = await explorer.run(run.details, async (state, batch) => {
                    await run.checkpoint();
                    return trial(run, state, batch, new Observations(new Coverage(), 0));
                });
            }
        }
    } catch (error) {
        coverage.finish('incomplete');
        report.diagnostics = [diagnostic(error)];
    }
    if (signal?.aborted) {report.diagnostics = [{ code: 'cancelled' }];}
    report.coverage = coverage.summary();
    report.status = verdict(report.exploration ? [...report.cases, report.exploration] : report.cases);
    if (report.diagnostics.length && report.status !== 'mismatch') {report.status = 'incomplete';}
    report.ok = report.status === 'pass';
    return report;
}
