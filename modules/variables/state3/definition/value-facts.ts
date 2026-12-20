import type { Json, Path, Pattern, Schema } from '../types.js';
import { equal } from '../engine/data.js';
import { schemaReferences } from './schema-fields.js';

type Node = Record<string, unknown>;
export type Kind = 'number' | 'integer' | 'string' | 'boolean' | 'null' | 'array' | 'object' | 'missing' | 'unknown';
export interface Alternative {
    kind: Kind;
    value?: Json;
    fields?: string[];
    child?: (part: Pattern[number]) => Fact;
    entries?: ReadonlyMap<Pattern[number], Fact>;
    additional?: () => Fact;
    excluded?: string[];
    except?: Json[];
    origin?: Path;
    sourcePath?: Pattern;
    parameter?: Path;
    minimum?: number;
    maximum?: number;
    minItems?: number;
    maxItems?: number;
    truthy?: boolean;
    deferred?: boolean;
}
// A missing alternative is evidence of an omission. Unknown alone is not.
// An empty result belongs to a failed/unreachable expression, never its consumers.
export type Fact = Alternative[];
export const unknown: Fact = [{ kind: 'unknown' }];
// The reader needs a later execution round. Unlike an opaque input, this
// is not evidence that either arm of a subsequent decision is attainable.
export const deferred: Fact = [{ kind: 'unknown', deferred: true }];
export const missing: Fact = [{ kind: 'missing' }];
export const known = (kind: Kind): Fact => [{ kind }];
export const present = (fact: Fact) => fact.filter(v => v.kind !== 'missing');
// An absent ancestor supplies no evidence for or against a descendant name.
export const excluded = (fact: Fact) => fact.some(v => v.excluded) && fact.every(v => v.kind === 'missing');
export const kinds = (fact: Fact) => [...new Set(fact.map(v => v.kind))];
export const sources = (fact: Fact) => [...new Map(fact.flatMap(v => v.origin ? [[JSON.stringify(v.origin), v.origin] as const] : [])).values()];
export const numeric = (kind: Kind) => kind === 'integer' || kind === 'number';
export const compatible = (a: Kind, b: Kind) => a === 'unknown' || b === 'unknown' || a === b || numeric(a) && numeric(b);
export function allows(item: Alternative, value: Json) {
    if (item.value !== undefined) {return equal(item.value, value);}
    if (item.truthy !== undefined && !!value !== item.truthy) {return false;}
    if (item.except?.some(v => equal(v, value))) {return false;}
    if (typeof value === 'number' && (value < (item.minimum ?? -Infinity) || value > (item.maximum ?? Infinity) ||
        item.kind === 'integer' && !Number.isInteger(value))) {return false;}
    return compatible(item.kind, literal(value)[0].kind);
}
export const literal = (value: Json): Fact => [{
    kind: value === null ? 'null' : Array.isArray(value) ? 'array' : Number.isInteger(value) ? 'integer' : typeof value as Kind,
    value, fields: value && typeof value === 'object' ? Object.keys(value) : undefined,
}];
export const constant = (fact: Fact) => fact.length && fact.every(v => equal(v.value, fact[0].value)) ? fact[0].value : undefined;
export const overlaps = (a: Alternative, b: Alternative) => a.value !== undefined ? allows(b, a.value)
    : b.value !== undefined ? allows(a, b.value) : compatible(a.kind, b.kind);

// A literal tag rules out incompatible object alternatives as a whole.
// A field from a discarded alternative cannot then justify a sibling write.
export function selectShapes(options: Fact, read: (field: string) => Fact): Fact {
    if (options.length < 2) {return options;}
    const selected = options.filter(option => (option.fields ?? []).every(field => {
        const declared = project([option], [field]);
        if (!declared.length || declared.some(t => t.value === undefined)) {return true;}
        const value = read(field);
        return !value.length || value.some(v => declared.some(t => overlaps(t, v)));
    }));
    return selected.length ? selected : options;
}

export interface Guard { path: Pattern; narrow: (value: Fact) => Fact }

// Restrict the actual container, not an independent lookup for a leaf. A
// surviving shape carries the narrowed child even when copied as a whole.
function restrict(fact: Fact, { path, narrow }: Guard): Fact {
    if (!path.length) {return narrow(fact);}
    const [key, ...rest] = path;
    return fact.flatMap(item => {
        const values = restrict(project([item], [key]), { path: rest, narrow });
        if (!values.length) {return [];}
        if (item.value !== undefined || item.kind === 'missing') {return [item];}
        const entries = new Map(item.entries);
        entries.set(key, values);
        return [{ ...item, entries }];
    });
}

