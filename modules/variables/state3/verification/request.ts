import Ajv, { type ValidateFunction } from 'ajv';
import type { Diagnostic, Expression, Json, Path, UpdateStage } from '../types.js';
import { operators, pathSchema, validArity } from '../definition/format.js';
import { assertJson, clone, pathOf } from '../engine/data.js';
import { reject } from '../engine/diagnostics.js';

export type Assertion = Expression | { path: Path; exists: boolean };
export interface Step {
    stage: UpdateStage; input: Json[]; prepared?: Json;
    expect: { success: Assertion[] } | { reject: Diagnostic[] };
}
export interface Scenario { name: string; state?: Json; opening?: number; steps: Step[] }
export interface Request { cases: Scenario[]; details?: boolean }

const record = (properties: Record<string, unknown>, required = Object.keys(properties)) =>
    ({ type: 'object', required, properties, additionalProperties: false });
const list = (items: unknown) => ({ type: 'array', minItems: 1, items });
const expr = { $ref: '#/$defs/expr' };
const name = { type: 'string', minLength: 1 };
const index = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
// Match machine evidence only. Root-level schema failures use an empty path.
const rootPath = { ...pathSchema, minItems: 0 };
const params = { type: 'object', minProperties: 1 };
const parameter = record({ path: rootPath, keyword: name, params }, ['path', 'keyword']);
const schemaIssue = record({ keyword: name, instancePath: { type: 'string' }, schemaPath: name, params }, ['keyword']);
const operand = { ...record({ kind: { enum: ['parameter', 'field', 'value'] }, path: rootPath,
    before: { type: 'boolean' }, value: {} }, []), minProperties: 1 };
const condition = { $ref: '#/$defs/condition' };
const boolean = { type: 'boolean' };
export const conditionFields = {
    comparison: { left: operand, right: operand, operator: { enum: ['eq', 'ne', 'lt', 'gt', 'lte', 'gte'] } },
    any: { conditions: list(condition) }, function: { id: name, expected: boolean }, value: { operand, expected: boolean },
};
const conditionSchema = { anyOf: Object.entries(conditionFields).map(([kind, fields]) =>
    ({ ...record({ kind: { const: kind }, ...fields }, []), minProperties: 1 })) };
const reason = record({ code: name, action: name, rule: name, operation: index, path: pathSchema,
    member: rootPath, condition, parameters: list(parameter), errors: list(schemaIssue),
    cause: { $ref: '#/$defs/reason' } }, ['code']);
const step = record({
    stage: { enum: ['before', 'after'] }, input: { type: 'array', items: { type: 'object' } }, prepared: {},
    expect: { oneOf: [record({ success: list({ anyOf: [expr, record({ path: pathSchema, exists: { type: 'boolean' } })] }) }),
        record({ reject: list(reason) })] },
}, ['stage', 'input', 'expect']);
const scenario = record({ name, opening: index, state: { type: 'object' }, steps: list(step) }, ['name', 'steps']);

const schema = {
    ...record({ cases: list(scenario), details: { type: 'boolean' } }, ['cases']),
    $defs: { reason, condition: conditionSchema, expr: { anyOf: [
        record({ literal: {} }), record({ get: pathSchema }), record({ before: pathSchema }),
        record({ op: { enum: operators }, args: list(expr) }),
    ] } },
};
let validate: ValidateFunction<Request> | undefined;

function check(item: Assertion, at: Path) {
    if ('exists' in item) {pathOf(item.path); return;}
    if (item.get || item.before) {pathOf(item.get ?? item.before);}
    if (item.op && !validArity(item.op, item.args!.length)) {reject('expression-arity', { path: at, operation: item.op });}
    item.args?.forEach((arg, i) => check(arg, [...at, 'args', String(i)]));
}

export function parseRequest(value: unknown): Request {
    validate ??= new Ajv({ strict: true, ownProperties: true }).compile<Request>(schema);
    const request: unknown = clone(value);
    assertJson(request);
    if (!validate(request)) {reject('verification-request', { errors: clone(validate.errors) });}
    for (const [i, item] of request.cases.entries()) {
        const at = ['cases', String(i)];
        if (item.state && item.opening !== undefined) {reject('verification-start', { path: at });}
        item.steps.forEach(({ expect }, j) => {
            if ('success' in expect) {
                expect.success.forEach((assertion, k) => check(assertion, [...at, 'steps', String(j), 'expect', 'success', String(k)]));
            }
        });
    }
    return request;
}
