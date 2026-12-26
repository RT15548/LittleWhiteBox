import type { Binding, Compiled, Diagnostic, Expression, Json, Path, Pattern, Source, TrialObserver } from '../types.js';
import { contains, equal } from '../engine/data.js';
import { intersects } from '../definition/references.js';
import type { Assertion, Step } from './request.js';
import type { BatchPhase } from './expect.js';

type Phase = 'opening' | BatchPhase;
interface Counts { hits: number; yes: number; no: number; empty: number }
interface Site { at: Path; byPhase: Partial<Record<Phase, Counts>> }
const counts = (): Counts => ({ hits: 0, yes: 0, no: 0, empty: 0 });
function add(total: Counts, part: Counts) {
    total.hits += part.hits;
    total.yes += part.yes;
    total.no += part.no;
    total.empty += part.empty;
    return total;
}
const key = (at: Path) => JSON.stringify(at);
const predicate = (at: Path) => ['requires', 'when', 'test'].includes(at.at(-1)!);

export class Coverage {
    private sites = new Map<string, Site>();
    // One sequential execution at a time. Only touched sites need pending counts.
    private pending = new Map<Site, Counts>();
    private entry(at: Path) {
        const id = key(at);
        if (!this.sites.has(id)) {this.sites.set(id, { at, byPhase: {} });}
        return this.sites.get(id)!;
    }
    private current(site: Site) {
        if (!this.pending.has(site)) {this.pending.set(site, counts());}
        return this.pending.get(site)!;
    }
    declare(expr: Expression, at: Path) {
        if (at.at(-2) !== 'args') {this.entry(at);}
        if (expr.op === 'if' || expr.op === 'and' || expr.op === 'or') {
            expr.args!.forEach((_, i) => this.entry([...at, 'args', String(i)]));
        }
    }
    hit(at: Path, value: Json | undefined) {
        const site = this.sites.get(key(at));
        if (!site) {return;}
        const batch = this.current(site);
        batch.hits++;
        if (predicate(at)) {batch[value === true ? 'yes' : 'no']++;}
    }
    decision(at: Path, i: number, truth: boolean) {
        this.current(this.entry([...at, 'args', String(i)]))[truth ? 'yes' : 'no']++;
    }
    empty(origin: Path) {
        for (const name of ['when', 'value', 'test']) {
            const site = this.sites.get(key([...origin, name]));
            if (site) {this.current(site).empty++;}
        }
    }
    finish(phase: Phase) {
        for (const [site, batch] of this.pending) {
            add(site.byPhase[phase] ??= counts(), batch);
        }
        this.pending.clear();
    }
    summary() {
        return [...this.sites.values()].map(site => ({ ...site, ...Object.values(site.byPhase).reduce(add, counts()) }));
    }
}

function sample(value: Json | undefined) {
    if (value === undefined) {return { missing: true };}
    if (Array.isArray(value)) {return { type: 'array', length: value.length };}
    if (value && typeof value === 'object') {return { type: 'object' };}
    if (typeof value === 'string' && value.length > 160) {return { prefix: value.slice(0, 160), truncated: true };}
    return value;
}

type Event = Record<string, unknown>;
type Sample = { count: number; first: Event; last?: Event };

// Include possible writers before the batch starts: a skipped reward has no write
// from which to recover its condition later. This only selects samples, never reads data.
function focus(compiled: Compiled, expect: Step['expect']) {
    const paths: Path[] = [];
    const operations = new Set<number>(), rules = new Set<string>();
    function collect(item: Assertion) {
        if ('exists' in item) {paths.push(item.path); return;}
        const path = item.get ?? item.before;
        if (Array.isArray(path)) {paths.push(path);}
        item.args?.forEach(collect);
    }
    if ('success' in expect) {expect.success.forEach(collect);}
    else {
        for (const reason of expect.reject) {
            if (typeof reason.operation === 'number') {operations.add(reason.operation);}
            if (typeof reason.action === 'string') {rules.add(reason.action);}
            if (reason.rule) {rules.add(reason.rule);}
            if (Array.isArray(reason.path)) {paths.push(reason.path);}
        }
    }
    const relevant = (pattern: Pattern) => paths.some(path => intersects(pattern, path));
    const origins: Path[] = [];
    for (const action of compiled.actions.values()) {
        if (rules.has(action.id) || action.writes.some(relevant)) {origins.push(action.origin);}
    }
    for (const trigger of compiled.plan.triggers) {
        if (rules.has(trigger.item.id) || trigger.writes.some(relevant)) {origins.push(trigger.origin);}
    }
    for (const node of compiled.plan.computations) {
        if (relevant(node.path) || 'id' in node.item && rules.has(node.item.id)) {origins.push(node.origin);}
    }
    for (const node of compiled.plan.constraints) {
        if (rules.has(node.item.id)) {origins.push(node.origin);}
    }
    return { relevant, operations, origins };
}

