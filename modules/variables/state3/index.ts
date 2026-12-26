import { createModuleEvents, event_types } from '../../../core/event-manager.js';
import { observeBackgroundTask } from '../../../shared/common/async-errors.js';
import { mergeAbortSignals } from '../../../shared/common/abort-utils.js';
import { isGenerating } from '../../../shared/common/sillytavern-generation-state.js';
import { waitForAfterAiReady } from '../../../core/after-ai-gate.js';
import { captureReplyVersion, trackSwipeDeletion } from '../shared/reply-version.js';
import { createReplyTasks } from './runtime/reply-tasks.js';
import { createSettlementService } from './runtime/service.js';
import { createHostAdapter, state3Context as getContext, inGroup, latestUserIndex, type ChatMessage } from './runtime/host.js';
import { compileDefinition } from './definition/compile.js';
import { trySettlement } from './engine/settle.js';
import { diagnostic, reject } from './engine/diagnostics.js';
import { recordResult, isOpeningReceipt, isPanelReceipt, isReviewReceipt } from './runtime/history.js';
import { connectPanel, notifyPanel } from './runtime/panel.js';
import { openDraft, workspaceDraft, saveDraft, checkDraft, verifyDraft, saveCardDraft, exportRules, prepareRuleImport, importRules } from './definition/authoring.js';
import { onRulesSaved } from './definition/card-host.js';
import { createRuleRefresh } from './definition/refresh.js';
import { currentCard, readCharacter } from '../../card-workspace/host.js';
import { createState3Page } from './ui/settings.js';
import type { FloorResult } from './ui/result-dialog.js';
import { notifyError } from './ui/notifications.js';
import { CHAT_KEY, CARD_EXTENSION } from './definition/format.js';
import { createState3Macros } from './model/macros.js';
import { createState3Updater } from './model/updater.js';
import { createBeforeGeneration } from './runtime/before-generation.js';
import { digest } from './definition/digest.js';
import { readSettings, saveSettings, state3Selected, selectState3 } from './runtime/settings.js';
export { state3Selected } from './runtime/settings.js';
import type { Receipt, Result, RunOptions, Success } from './types.js';
import type { State3Api } from './runtime/api.js';
import { authorizeExtensions, assertExtensionTrust, revokeExtensionTrust, extensionTrust } from './extensions/trust.js';
import { testDraftExtension } from './extensions/testing.js';
import { EXTENSION_COPY } from './extensions/copy.js';

let runtime: { page: ReturnType<typeof createState3Page>; modeChanged(): void; dispose(): void } | undefined;

// The selected swipe owns the changes. A live attempt can add diagnostics or a pending save.
function withFeedback(recorded: Success, live: Result, entries: Receipt[]): Result {
    if (!live.ok) {return { ...live, breakdown: entries };}
    if (live.rolledBack) {return entries.every(isOpeningReceipt) ? live : recorded;}
    if (!recorded.breakdown && live.receipt && recorded.receipt?.id === live.receipt.id) {return live;}
    // A correction explains its own delta in the preview, never the whole floor's total.
    const review = live.receipt && isReviewReceipt(live.receipt);
    const sameSettlement = live.receipt && recorded.receipt?.id === live.receipt.id && recorded.receipt.revision === live.receipt.revision;
    return { ...(review ? {} : live), ...recorded, provenance: !review && sameSettlement ? live.provenance : recorded.provenance,
        diagnostics: live.diagnostics, persistence: live.persistence,
        saved: recorded.saved === false ? false : live.saved, restoration: live.restoration };
}

