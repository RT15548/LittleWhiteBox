import type { Comparison, Diagnostic, Expression, Json, Path, Schema } from '../types.js';
import { fieldDeclarations } from '../definition/schema-fields.js';
import { contains, equal } from './data.js';
import type { InputRef, ValueOrigins } from './value-origins.js';

const reverse: Record<Comparison, Comparison> = { eq: 'eq', ne: 'ne', gt: 'lt', gte: 'lte', lt: 'gt', lte: 'gte' };
type Limit = ({ op: Comparison; value: Json } | { op: 'in'; value: Json[] }) & { failure?: Diagnostic };
const bounds = { minimum: 'gte', maximum: 'lte', exclusiveMinimum: 'gt', exclusiveMaximum: 'lt' } as const;
export const inputKey = ({ operation, path }: InputRef) => JSON.stringify([operation, path]);

function intersect(current: Json[] | undefined, choices: Json[]) {
    return current ? current.filter(v => choices.some(choice => equal(v, choice))) : choices;
}

// Only direct, unconditional scalar restrictions are evidence for stopping a retry.
// The type and its bounds may be declared on different sides of a reference.
function domain(schema: Schema, path: Path) {
    const fields = fieldDeclarations(schema, path);
    const integer = fields.some(f => f.type === 'integer' && !f.nullable);
    const numeric = integer || fields.some(f => f.type === 'number' && !f.nullable);
    let values: Json[] | undefined;
    const limits: Limit[] = [];
    for (const field of fields) {
        if (Object.hasOwn(field, 'const')) {values = intersect(values, [field.const as Json]);}
        if (Array.isArray(field.enum)) {values = intersect(values, field.enum);}
        if (!numeric) {continue;}
        for (const [keyword, op] of Object.entries(bounds)) {
            const value = field[keyword];
            if (typeof value === 'number') {limits.push({ op, value });}
        }
    }
    return { integer, numeric, values, limits };
}

function rawDomain({ action, path }: InputRef) {
    // The schema validates the converted value, not the input it replaced.
    if (!action || action.input.steps.some(step => contains(step.path, path))) {return;}
    return domain(action.parameters, path);
}

export function fixedInput(ref: InputRef) {
    return rawDomain(ref)?.values?.length === 1;
}

/** Direct scalar comparisons only. Never evaluate an alternative submission. */
function empty(ref: InputRef, limits: Limit[]) {
    const source = rawDomain(ref);
    let candidates = source?.values;
    let low = -Infinity, high = Infinity, openLow = false, openHigh = false;
    const excluded = new Set<unknown>();
    const lower = (n: number, open: boolean) => {
        if (n > low || n === low && open) {low = n; openLow = open;}
    };
    const upper = (n: number, open: boolean) => {
        if (n < high || n === high && open) {high = n; openHigh = open;}
    };
    for (const { op, value } of [...source?.limits ?? [], ...limits]) {
        if (op === 'in') {candidates = intersect(candidates, value); continue;}
        if (op === 'eq') {candidates = candidates ? candidates.filter(v => v === value) : [value];}
        if (op === 'ne') {excluded.add(value);}
        if (typeof value !== 'number') {continue;}
        if (op === 'gt' || op === 'gte') {lower(value, op === 'gt');}
        if (op === 'lt' || op === 'lte') {upper(value, op === 'lt');}
    }
    const numeric = low !== -Infinity || high !== Infinity || source?.numeric;
    if (candidates) {
        return !candidates.some(v => !excluded.has(v) && (!source?.integer || Number.isInteger(v)) &&
            (!numeric || typeof v === 'number' &&
            (openLow ? v > low : v >= low) && (openHigh ? v < high : v <= high)));
    }
    if (source?.integer) {
        low = openLow ? Math.floor(low) + 1 : Math.ceil(low);
        high = openHigh ? Math.ceil(high) - 1 : Math.floor(high);
        openLow = openHigh = false;
    }
    return low > high || low === high && (openLow || openHigh || excluded.has(low));
}

export class InputDomains {
    private groups = new Map<string, { ref: InputRef; limits: Limit[] }>();

    observe(test: Expression, ref?: InputRef, failure?: Diagnostic) {
        if (!ref || !test.op || !Object.hasOwn(reverse, test.op) || test.args?.length !== 2) {return;}
        const [first, second] = test.args;
        const value = first.get ? second.literal : second.get ? first.literal : undefined;
        if (value === undefined || typeof value === 'object' && value !== null) {return;}
        const op = test.op as Comparison;
        this.add(ref, { op: first.get ? op : reverse[op], value, failure });
    }

    observeFields(schema: Schema, origins: ValueOrigins, ref: InputRef, failure: Diagnostic) {
        if (!ref.action || this.groups.has(inputKey(ref))) {return;}
        // A successful sibling write constrains the very same parameter too.
        for (const path of origins.copiesOf(ref)) {
            const { limits, values } = domain(schema, path);
            for (const limit of limits) {this.add(ref, { ...limit, failure });}
            if (values?.every(v => v === null || typeof v !== 'object')) {
                this.add(ref, { op: 'in', value: values, failure });
            }
        }
    }

    private add(ref: InputRef, limit: Limit) {
        const key = inputKey(ref);
        const group = this.groups.get(key) ?? { ref, limits: [] };
        group.limits.push(limit);
        this.groups.set(key, group);
    }

    resolve() {
        for (const { ref, limits } of this.groups.values()) {
            if (!limits.some(limit => limit.failure) || !empty(ref, limits)) {continue;}
            for (const { failure } of limits) {
                if (!failure) {continue;}
                failure.blame = 'definition';
                delete failure.inputs;
                delete failure.parameterInputs;
            }
        }
    }
}
