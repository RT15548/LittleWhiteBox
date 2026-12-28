import { PLAN_WRITE, planIssue, validPlanSteps } from '../../shared/plan-contract.js';

const PLAN_AT_COMPACTION = '[Task plan at compaction]';

function readJson(text) {
    try { return JSON.parse(text); } catch { return null; }
}

// Old assistant receipts and checkpoints only contain steps. They are reading
// history, never a new task. Remove this branch when those archives retire.
export function readStoredPlan(value) {
    if (!value || !validPlanSteps(value.steps)) return;
    if (value.goal === undefined && Object.keys(value).length === 1) return { steps: value.steps };
    if (!planIssue(value)) return value;
}

export function recordedPlan(call, receipt) {
    if (call?.name !== PLAN_WRITE || receipt?.toolName !== call.name || receipt.toolCallId !== call.id
        || receipt.error || readJson(receipt.content)?.ok !== true) return;
    return readStoredPlan(readJson(call.arguments));
}

function planValue(snapshot) {
    const value = { ...snapshot };
    delete value.throughUser;
    delete value.inHistory;
    return value;
}

export function projectTaskPlan(messages, snapshot) {
    let plan = snapshot ? planValue(snapshot) : { steps: [] };
    let skipUser = snapshot?.throughUser === true;
    let written = false;
    let calls = new Map();
    for (const message of messages) {
        if (message.approvalRequest || message.streaming) continue;
        if (message.role === 'user') {
            calls.clear();
            if (!skipUser && (plan.goal || plan.steps.every(step => step.status === 'completed'))) plan = { steps: [] };
            skipUser = false;
        } else if (message.role === 'assistant') {
            calls = new Map((message.toolCalls || []).filter(call => call.name === PLAN_WRITE).map(call => [call.id, call]));
        } else if (message.role === 'tool' && message.toolName === PLAN_WRITE) {
            const next = recordedPlan(calls.get(message.toolCallId), message);
            calls.delete(message.toolCallId);
            if (!next) continue;
            plan = next;
            written = true;
        }
    }
    return { plan, steps: plan.steps, written };
}

export function taskPlanSnapshot(plan, retained, { throughUser = false } = {}) {
    if (!plan.steps.length) return undefined;
    const inHistory = projectTaskPlan(retained).written;
    return { ...planValue(plan), ...(throughUser ? { throughUser } : {}), ...(inHistory ? { inHistory } : {}) };
}

// A cut can span the previous turn and the active one. A prefix-only cut
// stores the same plan on both sides of its undo boundary.
export function archivedPlans({ plan, turnStart }) {
    const snapshots = [];
    if (!turnStart?.prefixOnly && turnStart?.plan?.goal) snapshots.push(turnStart.plan);
    if (plan?.steps?.length) snapshots.push(planValue(plan));
    return snapshots.map(readStoredPlan).filter(Boolean);
}

export function taskPlanCheckpointText(snapshot) {
    if (!snapshot?.steps.length || snapshot.inHistory) return '';
    if (snapshot.goal) {
        const { goal, status, reason, criteria, steps } = snapshot;
        return PLAN_AT_COMPACTION + '\n' + JSON.stringify({ goal, status, reason, criteria, steps });
    }
    return [PLAN_AT_COMPACTION, ...snapshot.steps.map(({ status, content }) => `- [${status}] ${content}`)].join('\n');
}
