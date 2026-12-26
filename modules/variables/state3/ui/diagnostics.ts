import type { Condition, Definition, Diagnostic } from '../types.js';
import type { ErrorObject } from 'ajv';
import { parameterIssues } from '../definition/schema-fields.js';
import { COPY, conditionText, diagnosticHelp, diagnosticLocation, errorText, playerErrorText, parameterIssueText, syntaxText } from './copy.js';
import type { JsonSyntax } from '../model/json-syntax.js';
import { element, fold } from './result-elements.js';

export function syntaxRow(syntax: JsonSyntax, request?: number) {
    const title = [request && COPY.requestNumber(request), syntaxText(syntax)].filter(Boolean).join(' · ');
    return fold(title, body => body.append(element('small', COPY.jsonFragment(syntax.field, syntax.offset)), element('pre', syntax.snippet)));
}

export function showConditionDetails(root: HTMLElement, condition?: Condition) {
    if (condition?.kind === 'function' || condition?.kind === 'any') {
        root.append(fold(COPY.conditionDetails, body => body.append(element('p', conditionText(condition)))));
    }
}

export function showDiagnostics(root: HTMLElement, diagnostics: Diagnostic[], definition?: Definition, author = false) {
    for (const error of diagnostics) {
        if (error.syntax) {root.append(syntaxRow(error.syntax)); continue;}
        const rule = [...(definition?.rules || []), ...(definition?.constraints || []), ...(definition?.triggers || [])].find(item => item.id === error.rule);
        const location = diagnosticLocation(error, definition), help = diagnosticHelp(error);
        if (location) {root.append(element('p', location));}
        root.append(element('p', [(author ? errorText : playerErrorText)(error, definition), !error.condition && !error.parameters ? rule?.description ?? error.description : undefined].filter(Boolean).join(' ')));
        if (help) {root.append(element('p', help));}
        if (Array.isArray(error.errors) && !error.parameters) {
            const fields = parameterIssues(error.code === 'state-schema' && definition ? definition.schema : {}, error.errors as ErrorObject[]);
            for (const field of fields) {root.append(element('p', parameterIssueText(field)));}
        }
        if (author) {
            const details = element('details'); details.append(element('summary', COPY.details));
            details.append(element('pre', JSON.stringify(error, null, 2)));
            root.append(details);
        }
    }
}
