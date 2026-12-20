import type { Compiled, Json, Path, Source, UpdateStage } from '../types.js';
import { allowsStage, directWriteIssue } from '../definition/stages.js';
import { managedMembers, matches } from '../definition/creation-payloads.js';
import { changes, equal, getAt } from './data.js';
import { covers, intersects } from '../definition/references.js';
import { reject } from './diagnostics.js';

function isEmptyCollection(compiled: Compiled, path: Path, value?: Json) {
    return !!value && typeof value === 'object' && !Object.keys(value).length && managedMembers(compiled.plan).some(scope =>
        scope.kind === (Array.isArray(value) ? 'items' : 'each') &&
        scope.pattern.length === path.length + 1 && covers(scope.pattern.slice(0, -1), path));
}

export function checkDirectWrite(compiled: Compiled, path: Path, stage: UpdateStage, value?: Json) {
    // Authority over an empty container does not let the caller remove members.
    const issue = directWriteIssue(compiled.plan, path, stage, isEmptyCollection(compiled, path, value) ? covers : undefined);
    if (issue) {reject(issue.code, { ...issue, stage, blame: 'input' });}
}

export function checkAction(compiled: Compiled, id: string, stage?: UpdateStage) {
    const action = compiled.actions.get(id);
    if (!action) {reject('action-missing', { action: id });}
    if (!allowsStage(compiled.plan, action, stage)) {
        reject('action-other-stage', { action: id, actionTitle: action.title, stage,
            allowedStages: compiled.plan.updates.filter(candidate => allowsStage(compiled.plan, action, candidate)) });
    }
    return action;
}

export interface WriteAuthority {
    source: Source;
    stage?: UpdateStage;
    origin?: Path;
    blame: 'input' | 'definition';
    structural?: { kind: 'create' | 'remove'; path: Path };
    shifted: Path[];
}

function checkStructure(compiled: Compiled, before: Json | undefined, after: Json | undefined, base: Path, authority: WriteAuthority) {
    // An optional container may itself be a member through a different scope.
    // Scan the entire actual write, exempting just the admitted address.
    const creation = authority.structural?.kind === 'create' ? authority.structural.path : undefined;
    for (const scope of managedMembers(compiled.plan)) {
        if (scope.pattern.length < base.length || !intersects(base, scope.pattern)) {continue;}
        const pattern = scope.pattern.slice(base.length);
        const previous = new Map([...matches(before, pattern)].map(suffix => [JSON.stringify(suffix), suffix]));
        const next = new Map([...matches(after, pattern)].map(suffix => [JSON.stringify(suffix), suffix]));
        for (const [key, suffix] of [...previous, ...next]) {
            const path = [...base, ...suffix];
            if (!previous.has(key) && creation && equal(path, creation)) {continue;}
            if (!previous.has(key) || !next.has(key) || authority.shifted.some(slot => intersects(slot, path))) {
                return { path, collection: path.slice(0, -1), scope: scope.name, ...(creation ? { creation } : {}) };
            }
        }
    }
}

/** Each operation is checked before the next one can overwrite its effects. */
export function authorize(compiled: Compiled, before: Json | undefined, after: Json | undefined, base: Path, authority: WriteAuthority) {
    const { source, stage, origin, blame, structural, shifted } = authority;
    const edits = changes(before, after, base);
    // The removed member's subtree exits together. Shifted members keep their own values and rules.
    if (structural?.kind === 'remove') {return edits;}
    const detail = { source: source.kind, actor: source.id ?? 'direct', ...(source.id ? { rule: source.id } : {}), ...(stage ? { stage } : {}), ...(origin ? { origin } : {}), blame };
    const structure = checkStructure(compiled, before, after, base, authority);
    if (structure) {reject('scope-structure', { ...structure, ...detail });}
    for (const change of edits) {
        const shell = change.before === undefined && isEmptyCollection(compiled, change.path, change.after) ||
            change.after === undefined && isEmptyCollection(compiled, change.path, change.before);
        if (source.kind === 'input') {
            // Parent replacement may preserve protected children. Check the actual leaves here.
            const issue = directWriteIssue(compiled.plan, change.path, stage, shell ? covers : intersects);
            if (issue) {reject(issue.code, { ...detail, ...issue });}
        } else {
            const blockedBy = structural?.kind === 'create' || shell ? covers : intersects;
            const derived = compiled.plan.rules.find(rule => rule.kind === 'derive' && blockedBy(rule.path, change.path));
            if (derived) {reject('derived-write', { ...detail, path: change.path, rule: derived.id });}
        }
    }
    // Equal values at shifted addresses can still conceal a change of position.
    for (const path of shifted) {
        if (source.kind === 'input' && stage) {
            const issue = directWriteIssue(compiled.plan, path, stage);
            if (issue) {reject(issue.code, { ...detail, ...issue });}
        } else if (source.kind === 'input') {
            const suffix = path.slice(base.length);
            const moved = [...changes(undefined, getAt(before, suffix), path), ...changes(undefined, getAt(after, suffix), path)];
            for (const change of moved) {
                const issue = directWriteIssue(compiled.plan, change.path, undefined);
                if (issue) {reject(issue.code, { ...detail, ...issue });}
            }
        } else {
            const derived = compiled.plan.rules.find(rule => rule.kind === 'derive' && intersects(rule.path, path));
            if (derived) {reject('derived-write', { ...detail, path, rule: derived.id });}
        }
    }
    return edits;
}
