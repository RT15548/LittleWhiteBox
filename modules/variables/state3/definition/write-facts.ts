import type { Finding, Path, Pattern } from '../types.js';
import { coversConditions, type Report } from './findings.js';
import { containsAddress, type Change, type LocalState } from './local-state.js';
import { compatible, constant, excluded, kinds, numeric, overlaps, present, project, selectShapes, sources, type Alternative, type Fact } from './value-facts.js';

// A constraint is evidence only if every compatible alternative rejects this value.
// A closed object can exclude a supplied key, not an arbitrary temporary path.
function rejection(input: Alternative, target: Fact, nested: boolean): Finding['constraint'] | 'type' {
    if (excluded(target)) {
        if (nested && input.kind !== 'missing') {return { keyword: 'additionalProperties', params: {} };}
        return;
    }
    if (input.kind === 'unknown') {return;}
    const options = target.filter(t => compatible(t.kind, input.kind) &&
        !(t.kind === 'integer' && input.kind === 'number' && input.value !== undefined));
    if (!options.length) {return 'type';}
    const actual = input.value;
    if (input.kind === 'array') {
        const size = constant(project([input], ['length']));
        if (typeof size !== 'number') {return;}
        const limit = Math.min(...options.map(t => t.minItems ?? 0));
        if (size < limit) {return { keyword: 'minItems', params: { limit }, actual: size };}
        const upper = Math.max(...options.map(t => t.maxItems ?? Infinity));
        if (size > upper) {return { keyword: 'maxItems', params: { limit: upper }, actual: size };}
    }
    if (actual === undefined) {return;}
    if (options.some(t => overlaps(t, input))) {return;}
    if (options.every(t => t.value !== undefined)) {
        const allowedValues = options.map(t => t.value);
        return allowedValues.length === 1 ? { keyword: 'const', params: { allowedValue: allowedValues[0] }, actual }
            : { keyword: 'enum', params: { allowedValues }, actual };
    }
    if (typeof actual === 'number') {
        const minimum = Math.min(...options.map(t => t.minimum ?? -Infinity));
        const maximum = Math.max(...options.map(t => t.maximum ?? Infinity));
        if (actual < minimum) {return { keyword: 'minimum', params: { limit: minimum }, actual };}
        if (actual > maximum) {return { keyword: 'maximum', params: { limit: maximum }, actual };}
    }
}

// A state assignment can be repaired later. Only parameter validation is
// a gate: intersect the *whole* converted object with each admissible shape.
// Keep its sibling fields and the branch that produced it together.
interface Rejected {
    at: Path; path: Pattern; input: Alternative; target: Fact;
    reason: NonNullable<ReturnType<typeof rejection>>;
}

function intersect(input: Alternative, option: Alternative): Alternative | undefined {
    if (option.kind === 'unknown') {return input;}
    if (!overlaps(input, option)) {return;}
    if (input.value !== undefined) {return input;}
    if (input.kind === 'unknown' || option.value !== undefined) {
        return { ...option, origin: input.origin, parameter: input.parameter };
    }
    if (!numeric(input.kind)) {return input;}
    const minimum = Math.max(input.minimum ?? -Infinity, option.minimum ?? -Infinity);
    const maximum = Math.min(input.maximum ?? Infinity, option.maximum ?? Infinity);
    if (minimum > maximum) {return;}
    return { ...input, kind: option.kind === 'integer' ? 'integer' : input.kind, minimum, maximum };
}

function validate(value: Fact, target: Fact, path: Pattern, rejected: Rejected[], source?: Path,
    stack: [Alternative, Alternative][] = []): Fact {
    return value.flatMap((input): Fact => {
        // Unchanged subtrees are already the declaration's projection. In
        // particular, do not expand an untouched recursive parameter.
        if (target.includes(input)) {return [input];}
        const at = input.origin ?? source;
        const reason = rejection(input, target, true);
        if (reason) {
            if (at) {rejected.push({ at, path, input, target, reason });}
            return [];
        }
        const options = input.kind === 'unknown' && input.origin ? present(target) : target;
        // A successful child write proves its parent was a container, even
        // if a function supplied it. Siblings can still be absent.
        const containers = input.kind === 'object' || input.kind === 'array' || input.kind === 'unknown' && input.fields;
        const shapes = containers ? selectShapes(options.filter(t => compatible(t.kind, input.kind) &&
            (t.kind === 'object' || t.kind === 'array' || t.kind === 'unknown')),
            key => project([input], [key])) : options;
        const failed: Rejected[] = [];
        const successful: Rejected[] = [];
        const valid = shapes.flatMap((shape): Fact => {
            const narrowed = intersect(input, shape);
            if (!narrowed) {return [];}
            if (!containers || shape.kind === 'unknown' || stack.some(([a, b]) => a === input && b === shape)) {return [narrowed];}
            const fields = new Set<Pattern[number]>([...input.fields ?? [], ...shape.fields ?? []]);
            if (input.kind === 'array' && !input.fields) {fields.add({ scope: 'items', index: true });}
            const children = new Map<Pattern[number], Fact>(), errors: Rejected[] = [];
            let ok = true;
            stack.push([input, shape]);
            for (const field of fields) {
                const child = validate(project([input], [field]), project([shape], [field]), [...path, field], errors, at, stack);
                if (!child.length) {ok = false;}
                children.set(field, child);
            }
            stack.pop();
            if (!ok) {failed.push(...errors); return [];}
            successful.push(...errors);
            if (input.value !== undefined) {return [input];}
            return [{ ...narrowed, entries: children, child: key => project([shape], [key]) }];
        });
        rejected.push(...(valid.length ? successful : failed));
        return valid;
    });
}

