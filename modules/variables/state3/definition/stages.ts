import type { Action, Diagnostic, Pattern, Policy, UpdateStage } from '../types.js';
import { covers, intersects } from './references.js';
import { reject } from '../engine/diagnostics.js';

export const modelSource = (stage: UpdateStage) => `model:${stage}`;
export function allowsStage(definition: Pick<Policy, 'updates'>, item: { stages?: UpdateStage[] }, stage?: UpdateStage): boolean {
    return stage === undefined || definition.updates.includes(stage) && (item.stages ?? definition.updates).includes(stage);
}
export function checkStages(definition: Policy & { actions: Action[] }) {
    const check = (item: { stages?: UpdateStage[] }, detail: { action?: string; path?: Pattern }) => {
        if (definition.updates.length > 1 && !item.stages) {reject('stage-missing', detail);}
        if (item.stages?.some(stage => !definition.updates.includes(stage))) {reject('stage-unknown', detail);}
    };
    definition.actions.forEach(action => check(action, { action: action.id }));
    definition.access.filter(entry => entry.direct).forEach(entry => check(entry, { path: entry.path }));
}
function directPolicy(definition: Policy, stage?: UpdateStage) {
    const blocked: { path: Pattern; code: string; rule?: string }[] = [
        ...definition.rules.filter(rule => rule.kind === 'derive').map(rule => ({ path: rule.path, rule: rule.id, code: 'derived-write' })),
        ...definition.access.filter(entry => !entry.direct || !allowsStage(definition, entry, stage))
            .map(entry => ({ path: entry.path, code: 'direct-not-allowed' })),
    ];
    return {
        allowed: definition.access.filter(entry => entry.direct && allowsStage(definition, entry, stage)),
        blocked,
    };
}
function permits(policy: ReturnType<typeof directPolicy>, path: Pattern, blockedBy: typeof intersects) {
    return policy.allowed.some(entry => covers(entry.path, path)) && !policy.blocked.some(entry => blockedBy(entry.path, path));
}
/** Permission scopes stay finite even when the state schema has dynamic or recursive fields. */
export function directWriteScopes(definition: Policy, stage?: UpdateStage): { path: Pattern; excluded: Pattern[] }[] {
    const policy = directPolicy(definition, stage);
    return policy.allowed.filter(entry => !policy.blocked.some(blocked => covers(blocked.path, entry.path)))
        .map(entry => ({ path: entry.path, excluded: policy.blocked.filter(blocked => intersects(entry.path, blocked.path)).map(blocked => blocked.path) }));
}
// Tool exposure and staged input validation share the permission policy.
export function directWriteIssue(definition: Policy, path: Pattern, stage?: UpdateStage, blockedBy = intersects): Diagnostic | undefined {
    const policy = directPolicy(definition), blocked = policy.blocked.find(entry => blockedBy(entry.path, path));
    if (blocked) {return { code: blocked.code, path, blockedPath: blocked.path, ...(blocked.rule === undefined ? {} : { rule: blocked.rule }) };}
    if (!permits(policy, path, blockedBy)) {return { code: 'direct-not-allowed', path };}
    if (stage && !permits(directPolicy(definition, stage), path, blockedBy)) {
        const allowedStages = definition.updates.filter(candidate => permits(directPolicy(definition, candidate), path, blockedBy));
        return { code: allowedStages.length ? 'direct-other-stage' : 'direct-not-allowed', path, stage, allowedStages };
    }
}
export function canWriteDirect(definition: Policy, path: Pattern, stage?: UpdateStage): boolean {
    return !directWriteIssue(definition, path, stage);
}
