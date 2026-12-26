import { observeBackgroundTask } from '../../../../shared/common/async-errors.js';
import { mountMessagePart } from '../../../../shared/common/message-parts.js';
import styleText from './styles.css?inline';
import controlsCss from '../../shared/update-controls.css?inline';
import { COPY, errorText } from './copy.js';
import { element, resultLabel, resultStage, showDiagnostics } from './result.js';
import { retryControl } from './result-outcome.js';
import { createResultDialog, DraftChanged, type FloorResult, type ResultHistory } from './result-dialog.js';
import { notifyInfo } from './notifications.js';
import { makePlan } from '../definition/scopes.js';
import { DEFINITION_FILE } from '../definition/format.js';
import type { State3Api } from '../runtime/api.js';
import type { RollbackPlan } from '../runtime/host.js';
import type { Timeline } from '../runtime/reply-tasks.js';
import type { Draft } from '../definition/authoring.js';
import type { UpdateStage, Definition } from '../types.js';
import { createAuthorExtensions } from './author-extensions.js';
import { EXTENSION_COPY as EC } from '../extensions/copy.js';
import { fieldName } from '../definition/schema-fields.js';
import { createVariableApiSettings } from '../../shared/agent-api-settings.js';
import { downloadJson, failureFiles, investigateButton } from './failure-tools.js';
import type { FailureSlot } from '../runtime/failure-slot.js';
import { reject } from '../engine/diagnostics.js';

