import type { BeforeUpdate, Condition, ConditionValue, Diagnostic, Receipt, Snapshot, SwipeRecord } from '../types.js';
import { displayChanges } from '../engine/delta-view.js';
import { hasFunctionCondition } from '../engine/expressions.js';
import { shortOperand } from '../engine/diagnostic-facts.js';
import { effectiveDelta, settlementRange, recordResult } from './history.js';
import { modelSource } from '../definition/stages.js';

export const beforeReceipt = (record?: SwipeRecord): Receipt | undefined => record?.entries.find(entry => entry.source === modelSource('before'));

// A user receipt survives the page and feeds prose again on regeneration.
// Keep short scalar reasons, never a submitted object, script context or provider body.
function briefOperand({ kind, value, before, name, path }: ConditionValue): ConditionValue {
    const operand: ConditionValue = { kind };
    if (name) {operand.name = name.slice(0, 64);}
    if (before) {operand.before = true;}
    if (path && JSON.stringify(path).length <= 96) {operand.path = path;}
    if (value !== undefined) {operand.value = value;}
    return shortOperand(operand);
}

const CONDITION_LIMIT = 1024;
function briefCondition(condition: Condition, limit = CONDITION_LIMIT): Condition {
    switch (condition.kind) {
        case 'function': {
            const item = { ...condition, description: condition.description.slice(0, 256) };
            // A concrete refusal is more useful to prose than generic author notes.
            if (item.denial && JSON.stringify(item).length > limit) {item.description = '';}
            return item;
        }
        case 'comparison': return { ...condition, left: briefOperand(condition.left), right: briefOperand(condition.right) };
        case 'value': return { ...condition, operand: briefOperand(condition.operand) };
        case 'any': {
            const conditions: Condition[] = [];
            const summary: Condition = { kind: 'any', conditions, omitted: condition.conditions.length };
            let remaining = limit - JSON.stringify(summary).length;
            const kept = new Map<Condition, Condition>();
            for (const priority of [true, false]) {
                for (const child of condition.conditions) {
                    if (hasFunctionCondition(child, true) !== priority) {continue;}
                    const separator = Number(kept.size > 0);
                    const item = briefCondition(child, remaining - separator);
                    const size = JSON.stringify(item).length + separator;
                    if (size > remaining || item.kind === 'any' && !item.conditions.length) {continue;}
                    remaining -= size;
                    kept.set(child, item);
                }
            }
            for (const child of condition.conditions) {if (kept.has(child)) {conditions.push(kept.get(child)!);}}
            if (conditions.length === condition.conditions.length) {delete summary.omitted;}
            else {summary.omitted = condition.conditions.length - conditions.length;}
            return summary;
        }
    }
}

export function savedBefore(update: BeforeUpdate): BeforeUpdate {
    const issue = update.diagnostics[0];
    if (!issue) {return structuredClone(update);}
    const { code, action, actionTitle, operation, reason } = issue;
    const brief: Diagnostic = { code };
    if (typeof operation === 'number') {brief.operation = operation;}
    if (typeof action === 'string' && action.length <= 128) {brief.action = action;}
    if (actionTitle) {brief.actionTitle = actionTitle.slice(0, 128);}
    if (typeof reason === 'string' && reason.length <= 96) {brief.reason = reason;}
    if (code === 'extension-execution' && issue.extension === 'prepare') {brief.extension = 'prepare';}
    if (code === 'model-request' || code === 'model-delivery-unknown') {
        const cause = issue.cause as Diagnostic | undefined;
        if (cause) {brief.cause = { code: cause.code.slice(0, 96), status: cause.status };}
    }
    if (update.outcome === 'rejected' && issue.condition) {
        const condition = briefCondition(issue.condition);
        if (JSON.stringify(condition).length <= CONDITION_LIMIT) {brief.condition = structuredClone(condition);}
    }
    return { inputDigest: update.inputDigest, outcome: update.outcome, diagnostics: [brief] };
}

export function beforeFloorOutcome(snapshot: Snapshot, index: number) {
    const record = snapshot.records[index], receipt = beforeReceipt(record);
    if (!receipt?.beforeUpdate) {return;}
    // Only the action and its committed script belong to the prose handoff.
    // Earlier edits are its input. Later ones must not rewrite its outcome.
    const { start, end } = settlementRange(record.entries, record.entries.indexOf(receipt));
    if (end === start + 1) {return beforeOutcome(receipt);}
    const result = recordResult(snapshot.state, snapshot.records, index, { start, end });
    return result?.receipt?.beforeUpdate ? beforeOutcome(result.receipt) : undefined;
}

/** The same saved outcome feeds prose and the after updater. No second copy of state. */
export function beforeOutcome(receipt: Receipt) {
    return { outcome: receipt.beforeUpdate!.outcome, changes: displayChanges(effectiveDelta(receipt)),
        actions: receipt.actions, diagnostics: receipt.beforeUpdate!.diagnostics.map(issue => {
            const detail = { ...issue }; delete detail.actionTitle; return detail;
        }) };
}