// A concrete child, a restriction and a changed field all occupy the same
// slot. The declaration supplies only untouched children of an open shape.
function childOf(item: Alternative, part: Pattern[number]): Fact {
    if (item.kind === 'missing') {return [item];}
    const stored = item.entries?.get(part);
    if (stored) {return stored;}
    if (item.deferred) {return deferred;}
    if (item.kind === 'array' && part === 'length') {
        if (Array.isArray(item.value)) {return literal(item.value.length);}
        const minimum = item.minItems ?? 0, maximum = item.maxItems;
        return minimum === maximum ? literal(minimum) : [{ kind: 'integer', minimum, maximum }];
    }
    const size = item.kind === 'array' && item.entries?.get('length');
    if (size && typeof part === 'string' && /^(0|[1-9]\d*)$/.test(part)) {
        const i = Number(part);
        if (size.every(v => i >= (typeof v.value === 'number' ? v.value : v.maximum ?? Infinity))) {return missing;}
        if (size.every(v => i < (typeof v.value === 'number' ? v.value : v.minimum ?? 0))) {
            return present(item.child?.(part) ?? unknown);
        }
    }
    if (item.value !== undefined) {
        if (!item.value || typeof item.value !== 'object') {return missing;}
        const obj = item.value as Record<string, Json>;
        if (typeof part !== 'string') {return Object.values(obj).flatMap(literal);}
        return Object.hasOwn(obj, part) ? literal(obj[part]) : [{ kind: 'missing', excluded: Object.keys(obj) }];
    }
    return item.child?.(part) ?? (item.kind === 'unknown' ? unknown : missing);
}

export function project(fact: Fact, path: Pattern, guards: Guard[] = []): Fact {
    for (const guard of guards) {fact = restrict(fact, guard);}
    for (const part of path) {
        fact = fact.flatMap(item => {
            const children = childOf(item, part);
            if (!item.sourcePath) {return children;}
            const sourcePath = item.kind === 'array' && part === 'length' ? item.sourcePath : [...item.sourcePath, part];
            return children.map(child => child.sourcePath && equal(child.sourcePath, sourcePath) ? child : {
                ...child, origin: item.origin, sourcePath,
                ...(item.parameter && typeof part === 'string' ? { parameter: [...item.parameter, part] } : {}),
            });
        });
    }
    return fact;
}

const object = (value: unknown): value is Node => !!value && typeof value === 'object' && !Array.isArray(value);
const properties = (node: Node) => object(node.properties) ? node.properties : {};
const fieldNames = (nodes: Node[]) => [...new Set(nodes.flatMap(n => Object.keys(properties(n))))];

// A union of literal declarations is one finite domain, not a Cartesian
// expansion of shapes. oneOf admits a value only when exactly one arm does.
function literalDomain(group: unknown[], exclusive: boolean): Node | undefined {
    const entries: { value: Json; count: number }[] = [];
    for (const item of group) {
        if (!object(item) || Object.keys(item).length !== 1) {return;}
        const values = Object.hasOwn(item, 'const') ? [item.const] : item.enum;
        if (!Array.isArray(values)) {return;}
        for (const value of values) {
            const existing = entries.find(e => equal(e.value, value));
            if (existing) {existing.count++;}
            else {entries.push({ value, count: 1 });}
        }
    }
    return { enum: entries.filter(entry => !exclusive || entry.count === 1).map(entry => entry.value) };
}

