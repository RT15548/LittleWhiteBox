import type { BeforeUpdate, Definition, Diagnostic, Result, UpdateStage } from '../types.js';
import type { Timeline } from '../runtime/reply-tasks.js';
import { isOpeningReceipt, isPanelReceipt, lastReview } from '../runtime/history.js';
import { COPY, playerErrorText, restorationLabel } from './copy.js';

export function resultStage(result?: Result, stage?: UpdateStage): 'opening' | UpdateStage | undefined {
    return result?.ok && result.receipt && isOpeningReceipt(result.receipt) ? 'opening' : stage;
}

export function brief(text: string, size = 120) {
    const line = text.replace(/\s+/g, ' ').trim();
    return line.length > size ? line.slice(0, size) + '…' : line;
}

export function issueSummary(issue: Diagnostic, definition?: Definition) {
    const reason = issue.code === 'constraint' && issue.description ? String(issue.description) : playerErrorText(issue, definition);
    return [typeof issue.operation === 'number' && COPY.diagnosticStep(issue.operation), reason].filter(Boolean).join(' · ');
}

// The floor, dialog and last request share one verdict. Saving a failure
// marker for a before update does not turn the settlement into a success.
export function outcome(result?: Result, task?: Timeline, historicalBefore?: BeforeUpdate) {
    const before = result?.ok ? result.receipt?.beforeUpdate : historicalBefore;
    const liveFailure = task?.archived ? undefined : task?.failure;
    const failure = result && !result.ok ? result : before?.outcome === 'failed' ? liveFailure ?? before : undefined;
    const rejection = before?.outcome === 'rejected' ? task?.rejection ?? before : undefined;
    const unsaved = result?.ok && result.saved === false;
    const issue = (failure ?? rejection)?.diagnostics[0];
    const cancelled = issue?.code === 'cancelled';
    const kind = task?.unchanged?.kind;
    const unchanged = kind && kind !== 'empty'
        ? task?.rewound ? COPY.rollbackUnchanged(COPY.unchanged[kind]) : COPY.unchanged[kind]
        : task?.rewound ? COPY.rollbackEmpty : COPY.noActions;
    const title = () => {
        if (cancelled) {return COPY.phases.cancelled;}
        if (failure) {return task?.rewound ? COPY.rollbackFailed : COPY.steps.failed;}
        if (unsaved) {return COPY.phases.unsaved;}
        if (result?.ok && result.restoration?.length) {return restorationLabel(result);}
        if (before && before.outcome !== 'applied') {return COPY.beforeOutcomes[before.outcome];}
        if (!result) {return kind ? unchanged : task?.steps.at(-1)?.phase === 'success' ? COPY.phases.success : COPY.unsettled;}
        if (!result.ok) {return COPY.steps.failed;}
        if (!result.committed) {return COPY.previewLabel;}
        if (result.rolledBack) {return COPY.beforeOutcomes.undone;}
        if (result.receipt && isPanelReceipt(result.receipt)) {return COPY.manualEdit;}
        if (lastReview(result.breakdown)) {return COPY.reviewSaved;}
        if (resultStage(result) === 'opening') {return COPY.openingInitialized;}
        if (result.restoration) {return restorationLabel(result);}
        if (!result.changes.length && (kind || !result.actions.length)) {return unchanged;}
        return COPY.success;
    };
    const warning = unsaved || before?.outcome === 'rejected' || result?.ok && (result.restoration?.length || result.diagnostics.length);
    const applied = result?.ok && result.committed && !result.rolledBack && !['skipped', 'undone'].includes(before?.outcome ?? '');
    const tone = failure && !cancelled ? 'failure' : warning ? 'warning' : applied ? 'success' : 'neutral';
    return { title: title(), issue, failure, rejection, cancelled, unsaved, tone };
}

export function resultLabel(result?: Result, task?: Timeline, historicalBefore?: BeforeUpdate) {
    const { title, issue, cancelled } = outcome(result, task, historicalBefore);
    return issue && !cancelled ? [title, brief(issueSummary(issue), 160)].join(' · ') : title;
}

export function retryControl(result: Result | undefined, task: Timeline | undefined, pending: boolean, localStage = false) {
    const { failure, issue, unsaved } = outcome(result, task);
    if (unsaved || !pending && !failure) {return;}
    const local = pending || localStage;
    return {
        options: { localOnly: local },
        key: local ? 'retryCalculation' as const : 'retryAi' as const,
        hint: pending && !localStage ? COPY.retryLocal : undefined,
        confirm(stillPending: boolean) {
            if (pending !== stillPending) {return false;}
            return local || issue?.code !== 'model-delivery-unknown' || globalThis.confirm(COPY.uncertainRetry);
        },
    };
}