export function validateParameters(routes: LocalState[], schema: Fact, declaration: Path, report: Report) {
    const failures: { state: LocalState; issue: Rejected }[] = [];
    const accepted = routes.flatMap(state => {
        const rejected: Rejected[] = [];
        const parameters = validate(state.parameters, schema, [], rejected);
        for (const issue of rejected) {failures.push({ state, issue });}
        return parameters.length ? [{ ...state, parameters }] : [];
    });
    for (const { state, issue: { at, path, reason, input, target } } of failures) {
        const constraint = reason === 'type' ? undefined : reason;
        report(constraint ? 'assignment-constraint' : 'assignment-type', at, {
            ...(constraint ? { constraint } : {}), finding: accepted.length ? 'risk' : 'error',
            path, conditions: state.conditions, expected: kinds(target), types: [input.kind], target: 'parameters',
            declaration: { origin: declaration, path },
            evidence: [{ origin: at, types: [input.kind], ...(input.parameter ? { parameter: input.parameter } : {}), sources: sources([input]) }],
        });
    }
    return accepted;
}

type Issue = { source: Alternative; emit: (report: Report) => void };
export type Pending = Map<Pattern[number], Issue[]>;

// Replace the evidence for the affected subtree, not the list of writes
// that built it. A later repair retires the old conflict automatically.
export function changedFields(pending: Pending, values: Fact, schema: Fact, edits: Change[]) {
    for (const field of new Set(edits.map(edit => edit.path[0]))) {
        const problems: Issue[] = [];
        compare(project(values, [field]), project(schema, [field]), [field], problems, []);
        if (problems.length) {pending.set(field, problems);}
        else {pending.delete(field);}
    }
}

// A projection can materialize the same child more than once. The original
// write and the resolved address (including dynamic tokens) identify it.
function sameSource(a: Alternative, b: Alternative) {
    const x = a.sourcePath, y = b.sourcePath;
    return a.origin === b.origin && x && y && x.length === y.length && containsAddress(x, y) &&
        a.kind === b.kind && a.value === b.value;
}

type Conditions = LocalState['conditions'];
export type Consumed = Map<Path, { source: Alternative; conditions: Conditions }[]>;

export function consumedConflict(pending: Pending, rejected: Fact, consumed: Consumed, conditions: Conditions) {
    let cause: Alternative | undefined;
    for (const item of rejected) {
        if (!item.origin || !item.sourcePath) {continue;}
        const conflict = pending.get(item.sourcePath[0])?.find(p => sameSource(p.source, item));
        if (!conflict) {continue;}
        const reads = consumed.get(item.origin) ?? [];
        const source = reads.find(r => sameSource(r.source, item))?.source ?? conflict.source;
        consumed.set(item.origin, [...reads, { source, conditions }]);
        if (rejected.length === 1) {cause = source;}
    }
    return cause;
}

export function emitConflicts(pending: Pending, report: Report, consumed: Consumed, conditions: Conditions) {
    for (const problems of pending.values()) {
        for (const problem of problems) {
            const reads = consumed.get(problem.source.origin!)?.filter(r => sameSource(r.source, problem.source));
            if (!reads?.length || !coversConditions(reads, conditions)) {problem.emit(report);}
        }
    }
}

function compare(value: Fact, target: Fact, path: Pattern, problems: Issue[], ancestors: Alternative[], conditional = false) {
    if (!target.length || target.some(v => v.kind === 'unknown')) {return;}
    const invalid = value.flatMap(input => {
        const reason = rejection(input, target, true);
        if (!reason) {return [];}
        const size = reason !== 'type' && (reason.keyword === 'minItems' || reason.keyword === 'maxItems');
        const source = size ? project([input], ['length'])[0] : input;
        if (!source?.origin || !source.sourcePath) {return [];}
        return [{ reason, at: source.origin, source }];
    });
    for (const { reason, at, source } of invalid) {
        const constraint = reason === 'type' ? undefined : reason;
        const types = kinds(value);
        problems.push({ source, emit: report => report(constraint ? 'assignment-constraint' : 'assignment-type', at, {
            ...(constraint ? { constraint } : {}), finding: conditional || invalid.length < value.length ? 'risk' : 'conflict',
            path, expected: kinds(target), types, target: 'schema', declaration: { origin: ['schema'], path },
            evidence: [{ origin: at, types, ...(source.parameter ? { parameter: source.parameter } : {}), sources: [at] }],
        }) });
    }
    for (const input of value) {
        if (input.kind !== 'array' && input.kind !== 'object' || !input.entries && !input.sourcePath) {continue;}
        const children = target.filter(v => v.kind === input.kind);
        if (!children.length || input.child && ancestors.some(a => a.child === input.child && a.entries === input.entries)) {continue;}
        const targets = selectShapes(children, key => project([input], [key]));
        const fields = new Set<Pattern[number]>(input.entries?.keys());
        if (input.sourcePath) {
            for (const name of targets.flatMap(t => t.fields ?? []).concat(input.fields ?? [])) {fields.add(name);}
            if (input.kind === 'array' && !input.fields) {fields.add({ scope: 'items', index: true });}
        }
        const partial = conditional || value.some(v => v !== input && v.kind !== 'missing');
        ancestors.push(input);
        for (const field of fields) {
            if (input.kind === 'array' && field === 'length') {continue;}
            compare(project([input], [field]), project(targets, [field]), [...path, field], problems, ancestors, partial);
        }
        if (input.sourcePath && input.additional && targets.every(t => t.additional)) {
            compare(input.additional().map(v => ({ ...v, origin: input.origin, sourcePath: path })),
                targets.flatMap(t => t.additional!()), [...path, { scope: 'keys' }], problems, ancestors, partial);
        }
        ancestors.pop();
    }
}
