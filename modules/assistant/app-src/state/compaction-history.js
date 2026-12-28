import { taskPlanSnapshot } from './task-plan.js';
import { activeDrawingHandoffs } from './drawing-handoffs.js';

// Session-owned checkpoints. Only the most recent successful checkpoint is model context.
const isSuccessfulCheckpoint = record => typeof record.summary === 'string';

export function checkpointText(record, retained) {
    if (!record?.summary) return '';
    const handoffs = activeDrawingHandoffs(record.drawingHandoffs, retained);
    return [record.summary, ...handoffs.map(({ images, drawingFailures }) => JSON.stringify({ images, drawingFailures }))].join('\n');
}

// Handoffs are in archive order. The boundary references the prefix, not another copy of the receipts.
export function turnStartCheckpoint(record) {
    const { summary, drawingHandoffCount } = record.turnStart;
    return { summary, ...(drawingHandoffCount ? { drawingHandoffs: record.drawingHandoffs.slice(0, drawingHandoffCount) } : {}) };
}

export function currentHistorySummary(state) {
    return checkpointText(currentCheckpoint(state), state.messages);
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
    // A new task stops pinning the preceding task's receipts, but undo must restore them.
    let inherited = currentCheckpoint({ compactions })?.drawingHandoffs ?? [];
    let prior, previousPlan, archivedSkillIds = state.archivedSkillIds;
    for (const record of records.slice(epoch)) {
        if (record.turnStart) {
            if (typeof record.turnStart.summary === 'string') {
                prior = turnStartCheckpoint(record);
                // Step-only checkpoints predate task goals.
                previousPlan = record.turnStart.plan ?? { steps: record.turnStart.planSteps ?? [] };
            }
            archivedSkillIds = record.turnStart.archivedSkillIds;
            // A later checkpoint may still archive more history before this user.
            if (record.turnStart.prefixOnly) continue;
            break;
        }
        if (isSuccessfulCheckpoint(record)) {
            // A previous rewind already merged the entire boundary.
            inherited = [];
            prior = record;
            previousPlan = record.plan ?? { steps: [] };
        }
    }
    if (prior) {
        const drawingHandoffs = [...inherited, ...prior.drawingHandoffs ?? []];
        const plan = taskPlanSnapshot(previousPlan, messages);
        compactions.push({ summary: prior.summary, ...(drawingHandoffs.length ? { drawingHandoffs } : {}), ...(plan ? { plan } : {}) });
    }
    return { messages, compactions, archivedSkillIds };
}

export function restoreCompactions(session) {
    // Released sessions stored just the latest summary, without a timeline position or token counts.
    return session?.compactions ?? (session?.historySummary ? [{ summary: session.historySummary }] : []);
}
