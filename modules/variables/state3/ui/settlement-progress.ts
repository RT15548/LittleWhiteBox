import { COPY, playerErrorText, parameterIssueText, providerErrorText } from './copy.js';
import { parameterIssues } from '../definition/schema-fields.js';
import type { Definition } from '../types.js';
import type { ErrorObject } from 'ajv';
import { element } from './result.js';
import type { Step, Timeline } from '../runtime/reply-tasks.js';

function stepLabel(step: Step, definition?: Definition) {
    if (step.submitted !== undefined) {return step.submitted ? (step.resubmitted ? COPY.submittedAgain : COPY.submitted)(step.submitted) : step.withdrawn ? COPY.withdrawn : COPY.submittedEmpty;}
    if (!step.progress) {return COPY.steps[step.phase] ?? COPY.phaseLabel(step);}
    const issue = step.issue;
    if (issue) {
        const fields = issue.code === 'state-schema' && Array.isArray(issue.errors)
            ? parameterIssues(definition?.schema ?? {}, issue.errors as ErrorObject[]).map(parameterIssueText) : [];
        const reason = issue.code === 'constraint' ? issue.description : fields.length ? fields.join('；') : playerErrorText(issue, definition);
        return [reason, COPY.phaseLabel(step)].filter(Boolean).join(' · ');
    }
    const reason = step.phase === 'requesting' ? step.reason ? providerErrorText({ code: step.reason, status: step.status }) : COPY.retryFormat
        : step.reason && COPY.retryReasons[step.reason] || (step.phase === 'correcting' ? COPY.retryRules : '');
    return [reason, COPY.phaseLabel(step)].filter(Boolean).join(' · ');
}

export function showProgress(main: HTMLElement, task: Timeline, retry?: 'local' | 'save', definition?: Definition) {
    const last = task.steps.at(-1)!;
    const details = element('details', undefined, 'lwb-state3-progress');
    details.open = last.phase !== 'success';
    details.append(element('summary', COPY.timeline));
    for (const step of task.steps) {
        const row = element('div');
        row.append(element('time', new Date(step.at).toTimeString().slice(0, 8)), element('span', stepLabel(step, definition)));
        details.append(row);
    }
    if (retry) {details.append(element('p', retry === 'save' ? COPY.retryDisk : COPY.retryLocal));}
    if (task.finished) {main.append(details); return;}
    const status = element('p', undefined, 'lwb-state3-status');
    const tick = () => {status.textContent = COPY.elapsed(stepLabel(last, definition), Math.floor((Date.now() - last.at) / 1000));};
    tick();
    main.append(status, details);
    return setInterval(tick, 1000);
}