// Expand only constraints at this depth. A reference and its siblings are
// conjuncts, each with its own additionalProperties, not an object overlay.
export function schemaFacts(schema: Schema): Fact {
    const reference = schemaReferences(schema);
    const cache = new Map<Node, Node[][]>();
    // Repeated projections of a recursive field must share a shape identity.
    const ids = new Map<Node, number>();
    const shapes = new Map<string, Fact>();
    const projections = new Map<string, NonNullable<Alternative['child']>>();
    const identity = (nodes: Node[]) => nodes.map(node => {
        if (!ids.has(node)) {ids.set(node, ids.size);}
        return ids.get(node);
    }).join(',');
    function shape(constraints: unknown[]) {
        const nodes = constraints.filter(object);
        const key = identity(nodes);
        if (!shapes.has(key)) {shapes.set(key, nodes.length ? read({ allOf: nodes }) : unknown);}
        return shapes.get(key)!;
    }
    function projection(nodes: Node[], kind: Kind) {
        if (kind !== 'array' && kind !== 'object') {return;}
        // Wrapper nodes such as anyOf: [$ref, null] don't change the referenced
        // object's fields. Keep siblings that actually constrain those fields.
        const structural = nodes.filter(n => kind === 'array' ? 'items' in n || 'minItems' in n :
            'properties' in n || 'required' in n || 'additionalProperties' in n || 'patternProperties' in n);
        const key = kind + ':' + identity(structural);
        if (!projections.has(key)) {projections.set(key, part => child(structural, kind === 'array', part));}
        return projections.get(key);
    }
    function choices(node: unknown): Node[][] {
        if (!object(node)) {return node === false ? [] : [[]];}
        const cached = cache.get(node);
        if (cached) {return cached;}
        cache.set(node, [[]]);
        let alternatives = [[node]];
        function intersect(branches: Node[][]) {
            // Keep independent facts when a product of unions is too large.
            if (alternatives.length * branches.length > 128) {return;}
            alternatives = alternatives.flatMap(a => branches.map(b => a.concat(b)));
        }
        const target = reference(node);
        if (target !== undefined) {intersect(choices(target));}
        if (Array.isArray(node.allOf)) {for (const item of node.allOf) {intersect(choices(item));}}
        for (const group of [node.anyOf, node.oneOf]) {
            if (!Array.isArray(group)) {continue;}
            const finite = literalDomain(group, group === node.oneOf);
            intersect(finite ? [[finite]] : group.flatMap(choices));
        }
        cache.set(node, alternatives);
        return alternatives;
    }

    function child(nodes: Node[], array: boolean, part: Pattern[number]): Fact {
        const keys = fieldNames(nodes);
        if (!array && typeof part !== 'string' && keys.length) {
            const named = keys.flatMap(key => present(child(nodes, false, key)));
            if (nodes.some(n => n.additionalProperties === false && !n.patternProperties)) {return named.length ? named : unknown;}
            return named.concat(additional(nodes));
        }
        const schemas: unknown[] = [];
        let optional = typeof part === 'string';
        for (const n of nodes) {
            if (array) {
                if (typeof part === 'string' && !/^(0|[1-9]\d*)$/.test(part)) {return unknown;}
                if (typeof part === 'string' && typeof n.minItems === 'number' && Number(part) < n.minItems) {optional = false;}
                if (Array.isArray(n.items)) {
                    if (typeof part !== 'string') {return unknown;}
                    schemas.push(n.items[Number(part)] ?? n.additionalItems);
                } else {schemas.push(n.items);}
                continue;
            }
            if (Array.isArray(n.required) && n.required.includes(part)) {optional = false;}
            if (typeof part === 'string' && Object.hasOwn(properties(n), part)) {
                schemas.push(properties(n)[part]);
            } else if (!n.patternProperties) {schemas.push(n.additionalProperties);}
        }
        if (schemas.includes(false)) {return [{ kind: 'missing', excluded: keys }];}
        if (!schemas.some(object) && !(typeof part === 'string' && keys.includes(part))) {return unknown;}
        const values = shape(schemas);
        return optional ? values.concat(missing) : values;
    }
    function additional(nodes: Node[]) {
        return shape(nodes.map(n => n.patternProperties ? undefined : n.additionalProperties));
    }

    function read(input: unknown): Fact {
        const values = choices(input).flatMap((nodes): Fact => {
            let domains: Kind[] = ['unknown'];
            let exact: Json[] | undefined;
            let minimum: number | undefined, maximum: number | undefined, minItems = 0, maxItems: number | undefined;
            for (const n of nodes) {
                const types = (Array.isArray(n.type) ? [...n.type] : n.type ? [n.type] : ['unknown']) as Kind[];
                if (n.nullable === true && !types.includes('null')) {types.push('null');}
                domains = domains.flatMap(a => types.filter(b => compatible(a, b)).map(b =>
                    b === 'unknown' || a === 'integer' ? a : b));
                const choices = Object.hasOwn(n, 'const') ? [n.const] : n.enum;
                if (Array.isArray(choices)) {
                    exact = exact ? exact.filter(a => choices.some(b => equal(a, b))) : choices;
                }
                if (typeof n.minimum === 'number') {minimum = Math.max(minimum ?? n.minimum, n.minimum);}
                if (typeof n.maximum === 'number') {maximum = Math.min(maximum ?? n.maximum, n.maximum);}
                if (typeof n.minItems === 'number') {minItems = Math.max(minItems, n.minItems);}
                if (typeof n.maxItems === 'number') {maxItems = Math.min(maxItems ?? n.maxItems, n.maxItems);}
            }
            if (exact) {return exact.filter(v => domains.some(kind => allows({ kind, minimum, maximum }, v))).flatMap(literal);}
            return domains.map(kind => ({
                kind, ...(kind === 'null' ? { value: null } : {}),
                ...(numeric(kind) ? { minimum, maximum } : {}),
                ...(kind === 'array' ? { minItems, maxItems } : {}),
                fields: kind === 'object' ? fieldNames(nodes) : undefined,
                additional: kind === 'object' && nodes.some(n => object(n.additionalProperties)) &&
                    !nodes.some(n => n.additionalProperties === false || n.patternProperties) ? () => additional(nodes) : undefined,
                child: projection(nodes, kind),
            }));
        });
        return values;
    }
    return read(schema);
}
