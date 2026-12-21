import type { Json, Path, Pattern, Plan, Write } from '../types.js';
import { getAt } from '../engine/data.js';
import { reject } from '../engine/diagnostics.js';
import { covers } from './references.js';

export const managedMembers = (plan: Plan) => plan.scopes.filter(scope => scope.body && (scope.kind === 'each' || scope.kind === 'items'));

/**
 * Enumerate a pattern only within the affected subtree.
 *
 * @yields The relative address of each member.
 */
export function* matches(value: Json | undefined, pattern: Pattern, path: Path = []): Generator<Path> {
    if (value === undefined) {return;}
    if (pattern.length === path.length) {yield path; return;}
    const segment = pattern[path.length];
    if (typeof segment === 'string') {
        yield* matches(getAt(value, [segment]), pattern, [...path, segment]);
    } else if (value !== null && typeof value === 'object' && Array.isArray(value) === Boolean(segment.index)) {
        for (const key of Object.keys(value)) {
            yield* matches(getAt(value, [key]), pattern, [...path, key]);
        }
    }
}

function creationPayloadIssue(plan: Plan, member: Pattern, value: Json) {
    for (const scope of managedMembers(plan)) {
        if (scope.pattern.length <= member.length || !covers(scope.pattern.slice(0, member.length), member)) {continue;}
        const relative = matches(value, scope.pattern.slice(member.length)).next().value;
        if (relative) {
            const path = [...member, ...relative];
            return { path, collection: path.slice(0, -1), creation: member, scope: scope.name };
        }
    }
}

export function checkCreationPayload(plan: Plan, effect: Write, paths: Pattern[], rule: string, origin: Path): void {
    if (!('create' in effect) || !Object.hasOwn(effect.value, 'literal')) {return;}
    const key = effect.create.key?.literal;
    for (const path of paths) {
        const member = typeof key === 'string' ? [...path.slice(0, -1), key] : path;
        const issue = creationPayloadIssue(plan, member, effect.value.literal!);
        if (issue) {reject('scope-structure', { ...issue, rule, origin: [...origin, 'value'], blame: 'definition' });}
    }
}
