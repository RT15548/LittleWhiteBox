import { revise, revisionTask } from '../model/revision.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { parseHTML } from 'linkedom';
import { mergeAbortSignals } from '../../../../shared/common/abort-utils.js';
import { createSettlementService } from '../runtime/service.js';
import { checkOperands, needsModel } from '../model/tools.js';
import { TOOL_ARGUMENTS_INVALID } from '../../../agent-core/runtime/tool-arguments.js';
import { createUpdateRetries } from '../model/retry.js';
import { diagnosticFacts } from '../engine/diagnostic-facts.js';
import { createReplyTasks, DIAGNOSTIC_BUDGET, type Timeline } from '../runtime/reply-tasks.js';
import { correctionTask } from '../../updater/correction.js';
import { createSaveQueue } from '../runtime/persistence.js';
import { migrateHistoryV2 } from '../runtime/history-format.js';
import { clone, equal } from '../engine/data.js';
import { readVariables, writeVariables, variableRoots } from '../runtime/variables.js';
import { reject, diagnostic } from '../engine/diagnostics.js';
import { recordResult, isOpeningReceipt, isPanelReceipt, isReviewReceipt, lastReview } from '../runtime/history.js';
import { connectPanel, notifyPanel, panelOwner } from '../runtime/panel.js';
import { digest } from '../definition/digest.js';
import { modelSource } from '../definition/stages.js';
import { beforeReceipt, beforeOutcome, beforeFloorOutcome } from '../runtime/before-result.js';
import { compileDefinition } from '../definition/compile.js';
import { decodeBundle, projectVariableFiles } from '../definition/card-files.js';
import type { FailureSlot } from '../runtime/failure-slot.js';
import { salon, shop } from './shop.js';
import { state3JsApiNamespace } from '../skill/public-api.js';
import { verify } from '../verification/runner.js';
import { equipmentExample } from '../definition/example.js';
import { CHAT_KEY, CARD_EXTENSION } from '../definition/format.js';
import type { State3Api } from '../runtime/api.js';
import type { Context, ChatMessage, createHostAdapter } from '../runtime/host.js';
import { accepted } from './fixture.js';
import { runFunctionInVm } from '../engine/functions-vm.js';
import type { Bundle, History, JsonObject, Success } from '../types.js';
import { activeTools, TOOL_CALL_LIMIT } from '../extensions/definition.js';
import { createRuleRefresh } from '../definition/refresh.js';
import { createResultDialog, type FloorResult, type ResultHistory } from '../ui/result-dialog.js';
import { resultLabel, resultStage, showResult } from '../ui/result.js';
import { showProcess } from '../ui/settlement-progress.js';
import { COPY, playerErrorText } from '../ui/copy.js';
import { captureReplyVersion, leaveReplyVersion, trackSwipeDeletion } from '../../shared/reply-version.js';

const source = (file: string) => ts.transpileModule(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText.replace(/^import .*;\r?\n/gm, '').replace(/^export \{[^\n]*\n/gm, '').replace(/^export /gm, '').replaceAll('import.meta.url', "'host-test'");

function harness() {
    const message: ChatMessage = { mes: 'old', swipe_id: 0, swipes: ['old'], swipe_info: [{ extra: {} }], extra: {} };
    let saves = 0;
    const ctx = { chat: [message], chatMetadata: { variables: { neighbor: 'keep' } }, chatId: 'test', characterId: 0,
        characters: [{ name: 'test', chat: 'test', avatar: 'test.png', data: { extensions: { [CARD_EXTENSION]: JSON.stringify(equipmentExample()) } } }], saveChat: async () => { saves++; } } as unknown as Context;
    const env = { getContext: () => ctx, getRequestHeaders: () => ({}), saveChat: () => ctx.saveChat(), CHAT_KEY, clone, equal, reject,
        createSaveQueue, migrateHistoryV2, readVariables, writeVariables, variableRoots, CARD_EXTENSION, decodeBundle, digest, isOpeningReceipt, recordResult, captureReplyVersion, leaveReplyVersion,
        fetch: async (_url?: string, _options?: RequestInit) => ({ ok: true, json: async () => [{ chat_metadata: clone(ctx.chatMetadata) }] }),
    };
    const exports = runInNewContext(source('runtime/host.ts') + '\n({createHostAdapter,inGroup,latestUserIndex})', env) as {
        createHostAdapter(): ReturnType<typeof createHostAdapter>; inGroup(ctx: Context): boolean; latestUserIndex(chat: ChatMessage[], end?: number): number;
    };
    return { ctx, message, exports, io: env, saves: () => saves };
}

function runtimeHarness(bundle: Bundle | null = equipmentExample(), initialMode = '3.0', ready: (chatId: string, signal: AbortSignal) => Promise<boolean> = async () => true, realBefore = false, authorize: () => Promise<void> = async () => {}) {
    const h = harness(), pending = new Set<Promise<unknown>>(), handlers = new Map<string, (...args: unknown[]) => unknown>();
    const listeners = new Map<string, ((...args: unknown[]) => unknown)[]>();
    const createModuleEvents = () => ({
        on(key: string, fn: (...args: unknown[]) => unknown) {
            if (!realBefore) {handlers.set(key, fn); return;}
            const registered = listeners.get(key) ?? []; registered.push(fn); listeners.set(key, registered);
            handlers.set(key, async (...args) => { for (const listener of registered) {await listener(...args);} });
        },
        cleanup() { handlers.clear(); listeners.clear(); },
    });
    if (bundle) {h.ctx.characters[0].data!.extensions![CARD_EXTENSION] = JSON.stringify(bundle);}
    else {delete h.ctx.characters[0].data!.extensions![CARD_EXTENSION];}
    const selector = { value: initialMode };
    const preferences = { LittleWhiteBox: { variablesMode: initialMode, state3Updater: { auto: false } } };
    const settings = runInNewContext(source('runtime/settings.ts') + '\n({readSettings,saveSettings,state3Selected,selectState3})', {
        extension_settings: preferences, reject, saveSettingsDebounced() {}, structuredClone,
        document: { getElementById: () => selector },
    });
    let finish!: (value: unknown) => void, fail!: (error: Error) => void, requested!: () => void, disposed = false, lateControls = 0, lateMacros = 0, controls = false, requests = 0;
    let generating = false;
    let rollbackTargets!: (index: number) => unknown[];
    let failures!: FailureSlot;
    let rendered: { index: number; results: FloorResult[]; history: ResultHistory; timelines: Map<number, Timeline>; cancelTask(index: number): void } | undefined;
    const started = new Promise<void>(resolve => { requested = resolve; });
    const response = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
    const answers: unknown[] = [], captures: number[] = [], requestStates: JsonObject[] = [];
    let interruptions = 0;
    const captureLimits: boolean[] = [];
    const agentWindow = { xiaobaixAgent: { openSession: async () => ({ chat: async () => { requests++; requested(); return answers.length ? answers.shift() : response; }, dispose() {} }) } };
    const { createState3Updater } = runInNewContext(source('model/updater.ts') + '\n({createState3Updater})', {
        getContext: () => h.ctx, exposeVariableReads: () => () => {}, captureContext: async (_ctx: unknown, target: { floor: number; throughFloor?: boolean }) => {
            captures.push(target.floor);
            captureLimits.push(Boolean(target.throughFloor));
            if (interruptions) {interruptions--; reject('context-busy');}
            return {};
        }, passageText: (text: string) => text,
        compileDefinition, buildUpdateTask: (_compiled: unknown, state: JsonObject) => {requestStates.push(state); return { messages: [] };},
        variableModel: async () => ({ modelId: 'm', label: 'main' }), SUBMIT_TOOL: 'write', ...settings, reject, diagnostic, activeTools, TOOL_CALL_LIMIT, createUpdateRetries, diagnosticFacts, needsModel, checkOperands, revise, revisionTask, TOOL_ARGUMENTS_INVALID,
        digest, modelSource, beforeReceipt, beforeOutcome, beforeFloorOutcome, mergeAbortSignals, latestUserIndex: h.exports.latestUserIndex,
        AbortController, structuredClone, window: agentWindow, correctionTask, handoffReceipt: () => undefined,
    });
    const event_types = Object.fromEntries(['CHAT_CHANGED', 'MESSAGE_DELETED', 'MESSAGE_SWIPED', 'MESSAGE_SWIPE_DELETED', 'MESSAGE_EDITED', 'MORE_MESSAGES_LOADED', 'SETTINGS_UPDATED',
        'CHARACTER_MESSAGE_RENDERED', 'GENERATION_STARTED', 'GENERATION_AFTER_COMMANDS', 'GENERATION_STOPPED', 'MESSAGE_SENT', 'MESSAGE_RECEIVED', 'GENERATION_ENDED', 'CHAT_CREATED'].map(key => [key, key]));
    const emitted: { state: unknown }[] = [], resumed: number[] = [], macroVersions: string[] = [];
    let remoteCard = structuredClone(h.ctx.characters[0]);
    let interceptor: ((chat: unknown, size: number, abort: (immediately: boolean) => void, type: string, dispatch: { input: { deferred: boolean; rebuild: boolean } }) => Promise<void>) | undefined;
    const beforeHost = {
        observeBackgroundTask(p: Promise<unknown>) { pending.add(p); p.then(() => pending.delete(p), () => pending.delete(p)); },
        ...settings, createModuleEvents, event_types, ...h.exports, getContext: () => h.ctx,
        CHAT_KEY, digest, diagnostic, reject, beforeReceipt, beforeFloorOutcome, AbortController, captureReplyVersion,
        isGenerating: () => false, setExtensionPrompt() {}, extension_prompt_types: { IN_CHAT: 1 }, extension_prompt_roles: { SYSTEM: 0 },
        Generate: async () => { resumed.push(h.ctx.chat.length - 1); },
        registerGenerateInterceptor(_id: string, handler: NonNullable<typeof interceptor>) {interceptor = handler;}, unregisterGenerateInterceptor() {interceptor = undefined;}, GENERATE_INTERCEPTOR_ORDER: { VARIABLES: 0 },
        document: { getElementById: () => ({ value: '' }) },
    };
    const realBeforeGeneration = realBefore ? runInNewContext(source('runtime/before-generation.ts') + '\ncreateBeforeGeneration', beforeHost) : undefined;
    const env = {
        authorizeExtensions: authorize, assertExtensionTrust: async () => {}, revokeExtensionTrust() {}, extensionTrust: () => 'unused',
        ...settings, createModuleEvents, event_types, trackSwipeDeletion, captureReplyVersion, createReplyTasks,
        observeBackgroundTask: beforeHost.observeBackgroundTask,
        isGenerating: () => generating, waitForAfterAiReady: ready, createSettlementService,
        ...h.exports, getContext: () => h.ctx, compileDefinition, diagnostic, reject, recordResult, isOpeningReceipt, isPanelReceipt, isReviewReceipt, lastReview, connectPanel, notifyPanel, CHAT_KEY, CARD_EXTENSION, digest,
        exportRules() {}, prepareRuleImport() {}, importRules() {}, onRulesSaved: () => () => {},
        createRuleRefresh, currentCard: () => h.ctx.characters[h.ctx.characterId], readCharacter: async () => structuredClone(remoteCard),
        createState3Macros: () => ({ clear() {macroVersions.length = 0;}, set(compiled: ReturnType<typeof compileDefinition>) { macroVersions.push(digest(compiled.bundle)); if (disposed) {lateMacros++;} }, dispose() {} }),
        createState3Updater,
        createBeforeGeneration: realBeforeGeneration ?? (({ updater }: { updater: ReturnType<typeof createState3Updater> }) => ({
            status: updater.status, cancel: updater.cancel, changed: updater.cancel, dispose: updater.cancel,
            async resume(index: number) { resumed.push(index); },
        })),
        createState3Page: (_api: State3Api, plan: (index: number) => { targets: unknown[] }, slot: FailureSlot) => {
            failures = slot;
            rollbackTargets = index => plan(index).targets;
            return { mountControl(index: number, results: FloorResult[], options: Omit<NonNullable<typeof rendered>, 'index' | 'results'>) {
                rendered = { index, results, ...options }; controls = true; if (disposed) {lateControls++;}
            }, targetChanged() {}, dispose() { disposed = true; } };
        },
        notifyError(error: Error) { throw error; }, openDraft() {}, saveDraft() {}, checkDraft() {}, verifyDraft() {}, saveCardDraft() {},
        AbortController, structuredClone, mergeAbortSignals, CustomEvent: class { constructor(public type: string, public options: { detail: { state: unknown } }) {} },
        MutationObserver: class { observe() {} disconnect() {} },
        document: { getElementById: () => ({ querySelector: () => ({}) }), querySelectorAll: () => controls ? [{ remove() { controls = false; } }] : [], dispatchEvent(event: { options: { detail: { state: unknown } } }) { emitted.push(event.options.detail); } },
        window: {} as { LWB_StateV3: State3Api },
    };
    const runtime = runInNewContext(source('index.ts') + '\ninitState3(); ({cleanupState3})', env);
    const api: State3Api = env.window.LWB_StateV3;
    return { ...h, api, failures, handlers, preferences, selector, started, finish, fail, emitted, resumed, macroVersions,
        answers, captures, captureLimits, requestStates, rollbackTargets,
        interruptCapture(count = 1) {interruptions = count;}, generating(value: boolean) {generating = value;},
        setRemote(card: typeof remoteCard) {remoteCard = structuredClone(card);},
        cleanup: () => runtime.cleanupState3(), late: () => ({ controls: lateControls, macros: lateMacros }), controls: () => controls, rendered: () => rendered, requests: () => requests,
        async prepare(type = 'normal') {
            let aborted = false;
            await interceptor?.([], 0, () => {aborted = true;}, type, { input: { deferred: false, rebuild: false } });
            return { aborted };
        },
        async drain() { while (pending.size) {await Promise.all([...pending]);} },
    };
}

// O4: external refresh replaces only rules, updates macros before resolving,
// preserves progress and makes pending old-rule work stale (silent state loss).
test('O4: external refresh updates rules/macros, preserves progress, rejects old stages and surfaces malformed rules', async t => {
    const h = runtimeHarness(); t.after(() => h.cleanup()); await h.drain();
    accepted(await h.api.enable());
    const before = structuredClone(h.ctx.chatMetadata), stage = await h.api.stage();
    const next = equipmentExample();
    next.definition.rules.find(rule => rule.id === 'base-health')!.value = { literal: 30 };
    const remote = structuredClone(h.ctx.characters[0]); remote.data!.extensions![CARD_EXTENSION] = JSON.stringify(next);
    remote.name = 'unrelated remote name'; h.setRemote(remote);
    assert.equal((await h.api.refreshRules({ avatar: 'test.png' })).changed, true);
    assert.deepEqual(h.ctx.chatMetadata, before);
    assert.equal(h.ctx.characters[0].name, 'test');
    assert.deepEqual(h.macroVersions, [digest(next)]);
    await assert.rejects(stage.run([], { preview: false }), { code: 'stale-target' });
    const result = accepted(await h.api.apply([{ action: 'unequip', params: {} }]));
    assert.equal((result.state as { hero: { health: number } }).hero.health, 30);
    assert.equal((await h.api.refreshRules({ avatar: 'test.png' })).changed, false);
    remote.data!.extensions![CARD_EXTENSION] = '{broken'; h.setRemote(remote);
    const progress = structuredClone(h.ctx.chatMetadata);
    await assert.rejects(h.api.refreshRules({ avatar: 'test.png' }));
    assert.deepEqual(h.ctx.chatMetadata, progress);
    assert.deepEqual(h.macroVersions, []);
    assert.equal(h.ctx.characters[0].data!.extensions![CARD_EXTENSION], '{broken');
});

// A late end must not double-bill manual settlement. Real edits invalidate the
// explanation, not the saved values; image placement must not do either.
test('manual settlement claims only the current generation and tracks prose edits', async t => {
    const h = runtimeHarness(); t.after(() => h.cleanup());
    await h.drain(); accepted(await h.api.enable()); h.preferences.LittleWhiteBox.state3Updater.auto = true;
    const event = (name: string, ...args: unknown[]) => h.handlers.get(name)!(...args);
    await event('GENERATION_STARTED', 'normal', {}, false);
    const message = { mes: 'Rest.', extra: {} };
    h.ctx.chat.push(message);
    const answer = { completion: 'complete', toolCalls: [{name:'write', arguments:'{"state":[],"noChangeReason":"Rest."}'}] };
    h.answers.push(answer, answer);
    accepted(await h.api.update());
    message.mes += '\n[image:xb-img-1]';
    await event('GENERATION_ENDED', 1); await h.drain();
    assert.equal(h.requests(), 1);
    await event('MESSAGE_EDITED', 1);
    assert.equal(h.rendered()!.timelines.get(1)!.edited, false);
    message.mes = 'Injured.';
    await event('MESSAGE_EDITED', 1);
    assert.equal(h.rendered()!.results.find(row => row.index === 1)?.edited, true);
    assert.equal(h.requests(), 1);
    accepted(await h.api.update());
    assert.equal(h.requests(), 2);
    assert.equal(h.rendered()!.timelines.get(1)!.edited, false);
});

// A late end must not repurchase a manual settlement after its details aged out.
test('eviction does not release the manual claim on the current generation', async () => {
    const { ctx } = harness();
    let runs = 0;
    const tasks = createReplyTasks({ context: () => ctx, bundle: equipmentExample, enabled: () => true, busy: () => false, retryIndex: () => undefined,
        idle: async () => true, run: async () => {runs++; return { ok: false, diagnostics: [{ code: 'cancelled' }] };},
        refresh() {}, observe() {} });
    tasks.begin('normal');
    ctx.chat.push({ mes: 'Manual.' });
    tasks.track(1, 'after', 'preparing');
    tasks.track(1, 'after', 'capturing');
    tasks.track(1, 'after', 'submitted', undefined, undefined,
        { state: [], noChangeReason: '长'.repeat(Math.ceil(DIAGNOSTIC_BUDGET / 3)) });
    tasks.complete(1, { ok: true, committed: true, state: {}, changes: [], provenance: [], actions: [], diagnostics: [] });
    assert.ok(tasks.views().get(1)?.archived);
    await tasks.drain();
    assert.equal(runs, 0);
    tasks.begin('normal');
    ctx.chat.push({ mes: 'Next.' });
    await tasks.drain();
    assert.equal(runs, 1);
});

// A1: completion signals may arrive in any order, but one reply must start only
// one update request, including after request failure (lost state / API cost).
test('A1: late reply notifications recover automatic updates without duplicate requests', async t => {
    for (const first of ['MESSAGE_RECEIVED', 'CHARACTER_MESSAGE_RENDERED', 'GENERATION_ENDED']) {
        const h = runtimeHarness(equipmentExample(), '3.0', async () => true, true); t.after(() => h.cleanup()); await h.drain();
        accepted(await h.api.enable()); h.preferences.LittleWhiteBox.state3Updater.auto = true;
        await h.handlers.get('GENERATION_STARTED')!('normal', {}, false);
        await h.handlers.get('GENERATION_ENDED')!(); await h.drain();
        assert.equal(h.requests(), 0);
        h.ctx.chat.push({ mes: 'New reply.', extra: {} });
        const index = h.ctx.chat.length - 1;
        await h.handlers.get(first)!(index);
        // Late events must not buy another request after either success or failure.
        await new Promise(resolve => setImmediate(resolve));
        assert.equal(h.requests(), 1);
        h.ctx.chat[index].mes += '\n[image:xb-img-1]';
        h.ctx.chat[index].swipes = [h.ctx.chat[index].mes!];
        h.ctx.chat[index].swipe_info = [{ extra: {} }];
        await h.handlers.get('MESSAGE_EDITED')!(index);
        if (first === 'MESSAGE_RECEIVED') {h.finish({ completion: 'complete', truncated: false, text: '', toolCalls: [{ name: 'write', arguments: '{"state":[{"op":"inc","path":["hero","health"],"delta":-1}]}' }] });}
        else {h.fail(new Error('offline'));}
        await h.drain(); assert.equal(h.requests(), 1);
        assert.equal(h.ctx.chat[index].mes, 'New reply.\n[image:xb-img-1]');
        assert.equal((accepted(await h.api.inspect()).state as { hero: { health: number } }).hero.health, first === 'MESSAGE_RECEIVED' ? 79 : 80);
        for (const event of ['MESSAGE_RECEIVED', 'CHARACTER_MESSAGE_RENDERED', 'GENERATION_ENDED']) {await h.handlers.get(event)!(index);}
        await h.drain(); assert.equal(h.requests(), 1);
    }
});

// Q1: The current reply and its successor survive missing events, interrupted capture
// and a failed first request. Wrong ordering loses effects; duplicates spend money.
test('Q1: own each new reply once, keep in-flight work and continue from the latest successful state', async t => {
    for (const failed of [false, true]) {
        const h = runtimeHarness(equipmentExample(), '3.0', async () => true, true);
        t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
        h.preferences.LittleWhiteBox.state3Updater.auto = true;
        const changed = { completion: 'complete', toolCalls: [{ name: 'write', arguments: '{"state":[{"op":"inc","path":["hero","health"],"delta":-1}]}' }] };
        const emit = (name: string, ...args: unknown[]) => h.handlers.get(name)!(...args);
        h.interruptCapture();
        for (const event of ['GENERATION_ENDED', 'MESSAGE_RECEIVED']) {
            await emit('GENERATION_STARTED', 'normal', {}, false);
            h.ctx.chat.push({ mes: 'player', is_user: true }, { mes: 'same text', extra: {} });
            const floor = h.ctx.chat.length - 1;
            await emit(event, floor); await emit(event, floor);
            if (floor === 2) {await h.started;}
        }
        assert.equal(h.requests(), 1);
        assert.deepEqual(h.captures, [2, 2]);
        assert.equal(h.rendered()!.timelines.get(4)?.steps.at(-1)?.phase, 'queued');
        h.answers.push(changed);
        if (failed) {h.fail(new Error('offline'));} else {h.finish(changed);}
        await h.drain();
        assert.deepEqual(h.captures, [2, 2, 4]);
        assert.equal(h.requests(), 2);
        const saved = h.exports.createHostAdapter().capture();
        assert.equal((saved.state as { hero: { health: number } }).hero.health, failed ? 79 : 78);
        assert.deepEqual(saved.records.map(record => record.entries.length), [0, 0, failed ? 0 : 1, 0, 1]);
        const timelines = h.rendered()!.timelines;
        assert.ok(timelines.get(2)?.steps.some(step => step.phase === 'interrupted'));
        assert.equal(Boolean(timelines.get(2)?.failure), failed);
        for (const index of [2, 4]) {assert.equal(timelines.get(index)?.finished, true);}
        assert.ok(!JSON.stringify(h.ctx.chat).includes('interrupted'));
    }
});

// Q2: Automatic before work must see the previous AI result, not cancel it
// or narrate an action against the wrong balance (lost actions / API charges).
test('Q2: a new player action waits for the preceding paid reply before resuming prose', async t => {
    const bundle = equipmentExample(); bundle.definition.updates = ['before', 'after'];
    bundle.definition.actions.forEach(action => {action.stages = ['before'];});
    bundle.definition.access.filter(entry => entry.direct).forEach(entry => {entry.stages = ['before', 'after'];});
    const h = runtimeHarness(bundle, '3.0', async () => true, true);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.preferences.LittleWhiteBox.state3Updater.auto = true;
    const emit = (name: string, ...args: unknown[]) => h.handlers.get(name)!(...args);
    await emit('GENERATION_STARTED', 'normal', {}, false);
    h.ctx.chat.push({ mes: 'First reply.' });
    await emit('GENERATION_ENDED');
    await h.started;
    await emit('GENERATION_STARTED', 'regenerate', {}, false);
    await emit('GENERATION_AFTER_COMMANDS', 'regenerate', {}, false);
    h.ctx.chat.push({ mes: 'Next action.', is_user: true });
    assert.equal((await h.prepare('regenerate')).aborted, true);
    assert.equal(h.requests(), 1);
    h.finish({ completion: 'complete', toolCalls: [{ name: 'write', arguments: '{"state":[{"op":"inc","path":["hero","health"],"delta":-1}]}' }] });
    await h.drain();
    assert.deepEqual(h.captures, [1, 2]);
    assert.equal((accepted(await h.api.inspect()).state as { hero: { health: number } }).hero.health, 78);
    assert.deepEqual(h.resumed, [2]);
});

function handoffCard() {
    const bundle = equipmentExample(); bundle.definition.updates = ['before', 'after'];
    for (const item of [...bundle.definition.actions, ...bundle.definition.access.filter(entry => entry.direct)]) {
        item.stages = ['before', 'after'];
    }
    return bundle;
}

// A formerly local stage can gain model actions. A stale retry must neither buy a
// request nor rewind the saved floor, and the refreshed controls must use the new rules.
test('a local retry cannot become a model request after a card edit', async t => {
    const card = equipmentExample();
    card.definition.actions = [];
    card.definition.access.forEach(field => {field.direct = false;});
    const h = runtimeHarness(card);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'Wait.' });
    const settled = accepted(await h.api.update({ localOnly: true }));
    assert.equal(h.requests(), 0);
    h.ctx.characters[0].data!.extensions![CARD_EXTENSION] = JSON.stringify(equipmentExample());
    h.answers.push(takeDamage(1));
    const rejected = await h.api.update({ localOnly: true });
    assert.equal(rejected.ok, false);
    assert.equal(h.requests(), 0);
    assert.equal(h.rendered()!.results.find(item => item.index === 1)?.localRetry, false);
    assert.equal(h.exports.createHostAdapter().capture(1).records[1].entries.at(-1)?.id, settled.receipt!.id);
});

