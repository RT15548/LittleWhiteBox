import { PathIndex } from '../engine/dependencies.js';
import { equal, getAt, overlaps } from '../engine/data.js';
import { displayChanges } from '../engine/delta-view.js';
import { modelSource } from '../definition/stages.js';
import { effectiveDelta, isOpeningReceipt, isPanelReceipt, isReviewReceipt } from '../runtime/history.js';
import type { Timeline } from '../runtime/reply-tasks.js';
import type { Definition, Receipt, Source, Success } from '../types.js';
import { COPY } from './copy.js';
import { comparison, concise, showFields, type ChangeRow } from './change-detail.js';
import { fieldLabel } from './change-tree.js';
import { element, expandableText, fold } from './result-elements.js';
import { brief } from './result-outcome.js';

export function showHistory(root: HTMLElement, entries?: readonly Receipt[], definition?: Definition, retained = false) {
    if (!entries?.length) {return;}
    root.append(fold(COPY.sourceGroup(retained ? COPY.existingChanges : COPY.changeLog, entries.length), body => {
        entries.forEach((entry, index) => {
            const label = isPanelReceipt(entry) ? COPY.manualEdit : isReviewReceipt(entry) ? COPY.reviewEntry : isOpeningReceipt(entry) ? COPY.openingInitialized
                : [modelSource('after'), modelSource('before')].includes(entry.source) ? COPY.modelOperation
                    : entry.source.startsWith('script:') ? COPY.scriptOperation : COPY.cardOperation;
            const rows = displayChanges(effectiveDelta(entry)).map(change => ({ change }));
            body.append(element('strong', (index + 1) + '. ' + label));
            if (!rows.length) {body.append(element('p', COPY.empty));}
            showFields(body, rows, null, definition);
        });
    }, 'lwb-state3-change-group lwb-state3-history'));
}

interface Group { source: Source; count: number; rows: ChangeRow[] }
const sourceKey = (source: Source) => JSON.stringify([source.kind, source.id]);

/** Source rows describe actual writes. Only the total uses the floor's net delta. */
export function changeGroups({ actions, changes, provenance }: Success) {
    const groups = new Map<string, Group>();
    function group(source: Source) {
        const key = sourceKey(source);
        const known = groups.get(key);
        if (known) {
            if (source.title) {known.source = source;}
            return known;
        }
        const created: Group = { source, count: 0, rows: [] };
        groups.set(key, created);
        return created;
    }
    for (const action of actions) {group({ kind: 'action', id: action.id }).count++;}
    const index = new PathIndex<typeof provenance[number]>();
    const last = new Map<string, { owner: Group; row: ChangeRow }>();
    for (const entry of provenance) {
        index.add(entry.path, entry);
        const owner = group(entry.source), key = JSON.stringify(entry.path), previous = last.get(key);
        // Repeated writes by this source can share a summary, never across another source's turn.
        if (previous?.owner === owner && equal(previous.row.change.after, entry.before)
            && !(previous.row.change.before === undefined && entry.removed)) {
            const row = previous.row;
            (row.trail ??= [row.change]).push(entry);
            row.change = { path: entry.path, before: row.change.before, after: entry.after, removed: entry.removed };
        } else {
            const row = { change: entry };
            owner.rows.push(row);
            last.set(key, { owner, row });
        }
    }
    const rows = changes.map(change => {
        const relevant = [...index.overlap(change.path)];
        const sources = [...new Map(relevant.map(entry => [sourceKey(entry.source), entry.source])).values()];
        const trail = relevant.filter(entry => entry.path.length === change.path.length);
        return { change, sources, trail };
    });
    return { groups: [...groups.values()], rows };
}

export function showChanges(root: HTMLElement, result: Success, definition?: Definition, task?: Timeline, compact = false) {
    const { state } = result;
    const { groups, rows } = changeGroups(result);
    const shown = new Set<number>();
    for (const { source, count, rows: related } of groups) {
        const rule = source.kind === 'action' ? definition?.actions.find(action => action.id === source.id)
            : source.kind === 'trigger' ? definition?.triggers?.find(item => item.id === source.id)
            : definition?.rules.find(item => item.id === source.id);
        const title = source.title || (rule && 'title' in rule && rule.title) || (source.kind === 'action' && source.id) || COPY.reasons[source.kind];
        const label = count > 1 ? [title, COPY.actionCount(count)].join(' · ') : title;
        const notes: string[] = [];
        const description = source.description || rule?.description;
        if (source.kind !== 'action' && description) {notes.push(description);}
        for (const note of result.annotations ?? []) {
            if (shown.has(note.index) || !(note.action && note.action === source.id || note.path && related.some(row => overlaps(note.path!, row.change.path)))) {continue;}
            const reason = note.fields.find(([key]) => key === 'reason');
            if (reason) {
                notes.push(typeof reason[1] === 'string' ? reason[1] : JSON.stringify(reason[1]));
                shown.add(note.index);
            }
        }
        if (!related.length && !notes.length) {root.append(element('div', label, 'lwb-state3-action-name')); continue;}
        const section = fold(label, body => {
            for (const note of notes) {body.append(expandableText(note, brief(note, 60), 'lwb-state3-reason'));}
            showFields(body, related, state, definition);
        }, 'lwb-state3-change-group', !compact && ['action', 'input'].includes(source.kind));
        const first = related[0]?.change;
        if (first && compact) {
            const preview = related.length === 1 && concise(first)
                ? [fieldLabel(first.path, state, definition), comparison(first)].join('  ')
                : related.length <= 3 ? related.map(({ change }) => fieldLabel(change.path, state, definition, Math.max(0, change.path.length - 2))).join('、')
                    : COPY.fieldCount(related.length);
            section.querySelector('summary')!.append(element('span', brief(preview, 60)));
        }
        root.append(section);
    }
    if (rows.length && (compact || !groups.length || rows.some(row => row.sources.length !== 1))) {
        const label = result.rolledBack || result.receipt?.beforeUpdate?.outcome === 'undone' ? COPY.restoredChanges
            : compact && groups.length ? COPY.floorTotal : COPY.allChanges;
        root.append(fold([label, COPY.fieldCount(rows.length)].join(' · '), body =>
            showFields(body, rows, state, definition), 'lwb-state3-change-group'));
    }
    if (task?.unchanged && task.unchanged.kind !== 'empty') {
        const { same } = task.unchanged;
        const paths = result.provenance.length ? [] : task.unchanged.paths;
        if (same.length || paths.length) {
            root.append(fold(COPY.historySteps, body => {
                for (const path of same) {
                    const value = getAt(state, path);
                    showFields(body, [{ change: { path, before: value, after: value, removed: false } }], state, definition);
                }
                for (const steps of paths) {
                    for (const step of steps) {
                        showFields(body, [{ change: step, sources: [step.source] }], state, definition);
                        if (step.source.kind === 'correct' && step.source.description) {body.append(element('small', step.source.description));}
                    }
                }
            }));
        }
    }
    showHistory(root, result.breakdown, definition);
    for (const note of result.annotations ?? []) {
        const extras = note.fields.filter(([key]) => key !== 'reason' || !shown.has(note.index));
        if (!extras.length) {continue;}
        root.append(fold([COPY.annotation, note.index + 1, note.action || note.path?.join(' → ')].filter(Boolean).join(' · '), body => {
            const fields = element('dl');
            for (const [key, value] of extras) {fields.append(element('dt', key), element('dd', typeof value === 'string' ? value : JSON.stringify(value, null, 2)));}
            body.append(fields);
        }));
    }
}
