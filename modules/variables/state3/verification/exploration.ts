import type { Compiled, CompiledAction, Diagnostic, Json, JsonObject, Pattern, Result, UpdateStage } from '../types.js';
import { digest } from '../definition/digest.js';
import { intersects } from '../definition/references.js';
import { allowsStage } from '../definition/stages.js';
import { affected } from '../definition/timing.js';
import { changes } from '../engine/data.js';
import { reject } from '../engine/diagnostics.js';
import { inspectInput } from '../engine/input.js';
import { checkAction } from '../engine/permissions.js';
import { checkOperands } from '../model/tools.js';
import { canExpectRejection, verdict, type BatchPhase, type Check, type Status } from './expect.js';
import { maxActions, type Exploration, type Step } from './request.js';

export type Trial = ({ result: Result; gap?: Diagnostic } | { result?: never; gap: Diagnostic }) & { invariants: Check[] };
type Execute = (state: Json, batch: Omit<Step, 'expect'>) => Promise<Trial>;
interface Seed { state: Json; caseIndex: number; afterSteps: number; observed: Set<string> }

// Dependencies only order the queue. Outcomes always come from real settlements.
function pairsFor({ plan }: Compiled, actions: CompiledAction[]) {
    // Only the named action can activate a during expression. Batch triggers
    // run outside that window, but still respond to changes in their inputs.
    const slots = actions.map(action => {
        const edges = [
            ...plan.computations.map(node => ({ path: node.path, reads: node.reads, window: node.during.has(action.id) })),
            ...plan.triggers.flatMap(node => node.writes.map(path => ({ path, reads: node.reads,
                window: node.item.timing === 'action' && node.during.has(action.id) }))),
        ];
        return { id: action.id, reads: action.reads, writes: affected(action.writes, edges, true) };
    });
    const overlap = (a: Pattern[], b: Pattern[]) => a.some(left => b.some(right => intersects(left, right)));
    return slots.flatMap((a, i) => slots.slice(i + 1).map(b => ({
        ids: [a.id, b.id], related: overlap(a.writes, b.reads) || overlap(b.writes, a.reads) || overlap(a.writes, b.writes),
        covered: false, tried: false,
    })));
}

function summarize({ result, gap, invariants }: Trial, details: boolean) {
    const phase: BatchPhase = gap || !result ? 'incomplete' : result.ok ? 'success'
        : canExpectRejection(result.diagnostics) ? 'rejected' : 'incomplete';
    const failures = invariants.filter(check => check.status !== 'pass');
    const status: Status = failures.length ? verdict(failures) : phase === 'incomplete' ? 'incomplete' : 'pass';
    const issue = gap ?? result?.diagnostics[0];
    const diagnostic = issue && (details ? issue : {
        code: issue.code, operation: issue.operation, action: issue.action, rule: issue.rule, path: issue.path,
        ...(issue.condition?.kind === 'function' ? { function: issue.condition.id, denial: issue.condition.denial?.code } : {}),
    });
    return { status, outcome: { phase, ...(diagnostic && { diagnostic }),
        ...(failures.length > 0 && { violations: details ? failures : failures.map(check => check.invariant) }) } };
}

async function comparePair({ state, caseIndex, afterSteps }: Seed, a: JsonObject, b: JsonObject,
    { stage, prepared }: Exploration, execute: Execute, details: boolean) {
    const run = (input: Json[]) => execute(state, { stage, prepared, input });
    const first = summarize(await run([a]), details), second = summarize(await run([b]), details);
    const forward = await run([a, b]), reverse = await run([b, a]);
    const left = summarize(forward, details), right = summarize(reverse, details);
    const ab = left.outcome, ba = right.outcome;
    const different = !forward.gap && !reverse.gap && forward.result?.ok && reverse.result?.ok
        ? changes(forward.result.state, reverse.result.state) : [];
    const review: string[] = [];
    if (first.outcome.phase === 'success' && second.outcome.phase === 'success' && [ab, ba].some(x => x.phase === 'rejected')) {
        review.push('combined-rejection');
    }
    if (ab.phase !== ba.phase && ab.phase !== 'incomplete' && ba.phase !== 'incomplete') {review.push('order-acceptance');}
    if (different.length) {review.push('order-state');}
    return { caseIndex, afterSteps, actions: [a.action, b.action], review,
        ...(different.length && { differentPaths: different.slice(0, 8).map(change => change.path) }),
        status: verdict([first, second, left, right]), a: first.outcome, b: second.outcome, ab, ba };
}

/** Request-local, read-only seeds. A probe never becomes the starting point of another probe. */
export class Explorer {
    private seeds = new Map<string, Seed>();
    private omittedStates = false;
    private samples = new Map<string, JsonObject>();
    private ids: Set<string>;
    private pairs: ReturnType<typeof pairsFor>;
    private limit: number;

