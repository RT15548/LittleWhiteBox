import { clone, getAt, overlaps } from '../engine/data.js';
import type { Diagnostic, Json, Path, TrialObserver } from '../types.js';
import { missingPreparation } from './observations.js';

export interface TraceOptions { operation?: number; path?: Path; offset?: number; details?: boolean }

// Observe the real batch in order. Never settle a prefix: that would run
// calculate, batch triggers and final validation before the next operation.
export function replayTrace({ operation, path, offset = 0, details }: TraceOptions) {
    const events: Record<string, unknown>[] = [];
    let gap: Diagnostic | undefined;
    let phase = '', index: number | undefined, count = 0;
    const selected = (key: Path) => !path || overlaps(path, key);
    function value(item?: Json) {
        if (item === undefined) {return { missing: true };}
        if (details) {return clone(item);}
        if (Array.isArray(item)) {return { length: item.length };}
        if (item && typeof item === 'object') {return { keys: Object.keys(item).slice(0, 12) };}
        if (typeof item === 'string' && item.length > 160) {return { prefix: item.slice(0, 160), truncated: true };}
        return item;
    }
    function note(kind: string, data: () => object) {
        if (operation !== undefined && index !== operation) {return;}
        const order = count++;
        if (order >= offset && events.length < 64) {events.push({ order, phase, operation: index, kind, ...data() });}
    }
    function readValue(key: Path, item?: Json) {
        if (path && path.length > key.length) {
            return { observed: path, value: value(getAt(item, path.slice(key.length))) };
        }
        return { value: value(item) };
    }
    const watch: TrialObserver = {
        point(name, current) {phase = name; index = current;},
        bind(at, member, action, targets) {
            note('action', () => ({ at, member, action, targets: Object.fromEntries([...targets].map(([role, binding]) => [role, binding.path])) }));
        },
        condition(_index, state, params) {
            note('condition', () => ({ params: value(params), ...(path ? { path, current: value(getAt(state, path)) } : {}) }));
        },
        write(at, key, prior, next, source) {
            if (!selected(key)) {return;}
            const subpath = path?.slice(key.length) ?? [];
            note('write', () => ({ at, source, path: key, observed: subpath.length ? path : key,
                before: value(getAt(prior, subpath)), after: value(getAt(next, subpath)) }));
        },
        read(at, member, from, key, item) {
            gap ??= missingPreparation(at, member, from, key, item, { phase, operation: index });
            if (selected(key)) {note('read', () => ({ at, member, from, path: key, ...readValue(key, item) }));}
        },
        call(at, id, args, reads, omitted, result) {
            note('call', () => {
                // A function reads one immutable pair of states. Preserve read
                // order without cloning the same subtree on every loop iteration.
                const seen = new Map<string, number>();
                return { at, id, args: value(args), result: value(result), omitted,
                    reads: reads.filter(read => selected(read.path)).map(({ before, path: key, value: item }, i) => {
                        const address = JSON.stringify([before, key]);
                        const repeat = seen.get(address);
                        if (repeat !== undefined) {return { repeat };}
                        seen.set(address, i);
                        return { before, path: key, ...readValue(key, item) };
                    }) };
            });
        },
        value(at, member, item, expr) {
            if (expr.op || at.at(-1) === 'requires') {note('value', () => ({ at, member, op: expr.op, value: value(item) }));}
        },
        branch(at, member, child, taken) {note('branch', () => ({ at, member, child, taken }));},
        empty(at) {note('empty', () => ({ at }));},
    };
    return { watch, get missingPreparation() {return gap;},
        report: () => ({ count, offset, events, next: count > offset + events.length ? offset + events.length : undefined }) };
}
