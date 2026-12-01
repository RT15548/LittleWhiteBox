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

    function takeHandoff(draft) {
        const retry = failed && failed.sessionId === state.assistantSessionId
            && draft.content.trimStart().startsWith(failed.content.trim())
            && failed.attachments.every(attachment => draft.attachments.includes(attachment)) ? failed.handoff : null;
        failed = null;
        return retry ?? freezeHandoff();
    }

    function closeWith(attemptClose) {
        // Publish the attempt before the close path can read the send barrier.
        pendingClose ??= Promise.resolve().then(attemptClose).finally(() => { pendingClose = null; });
        return pendingClose;
    }

    async function saveDraft(input, resizeComposer, draft) {
        let saved;
        try {
            saved = await commit({ content: draft.content.trim(), attachments: draft.normalizedAttachments, handoff: draft.handoff });
        } catch (error) {
            saved = { ok: false, error: describeError(error) };
        }
        if (!saved.ok) {
            input.value = [draft.content, input.value].filter(Boolean).join('\n\n');
            state.draftAttachments = [...draft.attachments, ...state.draftAttachments];
            failed = { handoff: draft.handoff, content: draft.content, attachments: draft.attachments, sessionId: state.assistantSessionId };
            reportFailure(saved.error);
        } else {
            state.editingMessageIndex = -1;
        }
        resizeComposer();
        return saved;
    }

    async function submit(input, resizeComposer) {
        if (state.isBusy) {
            cancelRun();
            return;
        }
        if (pendingClose || state.isClosingAssistant || state.isPreparingRun || state.isClearingConversation) return;
        const draft = { content: input.value, attachments: state.draftAttachments,
            normalizedAttachments: normalizeAttachments(state.draftAttachments) };
        if (!draft.content.trim() && !draft.normalizedAttachments.length) return;
        draft.handoff = takeHandoff(draft);
        const run = prepareRun();

        input.value = '';
        state.draftAttachments = [];
        state.composeMenuOpen = false;
        state.isPreparingRun = true;
        const saving = saveDraft(input, resizeComposer, draft).finally(() => { pendingSend = null; });
        pendingSend = { saving, attachmentSlots: draft.attachments.length };
        let saved;
        try {
            resizeComposer();
            render();
            saved = await saving;
            if (saved.ok) {
                // A refused close leaves this committed message in the open window.
                // Resume its one dispatch, unless another close is already pending.
                while (pendingClose) {
                    if (await pendingClose) return;
                }
            }
        } finally {
            state.isPreparingRun = false;
        }
        if (saved.ok) await executeRun(run);
        else render();
    }

    return { submit, closeWith, waitForPendingSend: () => pendingSend?.saving,
        reservedAttachmentSlots: () => pendingSend?.attachmentSlots ?? 0 };
}