export function initState3() {
    if (runtime) {return;}
    const events = createModuleEvents('variables3'), macros = createState3Macros();
    let lastResult: Result | undefined, page: ReturnType<typeof createState3Page> | undefined;
    let resultMessage: ChatMessage | undefined;
    let failureRevision: number | null | undefined;
    let beforeResult: Success | undefined;
    let swipeRecovery: MutationObserver | undefined;
    let lifecycle = new AbortController(), selectedMode = state3Selected();
    let newChat: { chat: ChatMessage[]; metadata: object } | undefined;
    let openingWork: { epoch: AbortController; promise: Promise<Result | undefined> } | undefined;
    let resultSequence = 0;
    let writes = 0;
    async function writing<T>(work: () => Promise<T>) {
        writes++; notifyPanel();
        try {return await work();}
        finally {writes--; notifyPanel();}
    }
    const adapter = createHostAdapter({ confirmed: () => replies.confirmed() });
    const topology = new MutationObserver(() => { if (adapter.rememberOrder()) {replies.checkIdle(); refresh();} });
    const chatElement = document.getElementById('chat');
    if (chatElement) {topology.observe(chatElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['mesid'] });}
    const extensionHost = { authorize: assertExtensionTrust, requestAuthorization: authorizeExtensions, context: getContext, passage: (index: number) => getContext().chat[index]?.mes || '' };
    const service = createSettlementService(adapter, extensionHost);
    const report = (promise: Promise<unknown>) => {
        const handled = promise.catch(notifyError);
        observeBackgroundTask(handled, { source: import.meta.url, operation: 'state3' });
        return handled;
    };
    function available(capturing = false) {
        lifecycle.signal.throwIfAborted();
        if (!state3Selected()) {reject('not-enabled');}
        if (openingWork?.epoch === lifecycle || !openingReady()) {reject('commit-busy');}
        if (isGenerating()) {reject(capturing ? 'context-busy' : 'commit-busy');}
    }
    const owned = <T extends RunOptions>(options?: T) => ({ ...options, signal: mergeAbortSignals(lifecycle.signal, options?.signal)! });
    async function syncProjection() {
        if (lifecycle.signal.aborted) {return;}
        if (!state3Selected() || inGroup(getContext())) { macros.clear(); return; }
        try {
            const epoch = lifecycle;
            macros.clear();
            const result = await service.inspect();
            if (epoch !== lifecycle || epoch.signal.aborted) {return;}
            if (!result.ok) { macros.clear(); return; }
            macros.set(compileDefinition(result.bundle));
        } catch (error) {
            if (['chat-missing', 'character-missing'].includes(diagnostic(error).code)) { macros.clear(); return; }
            throw error;
        }
    }
    const retain = async (promise: Promise<Result>, index?: number, commitsOnly = false): Promise<Result> => {
        const epoch = lifecycle, sequence = ++resultSequence;
        const current = () => epoch === lifecycle && !epoch.signal.aborted && sequence === resultSequence;
        const ctx = getContext(), target = index === undefined ? [...ctx.chat].reverse().find(message => !message.is_user && !message.is_system) : ctx.chat[index];
        let result: Result;
        try { result = await promise; }
        catch (error) { result = { ok: false, diagnostics: [diagnostic(error)] }; }
        if (commitsOnly && (!result.ok || !result.committed)) {return result;}
        if (epoch === lifecycle && target) {replies.complete(ctx.chat.indexOf(target), result);}
        const interrupted = !result.ok && result.diagnostics[0]?.code === 'context-busy' && replies.executing;
        if (current() && !interrupted) {
            lastResult = result; resultMessage = target;
            failureRevision = !result.ok && target ? adapter.floorRevision(target) : undefined;
            await syncProjection();
            if (!current()) {return result;}
            if (result.ok && result.receipt?.beforeUpdate) {beforeResult = result;}
            refresh();
            if (result.ok && result.committed) {document.dispatchEvent(new CustomEvent('lwb:state3:committed', { detail: structuredClone(result) }));}
        }
        return result.ok || !result.items && !result.diagnostics[0]?.syntax ? result : replies.publicFailure(result);
    };
    // Every rule writeback, through CardFiles or this API, refreshes the description macros before it resolves.
    const rulesChanged = async () => {
        before.changed();
        try {await syncProjection();} finally {refresh();}
    };
    const stopRulesSaved = onRulesSaved(rulesChanged);
    const reloadRules = createRuleRefresh({ current: currentCard, read: readCharacter, changed: rulesChanged });
    const autoAfter = () => readSettings().auto && adapter.bundle().definition.updates.includes('after');
    const replies: ReturnType<typeof createReplyTasks> = createReplyTasks({
        context: getContext,
        bundle: adapter.bundle,
        floorRevision: adapter.floorRevision,
        captureFailed: error => notifyError({ code: 'failure-capture', cause: diagnostic(error) }),
        enabled: intent => state3Selected() && !inGroup(getContext()) && Boolean(getContext().chatMetadata[CHAT_KEY])
            && (intent === 'continue' || autoAfter()),
        busy: () => updater.status().busy,
        retryIndex: () => updater.status().retryIndex,
        idle: signal => waitForAfterAiReady(String(getContext().chatId), signal),
        run: (index, signal, intent): Promise<Result> => {
            // A completed continuation invalidates its swipe even with automatic requests off.
            if (intent === 'continue' && !autoAfter()) {
                return retain(service.rollback({ index, signal }, { queuedReply: true, scope: 'swipe' }), index);
            }
            return retain(updater.update({ stage: 'after', index, signal, origin: 'reply', intent }), index);
        },
        refresh,
        observe: work => observeBackgroundTask(report(work), { source: import.meta.url, operation: 'afterGeneration' }),
    });
    const updater = createState3Updater({ service, adapter, available, idle: waitForAfterAiReady, track: replies.track, sent: replies.sent, observe: replies.observeUpdate, changed: () => { refresh(); replies.wake(); }, rewound: async () => {
        lastResult = undefined; resultMessage = undefined; beforeResult = undefined;
        await syncProjection(); refresh();
    } });
    const before = createBeforeGeneration({ adapter, service, updater, retain, refresh, report, ready: openingReady, drainReplies: replies.drain });
    const writable = () => { available(); if (before.status().busy || replies.running) {reject('commit-busy');} };
    const api: State3Api = {
        async stage(options) {
            writable();
            const staged = await service.stage(owned(options));
            const run = staged.run;
            staged.run = (input, settings) => settings?.preview === false
                ? writing(() => run(input, settings)) : run(input, settings);
            return staged;
        },
        apply(input, options) { writable(); return writing(() => retain(service.apply(input, owned(options)), options?.index)); },
        // Previews never replace the live result or its pending save.
        async preview(input, options) {
            available();
            try { return await service.preview(input, owned(options)); }
            catch (error) { return { ok: false, diagnostics: [diagnostic(error)] }; }
        },
        undo(options) { writable(); return writing(() => retain(service.undo(owned(options)), options?.index)); },
        inspect: () => service.inspect(),
        openingIndex: adapter.openingIndex,
        async enable(options) {
            lifecycle.signal.throwIfAborted();
            if (isGenerating()) {reject('commit-busy');}
            const epoch = lifecycle;
            return retain((async () => {
                const result = await service.enable(owned(options));
                if (result.ok && result.committed && epoch === lifecycle && !epoch.signal.aborted) {
                    selectState3(); selectedMode = true;
                }
                return result;
            })());
        },
        async tryDefinition(bundle, input = [], options = {}) {
            try {
                return await trySettlement(compileDefinition(bundle), input, options);
            } catch (error) { return { ok: false, diagnostics: [diagnostic(error)] }; }
        },
        openDraft, saveDraft, checkDraft, verifyDraft, exportRules, prepareRuleImport,
        saveCardDraft, importRules,
        refreshRules: options => reloadRules({ ...options, signal: mergeAbortSignals(lifecycle.signal, options.signal)! }),
        lastResult: () => lastResult && !lastResult.ok ? replies.publicFailure(lastResult) : lastResult,
        listFailures: replies.failures.listFailures, getFailure: replies.failures.getFailure,
        replayFailure: (id, options) => replies.failures.replayFailure(id, owned(options)),
        verifyFailure: (id, draft, options) => replies.failures.verifyFailure(id, draft, owned(options)),
        async retrySave() {
            const epoch = lifecycle, result = lastResult;
            const saved = await adapter.retrySave();
            if (epoch !== lifecycle || epoch.signal.aborted || lastResult !== result) {return saved;}
            if (result?.ok && result.saved === false) {
                lastResult = { ...result, saved: true }; delete lastResult.persistence;
                if (beforeResult === result) {beforeResult = lastResult;}
            }
            refresh();
            if (result?.ok && result.saved === false && result.receipt?.beforeUpdate && resultMessage) {await before.resume(getContext().chat.indexOf(resultMessage));}
            return saved;
        }, settings: readSettings, saveSettings,
        update: options => {if (replies.running) {reject('commit-busy');} return retain(updater.update(owned({ stage: 'after' as const, localOnly: options?.localOnly })));},
        recomputeBefore: (index, options) => before.run(index, options?.localOnly), skipBefore: index => before.skip(index), undoBefore: index => before.undo(index),
        previewRequest: options => updater.previewRequest(owned(options)),
        cancel: () => { replies.cancel(); before.cancel(); refresh(); }, updateStatus: () => before.status(),
        revokeExtensionTrust,
        extensionTrust: () => extensionTrust(adapter.bundle()),
        authorizeExtensions: options => authorizeExtensions(adapter.bundle(), owned(options).signal),
        async testExtension(draft, test, options = {}) {
            const ctx = getContext(), avatar = ctx.characters[ctx.characterId]?.avatar, chat = ctx.chat;
            const assertCurrent = () => {
                const next = getContext();
                if (next.characters[next.characterId]?.avatar !== draft.avatar || avatar !== draft.avatar || next.chat !== chat) {reject('stale-target');}
            };
            assertCurrent();
            if (test.kind !== 'calculate' && !globalThis.confirm(EXTENSION_COPY.liveConfirm)) {return { ok: false, diagnostics: [{ code: 'cancelled' }] };}
            return testDraftExtension(draft, test, owned(options), { ...extensionHost, authorize: async () => {} }, assertCurrent);
        },
        async openAssistant({ assertDraft, ...options } = {}) {
            const { openCardWorkspace } = await import('../../assistant/assistant.js');
            await openCardWorkspace({ variables: true, version: '3.0', ...options,
                assertWorkspace: assertDraft && ((card, files) => {
                    if (currentCard().avatar !== card.avatar) {reject('stale-target');}
                    assertDraft(workspaceDraft(card, files));
                }),
            });
        },
    };
    const disconnectPanel = connectPanel({
        enabled: () => state3Selected() && !inGroup(getContext()),
        busy: () => Boolean(writes || isGenerating() || openingWork?.epoch === lifecycle || before.status().busy || replies.running),
        edit(edits) {
            writable();
            if (writes) {reject('commit-busy');}
            const ctx = getContext(), epoch = lifecycle;
            let index = ctx.chat.length - 1;
            while (index >= 0 && ctx.chat[index].is_system) {index--;}
            if (index < 0) {reject('target-missing');}
            return writing(async () => {
                const result = await service.editPanel(index, edits);
                if (epoch === lifecycle && !epoch.signal.aborted) {
                    lastResult = result; resultMessage = ctx.chat[index];
                    refresh();
                    document.dispatchEvent(new CustomEvent('lwb:state3:committed', { detail: structuredClone(result) }));
                }
                return result;
            });
        },
        retrySave: () => api.retrySave(),
    });
    page = createState3Page(api, (index, wholeFloor) => {
        const snapshot = adapter.capture(index, [], 'replace');
        const targets = wholeFloor || service.updateScope(snapshot.records, index) === 'suffix' ? snapshot.rollback!.targets : [];
        return { targets, assertCurrent() {
            if (!adapter.isCurrent(snapshot)) {reject('stale-target');}
            adapter.assertMutable(snapshot);
            snapshot.rollback!.assertCurrent();
        } };
    }, replies.failures);
    function refresh() {
        if (lifecycle.signal.aborted) {return;}
        if (lastResult && !lastResult.ok) {lastResult = replies.retained(lastResult);}
        if (beforeResult?.extensions) {
            const retained = replies.retainedBefore(beforeResult);
            if (lastResult === beforeResult) {lastResult = retained;}
            beforeResult = retained;
        }
        notifyPanel();
        if (!state3Selected() || inGroup(getContext())) { document.querySelectorAll('.lwb-state3-controls').forEach(node => node.remove()); return; }
        try {
            const snapshot = adapter.view();
            if (!snapshot) { document.querySelectorAll('.lwb-state3-controls').forEach(node => node.remove()); return; }
            const ctx = getContext(), definition = adapter.bundle().definition, updates = definition.updates;
            const userIndex = latestUserIndex(ctx.chat);
            const showUser = updates.includes('before') && ctx.chat[userIndex]?.mes?.trim() || snapshot.records[userIndex]?.entries.some(isPanelReceipt);
            const beforeIndex = showUser ? userIndex : -1;
            const project = (index: number) => {
                const result = recordResult(snapshot.state, snapshot.records, index);
                if (result?.receipt && result.receipt.revision === snapshot.failedRevision) {result.saved = false;}
                return result;
            };
            const floors = beforeIndex >= 0 && beforeIndex !== snapshot.index ? [beforeIndex, snapshot.index] : [snapshot.index];
            const results: FloorResult[] = floors.flatMap(index => {
                const projected = project(index), receipt = projected?.receipt;
                return receipt ? [{ index, firstUpdate: service.updateScope(snapshot.records, index) === 'append',
                    result: (!projected?.breakdown && receipt.id === beforeResult?.receipt?.id && receipt.revision === beforeResult.receipt.revision ? beforeResult : projected) as Result,
                    stage: ctx.chat[index]?.is_user ? 'before' as const : 'after' as const,
                    edited: Boolean(receipt.beforeUpdate && receipt.beforeUpdate.inputDigest !== digest(ctx.chat[index]?.mes)) }] : [];
            });
            const resultIndex = resultMessage ? getContext().chat.indexOf(resultMessage) : snapshot.index;
            if (lastResult && !lastResult.ok && resultMessage && failureRevision !== adapter.floorRevision(resultMessage)) {
                lastResult = undefined; resultMessage = undefined;
            }
            if (lastResult && resultIndex >= 0) {
                const existing = results.find(item => item.index === resultIndex);
                // Public staged commits can outlive the last retained feedback.
                // A newer receipt on this floor owns its display, not the cache.
                if (lastResult.ok && lastResult.receipt && existing?.result.ok && existing.result.receipt
                    && existing.result.receipt.revision > lastResult.receipt.revision) {
                    lastResult = undefined; resultMessage = undefined;
                } else if (existing?.result.ok) {
                    existing.result = withFeedback(existing.result, lastResult, snapshot.records[resultIndex].entries);
                } else if (existing) {existing.result = lastResult;} else {results.push({ index: resultIndex, result: lastResult,
                    stage: ctx.chat[resultIndex]?.is_user ? 'before' : 'after', edited: false });}
            }
            const timelines = replies.views();
            for (const item of results) {
                const { index, result } = item, message = ctx.chat[index];
                if (!message || !floors.includes(index) || !result.ok || !result.receipt) {continue;}
                const sameVersion = captureReplyVersion(message), tailId = snapshot.records[index].entries.at(-1)?.id;
                const { single, floor } = service.undoScope(snapshot, index);
                const current = () => {
                    const now = adapter.capture(index);
                    if (now.metadata !== ctx.chatMetadata || now.message !== message || !sameVersion()
                        || now.revision !== snapshot.revision || now.records[index]?.entries.at(-1)?.id !== tailId) {reject('stale-target');}
                    return now;
                };
                if (floor && (item.stage !== 'before' || result.saved !== false && updates.includes('before'))) {
                    item.undoFloor = () => {
                        writable();
                        if (!service.undoScope(current(), index).floor) {reject('stale-target');}
                        return item.stage === 'before' ? api.undoBefore(index) : api.undo({ index, all: true });
                    };
                }
                if (index !== snapshot.index || snapshot.failedRevision !== undefined || !service.canReview(snapshot, index)) {continue;}
                const assertReply = () => {
                    writable();
                    if (writes || adapter.view()?.failedRevision !== undefined) {reject('commit-busy');}
                    const now = current();
                    if (!service.canReview(now, index)) {reject('stale-target');}
                    return now;
                };
                if (updates.includes('after')) {
                    item.review = (review, signal) => {
                        assertReply();
                        return retain(updater.update(owned({ index, stage: 'after' as const, review, signal })), index, true);
                    };
                }
                if (single?.review) {
                    item.undoReview = () => {
                        if (!service.undoScope(assertReply(), index).single?.review) {reject('stale-target');}
                        return api.undo({ index });
                    };
                }
            }
            const latest = new Map(results.map(item => [item.index, item]));
            for (const [index, task] of timelines) {
                const receipt = snapshot.records[index].entries.at(-1);
                if (task.revision !== undefined && task.revision !== (receipt?.revision ?? null)) {timelines.delete(index); continue;}
                const item = latest.get(index);
                if (item && task.edited) {item.edited = true;}
                const feedback = task.unsaved ?? task.failure;
                if (feedback && !item) {
                    results.push({ index, result: feedback, stage: task.stage, edited: false });
                } else if (task.failure && item?.result.ok && item.result.saved !== false && item.result.receipt?.beforeUpdate?.outcome !== 'failed') {
                    item.result = withFeedback(item.result, task.failure, snapshot.records[index].entries);
                }
            }
            // No retry control is available during an update. Avoid compiling
            // the rules on each progress event for an earlier failed floor.
            if (!before.status().busy) {
                for (const item of results) {
                    if (item.stage && floors.includes(item.index) && (!item.result.ok || item.result.receipt?.beforeUpdate?.outcome === 'failed')) {
                        item.localRetry = !updater.usesModel(item.stage);
                    }
                }
            }
            page?.mountControl(snapshot.index, results, { updates, beforeIndex, definition, timelines,
                history: {
                    before: index => snapshot.records[index]?.entries.find(entry => entry.beforeUpdate)?.beforeUpdate,
                    stage(index) {
                        const tail = snapshot.records[index]?.entries.at(-1);
                        if (tail && !isOpeningReceipt(tail)) {return ctx.chat[index]?.is_user ? 'before' : 'after';}
                    },
                    result(index, feedback) {
                        const recorded = project(index);
                        return recorded && feedback ? withFeedback(recorded, feedback, snapshot.records[index].entries) : recorded ?? feedback;
                    },
                },
                cancelTask(index) {
                    replies.cancel(index);
                    before.cancelTask(index);
                    refresh();
                },
            });
        }
        catch (error) { if (!['chat-missing', 'character-missing'].includes(diagnostic(error).code)) {throw error;} }
    }
    function greetingNeedsInitialization() {
        const ctx = getContext(), message = ctx.chat[0];
        if (!state3Selected() || inGroup(ctx) || ctx.chat.length !== 1 || message?.is_user || message?.is_system) {return false;}
        const snapshot = adapter.capture(0);
        if (!snapshot.opening) {return false;}
        if (!ctx.chatMetadata[CHAT_KEY]) {return newChat?.chat === ctx.chat && newChat.metadata === ctx.chatMetadata;}
        return snapshot.history?.openingMode === 'per-swipe' && !snapshot.records[0]?.entries.some(isOpeningReceipt);
    }
    function openingReady() {
        const ctx = getContext();
        if (inGroup(ctx) || !ctx.characters?.[ctx.characterId]?.data?.extensions?.[CARD_EXTENSION]) {return true;}
        return adapter.openingReady();
    }
    function initializeGreeting() {
        if (openingWork?.epoch === lifecycle) {return openingWork.promise;}
        if (!greetingNeedsInitialization()) {return;}
        const epoch = lifecycle, ctx = getContext();
        const own = { epoch, promise: undefined as unknown as Promise<Result | undefined> };
        own.promise = (async () => {
            try {
                const result = ctx.chatMetadata[CHAT_KEY]
                    ? await service.initializeOpening({ signal: epoch.signal })
                    : await service.enable({ signal: epoch.signal });
                return result;
            } finally { if (openingWork === own) {openingWork = undefined;} }
        })();
        openingWork = own;
        return own.promise;
    }
    function changed() {
        const ctx = getContext();
        if (newChat?.chat !== ctx.chat || newChat.metadata !== ctx.chatMetadata) {newChat = undefined;}
        clearSwipeRecovery(); replies.clear(); lifecycle.abort(); lifecycle = new AbortController();
        before.changed(); macros.clear(); lastResult = undefined; resultMessage = undefined; beforeResult = undefined; adapter.remember();
        page?.targetChanged(); refresh(); observeBackgroundTask(report(syncProjection()), { source: import.meta.url, operation: 'projection' });
    }
    function modeChanged() { if (state3Selected() !== selectedMode) { selectedMode = state3Selected(); changed(); } else {refresh();} }
    function invalidateResult() {
        lifecycle.abort(); lifecycle = new AbortController();
        lastResult = undefined; resultMessage = undefined;
        before.cancel(); beforeResult = undefined;
        page?.targetChanged();
    }
    function clearSwipeRecovery() { swipeRecovery?.disconnect(); swipeRecovery = undefined; }
    function watchSwipeRecovery(index: number) {
        clearSwipeRecovery();
        if (!state3Selected()) {return;}
        const ctx = getContext(), message = ctx.chat[index];
        if (!message?.swipes || message.swipe_id !== message.swipes.length) {return;}
        const pendingSwipe = message.swipe_id;
        swipeRecovery = new MutationObserver(() => {
            if (getContext().chat !== ctx.chat) {clearSwipeRecovery(); return;}
            if (message.swipe_id === message.swipes!.length) {return;}
            clearSwipeRecovery();
            if (message.swipe_id === pendingSwipe) {refresh(); return;}
            observeBackgroundTask(report(restoreSelection('swipe', ctx.chat.indexOf(message))), { source: import.meta.url, operation: 'swipe-recovery' });
        });
        const chat = document.getElementById('chat'), floor = chat?.querySelector(`.mes[mesid="${index}"]`);
        if (chat) {swipeRecovery.observe(chat, { childList: true });}
        if (floor) {swipeRecovery.observe(floor, { attributes: true, attributeFilter: ['swipeid'] });}
    }
    async function restoreSelection(kind: 'delete' | 'swipe', index?: number) {
        if (!state3Selected()) {return;}
        const change = adapter.selectionChange(kind, index);
        const ctx = getContext(), status = before.status();
        replies.prune();
        const workIndex = status.index ?? status.retryIndex;
        if (change.previous.length || change.next.length || index === workIndex || index === 0 && openingWork
            || kind === 'delete' && !replies.executing) {
            invalidateResult();
        } else if (index !== undefined && resultMessage === ctx.chat[index]) {
            lastResult = undefined; resultMessage = undefined; page?.targetChanged();
        }
        // Receipt restoration publishes synchronously. Initialization must start
        // from that common baseline, without waiting for an older disk save.
        const restoration = change.previous.length || change.next.length
            ? service.restoreSelection(change.previous, change.next, { check: change.historical, signal: lifecycle.signal }) : undefined;
        const initialization = initializeGreeting();
        if (restoration || initialization) {
            // The host may move messages while persistence is pending. Capture
            // this selection's receipt now, never from its old position later.
            const snapshot = adapter.capture(index);
            const restoredReceipt = snapshot.records[snapshot.index]?.entries.at(-1);
            observeBackgroundTask(report(retain((async () => {
                const [restored, initialized] = await Promise.all([restoration, initialization]);
                const result = initialized ?? restored;
                if (!result) {return service.inspect();}
                if (!result.ok) {return result;}
                const receipt = result.receipt ?? restoredReceipt;
                return { ...result, ...(receipt ? { receipt } : {}) };
            })(), index)), { source: import.meta.url, operation: 'selection-save' });
            await syncProjection();
        }
        refresh();
    }
    events.on(event_types.CHAT_CHANGED, changed);
    if (event_types.CHARACTER_DELETED) {events.on(event_types.CHARACTER_DELETED, ({ character }: { character: { avatar: string } }) => revokeExtensionTrust(character.avatar));}
    events.on(event_types.MESSAGE_DELETED, () => {
        clearSwipeRecovery();
        return report(restoreSelection('delete'));
    });
    events.on(event_types.MESSAGE_SWIPED, (index: number) => {
        const restoring = report(restoreSelection('swipe', Number(index)));
        watchSwipeRecovery(Number(index));
        return restoring;
    });
    events.on(event_types.MESSAGE_EDITED, refresh);
    events.on(event_types.MORE_MESSAGES_LOADED, refresh);
    events.on(event_types.MESSAGE_SWIPE_DELETED, ({ messageId, swipeId }: { messageId: number; swipeId: number }) => {
        const message = getContext().chat[messageId];
        if (!state3Selected() || !message) {return;}
        trackSwipeDeletion(message, swipeId);
        if (messageId === 0 && adapter.openingDeleted(swipeId)) {return report(restoreSelection('swipe', 0));}
    });
    events.on(event_types.SETTINGS_UPDATED, modeChanged);
    events.on(event_types.CHARACTER_MESSAGE_RENDERED, (_index: number, source?: string) => { replies.probe(source); refresh(); });
    events.on(event_types.GENERATION_STARTED, async (type: string, _options: unknown, dryRun: boolean) => {
        if (dryRun) {return syncProjection();}
        if (!state3Selected() || !['normal', 'regenerate', 'swipe', 'continue', undefined, ''].includes(type)) {return;}
        if (type === 'continue' && updater.settling(getContext().chat.length - 1)) {return;}
        replies.begin(type);
        if (isGenerating()) {replies.checkIdle();}
        const epoch = lifecycle, initialization = initializeGreeting();
        if (initialization) {
            let initialized: Result | undefined;
            try { initialized = await initialization; }
            catch (error) {
                if (epoch !== lifecycle || epoch.signal.aborted) {throw error;}
                initialized = { ok: false, diagnostics: [diagnostic(error)] };
            }
            if (epoch !== lifecycle || epoch.signal.aborted) {reject('stale-target');}
            if (initialized && !initialized.ok) {
                await retain(Promise.resolve(initialized), 0);
                const { code, ...details } = initialized.diagnostics[0]; reject(code, details);
            }
        }
        adapter.remember();
        return syncProjection();
    });
    events.on(event_types.MESSAGE_RECEIVED, (_index: number, source?: string) => replies.probe(source));
    events.on(event_types.GENERATION_ENDED, () => { replies.probe(); replies.checkIdle(); });
    events.on(event_types.CHAT_CREATED, async () => {
        const ctx = getContext();
        if (inGroup(ctx) || !state3Selected() || ctx.chatMetadata?.[CHAT_KEY]) {return;}
        if (ctx.characters?.[ctx.characterId]?.data?.extensions?.[CARD_EXTENSION]) {
            newChat = { chat: ctx.chat, metadata: ctx.chatMetadata };
            const signal = lifecycle.signal, initialization = initializeGreeting();
            if (!initialization) {return;}
            const result = await retain(initialization.then(async (result): Promise<Result> => result ?? await service.inspect()), 0);
            if (!signal.aborted && !result.ok) {result.diagnostics.forEach(notifyError);}
        }
    });
    window.LWB_StateV3 = api;
    runtime = { page, modeChanged, dispose() { disconnectPanel(); stopRulesSaved(); lifecycle.abort(); replies.clear(); clearSwipeRecovery(); topology.disconnect(); before.dispose(); macros.dispose(); events.cleanup(); page?.dispose(); delete window.LWB_StateV3; } };
    refresh();
    if (state3Selected()) {observeBackgroundTask(report(syncProjection()), { source: import.meta.url, operation: 'projection' });}
}
export async function openState3(page?: 'play' | 'author', tab?: 'rules' | 'extensions', path?: string) {
    try { if (!runtime) {reject('not-enabled');} await runtime.page.open(page, tab, path); }
    catch (error) { notifyError(error); }
}
export function syncState3Mode() { runtime?.modeChanged(); }
export function cleanupState3() { runtime?.dispose(); runtime = undefined; }
