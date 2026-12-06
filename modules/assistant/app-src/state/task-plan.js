import { PLAN_WRITE, validPlanSteps } from '../../shared/plan-contract.js';

const PLAN_AT_COMPACTION = '[Task plan at compaction]';

function readJson(text) {
    try { return JSON.parse(text); } catch { return null; }
}

// A successful receipt, not a proposed call, advances the plan. Call IDs only
// identify a call inside the current assistant batch.
export function projectTaskPlan(messages, snapshot) {
    let steps = snapshot?.steps ?? [];
    let skipUser = snapshot?.throughUser === true;
    let written = false;
    let calls = new Map();
    for (const message of messages) {
        if (message.approvalRequest || message.streaming) continue;
        if (message.role === 'user') {
            calls.clear();
            if (!skipUser && steps.length && steps.every(step => step.status === 'completed')) steps = [];
            skipUser = false;
        } else if (message.role === 'assistant') {
            calls = new Map((message.toolCalls || []).filter(call => call.name === PLAN_WRITE).map(call => [call.id, call]));
        } else if (message.role === 'tool' && message.toolName === PLAN_WRITE) {
            const call = calls.get(message.toolCallId);
            calls.delete(message.toolCallId);
            if (!call || readJson(message.content)?.ok !== true) continue;
            const next = readJson(call.arguments)?.steps;
            if (!validPlanSteps(next)) continue;
            steps = next;
            written = true;
        }
    }
    return { steps, written };
}

export function taskPlanSnapshot(steps, retained, { throughUser = false } = {}) {
    if (!steps.length) return undefined;
    const inHistory = projectTaskPlan(retained).written;
    return { steps, ...(throughUser ? { throughUser } : {}), ...(inHistory ? { inHistory } : {}) };
}

export function taskPlanCheckpointText(snapshot) {
    if (!snapshot?.steps.length || snapshot.inHistory) return '';
    return [PLAN_AT_COMPACTION, ...snapshot.steps.map(({ status, content }) => `- [${status}] ${content}`)].join('\n');
}