// Each correction must expose its actual merged input; losing or mixing it hides
// which operation failed. Live arguments must never leak into the saved chat.
test('rejected actions keep each decoded submission and the historical before verdict', async t => {
    const h = runtimeHarness(handoffCard(), '3.0', async () => true, true);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'Equip again.', is_user: true });
    const batches = ['initial-argument', 'corrected-argument'].map(reason => [
        { op: 'inc', path: ['hero', 'health'], delta: -1 }, { action: 'equip', params: {}, reason },
    ]);
    const inputs = [{ state: batches[0] }, { state: batches[1].slice(1), patch: { draft: 1, targets: [{ replace: 1 }] } }];
    for (const input of inputs) {
        h.answers.push({ completion: 'complete', toolCalls: [{ name: 'write', arguments: JSON.stringify(input) }] });
    }
    const result = accepted((await h.api.recomputeBefore(1))!);
    assert.equal(result.receipt?.beforeUpdate?.outcome, 'rejected');
    const steps = h.rendered()!.timelines.get(1)!.steps;
    assert.equal(steps.filter(step => step.phase === 'sent').length, batches.length);
    assert.deepEqual(structuredClone(steps.flatMap(step => step.submission ? [step.submission.state] : [])), batches);
    const [scene] = h.api.listFailures();
    assert.equal(scene.rejected, true);
    for (const [attempt, batch] of batches.entries()) {
        const report = await h.api.replayFailure(scene.id, { attempt });
        assert.equal(report.status, 'reproduced');
        assert.deepEqual('statuses' in report && report.statuses, ['passed', 'rejected']);
        assert.deepEqual(h.api.getFailure(scene.id, { attempt, operation: 0 }), { item: batch[0], status: 'passed' });
    }
    assert.equal(JSON.stringify([h.ctx.chat, h.ctx.chatMetadata]).includes('-argument'), false);
    h.ctx.chat.push({ mes: 'Already equipped.' }, { mes: 'Wait.', is_user: true });
    await h.handlers.get('MORE_MESSAGES_LOADED')!();
    const history = h.rendered()!.history;
    const recorded = accepted(history.result(1)!);
    assert.equal(history.before!(1)?.outcome, 'rejected');
    assert.deepEqual(history.before!(1), recorded.receipt?.beforeUpdate);
    assert.equal(h.requests(), 2);
});

// The exact failing values belong to the current diagnosis, not every future
// prompt and reload. A rejected action must retain the same drill-down as an after failure.
test('before refusals keep large operands out of history but show the full batch and predicate on the floor', async t => {
    const card = handoffCard(), action = card.definition.actions[1];
    action.parameters = { type: 'object', properties: { note: { type: 'string' } } };
    card.definition.functions.allowed = { description: 'A free slot is required', reads: [] };
    card.functions.allowed = '(_, {deny}) => deny("occupied", "Occupied")';
    action.requires = { op: 'or', args: [
        { op: 'eq', args: [{ param: ['note'] }, { literal: 'override' }] },
        ...Array.from({ length: 16 }, (_, value) => ({ op: 'eq', args: [{ get: ['hero', 'health'] }, { literal: value }] })),
        { call: 'allowed', args: [] },
    ] };
    const h = runtimeHarness(card, '3.0', async () => true, true);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'Equip.', is_user: true });
    const note = 'private-operand-'.repeat(300);
    const answer = { completion: 'complete', toolCalls: [{ name: 'write',
        arguments: JSON.stringify({ state: [{ action: 'equip', params: { note } }] }) }] };
    h.answers.push(answer, answer);
    const result = accepted((await h.api.recomputeBefore(1))!);
    const saved = JSON.parse(JSON.stringify(h.ctx.chat[1].extra![CHAT_KEY]));
    assert.equal(saved.entries[0].beforeUpdate.outcome, 'rejected');
    assert.equal(JSON.stringify(saved).includes('private-operand'), false);
    const handoff = beforeOutcome(saved.entries[0]);
    assert.equal(JSON.stringify(handoff).includes('private-operand'), false);
    const condition = handoff.diagnostics[0].condition;
    assert.ok(condition?.kind === 'any');
    const comparison = condition.conditions[0], predicate = condition.conditions.at(-1);
    assert.ok(condition.omitted);
    assert.ok(predicate?.kind === 'function' && predicate.id === 'allowed' && predicate.denial?.code === 'occupied');
    assert.ok(comparison.kind === 'comparison' && comparison.left.omitted && !Object.hasOwn(comparison.left, 'value'));
    const task = h.rendered()!.timelines.get(1)!;
    assert.equal((await h.api.replayFailure(task.failureId!)).status, 'reproduced');
    const previous = globalThis.document;
    const { document, Event } = parseHTML('<html><body></body></html>');
    globalThis.document = document;
    t.after(() => {globalThis.document = previous;});
    const root = document.createElement('section');
    showResult(root, result, card.definition, false, task, true);
    for (const detail of root.querySelectorAll('details')) {
        detail.open = true;
        detail.dispatchEvent(new Event('toggle'));
    }
    assert.ok(root.textContent!.includes(card.definition.functions.allowed.description));
    assert.ok(root.querySelector('[data-status="rejected"]'));
});

// Saving a before marker must not pin a discarded script context or lose
// the marker itself (private data retained, misleading settlement status).
test('before markers release over-budget extension traces after rejection and script failure', async t => {
    for (const outcome of ['failed', 'rejected']) {
        const card = handoffCard();
        card.definition.extensions = { scripts: { prepare: { enabled: true, title: 'Check', description: 'Check' } } };
        const large = '长'.repeat(Math.ceil(DIAGNOSTIC_BUDGET / 3));
        card.scripts = { prepare: outcome === 'failed' ? 'throw new Error("failed");' : 'return ctx.large;' };
        const h = runtimeHarness(card, '3.0', async () => true, true);
        Object.assign(h.ctx, { large });
        t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
        h.ctx.chat.push({ mes: outcome === 'failed' ? large : 'Equip again.', is_user: true });
        const answer = { completion: 'complete', toolCalls: [{ name: 'write', arguments: '{"state":[{"action":"equip","params":{}}]}' }] };
        h.answers.push(answer, answer);
        const original = accepted((await h.api.recomputeBefore(1))!);
        assert.equal(original.receipt?.beforeUpdate?.outcome, outcome);
        assert.ok(original.extensions?.calls.length);
        const [scene] = h.api.listFailures();
        assert.ok(scene);
        if (outcome === 'rejected') {assert.equal(h.api.getFailure(scene.id, { part: 'prepared' }), large);}
        const retained = accepted(h.api.lastResult()!);
        assert.equal(retained.extensions, undefined);
        assert.equal(retained.saved, original.saved);
        assert.equal(retained.receipt?.beforeUpdate?.outcome, outcome);
        assert.equal(h.rendered()!.results.find(item => item.index === 1)?.result.extensions, undefined);
        if (outcome === 'failed') {
            const saved = JSON.parse(JSON.stringify(h.ctx.chat[1].extra![CHAT_KEY]));
            assert.equal(beforeOutcome(saved.entries[0]).diagnostics[0].extension, 'prepare');
        }
    }
});

// A malformed write never ran. Keep enough evidence to tell repeated syntax
// faults apart without exposing raw parameters or prompting another paid call.
test('four malformed writes give the assistant and floor the same private syntax evidence', async t => {
    const h = runtimeHarness();
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'A quiet turn.' });
    const bad = '{\r\n"state":["private-123",]}';
    const raw = [bad, bad, bad.replace('123', '456'), bad.replace('123', '1234')];
    for (const args of raw) {h.answers.push({ completion: 'complete', toolCalls: [{ name: 'write', arguments: args }] });}
    const result = await h.api.update();
    assert.equal(result.ok, false);
    const [scene] = h.api.listFailures();
    const task = h.rendered()!.timelines.get(1)!;
    const errors = scene.attempts.map(turn => turn.issues![0]);
    assert.deepEqual(errors.map(issue => issue.syntax?.repeat?.match), [undefined, 'identical', 'same-position', 'same-kind']);
    for (const [index, issue] of errors.entries()) {
        assert.equal(issue.reason, 'invalid-json');
        assert.equal(issue.syntax?.kind, 'trailing-comma');
        assert.equal(issue.syntax?.offset, raw[index].lastIndexOf(','));
        assert.equal(issue.syntax?.line, 2);
        assert.equal(issue.syntax?.column, raw[index].lastIndexOf(',') - 2);
        assert.deepEqual(task.steps.find(step => step.request === index + 1)?.check?.diagnostics[0].syntax, issue.syntax);
    }
    assert.equal(scene.checkCandidate, false);
    const file = h.failures.exportFile(scene.id);
    assert.equal(JSON.stringify([file, task, result, h.api.lastResult(), h.ctx.chat, scene]).includes('private-'), false);
    const unmasked = JSON.parse(file);
    unmasked.attempts[0].check.diagnostics[0].syntax.snippet = bad;
    assert.throws(() => h.failures.importFile(JSON.stringify(unmasked)), { code: 'failure-file' });
    result.diagnostics[0].syntax!.offset = 0;
    const trial = await h.api.replayFailure(scene.id);
    trial.diagnostics[0].syntax!.offset = 1;
    assert.equal(h.failures.exportFile(scene.id), file);
    assert.equal(h.api.lastResult()!.diagnostics[0].syntax!.offset, errors[3].syntax!.offset);
    const id = h.failures.importFile(file);
    delete h.ctx.characters[0].data!.extensions![CARD_EXTENSION];
    const report = await h.api.replayFailure(id);
    assert.equal(report.mode, 'diagnose');
    assert.equal(report.status, 'incomplete');
    assert.deepEqual(report.diagnostics[0].syntax, errors[3].syntax);
    assert.equal(h.requests(), 4);
});

// A paid multi-attempt failure must replay with the actual rules and start.
// Replaying a prefix, buying another reply or publishing trial writes corrupts gameplay.
test('four rejected updates replay against frozen input and verify a draft without modifying the chat', async t => {
    const card = equipmentExample();
    card.definition.functions.allowed = { reads: [['hero', 'health']], description: 'Check health' };
    card.definition.extensions = { scripts: { prepare: { enabled: true, title: 'Threshold', description: 'Fixed threshold' } } };
    card.scripts = { prepare: 'ctx.rolls++; return {threshold:80};' };
    card.functions.allowed = '([limit], {get, deny}) => get(["hero","health"]) >= limit || deny("low-health", "生命不足")';
    card.definition.actions[0].requires = { call: 'allowed', args: [{ prepared: ['threshold'] }] };
    const h = runtimeHarness(card);
    const counters = Object.assign(h.ctx, { rolls: 0 });
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'a private passage' });
    const inputs = [1, 2, 3, 4].map(n => [
        { op: 'inc', path: ['hero', 'health'], delta: -n },
        { action: 'unequip', params: {}, reason: 'transient-' + n },
        { action: 'equip', params: {} },
    ]);
    for (const state of inputs) {
        h.answers.push({ completion: 'complete', toolCalls: [{ name: 'write', arguments: JSON.stringify({ state }) }] });
    }
    const outcome = await h.api.update();
    assert.equal(outcome.ok, false);
    const [scene] = h.api.listFailures();
    assert.equal(scene.attempts.length, 4);
    assert.equal(h.api.getFailure(scene.id, { part: 'prepared', path: ['threshold'] }), 80);
    assert.equal(scene.id, h.rendered()!.timelines.get(1)?.failureId);
    assert.equal(JSON.stringify(h.ctx.chat).includes('transient-'), false);
    assert.equal(JSON.stringify(h.ctx.chatMetadata).includes('transient-'), false);
    const fixed = equipmentExample();
    fixed.definition.extensions = card.definition.extensions;
    fixed.scripts = card.scripts;
    h.ctx.chat.push({ mes: 'later' });
    const chat = JSON.stringify([h.ctx.chat, h.ctx.chatMetadata, h.ctx.characters]), saves = h.saves();
    for (const [attempt, state] of inputs.entries()) {
        const turn = h.api.getFailure(scene.id, { attempt }) as { submission: { state: unknown[] } };
        assert.deepEqual(turn.submission.state, state);
        turn.submission.state.length = 0;
        const report = await h.api.replayFailure(scene.id, { attempt, operation: 1 });
        assert.equal(report.mode, 'replay');
        assert.equal(report.status, 'reproduced');
        const condition = report.diagnostics[0].condition;
        assert.ok(condition?.kind === 'function' && condition.denial?.code === 'low-health');
        assert.deepEqual('statuses' in report && report.statuses, ['passed', 'rejected', 'unchecked']);
        assert.deepEqual('trace' in report && report.trace.events.find((event: Record<string, unknown>) => event.kind === 'call')?.reads,
            [{ path: ['hero', 'health'], before: false, value: 79 - attempt }]);
    }
    const root = 'card/';
    const refused = await h.api.verifyFailure(scene.id, { root, avatar: h.ctx.characters[0].avatar, name: 'Test', files: projectVariableFiles(root, card) },
        { expect: { reject: [{ code: 'action-precondition', operation: 1,
            condition: { kind: 'function', id: 'allowed', denial: { code: 'low-health' } } }] } });
    assert.equal(refused.status, 'pass');
    assert.equal(refused.mode, 'verify');
    const checked = await h.api.verifyFailure(scene.id, { root, avatar: h.ctx.characters[0].avatar, name: 'Test', files: projectVariableFiles(root, fixed) },
        { expect: { success: [{ op: 'eq', args: [{ get: ['hero', 'health'] }, { literal: 60 }] }] } });
    assert.equal(checked.status, 'pass');
    // An absent flag can make "not blocked" evaluate true. Filtering it out
    // of the trace must never turn missing evidence into a passing draft.
    fixed.definition.actions[0].requires = { op: 'ne', args: [{ prepared: ['blocked'] }, { literal: true }] };
    const missing = await h.api.verifyFailure(scene.id, { root, avatar: h.ctx.characters[0].avatar, name: 'Test', files: projectVariableFiles(root, fixed) },
        { operation: 0, path: ['hero'], offset: 100, expect: { success: [{ path: ['hero'], exists: true }] } });
    assert.equal(missing.status, 'incomplete');
    assert.equal(missing.diagnostics[0]?.code, 'prepared-missing');
    assert.equal(h.requests(), 4); assert.equal(h.saves(), saves); assert.equal(counters.rolls, 1);
    assert.equal(JSON.stringify([h.ctx.chat, h.ctx.chatMetadata, h.ctx.characters]), chat);
    assert.equal(h.api.lastResult(), outcome);
    assert.ok(!outcome.ok && h.failures.owns(outcome));
    const file = h.failures.exportFile(scene.id);
    assert.equal(digest(JSON.parse(file).bundle), scene.version);
    outcome.items!.length = 0;
    outcome.diagnostics.length = 0;
    assert.equal(h.failures.exportFile(scene.id), file);
    assert.equal(outcome.items!.length, 3);
    assert.equal(outcome.diagnostics[0].code, 'action-precondition');
    fixed.definition.actions[0].requires = { literal: true };
    h.ctx.characters[0].data!.extensions![CARD_EXTENSION] = JSON.stringify(fixed);
    const retest = await h.api.replayFailure(scene.id);
    assert.equal(retest.mode, 'verify');
    assert.equal(retest.status, 'accepted');
    assert.equal(retest.version, digest(fixed));
    assert.equal(h.requests(), 4); assert.equal(h.saves(), saves); assert.equal(counters.rolls, 1);
    assert.throws(() => h.api.getFailure(scene.id, { part: 'bundle' }), { code: 'failure-rules-changed' });
    assert.throws(() => h.failures.exportFile(scene.id), { code: 'failure-rules-changed' });
    await assert.rejects(h.failures.exportCheck(scene.id), { code: 'failure-rules-changed' });
    const imported = h.failures.importFile(file);
    assert.equal((await h.api.replayFailure(imported)).mode, 'verify');
    await h.handlers.get('CHAT_CHANGED')!();
    assert.throws(() => h.api.getFailure(imported), { code: 'failure-expired' });
});

// Reusing a later quote can falsely certify a draft. An authorization refusal
// before the next stage exists must not destroy the only replayable scene.
test('input rejection cannot borrow a correction’s preparation; a declined retry preserves the record', async t => {
    const card = equipmentExample();
    card.definition.extensions = { scripts: { prepare: { enabled: true, title: 'Quote', description: 'Per action' } } };
    card.scripts = { prepare: 'return {action: input[0].action};' };
    let allowed = true;
    const h = runtimeHarness(card, '3.0', async () => true, false, async () => {if (!allowed) {reject('extension-untrusted');}});
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'A different quote.' });
    const first = { action: 'unequip', params: { extra: true } };
    for (const item of [first, ...Array(3).fill({ action: 'equip', params: {} })]) {
        h.answers.push({ completion: 'complete', toolCalls: [{ name: 'write', arguments: JSON.stringify({ state: [item] }) }] });
    }
    assert.equal((await h.api.update()).ok, false);
    const [info] = h.api.listFailures();
    assert.equal(info.attempts[0].point, 'input');
    assert.equal(h.api.getFailure(info.id, { part: 'prepared', attempt: 0 }), undefined);
    assert.deepEqual(h.api.getFailure(info.id, { part: 'prepared', attempt: 1 }), { action: 'equip' });
    assert.equal((await h.api.replayFailure(info.id, { attempt: 0 })).status, 'reproduced');
    const action = card.definition.actions[0];
    action.parameters = { type: 'object', properties: { extra: { type: 'boolean' } }, additionalProperties: false };
    action.requires = { op: 'eq', args: [{ prepared: ['action'] }, { literal: 'equip' }] };
    const root = 'card/';
    const draft = { root, avatar: h.ctx.characters[0].avatar, name: 'Test', files: projectVariableFiles(root, card) };
    const report = await h.api.verifyFailure(info.id, draft, { attempt: 0, expect: { success: [{ path: ['hero'], exists: true }] } });
    assert.equal(report.status, 'incomplete');
    assert.equal(report.diagnostics[0]?.code, 'prepared-missing');
    allowed = false;
    assert.equal((await h.api.update()).diagnostics[0].code, 'extension-untrusted');
    assert.equal(h.api.listFailures()[0].id, info.id);
    assert.equal(h.requests(), 4);
});

// A composite story turn must survive paid corrections, export and draft
// repair. A missing attempt or an unchecked side effect would certify a broken card.
test('shop: recover every submission from the floor and recheck the repaired turn and action pairs', async t => {
    const card = shop();
    card.definition.functions.available = { reads: [['open']], description: 'Opening hours' };
    card.functions.available = '(_, {get, deny}) => get(["open"]) || deny("closed", "Closed")';
    card.definition.actions[1].requires = { call: 'available', args: [] };
    const fixed = clone(card);
    card.definition.actions[0].effects.push({ path: ['open'], value: { literal: false } });
    const h = runtimeHarness(card);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'Reply, change the filter, advance a day and receive a new application.' });
    const batches = [1, 2, 3, 4].map(age => [
        { action: 'reply', params: {} }, { action: 'filter', params: { age } },
        { action: 'advance', params: {} }, { action: 'receive', params: {} },
    ]);
    for (const state of batches) {
        h.answers.push({ completion: 'complete', toolCalls: [{ name: 'write', arguments: JSON.stringify({ state }) }] });
    }
    assert.equal((await h.api.update()).ok, false);
    const floor = h.rendered()!.timelines.get(1)!;
    const id = floor.failureId!;
    assert.equal(h.api.listFailures()[0].id, id);
    assert.equal(floor.failure?.diagnostics[0].operation, 3);
    const unchanged = JSON.stringify([h.ctx.chat, h.ctx.chatMetadata]);
    for (const [attempt, input] of batches.entries()) {
        assert.deepEqual(h.api.getFailure(id, { attempt, operation: 1 }), { item: input[1], status: 'passed' });
        const report = await h.api.replayFailure(id, { attempt, operation: 3 });
        assert.equal(report.status, 'reproduced');
        const condition = report.diagnostics[0].condition;
        assert.ok(condition?.kind === 'function' && condition.denial?.code === 'closed');
    }
    const original = JSON.parse(await h.failures.exportCheck(id));
    assert.equal((await verify(card, original)).status, 'pass');
    assert.equal((await verify(fixed, original)).status, 'mismatch');
    const success = Object.entries({ open: true, day: 1, minimum: 40, pending: 2 }).map(([key, value]) =>
        ({ op: 'eq', args: [{ get: [key] }, { literal: value }] }));
    const root = 'card/';
    const draft = { root, avatar: h.ctx.characters[0].avatar, name: 'Test', files: projectVariableFiles(root, fixed) };
    assert.equal((await h.api.verifyFailure(id, draft, { expect: { success } })).status, 'pass');
    original.cases[0].steps[0].expect = { success };
    const rerun = await verify(fixed, JSON.parse(JSON.stringify({ ...original,
        invariants: [{ check: { op: 'eq', args: [{ get: ['open'] }, { before: ['open'] }] } }],
        explore: { stage: 'after', actions: ['filter', 'receive'] },
    })));
    assert.equal(rerun.status, 'pass');
    assert.equal(rerun.exploration?.trials[0].ab.phase, 'success');
    assert.equal(rerun.exploration?.trials[0].ba.phase, 'success');
    assert.equal(h.requests(), 4);
    assert.equal(JSON.stringify([h.ctx.chat, h.ctx.chatMetadata]), unchanged);
});

// Losing an earlier write would blame a parameterless receive, leading to
// paid retries. Each attempt must be inspectable and retestable without them.
test('salon: trace a silent root replacement through an automatic turn and recheck every attempt via the assistant', async t => {
    const card = salon(), h = runtimeHarness(card);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    const ages = [25, 30, 35, 40];
    for (const age of ages) {
        const state = [
            { action: 'reply', params: {} }, { action: 'filter', params: { age } },
            { action: 'advance', params: {} }, { action: 'receive', params: {} },
        ];
        h.answers.push({ completion: 'complete', toolCalls: [{ name: 'write', arguments: JSON.stringify({ state }) }] });
    }
    h.preferences.LittleWhiteBox.state3Updater.auto = true;
    await h.handlers.get('GENERATION_STARTED')!('normal', {}, false);
    h.ctx.chat.push({ mes: 'Reply, change the age filter, advance one day and receive another application.' });
    await h.handlers.get('GENERATION_ENDED')!(); await h.drain();
    const floor = h.rendered()!.timelines.get(1)!;
    const id = floor.failureId!;
    assert.ok(id);
    const previous = globalThis.document;
    const { document, Event } = parseHTML('<html><body></body></html>');
    globalThis.document = document;
    t.after(() => {globalThis.document = previous;});
    const timeline = document.createElement('section');
    showProcess(timeline, floor, floor.failure, card.definition);
    function expand(parent: Element) {
        for (const detail of parent.querySelectorAll('details')) {
            detail.open = true;
            detail.dispatchEvent(new Event('toggle'));
            expand(detail);
        }
    }
    const rows = timeline.querySelectorAll('.lwb-state3-request');
    assert.equal(rows.length, ages.length);
    for (const row of rows) {
        expand(row);
        assert.ok(row.textContent?.includes(card.definition.functions.salon.description));
    }
    const chat = JSON.stringify([h.ctx.chat, h.ctx.chatMetadata]), saves = h.saves();
    const assistant = state3JsApiNamespace(h.api);
    const fixed = clone(card), root = 'card/';
    fixed.definition.actions[1].effects = [{ path: ['salon', 'minimum'], value: { param: ['age'] } }];
    const draft = { root, avatar: h.ctx.characters[0].avatar, name: 'Test', files: projectVariableFiles(root, fixed) };
    for (const [attempt, age] of ages.entries()) {
        assert.deepEqual(assistant.getFailure(id, { attempt, operation: 1 }),
            { item: { action: 'filter', params: { age } }, status: 'passed' });
        const report = await assistant.replayFailure(id, { attempt, path: ['salon', 'open'] }) as Awaited<ReturnType<State3Api['replayFailure']>>;
        assert.equal(report.status, 'reproduced');
        const [issue] = report.diagnostics;
        assert.equal(issue.operation, 3);
        assert.equal(issue.blame, undefined);
        assert.ok(issue.condition?.kind === 'function' && issue.condition.id === 'salon' && !issue.condition.denial);
        assert.ok('trace' in report && report.trace);
        const events = report.trace.events;
        assert.ok(events.some(e => e.kind === 'write' && e.operation === 1 && e.before === true && e.after === false));
        assert.ok(events.some(e => e.kind === 'condition' && e.operation === 3 && e.current === false));
        const value = { open: true, minimum: age, pending: 2, day: 1 };
        const success = [{ op: 'eq', args: [{ get: ['salon'] }, { literal: value }] }];
        const checked = await assistant.verifyFailure(id, draft, { attempt, expect: { success } }) as Awaited<ReturnType<State3Api['verifyFailure']>>;
        assert.equal(checked.status, 'pass');
    }
    assert.equal(h.requests(), ages.length);
    assert.equal(h.saves(), saves);
    assert.equal(JSON.stringify([h.ctx.chat, h.ctx.chatMetadata]), chat);
});

