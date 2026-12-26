import type { Definition, Diagnostic } from '../types.js';
import { fieldName } from '../definition/schema-fields.js';
import { equal } from '../engine/data.js';
import { COPY } from './copy.js';
import { showConditionDetails, showDiagnostics } from './diagnostics.js';
import { element, fold } from './result-elements.js';
import { brief } from './result-outcome.js';
import { itemChecks, type AttemptCheck } from '../runtime/failure-record.js';

function submissionTitle(item: unknown, definition?: Definition) {
    if (item && typeof item === 'object') {
        if ('action' in item && typeof item.action === 'string') {
            return definition?.actions.find(action => action.id === item.action)?.title ?? item.action;
        }
        if ('path' in item && Array.isArray(item.path) && item.path.every(key => typeof key === 'string')) {
            return fieldName(definition?.schema ?? {}, item.path);
        }
    }
    return COPY.parameterName;
}

export function operationRow(index: number, item: unknown, definition?: Definition, diagnostics?: Diagnostic[], describe?: (body: HTMLElement) => void) {
    return fold((index + 1) + '. ' + brief(submissionTitle(item, definition), 48), body => {
        if (diagnostics) {
            showDiagnostics(body, diagnostics, definition);
            for (const issue of diagnostics) {showConditionDetails(body, issue.condition);}
        }
        describe?.(body);
        body.append(element('pre', JSON.stringify(item, null, 2)));
    }, 'lwb-state3-operation');
}

// Operation numbers are local to each decoded batch, not identities across edits.
export function showBatch(label: string, state: unknown[], definition?: Definition, previous?: unknown[], problem?: Diagnostic, check?: AttemptCheck) {
    return fold(label, body => {
        if (previous && previous.length > state.length) {
            body.append(element('small', COPY.shorterBatch(previous.length - state.length)));
        }
        const checks = check && itemChecks(check);
        state.forEach((item, index) => {
            const added = previous && index >= previous.length;
            const changed = previous && !added && !equal(previous[index], item);
            const checked = checks?.[index];
            const row = operationRow(index, item, definition, checked?.diagnostics, detail => {
                if (previous && changed) {
                    detail.append(element('small', COPY.previousItem), element('pre', JSON.stringify(previous[index], null, 2)),
                        element('small', COPY.currentItem));
                }
            });
            const verdict = checked?.status ?? (problem?.operation === index ? 'rejected' : undefined);
            if (verdict) {row.dataset.status = verdict;}
            const status = [verdict && COPY.itemStatus[verdict], added ? COPY.added : changed && COPY.itemChanged].filter(Boolean);
            if (status.length) {row.querySelector('summary')!.append(element('span', status.join(' · ')));}
            body.append(row);
        });
    }, 'lwb-state3-batch');
}
