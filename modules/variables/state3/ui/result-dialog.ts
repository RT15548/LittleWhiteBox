import { observeBackgroundTask } from '../../../../shared/common/async-errors.js';
import { COPY, errorText, playerErrorText } from './copy.js';
import { element, showCheck, showResult, showDiagnostics, resultStage } from './result.js';
import { showExtensionDetails } from './extension-results.js';
import type { BeforeUpdate, Definition, Result, UpdateStage } from '../types.js';
import type { Draft } from '../definition/authoring.js';
import { replayExtension } from '../extensions/replay.js';
import type { State3Api } from '../runtime/api.js';
import { EXTENSION_COPY } from '../extensions/copy.js';
import { DEFINITION_FILE } from '../definition/format.js';
import { isPanelReceipt } from '../runtime/history.js';
import { openReview, type ReviewReply } from './review-dialog.js';
import { showProcess, showProgress } from './settlement-progress.js';
import { outcome, retryControl } from './result-outcome.js';
import type { Timeline } from '../runtime/reply-tasks.js';
import type { FailureSlot } from '../runtime/failure-slot.js';
import { investigateButton } from './failure-tools.js';

export interface FloorResult {
    index: number; result: Result; stage?: UpdateStage; edited?: boolean; firstUpdate?: boolean; localRetry?: boolean;
    review?: ReviewReply; undoReview?: () => Promise<Result>; undoFloor?: () => Promise<Result>;
}
export interface ResultHistory {
    before?(index: number): BeforeUpdate | undefined;
    stage(index: number): UpdateStage | undefined;
    result(index: number, feedback?: Result): Result | undefined;
}
interface DraftSource { handoff: () => Promise<Draft>; assertDraft?: (draft: Draft) => void; close?: () => void }
interface CheckedDraft extends DraftSource { result: Result }
export class DraftChanged extends Error {
    constructor() {super(COPY.changedDraft);}
}