// A compact display must not weaken the exported test: a change in the
// required value or the observed value could otherwise certify a different rule.
test('exported comparisons rehydrate exact object, list and long text values only for the check', async t => {
    const card = equipmentExample(), action = card.definition.actions[0];
    action.parameters = { type: 'object', properties: { member: {} } };
    const prefix = 'tier-'.repeat(30);
    const targets = [['vip'], { tier: 'vip' }, prefix + 'vip'];
    action.requires = { op: 'or', args: targets.map(literal => ({
        op: 'eq', args: [{ param: ['member'] }, { literal }],
    })) };
    const h = runtimeHarness(card);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'Unequip.' });
    const state = [{ action: 'unequip', params: { member: { tier: 'regular' } } }];
    const answer = { completion: 'complete', toolCalls: [{ name: 'write', arguments: JSON.stringify({ state }) }] };
    h.answers.push(answer, answer, answer, answer);
    assert.equal((await h.api.update()).ok, false);
    const [{ id }] = h.api.listFailures();
    const compact = h.api.getFailure(id, { part: 'diagnostics' });
    assert.ok(!JSON.stringify(compact).includes(prefix));
    const request = JSON.parse(await h.failures.exportCheck(id));
    assert.deepEqual(h.api.getFailure(id, { part: 'diagnostics' }), compact);
    assert.equal((await verify(card, request)).status, 'pass');
    // Existing files must remain replayable when only the input blame changed.
    const file = JSON.parse(h.failures.exportFile(id));
    file.diagnostics[0].blame = 'input';
    file.attempts.at(-1).check.diagnostics[0].blame = 'input';
    const imported = h.failures.importFile(JSON.stringify(file));
    assert.equal((await h.api.replayFailure(imported)).status, 'reproduced');
    assert.deepEqual(JSON.parse(await h.failures.exportCheck(imported)), request);
    for (const [index, literal] of [['staff'], { tier: 'staff' }, prefix + 'staff'].entries()) {
        const changed = clone(card);
        changed.definition.actions[0].requires.args![index].args![1] = { literal };
        assert.equal((await verify(changed, request)).status, 'mismatch');
    }
    request.cases[0].steps[0].input[0].params.member.tier = 'guest';
    assert.equal((await verify(card, request)).status, 'mismatch');
    assert.equal(h.requests(), 4);
});

// A missing parameter must not become a wildcard after JSON export. Rejecting
// another value is a different result even if action, position and rule match.
test('exported refusals distinguish absence, null and false and require a valid starting state', async t => {
    const card = equipmentExample(), action = card.definition.actions[0];
    action.parameters = { type: 'object', properties: { flag: {} } };
    action.requires = { op: 'eq', args: [{ param: ['flag'] }, { literal: true }] };
    const h = runtimeHarness(card);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'Unequip.' });
    const answer = { completion: 'complete', toolCalls: [{ name: 'write', arguments: '{"state":[{"action":"unequip","params":{}}]}' }] };
    h.answers.push(answer, answer, answer, answer);
    assert.equal((await h.api.update()).ok, false);
    const [{ id }] = h.api.listFailures();
    const request = JSON.parse(await h.failures.exportCheck(id)), step = request.cases[0].steps[0];
    assert.equal((await verify(card, request)).status, 'pass');
    for (const value of [false, null]) {
        step.input[0].params.flag = value;
        assert.equal((await verify(card, request)).status, 'mismatch');
    }
    delete step.expect.reject[0].condition.left.exists;
    assert.equal((await verify(card, request)).status, 'pass');
    const record = JSON.parse(h.failures.exportFile(id));
    record.state.unexpected = true;
    const invalid = h.failures.importFile(JSON.stringify(record));
    const root = 'card/';
    const draft = { root, avatar: h.ctx.characters[0].avatar, name: 'Test', files: projectVariableFiles(root, card) };
    assert.equal((await h.api.replayFailure(invalid)).status, 'reproduced');
    const report = await h.api.verifyFailure(invalid, draft, { expect: step.expect });
    assert.equal(report.status, 'incomplete');
    assert.equal(report.diagnostics[0].code, 'verification-state');
    await assert.rejects(h.failures.exportCheck(invalid), { code: 'failure-check-state' });
    assert.deepEqual(JSON.parse(h.failures.exportFile(invalid)).state, record.state);
});

// Missing preparation can explain the original refusal, but it cannot
// certify a reusable check. Exporting such a check would mislead authors.
test('an absent prepared field keeps the original replay but blocks test export', async t => {
    const card = equipmentExample();
    card.definition.extensions = { scripts: { prepare: { enabled: true, title: 'Status', description: 'Status' } } };
    card.scripts = { prepare: 'return {};' };
    card.definition.actions[0].requires = { op: 'eq', args: [{ prepared: ['open'] }, { literal: true }] };
    const h = runtimeHarness(card);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'Unequip.' });
    const answer = { completion: 'complete', toolCalls: [{ name: 'write', arguments: '{"state":[{"action":"unequip","params":{}}]}' }] };
    h.answers.push(answer, answer, answer, answer);
    assert.equal((await h.api.update()).ok, false);
    const [{ id }] = h.api.listFailures();
    assert.equal((await h.api.replayFailure(id)).status, 'reproduced');
    await assert.rejects(h.failures.exportCheck(id), { code: 'failure-check-prepared', details: { path: ['open'] } });
    assert.equal(h.requests(), 4);
});

// Export and re-import must preserve the original check, retire old identities
// and never expose the passage or discard the latest attempt (privacy / wrong replay).
test('failure slot round-trips a rejection and expires older attempts independently of timeline size', async t => {
    const { ctx, exports } = harness();
    const guarded = equipmentExample();
    guarded.definition.functions.allowed = { reads: [], description: 'Eligibility' };
    guarded.functions.allowed = '(_, {deny}) => deny("already-equipped", "Occupied")';
    const allowed = { op: 'if', args: [{ call: 'allowed', args: [] }, { literal: true }, { literal: false }] };
    guarded.definition.actions[1].requires = { op: 'eq', args: [allowed, { literal: true }] };
    ctx.characters[0].data!.extensions![CARD_EXTENSION] = JSON.stringify(guarded);
    const adapter = exports.createHostAdapter(), service = createSettlementService(adapter);
    accepted(await service.enable());
    const tasks = createReplyTasks({ context: () => ctx, bundle: adapter.bundle, enabled: () => true, busy: () => false, retryIndex: () => undefined,
        idle: async () => true, run: async () => assert.fail(), refresh() {}, observe() {} });
    const staged = await service.stage();
    const input = [{ action: 'equip', params: {} }];
    const rejected = await staged.run(input, { stage: 'after' });
    assert.ok(!rejected.ok);
    tasks.track(0, 'after', 'preparing');
    tasks.observeUpdate(0, { staged });
    tasks.sent(0, 1, 0);
    tasks.track(0, 'after', 'submitted', undefined, undefined, { state: input });
    tasks.observeUpdate(0, { point: 'settlement', result: rejected });
    tasks.complete(0, rejected);
    const slot = tasks.failures;
    const [{ id }] = slot.listFailures();
    const file = slot.exportFile(id);
    const testCase = JSON.parse(await slot.exportCheck(id));
    assert.deepEqual(testCase.cases[0].steps[0].expect.reject[0].condition.denial, { code: 'already-equipped' });
    assert.equal((await verify(staged.bundle, testCase)).ok, true);
    guarded.functions.allowed = '(_, {deny}) => deny("already-equipped", "Slot in use")';
    assert.equal((await verify(guarded, testCase)).status, 'pass');
    guarded.functions.allowed = '(_, {deny}) => deny("broken", "Slot in use")';
    assert.equal((await verify(guarded, testCase)).status, 'mismatch');
    // A handoff cannot copy private state or quietly switch to a newer failure.
    const { document } = parseHTML('<html><body></body></html>');
    const previous = globalThis.document; globalThis.document = document;
    t.after(() => {globalThis.document = previous;});
    const opened: Parameters<State3Api['openAssistant']>[0][] = [];
    const view = createResultDialog({ openAssistant: async options => {opened.push(options);} } as State3Api, () => true, slot);
    t.after(() => view.dispose());
    const dialog = document.querySelector('dialog')!;
    dialog.showModal = () => {dialog.open = true;};
    dialog.close = () => {dialog.open = false;};
    view.sync([{ index: 0, stage: 'after', result: rejected }], 0,
        { busy: false, phase: 'ready' } as ReturnType<State3Api['updateStatus']>, -1, undefined, tasks.views());
    const ask = async () => {
        view.open(0);
        [...dialog.querySelectorAll('button')].find(button => button.textContent === COPY.investigate)!.click();
        await new Promise(resolve => setTimeout(resolve, 0));
    };
    await ask();
    assert.equal(opened.length, 1);
    assert.ok(opened[0]?.context?.includes(id));
    assert.equal(JSON.stringify(opened).includes('hero'), false);
    view.open(0);
    assert.throws(() => slot.importFile('{}'), { code: 'failure-file' });
    assert.equal(slot.listFailures()[0].id, id);
    const checking = slot.exportCheck(id);
    const next = slot.importFile(file);
    await assert.rejects(checking, { code: 'failure-expired' });
    [...dialog.querySelectorAll('button')].find(button => button.textContent === COPY.investigate)!.click();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(opened.length, 1);
    assert.throws(() => slot.getFailure(id), { code: 'failure-expired' });
    assert.equal((await slot.replayFailure(next)).status, 'reproduced');
    const large = { ...JSON.parse(file), prepared: '长'.repeat(Math.ceil(DIAGNOSTIC_BUDGET / 3)) };
    const latest = slot.importFile(JSON.stringify(large));
    assert.equal(slot.getFailure(latest, { part: 'prepared' }), large.prepared);
    assert.throws(() => slot.getFailure(next), { code: 'failure-expired' });
    for (let i = 1; i <= 3; i++) {
        ctx.chat.push({ mes: 'next' });
        tasks.track(i, 'after', 'preparing');
        tasks.track(i, 'after', 'submitted', undefined, undefined, { state: [{ note: 'x'.repeat(DIAGNOSTIC_BUDGET / 2) }] });
        tasks.complete(i, rejected);
    }
    assert.equal(tasks.views().get(1)?.archived, true);
    assert.equal(tasks.retained(rejected).items, undefined);
    assert.ok(tasks.views().get(3)?.steps.some(step => step.submission));
    assert.deepEqual(slot.listFailures().map(entry => entry.id), [latest]);
});

// Releasing a large script trace must not let a caller rewrite the evidence
// behind the floor, the author's export and all future replays.
test('a reduced live result still isolates submissions and diagnostics from public reads', async t => {
    const card = equipmentExample();
    card.definition.extensions = { scripts: { prepare: { enabled: true, title: 'Check', description: 'Check' } } };
    card.scripts = { prepare: 'return {};' };
    const h = runtimeHarness(card);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: '长'.repeat(Math.ceil(DIAGNOSTIC_BUDGET / 3)) });
    const answer = { completion: 'complete', toolCalls: [{ name: 'write', arguments: '{"state":[{"action":"equip","params":{}}]}' }] };
    h.answers.push(answer, answer, answer, answer);
    assert.equal((await h.api.update()).ok, false);
    const [{ id }] = h.api.listFailures();
    const original = h.failures.exportFile(id);
    const result = h.api.lastResult()!;
    assert.ok(!result.ok && h.failures.owns(result));
    assert.equal(result.extensions, undefined);
    const item = result.items![0];
    (item.item as { params: JsonObject }).params.bad = true;
    item.diagnostics![0].code = 'modified';
    result.diagnostics[0].code = 'modified';
    assert.equal(h.failures.exportFile(id), original);
    assert.equal((await h.api.replayFailure(id)).status, 'reproduced');
    assert.deepEqual(JSON.parse(await h.failures.exportCheck(id)).cases[0].steps[0].input[0].params, {});
    assert.equal(h.requests(), 4);
});

// Replacing the current record releases the older, over-budget timeline.
// The paid write must keep its original request number rather than appear as a new call.
test('local recovery after eviction keeps the paid request identity', async () => {
    const { ctx, exports } = harness();
    const adapter = exports.createHostAdapter(), service = createSettlementService(adapter);
    accepted(await service.enable());
    const tasks = createReplyTasks({ context: () => ctx, bundle: adapter.bundle, enabled: () => true, busy: () => false, retryIndex: () => 0,
        idle: async () => true, run: async () => assert.fail(), refresh() {}, observe() {} });
    const staged = await service.stage(), state = [{ action: 'equip', params: {} }];
    tasks.track(0, 'after', 'preparing');
    tasks.observeUpdate(0, { staged });
    tasks.sent(0, 1, 0);
    tasks.track(0, 'after', 'submitted', undefined, undefined, { state: [{ reason: 'x'.repeat(DIAGNOSTIC_BUDGET) }] });
    tasks.sent(0, 2, 1);
    tasks.track(0, 'after', 'processing');
    tasks.track(0, 'after', 'submitted', undefined, undefined, { state });
    tasks.complete(0, { ok: false, diagnostics: [{ code: 'function_startup_failed' }] });
    const [original] = tasks.failures.listFailures();
    assert.ok(!tasks.views().get(0)?.archived);
    tasks.failures.importFile(tasks.failures.exportFile(original.id));
    assert.ok(tasks.views().get(0)?.archived);
    tasks.track(0, 'after', 'preparing');
    tasks.observeUpdate(0, { staged });
    tasks.track(0, 'after', 'submitted', undefined, undefined, { state });
    const result = await staged.run(state, { stage: 'after' });
    assert.ok(!result.ok);
    tasks.observeUpdate(0, { point: 'settlement', result });
    tasks.complete(0, result);
    const [scene] = tasks.failures.listFailures();
    assert.deepEqual(scene.attempts.map(entry => entry.request), [2]);
    assert.equal((await tasks.failures.replayFailure(scene.id)).status, 'reproduced');
});

// A batch that fits once must stay accessible on its own floor. Counting it
// again in the process tab used to discard the very evidence the player needed.
test('a large current failure shares the paid submissions with its floor until replaced', async t => {
    const h = runtimeHarness();
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'Already equipped.' });
    const note = 'x'.repeat(DIAGNOSTIC_BUDGET / 4);
    for (let i = 0; i < 4; i++) {
        h.answers.push({ completion: 'complete', toolCalls: [{ name: 'write',
            arguments: JSON.stringify({ state: [{ action: 'equip', params: {}, reason: note + i }] }) }] });
    }
    assert.equal((await h.api.update()).ok, false);
    const [scene] = h.api.listFailures();
    assert.equal(scene.attempts.length, 4);
    const timeline = h.rendered()!.timelines.get(1)!;
    assert.equal(timeline.failureId, scene.id);
    assert.ok(!timeline.archived);
    assert.equal(timeline.steps.filter(step => step.submission).length, 4);
    assert.equal(timeline.failure?.items?.[0].status, 'rejected');
    const file = h.failures.exportFile(scene.id);
    h.failures.importFile(file);
    assert.ok(h.rendered()!.timelines.get(1)!.archived);
    assert.throws(() => h.api.getFailure(scene.id), { code: 'failure-expired' });
});

function deferred<T = void>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(finish => {resolve = finish;});
    return { promise, resolve };
}

// A new turn must observe the last committed balance exactly once, whether it
// arrived during manual calculation, a correction decision or its save (cost / lost turn).
test('player handoff waits for manual work and published reviews, cancels pending reviews', async t => {
    for (const mode of ['manual', 'recompute', 'review', 'saving', 'greeting', 'cancel-request', 'cancel-save'] as const) {
        await t.test(mode, async t => {
            const h = runtimeHarness(handoffCard(), '3.0', async () => true, true);
            t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
            if (mode !== 'greeting') {h.ctx.chat.push({ mes: 'First reply.' });}
            if (['recompute', 'review', 'saving'].includes(mode)) {h.answers.push(takeDamage(2)); accepted(await h.api.update());}
            let release!: () => void, ready!: () => void, cancelled = false;
            const gate = new Promise<void>(resolve => {release = resolve;});
            const started = new Promise<void>(resolve => {ready = resolve;});
            const review = mode === 'review' || mode === 'saving';
            if (mode === 'saving' || mode === 'cancel-save') {h.ctx.saveChat = async () => {ready(); await gate;};}
            if (review) {h.answers.push(takeDamage(5, 'Missed damage.'));}
            else if (mode === 'cancel-save') {h.answers.push(takeDamage(3));}
            else {h.answers.push({ then(resolve: (response: unknown) => void) {ready(); return gate.then(() => resolve(takeDamage(3)));} });}
            const first = review ? h.rendered()!.results.find(item => item.index === 1)!.review!({
                request: '', confirm: async (_preview, _findings, signal) => {
                    if (mode === 'saving') {return true;}
                    ready();
                    signal.addEventListener('abort', () => {cancelled = true; release();}, { once: true });
                    await gate; return false;
                },
            }, new AbortController().signal) : h.api.update();
            await started;
            const requests = h.requests();
            h.answers.push(takeDamage(1));
            await h.handlers.get('GENERATION_STARTED')!('regenerate', {}, false);
            await h.handlers.get('GENERATION_AFTER_COMMANDS')!('regenerate', {}, false);
            h.ctx.chat.push({ mes: 'Next turn.', is_user: true });
            assert.equal((await h.prepare('regenerate')).aborted, true);
            await new Promise(resolve => setImmediate(resolve));
            if (mode !== 'review') {assert.equal(h.requests(), requests);}
            if (mode === 'cancel-request' || mode === 'cancel-save') {h.rendered()!.cancelTask(1);}
            release();
            const previous = await first;
            await h.drain();
            assert.equal(cancelled, mode === 'review');
            if (mode === 'cancel-request') {assert.equal(previous.diagnostics[0].code, 'cancelled');}
            else if (mode !== 'review') {assert.equal(accepted(previous).saved, true);}
            const expected = mode === 'review' ? 78 : mode === 'saving' ? 73 : mode === 'cancel-request' ? 80 : 77;
            assert.equal((h.requestStates.at(-1)!.hero as JsonObject).health, expected);
            assert.equal(currentHealth(h), expected - 1);
            assert.equal(h.requests(), requests + 1);
            assert.deepEqual(h.resumed, [h.ctx.chat.length - 1]);
            assert.equal(h.api.updateStatus().busy, false);
            await reloadProgress(h); assert.equal(currentHealth(h), expected - 1);
        });
    }
});

// Interruptions between the rewind and the first request must not erase the
// purchase, buy it twice, or expose the next turn to the previous update.
test('manual rewind hands the next turn its result even if capture is interrupted', async t => {
    for (const mode of ['idle', 'busy', 'interrupted', 'cancel', 'rules', 'chat'] as const) {
        await t.test(mode, async t => {
            const saved = deferred(), releaseSave = deferred();
            const waiting = deferred(), idle = deferred<boolean>();
            const h = runtimeHarness(handoffCard(), '3.0', async (_id, signal) => {
                signal.addEventListener('abort', () => idle.resolve(false), { once: true });
                waiting.resolve(); return idle.promise;
            }, true);
            t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
            h.ctx.chat.push({ mes: 'Buy.' }); h.answers.push(takeDamage(2), takeDamage(3), takeDamage(1));
            accepted(await h.api.update());
            const before = (h.ctx.chatMetadata[CHAT_KEY] as History).revision;
            h.ctx.saveChat = async () => {saved.resolve(); await releaseSave.promise;};
            const running = h.api.update(); await saved.promise;
            assert.equal(currentHealth(h), 80);
            const blocked = mode !== 'idle' && mode !== 'interrupted';
            if (mode === 'interrupted') {h.interruptCapture(2);}
            if (!['chat', 'rules', 'cancel'].includes(mode)) {
                await h.handlers.get('GENERATION_STARTED')!('regenerate', {}, false);
                await h.handlers.get('GENERATION_AFTER_COMMANDS')!('regenerate', {}, false);
                h.ctx.chat.push({ mes: 'Next turn.', is_user: true });
                assert.equal((await h.prepare('regenerate')).aborted, true);
            }
            if (blocked) {h.generating(true);}
            releaseSave.resolve();
            if (mode !== 'idle') {
                await Promise.race([waiting.promise, running]);
                assert.equal(h.requests(), 1);
                if (mode === 'cancel') {h.rendered()!.cancelTask(1);}
                if (mode === 'chat') {h.ctx.chatId = 'another'; await h.handlers.get('CHAT_CHANGED')!();}
                if (mode === 'rules') {h.ctx.characters[0].data!.extensions![CARD_EXTENSION] = JSON.stringify(equipmentExample());}
            }
            h.generating(false); idle.resolve(true);
            const result = await running; await h.drain();
            assert.equal(h.api.updateStatus().busy, false);
            if (['cancel', 'rules', 'chat'].includes(mode)) {
                assert.equal(result.diagnostics[0]?.code, mode === 'rules' ? 'stale-target' : 'cancelled');
                assert.equal(h.requests(), 1); assert.equal(currentHealth(h), 80);
                return;
            }
            assert.equal(accepted(result).saved, true);
            assert.equal(h.requests(), 3); assert.deepEqual(h.resumed, [2]);
            assert.equal((h.requestStates.at(-1)!.hero as JsonObject).health, 77);
            assert.equal(h.captureLimits.at(-2), true);
            assert.equal((h.ctx.chatMetadata[CHAT_KEY] as History).revision, before + 3);
            await reloadProgress(h); assert.equal(currentHealth(h), 76);
        });
    }
});

// Q3: reconcile missing events once. Cancelling or switching a queued branch
// must neither cancel a different paid request nor charge the abandoned branch.
test('Q3: idle discovery, single-floor cancellation and branch replacement keep the other jobs intact', async t => {
    let release!: (value: boolean) => void;
    const gate = new Promise<boolean>(resolve => {release = resolve;});
    const h = runtimeHarness(equipmentExample(), '3.0', () => gate, true);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.preferences.LittleWhiteBox.state3Updater.auto = true;
    const start = () => h.handlers.get('GENERATION_STARTED')!('normal', {}, false);
    h.generating(true); await start();
    h.ctx.chat.push({ mes: 'First reply.' });
    h.generating(false); release(true);
    await h.started;
    for (let i = 2; i <= 4; i++) {
        await start();
        h.ctx.chat.push({ mes: 'Reply', swipe_id: 0, swipes: ['Reply', 'Other'], swipe_info: [{}, {}] });
        await h.handlers.get('MESSAGE_RECEIVED')!(i);
        if (i === 2) {h.rendered()!.cancelTask(i);}
        if (i === 3) {
            h.ctx.chat[i].swipe_id = 1;
            await h.handlers.get('MESSAGE_SWIPED')!(i);
        }
    }
    h.finish({ completion: 'complete', toolCalls: [{ name: 'write', arguments: '{"state":[],"noChangeReason":"No injury or equipment change."}' }] });
    await h.drain();
    assert.deepEqual(h.captures, [1, 4]); assert.equal(h.requests(), 2);
    assert.equal(h.rendered()!.timelines.get(2)?.failure?.diagnostics[0].code, 'cancelled');
    assert.equal(h.rendered()!.timelines.has(3), false);
    assert.deepEqual(h.exports.createHostAdapter().capture().records.map(record => record.entries.length), [0, 1, 0, 0, 1]);
});

// Q4: A late cancel during persistence must not misreport a committed action
// as cancelled and prompt a second purchase.
test('Q4: cancelling after publication preserves the actual save outcome', async t => {
    const h = runtimeHarness(equipmentExample(), '3.0', async () => true, true);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.preferences.LittleWhiteBox.state3Updater.auto = true;
    let started!: () => void, release!: () => void;
    const saving = new Promise<void>(resolve => {started = resolve;});
    const gate = new Promise<void>(resolve => {release = resolve;});
    h.ctx.saveChat = async () => {started(); await gate;};
    await h.handlers.get('GENERATION_STARTED')!('normal', {}, false);
    h.ctx.chat.push({ mes: 'Reply' });
    await h.handlers.get('MESSAGE_RECEIVED')!(1);
    await h.started;
    h.finish({ completion: 'complete', toolCalls: [{ name: 'write', arguments: '{"state":[],"noChangeReason":"No injury or equipment change."}' }] });
    await saving;
    h.rendered()!.cancelTask(1);
    release(); await h.drain();
    const timeline = h.rendered()!.timelines.get(1)!;
    assert.equal(timeline.failure, undefined);
    assert.equal(timeline.revision, h.exports.createHostAdapter().capture().records[1].entries[0].revision);
    assert.equal(h.requests(), 1);
});

