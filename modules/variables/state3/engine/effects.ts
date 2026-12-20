import type { Compiled, CompiledAction, EvaluationContext, Json, JsonObject, Path, Source, Success, UpdateStage, Write } from '../types.js';
import { EvaluationReads } from './evaluation-reads.js';
import { collection, memberPath, namedBinding, resolveField, rootBinding, targetInputs } from './bindings.js';
import { assertJson, clone, getAt, overlaps, pathOf, setAt, writePosition } from './data.js';
import { diagnostic, reject } from './diagnostics.js';
import { evaluate } from './expressions.js';
import { findScope } from '../definition/scopes.js';
import { applyDirectInput } from './input.js';
import { contributors, responsibility, type Evidence, type InputRef, type ValueOrigins } from './value-origins.js';
import { inputKey } from './input-domain.js';
import { authorize } from './permissions.js';

interface Edit {
    path: Path;
    value?: Json;
    structural?: 'create' | 'remove';
    direct?: JsonObject;
    container?: { path: Path; array: boolean };
    origin?: Path;
    addressInputs?: InputRef[];
    evidence?: Evidence;
    operation?: number;
}

async function prepare(effect: Write, compiled: Compiled, context: EvaluationContext, origin: Path, action?: CompiledAction): Promise<Edit> {
    const target = (name: string) => action ? targetInputs(action, name, context) : [];
    const addressInputs: InputRef[] = [];
    const address = new EvaluationReads(context);
    const addressContext = { ...context, trace: address };
    let implicated = addressInputs;
    try {
        if ('remove' in effect) {
            addressInputs.push(...target(effect.remove.of));
            const binding = namedBinding(context, effect.remove.of);
            return { path: binding.path, structural: 'remove', origin, addressInputs };
        }
        const trace = new EvaluationReads(context);
        const value = await evaluate(effect.value, { ...context, trace }, [...origin, 'value']);
        const evidence = trace.value(effect.value);
        const valueInputs = contributors(evidence);
        implicated = valueInputs;
        assertJson(value);
        implicated = addressInputs;
        if ('path' in effect) {
            const of = Array.isArray(effect.path) ? 'self' : effect.path.of;
            if (typeof of === 'string') {addressInputs.push(...target(of));}
            const path = await resolveField(effect.path, addressContext, [...origin, 'path']);
            if (typeof of === 'object') {addressInputs.push(...contributors(address.value(of.key)));}
            return { path, value: clone(value), origin, addressInputs, evidence };
        }
        const { create } = effect;
        if (create.under) {addressInputs.push(...target(create.under));}
        const parent = create.under ? namedBinding(context, create.under) : rootBinding(compiled.plan);
        const scope = findScope(compiled.plan, create.in, parent.scope);
        const container = collection(context.state, scope, parent);
        const key = create.key ? await evaluate(create.key, addressContext, [...origin, 'create', 'key']) :
            Array.isArray(container.data) ? container.data.length : 0;
        if (create.key) {addressInputs.push(...contributors(address.value(create.key)));}
        const path = memberPath(scope, container.path, key);
        if (getAt(context.state, path) !== undefined) {reject('target-exists', { path, scope: scope.name });}
        implicated = valueInputs;
        if (!value || typeof value !== 'object' || Array.isArray(value)) {reject('scope-container', { path });}
        return { path, value: clone(value), structural: 'create', origin, addressInputs, evidence,
            ...(container.data === undefined ? { container: { path: container.path, array: scope.kind === 'items' } } : {}) };
    } catch (error) {
        const issue = diagnostic(error);
        const cause = implicated === addressInputs && !implicated.length ? address.failure(issue) : responsibility(implicated);
        reject(issue.code, { origin, ...cause, ...issue });
    }
}

// Include only positions actually displaced by a splice. Earlier slots are independent.
export function shiftedPaths(state: Json, { path, structural, direct }: Pick<Edit, 'path' | 'structural' | 'direct'>): Path[] {
    if (structural !== 'remove' && direct?.op !== 'remove') {return [];}
    const parent = path.slice(0, -1);
    const array = getAt(state, parent);
    if (!Array.isArray(array)) {return [];}
    const key = path.at(-1)!;
    const index = Number(key);
    if (!/^(0|[1-9]\d*)$/.test(key) || index >= array.length) {return [];}
    return Array.from({ length: array.length - index }, (_, i) => [...parent, String(index + i)]);
}

function reachesShift(path: Path, first?: Path) {
    if (!first) {return false;}
    const parent = first.slice(0, -1);
    if (overlaps(path, parent) && path.length <= parent.length) {return true;}
    if (!overlaps(path, parent)) {return false;}
    const key = path[parent.length];
    return /^(0|[1-9]\d*)$/.test(key) && Number(key) >= Number(first.at(-1));
}

function writesOverlap(a: Edit, b: Edit, shifted: Path[], otherShifted: Path[]) {
    return overlaps(a.path, b.path) || reachesShift(a.path, otherShifted[0]) || reachesShift(b.path, shifted[0]);
}

const repairableConflict = (a: Edit, b: Edit) => {
    const left = new Set(a.addressInputs?.map(inputKey));
    const right = new Set(b.addressInputs?.map(inputKey));
    return [...left].some(input => !right.has(input)) || [...right].some(input => !left.has(input));
};

