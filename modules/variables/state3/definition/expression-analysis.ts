import type { Expression, Json, Path } from '../types.js';
import type { Report } from './findings.js';
import { equal } from '../engine/data.js';
import { operation } from './operators.js';
import { isCollectionIndex } from './scopes.js';
import { allows, compatible, constant, deferred, kinds, known, literal, numeric, overlaps, project, sources, unknown, type Alternative, type Fact, type Kind } from './value-facts.js';
import { join, MAX_ALTERNATIVES, refine, type LocalState, type Slot } from './local-state.js';

export interface Reading { fact: Fact; slot?: Slot }
export interface Analysis {
    state: LocalState;
    read: (expr: Expression, at: Path, context: Analysis, length?: boolean) => Reading;
    report: Report;
    emptyParameters?: boolean;
}
interface Outcome extends Reading {
    state: LocalState;
    origin?: Path;
    compare?: { slot: Slot; value: Json; equality: boolean }[];
}

const truth = (v: Alternative): boolean | undefined => {
    if (v.value !== undefined) {return !!v.value;}
    if (v.truthy !== undefined) {return v.truthy;}
    if (v.kind === 'missing' || v.kind === 'null') {return false;}
    if (v.kind === 'object' || v.kind === 'array' || numeric(v.kind) && !allows(v, 0) ||
        v.kind === 'string' && !allows(v, '')) {return true;}
};
const argument = (at: Path, i: number) => [...at, 'args', String(i)];

function matches(value: Json, equality: boolean) {
    const [exact] = literal(value);
    return (fact: Fact): Fact => equality
        ? fact.filter(item => overlaps(item, exact)).map(item => ({ ...item, ...exact }))
        : fact.filter(item => !equal(item.value, value)).map(item =>
            item.kind === 'boolean' && typeof value === 'boolean' ? { ...item, value: !value } :
                { ...item, except: [...item.except ?? [], value] });
}

// Partition the values already read. The successful edge of requires/when
// admits only true; lazy operators use truthiness, including missing and 0.
export function decide(expr: Expression, at: Path, ctx: Analysis, strict = false) {
    return partition(evaluate(expr, at, ctx), at, strict);
}

function partition(results: Outcome[], at: Path, strict: boolean) {
    const yes: LocalState[] = [], no: LocalState[] = [], later: LocalState[] = [];
    for (const result of results) {
        if (result.fact.some(v => v.deferred)) {later.push(result.state);}
        const select = (wanted: boolean) => (fact: Fact): Fact => {
            fact = fact.filter(v => !v.deferred);
            if (strict) {return matches(true, wanted)(fact);}
            return fact.filter(v => truth(v) !== !wanted).map(v => {
                if (v.kind === 'boolean') {return { ...v, value: wanted };}
                if (!wanted && numeric(v.kind)) {return { ...v, value: 0 };}
                if (!wanted && v.kind === 'string') {return { ...v, value: '' };}
                return { ...v, truthy: wanted };
            });
        };
        const positive = select(true)(result.fact).length > 0;
        const negative = select(false)(result.fact).length > 0;
        function edge(wanted: boolean) {
            let state = result.state;
            if (positive && negative) {
                state = { ...state, conditions: [...state.conditions, { origin: result.origin ?? at, truth: wanted }] };
                if (result.slot) {state = refine(state, result.slot, select(wanted));}
                for (const { slot, value, equality } of result.compare ?? []) {
                    state = refine(state, slot, matches(value, wanted === equality));
                }
            }
            return state;
        }
        if (positive) {yes.push(edge(true));}
        if (negative) {no.push(edge(false));}
    }
    return { yes: join(yes), no: join(no), later: join(later) };
}

const delayed = (states: LocalState[]): Outcome[] => states.map(state => ({ state, fact: deferred }));

function evidence(fact: Fact, expr: Expression, origin: Path, causes = fact) {
    const parameter = expr.param ?? causes.find(v => v.parameter)?.parameter;
    return { origin, ...(expr.op ? { operator: expr.op } : {}),
        ...(parameter ? { parameter } : {}), ...(expr.get ? { get: expr.get } : {}),
        ...(expr.before ? { before: expr.before } : {}), types: kinds(fact),
        sources: sources(causes) };
}

export function requireValue(ctx: Analysis, fact: Fact, expr: Expression, at: Path, expected: Kind[] = []) {
    return check(ctx, fact, expr, at, expected, undefined);
}

function accepted(fact: Fact, expected: Kind[]) {
    return fact.filter(v => v.kind !== 'missing' && (!expected.length || expected.some(k =>
        k === 'integer' && v.value !== undefined ? isCollectionIndex(v.value) : compatible(v.kind, k))));
}