// Q5: No reply means no charge and no rewind, even when the failed turn is
// followed by an image edit, manual impersonation, or an empty stream.
test('Q5: only generated prose can own an automatic update', async t => {
    const h = runtimeHarness(equipmentExample(), '3.0', async () => true, true);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.preferences.LittleWhiteBox.state3Updater.auto = true;
    const emit = (name: string, ...args: unknown[]) => h.handlers.get(name)!(...args);
    await emit('GENERATION_STARTED', 'normal', {}, false);
    h.ctx.chat.push({ mes: 'Story', gen_finished: 1 });
    await emit('MESSAGE_RECEIVED', 1);
    h.finish({ completion: 'complete', toolCalls: [{ name: 'write', arguments: '{"state":[{"op":"inc","path":["hero","health"],"delta":-1}]}' }] });
    await h.drain();
    const prior = clone(h.ctx.chatMetadata);
    await emit('GENERATION_STARTED', 'continue', {}, false);
    await emit('GENERATION_ENDED'); await h.drain();
    h.ctx.chat[1].mes += '\n[image:xb-img-1]'; await emit('MESSAGE_EDITED', 1);
    await emit('CHARACTER_MESSAGE_RENDERED', 1);
    for (const manual of [true, false]) {
        await emit('GENERATION_STARTED', 'normal', {}, false);
        const index = h.ctx.chat.push(manual ? { mes: 'Manual', extra: { api: 'manual' } } : { mes: '...' }) - 1;
        await emit('MESSAGE_RECEIVED', index, manual ? 'command' : 'normal');
        await emit('GENERATION_ENDED'); await h.drain();
    }
    assert.equal(h.requests(), 1); assert.deepEqual(h.ctx.chatMetadata, prior);
});

// A zero delta must keep its actual cause on this reply only. Cost: invisible lost edits or needless paid recomputations.
test('recomputing replaces live explanations with the committed change path, without persisting either', async t => {
    const bundle = equipmentExample();
    (bundle.definition.initial.hero as {health: number}).health = 100;
    const h = runtimeHarness(bundle);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    const reason = 'There was no injury.';
    const update = async (deltas: number[]) => {
        const state = deltas.map(delta => ({ op: 'inc', path: ['hero','health'], delta }));
        h.answers.push({ completion: 'complete', toolCalls: [{ name: 'write',
            arguments: JSON.stringify(deltas.some(Boolean) ? {state} : {state, noChangeReason: reason}) }] });
        accepted(await h.api.update());
        return h.rendered()!.timelines.get(0)!;
    };
    const empty = await update([]);
    assert.equal(empty.noChangeReason, reason);
    assert.equal(empty.unchanged?.kind, 'empty');
    assert.equal(JSON.stringify([h.ctx.chatMetadata, h.ctx.chat, h.ctx.characters]).includes(reason), false);
    const same = await update([0]);
    assert.equal(same.noChangeReason, reason);
    assert.equal(same.unchanged?.kind, 'same');
    assert.deepEqual(structuredClone(same.unchanged?.same), [['hero','health']]);
    const offset = await update([-5, 5]);
    assert.equal(offset.unchanged?.kind, 'offset');
    assert.deepEqual(offset.unchanged?.paths[0].map(step => step.after), [95, 100]);
    const capped = await update([5]);
    assert.equal(capped.unchanged?.kind, 'corrected');
    assert.equal(capped.unchanged?.paths[0].at(-1)?.source.id, 'health-cap');
    assert.equal((await update([-5])).unchanged, undefined);
    // The new batch has no effects, but it revoked the earlier loss of health.
    const cleared = await update([]);
    assert.equal(cleared.rewound, true);
    assert.equal(cleared.unchanged?.kind, 'empty');
    assert.equal(h.requests(), 6);
});

test('long chats release old diagnostics while keeping edit tracking, pending saves and recent retries', () => {
    const { ctx } = harness();
    const replies = createReplyTasks({
        context: () => ctx, bundle: equipmentExample, enabled: () => true, busy: () => false, retryIndex: () => undefined,
        idle: async () => true, run: async () => assert.fail(), refresh() {}, observe() {},
    });
    for (let index = 0; index < 100; index++) {
        if (index) {ctx.chat.push({ mes: String(index) });}
        replies.track(index, 'after', 'preparing');
        replies.track(index, 'after', 'capturing');
        replies.track(index, 'after', 'correcting', { attempt: 1, limit: 3 }, { code: 'model-submission', response: 'large rejected input' });
        replies.sent(index, 2, 1);
        if (index === 3) {
            replies.complete(index, { ok: false, diagnostics: [{ code: 'extension-execution', extension: 'prepare' }] });
            continue;
        }
        if (index === 2) {
            replies.track(index, 'after', 'submitted', undefined, undefined, { state: [], noChangeReason: 'No injury.' });
        }
        replies.complete(index, index === 1
            ? { ok: false, diagnostics: [{ code: 'model-request', cause: { code: 'busy', status: 429, message: 'long details' } }] }
            : { ok: true, committed: true, saved: index !== 0, state: {}, changes: [], actions: [], diagnostics: [], provenance: [] });
    }
    const views = replies.views();
    assert.equal(views.size, 100);
    assert.equal(views.get(0)?.unsaved?.saved, false);
    assert.deepEqual(views.get(1)?.failure?.diagnostics[0].cause, { code: 'busy', status: 429 });
    assert.equal(resultLabel(undefined, views.get(2)), COPY.noActions);
    assert.equal(playerErrorText(views.get(3)!.failure!.diagnostics[0]), COPY.prepareFailed);
    assert.equal(views.get(2)?.requests, 2);
    assert.equal(views.get(2)?.steps.some(step => step.submission), false);
    assert.equal(views.get(2)?.steps.some(step => step.issue), false);
    assert.equal(views.get(67)?.steps.some(step => step.issue), false);
    assert.equal(views.get(68)?.steps.some(step => step.issue), true);
    assert.equal(views.get(99)?.steps.some(step => step.issue), true);
    ctx.chat[2].mes = 'edited';
    assert.equal(replies.views().get(2)?.edited, true);
    replies.confirmed();
    assert.equal(replies.views().get(0)?.steps.at(-1)?.phase, 'success');
    replies.clear();
    assert.equal(replies.views().size, 0);
});

test('deleting newer replies restores the archived floor and allows a fresh settlement on it', async t => {
    const h = runtimeHarness();
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    const update = async (delta: number) => {
        const state = [{ op: 'inc', path: ['hero', 'health'], delta }];
        h.answers.push({ completion: 'complete', toolCalls: [{ name: 'write', arguments: JSON.stringify({ state }) }] });
        return accepted(await h.api.update());
    };
    for (let index = 1; index <= 33; index++) {
        h.ctx.chat.push({ mes: 'Reply ' + index });
        await update(-1);
    }
    assert.equal(h.rendered()!.timelines.get(1)?.steps.length, 2);
    h.ctx.chat.splice(2);
    await h.handlers.get('MESSAGE_DELETED')!(2);
    await h.drain();
    const restored = accepted(await h.api.inspect());
    assert.equal((restored.state as { hero: { health: number } }).hero.health, 79);
    assert.equal(h.rendered()!.timelines.get(1)?.revision, restored.receipt!.revision);
    assert.equal(h.requests(), 33);
    const replaced = await update(-5);
    assert.equal((replaced.state as { hero: { health: number } }).hero.health, 75);
    assert.equal(h.rendered()!.timelines.get(1)?.revision, replaced.receipt!.revision);
    assert.equal(h.requests(), 34);
});

// Q6: Later failures cannot hide a pending save. Saving any newer revision
// confirms all included floors without charging again (lost progress / cost).
test('Q6: save ownership follows chat publication, not the last model result', async t => {
    for (const laterFails of [true, false]) {
        const h = runtimeHarness(equipmentExample(), '3.0', async () => true, true);
        t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
        h.preferences.LittleWhiteBox.state3Updater.auto = true;
        let saves = 0;
        h.ctx.saveChat = async () => {if (++saves === 1) {reject('save-unconfirmed', { status: 403 });}};
        for (const index of [1, 2]) {
            await h.handlers.get('GENERATION_STARTED')!('normal', {}, false);
            h.ctx.chat.push({ mes: 'Story' });
            await h.handlers.get('MESSAGE_RECEIVED')!(index);
            if (index === 1) {await h.started;}
        }
        if (laterFails) {h.answers.push({ get toolCalls() {throw new Error('offline');} });}
        h.finish({ completion: 'complete', toolCalls: [{ name: 'write', arguments: '{"state":[],"noChangeReason":"No injury or equipment change."}' }] });
        await h.drain();
        if (laterFails) {
            assert.equal(h.rendered()!.results.find(entry => entry.index === 1)?.result.ok, true);
            assert.equal(h.rendered()!.timelines.get(1)?.unsaved?.saved, false);
            await h.api.retrySave();
            assert.equal(h.api.lastResult()?.ok, false);
        }
        assert.equal(h.rendered()!.timelines.get(1)?.unsaved, undefined);
        assert.equal(h.rendered()!.timelines.get(1)?.noChangeReason, 'No injury or equipment change.');
        assert.equal(h.rendered()!.timelines.get(1)?.steps.at(-1)?.phase, 'success');
        assert.equal(h.requests(), 2); assert.equal(saves, 2);
    }
});

// Paid requests must settle once on their original branch, even if host events overlap.
test('a background generation, continuation, and unrelated swipe keep one in-flight after result', async t => {
    const h = runtimeHarness(equipmentExample(), '3.0', async () => true, true);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    const reply = { mes: 'target', swipe_id: 0, swipes: ['target'], swipe_info: [{ extra: {} }], extra: {} };
    h.ctx.chat.push(reply);
    accepted(await h.api.inspect());
    reply.swipes.unshift('other'); reply.swipe_info.unshift({ extra: {} }); reply.swipe_id = 1;
    h.preferences.LittleWhiteBox.state3Updater.auto = true;
    const running = h.api.update(); await h.started;
    await h.handlers.get('GENERATION_STARTED')!('quiet', {}, false);
    await h.handlers.get('GENERATION_STOPPED')!();
    h.message.swipes!.push('older alternate'); h.message.swipe_info!.push({ extra: {} }); h.message.swipe_id = 1;
    await h.handlers.get('MESSAGE_SWIPED')!(0);
    reply.swipes.shift(); reply.swipe_info.shift(); reply.swipe_id = 0;
    await h.handlers.get('MESSAGE_SWIPE_DELETED')!({ messageId: 1, swipeId: 0, newSwipeId: 0 });
    await h.handlers.get('GENERATION_STARTED')!('continue', {}, false);
    reply.mes += ' continued'; reply.swipes[0] = reply.mes; reply.swipe_info[0] = { extra: {} };
    for (const event of ['MESSAGE_RECEIVED', 'CHARACTER_MESSAGE_RENDERED', 'GENERATION_ENDED']) {await h.handlers.get(event)!(1);}
    h.finish({ completion: 'complete', toolCalls: [{ name: 'write', arguments: '{"state":[{"op":"inc","path":["hero","health"],"delta":-1}]}' }] });
    const result = accepted(await running); await h.drain();
    assert.equal(result.saved, true); assert.equal((result.state as {hero: {health: number}}).hero.health, 79);
    assert.equal(h.requests(), 1); assert.equal(h.ctx.chat[1].mes, 'target continued');
});

// Editing the player's own message must not waste its paid before-stage result
// or claim the model saw the new text. The original handoff resumes once.
test('before settlement commits the original submission across a player edit', async t => {
    const bundle = equipmentExample(); bundle.definition.updates = ['before'];
    const h = runtimeHarness(bundle, '3.0', async () => true, true);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ is_user: true, mes: 'original', extra: {} });
    const running = h.api.recomputeBefore(1); await h.started;
    h.ctx.chat[1].mes = 'edited'; await h.handlers.get('MESSAGE_EDITED')!(1);
    h.finish({ completion: 'complete', toolCalls: [{ name: 'write', arguments: '{"state":[{"op":"inc","path":["hero","health"],"delta":-1}]}' }] });
    const result = accepted((await running)!); await h.drain();
    assert.equal(result.receipt?.beforeUpdate?.inputDigest, digest('original'));
    assert.equal((result.state as {hero: {health: number}}).hero.health, 79);
    assert.equal(h.requests(), 1); assert.deepEqual(h.resumed, [1]);
});

// A deleted USER branch must not leave a failure receipt or start prose on its successor.
test('deleting the active player version drops its late response before the replacement is rendered', async t => {
    const bundle = equipmentExample(); bundle.definition.updates = ['before'];
    const h = runtimeHarness(bundle, '3.0', async () => true, true);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    const player: ChatMessage = { is_user: true, mes: 'original', swipe_id: 0, swipes: ['original', 'replacement'], swipe_info: [{ extra: {} }, { extra: {} }] };
    h.ctx.chat.push(player);
    const running = h.api.recomputeBefore(1); await h.started;
    player.swipes!.shift(); player.swipe_info!.shift();
    await h.handlers.get('MESSAGE_SWIPE_DELETED')!({ messageId: 1, swipeId: 0, newSwipeId: 0 });
    h.fail(new Error('late failure')); await running; await h.drain();
    assert.equal(player.swipe_info![0].extra?.[CHAT_KEY], undefined);
    assert.deepEqual(h.resumed, []); assert.equal(h.requests(), 1);
});

// A1 also covers replacing/reusing a floor: a legitimate new generation gets one
// request, while replaying its completion notifications never buys another.
test('A1: regeneration, continuation and new swipes each retain their own automatic update', async t => {
    const h = runtimeHarness(); t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.preferences.LittleWhiteBox.state3Updater.auto = true;
    h.finish({ completion: 'complete', truncated: false, text: '', toolCalls: [{ name: 'write', arguments: '{"state":[],"noChangeReason":"No injury or equipment change."}' }] });
    for (const [count, type] of ['normal', 'continue', 'regenerate', 'swipe'].entries()) {
        if (type === 'swipe') {await h.handlers.get('MESSAGE_SWIPED')!(h.ctx.chat.length - 1); await h.drain();}
        await h.handlers.get('GENERATION_STARTED')!(type, {}, false);
        if (type === 'regenerate') {h.ctx.chat.pop(); await h.handlers.get('MESSAGE_DELETED')!(); await h.drain();}
        if (type === 'normal' || type === 'regenerate') {h.ctx.chat.push({ mes: 'Reply.', extra: {} });}
        const index = h.ctx.chat.length - 1;
        if (type === 'continue') {h.ctx.chat[index].mes += ' Continued.'; h.ctx.chat[index].gen_finished = Date.now();}
        if (type === 'swipe') {h.ctx.chat[index] = { mes: 'New swipe.', extra: {}, swipe_id: 0 };}
        for (const event of ['MESSAGE_RECEIVED', 'GENERATION_ENDED', 'CHARACTER_MESSAGE_RENDERED']) {await h.handlers.get(event)!(index);}
        await h.drain(); assert.equal(h.requests(), count + 1, type);
        for (const event of ['MESSAGE_RECEIVED', 'GENERATION_ENDED', 'CHARACTER_MESSAGE_RENDERED']) {await h.handlers.get(event)!(index);}
        await h.drain(); assert.equal(h.requests(), count + 1, type);
    }
});

// Generate(regenerate) does not wait for an extension's in-flight save: STARTED,
// AFTER_COMMANDS, native suffix deletion, MESSAGE_DELETED, then reply notifications.
// The real before owner cancels the old updater but persistence may still own it.
// A replacement reply must receive one settlement, not lose its turn to commit-busy.
test('regeneration waits for a cancelled updater still saving the previous reply', async t => {
    for (const boundary of ['saved', 'save-failed', 'chat', 'generation', 'edit', 'cancel', 'dispose']) {
        await t.test(boundary, async t => {
            const h = runtimeHarness(equipmentExample(), '3.0', async () => true, true);
            t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
            h.message.is_user = true;
            h.ctx.chat.push({ mes: 'Old reply.', extra: {} });
            h.finish({ completion: 'complete', truncated: false, text: '', toolCalls: [{ name: 'write', arguments: '{"state":[{"op":"inc","path":["hero","health"],"delta":-1}]}' }] });
            let saving!: () => void, release!: () => void, saves = 0;
            const started = new Promise<void>(resolve => { saving = resolve; });
            const gate = new Promise<void>(resolve => { release = resolve; });
            t.after(() => release());
            h.ctx.saveChat = async () => {
                const first = saves++ === 0; saving(); await gate;
                if (first && boundary === 'save-failed') {throw new Error('save unavailable');}
            };
            const previous = h.api.update(); await started;
            assert.equal(h.requests(), 1);
            assert.equal((accepted(await h.api.inspect()).state as { hero: { health: number } }).hero.health, 79);
            h.preferences.LittleWhiteBox.state3Updater.auto = true;
            await h.handlers.get('GENERATION_STARTED')!('regenerate', {}, false);
            await h.handlers.get('GENERATION_AFTER_COMMANDS')!('regenerate', {}, false);
            h.ctx.chat.pop(); await h.handlers.get('MESSAGE_DELETED')!(h.ctx.chat.length);
            assert.equal((accepted(await h.api.inspect()).state as { hero: { health: number } }).hero.health, 80);
            h.ctx.chat.push({ mes: 'Replacement reply.', extra: {} });
            for (const event of ['MESSAGE_RECEIVED', 'CHARACTER_MESSAGE_RENDERED', 'GENERATION_ENDED']) {await h.handlers.get(event)!(1);}
            // Do not drain selection persistence before the generation completes.
            await new Promise(resolve => setImmediate(resolve));
            assert.equal(h.requests(), 1);
            if (boundary === 'chat') {
                h.ctx.chatId = 'other'; h.ctx.chat = [{ mes: 'Another chat.', extra: {} }];
                h.ctx.chatMetadata = clone(h.ctx.chatMetadata); await h.handlers.get('CHAT_CHANGED')!();
            }
            if (boundary === 'generation') {await h.handlers.get('GENERATION_STARTED')!('normal', {}, false);}
            if (boundary === 'edit') {await h.handlers.get('MESSAGE_EDITED')!(1);}
            if (boundary === 'cancel') {h.api.cancel();}
            if (boundary === 'dispose') {h.cleanup();}
            release(); await previous; await h.drain();
            if (!['saved', 'save-failed', 'edit', 'generation'].includes(boundary)) {
                assert.equal(h.requests(), 1);
                assert.equal(accepted(await h.api.inspect()).receipt, undefined);
                assert.deepEqual(h.late(), { controls: 0, macros: 0 });
                return;
            }
            assert.equal(h.requests(), 2);
            const result = accepted(await h.api.inspect());
            assert.equal((result.state as { hero: { health: number } }).hero.health, 79);
            assert.equal(result.receipt?.source, modelSource('after'));
            for (const event of ['MESSAGE_RECEIVED', 'CHARACTER_MESSAGE_RENDERED', 'GENERATION_ENDED']) {await h.handlers.get(event)!(1);}
            await h.drain(); assert.equal(h.requests(), 2);
        });
    }
});

// A2: delayed readiness coalesces signals and cancellation discards the waiting
// turn; it must not update another chat or a restored swipe (wrong state / cost).
test('A2: a waiting reply survives new generations but never crosses chat or disposal', async t => {
    for (const boundary of ['ready', 'chat', 'generation', 'edit', 'dispose']) {
        let release!: (ready: boolean) => void, waits = 0;
        const h = runtimeHarness(equipmentExample(), '3.0', () => { waits++; return new Promise(resolve => { release = resolve; }); });
        t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
        h.preferences.LittleWhiteBox.state3Updater.auto = true;
        await h.handlers.get('GENERATION_STARTED')!('normal', {}, false);
        h.ctx.chat.push({ mes: 'New reply.', extra: {} }); const index = h.ctx.chat.length - 1;
        for (let repeat = 0; repeat < 3; repeat++) {
            for (const event of ['MESSAGE_RECEIVED', 'CHARACTER_MESSAGE_RENDERED', 'GENERATION_ENDED']) {await h.handlers.get(event)!(index);}
        }
        assert.equal(waits, 1); assert.equal(h.requests(), 0);
        if (boundary === 'chat') {h.ctx.chatId = 'other'; await h.handlers.get('CHAT_CHANGED')!();}
        if (boundary === 'generation') {await h.handlers.get('GENERATION_STARTED')!('continue', {}, false);}
        if (boundary === 'edit') {await h.handlers.get('MESSAGE_EDITED')!(index);}
        if (boundary === 'dispose') {h.cleanup();}
        release(true);
        h.finish({ completion: 'complete', truncated: false, text: '', toolCalls: [{ name: 'write', arguments: '{"state":[],"noChangeReason":"No injury or equipment change."}' }] });
        await h.drain(); assert.equal(h.requests(), ['ready', 'edit', 'generation'].includes(boundary) ? 1 : 0);
    }
});

// R9: selecting 3.0 does not enroll ordinary cards. Opening/rendering/generating
// must neither fail nor request updates; missing rules on an enabled chat still fail
// visibly without touching its progress (broken chat / unexpected API cost / hidden data loss).
test('R9: ordinary cards stay inactive; explicit enable reports missing rules and enabled rule loss remains an error', async t => {
    const h = runtimeHarness(null); t.after(() => h.cleanup()); await h.drain();
    const ordinary = clone(h.ctx.chatMetadata);
    h.preferences.LittleWhiteBox.state3Updater.auto = true;
    for (let repeat = 0; repeat < 2; repeat++) {
        for (const event of ['CHAT_CHANGED', 'CHARACTER_MESSAGE_RENDERED', 'MESSAGE_EDITED', 'CHAT_CREATED']) {await h.handlers.get(event)!(0);}
        await h.handlers.get('GENERATION_STARTED')!('normal', {}, false);
        h.ctx.chat.push({ mes: 'Ordinary reply.', extra: {} });
        await h.handlers.get('MESSAGE_RECEIVED')!(h.ctx.chat.length - 1);
        await h.handlers.get('GENERATION_ENDED')!(); await h.drain();
        assert.equal(h.controls(), false); assert.equal(h.requests(), 0);
        assert.deepEqual(h.ctx.chatMetadata, ordinary);
    }
    const missing = await h.api.enable();
    assert.equal(missing.ok, false);
    assert.equal(missing.diagnostics[0].code, 'definition-missing');
    assert.equal(h.controls(), false); assert.deepEqual(h.ctx.chatMetadata, ordinary);

    const extensions = h.ctx.characters[0].data!.extensions!, rules = JSON.stringify(equipmentExample());
    extensions[CARD_EXTENSION] = rules;
    accepted(await h.api.enable()); assert.equal(h.controls(), true);
    const progress = clone(h.ctx.chatMetadata);
    delete extensions[CARD_EXTENSION];
    assert.throws(() => h.handlers.get('CHARACTER_MESSAGE_RENDERED')!(0), { code: 'definition-missing' });
    extensions[CARD_EXTENSION] = '{broken';
    assert.throws(() => h.handlers.get('CHARACTER_MESSAGE_RENDERED')!(0));
    assert.deepEqual(h.ctx.chatMetadata, progress);
    extensions[CARD_EXTENSION] = rules;
    await h.handlers.get('CHARACTER_MESSAGE_RENDERED')!(0); assert.equal(h.controls(), true);
    delete extensions[CARD_EXTENSION]; h.ctx.chatId = 'ordinary'; h.ctx.chatMetadata = ordinary;
    await h.handlers.get('CHAT_CHANGED')!(); await h.drain();
    assert.equal(h.controls(), false); assert.equal(h.requests(), 0);
});

// Failure to start the calculation worker cannot verify a rejection or
// justify modifying card rules. A replay must not spend a second request.
test('a worker failure wrapped by calculate leaves replay and draft verification incomplete', async t => {
    const card = equipmentExample();
    card.definition.extensions = { scripts: { calculate: { enabled: true, title: 'Calculate', description: 'Calculate' } } };
    card.scripts = { calculate: '() => []' };
    const h = runtimeHarness(card);
    const original = globalThis.Worker;
    t.after(() => {globalThis.Worker = original; h.cleanup();});
    await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'Injured.' });
    h.answers.push(takeDamage(1));
    globalThis.Worker = class { constructor() {throw new Error('Worker unavailable');} } as unknown as typeof Worker;
    const result = await h.api.update();
    assert.equal(result.diagnostics[0].code, 'extension-calculation');
    assert.equal(h.api.updateStatus().retryIndex, 1);
    const [{ id }] = h.api.listFailures();
    const root = 'card/';
    const draft = { root, avatar: h.ctx.characters[0].avatar, name: 'Test', files: projectVariableFiles(root, card) };
    for (const report of [await h.api.replayFailure(id), await h.api.verifyFailure(id, draft)]) {
        assert.equal(report.status, 'incomplete');
        assert.equal((report.diagnostics[0].cause as { code: string }).code, 'function_startup_failed');
    }
    assert.equal(h.api.updateStatus().retryIndex, 1);
    assert.equal(h.requests(), 1);
});

