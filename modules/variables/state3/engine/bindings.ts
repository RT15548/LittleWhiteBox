import type { Binding, CompiledAction, EvaluationContext, Field, Json, Path, Plan, Scope } from '../types.js';
import { contributors, responsibility, type ValueOrigins } from './value-origins.js';
import { collectionKey, selectorScope } from '../definition/scopes.js';
import { contains, getAt } from './data.js';
import { diagnostic, reject } from './diagnostics.js';

export const rootBinding = (plan: Plan): Binding => ({ scope: plan.root, path: [] });

export function collection(state: Json, scope: Scope, parent: Binding) {
    const path = [...parent.path, ...scope.relative];
    const data = getAt(state, path);
    if (data !== undefined && (!data || typeof data !== 'object' || Array.isArray(data) !== (scope.kind === 'items'))) {
        reject('scope-container', { path, scope: scope.name });
    }
    return { path, data };
}

export function instances(state: Json, scope: Scope, cache = new Map<Scope, Binding[]>()): Binding[] {
    const existing = cache.get(scope);
    if (existing) {return existing;}
    const result: Binding[] = [];
    if (!scope.parent) {result.push({ scope, path: [] });}
    else {
        for (const parent of instances(state, scope.parent, cache)) {
            const { path, data } = collection(state, scope, parent);
            if (data === undefined) {continue;}
            if (scope.kind === 'at') {result.push({ scope, path, parent }); continue;}
            const keys = Object.keys(data);
            if (scope.kind === 'each') {keys.sort();}
            for (const key of keys) {result.push({ scope, path: [...path, key], parent });}
        }
    }
    cache.set(scope, result);
    return result;
}

export function memberPath(scope: Scope, path: Path, key: Json | undefined): Path {
    return scope.kind === 'at' ? path : [...path, collectionKey(scope, key, path)];
}

function select(state: Json, scope: Scope, parent: Binding, key?: Json): Binding {
    const path = memberPath(scope, collection(state, scope, parent).path, key);
    if (getAt(state, path) === undefined) {reject('target-missing-member', { path, scope: scope.name });}
    return { scope, path, parent };
}

export function targetInputs(action: CompiledAction, name: string, context: EvaluationContext) {
    return (action.input.selectors.get(name) ?? []).flatMap(path =>
        context.parameters ? contributors(context.parameters.read(path)) : []);
}

export function bindAction(action: CompiledAction, context: EvaluationContext & { parameters: ValueOrigins }, plan: Plan): EvaluationContext {
    const root = rootBinding(plan), targets = new Map<string, Binding>();
    for (const target of action.targets) {
        const parent = target.under ? targets.get(target.under)! : root;
        const choices = target.choices.filter(item => item.parent === parent.scope);
        const input = context.params[target.name];
        const tagged = input && typeof input === 'object' && !Array.isArray(input) ? input : undefined;
        const scope = tagged ? choices.find(item => item.name === tagged.scope) : choices[0];
        if (!scope) {reject('scope-target', { rule: action.id, target: target.name });}
        try {targets.set(target.name, select(context.state, scope, parent, tagged ? tagged.key : input));}
        catch (error) {
            const issue = diagnostic(error);
            const inputs = targetInputs(action, target.name, context);
            reject(issue.code, { ...issue, action: action.id, target: target.name, member: issue.path,
                origin: [...action.origin, 'parameters', 'properties', target.name],
                ...responsibility(inputs) });
        }
    }
    let binding = targets.get('self') ?? root;
    if (action.home !== plan.root && !targets.has('self')) {
        const lineage: Scope[] = [];
        for (let s: Scope | undefined = action.home; s?.parent; s = s.parent) {lineage.unshift(s);}
        for (const scope of lineage) {binding = select(context.state, scope, binding);}
    }
    const roles = new Map([...targets].map(([name, target]) => [name, target.path]));
    context.watch?.bind(action.origin, binding.path, action.id, targets);
    return { ...context, binding, targets, window: { id: action.id, params: context.params, roles,
        parameters: context.parameters } };
}

/** Keep only surviving participants. Paths in the original binding stay at the pre-effect address. */
export function advanceRoles(context: EvaluationContext, removed: Path[]) {
    if (!context.window) {return;}
    const { roles } = context.window;
    for (const path of removed) {
        const parent = path.slice(0, -1), index = parent.length;
        const array = Array.isArray(getAt(context.state, parent));
        for (const [name, address] of roles) {
            if (contains(path, address)) {roles.delete(name);}
            else if (array && contains(parent, address) && Number(address[index]) > Number(path[index])) {
                const moved = [...address];
                moved[index] = String(Number(address[index]) - 1);
                roles.set(name, moved);
            }
        }
    }
}

export function namedBinding(context: EvaluationContext, name: string): Binding {
    const binding = name === 'self' ? context.binding : name === 'parent' ? context.binding?.parent :
        name === 'root' && context.plan ? rootBinding(context.plan) : context.targets?.get(name);
    if (!binding) {reject('scope-missing', { scope: name });}
    return binding;
}

// A JS declaration grants a path to both get() and before(). The VM chooses
// the snapshot on the actual call, including when restoration has no baseline.
type ReadSource = 'current' | 'before' | 'function';

export async function readPath(field: Field, context: EvaluationContext, at: Path, source: ReadSource = 'current', aspect?: 'length'): Promise<Path> {
    const before = source === 'before';
    if (before && context.before === undefined) {reject('before-unavailable');}
    const path = await resolveField(field, context, at, source);
    const data = before ? context.before : context.state;
    const parent = path.at(-1) === 'length' ? path.slice(0, -1) : undefined;
    const array = parent && Array.isArray(getAt(data, parent)) ? parent : undefined;
    const observed = array ?? path;
    const observedAspect = array ? 'length' : aspect;
    await context.depend?.(observed, before, observedAspect);
    context.trace?.record({ path: observed, at, before, aspect: observedAspect, opaque: source === 'function' });
    return path;
}

/** Resolve both read and write addresses once, after the selector's upstream work. */
export async function resolveField(field: Field, context: EvaluationContext, at: Path, source: ReadSource = 'current'): Promise<Path> {
    if (Array.isArray(field)) {return context.binding?.path.length ? [...context.binding.path, ...field] : field;}
    const { of, path } = field;
    if (typeof of === 'string') {return [...namedBinding(context, of).path, ...path];}
    const scope = selectorScope(context.plan!, of.in);
    const { key } = of;
    const keyAt = context.watch ? [...at, 'of', 'key'] : at;
    let value: Json | undefined;
    if (key.get) {
        // The key's get selects the current address, even for a before read.
        const selected = await readPath(key.get, context, at);
        value = getAt(context.state, selected);
        context.watch?.read(keyAt, context.binding?.path, 'get', selected, value);
    } else if (key.param) {
        context.trace?.record({ path: key.param, at, parameter: true });
        value = getAt(context.params, key.param);
        context.watch?.read(keyAt, context.binding?.path, 'param', key.param, value);
    } else if (Object.hasOwn(key, 'literal')) {value = key.literal;}
    else {reject('scope-target');}
    const address = memberPath(scope, scope.relative, value);
    // Current reads and writes require a live member. A historical address
    // needs a live member only if it was absent at the start of the batch.
    if (source === 'current' || (context.before !== undefined && getAt(context.before, address) === undefined)) {
        await context.depend?.(address, false, 'exists');
        context.trace?.record({ path: address, at, aspect: 'exists' });
        if (getAt(context.state, address) === undefined) {reject('target-missing-member', { path: address, scope: of.in });}
    }
    return [...address, ...path];
}
