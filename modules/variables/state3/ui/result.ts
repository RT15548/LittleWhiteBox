import type { Result, Definition, Diagnostic, Pattern, Source, Change, UpdateStage } from '../types.js';
import type { ErrorObject } from 'ajv';
import { COPY, diagnosticHelp, diagnosticLocation, errorText, playerErrorText, parameterIssueText, restorationLabel, restorationText } from './copy.js';
import { PathIndex } from '../engine/dependencies.js';
import { getAt, overlaps } from '../engine/data.js';
import { fieldTitle, parameterIssues } from '../definition/schema-fields.js';
import { changeTree, type ChangeTree } from './change-tree.js';
import { effectiveDelta, isOpeningReceipt, isPanelReceipt, isReviewReceipt, lastReview } from '../runtime/history.js';
import { displayChanges } from '../engine/delta-view.js';
import { modelSource } from '../definition/stages.js';
import type { Timeline } from '../runtime/reply-tasks.js';

export const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] => {
    const node = document.createElement(tag);
    if (text !== undefined) {node.textContent = text;}
    if (className) {node.className = className;}
    return node;
};
/** Display stage only: opening initialization is not a model update stage. */
export function resultStage(result?: Result, stage?: UpdateStage): 'opening' | UpdateStage | undefined {
    return result?.ok && result.receipt && isOpeningReceipt(result.receipt) ? 'opening' : stage;
}
function failureLabel(issue?: Diagnostic) {
    if (!issue) {return COPY.steps.failed;}
    const reason = playerErrorText(issue).replace(/\s+/g, ' ').trim();
    return [COPY.steps.failed, reason.length > 160 ? reason.slice(0, 160) + '…' : reason].join(' · ');
}
export function resultLabel(result?: Result, task?: Timeline): string {
    const kind = task?.unchanged?.kind;
    const unchanged = kind && kind !== 'empty' ? COPY.unchanged[kind] : kind ? COPY.noActions : undefined;
    if (!result) {return unchanged ?? (task?.steps.at(-1)?.phase === 'success' ? COPY.phases.success : COPY.unsettled);}
    if (!result.ok) {return result.diagnostics[0]?.code === 'cancelled' ? COPY.phases.cancelled : failureLabel(result.diagnostics[0]);}
    if (!result.committed) {return COPY.previewLabel;}
    if (result.saved === false) {return COPY.phases.unsaved;}
    if (result.restoration?.length) {return restorationLabel(result);}
    if (result.receipt && isPanelReceipt(result.receipt)) {return COPY.manualEdit;}
    if (lastReview(result.breakdown)) {return COPY.reviewSaved;}
    const applied = resultStage(result) === 'opening' ? COPY.openingInitialized
        : unchanged && kind !== 'empty' ? unchanged
            : result.actions.length ? COPY.actionsApplied(result.actions.length) : result.changes.length ? COPY.phases.success : COPY.noActions;
    const before = result.receipt?.beforeUpdate;
    if (before?.outcome === 'failed') {return failureLabel(before.diagnostics[0]);}
    const outcome = before?.outcome;
    const label = outcome && outcome !== 'applied' ? COPY.beforeOutcomes[outcome] : applied;
    if (result.diagnostics.some(issue => issue.code === 'extension-after-failed') || result.saved === undefined) {return label;}
    return result.restoration ? restorationLabel(result) : label;
}
export function showDiagnostics(root: HTMLElement, diagnostics: Diagnostic[], definition?: Definition, author = false) {
    for (const error of diagnostics) {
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
export function showResult(root: HTMLElement, result: Result, definition?: Definition, author = false, task?: Timeline) {
    root.replaceChildren();
    // Keep the concrete owner visible when schema metadata gives every member the same field title.
    const changeName = (path: Change['path']) => {
        const title = fieldTitle(definition?.schema ?? {}, path);
        return (title ? [...path.slice(0, -1), title] : path).join(' → ');
    };
    const changeLine = (change: Change) => {
        const line = element('div', undefined, 'lwb-state3-change');
        line.append(element('strong', changeName(change.path)),
            element('div', change.before === undefined ? `${COPY.added} ＋ ${JSON.stringify(change.after)}` : change.removed ? `${COPY.removed} － ${JSON.stringify(change.before)}` : `${JSON.stringify(change.before)} → ${JSON.stringify(change.after)}`));
        return line;
    };
    const showHistory = () => {
        const entries = result.breakdown;
        if (entries?.length) {
            const log = element('details', undefined, 'lwb-state3-change-group'), body = element('div');
            log.append(element('summary', COPY.sourceGroup(COPY.changeLog, entries.length)), body);
            log.addEventListener('toggle', () => {
                body.replaceChildren();
                if (!log.open) {return;}
                entries.forEach((entry, index) => {
                    const label = isPanelReceipt(entry) ? COPY.manualEdit : isReviewReceipt(entry) ? COPY.reviewEntry : isOpeningReceipt(entry) ? COPY.openingInitialized
                        : [modelSource('after'), modelSource('before')].includes(entry.source) ? COPY.modelOperation
                            : entry.source.startsWith('script:') ? COPY.scriptOperation : COPY.cardOperation;
                    const changes = displayChanges(effectiveDelta(entry));
                    body.append(element('strong', `${index + 1}. ${label}`));
                    if (!changes.length) {body.append(element('p', COPY.empty));}
                    for (const change of changes) {body.append(changeLine(change));}
                });
            });
            root.append(log);
        }
    };
    const summary = () => {
        if (!task?.steps.length) {return;}
        const duration = (task.steps.at(-1)!.at - task.steps[0].at) / 1000;
        root.append(element('p', COPY.summary(task.requests ?? 0, task.corrections ?? 0, Math.round(duration * 10) / 10, task.local)));
    };
    if (!result.ok) {
        root.append(element('p', task ? COPY.steps.failed : COPY.failed));
        summary();
        showDiagnostics(root, result.diagnostics || [], definition, author);
        showHistory();
        return;
    }
    const restorationWarning = Boolean(result.restoration?.length);
    if (!result.committed) {
        if (result.changes.length) {root.append(element('p', COPY.previewed, 'lwb-state3-status'));}
    } else if (!restorationWarning || result.saved === false) {
        const status = element('p', result.saved === false ? COPY.unconfirmed
            : result.receipt?.beforeUpdate?.outcome === 'failed' ? COPY.steps.failed : resultLabel(result, task), 'lwb-state3-status');
        status.setAttribute('role', 'status'); root.append(status);
    }
    summary();
    if (result.restoration?.length) {
        const warning = element('div'); warning.setAttribute('role', 'alert');
        for (const issue of result.restoration) {
            warning.append(element('p', restorationText(issue)));
        }
        if (result.restoration.some(issue => ['constraint', 'state-schema'].includes(issue.code))) {warning.append(element('p', COPY.conflictHelp));}
        root.append(warning);
    }
    showDiagnostics(root, result.diagnostics, definition, author);
    if (result.receipt?.beforeUpdate?.diagnostics.length) {showDiagnostics(root, result.receipt.beforeUpdate.diagnostics, definition, author);}
    const shown = result.changes;
    if (task?.noChangeReason && task.unchanged) {
        root.append(element('p', COPY.aiJudgment(task.noChangeReason), 'lwb-state3-reason'));
    }
    if (task?.unchanged && task.unchanged.kind !== 'empty') {
        if (result.actions.length) {root.append(element('p', COPY.actionsApplied(result.actions.length)));}
        for (const path of task.unchanged.same) {
            const line = element('div', undefined, 'lwb-state3-change');
            const value = getAt(result.state, path);
            line.append(element('strong', changeName(path)),
                element('div', value === undefined ? COPY.missingValue : value !== null && typeof value === 'object' ? COPY.unchanged.same
                    : `${JSON.stringify(value)} → ${JSON.stringify(value)}`));
            root.append(line);
        }
        for (const path of task.unchanged.paths) {
            const line = element('div', undefined, 'lwb-state3-change');
            const values = [path[0].before, ...path.map(change => change.after)];
            line.append(element('strong', changeName(path[0].path)),
                element('div', values.map(value => value === undefined ? COPY.missingValue : JSON.stringify(value)).join(' → ')));
            for (const { source } of path) {
                if (source.kind === 'correct') {line.append(element('small', source.description || COPY.reasons.correct));}
            }
            root.append(line);
        }
    }
    const shownReasons = new Set<number>();
    const sourceInfo = (source?: Source) => {
        const rule = source?.kind === 'action' ? definition?.actions.find(item => item.id === source.id)
            : source?.kind === 'trigger' ? definition?.triggers?.find(item => item.id === source.id)
                : definition?.rules.find(item => item.id === source?.id);
        const title = source?.title || (rule && 'title' in rule ? rule.title : undefined);
        // An action's description is its instruction to the update model, not a player-facing explanation.
        return { label: title || (source ? COPY.reasons[source.kind] : result.breakdown ? COPY.floorTotal : COPY.restoredChanges),
            description: source?.kind === 'action' ? undefined : source?.description || rule?.description, tag: title || [source && COPY.reasons[source.kind], source?.description].filter(Boolean).join(' · ') };
    };
    const sourceKey = (source?: Source) => JSON.stringify([source?.kind, source?.id]);
    const provenance = new PathIndex<typeof result.provenance[number]>();
    for (const entry of result.provenance) {provenance.add(entry.path, entry);}
    const groups = new Map<string, { source?: Source; changes: { change: Change; sources: Source[] }[] }>();
    for (const change of shown) {
        const sources = [...new Map([...provenance.overlap(change.path)]
            .map(item => [sourceKey(item.source), item.source])).values()];
        const source = sources[0], key = sourceKey(source);
        if (!groups.has(key)) {groups.set(key, { source, changes: [] });}
        groups.get(key)!.changes.push({ change, sources });
    }
    for (const group of groups.values()) {
        const section = element('details', undefined, 'lwb-state3-change-group'), info = sourceInfo(group.source);
        section.open = Boolean(group.source && ['input', 'action'].includes(group.source.kind));
        const tree = changeTree(group.changes, result.state);
        section.append(element('summary', COPY.sourceGroup(info.label, tree.length)));
        if (info.description) {section.append(element('p', info.description, 'lwb-state3-source-description'));}
        const renderLeaf = ({ change, sources }: typeof group.changes[number]) => {
            const line = changeLine(change);
            if (sources.length > 1) {line.append(element('small', sources.slice(1).map(source => sourceInfo(source).tag).join(' / ')));}
            return line;
        };
        const renderNode = (node: ChangeTree<typeof group.changes[number]>): HTMLElement => {
            if (!node.children.length) {return renderLeaf(node.items[0]);}
            const branch = element('details', undefined, 'lwb-state3-change'), body = element('div');
            branch.append(element('summary', COPY.sourceGroup(changeName(node.path), node.children.length)), body);
            // Closed structures hold no field DOM. Closing releases nested DOM
            // and its listeners; reopening derives it from the same result.
            branch.addEventListener('toggle', () => {
                body.replaceChildren();
                if (branch.open) {body.append(...node.children.map(renderNode));}
            });
            return branch;
        };
        for (const note of result.annotations || []) {
            if (shownReasons.has(note.index) || !group.changes.some(({ change, sources }) =>
                note.path && overlaps(note.path, change.path) || note.action && sources.some(source => source.id === note.action))) {continue;}
            const reason = note.fields.find(([key]) => key === 'reason');
            if (reason) {
                section.append(element('p', typeof reason[1] === 'string' ? reason[1] : JSON.stringify(reason[1]), 'lwb-state3-reason'));
                shownReasons.add(note.index);
            }
        }
        const body = element('div'); section.append(body);
        const expand = () => {
            body.replaceChildren();
            if (section.open) {body.append(...tree.map(renderNode));}
        };
        section.addEventListener('toggle', expand);
        expand();
        root.append(section);
    }
    showHistory();
    for (const annotation of result.annotations || []) {
        const extras = annotation.fields.filter(([key]) => key !== 'reason' || !shownReasons.has(annotation.index));
        if (!extras.length) {continue;}
        const section = element('details');
        section.append(element('summary', `${COPY.annotation} · ${annotation.index + 1} · ${annotation.action || annotation.path?.join(' → ') || ''}`));
        const fields = element('dl');
        for (const [key, value] of extras) {fields.append(element('dt', key), element('dd', typeof value === 'string' ? value : JSON.stringify(value, null, 2)));}
        section.append(fields); root.append(section);
    }
    if (!shown.length && (!result.committed || result.actions.length || result.saved === false || result.restoration)) {
        root.append(element('p', COPY.empty));
    }
}