type Action = (signal: AbortSignal) => unknown | Promise<unknown>;
export function createState3Page(api: State3Api, planRollback: (index: number, wholeFloor?: boolean) => RollbackPlan, failures?: FailureSlot) {
    const style = element('style', styleText + controlsCss), dialog = element('dialog', undefined, 'lwb-state3-dialog');
    const header = element('header'), nav = element('nav'), main = element('main'), notice = element('output');
    const confirmReplacement = (index: number, wholeFloor = false) => {
        const plan = planRollback(index, wholeFloor);
        const prompt = plan.targets.length ? COPY.recomputeConfirm(plan.targets) : wholeFloor && COPY.undoConfirm;
        if (prompt && !globalThis.confirm(prompt)) {return false;}
        // Synchronous handoff: the action binds its own snapshot before its first await.
        plan.assertCurrent();
        return true;
    };
    const resultDialog = createResultDialog(api, confirmReplacement, failures);
    let apiEditor: ReturnType<typeof createVariableApiSettings> | undefined;
    let settingsRender = 0;
    function destroyApiEditor() { settingsRender++; apiEditor?.destroy(); apiEditor = undefined; }
    notice.setAttribute('role', 'status');
    let page: 'play' | 'author' = 'play', draft: Draft | undefined, working = new Map<string, string>(), selectedFile = '';
    let authorTab: 'rules' | 'extensions' = 'rules', sourceOpen = false;
    const editing = new Map<string, { draft: Draft; working: Map<string, string>; selectedFile: string }>();
    let controller: AbortController | undefined, generation = 0;
    let latestAiIndex = -1, latestUserIndex = -1;
    const button = (label: string, action: Action) => {
        const node = element('button', label, 'menu_button'); node.type = 'button';
        node.addEventListener('click', () => { observeBackgroundTask(act(action, node), { source: import.meta.url, operation: 'pageAction' }); });
        return node;
    };
    // A historical button only needs its floor. Avoid capturing old results,
    // snapshots and cancellation callbacks in long-lived DOM listeners.
    function historyControl(floor: number) {
        const group = element('div', undefined, 'lwb-state3-controls lwb-variable-controls');
        group.dataset.floor = String(floor);
        group.dataset.history = 'true';
        const open = button(COPY.floorButtons.result, () => {
            if (group.isConnected) {resultDialog.open(floor);}
        });
        open.title = COPY.result;
        const status = element('span');
        status.setAttribute('role', 'status');
        group.append(open, status);
        return group;
    }
    function cancel() { generation++; controller?.abort(); }
    async function act(action: Action, node: HTMLButtonElement) {
        controller?.abort(); const turn = ++generation;
        controller = new AbortController(); node.disabled = true; notice.textContent = '';
        try { await action(controller.signal); }
        catch (error) { if (turn === generation) { notice.textContent = errorText(error); notifyInfo(errorText(error)); } }
        finally { node.disabled = false; }
    }
    const row = (...nodes: HTMLElement[]) => { const root = element('div', undefined, 'lwb-state3-actions'); root.append(...nodes); return root; };
    const label = (text: string, node: HTMLElement) => { const root = element('label', text); root.append(node); return root; };
    function currentDraft(): Draft {
        if (!draft) {throw new Error(COPY.notEnabled);}
        return { ...draft, files: [...working].map(([path, content]) => ({ ...draft!.files.find(file => file.path === path), path, content })) };
    }
    async function loadDraft() {
        const opened = await api.openDraft(), retained = editing.get(opened.avatar);
        if (retained) {
            ({ draft, working, selectedFile } = retained); editing.delete(opened.avatar); return;
        }
        installDraft(opened);
    }
    function installDraft(opened: Draft) {
        draft = opened; working = new Map(draft.files.map(file => [file.path, file.content]));
        const definition = draft.root + DEFINITION_FILE;
        if (!working.has(definition)) {working.set(definition, '');}
        if (!working.has(selectedFile)) {selectedFile = definition;}
    }
    async function saveWorking() {
        const baseline = currentDraftBaseline(), submitted = new Map(working);
        const saved = await api.saveDraft(baseline, [...submitted].map(([path, content]) => ({ path, content })));
        if (draft?.avatar !== baseline.avatar) {return;}
        const next = new Map(saved.files.map(file => [file.path, file.content]));
        for (const path of new Set([...submitted.keys(), ...working.keys()])) {
            if (submitted.get(path) !== working.get(path)) {
                if (working.has(path)) {next.set(path, working.get(path)!);} else {next.delete(path);}
            }
        }
        draft = saved; working = next;
    }
    async function syncDraft(signal?: AbortSignal) {
        if (!draft || hasEdits()) {return;}
        const baseline = draft, opened = await api.openDraft();
        signal?.throwIfAborted();
        if (baseline !== draft || hasEdits()) {return;}
        if (opened.avatar !== baseline.avatar || opened.root !== baseline.root) {throw new DraftChanged();}
        if (!matches(opened)) {installDraft(opened); return true;}
    }
    const matches = (snapshot: Draft) => draft?.avatar === snapshot.avatar && draft.root === snapshot.root &&
        working.size === snapshot.files.length && snapshot.files.every(file => working.get(file.path) === file.content);
    const hasEdits = () => Boolean(draft && !matches(draft));
    async function checkWorking(signal: AbortSignal) {
        const checked = currentDraft();
        const assertDraft = (snapshot: Draft) => {
            if (signal.aborted || !matches(checked) || !matches(snapshot)) {throw new DraftChanged();}
        };
        const result = await api.checkDraft(checked, [], { signal, checkOnly: true });
        signal.throwIfAborted();
        if (!matches(checked)) {return;}
        return { result, assertDraft, close: () => dialog.close(), async handoff() {
            assertDraft(checked);
            await saveWorking();
            assertDraft(currentDraftBaseline());
            return currentDraftBaseline();
        } };
    }
    const authorExtensions = createAuthorExtensions({ draft: currentDraft,
        update(path, content) { if (content === undefined) {working.delete(path);} else {working.set(path, content);} }, button,
        async assistant(path, message) {
            await saveWorking();
            await api.openAssistant({ path, message }); dialog.close();
        } });
    function failurePanel(slot: FailureSlot) {
        const panel = element('details');
        const picker = element('input'); picker.type = 'file'; picker.accept = '.json,application/json'; picker.hidden = true;
        const load = button(COPY.importFailure, () => picker.click());
        function renderFailure() {
            const info = slot.listFailures()[0];
            panel.replaceChildren(element('summary', COPY.failureTools));
            if (info) {
                const source = info.imported ? COPY.importedFailure : COPY.recentFailure;
                panel.append(element('p', [source, COPY.floorResult(info.target.floor), COPY.stageNames[info.stage],
                    new Date(info.time).toLocaleString()].join(' · ')),
                    investigateButton(slot, info, api, button, () => dialog.close(), saveWorking), failureFiles(slot, info, button));
            }
            panel.append(element('p', COPY.failureHelp, 'lwb-state3-help'), load, picker);
        }
        picker.addEventListener('change', () => {
            const file = picker.files?.[0]; picker.value = ''; if (!file) {return;}
            observeBackgroundTask(act(async signal => {
                const text = await file.text();
                signal.throwIfAborted();
                if (!panel.isConnected || !globalThis.confirm(COPY.importFailureConfirm)) {return;}
                slot.importFile(text); renderFailure();
            }, load), { source: import.meta.url, operation: 'importFailure' });
        });
        panel.addEventListener('toggle', () => {if (panel.open) {renderFailure();}});
        renderFailure();
        return panel;
    }
    async function renderAuthor() {
        if (!draft) {await loadDraft();}
        const tabs = element('nav', undefined, 'lwb-state3-author-tabs');
        for (const key of ['rules', 'extensions'] as const) {
            const tab = button(EC.tabs[key], async () => { authorTab = key; await render(); });
            tab.setAttribute('aria-selected', String(authorTab === key)); tabs.append(tab);
        }
        main.append(tabs);
        const rootPath = draft!.root;
        const select = element('select'), editor = element('textarea', undefined, 'lwb-state3-definition');
        editor.spellcheck = false; editor.setAttribute('aria-label', COPY.draft);
        function choose() {
            select.replaceChildren();
            for (const path of working.keys()) { const option = element('option', path.slice(rootPath.length)); option.value = path; select.append(option); }
            select.value = selectedFile; editor.value = working.get(selectedFile) || '';
        }
        select.addEventListener('change', () => { selectedFile = select.value; editor.value = working.get(selectedFile) || ''; });
        editor.addEventListener('input', () => working.set(selectedFile, editor.value));
        choose();
        const primary = row(button(COPY.assistant, async () => {
            await saveWorking();
            await api.openAssistant(); dialog.close();
        }), button(COPY.check, async signal => {
            resultDialog.showCheck(await checkWorking(signal), async () => {
                if (await syncDraft(signal)) {await render();}
                signal.throwIfAborted();
                return checkWorking(signal);
            });
        }),
            button(COPY.saveCard, async () => {
                await saveWorking();
                const result = await api.saveCardDraft(currentDraftBaseline());
                if (!('ok' in result) || !result.ok) {throw new Error('results' in result ? result.results.filter((item: { saved: boolean }) => !item.saved).map((item: { error: string }) => item.error).join('\n') : COPY.failed);}
                draft = await api.openDraft(); notice.textContent = COPY.savedCard;
            }));
        primary.classList.add('lwb-state3-primary'); main.append(primary);
        if (api.lastResult()) {main.append(button(EC.authorResult, () => {
            const result = api.lastResult();
            if (!result) {reject('failure-expired');}
            resultDialog.showAuthor(result, async () => {await saveWorking(); dialog.close(); return currentDraftBaseline();});
        }));}
        if (failures) {main.append(failurePanel(failures));}
        if (authorTab === 'extensions') {
            const content = element('section'); main.append(content); authorExtensions.renderExtensions(content); return;
        }
        const summary = element('section', undefined, 'lwb-state3-rule-summary');
        try {
            const definition = JSON.parse(working.get(rootPath + DEFINITION_FILE) || '{}') as Definition;
            summary.append(element('h3', definition.name || COPY.noRules));
            const { scopes } = makePlan(definition);
            const locations = scopes.slice(1).map(scope => [scope.name, scope.pattern.map(part =>
                typeof part === 'string' ? part : '…').join(' → '), scope.origin[0] === 'locals' ? scope.origin[1] : ''].filter(Boolean).join(' · '));
            const fields = scopes.flatMap(scope => (scope.body?.access ?? []).map(item => [scope.name,
                fieldName(definition.schema, [...scope.pattern.map(part => typeof part === 'string' ? part : '…'), ...item.path])].filter(Boolean).join(' · ')));
            const actions = [...new Set(scopes.flatMap(scope => scope.body?.actions ?? []))].map(item => item.title);
            for (const [title, items] of [[COPY.scopeLocations, locations], [COPY.fields, fields], [COPY.actions, actions]] as const) {
                if (!items?.length) {continue;}
                const list = element('ul'); for (const text of items) {list.append(element('li', text));}
                summary.append(element('strong', title), list);
            }
        } catch {summary.append(element('p', EC.rulesInvalid));}
        main.append(summary);
        main.append(element('p', COPY.openingHelp));
        const code = element('details'); code.open = sourceOpen;
        code.addEventListener('toggle', () => {sourceOpen = code.open;});
        code.append(element('summary', COPY.editSource), label(COPY.file, select), editor,
            row(button(COPY.saveDraft, async () => {await saveWorking(); notice.textContent = COPY.savedDraft;}),
                button(COPY.newFunction, async () => {await saveWorking(); await api.openAssistant({ path: rootPath + DEFINITION_FILE, message: COPY.functionRequest }); dialog.close();})));
        main.append(code);
        const request = element('pre'); request.hidden = true;
        const requestStage = element('select');
        for (const stage of ['before', 'after'] as const) { const option = element('option', COPY.stageNames[stage]); option.value = stage; requestStage.append(option); }
        requestStage.value = 'after';
        code.append(row(button(COPY.previewRequest, async signal => {
            const { wireTools, ...task } = await api.previewRequest({ signal, stage: requestStage.value as UpdateStage });
            request.textContent = JSON.stringify(wireTools ? { ...task, tools: wireTools } : task, null, 2); request.hidden = false;
        }), requestStage), request);
    }
    function currentDraftBaseline() { if (!draft) {throw new Error(COPY.notEnabled);} return draft; }
    async function renderPlay(revision: number) {
        const status = await api.inspect();
        if (revision !== settingsRender) {return;}
        if (!status.ok) {
            const last = api.lastResult();
            if (last && !last.ok) {showDiagnostics(main, last.diagnostics);}
            main.append(element('p', COPY.notEnabled), button(COPY.enable, async signal => { const result = await api.enable({ signal }); await render(); resultDialog.show(result); }));
            return;
        }
        const stages = status.bundle.definition.updates, hasBefore = stages.includes('before'), hasAfter = stages.includes('after');
        main.append(element('h3', COPY.pluginUpdate), element('p', COPY.cardUpdateMode(COPY.updateModes[hasBefore && hasAfter ? 'both' : hasBefore ? 'before' : 'after'])));
        if (hasBefore) {main.append(element('p', COPY.beforeAuto));}
        const settings = element('section'), current = api.settings(), auto = element('input');
        auto.type = 'checkbox'; auto.checked = current.auto;
        auto.addEventListener('change', () => api.saveSettings({ auto: auto.checked }));
        const autoLabel = element('label', undefined, 'lwb-state3-check'); autoLabel.append(auto, COPY.auto);
        if (hasAfter) {settings.append(autoLabel, element('p', COPY.afterHelp, 'lwb-state3-help'));}
        apiEditor = createVariableApiSettings('variables3');
        settings.append(apiEditor.element);
        main.append(settings);
        const trust = api.extensionTrust();
        if (trust === 'allowed') {main.append(button(EC.revoke, async () => { api.revokeExtensionTrust(); await render(); notice.textContent = EC.revoked; }));}
        if (trust === 'required') {main.append(element('p', EC.trustRequired), button(EC.authorize, async signal => {await api.authorizeExtensions({ signal }); await render();}));}
    }
    async function render() {
        destroyApiEditor();
        main.replaceChildren(); nav.replaceChildren();
        for (const [key, text] of [['play', COPY.play], ['author', COPY.author]] as const) {
            const tab = button(text, async () => { page = key; await render(); }); tab.setAttribute('aria-selected', String(key === page)); nav.append(tab);
        }
        if (page === 'author') {await renderAuthor();} else { await renderPlay(settingsRender); return; }
        const picker = element('input'); picker.type = 'file'; picker.accept = '.json,application/json'; picker.hidden = true;
        const importButton = button(COPY.importRules, () => picker.click());
        picker.addEventListener('change', () => {
            const file = picker.files?.[0]; picker.value = ''; if (!file) {return;}
            observeBackgroundTask(act(async signal => {
                const prepared = await api.prepareRuleImport(await file.text(), { signal });
                signal.throwIfAborted();
                if (!globalThis.confirm(COPY.importConfirm)) {return;}
                await api.importRules(prepared, { signal });
                notice.textContent = COPY.importedRules;
            }, importButton), { source: import.meta.url, operation: 'importRules' });
        });
        const sharing = element('details'); sharing.append(element('summary', COPY.sharing), element('p', COPY.packageHelp, 'lwb-state3-help'));
        sharing.append(row(importButton,
            button(COPY.exportRules, async signal => {
                const bundle = await api.exportRules({ signal });
                downloadJson(JSON.stringify(bundle, null, 2), 'variables-3.0.json');
                notice.textContent = COPY.exportedRules;
            })), picker); main.append(sharing);
    }
    header.append(element('h2', COPY.title), button(COPY.close, () => dialog.close()));
    dialog.addEventListener('close', cancel); dialog.addEventListener('cancel', cancel);
    dialog.addEventListener('close', () => { if (!dialog.open) {destroyApiEditor();} });
    dialog.append(header, nav, main, notice); document.head.append(style); document.body.append(dialog);
    return {
        async open(nextPage: 'play' | 'author' = 'play', tab?: typeof authorTab, path?: string) {
            page = nextPage; await syncDraft();
            if (tab) {authorTab = tab;}
            if (path) {selectedFile = path; sourceOpen = true; authorExtensions.select(path);}
            await render(); if (!dialog.open) {dialog.showModal();}
        },
        targetChanged() {
            destroyApiEditor();
            if (draft && hasEdits()) {editing.set(draft.avatar, { draft, working, selectedFile });}
            cancel(); authorExtensions.clear(); latestAiIndex = latestUserIndex = -1; resultDialog.clear(); draft = undefined; working = new Map(); if (dialog.open) {dialog.close();}
        },
        mountControl(index: number, results: FloorResult[], { updates, beforeIndex, definition, timelines = new Map<number, Timeline>(), history, cancelTask }: {
            updates: UpdateStage[]; beforeIndex: number; definition?: Definition; timelines?: Map<number, Timeline>;
            history?: ResultHistory; cancelTask?(index: number): void;
        }) {
            const stale = new Set(document.querySelectorAll('.lwb-state3-controls'));
            latestAiIndex = index; latestUserIndex = beforeIndex;
            const status = api.updateStatus(), busyIndex = status.index ?? index;
            const pending = [...timelines.values()].some(task => !task.finished);
            resultDialog.sync(results, index, status, beforeIndex, definition, timelines, history);
            const byFloor = new Map(results.map(item => [item.index, item]));
            const showReply = updates.includes('after') || byFloor.has(index);
            for (const message of document.querySelectorAll('.mes[mesid]')) {
                const floor = Number(message.getAttribute('mesid'));
                if (floor < 0) {continue;}
                // Only check the visible swipe here. Reconstruct older changes when the dialog opens.
                const task = timelines.get(floor);
                const recordedStage = task?.stage ?? history?.stage(floor);
                if (!recordedStage && floor !== beforeIndex && !(floor === index && showReply)) {continue;}
                const floorTarget = message.querySelector('.mes_text');
                if (floorTarget) {
                    const item = byFloor.get(floor), last = item?.result;
                    const step = task?.steps.at(-1);
                    const isBefore = recordedStage ? recordedStage === 'before' : floor === beforeIndex;
                    const latest = floor === (isBefore ? beforeIndex : index);
                    const runningTask = task && !task.finished;
                    const busy = runningTask || status.busy && floor === busyIndex;
                    const unsettled = !last || last.ok && !last.receipt && last.saved !== false;
                    const stage = resultStage(busy ? undefined : last, isBefore ? 'before' : 'after')!;
                    const recordedBefore = isBefore && !last ? history?.before?.(floor) : undefined;
                    const label = runningTask && step ? COPY.phaseLabel(step) : busy ? COPY.phaseLabel(status)
                        : [item?.edited || task?.edited ? COPY.messageEdited : '', resultLabel(last, task, recordedBefore)].filter(Boolean).join(' · ');
                    if (!latest && !busy && !task?.unsaved) {
                        const sibling = floorTarget.nextElementSibling as HTMLElement | null;
                        const group = sibling && stale.has(sibling) && sibling.dataset.history && sibling.dataset.floor === String(floor)
                            ? sibling : historyControl(floor);
                        if (group.dataset.stage !== stage) {group.dataset.stage = stage;}
                        const statusLabel = group.lastElementChild!;
                        const text = task || last || recordedBefore && recordedBefore.outcome !== 'applied' ? label : '';
                        if (statusLabel.textContent !== text) {statusLabel.textContent = text;}
                        if (!stale.delete(group)) {mountMessagePart(floorTarget, group, 'controls');}
                        continue;
                    }
                    const group = element('div', undefined, 'lwb-state3-controls lwb-variable-controls');
                    group.dataset.floor = String(floor);
                    const current = () => group.isConnected && (!latest || floor === (isBefore ? latestUserIndex : latestAiIndex));
                    const control = (key: keyof typeof COPY.floorButtons, action: Action, confirm?: (index: number) => boolean) => {
                        const node = button(COPY.floorButtons[key], signal => {
                            if (!current() || confirm && !confirm(floor)) {return;}
                            if (current()) {return action(signal);}
                        });
                        node.title = COPY[key];
                        return node;
                    };
                    const retry = retryControl(last, task, status.retryIndex === floor, item?.localRetry);
                    const calculate = (key: 'settle' | 'recompute' | 'retryCalculation' | 'retryAi') => control(key,
                        () => isBefore ? api.recomputeBefore(floor, retry?.options) : api.update(retry?.options),
                        target => (!retry || retry.confirm(api.updateStatus().retryIndex === target)) && confirmReplacement(target));
                    const skip = () => control('skipBefore', () => api.skipBefore(floor), confirmReplacement);
                    if (busy) {
                        if (cancelTask) {group.append(control('cancel', () => cancelTask(floor)));}
                    }
                    else if (!pending && (latest || task?.unsaved) && last?.ok && last.saved === false) {group.append(control('retrySave', () => api.retrySave()));}
                    else if (!latest || pending || !updates.includes(isBefore ? 'before' : 'after')) { /* Results only. */ }
                    else if (retry) {
                        group.append(calculate(retry.key));
                        if (isBefore) {group.append(skip());}
                    } else if (unsettled || item?.firstUpdate && resultStage(last) !== 'opening') {
                        group.append(calculate('settle')); if (isBefore) {group.append(skip());}
                    } else if (resultStage(last) !== 'opening' || updates.includes('after')) {
                        group.append(calculate(resultStage(last) === 'opening' ? 'settle' : 'recompute'));
                        const review = item?.review;
                        if (review && !status.busy) {group.append(control('reconcile', () => resultDialog.review(review)));}
                    }
                    if (last || task) {group.append(control('result', () => resultDialog.open(floor)));}
                    if (latest) {group.append(control('settings', () => this.open()));}
                    group.dataset.stage = stage;
                    const statusLabel = element('span', label);
                    statusLabel.setAttribute('role', 'status'); group.append(statusLabel);
                    mountMessagePart(floorTarget, group, 'controls');
                }
            }
            stale.forEach(node => node.remove());
        },
        dispose() { destroyApiEditor(); cancel(); api.cancel(); resultDialog.dispose(); if (dialog.open) {dialog.close();} dialog.remove(); style.remove(); document.querySelectorAll('.lwb-state3-controls').forEach(node => node.remove()); },
    };
}
