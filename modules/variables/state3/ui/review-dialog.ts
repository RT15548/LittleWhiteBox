import type { Definition, Result } from '../types.js';
import type { Review } from '../model/updater.js';
import { COPY, playerErrorText } from './copy.js';
import { element, showResult } from './result.js';
import { observeBackgroundTask } from '../../../../shared/common/async-errors.js';

export type ReviewReply = (review: Review, signal: AbortSignal) => Promise<Result>;

/** The dialog owns only the question and the pending decision. Closing discards both. */
export function openReview(run: ReviewReply, definition: Definition | undefined, retrySave: () => Promise<unknown>, onClose: () => void) {
    const controller = new AbortController();
    const dialog = element('dialog', undefined, 'lwb-state3-dialog lwb-state3-review');
    const header = element('header'), label = element('label', COPY.reviewFocus), request = element('textarea');
    const status = element('output'), body = element('section'), footer = element('div', undefined, 'lwb-state3-actions');
    const button = (text: string) => {
        const node = element('button', text, 'menu_button');
        node.type = 'button';
        return node;
    };
    const cancel = button(COPY.close), start = button(COPY.startReview);
    status.setAttribute('role', 'status');
    request.rows = 3; request.placeholder = COPY.reviewHint;
    label.append(request);
    header.append(element('h2', COPY.reconcile), cancel);
    footer.append(start);
    dialog.append(header, label, status, body, footer);
    const close = () => {
        if (controller.signal.aborted) {return;}
        controller.abort();
        onClose();
        if (dialog.open) {dialog.close();}
        dialog.remove();
    };
    cancel.addEventListener('click', close);
    dialog.addEventListener('cancel', close);
    dialog.addEventListener('close', close, { once: true });
    const save = button(COPY.retrySave);
    async function retry() {
        save.disabled = true;
        status.textContent = COPY.phases.saving;
        try {
            await retrySave();
            close();
        } catch (error) {
            status.textContent = playerErrorText(error);
            save.disabled = false;
        }
    }
    save.addEventListener('click', () => observeBackgroundTask(retry(), { source: import.meta.url, operation: 'retryReviewSave' }));
    async function check() {
        start.disabled = true;
        request.disabled = true;
        status.textContent = COPY.reviewing;
        body.replaceChildren();
        try {
            const result = await run({ request: request.value.trim(), async confirm(preview, findings, signal, hasProposal) {
                signal.throwIfAborted();
                status.replaceChildren(element('strong', COPY.reviewFindings), element('span', findings));
                if (!hasProposal) {
                    body.append(element('p', COPY.reviewUnchanged));
                    return false;
                }
                label.hidden = true;
                showResult(body, preview, definition);
                if (!preview.changes.length && preview.actions.length) {
                    const names = preview.actions.map(({ id }) => definition?.actions.find(action => action.id === id)?.title || id);
                    body.prepend(element('p', COPY.reviewActions(names)));
                }
                const committed = definition?.extensions?.scripts?.committed;
                if (committed?.enabled) {body.append(element('p', COPY.reviewFollowUp(committed.title)));}
                for (const group of body.querySelectorAll('details.lwb-state3-change-group')) {group.setAttribute('open', '');}
                const apply = button(COPY.applyReview);
                footer.replaceChildren(apply);
                return new Promise<boolean>(resolve => {
                    const abort = () => {resolve(false); close();};
                    signal.addEventListener('abort', abort, { once: true });
                    apply.addEventListener('click', () => {
                        if (signal.aborted) {return;}
                        signal.removeEventListener('abort', abort);
                        apply.disabled = true;
                        status.textContent = COPY.phases.saving;
                        resolve(true);
                    }, { once: true });
                });
            } }, controller.signal);
            if (controller.signal.aborted) {return;}
            if (!result.ok) {
                if (result.diagnostics[0]?.code === 'cancelled') {close(); return;}
                status.textContent = '';
                body.replaceChildren();
                showResult(body, result, definition);
            } else if (result.committed) {
                if (result.saved !== false) {close(); return;}
                status.textContent = '';
                showResult(body, result, definition);
                footer.replaceChildren(save);
                return;
            }
        } catch (error) {
            status.textContent = playerErrorText(error);
        }
        if (!controller.signal.aborted) {
            request.disabled = start.disabled = label.hidden = false;
            footer.replaceChildren(start);
        }
    }
    start.addEventListener('click', () => observeBackgroundTask(check(), { source: import.meta.url, operation: 'reviewReply' }));
    document.body.append(dialog);
    dialog.showModal();
    request.focus();
    return close;
}