// A free calculation retry must keep the paid input history and replace only
// the calculation verdict. Losing a draft makes the author's repair unverifiable.
test('a worker retry retains all paid drafts when the final action is refused', async t => {
    const card = equipmentExample();
    card.definition.functions.allowed = { description: 'Closed', reads: [] };
    card.functions.allowed = '(_, {deny}) => deny("closed", "Closed")';
    card.definition.actions[0].requires = { call: 'allowed', args: [] };
    const h = runtimeHarness(card), original = globalThis.Worker;
    t.after(() => {globalThis.Worker = original; h.cleanup();});
    await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'Unequip.' });
    for (const params of [{ bad: true }, {}]) {
        h.answers.push({ completion: 'complete', toolCalls: [{ name: 'write',
            arguments: JSON.stringify({ state: [{ action: 'unequip', params }] }) }] });
    }
    globalThis.Worker = class { constructor() {throw new Error('Worker unavailable');} } as unknown as typeof Worker;
    assert.equal((await h.api.update()).ok, false);
    const [old] = h.api.listFailures();
    assert.equal(h.api.updateStatus().retryIndex, 1);
    globalThis.Worker = original;
    const retry = await h.api.update({ localOnly: true });
    assert.equal(retry.diagnostics[0].code, 'action-precondition');
    const [scene] = h.api.listFailures();
    assert.throws(() => h.api.getFailure(old.id), { code: 'failure-expired' });
    assert.deepEqual(scene.attempts.map(item => [item.request, item.point]), [[1, 'input'], [2, 'settlement']]);
    for (const attempt of [0, 1]) {assert.equal((await h.api.replayFailure(scene.id, { attempt })).status, 'reproduced');}
    const timeline = h.rendered()!.timelines.get(1)!;
    assert.equal(timeline.steps.filter(step => step.submission).length, 2);
    assert.equal(timeline.steps.filter(step => step.phase === 'sent').length, 2);
    assert.equal(h.requests(), 2);
});

// A gameplay refusal after local recovery is a valid answer for prose.
// Charging for a third write or stopping the player here loses the paid turn.
test('a before retry records the original refusal and resumes prose without another request', async t => {
    const card = handoffCard();
    card.definition.functions.allowed = { description: 'Closed', reads: [] };
    card.functions.allowed = '(_, {deny}) => deny("closed", "Closed")';
    card.definition.actions[0].requires = { call: 'allowed', args: [] };
    const h = runtimeHarness(card, '3.0', async () => true, true), original = globalThis.Worker;
    t.after(() => {globalThis.Worker = original; h.cleanup();});
    await h.drain(); accepted(await h.api.enable());
    const state = accepted(await h.api.inspect()).state;
    h.ctx.chat.push({ mes: 'Unequip.', is_user: true });
    for (const action of ['equip', 'unequip']) {
        h.answers.push({ completion: 'complete', toolCalls: [{ name: 'write',
            arguments: JSON.stringify({ state: [{ action, params: {} }] }) }] });
    }
    globalThis.Worker = class { constructor() {throw new Error('Worker unavailable');} } as unknown as typeof Worker;
    assert.equal((await h.api.recomputeBefore(1))!.ok, false);
    assert.equal(h.api.updateStatus().retryIndex, 1);
    assert.deepEqual(h.resumed, []);
    globalThis.Worker = original;
    const retry = accepted((await h.api.recomputeBefore(1, { localOnly: true }))!);
    assert.equal(retry.receipt?.beforeUpdate?.outcome, 'rejected');
    const condition = retry.receipt!.beforeUpdate!.diagnostics[0].condition;
    assert.ok(condition?.kind === 'function' && condition.denial?.code === 'closed');
    assert.deepEqual(retry.state, state);
    assert.deepEqual(h.resumed, [1]);
    const [scene] = h.api.listFailures();
    assert.equal(scene.rejected, true);
    assert.deepEqual(scene.attempts.map(item => item.request), [1, 2]);
    for (const attempt of [0, 1]) {assert.equal((await h.api.replayFailure(scene.id, { attempt })).status, 'reproduced');}
    assert.equal(h.requests(), 2);
});

// R6/R7: delay worker delivery, not the rule or settlement implementation.
function workerGate() {
    let hold = false, announce!: () => void;
    const started = new Promise<void>(resolve => { announce = resolve; });
    const held: (() => void)[] = [];
    class ControlledWorker {
        onmessage?: (event: { data: { type?: string; value?: unknown; error?: ReturnType<typeof diagnostic> } }) => void;
        stopped = false;
        constructor() { queueMicrotask(() => this.onmessage?.({ data: { type: 'ready' } })); }
        terminate() { this.stopped = true; }
        postMessage(request: Parameters<typeof runFunctionInVm>[0]) {
            const delaying = hold; hold = false;
            void runFunctionInVm(request).then(value => {
                const finish = () => { if (!this.stopped) {this.onmessage?.({ data: { value } });} };
                if (delaying) { held.push(finish); announce(); } else {finish();}
            }).catch(error => this.onmessage?.({ data: { error: diagnostic(error) } }));
        }
    }
    return { Worker: ControlledWorker as unknown as typeof Worker, hold: () => { hold = true; }, started, release: () => held.splice(0).forEach(finish => finish()) };
}

function doorBundle(): Bundle {
    const bundle = equipmentExample();
    bundle.definition = { ...bundle.definition, schema: {}, initial: { key: false, door: false },
        access: ['key', 'door'].map(key => ({ path: [key], direct: true, description: key })),
        rules: [], actions: [], triggers: [], views: {},
        functions: { valid: { reads: [['key'], ['door']], description: '钥匙与门' } },
        constraints: [{ id: 'door-key', description: '开门必须持有钥匙', test: { call: 'valid', args: [] } }] };
    bundle.functions = { valid: '(_, {get}) => !get(["door"]) || get(["key"])' };
    return bundle;
}

test('manual local retries keep the paid reply, its edit marker and ownership of a late generation end', async t => {
    const previousWorker = globalThis.Worker;
    t.after(() => { globalThis.Worker = previousWorker; });
    for (const edited of [false, true]) {
        const gate = workerGate();
        globalThis.Worker = gate.Worker;
        const h = runtimeHarness(doorBundle());
        t.after(() => h.cleanup());
        await h.drain();
        accepted(await h.api.enable());
        h.preferences.LittleWhiteBox.state3Updater.auto = true;
        const emit = (name: string, ...args: unknown[]) => h.handlers.get(name)!(...args);
        await emit('GENERATION_STARTED', 'normal', {}, false);
        const message = { mes: 'I took the key.', extra: {} };
        h.ctx.chat.push(message);
        const answer = { completion: 'complete', toolCalls: [{ name: 'write',
            arguments: JSON.stringify({ state: [{ op: 'set', path: ['key'], value: true }] }) }] };
        h.answers.push(answer, answer);
        globalThis.Worker = class { constructor() { throw new Error('Worker unavailable'); } } as unknown as typeof Worker;
        for (let attempt = 0; attempt < 2; attempt++) {
            assert.equal((await h.api.update()).ok, false);
            assert.equal(h.api.updateStatus().retryIndex, 1);
        }
        if (edited) {
            message.mes = 'I left the key behind.';
            await emit('MESSAGE_EDITED', 1);
        }
        globalThis.Worker = gate.Worker;
        const result = accepted(await h.api.update({ localOnly: true }));
        assert.deepEqual(result.state, { key: true, door: false });
        const commits = h.emitted.length;
        await emit('GENERATION_ENDED', 1);
        await h.drain();
        assert.equal(h.requests(), 1);
        assert.equal(h.emitted.length, commits);
        const timeline = h.rendered()!.timelines.get(1)!;
        assert.equal(timeline.requests, 1);
        assert.equal(timeline.edited, edited);
        message.mes = 'I took the key.';
        await emit('MESSAGE_EDITED', 1);
        assert.equal(h.rendered()!.timelines.get(1)!.edited, false);
    }
});

// R6: an older recovery must never replace a later successful repair or announce stale state.
// Cost: false failure feedback and stale state sent to other interfaces.
test('R6: late recovery diagnostics cannot overwrite a successful repair', async t => {
    const gate = workerGate(), previousWorker = globalThis.Worker;
    globalThis.Worker = gate.Worker; t.after(() => { globalThis.Worker = previousWorker; });
    const h = runtimeHarness(doorBundle()); await h.drain(); accepted(await h.api.enable());
    accepted(await h.api.apply([{ op: 'set', path: ['key'], value: true }]));
    h.ctx.chat.push({ mes: 'door opens', swipe_id: 0, swipes: ['door opens'], swipe_info: [{ extra: {} }], extra: {} });
    accepted(await h.api.apply([{ op: 'set', path: ['door'], value: true }]));
    gate.hold(); h.message.swipe_id = 1;
    await h.handlers.get('MESSAGE_SWIPED')!(0); await gate.started;
    const repaired = accepted(await h.api.apply([{ op: 'set', path: ['key'], value: true }]));
    const events = h.emitted.length;
    gate.release(); await h.drain();
    assert.equal(h.api.lastResult(), repaired);
    assert.deepEqual(accepted(await h.api.inspect()).state, { key: true, door: true });
    assert.equal(h.emitted.length, events);
    h.cleanup();
});

// R7: disabling the feature stops uncommitted work and all late UI effects, not an already published save.
// Cost: state changes after shutdown, resurrected controls, or loss of a successful result.
test('R7: disposed model updates and staged calls cannot publish or resurrect controls', async t => {
    const h = runtimeHarness(); await h.drain(); accepted(await h.api.enable());
    const before = accepted(await h.api.inspect()).state;
    const updating = h.api.update(); await h.started; h.cleanup();
    h.finish({ completion: 'complete', truncated: false, text: '', toolCalls: [{ name: 'write', arguments: '{"state":[],"noChangeReason":"No injury or equipment change."}' }] });
    assert.equal((await updating).ok, false); await h.drain();
    assert.deepEqual(accepted(await h.api.inspect()).state, before);
    assert.deepEqual(h.late(), { controls: 0, macros: 0 });
    const previousWorker = globalThis.Worker; t.after(() => { globalThis.Worker = previousWorker; });
    for (const entry of ['apply', 'stage'] as const) {
        const gate = workerGate(); globalThis.Worker = gate.Worker;
        const active = runtimeHarness(doorBundle()); await active.drain(); accepted(await active.api.enable());
        gate.hold();
        const input = [{ op: 'set', path: ['key'], value: true }];
        const run = entry === 'apply' ? active.api.apply(input) : (await active.api.stage()).run(input, { preview: false, signal: new AbortController().signal });
        await gate.started; active.cleanup();
        assert.equal((await run).ok, false); gate.release(); await active.drain();
        assert.deepEqual(accepted(await active.api.inspect()).state, { key: false, door: false });
        assert.deepEqual(active.late(), { controls: 0, macros: 0 });
    }
});

test('R7: shutdown during persistence leaves the published result saved without late feedback', async () => {
    const h = runtimeHarness(); await h.drain(); accepted(await h.api.enable());
    let started!: () => void, release!: () => void;
    const saving = new Promise<void>(resolve => { started = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
    h.ctx.saveChat = async () => { started(); await gate; };
    const updating = h.api.apply([{ op: 'set', path: ['hero', 'health'], value: 20 }]);
    await saving; h.cleanup(); release();
    const result = accepted(await updating); await h.drain();
    assert.equal(result.saved, true);
    assert.deepEqual(accepted(await h.api.inspect()).state, result.state);
    assert.deepEqual(h.late(), { controls: 0, macros: 0 });
});

// A flaky save must not re-buy the model reply or apply the delta twice. Cancelling
// stops automatic saves but preserves the published result for a manual save.
test('updater retries persistence alone, including after rollback, with cancel and exhaustion', async () => {
    for (const mode of ['recover', 'cancel', 'exhaust', 'rollback', 'card'] as const) {
        const h = runtimeHarness(); await h.drain();
        try {
            const initial = accepted(await h.api.enable()).state as { hero: { health: number } };
            if (mode === 'rollback' || mode === 'card') {
                // The same value from a prior AI settlement must be rewound; a standalone card edit is input.
                accepted(await h.api.apply([{ op: 'set', path: ['hero', 'health'], value: 20 }],
                    mode === 'rollback' ? { source: modelSource('after') } : {}));
                assert.equal(h.rollbackTargets(0).length, mode === 'rollback' ? 1 : 0);
            }
            let saves = 0;
            h.ctx.saveChat = async () => {
                saves++;
                if (mode === 'cancel') {h.api.cancel();}
                if (mode === 'exhaust' || saves === 1) {throw new Error('offline');}
            };
            h.finish({ completion: 'complete', toolCalls: [{ name: 'write', arguments: '{"state":[{"op":"inc","path":["hero","health"],"delta":-1}]}' }] });
            const result = accepted(await h.api.update());
            assert.equal(h.requests(), 1);
            assert.equal(result.saved, mode === 'recover' || mode === 'rollback' || mode === 'card', mode);
            assert.equal(saves, { recover: 2, cancel: 1, exhaust: 4, rollback: 3, card: 2 }[mode], mode);
            assert.equal((result.state as typeof initial).hero.health, (mode === 'card' ? 20 : initial.hero.health) - 1);
            if (!result.saved) {
                h.ctx.saveChat = async () => { saves++; };
                await h.api.retrySave();
                assert.equal(accepted(h.api.lastResult()!).saved, true);
                assert.equal(h.requests(), 1);
            }
        } finally {h.cleanup();}
    }
});

// B9: retrying a before-result save may resume only the same current turn.
// Cost: an old chat silently starts a paid generation in a different chat.
test('B9: a late save retry never resumes another chat or replaces its result', async () => {
    for (const switchChat of [false, true]) {
        const bundle = equipmentExample(); bundle.definition.updates = ['before'];
        const h = runtimeHarness(bundle); await h.drain(); accepted(await h.api.enable());
        h.message.is_user = true;
        h.ctx.chat.push({ mes: 'An existing reply.', extra: {} });
        h.ctx.saveChat = async () => { throw new Error('save unavailable'); };
        const result = accepted(await h.api.apply([], { index: 0, source: modelSource('before'), stage: 'before',
            beforeUpdate: { inputDigest: digest(h.message.mes), outcome: 'applied', diagnostics: [] } }));
        assert.equal(result.saved, false);
        // A preview in between must not hide the pending save from lastResult().
        accepted(await h.api.preview([]));
        assert.equal(h.api.lastResult(), result);
        let started!: () => void, release!: () => void;
        const saving = new Promise<void>(resolve => { started = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
        h.ctx.saveChat = async () => { started(); await gate; };
        const retrying = h.api.retrySave(); await saving;
        let current: ReturnType<State3Api['lastResult']> = result;
        if (switchChat) {
            h.ctx.chat = [{ mes: 'another chat', extra: {} }]; h.ctx.chatMetadata = clone(h.ctx.chatMetadata); h.ctx.chatId = 'another';
            await h.handlers.get('CHAT_CHANGED')!(); await h.drain();
            current = h.api.lastResult();
        }
        release(); await retrying; await h.drain();
        assert.deepEqual(h.resumed, switchChat ? [] : [0]);
        if (switchChat) {assert.equal(h.api.lastResult(), current);}
        else {assert.equal(accepted(h.api.lastResult()!).saved, true);}
        h.cleanup();
    }
});

// R8: turning automatic updates off is not a cancel command; selecting 3.0 must agree with the visible mode selector.
// Cost: a silently cancelled request or a UI that controls a different engine from the one displayed.
test('R8: enable synchronizes mode and disabling auto does not cancel an already requested update', async () => {
    const h = runtimeHarness(equipmentExample(), '2.0'); await h.drain(); accepted(await h.api.enable());
    assert.equal(h.selector.value, h.preferences.LittleWhiteBox.variablesMode);
    const updating = h.api.update(); await h.started;
    h.api.saveSettings({ auto: false });
    h.finish({ completion: 'complete', truncated: false, text: '', toolCalls: [{ name: 'write', arguments: '{"state":[{"op":"set","path":["hero","health"],"value":20}]}' }] });
    const result = accepted(await updating); await h.drain();
    assert.equal(result.committed, true); assert.equal(h.api.settings().auto, false);
    assert.deepEqual(accepted(await h.api.inspect()).state, result.state);
    h.cleanup();
});

// Manual edits must survive the first paid request without becoming a model result.
// A write during that request would invalidate its input and waste the request.
test('panel edit is the first settlement input, locked in flight, visible after reload and reversible', async t => {
    const h = runtimeHarness(); t.after(() => h.cleanup()); await h.drain();
    accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'Take damage', extra: {} });
    const panel = panelOwner()!, health = ['hero', 'health'];
    const edit = (value: number) => panel.edit([{ path: health, value }]);
    const hp = () => (readVariables(h.ctx.chatMetadata.variables as Record<string, unknown>).hero as JsonObject).health;
    const initial = hp();
    await edit(50);
    assert.equal(hp(), 50);
    const result = () => accepted(h.rendered()!.results.find(item => item.index === 1)!.result);
    assert.ok(isPanelReceipt(result().receipt!));
    const pending = h.api.update(); await h.started;
    assert.equal(panel.busy(), true);
    assert.equal((h.requestStates.at(-1)!.hero as JsonObject).health, 50);
    assert.throws(() => edit(900), { code: 'commit-busy' });
    assert.equal(hp(), 50);
    h.finish({ completion: 'complete', toolCalls: [{ name: 'write', arguments: JSON.stringify({ state: [{ op: 'inc', path: health, delta: -10 }] }) }] });
    accepted(await pending); await h.drain();
    assert.equal(panel.busy(), false); assert.equal(hp(), 40);
    assert.equal(h.requests(), 1);
    await edit(70);
    assert.equal(hp(), 70);
    h.ctx.chat = JSON.parse(JSON.stringify(h.ctx.chat)); h.ctx.chatMetadata = JSON.parse(JSON.stringify(h.ctx.chatMetadata));
    await h.handlers.get('CHAT_CHANGED')!(); await h.drain();
    assert.deepEqual(result().breakdown!.map(isPanelReceipt), [true, false, true]);
    assert.equal(result().receipt?.source, modelSource('after'));
    accepted(await h.api.undo({ index: 1 })); assert.equal(hp(), 40);
    assert.deepEqual(result().breakdown!.map(isPanelReceipt), [true, false]);
    accepted(await h.api.undo({ index: 1, all: true })); assert.equal(hp(), initial);
    assert.equal(result().rolledBack, true);
    assert.equal(result().receipt, undefined);
    const restored = result().changes.find(change => equal(change.path, health));
    assert.deepEqual([restored?.before, restored?.after], [40, initial]);
});

// A player turn must retain its own pre-edit when the before result is handed off to prose.
test('before settlement keeps the player edit, and undoing a later panel edit restores the settled result', async t => {
    const card = equipmentExample(); card.definition.updates = ['before'];
    const h = runtimeHarness(card, '3.0', async () => true, true);
    t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ is_user: true, mes: 'move', extra: {} });
    const panel = panelOwner()!, path = ['hero', 'health'];
    await panel.edit([{ path, value: 35 }]);
    const running = h.api.recomputeBefore(1); await h.started;
    assert.equal((h.requestStates.at(-1)!.hero as JsonObject).health, 35);
    h.finish({ completion: 'complete', toolCalls: [{ name: 'write', arguments: JSON.stringify({ state: [{ op: 'inc', path, delta: -1 }] }) }] });
    accepted((await running)!); await h.drain();
    const floor = () => accepted(h.rendered()!.results.find(item => item.index === 1)!.result);
    assert.deepEqual(floor().breakdown!.map(isPanelReceipt), [true, false]);
    await panel.edit([{ path, value: 41 }]);
    const undone = accepted(await h.api.undo({ index: 1 }));
    assert.equal(((undone.state as JsonObject).hero as JsonObject).health, 34);
    assert.equal(floor().receipt?.beforeUpdate?.outcome, 'applied');
    assert.deepEqual(floor().breakdown!.map(isPanelReceipt), [true, false]);
    const cleared = accepted(await h.api.undoBefore(1));
    assert.equal(cleared.receipt?.beforeUpdate?.outcome, 'undone');
    assert.equal(cleared.receipt?.delta, null);
    const restored = floor().changes.find(change => equal(change.path, path));
    assert.deepEqual([restored?.before, restored?.after], [34, 80]);
    assert.equal(h.requests(), 1); assert.deepEqual(h.resumed, [1]);
});

const healthPath = ['hero', 'health'];
const takeDamage = (amount: number, findings?: string) => ({ completion: 'complete', toolCalls: [{ name: 'write',
    arguments: JSON.stringify({ findings, state: [{ op: 'inc', path: healthPath, delta: -amount }] }) }] });
const currentHealth = (h: ReturnType<typeof runtimeHarness>) =>
    (readVariables(h.ctx.chatMetadata.variables as JsonObject).hero as JsonObject).health;
async function reloadProgress(h: ReturnType<typeof runtimeHarness>) {
    h.ctx.chat = JSON.parse(JSON.stringify(h.ctx.chat)); h.ctx.chatMetadata = JSON.parse(JSON.stringify(h.ctx.chatMetadata));
    await h.handlers.get('CHAT_CHANGED')!(); await h.drain();
}

async function selectSwipe(h: ReturnType<typeof runtimeHarness>, floor: number, swipe: number) {
    const message = h.ctx.chat[floor];
    message.swipe_id = swipe; message.mes = message.swipes![swipe]; message.extra = clone(message.swipe_info![swipe]!.extra!);
    await h.handlers.get('MESSAGE_SWIPED')!(floor); await h.drain();
}

// A single undo never discards another version or later progress, even when only
// an unselected branch holds receipts (silent loss after a save and reload).
test('single undo preserves sibling receipts across reload and selection', async t => {
    const h = runtimeHarness(); t.after(() => h.cleanup());
    await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'A', extra: {}, swipe_id: 0, swipes: ['A', 'B'], swipe_info: [{ extra: {} }, { extra: {} }] });
    const set = (value: number) => h.api.apply([{ op: 'set', path: healthPath, value }]);
    accepted(await set(47));
    const staleUndo = h.rendered()!.results.find(item => item.index === 1)!.undoFloor!;
    const sibling = clone(h.ctx.chat[1].swipe_info![0]);
    await selectSwipe(h, 1, 1);
    accepted(await set(63)); accepted(await set(19));
    await assert.rejects(async () => staleUndo(), { code: 'stale-target' });
    accepted(await h.api.undo({ index: 1 }));
    await reloadProgress(h);
    assert.equal(currentHealth(h), 63);
    assert.deepEqual(h.ctx.chat[1].swipe_info![0], sibling);
    await selectSwipe(h, 1, 0); assert.equal(currentHealth(h), 47);
    await selectSwipe(h, 1, 1); assert.equal(currentHealth(h), 63);
});

test('a later receipt blocks single undo through the API even on a hidden swipe', async t => {
    const h = runtimeHarness(); t.after(() => h.cleanup());
    await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ is_user: true, mes: 'move', extra: {} });
    await panelOwner()!.edit([{ path: healthPath, value: 62 }]);
    const manual = h.rendered()!.results.find(item => item.index === 1)!;
    assert.equal(manual.result.breakdown?.length, 1);
    assert.equal(manual.undoFloor, undefined);
    h.ctx.chat.push({ mes: 'A', extra: {}, swipe_id: 0, swipes: ['A', 'B'], swipe_info: [{ extra: {} }, { extra: {} }] });
    h.answers.push(takeDamage(4)); accepted(await h.api.update());
    for (const swipe of [0, 1]) {
        if (swipe) {await selectSwipe(h, 2, swipe);}
        const saved = () => JSON.stringify([h.ctx.chat, h.ctx.chatMetadata, h.saves()]);
        const before = saved();
        const rejected = await h.api.undo({ index: 1 });
        assert.equal(rejected.ok, false);
        assert.equal(rejected.diagnostics[0].code, 'stale-target');
        assert.equal(saved(), before);
        await reloadProgress(h); assert.equal(currentHealth(h), swipe ? 62 : 58);
    }
    await selectSwipe(h, 2, 0); assert.equal(currentHealth(h), 58);
});

test('older results follow the selected swipe after a manual edit, another settlement and reload', async t => {
    const h = runtimeHarness(); t.after(() => h.cleanup());
    await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'A', extra: {}, swipe_id: 0, swipes: ['A', 'B', 'C'], swipe_info: [{ extra: {} }, { extra: {} }, { extra: {} }] });
    h.answers.push(takeDamage(1)); accepted(await h.api.update());
    await panelOwner()!.edit([{ path: healthPath, value: 40 }]);
    await selectSwipe(h, 1, 1);
    await panelOwner()!.edit([{ path: healthPath, value: 60 }]);
    await selectSwipe(h, 1, 0);
    h.ctx.chat.push({ mes: 'next', extra: {} });
    h.answers.push(takeDamage(1)); accepted(await h.api.update()); await h.drain();

    const check = (edits: boolean[], health: number) => {
        const { history, results, timelines } = h.rendered()!;
        assert.equal(timelines.has(1), false);
        assert.equal(history.stage(0), undefined);
        assert.equal(history.stage(1), 'after');
        const before = [currentHealth(h), h.saves(), h.requests()];
        const result = accepted(history.result(1, results.find(item => item.index === 1)?.result)!);
        assert.deepEqual(result.breakdown!.map(isPanelReceipt), edits);
        assert.equal(result.changes.find(change => equal(change.path, healthPath))?.after, health);
        assert.deepEqual([currentHealth(h), h.saves(), h.requests()], before);
    };
    check([false, true], 40);
    await reloadProgress(h);
    const initialPage = h.rendered();
    await h.handlers.get('MORE_MESSAGES_LOADED')!();
    assert.notEqual(h.rendered(), initialPage);
    check([false, true], 40);
    await selectSwipe(h, 1, 1);
    check([true], 60);
    await selectSwipe(h, 1, 2);
    assert.equal(h.rendered()!.history.stage(1), undefined);
    assert.equal(h.rendered()!.history.result(1), undefined);
    await selectSwipe(h, 1, 0);
    check([false, true], 40);
});

