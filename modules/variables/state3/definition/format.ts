import { operations } from './operators.js';

export const FORMAT = 1;
export const CARD_EXTENSION = 'lwb-state3';
export const CHAT_KEY = 'lwb-state3';
export const DEFINITION_FILE = 'variables/definition.json';
export const FUNCTION_DIRECTORY = 'variables/functions/';
export const TOOL_DIRECTORY = 'variables/tools/';
export const SCRIPT_DIRECTORY = 'variables/scripts/';
export const SCRIPT_PHASES = ['prepare', 'calculate', 'committed'] as const;

export const pathSchema = { type: 'array', minItems: 1, items: { type: 'string' } };
const path = pathSchema;
export const operators = Object.keys(operations);
export const validArity = (op: string, count: number) => {
    const arity = operations[op as keyof typeof operations]?.arity;
    return count > 0 && (arity === 0 || arity === count);
};
const expression = { $ref: '#/$defs/expression' };
const named = (properties: Record<string, unknown>) => ({ type: 'object', additionalProperties: false, required: ['id', ...Object.keys(properties)], properties: { id: { type: 'string', minLength: 1 }, ...properties } });
const effect = { type: 'object', additionalProperties: false, required: ['path', 'value'], properties: { path, value: expression } };
const name = { type: 'string', minLength: 1 };
const object = (properties: Record<string, unknown>, required = Object.keys(properties)) =>
    ({ type: 'object', additionalProperties: false, required, properties });
const selectorKey = { oneOf: [object({ literal: {} }), object({ param: path }), object({ get: { $ref: '#/$defs/field' } })] };
const field = { anyOf: [path, object({ of: { anyOf: [name, object({ in: name, key: selectorKey })] }, path: { ...path, minItems: 0 } })] };
const write = { oneOf: [
    object({ path: field, value: expression }),
    object({ create: object({ in: name, key: expression, under: name }, ['in']), value: expression }),
    object({ remove: object({ of: name }) }),
] };
const description = { type: 'string', minLength: 1 };
const stages = { type: 'array', minItems: 1, uniqueItems: true, items: { enum: ['before', 'after'] } };
const extensionProperties = { title: description, description, enabled: { type: 'boolean' } };
const script = { type: 'object', additionalProperties: false, required: Object.keys(extensionProperties), properties: extensionProperties };
const action = named({ title: description, parameters: { type: 'object' }, description, requires: expression,
    effects: { type: 'array', minItems: 1, items: write }, conversions: { type: 'array', items: effect } });
const behavior = {
    access: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['path', 'direct', 'description'], properties: { path, direct: { type: 'boolean' }, stages, description, update: description } } },
    rules: { type: 'array', items: named({ kind: { enum: ['derive', 'correct'] }, path, value: expression, description }) },
    actions: { type: 'array', items: { ...action, properties: { ...action.properties, stages } } },
    triggers: { type: 'array', items: {
        ...named({ description, when: expression, effects: { type: 'array', minItems: 1, items: write }, timing: { enum: ['batch', 'action'] } }),
        required: ['id', 'description', 'when', 'effects'],
    } },
    constraints: { type: 'array', items: named({ test: expression, description }) },
};
const local = { $ref: '#/$defs/local' };
const scopes = { type: 'object', propertyNames: name, additionalProperties: {
    oneOf: ['at', 'each', 'items'].map(key => object({ [key]: path, use: { anyOf: [name, local] } }, [key])),
} };
export const definitionSchema = {
    type: 'object', additionalProperties: false,
    required: ['format', 'name', 'updates', 'schema', 'initial', 'access', 'rules', 'actions', 'constraints', 'functions', 'views'],
    properties: {
        format: { const: FORMAT }, name: description, updates: stages, schema: { type: 'object' }, initial: { type: 'object' },
        openings: { type: 'array', items: { type: 'object' } },
        ...behavior, scopes, locals: { type: 'object', propertyNames: name, additionalProperties: local },
        functions: { type: 'object', additionalProperties: { type: 'object', additionalProperties: false, required: ['reads', 'description'], properties: { reads: { type: 'array', items: field }, description } } },
        views: { type: 'object', additionalProperties: { type: 'object', additionalProperties: false, required: ['paths', 'description'], properties: { paths: { type: 'array', items: path }, description } } },
        extensions: { type: 'object', additionalProperties: false, properties: {
            tools: { type: 'object', additionalProperties: { type: 'object', additionalProperties: false,
                required: [...Object.keys(extensionProperties), 'parameters', 'stages'], properties: { ...extensionProperties, parameters: { type: 'object' }, stages: { ...stages, minItems: 0 } } } },
            scripts: { type: 'object', additionalProperties: false, properties: Object.fromEntries(SCRIPT_PHASES.map(phase => [phase, script])) },
        } },
    },
    $defs: { field, local: object({ ...behavior, scopes, init: { type: 'array', items: effect } }, []), expression: { oneOf: [
        object({ during: name }), object({ during: name, role: name, of: { enum: ['self', 'parent'] } }, ['during', 'role']),
        { type: 'object', additionalProperties: false, required: ['literal'], properties: { literal: {} } },
        ...['get', 'before', 'param', 'prepared'].map(key => ({ type: 'object', additionalProperties: false, required: [key], properties: { [key]: key === 'get' || key === 'before' ? field : path } })),
        { type: 'object', additionalProperties: false, required: ['op', 'args'], properties: { op: { enum: operators }, args: { type: 'array', items: expression } } },
        { type: 'object', additionalProperties: false, required: ['call', 'args'], properties: { call: { type: 'string' }, args: { type: 'array', items: expression } } },
    ] } },
};
