import type { AgentChatInput } from '../../../agent-core/public-api.js';
import type { ValidateFunction } from 'ajv';
import type { Compiled, Failure, JsonObject, SubmissionItem, UpdateStage } from '../types.js';
import { reject } from '../engine/diagnostics.js';
import { inspectInput } from '../engine/input.js';
import { checkOperands, SUBMIT_TOOL } from './tools.js';
import type { Submission } from './updater.js';

/** Only the last decoded, rejected batch is addressable. Indices are local to this draft. */
export interface Draft { id: number; items: unknown[]; errors: unknown[]; validate?: ValidateFunction }

// A simplified call validates only the newly supplied items. Until every
// retained item is valid, diagnose the merged draft without preparing it.
export function rejectedSubmission(submission: Submission, validate: ValidateFunction, compiled: Compiled, stage: UpdateStage): {
    point: 'input' | 'submission'; result: Failure;
} {
    const checked = inspectInput(structuredClone(submission.state), compiled, stage, checkOperands);
    let schemaOnly = false;
    const items = submission.state.map((item, operation): SubmissionItem => {
        const feedback = checked.ok ? undefined : checked.items?.[operation];
        const issues = feedback?.diagnostics ?? [];
        if (feedback && issues.some(issue => issue.code !== 'model-submission')) {return feedback;}
        // Conversions postpone the engine's parameter check. A bad annotation
        // must not hide a separate schema-only error on the same raw input.
        let probe = item;
        if (issues.some(issue => issue.reason === 'invalid-reason')) {
            const { reason: _reason, ...operands } = item as JsonObject;
            probe = operands;
        }
        if (validate({ ...submission, state: [probe] })) {return feedback ?? { item, status: 'static-passed' };}
        schemaOnly = true;
        // The schema offers every action as an alternative. Prefer errors on
        // the supplied fields over missing keys from unrelated alternatives.
        const errors = new Map();
        for (const { instancePath, keyword, params } of validate.errors ?? []) {
            const path = instancePath.slice('/state/0'.length);
            if (path && path !== '/op' && path !== '/action') {errors.set(path, { instancePath: path, keyword, params });}
        }
        return { item, status: 'rejected', diagnostics: [...issues, {
            code: 'model-submission', reason: 'invalid-arguments', operation, errors: [...errors.values()],
        }] };
    });
    // When every refusal came from the engine, preserve the exact same
    // neighbour statuses and evidence as an ordinary write and its replay.
    if (!schemaOnly && !checked.ok) {return { point: 'input', result: checked };}
    const diagnostics = items.flatMap(item => item.diagnostics ?? []);
    if (!diagnostics.length) {reject('model-submission', { reason: 'invalid-arguments' });}
    return { point: 'submission', result: { ok: false, diagnostics, items } };
}

export function revise(draft: Draft, patch: JsonObject, state: unknown[]) {
    const invalid = () => reject('model-submission', { reason: 'invalid-patch', draft: draft.id });
    if (!patch || patch.draft !== draft.id || Object.keys(patch).some(k => !['draft', 'targets', 'remove'].includes(k))) {return invalid();}
    const { targets, remove = [] } = patch;
    if (!Array.isArray(targets) || targets.length !== state.length || !Array.isArray(remove) || !state.length && !remove.length) {return invalid();}
    const positions = new Map<number, unknown>(), inserts = new Map<number, unknown[]>();
    const valid = (n: unknown, end = false): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < draft.items.length + Number(end);
    for (const index of remove) {
        if (!valid(index) || positions.has(index)) {return invalid();}
        positions.set(index, undefined);
    }
    for (const [i, target] of targets.entries()) {
        if (!target || typeof target !== 'object' || Array.isArray(target) || Object.keys(target).length !== 1) {return invalid();}
        const { replace, before } = target;
        if (valid(replace) && !positions.has(replace)) {positions.set(replace, state[i]);}
        else if (valid(before, true)) {
            if (!inserts.has(before)) {inserts.set(before, []);}
            inserts.get(before)!.push(state[i]);
        } else {return invalid();}
    }
    const merged: unknown[] = [];
    for (let i = 0; i <= draft.items.length; i++) {
        for (const item of inserts.get(i) ?? []) {merged.push(item);}
        const item = positions.has(i) ? positions.get(i) : draft.items[i];
        if (item !== undefined) {merged.push(item);}
    }
    return merged;
}

export function revisionTask(base: AgentChatInput, draft: Draft, review: boolean, errors?: unknown[]): AgentChatInput {
    const index = { type: 'integer', minimum: 0 };
    const patch = {
        type: 'object', required: ['draft', 'targets'], additionalProperties: false,
        description: 'Optional partial revision. Omit patch for a complete replacement. All positions refer to the numbered original draft, even when removing items.',
        properties: {
            draft: { type: 'integer', enum: [draft.id] },
            targets: { type: 'array', description: 'One position per new item in state: replace that index or insert before it. For deletion alone use empty targets and state.',
                items: { type: 'object', additionalProperties: false, properties: { replace: index, before: { ...index, description: 'Use the draft length to append.' } } } },
            remove: { type: 'array', items: index, description: 'Indices to delete. Each original can be removed or replaced once.' },
        },
    };
    const tools = base.tools?.map(tool => {
        if (tool.function.name !== SUBMIT_TOOL) {return tool;}
        const parameters = tool.function.parameters;
        return { ...tool, function: { ...tool.function, parameters: { ...parameters, properties: { ...parameters.properties as JsonObject, patch } } } };
    });
    const data = { draft: draft.id, errors: draft.errors, patchErrors: errors };
    return { ...base, tools, messages: [...base.messages, { role: 'user', content: [
        'This draft was rejected. None of its items took effect. The values in the guide still apply.',
        review ? 'Recheck the proposed corrections against review.entries and update findings for the whole proposal.'
            : 'Recheck the entire passage, including costs and effects covered by actions. Apply the noChangeReason requirement to the merged batch.',
        'You may also change or remove passed items. Static checks do not guarantee execution. Unchecked items have not run.',
        'Only the draft below is editable. Use its zero-based indices. Each target has exactly one key: replace or before.',
        'Call write once. With patch, send only changed items in state; untouched items keep their order. Without patch, send the full replacement. The complete result will be validated together.',
    ].join(' ') + '\n\n' + JSON.stringify(data) }] };
}
