import type { Json } from '../types.js';
import { equal } from '../engine/data.js';

type Value = Json | undefined;
type Failure = (index: number, reason: 'number' | 'sequence' | 'zero') => never;
type Operation = (values: Value[], fail: Failure) => Json;
const numeric = (arity: number, result: 'number' | 'boolean', evaluate: (numbers: number[]) => Json) =>
    ({ arity, result, input: 'numbers', mode: 'eager', run(values: Value[], fail: Failure) {
        return evaluate(values.map((value, i) => typeof value === 'number' && Number.isFinite(value) ? value : fail(i, 'number')));
    } } as const);
const compare = (negate: boolean) => ({ arity: 2, result: 'boolean', input: 'any', mode: 'eager',
    run: ([a, b]: Value[]) => equal(a, b) !== negate } as const);
export const sequence = (v: Value): v is Json[] | string => Array.isArray(v) || typeof v === 'string';

// Zero arity here means one or more operands. Only eager, pure operations
// have a run function. Lazy branches and direct length reads stay observable.
export const operations = {
    add: numeric(0, 'number', xs => xs.reduce((a, b) => a + b, 0)),
    subtract: numeric(2, 'number', ([a, b]) => a - b),
    multiply: numeric(0, 'number', xs => xs.reduce((a, b) => a * b, 1)),
    divide: { arity: 2, result: 'number', input: 'numbers', mode: 'eager',
        run([a, b]: Value[], fail: Failure) {
            if (typeof b !== 'number' || !Number.isFinite(b)) {return fail(1, 'number');}
            if (b === 0) {return fail(1, 'zero');}
            return typeof a === 'number' && Number.isFinite(a) ? a / b : fail(0, 'number');
        } },
    min: numeric(0, 'number', xs => Math.min(...xs)),
    max: numeric(0, 'number', xs => Math.max(...xs)),
    eq: compare(false), ne: compare(true),
    lt: numeric(2, 'boolean', ([a, b]) => a < b),
    lte: numeric(2, 'boolean', ([a, b]) => a <= b),
    gt: numeric(2, 'boolean', ([a, b]) => a > b),
    gte: numeric(2, 'boolean', ([a, b]) => a >= b),
    and: { arity: 0, mode: 'short', stop: false, result: 'boolean' },
    or: { arity: 0, mode: 'short', stop: true, result: 'boolean' },
    not: { arity: 1, result: 'boolean', input: 'any', mode: 'eager', run: ([a]: Value[]) => !a },
    if: { arity: 3, mode: 'branch' },
    length: { arity: 1, result: 'integer', input: 'sequence', mode: 'eager',
        run: ([a]: Value[], fail: Failure) => sequence(a) ? a.length : fail(0, 'sequence') },
    includes: { arity: 2, result: 'boolean', input: 'sequence', mode: 'eager',
        run: ([a, b]: Value[], fail: Failure) => !sequence(a) ? fail(0, 'sequence') :
            typeof a === 'string' ? a.includes(String(b)) : a.some(item => equal(item, b)) },
} as const satisfies Record<string, { arity: number } & (
    { mode: 'eager'; result: 'integer' | 'number' | 'boolean'; input: 'numbers' | 'any' | 'sequence'; run: Operation }
    | { mode: 'short'; stop: boolean; result: 'boolean' } | { mode: 'branch' })>;

export const operation = (op?: string) => op && Object.hasOwn(operations, op) ? operations[op as keyof typeof operations] : undefined;