/** The selected floor's current swipe, projected by the runtime; never a second history. */
export function createResultDialog(api: State3Api, confirmReplacement: (index: number, wholeFloor?: boolean) => boolean, failures?: FailureSlot) {
    const dialog = element('dialog', undefined, 'lwb-state3-dialog lwb-state3-result-dialog');
    const header = element('header'), title = element('h2', COPY.result), main = element('main'), notice = element('output');
    notice.setAttribute('role', 'status');
    let results: FloorResult[] = [], selected: number | undefined, standalone: Result | undefined, definition: Definition | undefined, check = false;
    let busyIndex = -1, phase = '', beforeIndex = -1, latestIndex = -1, retryIndex = -1;
    let tasks = new Map<number, Timeline>(), history: ResultHistory | undefined;
    let clock: ReturnType<typeof setInterval> | undefined;
    let recheck: (() => Promise<CheckedDraft | undefined>) | undefined;
    let author = false;
    let closeReview: (() => void) | undefined;
    let checkedDraft: DraftSource | undefined;
    const editableDraft = () => author && checkedDraft ? checkedDraft.handoff() : api.openDraft();
    const isLatest = (index: number | undefined, stage?: UpdateStage) => index === undefined || index >= 0 && index === (stage === 'before' ? beforeIndex : latestIndex);
    const current = (index: number | undefined, stage?: UpdateStage) => dialog.open && selected === index && isLatest(index, stage);
    const button = (label: string, action: () => unknown | Promise<unknown>) => {
        const node = element('button', label, 'menu_button'); node.type = 'button';
        node.addEventListener('click', () => observeBackgroundTask((async () => {
            if (!node.isConnected) {return;}
            node.disabled = true; notice.textContent = '';
            try { await action(); }
            catch (error) {
                if (error instanceof DraftChanged) {
                    if (check && dialog.open && node.isConnected) {standalone = undefined; checkedDraft = undefined; render();}
                } else {notice.textContent = (author ? errorText : playerErrorText)(error);}
            }
            finally { node.disabled = false; }
        })(), { source: import.meta.url, operation: 'resultAction' }));
        return node;
    };
    const tabs = element('nav', undefined, 'lwb-state3-result-tabs'), process = element('section', undefined, 'lwb-state3-process');
    const resultButton = button(COPY.resultTab, () => switchTab(false));
    const processButton = button(COPY.processTab, () => switchTab(true));
    tabs.append(resultButton, processButton);
    function switchTab(visible: boolean) {
        main.hidden = visible; process.hidden = !visible;
        resultButton.setAttribute('aria-pressed', String(!visible));
        processButton.setAttribute('aria-pressed', String(visible));
    }
    function resetView() {
        switchTab(false);
        main.scrollTop = process.scrollTop = 0;
        main.replaceChildren(); process.replaceChildren();
    }
    function render() {
        clearInterval(clock);
        const previous = main.querySelector<HTMLElement>('[data-receipt]');
        const previousScroll = main.scrollTop;
        main.replaceChildren(); process.replaceChildren();
        const item = results.find(item => item.index === selected);
        const info = failures?.listFailures()[0];
        const authorScene = author && !check && standalone && info && failures?.owns(standalone) ? info : undefined;
        const task = selected !== undefined ? tasks.get(selected) : authorScene
            ? [...tasks.values()].find(entry => entry.failureId === authorScene.id) : undefined;
        const stage = item?.stage ?? task?.stage ?? (selected === undefined ? undefined : history?.stage(selected));
        let result = selected === undefined ? standalone : item?.result;
        if (history && selected !== undefined && !isLatest(selected, stage) && (!task || task.finished)) {
            result = history.result(selected, result);
        }
        const displayedStage = resultStage(selected === busyIndex ? undefined : result, stage);
        if (displayedStage) {main.dataset.stage = displayedStage;} else {delete main.dataset.stage;}
        title.textContent = selected !== undefined ? [COPY.floorResult(selected), displayedStage && COPY.stageNames[displayedStage]].filter(Boolean).join(' · ') : check ? COPY.checkTitle : result?.ok && !result.committed ? COPY.previewTitle : COPY.result;
        tabs.hidden = !task || !!task.archived;
        if (tabs.hidden) {switchTab(false);}
        else if (task) {showProcess(process, task, result, definition);}
        if (task && !task.finished) {clock = showProgress(main, task, definition); return;}
        if (!task && selected === busyIndex) {main.append(element('p', phase, 'lwb-state3-status')); return;}
        const again = check && recheck && button(EXTENSION_COPY.again, async () => {
            const run = recheck;
            const next = await run?.();
            if (!dialog.open || !check || run !== recheck) {return;}
            standalone = next?.result; checkedDraft = next; notice.textContent = ''; render();
        });
        if (!result) {
            if (again) {main.append(element('p', COPY.changedDraft), again);}
            else {main.append(element('p', COPY.noResult));}
            return;
        }
        if (item?.edited || task?.edited) {main.append(element('p', COPY.beforeEdited));}
        const key = selected !== undefined && result.ok && result.receipt && !result.restoration && !result.diagnostics.length
            ? JSON.stringify([selected, result.receipt.id, result.receipt.revision, result.saved, task?.steps.length]) : undefined;
        const retained = key && previous?.dataset.receipt === key;
        const output = retained ? previous! : element('section');
        output.querySelector('.lwb-state3-actions')?.remove();
        if (key) {output.dataset.receipt = key;}
        if (check) {showCheck(output, result);}
        else if (!retained) {showResult(output, result, definition, author, task, selected !== undefined);}
        main.append(output);
        if (author) {
            showExtensionDetails(output, result.extensions);
        }
        const actions = element('div', undefined, 'lwb-state3-actions');
        const { failure: recordedFailure, rejection, unsaved } = outcome(result, task);
        const issues = (recordedFailure ?? rejection)?.diagnostics ?? result.diagnostics;
        const review = check && result.ok && !!result.warnings?.length;
        const attached = info && !check && (task?.failureId === info.id || authorScene);
        if (failures && info && attached) {
            actions.append(investigateButton(failures, info, api, button, () => dialog.close(), author ? editableDraft : undefined));
        }
        if (author && (review || !result.ok || recordedFailure || rejection || issues.some(issue => issue.code === 'extension-after-failed'))) {
            if (again) {actions.append(again);}
            const failed = result.extensions?.calls.find(call => call.error);
            if (failed) {actions.append(button(EXTENSION_COPY.retest, async () => {
                const tested = await api.testExtension(await editableDraft(), replayExtension(failed));
                const retest = element('section');
                retest.append(element('p', tested.ok ? EXTENSION_COPY.testPassed : EXTENSION_COPY.testFailed));
                if (!tested.ok) {showDiagnostics(retest, tested.diagnostics, undefined, true);}
                else {retest.append(element('pre', JSON.stringify(tested.output, null, 2)));}
                showExtensionDetails(retest, tested.extensions); main.append(retest);
            }));}
            const open = async (reveal: boolean) => {
                const source = checkedDraft;
                const draft = await editableDraft();
                const path = issues.find(issue => typeof issue.path === 'string')?.path;
                await api.openAssistant({ path: typeof path === 'string' ? draft.root + path : reveal || review ? draft.root + DEFINITION_FILE : undefined,
                    assertDraft: source?.assertDraft && (snapshot => {
                        if (!dialog.open || !check || checkedDraft !== source) {throw new DraftChanged();}
                        source.assertDraft!(snapshot);
                    }),
                    ...reveal ? { reveal } : { message: review ? COPY.reviewRequest : EXTENSION_COPY.repairRequest,
                        context: JSON.stringify(review ? { warnings: result.warnings } : check ? result : {
                            diagnostics: issues.map(({ code, operation, action, rule, path, functionId, origin }) =>
                                ({ code, operation, action, rule, path, functionId, origin })),
                        }) },
                });
                source?.close?.(); dialog.close();
            };
            actions.append(button(EXTENSION_COPY.open, () => open(true)));
            if (!attached) {actions.append(button(review ? COPY.review : EXTENSION_COPY.repair, () => open(false)));}
        }
        const index = selected;
        const idle = !author && ![...tasks.values()].some(entry => !entry.finished);
        const latest = idle && isLatest(index, stage);
        const action = (label: string, run: () => unknown | Promise<unknown>, confirm?: (index: number) => boolean) => {
            const node = button(label, () => {
                if (!current(index, stage) || confirm && (index === undefined || !confirm(index))) {return;}
                if (node.isConnected && current(index, stage)) {return run();}
            });
            return node;
        };
        if (idle && result.ok && result.saved === false) {
            actions.append(button(COPY.retrySave, async () => {
                if (!dialog.open || selected !== index) {return;}
                notice.textContent = COPY.phases.saving;
                await api.retrySave();
                if (selected === undefined) {standalone = api.lastResult();}
                notice.textContent = ''; render();
            }));
        }
        if (!unsaved && latest && busyIndex < 0 && item?.undoReview) {
            actions.append(action(COPY.undoReview, item.undoReview, () => globalThis.confirm(COPY.undoReviewConfirm)));
        }
        const panelOnly = result.ok && result.receipt && isPanelReceipt(result.receipt);
        const awaitingFirst = item?.firstUpdate && result.ok && !result.receipt?.beforeUpdate;
        const retry = retryControl(result, task, index === retryIndex, item?.localRetry);
        if (latest && index !== undefined && stage && busyIndex < 0 && retry) {
            actions.append(action(COPY[retry.key], () => stage === 'before' ? api.recomputeBefore(index, retry.options) : api.update(retry.options),
                floor => retry.confirm(api.updateStatus().retryIndex === floor) && confirmReplacement(floor)));
            if (stage === 'before') {actions.append(action(COPY.skipBefore, () => api.skipBefore(index), confirmReplacement));}
            if (retry.hint) {actions.append(element('small', retry.hint));}
        } else if (latest && index !== undefined && stage === 'before' && busyIndex < 0 && !panelOnly && !awaitingFirst && !unsaved) {
            actions.append(action(COPY.recompute, () => api.recomputeBefore(index), confirmReplacement));
        }
        if (!unsaved && latest && busyIndex < 0 && item?.undoFloor) {
            actions.append(action(COPY.undoReply, item.undoFloor, floor => confirmReplacement(floor, true)));
        }
        if (actions.childNodes.length && selected !== undefined && (recordedFailure || unsaved || attached)) {
            const firstDetail = output.querySelector('details');
            if (firstDetail) {firstDetail.before(actions);} else {output.append(actions);}
        } else {main.append(actions);}
        main.scrollTop = retained ? previousScroll : 0;
    }
    header.append(title, button(COPY.close, () => dialog.close()));
    dialog.append(header, tabs, main, process, notice); document.body.append(dialog);
    dialog.addEventListener('close', () => {
        if (!dialog.open) {clearInterval(clock); resetView(); standalone = undefined; recheck = undefined; checkedDraft = undefined;}
    });
    return {
        sync(next: FloorResult[], index: number, status: ReturnType<State3Api['updateStatus']>, userIndex = -1, rules?: Definition,
            timelines = new Map<number, Timeline>(), recorded?: ResultHistory) {
            tasks = timelines; history = recorded;
            results = next; latestIndex = index; busyIndex = status.busy ? status.index ?? index : -1; phase = COPY.phaseLabel(status); beforeIndex = userIndex; definition = rules; retryIndex = status.retryIndex ?? -1;
            if (dialog.open && selected !== undefined) {render();}
        },
        review(run: ReviewReply) {
            closeReview?.();
            closeReview = openReview(run, definition, () => api.retrySave(), () => {closeReview = undefined;});
        },
        open(index: number) {
            resetView();
            selected = index; standalone = undefined; check = author = false; notice.textContent = ''; render();
            if (!dialog.open) {dialog.showModal();}
        },
        show(result: Result, rules?: Definition) {
            selected = undefined; standalone = result; definition = rules; check = author = false; notice.textContent = ''; render();
            if (!dialog.open) {dialog.showModal();}
        },
        showCheck(checked: CheckedDraft | undefined, retry: () => Promise<CheckedDraft | undefined>) {
            author = true;
            recheck = retry; checkedDraft = checked;
            selected = undefined; standalone = checked?.result; definition = undefined; check = true; notice.textContent = ''; render();
            if (!dialog.open) {dialog.showModal();}
        },
        showAuthor(result: Result, draft: () => Promise<Draft>) {
            selected = undefined; standalone = result; author = true; check = false; checkedDraft = { handoff: draft }; recheck = undefined;
            notice.textContent = ''; render(); if (!dialog.open) {dialog.showModal();}
        },
        clear() { closeReview?.(); clearInterval(clock); tasks.clear(); history = undefined; results = []; selected = undefined; standalone = undefined; definition = undefined; recheck = undefined; checkedDraft = undefined; resetView(); if (dialog.open) {dialog.close();} },
        dispose() { closeReview?.(); clearInterval(clock); results = []; standalone = undefined; definition = undefined; dialog.remove(); main.replaceChildren(); },
    };
}