function check(ctx: Analysis, fact: Fact, expr: Expression, at: Path, expected: Kind[],
    parent?: { operator: string; operand: number; types: string[] }) {
    const good = accepted(fact, expected);
    if (good.length < fact.length) {
        const rejected = fact.filter(v => !good.includes(v));
        ctx.report(parent ? 'operand-types' : 'value-type', at, {
            ...parent, finding: good.length ? 'risk' : 'error', expected: expected.length ? expected : ['json'],
            conditions: ctx.state.conditions, evidence: [evidence(fact, expr, parent ? argument(at, parent.operand) : at, rejected)],
        }, rejected);
    }
    return good;
}

export function infer(expr: Expression, at: Path, ctx: Analysis): Fact {
    return evaluate(expr, at, ctx).flatMap(result => result.fact);
}

// Keep a value and the route producing it together up to its consumer.
// A boolean comparison used as data (e.g. in a conversion) must carry the
// same relation as when it is used directly as a condition.
function outcomes(expr: Expression, at: Path, ctx: Analysis): Outcome[] {
    return evaluate(expr, at, ctx).flatMap(result => {
        if (!result.compare?.length) {return [result];}
        const { yes, no, later } = partition([result], at, false);
        return [...yes.map(state => ({ state, fact: literal(true) })),
            ...no.map(state => ({ state, fact: literal(false) })), ...delayed(later)];
    });
}

// A finite read used as a conversion result still identifies the candidate
// that supplied it. A later write can replace either side independently.
export function conversionValues(expr: Expression, at: Path, ctx: Analysis): Outcome[] {
    return outcomes(expr, at, ctx).flatMap(result => {
        const fact = requireValue({ ...ctx, state: result.state }, result.fact, expr, at);
        if (!fact.length) {return [];}
        const { slot } = result;
        if (!slot) {return [{ ...result, fact }];}
        const state = fact.length < result.fact.length ? refine(result.state, slot, f => accepted(f, [])) : result.state;
        if (fact.length === 1 && fact[0].kind === 'boolean' && fact[0].value === undefined) {
            return [false, true].map(value => ({ state: refine(state, slot, matches(value, true)), fact: literal(value) }));
        }
        if (fact.length > 1 && fact.length <= MAX_ALTERNATIVES && fact.every(v => v.value !== undefined)) {
            return fact.map(item => ({ state: refine(state, slot, matches(item.value!, true)), fact: [item] }));
        }
        return [{ state, fact }];
    });
}

interface Inputs { state: LocalState; values: Reading[] }
function operands(args: Expression[], at: Path, ctx: Analysis): Inputs[] {
    let rows: Inputs[] = [{ state: ctx.state, values: [] }];
    for (const [i, expr] of args.entries()) {
        const next = rows.flatMap(row => outcomes(expr, argument(at, i), { ...ctx, state: row.state })
            .map(({ slot, fact, state }) => ({ state, values: [...row.values, { slot, fact }] })));
        // A failed eager child has no result. Inspect its independent siblings,
        // but never feed a made-up value to the parent or its continuation.
        const failed: Reading = { fact: [] };
        rows = next.length ? next : rows.map(row => ({ ...row, values: [...row.values, failed] }));
        if (rows.length > MAX_ALTERNATIVES) {
            const [state] = join(rows.map(row => row.state), 1);
            if (!state) {return [];}
            const values = rows[0].values.map((v, j) => rows.every(r => r.values[j] === v) ? v : { fact: unknown });
            rows = [{ state, values }];
        }
    }
    return rows;
}

function evaluate(expr: Expression, at: Path, ctx: Analysis): Outcome[] {
    const output = (fact: Fact): Outcome[] => fact.length ? [{ state: ctx.state, fact }] : [];
    if (Object.hasOwn(expr, 'literal')) {return output(literal(expr.literal!));}
    const args = expr.args ?? [];
    if (expr.call !== undefined) {
        if (!expr.call) {
            ctx.report('function-missing', [...at, 'call'], { finding: 'error', conditions: ctx.state.conditions });
            return [];
        }
        return operands(args, at, ctx).flatMap(({ values, state }) => {
            const local = { ...ctx, state };
            for (const [i, { fact, slot }] of values.entries()) {
                const good = requireValue(local, fact, args[i], argument(at, i));
                if (!good.length) {return [];}
                if (slot && good.length < fact.length) {local.state = refine(local.state, slot, f => accepted(f, []));}
            }
            local.read(expr, at, local);
            return [{ state: local.state, fact: unknown }];
        });
    }
    if (!expr.op) {return [{ state: ctx.state, ...ctx.read(expr, at, ctx) }];}
    const contract = operation(expr.op)!;
    if (contract.mode === 'branch') {
        const { yes, no, later } = decide(args[0], argument(at, 0), ctx);
        const arm = (states: LocalState[], i: number): Outcome[] => {
            const origin = argument(at, i);
            return states.flatMap(state => evaluate(args[i], origin, { ...ctx, state }))
                .map(result => ({ origin, ...result }));
        };
        return arm(yes, 1).concat(arm(no, 2), delayed(later));
    }
    if (expr.op === 'not') {
        const { yes, no, later } = decide(args[0], argument(at, 0), ctx);
        return [...yes.map(state => ({ state, fact: literal(false) })),
            ...no.map(state => ({ state, fact: literal(true) })), ...delayed(later)];
    }
    if (contract.mode === 'short') {
        const { stop } = contract;
        let active = [ctx.state];
        const stopped: LocalState[] = [], later: LocalState[] = [];
        for (const [i, item] of args.entries()) {
            const edges = active.map(state => decide(item, argument(at, i), { ...ctx, state }));
            stopped.push(...edges.flatMap(edge => stop ? edge.yes : edge.no));
            later.push(...edges.flatMap(edge => edge.later));
            active = join(edges.flatMap(edge => stop ? edge.no : edge.yes));
            if (!active.length) {break;}
        }
        return [...join(stopped).map(state => ({ state, fact: literal(stop) })),
            ...active.map(state => ({ state, fact: literal(!stop) })), ...delayed(join(later))];
    }

    if (expr.op === 'length' && (args[0].get || args[0].before)) {
        const value = ctx.read(args[0], argument(at, 0), ctx, true);
        return eager(expr, at, { ...ctx }, [value], contract);
    }
    return operands(args, at, ctx).flatMap(row => eager(expr, at, { ...ctx, state: row.state }, row.values, contract));
}