// Check actual reads, including those outside the returned sample or trace page.
// False, zero and null are values; an unvisited branch needs no preparation.
export function missingPreparation(at: Path, member: Path | undefined, from: Parameters<TrialObserver['read']>[2],
    path: Path, value: Json | undefined, position: { phase?: string; operation?: number; round?: number }): Diagnostic | undefined {
    if (from === 'prepared' && value === undefined) {
        return { code: 'prepared-missing', path, expressionPath: at, member, ...position };
    }
}

/** Only the current batch owns samples. Aggregate counts never depend on the sample limit. */
export class Observations implements TrialObserver {
    missingPreparation?: Diagnostic;
    private position: { phase?: string; operation?: number; round?: number } = {};
    private groups = new Map<string, { priority: number; sample: Sample }>();
    private count = 0;
    private omitted = 0;
    constructor(private coverage: Coverage, private limit: number, private target?: ReturnType<typeof focus>) {}

    static forStep(coverage: Coverage, limit: number, compiled: Compiled, step: Step) {
        return new Observations(coverage, limit, focus(compiled, step.expect));
    }

    point(phase: string, operation?: number, round?: number) {this.position = { phase, operation, round };}
    bind(at: Path, member: Path, action: string, targets: Map<string, Binding>) {
        this.note('action', at, member, { action, targets: Object.fromEntries([...targets].map(([id, t]) => [id, t.path])) });
    }
    private priority(kind: string, at: Path | undefined, member: Path | undefined, detail: Event) {
        const target = this.target;
        if (kind === 'read' && detail.from === 'prepared' && (detail.value as Event)?.missing) {return 6;}
        if (kind === 'write' && Array.isArray(detail.path) && target?.relevant(detail.path)) {return 5;}
        if (detail.passed === false && at && ['requires', 'test'].includes(at.at(-1)!)) {return 5;}
        const related = at && target?.origins.some(origin => contains(origin, at));
        if (related && (!member?.length || target?.relevant(member))) {return 4;}
        if (related || this.position.operation !== undefined && target?.operations.has(this.position.operation)) {return 3;}
        if (kind === 'action' || detail.passed !== undefined || kind === 'branch') {return 2;}
        return kind === 'write' && detail.changed ? 1 : 0;
    }
    private admit(priority: number) {
        if (this.groups.size < this.limit) {return true;}
        let victim: string | undefined, lowest = priority;
        for (const [id, group] of this.groups) {
            if (group.priority < lowest) {victim = id; lowest = group.priority;}
            if (!lowest) {break;}
        }
        if (!victim) {return false;}
        this.omitted += this.groups.get(victim)!.sample.count;
        this.groups.delete(victim);
        return true;
    }
    private note(kind: string, at: Path | undefined, member: Path | undefined, detail: Event) {
        if (!this.limit) {return;}
        const id = JSON.stringify([kind, at, member, detail.path, detail.index, this.position.operation, this.position.phase]);
        const group = this.groups.get(id);
        const order = ++this.count;
        const priority = this.priority(kind, at, member, detail);
        if (!group && !this.admit(priority)) {this.omitted++; return;}
        const event = { order, kind, at, member, ...this.position, ...detail };
        if (group) {
            group.priority = Math.max(group.priority, priority);
            group.sample.count++; group.sample.last = event;
        } else {this.groups.set(id, { priority, sample: { count: 1, first: event } });}
    }
    read(at: Path, member: Path | undefined, from: Parameters<TrialObserver['read']>[2], path: Path, value: Json | undefined) {
        this.missingPreparation ??= missingPreparation(at, member, from, path, value, this.position);
        this.note('read', at, member, { from, path, value: sample(value) });
    }
    value(at: Path, member: Path | undefined, value: Json | undefined, expression: Expression) {
        this.coverage.hit(at, value);
        if (expression.op || expression.call || expression.during || predicate(at) || Object.hasOwn(expression, 'literal')) {
            this.note('evaluate', at, member, { op: expression.op, call: expression.call, during: expression.during,
                value: sample(value), ...(predicate(at) ? { passed: value === true } : {}) });
        }
    }
    branch(at: Path, member: Path | undefined, index: number, taken: boolean) {
        this.coverage.decision(at, index, taken);
        this.note('branch', at, member, { index, truth: taken });
    }
    write(at: Path | undefined, path: Path, prior: Json | undefined, next: Json | undefined, source: Source, operation?: number) {
        this.note('write', at, undefined, { path, source: source.kind, id: source.id, before: sample(prior), after: sample(next),
            changed: !equal(prior, next), ...(operation === undefined ? {} : { operation }) });
    }
    empty(at: Path) {this.coverage.empty(at);}
    report(phase: Phase) {
        this.coverage.finish(phase);
        return { count: this.count, omitted: this.omitted, samples: [...this.groups.values()].map(g => g.sample) };
    }
}
