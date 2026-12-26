import type { Result, Definition, Pattern, SubmissionItem } from '../types.js';
import { COPY, restorationText } from './copy.js';
import { showConditionDetails, showDiagnostics, syntaxRow } from './diagnostics.js';
import { operationRow } from './submission.js';
import type { Timeline } from '../runtime/reply-tasks.js';
import { brief, issueSummary, outcome } from './result-outcome.js';
import { element, expandableText, fold } from './result-elements.js';
import { showChanges, showHistory } from './result-changes.js';
import { taskSummary } from './settlement-progress.js';

export { element, showDiagnostics };
export { resultLabel, resultStage } from './result-outcome.js';

/** Rule check: whether the draft works, and the opening state it produces. */
export function showCheck(root: HTMLElement, result: Result) {
    root.replaceChildren();
    const warnings = result.warnings ?? [];
    const errors = warnings.filter(item => item.finding === 'error').length;
    const title = !result.ok ? COPY.checkFailed : errors ? COPY.reviewErrors(errors) :
        warnings.length ? COPY.reviewCount(warnings.length) : COPY.checkPassed;
    root.append(element('p', title, 'lwb-state3-status'));
    if (!result.ok) {showDiagnostics(root, result.diagnostics, undefined, true);}
    const location = (parts: Pattern) => parts.map(p => typeof p === 'string' ? p : '[' + p.scope + ']').join(' → ');
    for (const issue of warnings) {
        const path = Array.isArray(issue.path) ? location(issue.path) : '';
        const types = Array.isArray(issue.types) ? issue.types.map(t => COPY.parameterTypes[t] || t || '?').join('、') : '';
        let description = issue.code === 'function-missing' ? COPY.checkFunction :
            issue.code === 'unresolved-field' ? COPY.reviewField(path, issue.candidates as string[])
            : issue.code === 'operand-types' ? COPY.reviewTypes(String(issue.operator), types) : COPY.reviewContext;
        const entry = element('section', undefined, 'lwb-state3-extension');
        const { origin, finding, evidence } = issue;
        const heading = [issue.rule && COPY.diagnosticRule(issue.rule)];
        if (typeof issue.action === 'string' && issue.action !== issue.rule) {heading.unshift(COPY.checkAction(issue.action));}
        if (finding) {heading.unshift(COPY.finding[finding]);}
        if (finding && evidence) {
            const labels = (keys: string[]) => keys.map(k => COPY.parameterTypes[k] ?? COPY.checkTypes[k] ?? k).join(COPY.typeChoice);
            const where = issue.operator ? COPY.checkOperand(String(issue.operator), Number(issue.operand) + 1) : path || COPY.checkValue;
            description = issue.code === 'division-zero' ? COPY.checkDivision :
                issue.constraint ? COPY.checkConstraint(where, issue.constraint) :
                COPY.checkMismatch(where, labels(evidence[0].types), labels(issue.expected ?? []));
            if (issue.phase === 'correction-review') {description = COPY.checkReview + description;}
            if (issue.finding === 'conflict') {description += COPY.checkConflict;}
            const index = origin.lastIndexOf('effects');
            if (index >= 0) {heading.push(COPY.checkEffect(Number(origin[index + 1]) + 1));}
        }
        if (heading.some(Boolean)) {entry.append(element('strong', heading.filter(Boolean).join(' · ')));}
        entry.append(element('p', description, 'lwb-state3-source-description'));
        if (issue.binding) {entry.append(element('p', COPY.checkBinding((issue.bindings ?? [issue.binding]).map(location).join('、'))));}
        const parameter = evidence?.[0].parameter;
        if (parameter) {entry.append(element('p', COPY.checkParameter(location(parameter))));}
        const details = element('details');
        details.append(element('summary', COPY.reviewLocation), element('pre', location(origin)));
        for (const use of evidence?.slice(1) ?? []) {details.append(element('pre', COPY.checkUse(location(use.origin))));}
        for (const source of new Set(evidence?.flatMap(item => item.sources.map(location)))) {
            details.append(element('pre', COPY.checkSource(source)));
        }
        for (const condition of issue.conditions ?? []) {
            details.append(element('pre', COPY.checkBranch(location(condition.origin), condition.truth)));
        }
        entry.append(details); root.append(entry);
    }
    if (!result.ok) {return;}
    root.append(element('p', COPY.checkScope), element('p', COPY.checkNext));
    const opening = element('details'); opening.open = !warnings.length;
    opening.append(element('summary', COPY.checkOpening), element('pre', JSON.stringify(result.state, null, 2)));
    root.append(opening);
}