test('a manual save stays retryable across a model failure and a turn awaiting host save', async t => {
    const card = equipmentExample(); card.definition.updates = ['before', 'after'];
    for (const item of [...card.definition.actions, ...card.definition.access.filter(entry => entry.direct)]) {
        item.stages = ['before', 'after'];
    }
    const h = runtimeHarness(card, '3.0', async () => true, true); t.after(() => h.cleanup());
    await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'first', extra: {} });
    h.answers.push(takeDamage(1)); accepted(await h.api.update());
    let attempts = 0;
    h.ctx.saveChat = async () => {if (++attempts === 1) {throw new Error('offline');}};
    const edit = await panelOwner()!.edit([{ path: healthPath, value: 40 }]);
    assert.equal(edit.saved, false);
    h.ctx.chat.push({ mes: 'next', extra: {} });
    h.answers.push({ get toolCalls() {throw Object.assign(new Error('quota'), { status: 403 });} });
    assert.equal((await h.api.update()).ok, false); await h.drain();
    const previous = () => accepted(h.rendered()!.history.result(1)!);
    const pending = previous();
    assert.equal(pending.saved, false);
    assert.deepEqual(pending.breakdown!.map(isPanelReceipt), [false, true]);
    h.ctx.chat.push({ mes: 'move', is_user: true, extra: {} });
    h.answers.push(takeDamage(1));
    assert.equal(accepted((await h.api.recomputeBefore(3))!).saved, undefined);
    assert.equal(previous().saved, false);
    assert.equal(attempts, 1);
    await h.api.retrySave();
    assert.equal(previous().saved, true);
    assert.deepEqual(previous().breakdown, pending.breakdown);
    assert.equal(attempts, 2); assert.equal(h.requests(), 3); assert.equal(currentHealth(h), 39);
});

// An approved correction belongs to one reply. Cancellation, stale proposals and undo
// must never rewind the settled reply or erase the player's other branch.
test('review uses current progress and preserves manual edits and siblings across reload and undo', async t => {
    const h = runtimeHarness(); t.after(() => h.cleanup());
    await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'A', extra: {}, swipe_id: 0, swipes: ['A', 'B'], swipe_info: [{ extra: {} }, { extra: {} }] });
    const select = (index: number) => selectSwipe(h, 1, index);
    const review = (confirm: (preview: Success) => Promise<boolean>) =>
        h.rendered()!.results.find(row => row.index === 1)!.review!({request:'HP', confirm}, new AbortController().signal);
    h.answers.push(takeDamage(2), takeDamage(5));
    accepted(await h.api.update());
    await select(1); accepted(await h.api.update());
    await panelOwner()!.edit([{ path: healthPath, value: 70 }]);
    await reloadProgress(h);
    const before = h.saves();
    h.answers.push(...[4, 3, 1, 6].map(amount => takeDamage(amount, `The recorded damage is short by ${amount} HP.`)));
    const cancelled = await review(async candidate => {
        assert.equal(currentHealth(h), 70);
        assert.equal(candidate.changes.find(change => equal(change.path, healthPath))?.after, 66);
        return false;
    });
    assert.ok(cancelled.ok && !cancelled.committed);
    assert.equal(h.saves(), before);
    accepted(await review(async () => true));
    assert.equal(h.saves(), before + 1);
    assert.equal(currentHealth(h), 67);
    await reloadProgress(h);
    accepted(await review(async () => true));
    assert.equal(currentHealth(h), 66);
    const tail = () => accepted(h.rendered()!.results.find(item => item.index === 1)!.result).breakdown!;
    assert.equal(tail().length, 4);
    await reloadProgress(h);
    accepted(await h.api.undo({ index: 1 }));
    assert.equal(currentHealth(h), 67);
    await select(0); assert.equal(currentHealth(h), 78);
    await select(1); assert.equal(currentHealth(h), 67);
    accepted(await h.api.undo({ index: 1 }));
    assert.equal(currentHealth(h), 70);
    assert.ok(isPanelReceipt(tail().at(-1)!));
    const stale = await review(async () => {await select(0); return true;});
    assert.equal(stale.ok, false);
    assert.equal(currentHealth(h), 78);
    await select(1); assert.equal(currentHealth(h), 70);
});

// An empty following message must not force a whole-floor undo. Once that
// message owns progress, an old undo action must not take it away.
test('undo review follows actual receipts across an unsettled message, reload and later edits', async t => {
    const card = equipmentExample();
    card.definition.updates = ['before', 'after'];
    for (const item of [...card.definition.actions, ...card.definition.access.filter(entry => entry.direct)]) {
        item.stages = ['before', 'after'];
    }
    const h = runtimeHarness(card);
    const previous = globalThis.document, confirm = globalThis.confirm;
    const { document } = parseHTML('<html><body></body></html>');
    globalThis.document = document; globalThis.confirm = () => true;
    const view = createResultDialog(h.api, () => true);
    const dialog = document.querySelector('dialog')!;
    dialog.showModal = () => {dialog.open = true;};
    t.after(() => {view.dispose(); globalThis.document = previous; globalThis.confirm = confirm; h.cleanup();});
    await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'reply', extra: {} });
    h.answers.push(takeDamage(1), takeDamage(2, 'Missed damage.'), takeDamage(3, 'Second wound.'));
    accepted(await h.api.update());
    const reply = () => h.rendered()!.results.find(row => row.index === 1)!;
    const correct = () => reply().review!({ request: '', confirm: async () => true }, new AbortController().signal);
    accepted(await correct());
    h.ctx.chat.push({ mes: 'next', is_user: true, extra: {} });
    await reloadProgress(h);
    accepted(await correct());
    await reloadProgress(h);
    view.sync(h.rendered()!.results, 1, h.api.updateStatus(), 2, card.definition);
    view.open(1);
    const undo = [...dialog.querySelectorAll('button')].find(button => button.textContent === COPY.undoReview);
    assert.ok(undo);
    undo.click();
    await new Promise(resolve => setImmediate(resolve));
    await reloadProgress(h);
    assert.equal(currentHealth(h), 77);
    const staleUndo = reply().undoReview!;
    assert.ok(staleUndo);
    await panelOwner()!.edit([{ path: healthPath, value: 40 }]);
    assert.equal(reply().undoReview, undefined);
    await assert.rejects(async () => staleUndo(), { code: 'stale-target' });
    await reloadProgress(h);
    assert.equal(currentHealth(h), 40);
    assert.equal(h.requests(), 3);
});

// Reapplying later progress can conflict with the corrected swipe. Hiding the
// conflict would present a broken save as a successful correction.
test('a historical correction retains restoration diagnostics alongside the selected receipts', async t => {
    const h = runtimeHarness(); t.after(() => h.cleanup());
    await h.drain(); accepted(await h.api.enable());
    h.ctx.chat.push({ mes: 'A', extra: {}, swipe_id: 0, swipes: ['A', 'B'], swipe_info: [{ extra: {} }, { extra: {} }] });
    h.answers.push(takeDamage(1), { completion: 'complete', toolCalls: [{ name:'write', arguments:JSON.stringify({
        findings:'Missing unequip.', state:[{action:'unequip',params:{}}],
    }) }] }, takeDamage(1), takeDamage(-11));
    accepted(await h.api.update());
    accepted(await h.rendered()!.results.find(row => row.index === 1)!.review!({request:'',confirm:async () => true}, new AbortController().signal));
    await selectSwipe(h, 1, 1);
    accepted(await h.api.update());
    h.ctx.chat.push({ mes: 'heal', extra: {} });
    accepted(await h.api.update());
    await reloadProgress(h);
    await selectSwipe(h, 1, 0);
    const { history, results } = h.rendered()!;
    const result = accepted(history.result(1, results.find(row => row.index === 1)?.result)!);
    assert.equal(result.restoration?.[0].rule, 'health-valid');
    assert.equal(result.changes.find(change => equal(change.path, healthPath))?.after, 60);
    assert.equal(currentHealth(h), 90);
});

// First settlement on B must never invalidate A. Cost: silent loss of another saved branch.
test('first settlement preserves other swipes with or without a panel entry on the new one', async () => {
    for (const firstEdit of [false, true]) {
        const h = runtimeHarness();
        try {
            await h.drain(); accepted(await h.api.enable());
            h.ctx.chat.push({ mes: 'A', extra: {}, swipe_id: 0, swipes: ['A', 'B'], swipe_info: [{ extra: {} }, { extra: {} }] });
            const select = (index: number) => selectSwipe(h, 1, index);
            await panelOwner()!.edit([{ path: healthPath, value: 35 }]);
            await select(1);
            if (firstEdit) {await panelOwner()!.edit([{ path: healthPath, value: 80 }]);}
            assert.equal(h.rollbackTargets(1).length, 0);
            h.answers.push(takeDamage(1)); accepted(await h.api.update());
            await reloadProgress(h); await select(0); assert.equal(currentHealth(h), 35);
            await select(1); assert.equal(currentHealth(h), 79);
            await panelOwner()!.edit([{ path: healthPath, value: 80 }]);
            assert.deepEqual(clone(h.rollbackTargets(1)), [{ index: 1, current: true, alternatives: true }]);
        } finally {h.cleanup();}
    }
});

// Losing the input to a retry silently changes the charged result. Only the failure marker is superseded.
test('before and after retries preserve panel input across failure and reload', async () => {
    for (const before of [true, false]) {
        const card = equipmentExample(); card.definition.updates = [before ? 'before' : 'after'];
        const h = runtimeHarness(card, '3.0', async () => true, true);
        try {
            await h.drain(); accepted(await h.api.enable());
            h.ctx.chat.push({ mes: 'move', is_user: before, extra: {} });
            const run = () => before ? h.api.recomputeBefore(1) : h.api.update();
            const floor = () => h.rendered()!.results.find(item => item.index === 1)!.result;
            await panelOwner()!.edit([{ path: healthPath, value: 35 }]);
            const pending = run(); await h.started;
            h.fail(Object.assign(new Error('quota'), { status: 403 })); await pending; await h.drain();
            assert.equal(currentHealth(h), 35);
            assert.equal(floor().breakdown?.filter(isPanelReceipt).length, 1);
            await panelOwner()!.edit([{ path: healthPath, value: 33 }]);
            await reloadProgress(h);
            assert.equal(h.rollbackTargets(1).length, 0);
            await h.api.previewRequest({ index: 1, stage: before ? 'before' : 'after' });
            assert.equal((h.requestStates.at(-1)!.hero as JsonObject).health, 33);
            h.answers.push(takeDamage(1)); accepted((await run())!); await h.drain(); await reloadProgress(h);
            assert.equal(currentHealth(h), 32); assert.equal(h.requests(), 2);
            assert.deepEqual(accepted(floor()).breakdown!.map(isPanelReceipt), [true, true, false]);
            if (before) {assert.equal(accepted(floor()).receipt?.beforeUpdate?.outcome, 'applied');}
        } finally {h.cleanup();}
    }
});

// A completed continuation replaces its swipe even if only panel edits were recorded. Never settle an empty continuation.
test('continue rolls back only the completed swipe before settling the entire reply', async () => {
    for (const [auto, after] of [[true, true], [false, true], [true, false]]) {
        const card = equipmentExample();
        if (!after) {card.definition.updates = ['before'];}
        const h = runtimeHarness(card);
        try {
            await h.drain(); accepted(await h.api.enable());
            h.preferences.LittleWhiteBox.state3Updater.auto = auto;
            const message = { mes: 'Walk', extra: {}, gen_finished: 1 };
            h.ctx.chat.push(message);
            await panelOwner()!.edit([{ path: healthPath, value: 35 }]);
            const generate = async (suffix: string) => {
                await h.handlers.get('GENERATION_STARTED')!('continue', {}, false);
                message.mes += suffix; message.gen_finished++;
                for (const event of ['MESSAGE_RECEIVED', 'GENERATION_ENDED', 'CHARACTER_MESSAGE_RENDERED']) {await h.handlers.get(event)!(1);}
                await h.drain();
            };
            await generate(''); assert.equal(currentHealth(h), 35); assert.equal(h.requests(), 0);
            h.answers.push(takeDamage(2)); await generate(' and run');
            if (!after) {await reloadProgress(h); assert.equal(currentHealth(h), 80); assert.equal(h.requests(), 0); continue;}
            assert.equal(h.requests(), auto ? 1 : 0);
            if (!auto) {assert.equal(currentHealth(h), 80); await reloadProgress(h); accepted(await h.api.update());}
            assert.equal((h.requestStates.at(-1)!.hero as JsonObject).health, 80);
            await reloadProgress(h); assert.equal(currentHealth(h), 78);
            assert.equal(h.requests(), 1);
        } finally {h.cleanup();}
    }
});

// An unrecorded splice used to restore the potion count onto the gem.
test('a mixed panel save on the selected swipe survives switching and tail deletion without touching native neighbors', async t => {
    const card = equipmentExample(), bag = [{ id: 'key', n: 1 }, { id: 'potion', n: 3 }, { id: 'gem', n: 9 }];
    card.definition = { ...card.definition, initial: { bag }, schema: {}, rules: [], triggers: [], actions: [], constraints: [], views: {},
        access: [{ path: ['bag'], description: 'Inventory', direct: true }] };
    const h = runtimeHarness(card); t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    const message = { mes: 'used', extra: {}, swipe_id: 0, swipes: ['used', 'skip'], swipe_info: [{ extra: {} }, { extra: {} }] };
    h.ctx.chat.push(message);
    accepted(await h.api.apply([{ op: 'inc', path: ['bag', '1', 'n'], delta: -1 }]));
    const edited = await panelOwner()!.edit([{ path: ['bag', 0], remove: true }, { path: ['neighbor'], value: 'independent' }]);
    assert.deepEqual(edited.state, { bag: [{ id: 'potion', n: 2 }, bag[2]] });
    for (const swipe of [1, 0]) {
        message.swipe_id = swipe; message.mes = message.swipes[swipe]; message.extra = clone(message.swipe_info[swipe].extra);
        await h.handlers.get('MESSAGE_SWIPED')!(1); await h.drain();
        assert.deepEqual(accepted(await h.api.inspect()).state, swipe ? { bag } : edited.state);
        if (swipe) {
            await panelOwner()!.edit([{ path: ['bag', 2, 'n'], value: 12 }]);
            assert.deepEqual(accepted(await h.api.undo({ index: 1 })).state, { bag });
        }
    }
    h.ctx.chat.pop(); await h.handlers.get('MESSAGE_DELETED')!(); await h.drain();
    assert.deepEqual(readVariables(h.ctx.chatMetadata.variables as Record<string, unknown>), { bag, neighbor: 'independent' });
});

// A rejected edit must leave both halves of an import untouched; a failed save retries the same receipt.
test('panel rejection publishes nothing and saving again does not repeat an edit', async t => {
    const h = runtimeHarness(); t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
    const panel = panelOwner()!, path = ['hero', 'health'];
    const initial = structuredClone(h.ctx.chatMetadata);
    await assert.rejects(panel.edit([{ path: ['neighbor'], value: 'no' }, { path: ['hero', 'missing', 'child'], value: 3 }]), { code: 'missing-parent' });
    assert.deepEqual(h.ctx.chatMetadata.variables, initial.variables);
    let saves = 0;
    h.ctx.saveChat = async () => {if (++saves === 1) {throw new Error('offline');}};
    const result = await panel.edit([{ path, value: 32 }]);
    assert.equal(result.saved, false);
    assert.equal(panel.busy(), false);
    await panel.retrySave();
    assert.equal(saves, 2);
    assert.equal(accepted(h.api.lastResult()!).saved, true);
    assert.deepEqual(accepted(h.rendered()!.results[0].result).breakdown!.map(item => item.id), [result.receipt!.id]);
});

test('K11/K7: actual host publishes native values only and rejects stale panel edits', async () => {
    const h = harness(), adapter = h.exports.createHostAdapter(), service = createSettlementService(adapter);
    accepted(await service.enable());
    const native = h.ctx.chatMetadata.variables as Record<string, unknown>;
    assert.equal(native.neighbor, 'keep');
    assert.equal(Object.hasOwn(h.ctx.chatMetadata[CHAT_KEY]!, 'state'), false);
    const staged = await service.stage();
    native.hero = JSON.stringify({ ...readVariables(native).hero as object, health: 17 });
    await assert.rejects(staged.run([{ op: 'set', path: ['hero', 'health'], value: 12 }], { preview: false }), { code: 'stale-target' });
    assert.equal((accepted(await service.inspect()).state as { hero: { health: number } }).hero.health, 17);
});

test('K14/K13: native silent swipe recovery restores values and controls without replaying updates or notes', async () => {
    const h = harness(), handlers = new Map<string, (...args: unknown[]) => unknown>(), pending = new Set<Promise<unknown>>();
    const observers: { callback(): void; active: boolean }[] = [];
    let controls = 0, updaterCalls = 0, mode = 'auto';
    const event_types = Object.fromEntries(['CHAT_CHANGED', 'MESSAGE_DELETED', 'MESSAGE_SWIPED', 'MESSAGE_EDITED', 'SETTINGS_UPDATED',
        'CHARACTER_MESSAGE_RENDERED', 'GENERATION_STARTED', 'MESSAGE_RECEIVED', 'GENERATION_ENDED', 'CHAT_CREATED'].map(key => [key, key]));
    const env = {
        authorizeExtensions: async () => {}, assertExtensionTrust: async () => {}, revokeExtensionTrust() {}, extensionTrust: () => 'unused',
        createModuleEvents: () => ({ on: (key: string, fn: (...args: unknown[]) => unknown) => handlers.set(key, fn), cleanup: () => handlers.clear() }), event_types,
        observeBackgroundTask(p: Promise<unknown>) { pending.add(p); p.then(() => pending.delete(p), () => pending.delete(p)); },
        isGenerating: () => false, waitForAfterAiReady: async () => true, createSettlementService, captureReplyVersion, trackSwipeDeletion, createReplyTasks,
        ...h.exports, getContext: () => h.ctx, compileDefinition, diagnostic, reject, recordResult, isOpeningReceipt, isPanelReceipt, isReviewReceipt, lastReview, connectPanel, notifyPanel, CHAT_KEY, CARD_EXTENSION, digest,
        createBeforeGeneration: () => ({ status: () => ({ phase: 'ready', busy: false }), cancel() {}, changed() {}, dispose() {} }),
        exportRules() {}, prepareRuleImport() {}, importRules() {}, onRulesSaved: () => () => {}, state3Selected: () => true, selectState3() {},
        createRuleRefresh, currentCard: () => h.ctx.characters[0], readCharacter: async () => structuredClone(h.ctx.characters[0]),
        readSettings: () => ({ auto: mode === 'auto' }), saveSettings() {},
        createState3Macros: () => ({ clear() {}, set() {}, dispose() {} }),
        createState3Updater: () => ({ cancel() {}, status: () => ({ phase: 'ready', busy: false }), async update() {
            updaterCalls++; return { ok: true, state: {}, changes: [], provenance: [], actions: [], diagnostics: [] };
        } }),
        createState3Page: () => ({ mountControl() { controls = 1; }, targetChanged() {}, dispose() {} }),
        notifyError(error: Error) { throw error; }, openDraft() {}, saveDraft() {}, checkDraft() {}, verifyDraft() {}, saveCardDraft() {},
        AbortController, structuredClone, mergeAbortSignals, CustomEvent: class {},
        MutationObserver: class {
            record: { callback(): void; active: boolean };
            constructor(callback: () => void) { this.record = { callback, active: true }; observers.push(this.record); }
            observe() {} disconnect() { this.record.active = false; }
        },
        document: { getElementById: () => ({ querySelector: () => ({}) }), querySelectorAll: () => [], dispatchEvent() {} },
        window: {} as { LWB_StateV3: State3Api },
    };
    runInNewContext(source('index.ts') + '\ninitState3();', env);
    const drain = async () => { while (pending.size) {await Promise.all([...pending]);} };
    const api = env.window.LWB_StateV3;
    await drain(); accepted(await api.enable());
    accepted(await api.apply([{ op: 'set', path: ['hero', 'health'], value: 20, reason: 'live-only' }]));
    const health = async () => (accepted(await api.inspect()).state as { hero: { health: number } }).hero.health;
    for (let attempt = 0; attempt < 2; attempt++) {
        h.message.swipe_id = 1;
        await handlers.get('MESSAGE_SWIPED')!(0); await drain();
        assert.equal(await health(), 80);
        assert.deepEqual(accepted(api.lastResult()!).changes, [{ path: ['hero', 'health'], before: 20, after: 80, removed: false }]);
        await handlers.get('GENERATION_STARTED')!('swipe', {}, false);
        await handlers.get('GENERATION_ENDED')!(); await drain();
        h.message.swipe_id = 0; h.message.extra = clone(h.message.swipe_info![0].extra); controls = 0;
        for (const observer of [...observers]) {if (observer.active) {observer.callback();}}
        await drain();
        assert.equal(await health(), 20); assert.equal(controls, 1); assert.equal(updaterCalls, 0);
        assert.equal(JSON.stringify(api.lastResult()).includes('live-only'), false);
        assert.equal(observers.filter(observer => observer.active).length, 1);
    }
    assert.equal(JSON.stringify(h.ctx.chatMetadata).includes('live-only'), false);
    // R4: prose is not an execution protocol; only automatic independent updates run after generation.
    // Cost: an invisible second writer or a blocked independent update.
    for (mode of ['manual', 'auto']) {
        await handlers.get('GENERATION_STARTED')!('normal', {}, false);
        h.ctx.chat.push({ mes: '<state3>[{"op":"set","path":["hero","health"],"value":1}]</state3>' });
        await handlers.get('MESSAGE_RECEIVED')!(h.ctx.chat.length - 1);
        await handlers.get('GENERATION_ENDED')!(); await drain();
        assert.equal(await health(), 20);
        assert.equal(updaterCalls, mode === 'auto' ? 1 : 0);
    }
});
// The host reuses index 0 before notifying plugins. A paid result must not land on its successor.
test('removing the selected swipe while keeping its numeric index rejects the old result', async () => {
    const h = harness(), service = createSettlementService(h.exports.createHostAdapter());
    h.message.swipes!.push('alternate'); h.message.swipe_info!.push({ extra: {} });
    accepted(await service.enable());
    const staged = await service.stage();
    h.message.swipes!.shift(); h.message.swipe_info!.shift();
    await assert.rejects(staged.run([], { preview: false }), { code: 'stale-target' });
});

test('K11/K14: cancelling an old-floor swipe preserves already recorded later-floor effects', async () => {
    const h = harness(), adapter = h.exports.createHostAdapter(), service = createSettlementService(adapter);
    accepted(await service.enable());
    accepted(await service.apply([{ op: 'set', path: ['hero', 'health'], value: 20 }]));
    h.ctx.chat.push({ mes: 'later', extra: {}, swipe_id: 0, swipes: ['later'], swipe_info: [{ extra: {} }] });
    accepted(await service.apply([{ op: 'set', path: ['hero', 'health'], value: 30 }]));
    h.message.swipe_id = 1;
    let selection = adapter.selectionChange('swipe', 0);
    assert.equal(selection.historical, true);
    await service.restoreSelection(selection.previous, selection.next);
    assert.equal((accepted(await service.inspect()).state as { hero: { health: number } }).hero.health, 30);
    h.message.swipe_id = 0;
    selection = adapter.selectionChange('swipe', 0);
    await service.restoreSelection(selection.previous, selection.next);
    assert.equal((accepted(await service.inspect()).state as { hero: { health: number } }).hero.health, 30);
});

test('K7: only the latest USER and latest AI accept explicit mutations; rejected history stays untouched', async () => {
    const h = harness(), adapter = h.exports.createHostAdapter(), service = createSettlementService(adapter);
    accepted(await service.enable());
    accepted(await service.apply([{ op: 'set', path: ['hero', 'health'], value: 70 }]));
    for (const [isUser, health] of [[true, 60], [false, 50], [true, 40]] as const) {
        h.ctx.chat.push({ mes: String(health), is_user: isUser, extra: {} });
        accepted(await service.apply([{ op: 'set', path: ['hero', 'health'], value: health }], { index: h.ctx.chat.length - 1 }));
    }
    const metadata = clone(h.ctx.chatMetadata), chat = clone(h.ctx.chat), saves = h.saves();
    for (const index of [0, 1]) {
        await assert.rejects(service.stage({ index }), { code: 'target-missing' });
        await assert.rejects(service.apply([], { index }), { code: 'target-missing' });
        await assert.rejects(service.undo({ index, all: true }), { code: 'target-missing' });
        await assert.rejects(service.rollback({ index }), { code: 'target-missing' });
    }
    assert.deepEqual(h.ctx.chatMetadata, metadata); assert.deepEqual(h.ctx.chat, chat); assert.equal(h.saves(), saves);
    accepted(await service.preview([], { index: 2 }));
    accepted(await service.preview([], { index: 3 }));
    accepted(await service.rollback({ index: 3 }));
    assert.equal((accepted(await service.inspect()).state as { hero: { health: number } }).hero.health, 50);
    accepted(await service.rollback({ index: 2 }));
    assert.equal((accepted(await service.inspect()).state as { hero: { health: number } }).hero.health, 60);
    const staged = await service.stage({ index: 2 }), current = clone(h.ctx.chatMetadata), saved = h.saves();
    h.ctx.chat.push({ mes: 'A newer reply.', extra: {} });
    await assert.rejects(staged.run([], { preview: false }), { code: 'target-missing' });
    assert.deepEqual(h.ctx.chatMetadata, current); assert.equal(h.saves(), saved);
    const movedStage = await service.stage({ index: 4 });
    h.ctx.chat.unshift(h.ctx.chat.pop()!);
    const reordered = clone(h.ctx.chat);
    // The old numeric index now names the latest USER, not the captured AI.
    await assert.rejects(movedStage.run([{ op: 'set', path: ['hero', 'health'], value: 1 }], { preview: false }), { code: 'stale-target' });
    assert.deepEqual(h.ctx.chatMetadata, current); assert.deepEqual(h.ctx.chat, reordered); assert.equal(h.saves(), saved);
});

