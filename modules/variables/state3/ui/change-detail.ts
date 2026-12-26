import type { Change, Definition, Json, Source } from '../types.js';
import { changeTree, fieldLabel } from './change-tree.js';
import { COPY } from './copy.js';
import { element, fold } from './result-elements.js';

export interface ChangeRow {
    change: Change;
    sources?: Source[];
    trail?: Change[];
}

function text(value?: Json) {
    if (value === undefined) {return COPY.missingValue;}
    if (typeof value === 'boolean') {return value ? COPY.trueValue : COPY.falseValue;}
    return typeof value === 'string' && value.trim() ? value : JSON.stringify(value);
}

export function comparison(change: Change) {
    const { before, after, removed } = change;
    if (removed) {return COPY.removed + ' − ' + text(before);}
    if (before === undefined) {return COPY.added + ' ＋ ' + text(after);}
    return text(before) + ' → ' + text(after);
}

export function concise(change: Change) {
    return [change.before, change.after].every(value => value === null || typeof value !== 'object')
        && comparison(change).length <= 48 && !comparison(change).includes('\n');
}

function showValues(node: HTMLElement, change: Change) {
    if (concise(change)) {
        node.append(element('div', comparison(change)));
        const { before, after } = change;
        if (typeof before === 'number' && typeof after === 'number' && Number.isSafeInteger(after - before)) {
            node.append(element('small', (after > before ? '+' : '') + (after - before)));
        }
        return;
    }
    const left = text(change.before), right = text(change.after);
    let offset = 0;
    while (offset < Math.min(left.length, right.length) && left[offset] === right[offset]) {offset++;}
    const start = Math.max(0, offset - 14);
    function part(label: string, value: string) {
        const preview = (start ? '…' : '') + value.slice(start, start + 64) + (value.length > start + 64 ? '…' : '');
        node.append(element('small', label));
        if (preview === value && !value.includes('\n')) {node.append(element('div', value)); return;}
        const full = fold(preview, body => body.append(element('p', value)), 'lwb-state3-compare');
        full.querySelector('summary')!.title = COPY.showText;
        node.append(full);
    }
    if (change.before !== undefined) {part(change.removed ? COPY.removed : COPY.priorValue, left);}
    if (!change.removed) {part(change.before === undefined ? COPY.added : COPY.nextValue, right);}
}

export function showFields(root: HTMLElement, rows: ChangeRow[], state: Json, definition?: Definition, depth = 0) {
    for (const group of changeTree(rows, depth)) {
        const { change } = group.items[0];
        const path = change.path;
        // A short comparison already fits inside its action. Avoid an extra
        // click through a namespace just to see two or three fields.
        if (group.items.length > 3 && group.depth < path.length) {
            const render = (body: HTMLElement) => showFields(body, group.items, state, definition, group.depth);
            if (group.root) {render(root); continue;}
            const label = fieldLabel(path.slice(0, group.depth), state, definition, depth);
            root.append(fold([label, COPY.fieldCount(group.items.length)].join(' · '), render, 'lwb-state3-branch'));
            continue;
        }
        for (const item of group.items) {
            const { sources, trail } = item;
            const line = element('div', undefined, 'lwb-state3-change');
            line.append(element('strong', fieldLabel(item.change.path, state, definition, depth)));
            showValues(line, item.change);
            if (sources?.length) {
                line.append(element('small', sources.map(source => source.title || COPY.reasons[source.kind]).join(' / ')));
            }
            if (trail && trail.length > 1) {
                line.append(fold(COPY.historySteps, body => {
                    for (const step of trail) {showValues(body, step);}
                }));
            }
            if (definition || depth) {
                line.append(fold(COPY.path, body => body.append(element('code', JSON.stringify(item.change.path))), 'lwb-state3-path'));
            }
            root.append(line);
        }
    }
}
