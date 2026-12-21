import type { ActionWindow, Binding, Computation, EvaluationContext, Json, JsonObject, Path, Plan, Scope, Success } from '../types.js';
import { EvaluationReads } from './evaluation-reads.js';
import type { ValueOrigins } from './value-origins.js';
import { instances } from './bindings.js';
import { assertJson, changes, contains, equal, getAt, setAt, writePosition } from './data.js';
import { checkWriters, label, PathIndex } from './dependencies.js';
import { diagnostic, reject } from './diagnostics.js';
import { evaluate } from './expressions.js';
import { needsInitialValue, type Creation } from './initialization.js';
import { intersects, parameterPaths } from '../definition/references.js';

interface Job { node: Computation; binding: Binding; path: Path; reads: Path[]; upstream: Job[]; seed?: Job; refresh?: () => void }

function bindJobs(plan: Plan, context: EvaluationContext, creation: Creation) {
    const cache = new Map<Scope, Binding[]>();
    const writers = new PathIndex<Job>(), readers = new PathIndex<Job>();
    const jobs: Job[] = [];
    const parameters = new Map<Path, Job[]>(), participants: Job[] = [];
    let seeded = false;
    for (const node of plan.computations) {
        const inputs = parameterPaths(node.item.value, context.bundle.definition);
        const members = instances(context.state, node.scope, cache);
        if (!members.length) {context.watch?.empty(node.origin);}
        for (const binding of members) {
            const path = [...binding.path, ...node.item.path];
            if (node.init && !needsInitialValue(creation, context.state, binding, path)) {continue;}
            const job: Job = { path, node, binding, reads: [], upstream: [] };
            for (const other of writers.overlap(path)) {
                checkWriters(node, other.node, path);
                // The sole permitted overlap is an active seed followed by its correction.
                if (node.init) {other.seed = job;} else {job.seed = other;}
            }
            writers.add(path, job);
            jobs.push(job);
            seeded ||= node.init;
            if (node.observesAction) {participants.push(job);}
            for (const input of inputs) {
                const users = parameters.get(input) ?? [];
                users.push(job);
                parameters.set(input, users);
            }
        }
    }
    return { writers, readers, jobs, parameters, participants, seeded };
}

// Set iteration includes newly enqueued jobs. Finish this closure before any correction.
function affected(graph: ReturnType<typeof bindJobs>, changed: Path[], previous: JsonObject, params: JsonObject, windowChanged: boolean) {
    const pending = new Set<Job>(windowChanged ? graph.participants : []);
    for (const [path, users] of graph.parameters) {
        if (!equal(getAt(previous, path), getAt(params, path))) {for (const job of users) {pending.add(job);}}
    }
    function notify(path: Path) {
        for (const reader of graph.readers.overlap(path)) {pending.add(reader);}
    }
    for (const path of changed) {
        notify(path);
        for (const writer of graph.writers.overlap(path)) {pending.add(writer);}
    }
    for (const job of pending) {notify(job.path);}
    return pending;
}

// Freeze structural intentions against the input to this round. A sibling write
// cannot make a gap legal. Only an append (or replacing the array) changes length.
function appends(state: Json, pending: Set<Job>) {
    const additions = new Set<Job>();
    for (const job of pending) {
        try {if (!job.seed && writePosition(state, job.path).append) {additions.add(job);}}
        catch (error) {
            const issue = diagnostic(error);
            reject(issue.code, { ...issue, rule: label(job.node), origin: job.node.origin, member: job.binding.path, blame: 'definition' });
        }
    }
    return additions;
}

