import type { Expression, Path, EvaluationContext, Json, Schema, Condition, ConditionValue, Comparison } from '../types.js';
import { functionRead } from '../definition/references.js';
import { operation, sequence } from '../definition/operators.js';
import { fieldName } from '../definition/schema-fields.js';
import { assertJson, equal, getAt } from './data.js';
import { diagnostic, reject } from './diagnostics.js';
import { createFunctionRunner } from './functions.js';
import { readPath } from './bindings.js';

export async function evaluate(expression: Expression, context: EvaluationContext, expressionPath: Path = []): Promise<Json | undefined> {
    try {
        const value = await evaluateNode(expression, context, expressionPath);
        context.watch?.value(expressionPath, context.binding?.path, value, expression);
        if (context.evaluated && !context.evaluated.has(expression)) {context.evaluated.set(expression, { value });}
        return value;
    }
    catch (error) {
        const issue = diagnostic(error);
        issue.expressionPath ??= expressionPath;
        const cause = !issue.blame && context.trace ? context.trace.failure(issue) : {};
        reject(issue.code, { ...issue, ...cause });
    }
}

async function evaluateNode(expression: Expression, context: EvaluationContext, expressionPath: Path): Promise<Json | undefined> {
    context.signal?.throwIfAborted();
    if (Object.hasOwn(expression, 'literal')) {return structuredClone(expression.literal);}
    if (expression.during) {
        if (context.window?.id !== expression.during) {return false;}
        if (!expression.role) {return true;}
        const subject = expression.of === 'parent' ? context.binding?.parent : context.binding;
        return !!subject && equal(subject.path, context.window.roles.get(expression.role));
    }
    // A direct length operand observes structure on either snapshot.
    // Computed operands retain their own reads.
    const length = expression.op === 'length';
    const ref = length ? expression.args![0] : expression;
    const field = ref.get ?? ref.before;
    if (field) {
        const at = length ? [...expressionPath, 'args', '0'] : expressionPath;
        const path = await readPath(field, context, at, ref.before ? 'before' : 'current', length ? 'length' : undefined);
        const value = getAt(ref.before ? context.before : context.state, path);
        context.watch?.read(at, context.binding?.path, ref.before ? 'before' : 'get', path, value);
        if (length) {
            if (sequence(value)) {return value.length;}
            reject('expression-type', { operator: 'length', operand: 0, path, actual: value, expected: 'string-or-array',
                actualType: value === null ? 'null' : typeof value });
        }
        context.evaluated?.set(expression, { path, value });
        return value;
    }
    if (expression.param) {
        context.trace?.record({ path: expression.param, at: expressionPath, parameter: true });
        const value = getAt(context.params, expression.param);
        context.watch?.read(expressionPath, context.binding?.path, 'param', expression.param, value);
        return value;
    }
    if (expression.prepared) {
        if (context.prepared === undefined) {reject('prepared-missing', { path: expression.prepared });}
        const value = getAt(context.prepared, expression.prepared);
        context.watch?.read(expressionPath, context.binding?.path, 'prepared', expression.prepared, value);
        return value;
    }
    const args = expression.args || [];
    const child = (index: number) => evaluate(args[index], context, [...expressionPath, 'args', String(index)]);
    // Branches are lazy: inactive rules need not read absent optional state.
    const contract = operation(expression.op);
    if (contract?.mode === 'branch') {
        const choice = await child(0) ? 1 : 2;
        context.watch?.branch(expressionPath, context.binding?.path, 0, choice === 1);
        context.trace?.branch(expression, args[choice]);
        return child(choice);
    }
    if (contract?.mode === 'short') {
        const stop = contract.stop;
        for (let index = 0; index < args.length; index++) {
            const truth = Boolean(await child(index));
            context.watch?.branch(expressionPath, context.binding?.path, index, truth);
            if (truth === stop) {return stop;}
        }
        return !stop;
    }
    const values: (Json | undefined)[] = [];
    for (let index = 0; index < args.length; index++) {values.push(await child(index));}
    if (expression.call) {
        const name = expression.call;
        assertJson(values);
        const runner = context.functions ?? createFunctionRunner();
        try {
            const reads: Path[] = [];
            for (const field of context.bundle.definition.functions[name].reads) {
                reads.push(await readPath(functionRead(field), context, expressionPath, 'function'));
            }
            return await runner.run({ id: name, source: context.bundle.functions[name], input: values, reads, state: context.state,
                beforeState: context.before, signal: context.signal });
        } finally { if (!context.functions) {runner.dispose();} }
    }
    if (!contract) {reject('expression-operation', { operation: expression.op });}
    return contract.run(values, (index, reason) => {
        const value = values[index];
        const detail = { operator: expression.op, operand: index,
            actualType: Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value,
            ...(value === undefined ? {} : { actual: typeof value === 'number' && !Number.isFinite(value) ? String(value) : value }) };
        if (reason === 'zero') {reject('division-zero', detail);}
        return reject('expression-type', { ...detail, expected: reason === 'number' ? 'finite-number' : 'string-or-array' });
    });
}

const inverse: Record<Comparison, Comparison> = { eq: 'ne', ne: 'eq', lt: 'gte', lte: 'gt', gt: 'lte', gte: 'lt' };

/** Called only after requires failed. Preserve lazy branches and explain the required truth value. */
export function explainCondition(expression: Expression, context: EvaluationContext & { evaluated: NonNullable<EvaluationContext['evaluated']> }, parameters: Schema, expected = true): Condition {
    const args = expression.args || [];
    if (expression.op === 'not') {return explainCondition(args[0], context, parameters, !expected);}
    if (expression.op === 'if') {return explainCondition(args[context.evaluated.get(args[0])?.value ? 1 : 2], context, parameters, expected);}
    if (expression.op === 'and' || expression.op === 'or') {
        const findOne = (expression.op === 'and') === expected;
        const conditions: Condition[] = [];
        for (const item of args) {
            if (Boolean(context.evaluated.get(item)?.value) === expected) {continue;}
            const condition = explainCondition(item, context, parameters, expected);
            if (findOne) {return condition;}
            conditions.push(condition);
        }
        return { kind: 'any', conditions };
    }
    function operand(item: Expression): ConditionValue {
        const value = context.evaluated.get(item)?.value;
        const ref = item.get ?? item.before;
        const path = ref ? context.evaluated.get(item)?.path : item.param;
        if (!path) {return { kind: 'value', value };}
        const name = fieldName(item.param ? parameters : context.bundle.definition.schema, path);
        const depth = ref ? path.length - (Array.isArray(ref) ? ref.length : ref.path.length) : 0;
        const label = depth && name !== path.join(' → ') ? [...path.slice(0, depth), name].join(' → ') : name;
        return { kind: item.param ? 'parameter' : 'field', path: [...path], name: label, ...(item.before ? { before: true } : {}), value };
    }
    if (expression.op && Object.hasOwn(inverse, expression.op)) {
        const operator = expression.op as Comparison;
        return { kind: 'comparison', operator: expected ? operator : inverse[operator], left: operand(args[0]), right: operand(args[1]) };
    }
    if (expression.call) {return { kind: 'function', id: expression.call, description: context.bundle.definition.functions[expression.call].description, expected };}
    return { kind: 'value', operand: operand(expression), expected };
}