// A replacement owns the message the caller chose, even when waiting for
// authorization. Reusing a moved floor number would erase another receipt.
test('recomputation never rolls back a different message moved into the target floor', async t => {
    for (const mode of ['model', 'api'] as const) {
        let move: (() => void) | undefined;
        const h = runtimeHarness(equipmentExample(), '3.0', async () => true, true, async () => {move?.(); move = undefined;});
        t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
        for (const mes of ['First reply.', 'Second reply.']) {
            h.ctx.chat.push({ mes, extra: {} });
            h.answers.push(takeDamage(1)); accepted(await h.api.update());
        }
        const metadata = clone(h.ctx.chatMetadata), saves = h.saves(), requests = h.requests();
        const [opening, first, second] = clone(h.ctx.chat);
        move = () => {h.ctx.chat.splice(1, 2, h.ctx.chat[2], h.ctx.chat[1]);};
        h.answers.push(takeDamage(3));
        const result = mode === 'model' ? await h.api.update() : await h.api.apply([], { replace: true });
        assert.equal(result.ok, false);
        assert.equal(result.diagnostics[0].code, 'stale-target');
        assert.deepEqual(h.ctx.chat, [opening, second, first]);
        assert.deepEqual(h.ctx.chatMetadata, metadata);
        assert.equal(h.requests(), requests); assert.equal(h.saves(), saves);
    }
});

// Keeping the target in place must not authorize deletion of newly included
// receipts. A hidden branch is progress too, even if the live state is unchanged.
test('replacement scope is fixed before authorization and before a staged wait', async t => {
    for (const mode of ['model', 'api', 'stage', 'hidden', 'offset', 'empty tail'] as const) {
        await t.test(mode, async t => {
            let move: (() => void) | undefined;
            const h = runtimeHarness(handoffCard(), '3.0', async () => true, true, async () => {move?.(); move = undefined;});
            t.after(() => h.cleanup()); await h.drain(); accepted(await h.api.enable());
            const original: ChatMessage = { mes: 'Buy', swipe_id: 0, swipes: ['Buy', 'Pass'], swipe_info: [{}, {}] };
            h.ctx.chat.push(original); h.answers.push(takeDamage(2), takeDamage(1), takeDamage(3));
            accepted(await h.api.update());
            if (mode === 'hidden') {await selectSwipe(h, 1, 1);}
            if (mode === 'offset') {accepted(await h.api.apply([{ op: 'inc', path: healthPath, delta: 2 }]));}
            h.ctx.chat.push({ mes: 'Run', is_user: true });
            accepted((await h.api.recomputeBefore(2))!);
            h.ctx.chat.push({ mes: 'Later' });
            const metadata = clone(h.ctx.chatMetadata), saves = h.saves(), requests = h.requests();
            const originalReceipt = clone(original.swipe_info![0].extra![CHAT_KEY]);
            const swap = () => { [h.ctx.chat[1], h.ctx.chat[3]] = [h.ctx.chat[3], h.ctx.chat[1]]; };
            const staged = mode === 'stage' ? await h.api.stage({ index: 2, replace: true }) : undefined;
            if (staged) {swap();}
            else {move = mode === 'empty tail' ? () => {h.ctx.chat.push({ mes: 'No receipt', is_system: true });} : swap;}
            if (staged) {
                await assert.rejects(staged.run([], { preview: false }), (error: unknown) => {
                    const issue = diagnostic(error);
                    return issue.code === 'stale-target' && issue.reason === 'rollback-range';
                });
            } else {
                const result = mode === 'api' ? await h.api.apply([], { index: 2, replace: true }) : (await h.api.recomputeBefore(2))!;
                if (mode === 'empty tail') {
                    accepted(result); assert.equal(h.requests(), requests + 1);
                } else {
                    assert.equal(result.ok, false);
                    assert.equal(result.diagnostics[0].code, 'stale-target');
                    assert.equal(result.diagnostics[0].reason, 'rollback-range');
                }
            }
            if (mode !== 'empty tail') {
                assert.equal(h.saves(), saves); assert.equal(h.requests(), requests);
                assert.deepEqual(h.ctx.chatMetadata, metadata);
            }
            await reloadProgress(h);
            assert.deepEqual(h.ctx.chat[mode === 'empty tail' ? 1 : 3].swipe_info![0].extra![CHAT_KEY], originalReceipt);
        });
    }
});

// K5: Only a real settlement requires consent; losing a saved effect on any swipe is irreversible.
test('rollback confirmation counts individual edits even when their total is zero, but skips empty settlements', async () => {
    const h = harness(), adapter = h.exports.createHostAdapter(), service = createSettlementService(adapter);
    accepted(await service.enable());
    assert.equal(adapter.capture(0, [], 'replace').rollback!.targets.length, 0);
    accepted(await service.apply([]));
    assert.equal(adapter.capture().lastReceiptIndex, 0);
    assert.equal(adapter.capture(0, [], 'replace').rollback!.targets.length, 0);
    h.ctx.chat.push({ mes: 'reply', extra: {} });
    const setHealth = (value: number) => service.apply([{ op: 'set', path: ['hero', 'health'], value }]);
    const original = (accepted(await service.inspect()).state as { hero: { health: number } }).hero.health;
    accepted(await setHealth(30));
    assert.deepEqual(clone(adapter.capture(0, [], 'replace').rollback!.targets), [{ index: 1, current: true, alternatives: false }]);
    accepted(await setHealth(original));
    assert.deepEqual(clone(adapter.capture(0, [], 'replace').rollback!.targets), [{ index: 1, current: true, alternatives: false }]);
});

test('K5: USER rollback invalidates every later swipe receipt so selecting an old AI alternative cannot revive it', async () => {
    const h = harness(); h.message.is_user = true;
    let adapter = h.exports.createHostAdapter(), service = createSettlementService(adapter);
    accepted(await service.enable());
    const initial = accepted(await service.inspect()).state;
    accepted(await service.apply([{ op: 'set', path: ['hero', 'health'], value: 70 }], { index: 0 }));
    const reply: ChatMessage = { mes: 'wounded', extra: {}, swipe_id: 0, swipes: ['wounded', 'alternate'], swipe_info: [{ extra: {} }, { extra: {} }] };
    h.ctx.chat.push(reply);
    accepted(await service.apply([{ op: 'set', path: ['hero', 'health'], value: 30 }], { index: 1 }));
    reply.swipe_info![1].extra = { ...clone(reply.swipe_info![0].extra), neighbor: 'keep' };
    assert.deepEqual(clone(adapter.capture(0, [], 'replace').rollback!.targets), [
        { index: 0, current: true, alternatives: false }, { index: 1, current: true, alternatives: true },
    ]);
    const result = accepted(await service.rollback({ index: 0 }));
    assert.equal(result.saved, true); assert.deepEqual(result.state, initial);
    for (const message of h.ctx.chat) {
        for (const holder of [message, ...(message.swipe_info || [])]) {assert.equal(holder.extra?.[CHAT_KEY], undefined);}
    }
    assert.equal(reply.swipe_info![1].extra!.neighbor, 'keep');
    reply.swipe_id = 1;
    let change = adapter.selectionChange('swipe', 1);
    await service.restoreSelection(change.previous, change.next);
    assert.deepEqual(accepted(await service.inspect()).state, initial);
    h.ctx.chat = JSON.parse(JSON.stringify(h.ctx.chat)); h.ctx.chatMetadata = JSON.parse(JSON.stringify(h.ctx.chatMetadata));
    adapter = h.exports.createHostAdapter(); service = createSettlementService(adapter);
    h.ctx.chat[1].swipe_id = 0;
    change = adapter.selectionChange('swipe', 1);
    await service.restoreSelection(change.previous, change.next);
    assert.deepEqual(accepted(await service.inspect()).state, initial);

    // Selected suffix is empty; only the unselected AI alternative owns effects.
    accepted(await service.apply([{ op: 'set', path: ['hero', 'health'], value: 20 }], { index: 1 }));
    h.ctx.chat[1].swipe_id = 1;
    change = adapter.selectionChange('swipe', 1);
    await service.restoreSelection(change.previous, change.next);
    assert.ok(adapter.capture(0).records.every(record => record.entries.length === 0));
    assert.equal(adapter.capture(0).lastReceiptIndex, 1);
    for (const index of [0, 1]) {
        assert.deepEqual(clone(adapter.capture(index, [], 'replace').rollback!.targets), [{ index: 1, current: false, alternatives: true }]);
    }
    const saves = h.saves();
    accepted(await service.rollback({ index: 0 }));
    assert.equal(h.saves(), saves + 1);
    assert.deepEqual(accepted(await service.inspect()).state, initial);
    assert.equal(adapter.capture(0).lastReceiptIndex, -1);
    h.ctx.chat[1].swipe_id = 0;
    change = adapter.selectionChange('swipe', 1);
    await service.restoreSelection(change.previous, change.next);
    assert.deepEqual(accepted(await service.inspect()).state, initial);
});

test('rendering uses live receipts while writes and native deletion retain independent rollback data', async () => {
    const h = harness(), adapter = h.exports.createHostAdapter(), service = createSettlementService(adapter);
    accepted(await service.enable());
    h.ctx.chat.push({ mes: 'injury', extra: {} });
    assert.equal(adapter.rememberOrder(), true);
    accepted(await service.apply([{ op: 'inc', path: ['hero', 'health'], delta: -10 }]));
    const view = adapter.view()!;
    assert.equal(view.records[1], h.ctx.chat[1].extra?.[CHAT_KEY]);
    const snapshot = adapter.capture();
    assert.notEqual(snapshot.records[1].entries[0], view.records[1].entries[0]);
    h.ctx.chat.pop();
    const change = adapter.selectionChange('delete');
    assert.equal(change.previous[0].id, snapshot.records[1].entries[0].id);
    await service.restoreSelection(change.previous);
    assert.equal((adapter.view()!.state.hero as {health: number}).health, 80);
});

// R3: a copied reply owns no settlement, including non-selected swipes; moving it and reopening cannot change that.
// Cost: deleting a copy silently undoes the original reply's saved effect.
test('R3: copies lose only inherited receipts, regardless of their position; originals survive save and reopen', async () => {
    const h = harness();
    let adapter = h.exports.createHostAdapter(), service = createSettlementService(adapter);
    accepted(await service.enable());
    accepted(await service.apply([{ op: 'set', path: ['hero', 'health'], value: 20 }]));
    h.message.swipe_info!.push(clone(h.message.swipe_info![0])); h.message.swipes!.push('alternate');
    adapter.remember();
    h.message.extra!.neighbor = { keep: true };
    const original = clone(h.message), copy = clone(h.message);
    h.ctx.chat.unshift(copy); // A move must not transfer ownership to the first occurrence.
    assert.equal(adapter.rememberOrder(), true);
    assert.deepEqual(h.message, original);
    for (const holder of [copy, ...copy.swipe_info!]) {assert.equal(holder.extra?.[CHAT_KEY], undefined);}
    assert.deepEqual(copy.extra!.neighbor, { keep: true });
    assert.equal(h.saves(), 2, 'topology observation never settles or saves chat variables');
    h.ctx.chat.reverse(); adapter.rememberOrder();
    // SillyTavern reloads into the same array, with fresh messages and metadata.
    h.ctx.chat.splice(0, h.ctx.chat.length, ...clone(h.ctx.chat)); h.ctx.chatMetadata = clone(h.ctx.chatMetadata);
    adapter.remember();
    assert.deepEqual(h.ctx.chat[0].extra?.[CHAT_KEY], original.extra?.[CHAT_KEY]);
    adapter = h.exports.createHostAdapter(); service = createSettlementService(adapter);
    h.ctx.chat.pop();
    const change = adapter.selectionChange('delete');
    assert.equal(change.previous.length, 0);
    await service.restoreSelection(change.previous, change.next);
    assert.equal((accepted(await service.inspect()).state as { hero: { health: number } }).hero.health, 20);
    assert.ok(h.ctx.chat[0].extra?.[CHAT_KEY]);
});

test('K15/K17: current card rules govern the next operation, owned roots do not expand, and typed native values survive', async () => {
    const h = harness();
    const bundle = equipmentExample();
    bundle.definition = { ...bundle.definition, schema: {}, initial: { own: {}, text: '123', flag: false },
        access: [{ path: ['own'], direct: true, description: 'test' }, { path: ['text'], direct: true, description: 'test' }],
        rules: [], actions: [], triggers: [], constraints: [], functions: {}, views: {} };
    const setCard = () => { h.ctx.characters[0].data!.extensions![CARD_EXTENSION] = JSON.stringify(bundle); };
    setCard();
    const service = createSettlementService(h.exports.createHostAdapter());
    accepted(await service.enable());
    const native = h.ctx.chatMetadata.variables as Record<string, unknown>;
    assert.deepEqual(accepted(await service.inspect()).state, bundle.definition.initial);
    assert.equal(Object.hasOwn(h.ctx.chatMetadata[CHAT_KEY]!, 'bundle'), false);
    native.gold = 75;
    const staged = await service.stage();
    bundle.definition.name = 'new';
    bundle.definition.access.push({ path: ['gold'], direct: true, description: 'test' });
    bundle.definition.schema = { type: 'object', properties: { own: true, text: true, flag: true, gold: true } };
    bundle.definition.rules = [{ id: 'new-rule', kind: 'derive', path: ['own', 'calculated'], value: { literal: 3 }, description: 'test' }];
    setCard();
    await assert.rejects(staged.run([], { preview: false }), { code: 'stale-target' });
    accepted(await service.apply([{ op: 'set', path: ['own', 'gold'], value: 20 }]));
    assert.deepEqual(accepted(await service.inspect()).state, { own: { gold: 20, calculated: 3 }, text: '123', flag: false });
    assert.equal(native.gold, 75);
    await assert.rejects(service.apply([{ op: 'set', path: ['gold'], value: 4 }]), { code: 'unowned-root' });
    assert.equal(native.gold, 75);
    for (const value of ['123', 'true', 'null', '{"x":1}', '[1,2]', '"quoted"', '', 123, true, null, { x: 1 }, [1, 2]]) {
        accepted(await service.apply([{ op: 'set', path: ['text'], value }]));
        h.ctx.chatMetadata = JSON.parse(JSON.stringify(h.ctx.chatMetadata));
        assert.deepEqual((accepted(await service.inspect()).state as Record<string, unknown>).text, value);
    }
    accepted(await service.undo());
    assert.equal(native.gold, 75);
});

test('K16: native historical selections retain child effects, but explicit writes reject the old floor', async () => {
    for (const scenario of [
        { value: { person: { affinity: 10, obsolete: 'old' } }, path: ['own', 'person', 'affinity'], expected: { person: { affinity: 11 } } },
        { value: { '0': { affinity: 10, obsolete: 'old' } }, path: ['own', '0', 'affinity'], expected: { '0': { affinity: 11 } } },
        { value: [{ obsolete: 'old' }, { affinity: 10, obsolete: 'old' }], path: ['own', '1', 'affinity'], expected: [null, { affinity: 11 }] },
    ]) {
        const h = harness(), bundle = equipmentExample();
        bundle.definition = { ...bundle.definition, schema: {}, initial: { own: {} },
            access: [{ path: ['own'], direct: true, description: 'test' }], rules: [], actions: [], constraints: [], views: {} };
        h.ctx.characters[0].data!.extensions![CARD_EXTENSION] = JSON.stringify(bundle);
        let adapter = h.exports.createHostAdapter(), service = createSettlementService(adapter);
        accepted(await service.enable());
        accepted(await service.apply([{ op: 'set', path: ['own'], value: scenario.value }], { source: 'model' }));
        h.ctx.chat.push({ mes: 'later', extra: {}, swipe_id: 0, swipes: ['later'], swipe_info: [{ extra: {} }] });
        accepted(await service.apply([{ op: 'set', path: scenario.path, value: 11 }]));
        const original = accepted(await service.inspect()).state;
        for (let repeat = 0; repeat < 3; repeat++) {
            h.message.swipe_id = 1;
            let change = adapter.selectionChange('swipe', 0);
            await service.restoreSelection(change.previous, change.next);
            assert.deepEqual(accepted(await service.inspect()).state, { own: scenario.expected });
            h.message.swipe_id = 0;
            change = adapter.selectionChange('swipe', 0);
            await service.restoreSelection(change.previous, change.next);
            assert.deepEqual(accepted(await service.inspect()).state, original);
        }
        await assert.rejects(service.apply([{ op: 'set', path: ['own'], value: {} }], { index: 0, source: 'model', replace: true }), { code: 'target-missing' });
        await assert.rejects(service.undo({ index: 0, all: true }), { code: 'target-missing' });
        assert.deepEqual(accepted(await service.inspect()).state, original);
        h.ctx.chat = JSON.parse(JSON.stringify(h.ctx.chat));
        h.ctx.chatMetadata = JSON.parse(JSON.stringify(h.ctx.chatMetadata));
        adapter = h.exports.createHostAdapter(); service = createSettlementService(adapter);
        h.ctx.chat.pop();
        const change = adapter.selectionChange('delete');
        await service.restoreSelection(change.previous, change.next);
        assert.deepEqual(accepted(await service.inspect()).state, { own: scenario.value });
        accepted(await service.undo({ index: 0, all: true }));
        assert.deepEqual(accepted(await service.inspect()).state, { own: {} });
    }
});

function greetingBundle(): Bundle {
    const bundle = equipmentExample();
    bundle.definition.openings = [{ hero: { health: 33 } }, { hero: { amulet: false } }, {}];
    return bundle;
}
function selectGreeting(h: ReturnType<typeof harness>, swipeId: number) {
    h.message.swipes = ['same greeting', 'same greeting', 'same greeting', 'same greeting'];
    h.message.swipe_info ??= [];
    while (h.message.swipe_info.length < 4) {h.message.swipe_info.push({ extra: {} });}
    h.message.swipe_id = swipeId;
    h.message.mes = h.message.swipes[swipeId];
    h.message.extra = clone(h.message.swipe_info[swipeId].extra || {});
}
const hero = (result: ReturnType<typeof accepted>) => result.state as { hero: { health: number; amulet: boolean; maxHealth: number } };

test('opening state uses floor0 swipe identity, overlays native common values, and records default starts too', async () => {
    const h = harness(), bundle = greetingBundle();
    h.ctx.characters[0].data!.extensions![CARD_EXTENSION] = JSON.stringify(bundle);
    (h.ctx.chatMetadata.variables as Record<string, unknown>).hero = JSON.stringify({ health: 75, amulet: true });
    selectGreeting(h, 1);
    const adapter = h.exports.createHostAdapter(), service = createSettlementService(adapter);
    const enabled = accepted(await service.enable());
    assert.equal(hero(enabled).hero.health, 60);
    assert.equal(hero(enabled).hero.amulet, false);
    assert.equal((h.ctx.chatMetadata.variables as Record<string, unknown>).neighbor, 'keep');
    assert.equal(adapter.capture().records[0].entries.filter(isOpeningReceipt).length, 1);
    for (const [swipeId, health] of [[2, 75], [3, 75], [0, 33], [1, 60], [2, 75]] as const) {
        selectGreeting(h, swipeId);
        const change = adapter.selectionChange('swipe', 0);
        await service.restoreSelection(change.previous, change.next);
        await service.initializeOpening();
        assert.equal(hero(accepted(await service.inspect())).hero.health, health);
        assert.equal(adapter.capture().records[0].entries.filter(isOpeningReceipt).length, 1);
    }
    const saves = h.saves();
    assert.equal(await service.initializeOpening(), undefined);
    assert.equal(h.saves(), saves);
    assert.equal(Object.hasOwn(h.ctx.chatMetadata[CHAT_KEY]!, 'state'), false);
});

test('an updated card can adopt a new optional opening root without overwriting native progress', async () => {
    const h = harness(), bundle = greetingBundle();
    const extensions = h.ctx.characters[0].data!.extensions!;
    extensions[CARD_EXTENSION] = JSON.stringify(bundle);
    selectGreeting(h, 0);
    const adapter = h.exports.createHostAdapter(), service = createSettlementService(adapter);
    accepted(await service.enable());
    const variables = h.ctx.chatMetadata.variables as Record<string, unknown>;
    variables.coins = 88;
    bundle.definition.initial.coins = 30;
    (bundle.definition.schema as { properties: Record<string, unknown> }).properties.coins = { type: 'integer' };
    extensions[CARD_EXTENSION] = JSON.stringify(bundle);
    selectGreeting(h, 1);
    let change = adapter.selectionChange('swipe', 0);
    await service.restoreSelection(change.previous, change.next);
    const next = accepted((await service.initializeOpening())!);
    assert.equal((next.state as { coins: number }).coins, 88);
    assert.equal(variables.neighbor, 'keep');
    selectGreeting(h, 0);
    change = adapter.selectionChange('swipe', 0);
    await service.restoreSelection(change.previous, change.next);
    assert.equal(await service.initializeOpening(), undefined);
    assert.equal((accepted(await service.inspect()).state as { coins: number }).coins, 88);
});

test('deleting earlier greetings keeps the original opening for visited and unvisited candidates across reload', async t => {
    const h = runtimeHarness(greetingBundle()); t.after(() => h.cleanup()); await h.drain();
    selectGreeting(h, 0);
    accepted(await h.api.enable());
    const removeFirst = async () => {
        const first = h.ctx.chat[0];
        first.swipes!.splice(0, 1);
        first.swipe_info!.splice(0, 1);
        first.swipe_id = 0;
        await h.handlers.get('MESSAGE_SWIPE_DELETED')!({ messageId: 0, swipeId: 0, newSwipeId: 0 });
        first.extra = clone(first.swipe_info![0].extra || {});
        await h.handlers.get('MESSAGE_SWIPED')!(0);
        await h.drain();
    };
    await removeFirst();
    assert.equal(h.api.openingIndex(), 1);
    assert.equal(hero(accepted(await h.api.inspect())).hero.health, 60);
    h.ctx.chat = structuredClone(h.ctx.chat);
    h.ctx.chatMetadata = structuredClone(h.ctx.chatMetadata);
    await h.handlers.get('CHAT_CHANGED')!(); await h.drain();
    assert.equal(h.api.openingIndex(), 1);
    const first = h.ctx.chat[0];
    first.swipe_id = 1;
    first.extra = clone(first.swipe_info![1].extra || {});
    await h.handlers.get('MESSAGE_SWIPED')!(0); await h.drain();
    const previous = accepted(await h.api.inspect());
    assert.equal(h.api.openingIndex(), 2);
    await removeFirst();
    assert.equal(h.api.openingIndex(), 2);
    assert.deepEqual(accepted(await h.api.inspect()).state, previous.state);
});

test('a host that synchronizes the new greeting before deletion and reloads without a swipe event restores its own start', async t => {
    const h = runtimeHarness(greetingBundle()); t.after(() => h.cleanup()); await h.drain();
    selectGreeting(h, 0);
    accepted(await h.api.enable());
    h.message.swipes!.shift();
    h.message.swipe_info!.shift();
    h.message.extra = clone(h.message.swipe_info![0].extra || {});
    await h.handlers.get('MESSAGE_SWIPE_DELETED')!({ messageId: 0, swipeId: 0, newSwipeId: 0 });
    await h.drain();
    assert.equal(h.api.openingIndex(), 1);
    assert.equal(hero(accepted(await h.api.inspect())).hero.health, 60);
});

test('opening receipts survive ordinary undo, whole-floor replacement, and alternate invalidation', async () => {
    const h = harness(), bundle = greetingBundle();
    h.ctx.characters[0].data!.extensions![CARD_EXTENSION] = JSON.stringify(bundle);
    selectGreeting(h, 0);
    const adapter = h.exports.createHostAdapter(), service = createSettlementService(adapter);
    accepted(await service.enable());
    await assert.rejects(service.undo(), { code: 'nothing-to-undo' });
    await assert.rejects(service.apply([], { source: 'opening' }), { code: 'source-reserved' });
    const wound = [{ op: 'inc', path: ['hero', 'health'], delta: -1 }];
    for (let repeat = 0; repeat < 2; repeat++) {
        accepted(await service.apply(wound, { replace: true }));
        assert.equal(hero(accepted(await service.inspect())).hero.health, 32);
    }
    accepted(await service.undo());
    assert.equal(hero(accepted(await service.inspect())).hero.health, 33);
    accepted(await service.apply(wound));
    selectGreeting(h, 1);
    let change = adapter.selectionChange('swipe', 0);
    await service.restoreSelection(change.previous, change.next); accepted((await service.initializeOpening())!);
    accepted(await service.apply(wound));
    accepted(await service.rollback({ index: 0 }));
    assert.equal(hero(accepted(await service.inspect())).hero.health, 60);
    selectGreeting(h, 0); change = adapter.selectionChange('swipe', 0);
    await service.restoreSelection(change.previous, change.next);
    assert.equal(hero(accepted(await service.inspect())).hero.health, 33);
    assert.equal(adapter.capture().records[0].entries.length, 1);
});