function showSubmission(root: HTMLElement, items: SubmissionItem[], definition?: Definition) {
    root.append(fold(COPY.submittedList, body => {
        items.forEach(({ item, status, diagnostics }, index) => {
            const row = operationRow(index, item, definition, diagnostics);
            row.dataset.status = status;
            row.querySelector('summary')!.append(element('span', COPY.itemStatus[status]));
            body.append(row);
        });
    }, 'lwb-state3-change-group'));
}

function showFailure(root: HTMLElement, result: Result, verdict: ReturnType<typeof outcome>, author: boolean, task?: Timeline, definition?: Definition) {
    const { failure, rejection, issue, cancelled } = verdict;
    const refused = failure ?? rejection;
    if (!refused) {return;}
    const items = 'items' in refused ? refused.items : undefined;
    const syntaxRows = issue?.syntax && task?.steps.flatMap(step => {
        const syntax = step.check?.diagnostics[0]?.syntax;
        return syntax ? [syntaxRow(syntax, step.request)] : [];
    });
    if (!cancelled && issue) {
        const headline = syntaxRows?.length ? COPY.retryReasons['invalid-json'] : issueSummary(issue, definition);
        if (items?.length && items.every(item => item.status === 'passed') && issue.operation === undefined) {
            root.append(element('strong', COPY.batchCheck));
        }
        root.append(element('p', brief(headline, 140), 'lwb-state3-cause'));
    }
    const effect = task?.rewound ? COPY.rollbackEffect : items?.length ? COPY.failedBatch(items.length) : rejection ? COPY.actionNotApplied : COPY.failed;
    root.append(element('p', effect, 'lwb-state3-effect'));
    if (result.breakdown?.length) {root.append(element('p', COPY.keptEdits));}
    showConditionDetails(root, issue?.condition);
    if (items?.length) {showSubmission(root, items, definition);}
    if (syntaxRows?.length) {root.append(...syntaxRows);}
    else if (!cancelled && refused.diagnostics.length) {
        root.append(fold(COPY.failureDetails, body => showDiagnostics(body, refused.diagnostics, definition, author)));
    }
}

export function showResult(root: HTMLElement, result: Result, definition?: Definition, author = false, task?: Timeline, floor = false) {
    root.replaceChildren();
    const verdict = outcome(result, task);
    const { title, failure, rejection, unsaved, tone } = verdict;
    const status = element('p', title, 'lwb-state3-status');
    status.setAttribute('role', 'status');
    status.dataset.tone = tone;
    root.append(status);
    if (unsaved) {
        const pending = result.ok && result.rolledBack;
        root.append(element('p', failure ? COPY.failurePending : pending ? COPY.rollbackPending : COPY.unconfirmed));
    }
    const showAttempt = (floor || author && task) && (failure || rejection);
    if (showAttempt) {showFailure(root, result, verdict, author, task, definition);}
    if (task?.steps.length) {
        root.append(element('p', taskSummary(task), 'lwb-state3-summary'));
    }
    if (!result.ok) {
        if (!showAttempt) {showDiagnostics(root, result.diagnostics, definition, author);}
        showHistory(root, result.breakdown, definition, true);
        return;
    }
    if (!result.committed && result.changes.length) {root.append(element('p', COPY.previewed));}
    if (result.restoration?.length) {
        const warning = element('div'); warning.setAttribute('role', 'alert');
        for (const issue of result.restoration) {warning.append(element('p', restorationText(issue)));}
        if (result.restoration.some(issue => ['constraint', 'state-schema'].includes(issue.code))) {warning.append(element('p', COPY.conflictHelp));}
        root.append(warning);
    }
    showDiagnostics(root, result.diagnostics, definition, author);
    if (!showAttempt && result.receipt?.beforeUpdate?.diagnostics.length) {
        showDiagnostics(root, result.receipt.beforeUpdate.diagnostics, definition, author);
    }
    if (task?.noChangeReason && task.unchanged) {
        const reason = COPY.aiJudgment(task.noChangeReason);
        root.append(expandableText(reason, brief(reason, 64), 'lwb-state3-reason'));
    }
    if (result.actions.length && !failure) {
        root.append(element('p', [COPY.actionsApplied(result.actions.length), !result.changes.length && COPY.noNetChange].filter(Boolean).join(' · '), 'lwb-state3-count'));
    }
    showChanges(root, result, definition, task, floor);
    if (!result.changes.length && !result.actions.length && (!result.committed || result.restoration)) {
        root.append(element('p', COPY.empty));
    }
}
