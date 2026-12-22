import { ACTIVITY_COPY } from '../ui/activity-copy.js';

export function appendHostDraft(input, value) {
    const text = String(value || '').trim();
    if (!input || !text) return false;
    if (!input.value.trimEnd().endsWith(text)) {
        input.value = input.value.trim() ? `${input.value}\n\n${text}` : text;
    }
    return true;
}

export function createSendWorkflow({ state, normalizeAttachments, freezeHandoff, commit, prepareRun, executeRun, cancelRun, render, reportFailure, describeError }) {
    let pendingSend = null;
    let pendingClose = null;
    // A failed message returns to the composer with the position it was sent from.
    // Handoffs that arrived meanwhile stay pending for the message after it. The position
    // belongs to that failed text in that conversation: once the user removes the text or
    // clears the conversation, the next message freezes the current position instead.
    let failed = null;

    function draftHandoff(draft) {
        const retry = failed && failed.sessionId === state.assistantSessionId
            && draft.content.trimStart().startsWith(failed.content.trim())
            && failed.attachments.every(attachment => draft.attachments.includes(attachment)) ? failed.handoff : null;
        return retry ?? freezeHandoff();
    }

    function previewDraft(input) {
        const content = input.value.trim();
        const attachments = state.draftAttachments;
        if (!content && !attachments.length) return;
        return { role: 'user', content, attachments, handoff: draftHandoff({ content, attachments }).text };
    }

    function closeWith(attemptClose) {
        // Publish the attempt before the close path can read the send barrier.
        pendingClose ??= Promise.resolve().then(attemptClose).finally(() => { pendingClose = null; });
        return pendingClose;
    }

    async function saveTurn(save, restoreDraft) {
        let saved;
        try {
            saved = await save();
        } catch (error) {
            saved = { ok: false, error: describeError(error) };
        }
        if (!saved.ok) {
            restoreDraft?.();
            reportFailure(saved.error);
        } else {
            state.editingMessageIndex = -1;
        }
        return saved;
    }

    function sendLocked() {
        return pendingClose || state.isClosingAssistant || state.isPreparingRun || state.isClearingConversation || state.configSave?.status === 'saving';
    }

    async function submit(input, resizeComposer) {
        if (state.isBusy) {
            cancelRun();
            return;
        }
        if (sendLocked()) return;
        const draft = { content: input.value, attachments: state.draftAttachments };
        const attachments = normalizeAttachments(draft.attachments);
        if (!draft.content.trim() && !attachments.length) return;
        const run = prepareRun();
        if (!run) return;
        const handoff = draftHandoff(draft);
        failed = null;
        input.value = '';
        state.draftAttachments = [];
        state.composeMenuOpen = false;
        resizeComposer();
        return sendTurn(run, () => commit({ content: draft.content.trim(), attachments, handoff }), draft.attachments.length, () => {
            input.value = [draft.content, input.value].filter(Boolean).join('\n\n');
            state.draftAttachments = [...draft.attachments, ...state.draftAttachments];
            failed = { ...draft, handoff, sessionId: state.assistantSessionId };
            resizeComposer();
        });
    }

    function continueFromNotice() {
        if (state.isBusy || sendLocked() || state.messages.at(-1)?.role !== 'notice') return;
        const run = prepareRun();
        if (run) return sendTurn(run, () => commit({ content: ACTIVITY_COPY.continueMessage, attachments: [], handoff: { text: '', hostId: null } }), 0);
    }

    function reroll(rewind) {
        if (state.isBusy || sendLocked()) return;
        const run = prepareRun();
        if (run) return sendTurn(run, rewind, 0);
    }

    async function sendTurn(run, save, attachmentSlots, restoreDraft) {
        state.isPreparingRun = true;
        const saving = saveTurn(save, restoreDraft).finally(() => { pendingSend = null; });
        pendingSend = { saving, attachmentSlots };
        let dispatch = false;
        try {
            render();
            const saved = await saving;
            if (saved.ok) {
                // A refused close leaves this committed message in the open window.
                // Resume its one dispatch, unless another close is already pending.
                while (pendingClose) {
                    if (await pendingClose) return;
                }
                dispatch = true;
            }
        } finally {
            state.isPreparingRun = false;
            if (!dispatch) run.imagePolicy?.release();
        }
        if (dispatch) await executeRun(run);
        else render();
    }

    return { submit, previewDraft, continueFromNotice, reroll, closeWith, waitForPendingSend: () => pendingSend?.saving,
        reservedAttachmentSlots: () => pendingSend?.attachmentSlots ?? 0 };
}