export function createWriter(compiled: Compiled, state: Json, provenance: Success['provenance'], stage?: UpdateStage, displaced: Path[] = [], origins?: ValueOrigins, refreshOrigins?: (paths: Path[]) => void, watch?: EvaluationContext['watch']) {
    function apply(edits: Edit[], source: Source) {
        const changed: Path[] = [], equalWrites: Path[] = [], added: Path[] = [], removed: Path[] = [];
        for (const edit of edits) {
            const shifted = shiftedPaths(state, edit);
            const base = edit.container?.path ?? (shifted.length ? edit.path.slice(0, -1) : edit.path);
            const before = clone(getAt(state, base));
            const oldValue = getAt(before, edit.path.slice(base.length));
            const isRemoval = edit.structural === 'remove' || edit.direct?.op === 'remove';
            const isReplacement = !edit.direct || edit.direct.op === 'set';
            try {
                if (edit.direct) {applyDirectInput(state, edit.direct);}
                else {
                    if (edit.container && getAt(state, edit.container.path) === undefined) {
                        setAt(state, edit.container.path, edit.container.array ? [] : {});
                    }
                    setAt(state, edit.path, edit.value, isRemoval);
                }
            } catch (error) {
                const { code, ...detail } = diagnostic(error);
                reject(code, { source: source.kind, stage, origin: edit.origin, blame: source.kind === 'input' || edit.addressInputs?.length ? 'input' : 'definition', ...detail });
            }
            const after = getAt(state, base);
            const structural = edit.structural && { kind: edit.structural, path: edit.path };
            const direct = source.kind === 'input';
            const blame = direct || edit.addressInputs?.length || edit.evidence && contributors(edit.evidence).length ? 'input' : 'definition';
            const changes = authorize(compiled, before, after, base, { source, stage, origin: edit.origin, blame, structural: structural || undefined, shifted });
            if (origins) {
                const key = direct ? [{ operation: edit.operation!, path: ['path'] }] : edit.addressInputs ?? [];
                if (shifted.length) {
                    // Move the surviving values, not the responsibility of the deletion.
                    for (const [index, path] of shifted.entries()) {
                        const next = shifted[index + 1];
                        origins.write(path, next ? origins.read(next) : { key, source: source.kind, origin: edit.origin });
                    }
                } else {
                    const evidence = direct ? { input: { operation: edit.operation!, path: [edit.direct!.op === 'inc' ? 'delta' : 'value'] } } : edit.evidence;
                    origins.write(edit.path, { ...(isRemoval ? { computed: key } : evidence), source: source.kind,
                        origin: edit.origin, ...(edit.structural === 'create' || direct ? { key } : {}) });
                }
            }
            if (changes.length || shifted.length) {changed.push(base);}
            else if (origins) {equalWrites.push(base);}
            for (const change of changes) {provenance.push({ ...change, source });}
            if (edit.structural === 'create') {added.push(edit.path);}
            if (edit.structural === 'remove') {removed.push(edit.path);}
            const nextValue = getAt(after, edit.path.slice(base.length));
            watch?.write(edit.origin, edit.path, oldValue, nextValue, source, edit.operation);
            if (shifted.length) {displaced.push(...shifted);}
            else if (edit.structural === 'create' || isRemoval && oldValue !== undefined ||
                isReplacement && (oldValue && typeof oldValue === 'object' || nextValue && typeof nextValue === 'object')) {
                displaced.push(edit.path);
            }
        }
        if (equalWrites.length) {refreshOrigins?.(equalWrites);}
        return { changed, added, removed };
    }
    return {
        direct(items: JsonObject[], source: Source, first = 0) {
            return apply(items.map((direct, index) => ({ path: pathOf(direct.path), direct, operation: first + index })), source);
        },
        async effects(items: Write[], context: EvaluationContext, source: Source, origin: Path) {
            const edits: Edit[] = [];
            const action = source.kind === 'action' && source.id ? compiled.actions.get(source.id) : undefined;
            for (const [index, item] of items.entries()) {
                try {
                    edits.push(await prepare(item, compiled, context, [...origin, String(index)], action));
                } catch (error) {
                    const { code, ...detail } = diagnostic(error);
                    reject(code, { source: source.kind, ...(stage ? { stage } : {}), ...detail });
                }
            }
            // A sibling may not make a missing parent or skipped array index legal.
            // Only an explicit creation can supply its own empty collection.
            for (const edit of edits) {
                try {writePosition(state, edit.container?.path ?? edit.path);}
                catch (error) {
                    const issue = diagnostic(error);
                    reject(issue.code, { ...issue, origin: edit.origin, source: source.kind, stage,
                        blame: edit.addressInputs?.length ? 'input' : 'definition' });
                }
            }
            const shifts = edits.map(edit => shiftedPaths(state, edit));
            for (const [index, edit] of edits.entries()) {
                const previous = edits.findIndex((other, i) => i < index && writesOverlap(edit, other, shifts[index], shifts[i]));
                if (previous >= 0) {
                    const other = edits[previous];
                    reject('effect-conflict', { path: edit.path, other: other.path, rule: source.id, origin: edit.origin,
                        source: source.kind, ...(stage ? { stage } : {}), effects: [previous, index],
                        blame: repairableConflict(edit, other) ? 'input' : 'definition' });
                }
            }
            return apply(edits, source);
        },
    };
}
