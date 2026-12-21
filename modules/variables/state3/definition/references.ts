import type { Definition, Expression, Field, Path, Pattern, Plan, Schema, Scope, Target, Write } from '../types.js';
import { pathOf } from '../engine/data.js';
import { reject } from '../engine/diagnostics.js';
import { collectionKey, findScope, selectorScope } from './scopes.js';

// Pattern slots are objects. No legal string key is a wildcard.
const index = (part: Pattern[number]) => typeof part === 'string' ? /^(0|[1-9]\d*)$/.test(part) : !!part.index;
export const covers = (a: Pattern, b: Pattern) => a.length <= b.length && a.every((part, i) =>
    typeof part === 'string' ? part === b[i] : !part.index || index(b[i]));
export function intersects(a: Pattern, b: Pattern) {
    return a.every((part, i) => {
        if (i >= b.length) {return true;}
        const other = b[i];
        if (typeof part === 'string') {return typeof other === 'string' ? part === other : !other.index || index(part);}
        return typeof other !== 'string' || !part.index || index(other);
    });
}

/** Parameters read by an expression or by the keys used to resolve its state reads. */
export function parameterPaths(expr: Expression, definition: Definition, unconditional = false): Path[] {
    const reads = expr.call && Object.hasOwn(definition.functions, expr.call) ? definition.functions[expr.call].reads : [];
    const keys = [expr.get, expr.before, ...reads].flatMap(ref =>
        ref && !Array.isArray(ref) && typeof ref.of === 'object' ? [ref.of.key] : []);
    const args = unconditional && ['if', 'and', 'or'].includes(expr.op ?? '') ? expr.args?.slice(0, 1) : expr.args;
    return [...(expr.param ? [expr.param] : []), ...[...keys, ...args ?? []].flatMap(child => parameterPaths(child, definition, unconditional))];
}

/**
 * Only unconditional value reads can prove a dependency cycle before binding.
 * A direct length operand can observe just the array shape. The concrete type,
 * selected branch and append/overwrite distinction are resolved on execution.
 */
export function requiredReads(expr: Expression, definition: Definition): Field[] {
    if (expr.op === 'length' && expr.args?.[0].get) {return [];}
    const args = ['if', 'and', 'or'].includes(expr.op ?? '') ? expr.args?.slice(0, 1) : expr.args;
    return [...fieldsOf({ ...expr, args: [] }, definition), ...(args ?? []).flatMap(arg => requiredReads(arg, definition))];
}

// Function declarations use root paths even when called from a local rule.
export function functionRead(field: Field): Field {
    return Array.isArray(field) ? { of: 'root', path: field } : field;
}

export function fieldsOf(expr: Expression, definition: Definition, includeBefore = false): Field[] {
    const fields: Field[] = [];
    if (expr.get) {fields.push(expr.get);}
    if (expr.before && includeBefore) {fields.push(expr.before);}
    for (const ref of [expr.get, expr.before]) {
        if (ref && !Array.isArray(ref) && typeof ref.of !== 'string') {
            fields.unshift(...fieldsOf(ref.of.key, definition, includeBefore));
        }
    }
    if (expr.call) {
        if (!Object.hasOwn(definition.functions, expr.call)) {reject('function-missing', { rule: expr.call });}
        for (const read of definition.functions[expr.call].reads) {
            if (!Array.isArray(read) && typeof read.of === 'object') {
                fields.push(...fieldsOf(read.of.key, definition, includeBefore));
            }
            fields.push(functionRead(read));
        }
    }
    for (const child of expr.args || []) {fields.push(...fieldsOf(child, definition, includeBefore));}
    return fields;
}
export interface Environment { plan: Plan; scope: Scope; targets?: Target[]; parameters?: Schema }

function choices({ targets, plan, scope }: Environment, name: string) {
    if (name === 'root') {return [plan.root];}
    if (name === 'self') {return [scope];}
    if (name === 'parent' && scope.parent) {return [scope.parent];}
    const target = targets?.find(t => t.name === name);
    if (!target) {reject('scope-missing', { scope: name });}
    return target.choices;
}

export function patterns(env: Environment, field: Field): Pattern[] {
    if (Array.isArray(field)) {return [[...env.scope.pattern, ...pathOf(field)]];}
    const { of, path } = field;
    if (path.length) {pathOf(path);}
    if (typeof of === 'string') {
        const scopes = choices(env, of);
        if (!path.length && scopes.includes(env.plan.root)) {reject('path', { path });}
        return scopes.map(scope => [...scope.pattern, ...path]);
    }
    const scope = selectorScope(env.plan, of.in);
    const target = Object.hasOwn(of.key, 'literal') ? [...scope.pattern.slice(0, -1), collectionKey(scope, of.key.literal, scope.relative)] : scope.pattern;
    return [[...target, ...path]];
}
export function writesOf(env: Environment, effect: Write): Pattern[] {
    if ('path' in effect) {return patterns(env, effect.path);}
    const scopes = 'remove' in effect ? choices(env, effect.remove.of) :
        (effect.create.under ? choices(env, effect.create.under) : [env.plan.root])
            .map(parent => findScope(env.plan, effect.create.in, parent));
    if (scopes.some(scope => !scope.body || scope.kind === 'at' || scope.kind === 'root'
        || 'create' in effect && (scope.kind === 'each') !== !!effect.create.key)) {
        reject('scope-structure', { scope: scopes[0].name });
    }
    return scopes.map(scope => scope.pattern);
}
