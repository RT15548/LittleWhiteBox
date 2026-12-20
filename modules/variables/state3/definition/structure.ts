import type { Json, Path, Pattern } from '../types.js';
import { constant, literal, missing, present, project, unknown, type Alternative, type Fact } from './value-facts.js';

type Part = Pattern[number];
interface Mutation { at: Path; remove?: boolean; create?: Pattern; conditional?: boolean }
const index = (key: Part) => typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key) ? Number(key) : undefined;

export function bounds(item: Alternative) {
    const sizes = project([item], ['length']);
    return {
        min: Math.min(...sizes.map(s => typeof s.value === 'number' ? s.value : s.minimum ?? 0)),
        max: Math.max(...sizes.map(s => typeof s.value === 'number' ? s.value : s.maximum ?? Infinity)),
    };
}

export function position(item: Alternative, key: Part) {
    if (item.kind !== 'array' || typeof key !== 'string') {return;}
    const i = index(key), { min, max } = bounds(item);
    if (i === undefined || i > max) {return 'gap';}
    return i < min ? 'overwrite' : 'can-append';
}

// Relocate a materialized subtree, including independently written leaves.
// Its owner does not change when a lower array index disappears.
function relocate(fact: Fact, path: Pattern): Fact {
    return fact.map(item => {
        const entries = item.entries && new Map<Part, Fact>();
        for (const [part, child] of item.entries ?? []) {
            entries!.set(part, relocate(child, item.kind === 'array' && part === 'length' ? path : [...path, part]));
        }
        return { ...item, sourcePath: path, entries };
    });
}

// A sequence edit is a projection from the old positions to the new ones.
// Keep the prefix and the sources of moved children. Only the length belongs
// to the append/removal, never to an equal-length replacement.
function resize(item: Alternative, entries: Map<Part, Fact>, key: Part, change: Mutation, path: Pattern) {
    const { min, max } = bounds(item);
    const position = index(key);
    let lower = min, upper = max;
    if (change.remove) {
        // Unread tuple elements still belong to their original positions.
        // Move their projection together with any already materialized slots.
        const original = item.child;
        if (original) {
            item.child = part => {
                const i = index(part);
                if (i === undefined || position !== undefined && i < position) {return original(part);}
                const shifted = original(String(i + 1));
                return position === undefined ? original(part).concat(shifted) : shifted;
            };
        }
        lower = Math.max(0, min - 1, position ?? 0);
        upper = Math.max(0, max - 1);
        const moved = [...entries].filter(([part]) => (index(part) ?? -1) >= (position ?? 0));
        for (const [part] of moved) {entries.delete(part);}
        for (const [part, child] of moved) {
            const i = index(part);
            if (i === undefined) {continue;}
            if (position === undefined) {entries.set(part, unknown); continue;}
            if (i > position) {
                const to = String(i - 1);
                entries.set(to, relocate(child, [...path, to]));
            }
        }
    } else if (change.create) {
        lower++; upper++;
    } else if (position !== undefined) {
        lower = Math.max(min, position + 1);
        upper = Math.max(max, position + 1);
    }
    if (lower === min && upper === max) {return;}
    const size: Fact = lower === upper ? literal(lower) : [{ kind: 'integer', minimum: lower, maximum: upper }];
    const next = size.map(value => ({ ...value, origin: change.at, sourcePath: path }));
    entries.set('length', change.conditional ? project([item], ['length']).concat(next) : next);
}

function materialize(item: Alternative, entries: Map<Part, Fact>): Json | undefined {
    // Reconstruct a literal only if every field is exact. Open objects may
    // contain other keys, even if every known field is currently constant.
    if (item.value === undefined) {return;}
    const fields: [string, Json][] = [];
    for (const [key, child] of entries) {
        if (typeof key !== 'string') {return;}
        if (item.kind === 'array' && key === 'length' || child.every(v => v.kind === 'missing')) {continue;}
        const value = constant(child);
        if (value === undefined) {return;}
        fields.push([key, value]);
    }
    if (item.kind === 'object') {return Object.fromEntries(fields);}
    return fields.sort(([a], [b]) => Number(a) - Number(b)).map(([, value]) => value);
}

// Copy only the ancestors of a changed slot. A parent write returns the new
// subtree outright; no read can reach the previous payload through a fallback.
export function replace(fact: Fact, path: Pattern, replacement: Fact, change?: Mutation, prefix: Pattern = []): Fact {
    if (!path.length) {return change?.conditional ? fact.concat(replacement) : replacement;}
    const [key, ...rest] = path;
    return fact.flatMap((item): Fact => {
        if (item.kind === 'missing' && change?.create && !rest.length) {
            const kind = change.create.at(-1);
            item = literal(typeof kind === 'object' && kind.index ? [] : {})[0];
        }
        if (item.kind !== 'object' && item.kind !== 'array' && item.kind !== 'unknown') {return [];}
        if (change?.remove && !rest.length && item.kind === 'array') {item = { ...item };}
        const entries = new Map(item.entries);
        if (item.value !== undefined) {
            if (item.kind === 'array') {entries.set('length', project([item], ['length']));}
            for (const part of item.fields ?? []) {
                if (!entries.has(part)) {entries.set(part, project([item], [part]));}
            }
        }
        const next = replace(project([item], [key]), rest, replacement, change, [...prefix, key]);
        if (!next.length && !change) {return [];}
        const array = item.kind === 'array';
        if (!rest.length && change && array) {resize(item, entries, key, change, prefix);}
        if (rest.length || !change?.remove) {entries.set(key, next);}
        else if (!array) {entries.set(key, missing);}
        const fields = new Set(item.fields);
        if (array && change?.remove && !rest.length) {fields.clear();}
        for (const [part, child] of entries) {
            if (typeof part !== 'string' || array && part === 'length') {continue;}
            if (!present(child).length) {fields.delete(part);}
            else {fields.add(part);}
        }
        const value = materialize(item, entries);
        return [{ ...item, value, entries, fields: [...fields], child: item.value !== undefined ? () => missing : item.child }];
    });
}
