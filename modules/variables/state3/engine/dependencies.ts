import type { Computation, Path, Pattern, Plan } from '../types.js';
import { reject } from './diagnostics.js';
import { intersects, patterns } from '../definition/references.js';

export const label = (entry: Computation) => 'id' in entry.item ? entry.item.id : entry.origin.join('/');
const same = (a: Pattern, b: Pattern) => a.every((part, i) => i >= b.length || (typeof part === 'string'
    ? part === b[i] : typeof b[i] !== 'string' && Boolean(b[i].index) === Boolean(part.index)));

export function checkWriters(a: Computation, b: Computation, path: Pattern) {
    const other = a.init ? b : a;
    if (a.init !== b.init && a.path.length === b.path.length && 'kind' in other.item && other.item.kind === 'correct') {return;}
    reject('rule-write-conflict', { path, rules: [label(a), label(b)] });
}

/** Only unconditional edges belong in this graph. Keys and missing-only seeds are bound per run. */
export function checkDependencies(plan: Plan) {
    const pending = new Set<Computation>(), done = new Set<Computation>();
    function visit(node: Computation) {
        if (done.has(node) || node.init || node.scope !== plan.root) {return;}
        if (pending.has(node)) {reject('dependency-cycle', { rules: [...pending].map(label) });}
        pending.add(node);
        for (const ref of node.sources) {
            if (!Array.isArray(ref) && typeof ref.of === 'object') {continue;}
            const [path] = patterns({ scope: node.scope, plan }, ref);
            for (const writer of plan.computations) {
                if (!same(path, writer.path)) {continue;}
                if (writer === node && 'kind' in node.item && node.item.kind === 'correct') {
                    if (path.length !== node.path.length) {reject('correction-self-read', { rule: label(node), path });}
                } else {visit(writer);}
            }
        }
        pending.delete(node);
        done.add(node);
    }
    for (const [index, node] of plan.computations.entries()) {
        for (const other of plan.computations.slice(0, index)) {
            if (intersects(node.path, other.path)) {checkWriters(node, other, node.path);}
        }
        for (const scope of plan.scopes) {
            if (scope.body && scope.parent && node.path.length <= scope.pattern.length && intersects(node.path, scope.pattern)) {
                reject('scope-structure', { rule: label(node), path: node.path });
            }
        }
        visit(node);
    }
}

// A single path index per candidate. Looking up a member visits its ancestors and
// descendants, never every other member. An aggregate read deliberately visits all.
export class PathIndex<T> {
    private children = new Map<string, PathIndex<T>>();
    private items = new Set<T>();

    add(path: Path, item: T) {
        let node: PathIndex<T> = this;
        for (const key of path) {
            let next = node.children.get(key);
            if (!next) {next = new PathIndex<T>(); node.children.set(key, next);}
            node = next;
        }
        node.items.add(item);
    }

    remove(path: Path, item: T, offset = 0): void {
        if (offset === path.length) {this.items.delete(item); return;}
        const next = this.children.get(path[offset]);
        next?.remove(path, item, offset + 1);
        if (next && !next.children.size && !next.items.size) {this.children.delete(path[offset]);}
    }

    *overlap(path: Path, offset = 0, descendants = true): Generator<T> {
        yield* this.items;
        if (offset === path.length) {
            if (!descendants) {return;}
            for (const child of this.children.values()) {yield* child.overlap(path, offset);}
        } else {
            const child = this.children.get(path[offset]);
            if (child) {yield* child.overlap(path, offset + 1, descendants);}
        }
    }
}