type Eager = Extract<ReturnType<typeof operation>, { mode: 'eager' }>;
function eager(expr: Expression, at: Path, ctx: Analysis, children: Reading[], contract: Eager): Outcome[] {
    const args = expr.args!, inputs = children.map(row => row.fact);
    const types = inputs.map(f => kinds(f).map(k => numeric(k) ? 'number' : k).join('/'));
    const valid = inputs.map((values, operand) => {
        const expected: Kind[] = contract.input === 'numbers' ? ['number'] :
            contract.input === 'sequence' && !operand ? ['string', 'array'] : [];
        if (!expected.length) {return values;}
        const good = check(ctx, values, args[operand], at, expected, { operator: expr.op!, operand, types });
        const { slot } = children[operand];
        if (slot && good.length < values.length) {ctx.state = refine(ctx.state, slot, f => accepted(f, expected));}
        return good;
    });
    if (valid.some(xs => !xs.length)) {return [];}
    if (expr.op === 'length' && valid[0].every(v => v.kind === 'array')) {
        const slot = children[0].slot;
        return [{ state: ctx.state, fact: project(valid[0], ['length']),
            slot: slot && { ...slot, path: [...slot.path, 'length'] } }];
    }
    if (expr.op === 'divide') {
        const divisor = valid[1], zero = divisor.filter(v => v.value === 0);
        if (zero.length) {
            valid[1] = matches(0, false)(divisor);
            ctx.report('division-zero', at, { operator: expr.op, operand: 1, finding: valid[1].length ? 'risk' : 'error',
                conditions: ctx.state.conditions, evidence: [evidence(divisor, args[1], argument(at, 1), zero)] }, zero);
            if (!valid[1].length) {return [];}
        }
        if (children[1].slot) {ctx.state = refine(ctx.state, children[1].slot, matches(0, false));}
    }
    // Keep the unobserved continuation separate. It cannot make a comparison
    // overlap a value excluded by every independently known alternative.
    const later = valid.some(fact => fact.some(v => v.deferred));
    if (later) {
        for (const [i, fact] of valid.entries()) {
            valid[i] = fact.filter(v => !v.deferred);
            if (!valid[i].length) {return delayed([ctx.state]);}
        }
    }
    const output = (fact: Fact, compare?: Outcome['compare']): Outcome[] =>
        [{ state: ctx.state, fact: later ? fact.concat(deferred) : fact, compare }];
    if (expr.op === 'eq' || expr.op === 'ne') {
        if (ctx.emptyParameters && args.some(arg => arg.param)) {
            ctx.report('parameter-context', at, { operator: expr.op });
        }
        const overlap = valid[0].some(a => valid[1].some(b => overlaps(a, b)));
        if (!overlap) {return output(literal(expr.op === 'ne'));}
    }
    const constants = valid.map(constant);
    if (constants.every((value): value is Json => value !== undefined) &&
        !(expr.op === 'includes' && typeof constants[1] === 'object')) {
        const value = contract.run(constants, () => {throw new Error('Invalid constant operand');});
        if (typeof value !== 'number' || Number.isFinite(value)) {
            const origins = valid.flat().filter(v => v.sourcePath);
            const result = literal(value);
            if (origins.length === 1 && contract.input === 'numbers') {
                result[0].origin = origins[0].origin;
                result[0].sourcePath = origins[0].sourcePath;
            }
            return output(result);
        }
    }
    if (expr.op === 'eq' || expr.op === 'ne') {
        const compare = children.flatMap(({ slot }, i) => {
            const value = constants[1 - i];
            return slot && value !== undefined ? [{ slot, value, equality: expr.op === 'eq' }] : [];
        });
        return output(known('boolean'), compare);
    }
    return output(contract.result === 'integer' ? [{ kind: 'integer', minimum: 0 }] : known(contract.result));
}