test('an empty opening delta still owns its selected greeting and cannot be undone', async () => {
    const h = harness(), bundle = greetingBundle();
    bundle.definition = { ...bundle.definition, initial: { count: 0 }, openings: [{}, { count: 2 }], schema: {},
        access: [{ path: ['count'], direct: true, description: 'count' }], rules: [], actions: [], constraints: [], views: {} };
    h.ctx.characters[0].data!.extensions![CARD_EXTENSION] = JSON.stringify(bundle);
    selectGreeting(h, 0);
    const adapter = h.exports.createHostAdapter(), service = createSettlementService(adapter);
    accepted(await service.enable());
    assert.equal(adapter.capture().records[0].entries.length, 1);
    await assert.rejects(service.undo({ all: true }), { code: 'nothing-to-undo' });
    selectGreeting(h, 1);
    let change = adapter.selectionChange('swipe', 0);
    await service.restoreSelection(change.previous, change.next); await service.initializeOpening();
    assert.deepEqual(accepted(await service.inspect()).state, { count: 2 });
    selectGreeting(h, 0); change = adapter.selectionChange('swipe', 0);
    await service.restoreSelection(change.previous, change.next);
    assert.deepEqual(accepted(await service.inspect()).state, { count: 0 });
});

test('empty alternate greetings initialize and restore without model updates even with auto enabled', async t => {
    const bundle = greetingBundle();
    bundle.definition = { ...bundle.definition, initial: { count: 0 }, openings: [{}, {}, { count: 2 }], schema: {},
        access: [{ path: ['count'], direct: true, description: 'count' }], rules: [], actions: [], constraints: [], views: {} };
    const h = runtimeHarness(bundle); t.after(() => h.cleanup()); await h.drain();
    h.preferences.LittleWhiteBox.state3Updater.auto = true;
    const enabled = accepted(await h.api.enable());
    assert.ok(enabled.receipt && isOpeningReceipt(enabled.receipt));
    assert.equal(enabled.receipt.id, accepted(await h.api.inspect()).receipt!.id);
    for (const [swipeId, count] of [[1, 0], [2, 2], [0, 0], [1, 0]] as const) {
        selectGreeting(h, swipeId);
        await h.handlers.get('MESSAGE_SWIPED')!(0);
        await h.handlers.get('CHARACTER_MESSAGE_RENDERED')!(0); await h.drain();
        const inspected = accepted(await h.api.inspect());
        assert.deepEqual(inspected.state, { count });
        assert.ok(inspected.receipt && isOpeningReceipt(inspected.receipt));
        assert.equal(h.requests(), 0);
    }
    h.ctx.chat = JSON.parse(JSON.stringify(h.ctx.chat));
    h.ctx.chatMetadata = JSON.parse(JSON.stringify(h.ctx.chatMetadata));
    await h.handlers.get('CHAT_CHANGED')!(); await h.handlers.get('CHARACTER_MESSAGE_RENDERED')!(0); await h.drain();
    const snapshot = h.exports.createHostAdapter().capture();
    const projected = recordResult(snapshot.state, snapshot.records, 0)!;
    assert.ok(projected.receipt && isOpeningReceipt(projected.receipt));
    assert.deepEqual(projected.changes, []); assert.deepEqual(projected.actions, []);
    assert.equal(h.requests(), 0);
});

test('staged gameplay supersedes opening feedback and never labels subsequent replies as initialization', async t => {
    const h = runtimeHarness(greetingBundle()); t.after(() => h.cleanup()); await h.drain();
    const initialized = accepted(await h.api.enable());
    const staged = await h.api.stage();
    accepted(await staged.run([]));
    assert.equal(h.api.lastResult(), initialized, 'a preview must not replace live opening feedback');
    const committed = accepted(await staged.run([], { preview: false, source: modelSource('after') }));
    await h.handlers.get('SETTINGS_UPDATED')!();
    const currentStage = (index: number) => resultStage(h.rendered()!.results.find(item => item.index === index)?.result, 'after');
    assert.equal(currentStage(0), 'after');
    assert.equal(accepted(h.rendered()!.results.find(item => item.index === 0)!.result).receipt!.id, committed.receipt!.id);
    assert.equal(h.api.lastResult(), undefined, 'superseded feedback must not expose stale save or author actions');
    h.ctx.chat = JSON.parse(JSON.stringify(h.ctx.chat)); h.ctx.chatMetadata = JSON.parse(JSON.stringify(h.ctx.chatMetadata));
    await h.handlers.get('CHAT_CHANGED')!(); await h.drain();
    assert.equal(currentStage(0), 'after');
    for (const index of [2, 4]) {
        h.ctx.chat.push({ mes: 'player', is_user: true, extra: {} }, { mes: 'reply', extra: {} });
        await h.handlers.get('CHARACTER_MESSAGE_RENDERED')!(index); await h.drain();
        assert.equal(h.rendered()!.index, index);
        assert.equal(currentStage(index), 'after');
        accepted(await h.api.apply([], { index, source: modelSource('after') }));
        assert.equal(currentStage(index), 'after');
        assert.equal(h.rendered()!.results.some(item => item.index === index && item.result.ok && item.result.receipt && isOpeningReceipt(item.result.receipt)), false);
    }
});

test('a pending swipe restore keeps its receipt owner when native floor movement changes the index', async t => {
    const h = runtimeHarness(greetingBundle()); t.after(() => h.cleanup()); await h.drain();
    accepted(await h.api.enable());
    const reply: ChatMessage = { mes: 'reply', swipe_id: 0, swipes: ['reply', 'alternate'], swipe_info: [{ extra: {} }, { extra: {} }], extra: {} };
    h.ctx.chat.push(reply);
    accepted(await h.api.apply([], { source: modelSource('after') }));
    reply.swipe_id = 1; reply.mes = 'alternate'; reply.extra = {};
    await h.handlers.get('MESSAGE_SWIPED')!(1); await h.drain();
    accepted(await h.api.apply([], { source: modelSource('after') }));
    let started!: () => void, release!: () => void;
    const saving = new Promise<void>(resolve => { started = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    h.ctx.saveChat = async () => { started(); await gate; };
    reply.swipe_id = 0; reply.mes = 'reply'; reply.extra = clone(reply.swipe_info![0].extra!);
    await h.handlers.get('MESSAGE_SWIPED')!(1); await saving;
    h.ctx.chat.splice(0, 2, reply, h.message);
    await h.handlers.get('CHARACTER_MESSAGE_RENDERED')!(0);
    release(); await h.drain();
    h.ctx.chat.splice(0, 2, h.message, reply);
    await h.handlers.get('CHARACTER_MESSAGE_RENDERED')!(1); await h.drain();
    const shown = h.rendered()!.results.find(item => item.index === 1)!;
    assert.equal(resultStage(shown.result, shown.stage), 'after');
    assert.equal(accepted(shown.result).receipt!.source, modelSource('after'));
    assert.equal(accepted(await h.api.inspect()).receipt!.source, modelSource('after'));
});

test('rapid greeting swipes cancel stale pure initialization and preserve reopened progress', async t => {
    const gate = workerGate(), previousWorker = globalThis.Worker;
    globalThis.Worker = gate.Worker; t.after(() => { globalThis.Worker = previousWorker; });
    const bundle = greetingBundle();
    bundle.definition.functions = { starting: { reads: [], description: 'base health' } };
    bundle.functions.starting = '() => 60';
    bundle.definition.rules.find(rule => rule.id === 'base-health')!.value = { call: 'starting', args: [] };
    const h = runtimeHarness(bundle); t.after(() => h.cleanup()); await h.drain();
    selectGreeting(h, 0); accepted(await h.api.enable());
    gate.hold(); selectGreeting(h, 1);
    await h.handlers.get('MESSAGE_SWIPED')!(0); await gate.started;
    assert.throws(() => h.api.apply([]), { code: 'commit-busy' });
    selectGreeting(h, 2); await h.handlers.get('MESSAGE_SWIPED')!(0);
    gate.release(); await h.drain();
    assert.equal(hero(accepted(await h.api.inspect())).hero.health, 80);
    assert.equal(h.message.swipe_info![1].extra?.[CHAT_KEY], undefined);
    accepted(await h.api.apply([{ op: 'set', path: ['hero', 'health'], value: 17 }]));
    h.ctx.chat.splice(0, 1, clone(h.message)); h.ctx.chatMetadata = clone(h.ctx.chatMetadata);
    const progress = clone(h.ctx.chatMetadata), saved = h.saves();
    await h.handlers.get('CHAT_CHANGED')!(); await h.handlers.get('CHARACTER_MESSAGE_RENDERED')!(0); await h.drain();
    assert.deepEqual(h.ctx.chatMetadata, progress); assert.equal(h.saves(), saved);
    assert.equal(hero(accepted(await h.api.inspect())).hero.health, 17);
});

test('swiping during fresh-chat authorization retries the latest opening instead of leaving chat inactive', async t => {
    let announce!: () => void, release!: () => void, calls = 0;
    const started = new Promise<void>(resolve => { announce = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
    const h = runtimeHarness(greetingBundle(), '3.0', async () => true, false, async () => { if (++calls === 1) {announce(); await gate;} });
    t.after(() => {release(); h.cleanup();}); await h.drain(); selectGreeting(h, 0);
    const creating = h.handlers.get('CHAT_CREATED')!(); await started;
    selectGreeting(h, 1); await h.handlers.get('MESSAGE_SWIPED')!(0);
    // The new selection is allowed to initialize while the obsolete authorization still waits.
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(hero(accepted(await h.api.inspect())).hero.health, 60);
    release(); await creating; await h.drain();
    assert.equal(hero(accepted(await h.api.inspect())).hero.health, 60);
    assert.equal(h.message.swipe_info![0].extra?.[CHAT_KEY], undefined);
});

test('first generation waits for pending opening rules before the host can append its player message', async t => {
    const gate = workerGate(), previousWorker = globalThis.Worker;
    globalThis.Worker = gate.Worker; t.after(() => { globalThis.Worker = previousWorker; });
    const bundle = greetingBundle();
    bundle.definition.functions = { identity: { reads: [], description: 'base health' } };
    bundle.functions.identity = '() => 60';
    bundle.definition.rules.find(rule => rule.id === 'base-health')!.value = { call: 'identity', args: [] };
    const h = runtimeHarness(bundle); t.after(() => h.cleanup()); await h.drain(); selectGreeting(h, 0); accepted(await h.api.enable());
    gate.hold(); selectGreeting(h, 1); await h.handlers.get('MESSAGE_SWIPED')!(0); await gate.started;
    let prepared = false;
    const generation = Promise.resolve(h.handlers.get('GENERATION_STARTED')!('normal', {}, false)).then(() => {prepared = true;});
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(prepared, false);
    gate.release(); await generation; await h.drain();
    assert.equal(prepared, true); assert.equal(hero(accepted(await h.api.inspect())).hero.health, 60);
    assert.equal(h.requests(), 0);
});

test('failed opening initialization remains visible and cannot enter generation on the raw common baseline', async t => {
    const bundle = greetingBundle(); bundle.definition.openings![1] = { hero: { health: -10 } }; bundle.definition.updates = ['before', 'after'];
    for (const item of [...bundle.definition.actions, ...bundle.definition.access.filter(entry => entry.direct)]) {item.stages = ['after'];}
    const h = runtimeHarness(bundle, '3.0', async () => true, true); t.after(() => h.cleanup()); await h.drain(); selectGreeting(h, 0); accepted(await h.api.enable());
    selectGreeting(h, 1); await h.handlers.get('MESSAGE_SWIPED')!(0); await h.drain();
    assert.equal(h.api.lastResult()?.ok, false);
    assert.throws(() => h.api.apply([]), { code: 'commit-busy' });
    await assert.rejects(Promise.resolve(h.handlers.get('GENERATION_STARTED')!('normal', {}, false)));
    // SillyTavern catches event errors and still appends USER before invoking interceptors.
    h.ctx.chat.push({ mes: 'player turn', is_user: true });
    assert.deepEqual(await h.prepare(), { aborted: true });
    assert.throws(() => h.api.apply([]), { code: 'commit-busy' });
    const failedState = clone(h.ctx.chatMetadata), failedMessages = clone(h.ctx.chat);
    for (const run of [() => h.api.skipBefore(1), () => h.api.recomputeBefore(1), () => h.api.undoBefore(1)]) {
        await assert.rejects(Promise.resolve(run()), { code: 'commit-busy' });
    }
    assert.deepEqual(h.ctx.chatMetadata, failedState); assert.deepEqual(h.ctx.chat, failedMessages);
    assert.equal(h.api.lastResult()?.ok, false); assert.equal(h.requests(), 0);
    assert.equal(h.message.swipe_info![1].extra?.[CHAT_KEY], undefined);
    // Removing other successful greetings must not turn this failed greeting into a common start.
    for (const holder of h.message.swipe_info!) {delete holder.extra?.[CHAT_KEY];}
    for (const boundary of ['reload', 'mode']) {
        if (boundary === 'reload') {
            h.ctx.chatMetadata = clone(h.ctx.chatMetadata); h.ctx.chat.splice(0, h.ctx.chat.length, ...clone(h.ctx.chat));
            await h.handlers.get('CHAT_CHANGED')!();
        } else {
            for (const mode of ['2.0', '3.0']) {
                h.preferences.LittleWhiteBox.variablesMode = mode; await h.handlers.get('SETTINGS_UPDATED')!();
            }
        }
        await h.drain();
        await h.handlers.get('GENERATION_STARTED')!('normal', {}, false);
        assert.deepEqual(await h.prepare(), { aborted: true });
        assert.throws(() => h.api.apply([]), { code: 'commit-busy' });
    }
});

test('unconfirmed opening saves permit committed play and retry persistence without initializing twice', async t => {
    const h = runtimeHarness(greetingBundle(), '3.0', async () => true, true); t.after(() => h.cleanup()); await h.drain(); selectGreeting(h, 1);
    let saveCalls = 0;
    h.ctx.saveChat = async () => {saveCalls++; throw new Error('offline');};
    const result = accepted(await h.api.enable());
    assert.equal(result.committed, true); assert.equal(result.saved, false);
    const record = clone(h.message.extra![CHAT_KEY]), history = clone(h.ctx.chatMetadata[CHAT_KEY]);
    await h.handlers.get('GENERATION_STARTED')!('normal', {}, false);
    h.ctx.chat.push({ mes: 'player turn', is_user: true });
    assert.deepEqual(await h.prepare(), { aborted: false });
    assert.equal(hero(accepted(await h.api.inspect())).hero.health, 60);
    assert.equal(h.api.lastResult(), result); assert.equal(saveCalls, 1);
    h.ctx.saveChat = async () => {saveCalls++;};
    await h.api.retrySave();
    assert.equal(saveCalls, 2); assert.equal(accepted(h.api.lastResult()!).saved, true);
    assert.deepEqual(h.message.extra![CHAT_KEY], record); assert.deepEqual(h.ctx.chatMetadata[CHAT_KEY], history);
    assert.equal(h.requests(), 0);
});

test('opening-aware first enrollment requires greeting-only chat; failed enrollment blocks after-only dispatch without history', async t => {
    const h = harness(), bundle = greetingBundle();
    h.ctx.characters[0].data!.extensions![CARD_EXTENSION] = JSON.stringify(bundle);
    h.ctx.chat.push({ mes: 'already started', is_user: true });
    const before = clone(h.ctx.chatMetadata), service = createSettlementService(h.exports.createHostAdapter());
    await assert.rejects(service.enable(), { code: 'opening-start-required' });
    assert.deepEqual(h.ctx.chatMetadata, before); assert.equal(h.saves(), 0);
    const invalid = greetingBundle(); invalid.definition.openings![0] = { hero: { health: -1 } };
    const active = runtimeHarness(invalid, '3.0', async () => true, true); t.after(() => active.cleanup()); await active.drain();
    assert.equal((await active.api.enable()).ok, false);
    assert.equal(active.ctx.chatMetadata[CHAT_KEY], undefined);
    active.ctx.chat.push({ mes: 'player turn', is_user: true });
    assert.deepEqual(await active.prepare(), { aborted: true });
    active.ctx.chatMetadata = clone(active.ctx.chatMetadata); active.ctx.chat.splice(0, active.ctx.chat.length, ...clone(active.ctx.chat));
    await active.handlers.get('CHAT_CHANGED')!(); await active.drain();
    assert.deepEqual(await active.prepare(), { aborted: true });
    assert.equal(active.requests(), 0);
});

// O7: adding opening values to an enabled conversation preserves progress and permits play,
// including a conversation without receipts (cost: a chat that cannot continue).
test('adding openings preserves enabled chats with no receipts or receipts on any floor', async t => {
    for (const receipts of ['none', 'greeting', 'later']) {
        const h = runtimeHarness(equipmentExample(), '3.0', async () => true, true); t.after(() => h.cleanup()); await h.drain();
        accepted(await h.api.enable());
        if (receipts !== 'greeting') {h.ctx.chat.push({ mes: 'previous player turn', is_user: true }, { mes: 'previous reply', extra: {} });}
        if (receipts !== 'none') {accepted(await h.api.apply([{ op: 'set', path: ['hero', 'health'], value: 17 }]));}
        else {h.ctx.chatMetadata.variables = { ...h.ctx.chatMetadata.variables as object, hero: JSON.stringify({ ...hero(accepted(await h.api.inspect())).hero, health: 17 }) };}
        h.ctx.chat.push({ mes: 'player turn', is_user: true });
        h.ctx.characters[0].data!.extensions![CARD_EXTENSION] = JSON.stringify(greetingBundle());
        const progress = clone(h.ctx.chatMetadata), saves = h.saves();
        await h.handlers.get('CHAT_CHANGED')!(); await h.drain();
        assert.deepEqual(await h.prepare(), { aborted: false });
        assert.equal(hero(accepted(await h.api.inspect())).hero.health, 17);
        assert.deepEqual(h.ctx.chatMetadata, progress); assert.equal(h.saves(), saves);
        accepted(await h.api.apply([{ op: 'inc', path: ['hero', 'health'], delta: -1 }]));
        assert.equal(hero(accepted(await h.api.inspect())).hero.health, 16);
        h.ctx.chatMetadata = clone(h.ctx.chatMetadata); h.ctx.chat.splice(0, h.ctx.chat.length, ...clone(h.ctx.chat));
        await h.handlers.get('CHAT_CHANGED')!(); await h.drain();
        assert.deepEqual(await h.prepare(), { aborted: false });
        assert.equal(hero(accepted(await h.api.inspect())).hero.health, 16);
    }
});

// O7: even a greeting-only common-start chat keeps its progress when opening rules are added.
// Cost: reset progress or a chat that cannot continue.
test('adding openings to an enabled greeting does not initialize it again', async t => {
    for (const health of [33, -10]) {
        const h = runtimeHarness(equipmentExample(), '3.0', async () => true, true); t.after(() => h.cleanup()); await h.drain();
        accepted(await h.api.enable());
        const bundle = equipmentExample(); bundle.definition.openings = [{ hero: { health } }];
        h.ctx.characters[0].data!.extensions![CARD_EXTENSION] = JSON.stringify(bundle);
        const progress = clone(h.ctx.chatMetadata), saves = h.saves();
        await h.handlers.get('GENERATION_STARTED')!('normal', {}, false);
        assert.deepEqual(h.ctx.chatMetadata, progress); assert.equal(h.saves(), saves);
        h.ctx.chat.push({ mes: 'player turn', is_user: true });
        assert.deepEqual(await h.prepare(), { aborted: false });
        assert.equal(hero(accepted(await h.api.inspect())).hero.health, 80);
    }
});

// O7: loading an existing format-2 save preserves progress and converts only once.
// Fixture: history metadata from the isolated 1.18 reproduction, with no chat text or user data.
test('format-2 chat histories are normalized once at load without saving or recalculating progress', () => {
    const stored = JSON.parse(readFileSync(new URL('./fixtures/history-v2.json', import.meta.url), 'utf8'));
    for (const opening of [false, true]) {
        const h = harness();
        h.ctx.chatMetadata = { variables: { hero: '{"health":80,"amulet":true,"baseHealth":60,"maxHealth":100,"condition":"受伤"}' }, [CHAT_KEY]: clone(stored) };
        if (opening) {h.message.swipe_info!.push({ extra: { [CHAT_KEY]: { entries: [{ id: 'opening', revision: 1, source: 'opening', delta: undefined, actions: [] }] } } });}
        const variables = clone(h.ctx.chatMetadata.variables), records = clone(h.ctx.chat);
        const adapter = h.exports.createHostAdapter(), history = h.ctx.chatMetadata[CHAT_KEY] as History;
        assert.deepEqual(history, { ...stored, format: 3, openingMode: opening ? 'per-swipe' : 'common' });
        adapter.capture(); adapter.remember();
        assert.equal(h.ctx.chatMetadata[CHAT_KEY], history);
        assert.deepEqual(h.ctx.chatMetadata.variables, variables); assert.deepEqual(h.ctx.chat, records); assert.equal(h.saves(), 0);
    }
});

// P3: active host saves finish before a settlement confirms its newer state.
// Cost: an older disk write silently erases confirmed progress.
test('settlement persistence participates in the native save queue', async () => {
    const h = harness(), adapter = h.exports.createHostAdapter(), service = createSettlementService(adapter);
    accepted(await service.enable());
    let disk = clone(h.ctx.chatMetadata), release!: () => void;
    const old = clone(disk), gate = new Promise<void>(resolve => {release = resolve;});
    const nativeSave = gate.then(() => {disk = old;});
    h.io.saveChat = async () => {disk = clone(h.ctx.chatMetadata);};
    h.ctx.saveChat = async () => {await nativeSave; await h.io.saveChat();};
    h.io.fetch = async () => ({ ok: true, json: async () => [{ chat_metadata: clone(disk) }] });
    let finished = false;
    const pending = service.apply([{ op: 'set', path: ['hero', 'health'], value: 20 }]).then(result => {finished = true; return result;});
    try {
        await new Promise<void>(resolve => setImmediate(resolve));
        assert.equal(finished, false);
    } finally {release();}
    assert.equal(accepted(await pending).saved, true);
    await nativeSave;
    assert.equal((readVariables(disk.variables as Record<string, unknown>).hero as { health: number }).health, 20);
});

test('pending overswipe placeholders cannot initialize or fabricate native greeting holders', async () => {
    const h = harness(); h.ctx.characters[0].data!.extensions![CARD_EXTENSION] = JSON.stringify(greetingBundle()); selectGreeting(h, 0);
    h.message.swipe_id = h.message.swipes!.length; h.message.extra = {};
    const adapter = h.exports.createHostAdapter(), service = createSettlementService(adapter);
    assert.equal(adapter.capture(0).opening, false);
    await assert.rejects(service.enable(), { code: 'opening-start-required' });
    assert.equal(h.message.swipe_info!.length, 4); assert.equal(h.saves(), 0);
    selectGreeting(h, 0); accepted(await service.enable());
    assert.equal(hero(accepted(await service.inspect())).hero.health, 33);
});

test('opening initialization cannot write after a chat reload, cross-chat switch, or a newly appended player turn', async () => {
    for (const boundary of ['reload', 'chat', 'send']) {
        let announce!: () => void, release!: () => void;
        const started = new Promise<void>(resolve => {announce = resolve;}), gate = new Promise<void>(resolve => {release = resolve;});
        const h = harness(), bundle = greetingBundle();
        h.ctx.characters[0].data!.extensions![CARD_EXTENSION] = JSON.stringify(bundle); selectGreeting(h, 0);
        const adapter = h.exports.createHostAdapter(), service = createSettlementService(adapter, {
            requestAuthorization: async () => {announce(); await gate;}, authorize: async () => {}, context: () => ({}), passage: () => '',
        });
        const pending = service.enable(); await started;
        if (boundary === 'reload') {h.ctx.chatMetadata = clone(h.ctx.chatMetadata); h.ctx.chat.splice(0, 1, clone(h.message));}
        if (boundary === 'chat') {h.ctx.chatId = 'another'; h.ctx.chatMetadata = { variables: { neighbor: 'another' } };}
        if (boundary === 'send') {h.ctx.chat.push({ mes: 'player turn', is_user: true });}
        const untouched = clone(h.ctx.chatMetadata); release();
        await assert.rejects(pending, { code: 'stale-target' });
        assert.deepEqual(h.ctx.chatMetadata, untouched); assert.equal(h.saves(), 0);
    }
});
