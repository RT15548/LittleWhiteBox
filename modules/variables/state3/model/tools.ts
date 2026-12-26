import { DIRECT_INPUTS, inputFields, type CheckItem } from '../engine/input.js';
import type { Compiled, CompiledAction, JsonObject, UpdateStage } from '../types.js';
import { allowsStage, directWriteScopes } from '../definition/stages.js';
import { clone, getAt } from '../engine/data.js';
import { pointerPath } from '../definition/schema-fields.js';
import type { AgentToolDefinition } from '../../../agent-core/public-api.js';
import { embedSchema } from './tool-schema.js';
import { activeTools } from '../extensions/definition.js';

export const SUBMIT_TOOL = 'write';

// Only AI writes reserve execution operands. Other keys belong to card authors.
const operands = new Set(['action', 'params', 'op', 'path', ...Object.values(DIRECT_INPUTS).flatMap(input => Object.keys(input.parameters))]);
const annotations = { reason: { type: 'string' }, old: {} } as const;
export const checkOperands: CheckItem = (op, issues) => {
    if (Object.hasOwn(op, 'reason') && typeof op.reason !== annotations.reason.type) {
        issues.push({ code: 'model-submission', reason: 'invalid-reason', field: 'reason', expected: annotations.reason.type });
    }
    if (!op.action && (typeof op.op !== 'string' || !Object.hasOwn(DIRECT_INPUTS, op.op))) {return;}
    const allowed = inputFields(op);
    const conflicting = Object.keys(op).filter(key => operands.has(key) && !allowed.includes(key));
    if (conflicting.length) {issues.push({ code: 'model-submission', reason: 'conflicting-operands', conflicting, allowed });}
};

export function needsModel(compiled: Compiled, stage: UpdateStage) {
    return directWriteScopes(compiled.plan, stage).length > 0
        || [...compiled.actions.values()].some(action => allowsStage(compiled.plan, action, stage))
        || activeTools(compiled.bundle, stage).length > 0;
}

// A conversion can consume a parameter before replacing it. Only the card's
// output schema can constrain the replaced value, never the raw input.
function actionInput(action: CompiledAction, location: string) {
    const schema = embedSchema(action.parameters, location, action.conversions.length > 0);
    if (!action.conversions.length) {return schema;}
    const input = typeof schema === 'object' ? schema as JsonObject : { type: 'object' } as JsonObject;
    function project(node: JsonObject, path: string[], needed: boolean, parents: number, supplied: boolean, seen = new Set<string>()) {
        // A reference and its siblings constrain the same input. Keep both,
        // and project each allOf branch at the same depth in the parameter path.
        if (Array.isArray(node.allOf)) {
            for (const branch of node.allOf) {
                if (branch && typeof branch === 'object' && !Array.isArray(branch)) {project(branch, path, needed, parents, supplied, seen);}
            }
        }
        const ref = node.$ref;
        if (typeof ref === 'string' && ref.startsWith(location + '/') && !seen.has(ref)) {
            const target = getAt(input, pointerPath(decodeURIComponent(ref.slice(location.length))));
            if (target && typeof target === 'object' && !Array.isArray(target)) {
                const branch = clone(target);
                project(branch, path, needed, parents, supplied, new Set(seen).add(ref));
                delete node.$ref;
                node.allOf = [...(Array.isArray(node.allOf) ? node.allOf : []), branch];
            }
        }
        const [key, ...rest] = path;
        const properties = node.properties as JsonObject | undefined;
        if (rest.length) {
            const child = properties?.[key];
            if (parents > 0 && properties && Object.hasOwn(properties, key)) {
                node.required = [...new Set([...(Array.isArray(node.required) ? node.required : []), key])];
            }
            if (child && typeof child === 'object' && !Array.isArray(child)) {project(child, rest, needed, parents - 1, supplied);}
            return;
        }
        if (!needed && Array.isArray(node.required)) {
            node.required = node.required.filter(field => field !== key);
            if (!node.required.length) {delete node.required;}
        }
        if (properties && Object.hasOwn(properties, key)) {
            properties[key] = !supplied ? { description: 'Input before conversion. The resulting value must satisfy: ' + JSON.stringify(properties[key]) } : {};
        }
    }
    const supplied: string[][] = [];
    for (const step of action.input.steps) {
        if (step.supplied) {supplied.push(step.path);}
        project(input, step.path, step.needed, step.parents, step.supplied);
    }
    input.description = [input.description, supplied.length && 'The card supplies these paths: ' + JSON.stringify(supplied),
        'Parameter conversions run in order before final validation: ' + JSON.stringify(action.conversions)].filter(Boolean).join(' ');
    return input;
}

export function getInputSchema(compiled: Compiled, stage?: UpdateStage, location = '#'): JsonObject {
    const operations: JsonObject[] = [];
    const scopes = directWriteScopes(compiled.plan, stage);
    if (scopes.length) {
        // Tool providers may reject array-valued enums and tuple/prefix schemas.
        // Keep the path shape here; settlement enforces the full permissions.
        const path: JsonObject = { type: 'array', items: { type: 'string' }, minItems: Math.max(1, Math.min(...scopes.map(scope => scope.path.length))),
            description: 'Field-name segments within a writable scope in the writing guide.' };
        for (const [op, input] of Object.entries(DIRECT_INPUTS)) {
            operations.push({ type: 'object', description: input.description, required: ['op', 'path', ...Object.keys(input.parameters)],
                properties: { op: { enum: [op] }, path, ...input.parameters, ...annotations }, additionalProperties: true });
        }
    }
    for (const action of [...compiled.actions.values()].filter(action => allowsStage(compiled.plan, action, stage))) {
        operations.push({ type: 'object', required: ['action', 'params'], properties: {
            action: { enum: [action.id] },
            params: actionInput(action, `${location}/items/anyOf/${operations.length}/properties/params`) as JsonObject,
            ...annotations,
        }, additionalProperties: true });
    }
    return { type: 'array', items: operations.length ? { anyOf: operations } : false };
}
export function getTools(compiled: Compiled, stage?: UpdateStage, review = false): AgentToolDefinition[] {
    const state = getInputSchema(compiled, stage, '#/properties/state');
    const properties: JsonObject = review ? {
        findings: { type: 'string', minLength: 1, description: 'Briefly summarize the findings in the language of the passage.' },
        state,
    } : {
        state,
        noChangeReason: { type: 'string', description: 'Required when the resulting batch is empty or all direct edits leave their values unchanged. Briefly explain in the language of the passage which events and update conditions justify no edits.' },
    };
    return [{ type: 'function', function: { name: SUBMIT_TOOL,
        description: (review ? 'Submit findings first, then state with any proposed corrections. The player sees the findings and a preview before deciding whether to save.'
            : 'Submit one ordered batch of changes and actions caused by the marked passage. The platform validates and saves them to that passage, then ends this request without a tool-result turn.')
            + ' A rejected batch applies none of its items and returns diagnostics for correction. Each item specifies one action or one direct operation with its own operands.',
        parameters: { type: 'object', required: review ? Object.keys(properties) : ['state'], additionalProperties: false, properties },
    } }];
}
