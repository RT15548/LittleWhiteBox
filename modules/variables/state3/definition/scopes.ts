import type { Action, Definition, Json, Local, Path, Pattern, Plan, Scope, Target } from '../types.js';
import { clone, pathOf } from '../engine/data.js';
import { reject } from '../engine/diagnostics.js';

export function makePlan(definition: Definition): Plan {
    const root: Scope = { name: '', kind: 'root', origin: [], pattern: [], relative: [], body: definition };
    const scopes = [root];
    const missing = new Map<string, string[][]>();
    function visit(parent: Scope, stack: Local[]) {
        for (const name of Object.keys(parent.body?.scopes ?? {}).sort()) {
            const spec = parent.body!.scopes![name];
            const path = [...parent.origin, 'scopes', name];
            const kind = 'at' in spec ? 'at' : 'each' in spec ? 'each' : 'items';
            const relative = pathOf('at' in spec ? spec.at : 'each' in spec ? spec.each : spec.items);
            const pattern: Pattern = [...parent.pattern, ...relative];
            if (parent === root && !Object.hasOwn(definition.initial, relative[0])) {reject('unowned-root', { path });}
            if (kind !== 'at') {pattern.push(kind === 'items' ? { scope: name, index: true } : { scope: name });}
            const { use } = spec;
            const origin = typeof use === 'string' ? ['locals', use] : [...path, 'use'];
            const body = typeof use === 'string' ? definition.locals?.[use] : use;
            if (typeof use === 'string' && (!definition.locals || !Object.hasOwn(definition.locals, use))) {
                const references = missing.get(use) ?? [];
                references.push(path);
                missing.set(use, references);
                continue;
            }
            if (body && stack.includes(body)) {reject('scope-cycle', { path, scope: name });}
            const scope: Scope = { name, parent, kind, relative, pattern, origin, body };
            scopes.push(scope);
            if (body) {visit(scope, [...stack, body]);}
        }
    }
    visit(root, []);
    if (missing.size) {
        const [scope, references] = [...missing][0];
        reject('scope-missing', { path: references[0], scope, references });
    }
    return { root, scopes, computations: [], rules: [], triggers: [], constraints: [], access: [], updates: definition.updates };
}

export function findScope(plan: Plan, name: string, parent = plan.root) {
    const scope = plan.scopes.find(entry => entry.name === name && entry.parent === parent);
    if (!scope) {reject('scope-missing', { scope: name });}
    return scope;
}

export const isCollectionIndex = (key: Json | undefined) => typeof key === 'number' && Number.isSafeInteger(key) && key >= 0;

export function collectionKey(scope: Scope, key: Json | undefined, path: Path = []): string {
    if (scope.kind === 'each' ? typeof key !== 'string' : scope.kind !== 'items' || !isCollectionIndex(key)) {
        reject('scope-target', { path, scope: scope.name, actual: key });
    }
    const [part] = pathOf([String(key)]);
    return part;
}

export function selectorScope(plan: Plan, name: string) {
    const scope = findScope(plan, name);
    if (scope.kind === 'at') {reject('scope-target', { path: scope.relative, scope: name });}
    return scope;
}

function targetSchema(scope: Scope, tagged: boolean) {
    const key = scope.kind === 'items' ? { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER } : { type: 'string' };
    if (!tagged && scope.kind !== 'at') {return key;}
    return { type: 'object', additionalProperties: false, required: scope.kind === 'at' ? ['scope'] : ['scope', 'key'],
        properties: { scope: { enum: [scope.name] }, ...(scope.kind === 'at' ? {} : { key }) } };
}

type SchemaNode = Record<string, unknown>;
const object = (node: unknown): node is SchemaNode => !!node && typeof node === 'object' && !Array.isArray(node);

/** Only action property declarations opt into binding. The stored schema stays untouched. */
export function compileTargets(plan: Plan, action: Action, home: Scope) {
    const parameters = clone(action.parameters);
    const fields = object(parameters) && object(parameters.properties) ? parameters.properties : {};
    const targets: Target[] = [];
    const visiting = new Set<string>();
    const fail = (name: string): never => reject('scope-target', { rule: action.id, path: ['parameters', 'properties', name] });
    function add(name: string): Target {
        const existing = targets.find(target => target.name === name);
        if (existing) {return existing;}
        const field = fields[name];
        if (!object(field) || !Array.isArray(field.target) || !field.target.length || visiting.has(name)
            || name === 'root' || name === 'parent' || (name === 'self' && home === plan.root)
            || !object(parameters) || !Array.isArray(parameters.required) || !parameters.required.includes(name)) {return fail(name);}
        visiting.add(name);
        const { target, under, ...metadata } = field;
        if (target.some(key => typeof key !== 'string') || new Set(target).size !== target.length || under !== undefined && typeof under !== 'string'
            || Object.keys(metadata).some(key => !['title', 'description', 'enum'].includes(key))) {return fail(name);}
        const parents = under ? add(under).choices : [plan.root];
        const choices = parents.flatMap(parent => target.map(scope => findScope(plan, scope, parent)));
        if (name === 'self' && choices.some(scope => scope.body !== home.body)) {return fail(name);}
        if (choices.some(scope => choices.some(other => other.name === scope.name && other.kind !== scope.kind))) {return fail(name);}
        const schemas = choices.slice(0, target.length).map(scope => targetSchema(scope, target.length > 1));
        fields[name] = { ...metadata, ...(schemas.length === 1 ? schemas[0] : { anyOf: schemas }) };
        const entry = { name, under, choices };
        targets.push(entry);
        visiting.delete(name);
        return entry;
    }
    for (const [name, field] of Object.entries(fields)) {
        if (object(field) && Object.hasOwn(field, 'target')) {add(name);}
    }
    if (home !== plan.root && !targets.some(t => t.name === 'self') &&
        (home.pattern.some(segment => typeof segment !== 'string') || plan.scopes.filter(s => s.body === home.body).length !== 1)) {fail('self');}
    return { targets, parameters };
}
