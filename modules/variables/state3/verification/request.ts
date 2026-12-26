import Ajv, { type ValidateFunction } from 'ajv';
import type { Comparison, ConditionValue, Denial, Expression, Json, JsonObject, Path, UpdateStage } from '../types.js';
import { operators, pathSchema, validArity } from '../definition/format.js';
import { assertJson, clone, pathOf } from '../engine/data.js';
import { reject } from '../engine/diagnostics.js';

export type Assertion = Expression | { path: Path; exists: boolean };
// A check selects structural evidence. Display names, descriptions and the
// player's denial message belong to the actual diagnostic, never the request.
type ExpectedOperand = Partial<Pick<ConditionValue, 'kind' | 'path' | 'before'>> & ({ value?: Json; exists?: never } | { exists: boolean; value?: never });
export type ExpectedCondition =
    | { kind?: 'comparison'; operator?: Comparison; left?: ExpectedOperand; right?: ExpectedOperand }
    | { kind?: 'any'; conditions?: ExpectedCondition[] }
    | { kind?: 'function'; id?: string; expected?: boolean; denial?: Pick<Denial, 'code'> }
    | { kind?: 'value'; operand?: ExpectedOperand; expected?: boolean };
interface ExpectedRejection {
    code: string; action?: string; rule?: string; operation?: number; path?: Path; member?: Path;
    condition?: ExpectedCondition; cause?: ExpectedRejection;
    parameters?: { path: Path; keyword: string; params?: JsonObject }[];
    errors?: { keyword: string; instancePath?: string; schemaPath?: string; params?: JsonObject }[];
}
export interface Step {
    stage: UpdateStage; input: Json[]; prepared?: Json;
    expect: { success: Assertion[] } | { reject: ExpectedRejection[] };
}
export interface Scenario { name: string; state?: Json; opening?: number; steps: Step[] }
export interface Invariant { check: Assertion; exceptActions?: string[] }
export interface Exploration {
    stage: UpdateStage; actions?: string[]; samples?: Record<string, JsonObject>; prepared?: Json; limit?: number;
}
export interface Request { cases: Scenario[]; details?: boolean; invariants?: Invariant[]; explore?: Exploration }
export const maxActions = 32;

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
    before: { type: 'boolean' }, value: {}, exists: { type: 'boolean' } }, []),
    minProperties: 1, not: { type: 'object', properties: { value: {}, exists: {} }, required: ['value', 'exists'] } };
const condition = { $ref: '#/$defs/condition' };
const boolean = { type: 'boolean' };
export const conditionFields = {
    comparison: { left: operand, right: operand, operator: { enum: ['eq', 'ne', 'lt', 'gt', 'lte', 'gte'] } },
    any: { conditions: list(condition) }, function: { id: name, expected: boolean, denial: record({ code: name }) }, value: { operand, expected: boolean },
};
const conditionSchema = { anyOf: Object.entries(conditionFields).map(([kind, fields]) =>
    ({ ...record({ kind: { const: kind }, ...fields }, []), minProperties: 1 })) };
const reason = record({ code: name, action: name, rule: name, operation: index, path: pathSchema,
    member: rootPath, condition, parameters: list(parameter), errors: list(schemaIssue),
    cause: { $ref: '#/$defs/reason' } }, ['code']);
const assertion = { anyOf: [expr, record({ path: pathSchema, exists: boolean })] };
const stage = { enum: ['before', 'after'] };
const step = record({
    stage, input: { type: 'array', items: { type: 'object' } }, prepared: {},
    expect: { oneOf: [record({ success: list(assertion) }),
        record({ reject: list(reason) })] },
}, ['stage', 'input', 'expect']);
const scenario = record({ name, opening: index, state: { type: 'object' }, steps: list(step) }, ['name', 'steps']);
const actionNames = { ...list(name), uniqueItems: true };
const explore = record({ stage, actions: { ...actionNames, minItems: 2, maxItems: maxActions },
    samples: { type: 'object', maxProperties: maxActions, additionalProperties: { type: 'object' } },
    prepared: {}, limit: { type: 'integer', minimum: 1, maximum: 32 } }, ['stage']);

const schema = {
    ...record({ cases: list(scenario), details: boolean, explore,
        invariants: list(record({ check: assertion, exceptActions: actionNames }, ['check'])) }, ['cases']),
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
    request.invariants?.forEach((item, i) => check(item.check, ['invariants', String(i), 'check']));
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
