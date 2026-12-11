import { DIRECT_INPUTS } from '../engine/input.js';
import type { Compiled, Json, JsonObject, UpdateStage } from '../types.js';
import { allowsStage, canWriteDirect, directWriteScopes } from '../definition/stages.js';
import { getAt } from '../engine/data.js';
import { settle } from '../engine/settle.js';
import { activeScript } from '../extensions/definition.js';
import type { AgentToolDefinition } from '../../../agent-core/public-api.js';
import { embedSchema } from './tool-schema.js';

export const SUBMIT_TOOL = 'write';

function candidateExample(compiled: Compiled, state: Json, stage: UpdateStage): JsonObject | undefined {
    const writable = directWriteScopes(compiled.definition, stage)
        .filter(({ path }) => canWriteDirect(compiled.definition, path, stage))
        .map(({ path }) => ({ path, value: getAt(state, path) }));
    const numeric = writable.find(({ value }) => typeof value === 'number' && Number.isFinite(value));
    if (numeric) {
        const delta = Number(numeric.value) >= 1 ? -1 : 1;
        return { state: [{ op: 'inc', path: numeric.path, delta,
            reason: delta < 0 ? 'The passage records a decrease of 1.' : 'The passage records an increase of 1.' }] };
    }
    const scalar = writable.find(({ value }) => value === null || typeof value === 'boolean' || typeof value === 'string' && value.length <= 80);
    if (scalar?.value !== undefined) {return { state: [{ op: 'set', path: scalar.path, value: scalar.value }] };}
    for (const action of compiled.actions.values()) {
        if (!allowsStage(compiled.definition, action, stage)) {continue;}
        const authored = typeof action.parameters === 'object' && action.parameters.examples;
        const candidates: Json[] = Array.isArray(authored) ? [...authored, {}] : [{}];
        const params = candidates.find(candidate => candidate !== null && typeof candidate === 'object'
            && !Array.isArray(candidate) && action.validate(candidate));
        if (params) {return { state: [{ action: action.id, params }] };}
    }
}

// Never acquire facts or run authored scripts/functions just to illustrate a request.
export async function writeExample(compiled: Compiled, state: Json, stage: UpdateStage, signal?: AbortSignal) {
    if (activeScript(compiled.bundle, 'prepare') || activeScript(compiled.bundle, 'calculate')
        || Object.keys(compiled.bundle.functions).length) {return;}
    const candidate = candidateExample(compiled, state, stage);
    if (!candidate) {return;}
    const checked = await settle(compiled, state, candidate.state, { stage, signal });
    signal?.throwIfAborted();
    if (checked.ok) {return candidate;}
}

export function getInputSchema(compiled: Compiled, stage?: UpdateStage, location = '#', simpleNative = false): JsonObject {
    const operations: JsonObject[] = [];
    const scopes = directWriteScopes(compiled.definition, stage);
    if (scopes.length) {
        // Tool providers may reject array-valued enums and tuple/prefix schemas.
        // Keep the path shape here; settlement enforces the full permissions.
        const path: JsonObject = { type: 'array', items: { type: 'string' }, minItems: Math.max(1, Math.min(...scopes.map(scope => scope.path.length))),
            description: 'Field-name segments within a writable scope in the writing guide.' };
        for (const [op, input] of Object.entries(DIRECT_INPUTS)) {
            operations.push({ type: 'object', description: input.description, required: ['op', 'path', ...Object.keys(input.parameters)],
                properties: { op: { enum: [op] }, path, ...input.parameters,
                    reason: { type: 'string' }, old: {} }, additionalProperties: true });
        }
    }
    for (const action of compiled.definition.actions.filter(action => allowsStage(compiled.definition, action, stage))) {
        operations.push({ type: 'object', required: ['action', 'params'], properties: {
            action: { enum: [action.id], description: action.description },
            params: simpleNative && action.conversions.length ? { type: 'object',
                description: 'Submit the inputs for this action. The card applies these parameter conversions in order before checking the parameter schema in the writing guide: ' + JSON.stringify(action.conversions),
            } : embedSchema(action.parameters, `${location}/items/anyOf/${operations.length}/properties/params`) as JsonObject,
            reason: { type: 'string' }, old: {},
        }, additionalProperties: true });
    }
    return { type: 'array', items: operations.length ? { anyOf: operations } : false };
}
export function getTools(compiled: Compiled, stage?: UpdateStage, simpleNative = false): AgentToolDefinition[] {
    return [{ type: 'function', function: { name: SUBMIT_TOOL,
        description: 'Submit one ordered batch of changes and actions caused by the marked passage. The platform validates and saves them to that passage, then ends this request without a tool-result turn. A rejected batch applies none of its items and returns its diagnostics for one corrected submission. An empty state array records that this passage causes no changes.',
        parameters: { type: 'object', required: ['state'], additionalProperties: false, properties: { state: getInputSchema(compiled, stage, '#/properties/state', simpleNative) } },
    } }];
}
