import type { Diagnostic, EvaluationContext, Expression, Json, Path } from '../types.js';
import { contains, getAt } from './data.js';
import { contributors, responsibility, type Evidence, type ValueOrigins } from './value-origins.js';

export interface StateRead {
    path: Path;
    before?: boolean;
    aspect?: 'length' | 'exists';
}

interface Observation extends StateRead {
    at: Path;
    parameter?: boolean;
    opaque?: boolean;
}

/** A valid length is a count. An invalid operand is the field itself. */
export function observeState(state: Json | undefined, { path, aspect }: StateRead) {
    const value = getAt(state, path);
    if (aspect === 'exists') {return { path, value: value !== undefined };}
    if (aspect === 'length' && (Array.isArray(value) || typeof value === 'string')) {
        return { path: [...path, 'length'], value: value.length };
    }
    return { path, value };
}

/** One evaluated expression. Re-resolve only its sources on an equal-value handoff. */
export class EvaluationReads {
    readonly reads: Observation[] = [];
    private selected?: Map<Expression, Expression>;
    private state?: ValueOrigins;
    private parameters?: ValueOrigins;

    constructor(context: EvaluationContext) {
        this.state = context.origins;
        this.parameters = context.parameters;
    }

    record(read: Observation) {this.reads.push(read);}

    branch(condition: Expression, result: Expression) {
        (this.selected ??= new Map()).set(condition, result);
    }

    private lookup(read: Observation): Evidence {
        if (read.before || read.opaque) {return {};}
        const index = read.parameter ? this.parameters : this.state;
        return index?.read(read.path, read.aspect) ?? {};
    }

    value(expression: Expression): Evidence {
        const actual = this.reads.filter(read => !read.before && !read.opaque && read.aspect !== 'exists');
        // An if forwards its chosen operand. Keep the operand's sparse overrides
        // unless a different submitted input can change the selected branch.
        let result = expression;
        while (this.selected?.has(result)) {result = this.selected.get(result)!;}
        if (result.call) {return {};}
        if (result.get || result.param) {
            const leaf = actual.at(-1);
            if (leaf && actual.slice(0, -1).every(read => !contributors(this.lookup(read)).length)) {
                return this.lookup(leaf);
            }
        }
        return { computed: actual.flatMap(read => contributors(this.lookup(read))) };
    }

    failure(issue: Diagnostic) {
        const at = Array.isArray(issue.expressionPath) ? issue.expressionPath as Path : [];
        const operand = typeof issue.operand === 'number' ? [...at, 'args', String(issue.operand)] : at;
        const reads = this.reads.filter(read => read.aspect !== 'exists' && contains(operand, read.at));
        return responsibility(reads.flatMap(read => contributors(this.lookup(read))));
    }
}
