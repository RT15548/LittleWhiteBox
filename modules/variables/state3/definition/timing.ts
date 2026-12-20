import type { CompiledAction, Json, Pattern, Plan } from '../types.js';
import { equal } from '../engine/data.js';
import { MAX_ALTERNATIVES, type Change } from './local-state.js';
import { covers, intersects } from './references.js';
import { allowsStage } from './stages.js';
import { position, replace } from './structure.js';
import { constant, deferred, project, type Fact } from './value-facts.js';

// Reads are the ones actually reached in this window, including selector
// keys and excluding before. No declared but skipped branch is an edge.
export interface Dependency { path: Pattern; reads: Pattern[]; window: boolean }
export interface Turn {
    reads: Pattern[];
    writes: { path: Pattern; fixed?: Json }[];
    changed: Pattern[];
}

export function changesAt(previous: Fact, next: Fact, edits: Change[]) {
    const changed: Pattern[] = [];
    for (const { path, remove } of edits) {
        const was = constant(project(previous, path));
        if (was !== undefined && equal(was, constant(project(next, path)))) {continue;}
        changed.push(path);
        const parent = path.slice(0, -1);
        if (!project(previous, parent).some(item => item.kind === 'array')) {continue;}
        const size = [...parent, 'length'];
        const n = constant(project(previous, size));
        if (remove) {changed.push(parent);}
        else if (n === undefined || n !== constant(project(next, size))) {changed.push(size);}
    }
    return changed;
}

// A finite reachability query on observed edges. Each output joins the
// frontier once. Never evaluate an expression or run another trigger here.
export function affected(inputs: Pattern[], edges: Dependency[], window = false) {
    const result = new Set(inputs);
    const pending = new Set(edges);
    function add(edge: Dependency) {
        pending.delete(edge);
        result.add(edge.path);
    }
    for (const edge of pending) {if (window && edge.window) {add(edge);}}
    for (const path of result) {
        for (const edge of pending) {
            if (edge.reads.some(read => intersects(read, path))) {add(edge);}
        }
    }
    return [...result];
}

export function afterRound(values: Fact, turns: Turn[], computations: Dependency[]) {
    const later: Pattern[] = [], uncertain: Pattern[] = [], edges: Dependency[] = [];
    for (let i = turns.length - 1; i >= 0; i--) {
        const { reads, writes, changed } = turns[i];
        later.push(...changed);
        const revisit = reads.some(read => later.some(path => intersects(path, read)));
        for (const { path, fixed } of writes) {
            if (fixed !== undefined && equal(fixed, constant(project(values, path)))) {continue;}
            edges.push({ reads, path, window: false });
            if (revisit) {uncertain.push(path);}
            const parent = path.slice(0, -1);
            if (project(values, parent).some(v => position(v, path.at(-1)!) === 'can-append')) {
                const length = [...parent, 'length'];
                edges.push({ reads, path: length, window: false });
                if (revisit) {uncertain.push(length);}
            }
        }
    }
    return expire(values, uncertain, edges.concat(computations));
}

export function expire(values: Fact, paths: Pattern[], dependencies: Dependency[]) {
    if (!paths.length) {return values;}
    for (const path of affected(paths, dependencies)) {values = replace(values, path, deferred);}
    return values;
}

// Publish whole alternatives, never independent per-field unions. Only
// pre-batch exits enter this boundary; readers cannot feed it recursively.
export function actionBoundary(plan: Plan) {
    type Index = Map<Pattern[number], { values: Fact; path: Pattern }[]>;
    const exits = new Map(plan.updates.map(stage => [stage, new Map() as Index]));
    const shared = [...plan.computations, ...plan.triggers].flatMap(node => node.reads);
    return {
        publish(action: CompiledAction, values: Fact, changed: Pattern[]) {
            for (const [stage, entries] of exits) {
                if (!allowsStage(plan, action, stage)) {continue;}
                for (const path of changed) {
                    if (!entries.has(path[0])) {entries.set(path[0], []);}
                    entries.get(path[0])!.push({ path, values });
                }
            }
        },
        enter(action: CompiledAction, first: Fact) {
            const alternatives = new Set(first);
            const changes = new Set<Pattern>();
            // An observation made after an effect group cannot establish
            // an entry dependency on a slot that the group itself replaces.
            const reads = action.reads.concat(shared.filter(read => !action.writes.some(path => covers(path, read))));
            for (const [stage, entries] of exits) {
                if (!allowsStage(plan, action, stage)) {continue;}
                for (const read of reads) {
                    for (const { values, path } of entries.get(read[0]) ?? []) {
                        if (!intersects(path, read)) {continue;}
                        changes.add(path);
                        for (const value of values) {alternatives.add(value);}
                    }
                }
            }
            // Keep the independently valid batch start. On overflow discard
            // only the affected guarantees, not the first N writers by order.
            if (alternatives.size > MAX_ALTERNATIVES && changes.size) {
                return first.concat(expire(first, [...changes], []));
            }
            return [...alternatives];
        },
    };
}
