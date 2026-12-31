import { ACTIVITY_COPY as C } from './activity-copy.js';
import { updateChromeIcon } from './chrome-icons.js';
import { createActivityDisclosure } from './activity-disclosure.js';
import { historicalPlan } from './task-plan-strip.js';
import { recordedPlan } from '../state/task-plan.js';

const ICONS = {
    queued: 'circle', preparing: 'renew', running: 'renew', approval: 'shield',
    succeeded: 'check', failed: 'warning', partial: 'warning', skipped: 'skipped',
    stopped: 'stop', 'not-executed': 'skipped', unconfirmed: 'unknown',
};

export function createToolProcess({ project, renderText, renderThoughts }) {
    const node = document.createElement('section');
    node.className = 'xb-assistant-process';
    const { icon, label, body, panel, expanded } = createActivityDisclosure(node, 'process', open => {
        if (open) refresh();
        else if (!panel.getAnimations?.().length) releaseRows();
    });
    updateChromeIcon(icon, 'history');
    const actions = document.createElement('div');
    actions.className = 'xb-assistant-operation-actions';
    actions.hidden = true;
    node.append(actions);
    const buttons = new Map();
    let source = [], mounted = new Map();

    function clearRows() {
        body.replaceChildren();
        mounted.clear();
    }
    function releaseRows() {
        if (!expanded()) clearRows();
    }
    panel.addEventListener('transitionend', releaseRows);
    panel.addEventListener('transitioncancel', releaseRows);

    function updateActions(next) {
        for (const [id, button] of buttons) {
            if (next.has(id)) continue;
            button.remove();
            buttons.delete(id);
        }
        for (const [id, action] of next) {
            let button = buttons.get(id);
            if (!button) {
                button = document.createElement('button');
                button.type = 'button';
                button.onclick = () => { void action.run(); };
                actions.append(button);
                buttons.set(id, button);
            }
            if (button.textContent !== action.label) button.textContent = action.label;
            if (button.disabled !== !!action.disabled) button.disabled = !!action.disabled;
        }
        if (actions.hidden !== !next.size) actions.hidden = !next.size;
    }

    function createRow(row) {
        const element = document.createElement('div');
        if (row.type === 'text') {
            element.className = 'xb-assistant-process-text xb-assistant-markdown';
            return { element };
        }
        element.className = 'xb-assistant-operation';
        const dot = document.createElement('span');
        const title = document.createElement('div');
        const status = document.createElement('span');
        const note = document.createElement('small');
        dot.className = 'xb-assistant-operation-dot';
        title.className = 'xb-assistant-operation-label';
        status.className = 'xb-assistant-operation-status';
        note.className = 'xb-assistant-operation-note';
        element.append(dot, title, status, note);
        return { element, dot, title, status, note };
    }

    function updateRows(rows) {
        const next = new Map();
        for (const row of rows) {
            const thoughts = row.type === 'thoughts' ? renderThoughts(row.message) : null;
            const key = thoughts ?? row.key;
            const view = mounted.get(key) ?? (thoughts ? { element: thoughts } : createRow(row));
            if (row.type === 'text' && (view.text !== row.text || view.streaming !== !!row.key.streaming)) {
                // A growing preamble should not reparse Markdown or replace a selected text node.
                if (!row.key.streaming) view.element.replaceChildren(renderText(row.text));
                else if (view.streaming && row.text.startsWith(view.text)) {
                    view.element.firstChild.appendData(row.text.slice(view.text.length));
                } else view.element.textContent = row.text;
                view.text = row.text;
                view.streaming = !!row.key.streaming;
            } else if (row.type === 'tool' && (!view.received || view.saved !== row.receipt?.content)) {
                view.received = !!row.receipt;
                view.saved = row.receipt?.content;
                if (!mounted.has(key) && mounted.size) view.element.classList.add('is-new');
                const plan = recordedPlan(row.key, row.receipt);
                if (plan) {
                    view.title.replaceChildren(historicalPlan(document, plan, row.label));
                } else if (view.title.textContent !== row.label) {
                    view.title.textContent = row.label;
                }
                if (view.element.dataset.status !== row.status) {
                    view.element.dataset.status = row.status;
                    updateChromeIcon(view.dot, ICONS[row.status]);
                    view.status.textContent = C.statuses[row.status];
                }
                if (view.note.textContent !== row.note) view.note.textContent = row.note;
                if (view.note.hidden !== !row.note) view.note.hidden = !row.note;
            }
            const at = body.children[next.size];
            if (at !== view.element) body.insertBefore(view.element, at || null);
            next.set(key, view);
        }
        for (const [key, view] of mounted) {
            if (!next.has(key) && view.element.parentNode === body) view.element.remove();
        }
        mounted = next;
    }

    function refresh() {
        const show = expanded();
        const { rows, counts, actions: next, hasNarration } = project(source, show);
        const text = C.process(counts.rounds);
        if (label.textContent !== text) label.textContent = text;
        const hidden = !counts.rounds && !hasNarration;
        if (node.hidden !== hidden) node.hidden = hidden;
        updateActions(next);
        if (show) updateRows(rows);
    }

    return {
        node,
        // A removed segment may still be open. Detach its reusable thought nodes, too.
        dispose: clearRows,
        update(messages) {
            source = messages;
            refresh();
        },
    };
}