export function createStabilizer(plan: Plan, context: EvaluationContext, provenance: Success['provenance'], full = false, origins?: ValueOrigins) {
    const { state } = context;
    let graph: ReturnType<typeof bindJobs> | undefined, previousWindow: ActionWindow | undefined;
    // An equal write only changes responsibility. Reuse the actual read edges in
    // dependency order without replaying expressions, seeds or trigger rounds.
    function refreshOrigins(paths: Path[]) {
        if (!origins || !graph) {return;}
        const pending = affected(graph, paths, context.params, context.params, false);
        function refresh(job: Job) {
            if (!pending.delete(job) || job.node.init) {return;}
            for (const upstream of job.upstream) {refresh(upstream);}
            job.refresh?.();
        }
        for (const job of pending) {refresh(job);}
    }
    async function stabilize(changed: Path[], creation: Creation = {}, window?: ActionWindow) {
        const params = window?.params ?? context.params;
        const rebuild = !graph || graph.seeded || creation.added?.length || creation.opening || changed.some(path =>
            plan.scopes.some(scope => path.length <= scope.pattern.length && intersects(path, scope.pattern)));
        if (!graph || rebuild) {graph = bindJobs(plan, context, creation);}
        const { writers, readers, jobs } = graph;
        const pending = full || rebuild ? new Set(jobs) : affected(graph, changed, previousWindow?.params ?? context.params, params, previousWindow !== window);
        previousWindow = window;
        const count = pending.size;
        if (!count) {return 0;}
        const additions = appends(state, pending);
        const visiting = new Set<Job>();
        const corrections: Job[] = [];
        function enter(job: Job) {
            const { node, path } = job;
            if (visiting.has(job)) {
                const chain = [...visiting];
                const cycle = chain.slice(chain.indexOf(job));
                reject('dependency-cycle', { path, rule: label(node), rules: cycle.map(v => label(v.node)), paths: cycle.map(v => v.path) });
            }
            visiting.add(job);
        }
        async function execute(job: Job, verify = false): Promise<void> {
            if (!verify && !pending.has(job)) {return;}
            const { node, binding, path } = job;
            const { item, origin } = node;
            enter(job);
            job.upstream.length = 0;
            for (const read of job.reads) {readers.remove(read, job);}
            job.reads.length = 0;
            const correct = 'kind' in item && item.kind === 'correct';
            const trace = new EvaluationReads({ ...context, parameters: window?.parameters });
            const depend = async (read: Path, before = false, aspect?: 'length' | 'exists') => {
                if (before) {return;}
                const array = aspect === 'length' && Array.isArray(getAt(state, read)) ? read : undefined;
                job.reads.push(read);
                readers.add(read, job);
                for (const other of writers.overlap(read)) {
                    if (aspect === 'exists' && !contains(other.path, read)) {continue;}
                    if (array && !contains(other.path, array) && !(additions.has(other) && other.path.length === array.length + 1)) {continue;}
                    if (other === job && correct && !array) {
                        if (!equal(read, path)) {reject('correction-self-read', { path });}
                        continue;
                    }
                    if (!other.node.init) {job.upstream.push(other);}
                    await execute(other);
                }
            };
            try {
                if (job.seed) {await execute(job.seed);}
                // No other writer may overlap this output after its optional seed.
                const previous = getAt(state, path);
                const value = await evaluate(item.value, { ...context, params, window, binding, depend, trace }, [...origin, 'value']);
                assertJson(value);
                // A stable-value check observes the next branch but does not perform a write.
                // A real evaluation can change ownership even when its value is identical.
                const source = 'kind' in item ? { kind: item.kind, id: item.id, description: item.description }
                    : { kind: 'init' as const, id: label(node) };
                job.refresh = () => origins?.write(path, { ...trace.value(item.value), source: source.kind, origin });
                if (!verify) {job.refresh();}
                if (!verify) {context.watch?.write(origin, path, previous, value, source);}
                if (!equal(value, previous)) {
                    if (verify) {reject('correction-unstable');}
                    setAt(state, path, value);
                    for (const change of changes(previous, value, path)) {provenance.push({ ...change, source });}
                }
                if (correct && !verify) {corrections.push(job);}
                visiting.delete(job);
                pending.delete(job);
            } catch (error) {
                const issue = diagnostic(error);
                reject(issue.code, { rule: label(node), path, origin, member: binding.path, source: 'kind' in item ? item.kind : 'init',
                    blame: 'definition', ...('description' in item ? { description: item.description } : {}), ...issue });
            }
        }
        for (const job of jobs) {if (pending.has(job)) {await execute(job);}}
        // A correction can switch its own branch. Keep the stable reads for the
        // next round, and reject a cycle exposed only by the new branch.
        for (const job of corrections) {await execute(job, true);}
        const checked = new Set<Job>();
        function checkStable(job: Job) {
            if (checked.has(job)) {return;}
            enter(job);
            for (const upstream of job.upstream) {checkStable(upstream);}
            visiting.delete(job);
            checked.add(job);
        }
        for (const job of corrections) {checkStable(job);}
        return count;
    }
    return Object.assign(stabilize, { refreshOrigins });
}