    constructor(private compiled: Compiled, private options: Exploration) {
        const { stage, actions, samples, limit = 8 } = options;
        this.limit = limit;
        const selected = actions ? actions.map(id => checkAction(compiled, id, stage))
            : [...compiled.actions.values()].filter(action => allowsStage(compiled.plan, action, stage));
        if (selected.length < 2 || selected.length > maxActions) {
            reject('verification-action-count', { stage, count: selected.length, minimum: 2, maximum: maxActions });
        }
        this.ids = new Set(selected.map(action => action.id));
        for (const [action, params] of Object.entries(samples ?? {})) {
            if (!this.ids.has(action)) {reject('verification-sample', { action, stage });}
            const sample = { action, params };
            const checked = inspectInput([sample], compiled, stage, checkOperands);
            if (!checked.ok) {reject('verification-sample', { action, cause: checked.diagnostics[0] });}
            this.samples.set(action, sample);
        }
        this.pairs = pairsFor(compiled, selected);
    }

    // Only the explored stage supplies model submissions. Ordinary card
    // trials retain their own annotation contract.
    operandCheck(stage: UpdateStage) {
        return stage === this.options.stage ? checkOperands : undefined;
    }

    seed(state: Json, caseIndex: number, afterSteps: number) {
        const key = digest(state);
        const prior = this.seeds.get(key);
        if (prior) {return prior.observed;}
        if (this.seeds.size >= this.limit) {this.omittedStates = true; return;}
        const observed = new Set<string>();
        this.seeds.set(key, { state, caseIndex, afterSteps, observed });
        return observed;
    }

    observe(step: Step, observed?: Set<string>) {
        if (step.stage !== this.options.stage) {return;}
        const batch = new Set<string>();
        for (const item of step.input as JsonObject[]) {
            if (typeof item.action !== 'string' || !this.ids.has(item.action)) {continue;}
            batch.add(item.action);
            observed?.add(item.action);
            // Pre-conversion parameters and annotations are part of the submission.
            if (!this.samples.has(item.action)) {this.samples.set(item.action, item);}
        }
        if (batch.size > 1) {
            for (const pair of this.pairs) {
                if (pair.ids.every(id => batch.has(id))) {pair.covered = true;}
            }
        }
    }

    async run(details: boolean, execute: Execute) {
        for (const action of this.ids) {
            if (this.samples.has(action)) {continue;}
            const definition = this.compiled.actions.get(action)!;
            if (!definition.conversions.length && definition.validate({})) {this.samples.set(action, { action, params: {} });}
        }
        const missingSamples = [...this.ids].filter(id => !this.samples.has(id));
        const queue = this.pairs.filter(pair => pair.ids.every(id => this.samples.has(id)));
        queue.sort((a, b) => Number(b.related) - Number(a.related) || Number(a.covered) - Number(b.covered));
        const trials: Awaited<ReturnType<typeof comparePair>>[] = [];
        // Give each pair a turn before repeating it. Prefer starts where the
        // supplied routes actually used those actions over an arbitrary opening.
        const candidates = queue.slice(0, this.limit).map(pair => {
            const score = (seed: Seed) => pair.ids.filter(id => seed.observed.has(id)).length;
            return { pair, starts: [...this.seeds.values()].sort((a, b) => score(b) - score(a)) };
        });
        const unconfirmed = new Set<string>();
        const confirmed = new Set<string>();
        outer: for (let i = 0; i < this.seeds.size; i++) {
            for (const { pair, starts } of candidates) {
                if (trials.length >= this.limit) {break outer;}
                const [a, b] = pair.ids;
                const row = await comparePair(starts[i], this.samples.get(a)!, this.samples.get(b)!, this.options, execute, details);
                trials.push(row);
                const together = row.ab.phase === 'success' || row.ba.phase === 'success';
                for (const [id, outcome] of [[a, row.a], [b, row.b]] as const) {
                    if (together || outcome.phase === 'success') {confirmed.add(id);}
                    else {unconfirmed.add(id);}
                }
                pair.tried = true;
            }
        }
        const uncovered = this.pairs.filter(pair => !pair.covered);
        const untried = this.pairs.filter(pair => !pair.tried);
        const neverAccepted = [...unconfirmed].filter(id => !confirmed.has(id));
        const status = verdict(trials);
        return { stage: this.options.stage, status: (missingSamples.length || neverAccepted.length) && status === 'pass' ? 'incomplete' as const : status,
            trials, missingSamples, neverAccepted, ...(details && { samples: Object.fromEntries(this.samples) }),
            limited: this.omittedStates || trials.length < queue.length * this.seeds.size,
            uncovered: { count: uncovered.length, pairs: uncovered.slice(0, 16).map(pair => pair.ids) },
            untried: { count: untried.length, pairs: untried.slice(0, 16).map(pair => pair.ids) } };
    }
}
