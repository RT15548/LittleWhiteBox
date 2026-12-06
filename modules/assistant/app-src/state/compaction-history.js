import { taskPlanSnapshot } from './task-plan.js';

// Session-owned checkpoints. Only the most recent successful checkpoint is model context.
const isSuccessfulCheckpoint = record => typeof record.summary === 'string';

export function checkpointText(record) {
    if (!record?.summary) return '';
    return [record.summary, ...(record.drawingHandoffs || []).map(handoff => JSON.stringify(handoff))].join('\n');
}

export function currentHistorySummary(state) {
    return checkpointText(currentCheckpoint(state));
}

export function currentCheckpoint(state) {
    return state.compactions?.findLast(isSuccessfulCheckpoint);
}

// Messages record which checkpoints already existed when they were appended.
// This preserves marker order through pruning, editing and reloading without storing old tool bodies.
export function compactionPosition(state) {
    const count = state.compactions?.length || 0;
    return count ? { compactionEpoch: count } : {};
}

export function isTimelineCompaction(record) {
    return record.before !== undefined || !!record.error || !!record.skipped;
}

// Messages before this user predate every marker we remove, so their epochs stay valid.
export function rewindUserTurn(state, userIndex, keepUser) {
    const epoch = state.messages[userIndex].compactionEpoch || 0;
    const records = state.compactions || [];
    const compactions = records.slice(0, epoch);
    const messages = state.messages.slice(0, userIndex + Number(keepUser));
    let prior, archivedSkillIds = state.archivedSkillIds;
    for (const record of records.slice(epoch)) {
        if (record.turnStart) {
            if (typeof record.turnStart.summary === 'string') {
                prior = { summary: record.turnStart.summary, steps: record.turnStart.planSteps ?? [] };
            }
            archivedSkillIds = record.turnStart.archivedSkillIds;
            break;
        }
        if (isSuccessfulCheckpoint(record)) {
            prior = { summary: checkpointText(record), steps: record.plan?.steps ?? [] };
        }
    }
    if (prior) {
        const plan = taskPlanSnapshot(prior.steps, messages);
        compactions.push({ summary: prior.summary, ...(plan ? { plan } : {}) });
    }
    return { messages, compactions, archivedSkillIds };
}

export function restoreCompactions(session) {
    // Released sessions stored just the latest summary, without a timeline position or token counts.
    return session?.compactions ?? (session?.historySummary ? [{ summary: session.historySummary }] : []);
}
