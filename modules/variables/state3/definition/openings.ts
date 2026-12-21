import type { Binding, Compiled, Definition, Json, JsonObject, Path, Scope } from '../types.js';
import { clone } from '../engine/data.js';
import { instances } from '../engine/bindings.js';
import { needsInitialValue } from '../engine/initialization.js';
import { reject } from '../engine/diagnostics.js';

const object = (value: Json | undefined): value is JsonObject => value !== null && typeof value === 'object' && !Array.isArray(value);
function overlay(base: Json | undefined, value: Json, path: Path, replaced: Path[]): Json {
    if (Array.isArray(value) || object(value) && !object(base)) {replaced.push(path);}
    if (!object(value)) {return clone(value);}
    const result = object(base) ? clone(base) : {};
    for (const [key, child] of Object.entries(value)) {result[key] = overlay(result[key], child, [...path, key], replaced);}
    return result;
}

/** Greeting order selects data only; every opening uses the same compiled rules. */
export function openingInput(definition: Definition, swipeId = 0, base: JsonObject = definition.initial) {
    if (!Number.isSafeInteger(swipeId) || swipeId < 0) {reject('opening-index', { opening: swipeId });}
    const replaced: Path[] = [];
    const state = overlay(base, definition.openings?.[swipeId] ?? {}, [], replaced) as JsonObject;
    return { state, replaced };
}

export function initialState(definition: Definition, swipeId = 0, base: JsonObject = definition.initial) {
    return openingInput(definition, swipeId, base).state;
}

/** Keep the identities of missing seed fields, not ownership of their enclosing objects. */
export function openingSeedFields(compiled: Compiled, base: JsonObject, existing: JsonObject, roots: string[]): Path[] {
    const fields: Path[] = [];
    const cache = new Map<Scope, Binding[]>();
    const creation = { opening: { existing } };
    for (const node of compiled.plan.computations) {
        if (!node.init || typeof node.path[0] !== 'string' || !roots.includes(node.path[0])) {continue;}
        for (const binding of instances(base, node.scope, cache)) {
            const path = [...binding.path, ...node.item.path];
            if (needsInitialValue(creation, base, binding, path)) {fields.push(path);}
        }
    }
    return fields;
}
