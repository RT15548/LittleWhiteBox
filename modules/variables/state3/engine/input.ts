import type { Compiled, CompiledAction, Diagnostic, Failure, Json, JsonObject, Path, SubmissionItem, UpdateStage } from '../types.js';
import { assertJson, clone, getAt, pathOf, setAt } from './data.js';
import { diagnostic, reject } from './diagnostics.js';
import { checkAction, checkDirectWrite } from './permissions.js';
import { parameterIssues } from '../definition/schema-fields.js';
import { schemaCause } from './schema-causes.js';
import { contributors, responsibility, type ValueOrigins } from './value-origins.js';

interface DirectInput {
    description: string;
    parameters: Record<string, JsonObject>;
    apply(state: Json, path: Path, input: JsonObject): void;
}

// One contract for execution operands, model tools and annotation projection.
export const DIRECT_INPUTS = {
    set: {
        description: 'Assign the supplied value at path.',
        parameters: { value: {} },
        apply: (state, path, input) => setAt(state, path, input.value),
    },
    remove: {
        description: 'Remove the field or array element at path.',
        parameters: {},
        apply: (state, path) => setAt(state, path, undefined, true),
    },
    inc: {
        description: 'Add delta to the existing number at path when this item executes, including earlier changes in this batch. Missing or nonnumeric values fail. Card rules and final schema checks run at the usual settlement points.',
        parameters: { delta: { type: 'number', description: 'Signed amount to add; negative subtracts, zero leaves the number unchanged.' } },
        apply(state, path, input) {
            const current = getAt(state, path);
            if (typeof current !== 'number' || !Number.isFinite(current)) {reject('increment-target', { path, actual: current });}
            const next = current + (input.delta as number);
            if (!Number.isFinite(next)) {reject('increment-overflow', { path });}
            setAt(state, path, next);
        },
    },
} satisfies Record<string, DirectInput>;

const directInput = (op: Json): DirectInput => DIRECT_INPUTS[op as keyof typeof DIRECT_INPUTS];
export function inputFields(operation: JsonObject): string[] {
    return operation.action ? ['action', 'params'] : ['op', 'path', ...Object.keys(directInput(operation.op).parameters)];
}
export function applyDirectInput(state: Json, operation: JsonObject) {
    directInput(operation.op).apply(state, pathOf(operation.path), operation);
}

export function validateActionParameters(action: CompiledAction, params: JsonObject, origins?: ValueOrigins) {
    if (action.validate(params)) {return;}
    const errors = clone(action.validate.errors ?? []), parameters = parameterIssues(action.parameters, errors);
    const cause = origins && schemaCause(action.parameters, errors, i => contributors(origins.read(parameters[i].path), false));
    const detail = cause ? responsibility(cause.inputs) : { blame: 'input' };
    reject('action-parameters', { action: action.id, actionTitle: action.title, origin: [...action.origin, 'parameters'], errors, parameters, ...detail });
}

export type CheckItem = (item: JsonObject, issues: Diagnostic[]) => void;
export function inspectInput(input: unknown, compiled: Compiled, stage?: UpdateStage, checkItem?: CheckItem): { ok: true; input: JsonObject[] } | Failure {
    const inputDetail = { blame: 'input', source: 'input', ...(stage ? { stage } : {}) };
    if (!Array.isArray(input)) {return { ok: false, diagnostics: [{ code: 'input-shape', ...inputDetail }] };}
    const items: SubmissionItem[] = [];
    for (const [index, operation] of input.entries()) {
        // The model envelope and gameplay inputs can both be wrong on one item.
        const issues: Diagnostic[] = [];
        try {
            if (!operation || typeof operation !== 'object' || Array.isArray(operation)) {reject('input-shape', { actual: operation });}
            checkItem?.(operation, issues);
            if (operation.action) {
                if (typeof operation.action !== 'string') {reject('input-shape', { action: operation.action });}
                const action = checkAction(compiled, operation.action, stage);
                if (!operation.params || typeof operation.params !== 'object' || Array.isArray(operation.params)) {reject('input-shape', { action: operation.action });}
                // Conversions can read state changed by earlier items. Their output
                // is checked during execution, not against the unconverted input.
                if (!action.conversions.length) {validateActionParameters(action, operation.params);}
            } else {
                const path = pathOf(operation.path);
                if (stage) {checkDirectWrite(compiled, path, stage, operation.op === 'set' ? operation.value : undefined);}
                if (typeof operation.op !== 'string' || !Object.hasOwn(DIRECT_INPUTS, operation.op)) {
                    reject('input-shape', { actual: operation.op, allowed: Object.keys(DIRECT_INPUTS) });
                }
                for (const [field, schema] of Object.entries(directInput(operation.op).parameters)) {
                    if (!Object.hasOwn(operation, field)) {reject('input-shape', { field });}
                    if (schema.type === 'number' && (typeof operation[field] !== 'number' || !Number.isFinite(operation[field]))) {
                        reject('input-number', { field, actual: operation[field] });
                    }
                }
            }
            assertJson(operation);
        } catch (error) {issues.push(diagnostic(error));}
        items.push(issues.length ? { item: operation, status: 'rejected', diagnostics: issues.map(detail =>
            ({ ...inputDetail, ...detail, operation: index, path: detail.path ?? operation?.path })) }
            : { item: operation, status: 'static-passed' });
    }
    const diagnostics = items.flatMap(item => item.diagnostics || []);
    return diagnostics.length ? { ok: false, diagnostics, items } : { ok: true, input: input as JsonObject[] };
}
