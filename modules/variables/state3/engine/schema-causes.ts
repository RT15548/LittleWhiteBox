import type { ErrorObject } from 'ajv';
import type { Schema } from '../types.js';
import { declarationPath, fieldDeclarations, pointerPath } from '../definition/schema-fields.js';
import type { InputRef } from './value-origins.js';

interface Cause { index: number; inputs: InputRef[] }

function together(causes: Cause[]): Cause {
    return causes.find(cause => !cause.inputs.length)
        ?? { index: causes[0].index, inputs: causes.flatMap(cause => cause.inputs) };
}

function branchLookup(schema: Schema, { keyword, instancePath, schemaPath }: ErrorObject) {
    const path = pointerPath(instancePath);
    const alternatives = fieldDeclarations(schema, path).map(node => node[keyword]).filter(Array.isArray);
    return (child: ErrorObject) => {
        if (child.instancePath !== instancePath && !child.instancePath.startsWith(instancePath + '/')) {return -1;}
        if (child.schemaPath.startsWith(schemaPath + '/')) {
            return Number(child.schemaPath.slice(schemaPath.length + 1).split('/')[0]);
        }
        if (alternatives.length !== 1) {return -1;}
        const relative = pointerPath(child.instancePath).slice(path.length);
        return alternatives[0].findIndex(branch => declarationPath(schema, relative, branch).some(level =>
            level.some(node => typeof node.$ref === 'string' && child.schemaPath.startsWith(node.$ref + '/'))));
    };
}

// Ajv reports the failing branches before their summary. Keep the errors intact;
// only their repair obligations are alternatives. A referenced branch may name
// its target in schemaPath rather than the use site.
export function schemaCause(schema: Schema, errors: ErrorObject[], inputsAt: (index: number) => InputRef[]): Cause {
    const pending: { error: ErrorObject; cause: Cause }[] = [];
    for (const [index, error] of errors.entries()) {
        const branches = new Map<number, Cause[]>();
        if (error.keyword === 'anyOf' || error.keyword === 'oneOf' && !error.params.passingSchemas) {
            const branchOf = branchLookup(schema, error);
            while (pending.length) {
                const { error: child, cause } = pending.at(-1)!;
                const branch = branchOf(child);
                if (branch < 0) {break;}
                if (!branches.has(branch)) {branches.set(branch, []);}
                branches.get(branch)!.push(cause);
                pending.pop();
            }
        }
        const choices = [...branches.values()].map(group => together(group.reverse())).reverse();
        const cause = choices.length
            ? { index: (choices.find(c => c.inputs.length) ?? choices[0]).index, inputs: choices.flatMap(c => c.inputs) }
            : { index, inputs: inputsAt(index) };
        pending.push({ error, cause });
    }
    return together(pending.map(item => item.cause));
}
