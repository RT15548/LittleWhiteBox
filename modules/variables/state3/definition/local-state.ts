import type { Field, Finding, Path, Pattern } from '../types.js';
import { equal } from '../engine/data.js';
import { replace } from './structure.js';
import { missing, project, unknown, type Alternative, type Fact, type Guard } from './value-facts.js';

// A successful create introduces a distinct member even when its key is
// dynamic (including an append). Identity lives only for this analysis route.
export interface Member { pattern: Pattern; path: Pattern }
export interface Address { path: Pattern; subject?: string; member?: Member }
export interface Change extends Address { fact: Fact; at: Path; create?: Member; remove?: boolean; conditional?: boolean }
export const same = (a: Pattern, b: Pattern) => equal(a, b);
export const parent = (a: Pattern, b: Pattern) => a.length <= b.length && same(a, b.slice(0, a.length));
// Resolved wildcards are identity tokens. Two tokens can have the same
// schema description without naming the same live member.
export const containsAddress = (a: Pattern, b: Pattern) => a.every((p, i) => p === b[i]);
export function bind(path: Pattern, member?: Member, subject?: string): Address {
    return member && parent(member.pattern, path) && !subject
        ? { path: [...member.path, ...path.slice(member.pattern.length)], member }
        : { path, subject };
}

export const subject = (field: Field) => Array.isArray(field) ? undefined :
    typeof field.of === 'string' ? field.of === 'self' ? undefined : field.of : JSON.stringify(field.of);

// Each alternative owns the current structure. Branches share untouched subtrees.
export interface Slot extends Address { space: 'get' | 'before' | 'param' | 'prepared' }
interface Restriction extends Guard { slot: Slot }
export interface LocalState {
    values: Fact;
    before: Fact;
    parameters: Fact;
    restrictions: Restriction[];
    conditions: NonNullable<Finding['conditions']>;
}

export function start(values: Fact, parameters: Fact = missing): LocalState {
    return { values, before: values, parameters, restrictions: [], conditions: [] };
}

export function refine(state: LocalState, slot: Slot, narrow: Guard['narrow']): LocalState {
    if (slot.space === 'param') {
        return { ...state, parameters: project(state.parameters, [], [{ path: slot.path, narrow }]) };
    }
    return { ...state, restrictions: [...state.restrictions, { slot, path: slot.path, narrow }] };
}

// At the expansion limit retain identical subtrees; differing observations
// become unknown, never the first arm or the original declaration.
function commonValues(facts: Fact[]): Fact {
    const [first] = facts;
    if (facts.every(f => f === first || f.length === first.length && f.every((v, i) => v === first[i]))) {return first;}
    if (facts.some(f => f.length !== 1 || f[0].kind !== 'object')) {return unknown;}
    const shared: Alternative = { kind: 'object', fields: first[0].fields?.filter(key =>
        facts.every(f => f[0].fields?.includes(key))), child: key => commonValues(facts.map(f => project(f, [key]))) };
    return [shared];
}

// Expressions branch on the same immutable snapshot. Keep the disjunction,
// not a product of per-field unions. Bound nested chains of short circuits:
// retain the common prefix and forget only the diverging observations.
export const MAX_ALTERNATIVES = 64;
export function join(paths: LocalState[], limit = MAX_ALTERNATIVES): LocalState[] {
    const live = [...new Set(paths)].filter(state => state.parameters.length);
    if (live.length <= limit) {return live;}
    const first = live[0];
    const conditions = first.conditions.filter((condition, i) => live.every(s => s.conditions[i] === condition));
    const restrictions = first.restrictions.filter((r, i) => live.every(s => s.restrictions[i] === r));
    const common = restrictions.length;
    for (const state of live) {
        for (const { slot, path } of state.restrictions.slice(common)) {
            if (restrictions.slice(common).some(r => r.slot.space === slot.space && r.path.length === path.length && containsAddress(r.path, path))) {continue;}
            restrictions.push({ slot, path, narrow: () => unknown });
        }
    }
    return [{ ...first, conditions, restrictions, parameters: commonValues(live.map(s => s.parameters)) }];
}

export function transfer(state: LocalState, edits: Change[], space: 'get' | 'param' = 'get'): LocalState {
    if (space === 'param') {
        const parameters = edits.reduce((fact, edit) => replace(fact, edit.path,
            edit.fact.map(v => ({ ...v, origin: edit.at }))), state.parameters);
        return { ...state, parameters };
    }
    const guards = state.restrictions.filter(r => r.slot.space === 'get');
    let values = project(state.values, [], guards);
    for (const edit of edits) {
        const fact = edit.fact.map(item => item.sourcePath && same(item.sourcePath, edit.path)
            ? item : { ...item, origin: edit.at, sourcePath: edit.path });
        values = replace(values, edit.path, fact, {
            at: edit.at, remove: edit.remove, create: edit.create?.pattern, conditional: edit.conditional,
        });
    }
    return { ...state, values, restrictions: state.restrictions.filter(r => r.slot.space !== 'get') };
}

// The binding is already resolved in the address. A selector and a direct
// path to the same member share restrictions, but never across snapshots.
export function read(state: LocalState, slot: Slot, extra: Guard[] = []): Fact {
    if (slot.space === 'param') {return project(state.parameters, slot.path);}
    const guards = state.restrictions.filter(r => r.slot.space === slot.space);
    const values = slot.space === 'before' ? state.before : slot.space === 'prepared' ? unknown : state.values;
    return project(values, slot.path, [...guards, ...extra]);
}
