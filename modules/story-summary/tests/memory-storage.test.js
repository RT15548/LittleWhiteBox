import { createTestModuleUrl } from './helpers/bundle-module.js';
// Real summary/anchor/history transaction, HTTP confirmation and IndexedDB boundary.
// Protects import undo, source retirement and ambiguous saves; no model calls or source-text assertions.
import assert from 'node:assert/strict';
import { beforeEach, after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { applyGraphChoices, relationGraph } from '../data/relation-graph.js';
import { runInNewContext } from 'node:vm';
import { parse } from 'acorn';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { setImmediate } from 'node:timers';
import path from 'node:path';
import { build } from 'esbuild';
import 'fake-indexeddb/auto';
import { maintenanceFixture, joinedEventPatch } from './fixtures/memory-maintenance.js';
import { memoryPolicy } from '../data/memory-policy.js';
import { entry } from './helpers/story-summary-entry.js';
import { hostSaveEntry, hostSaveVersions } from './helpers/host-save-entry.js';
import { createHideStateController, HIDE_OWNERSHIP_CLAIMED_KEY } from '../hide-state.js';
import { memorySaveError } from '../data/memory-copy.js';
import { shouldNotifyMemoryFailure } from '../user-feedback.js';
import * as vectorWrites from '../vector/runtime/maintenance-coordinator.js';
import { createAbortError, throwIfSignalAborted } from '../../../shared/common/abort-utils.js';
import { savedChatWithGroupHeader } from '../../../shared/common/saved-chat-reader.js';
import { METADATA_CONFIRMATION_TIMEOUT_MS, readSavedHeaderWithRetry } from '../data/metadata-confirmation.js';
import { getOpeningFloors, setOpeningFloors } from '../data/summary-opening.js';
import { getAutoSummaryPlan } from '../generate/summary-trigger.js';
import { SUMMARY_FEEDBACK_COPY } from '../feedback-copy.js';
import { summaryFailureReason } from '../summary-failure.js';
import { createSummaryDiagnostics } from '../summary-diagnostics.js';
import { getChatIdentity } from '../data/chat-identity.js';
import { applySummarySectionEdit } from '../data/section-edits.js';
import { projectEditedSummaryEvents } from '../data/events.js';
import { stampEditedCharacters } from '../data/character-edits.js';
import { sameMemory } from '../maintenance/domain.js';
import { createMetrics } from '../vector/retrieval/metrics.js';
import { createEmbeddingFailureError } from '../vector/llm/embedding-failure.js';
import { buildRAggregateText } from '../vector/pipeline/state-vector-input.js';
import { createDreamSourcePlan } from '../dream/source-plan.js';
import { readDreamMessageExcerpt } from '../dream/message-source.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const previousSessionStorage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
const sessionEntries = new Map();
Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    get length() { return sessionEntries.size; },
    key(index) { return [...sessionEntries.keys()][index] ?? null; },
    getItem(key) { return sessionEntries.get(String(key)) ?? null; },
    setItem(key, value) { sessionEntries.set(String(key), String(value)); },
    removeItem(key) { sessionEntries.delete(String(key)); },
} });
after(() => {
    if (previousSessionStorage) Object.defineProperty(globalThis, 'sessionStorage', previousSessionStorage);
    else delete globalThis.sessionStorage;
});
const host = globalThis.__memoryStorageTest = { metadata: {}, context: {} };
const shims = {
    'memory-context.js': 'export const getContext=()=>globalThis.__memoryStorageTest.context;',
    'extensions.js': 'export const getContext=()=>globalThis.__memoryStorageTest.context;',
    'script.js': 'export let chat_metadata=globalThis.__memoryStorageTest.metadata; export function reload(){chat_metadata=globalThis.__memoryStorageTest.metadata;} export const getRequestHeaders=()=>({});',
    'debug-core.js': 'export const xbLog={isEnabled:()=>true,info(){},warn(){},error(){},debug(){}};',
    'runtime.js': 'export const applyRecallRuntimeMutationBestEffort=(chatId,change)=>globalThis.__memoryStorageTest.mutations.push({chatId,...change}); export const clearRecallRuntime=async()=>{}; export const refreshRecallRuntime=async()=>{};',
    'lexical-index.js': 'export const invalidateLexicalIndex=()=>{};',
    'modules/story-summary/data/config.js': 'export const getTextFilterRules=()=>[]; export const getVectorConfig=()=>globalThis.__memoryStorageTest.vectorConfig; export const getSummaryPanelConfig=()=>({memoryMaintenanceEnabled:false,trigger:{delayFloors:globalThis.__memoryStorageTest.delayFloors},ui:{hideSummarized:true,keepVisibleCount:0}}); export const getSettings=()=>({storySummary:{enabled:true}}); export const DEFAULT_MEMORY_PROMPT_TEMPLATE="{$剧情记忆}";',
    'modules/story-summary/generate/llm.js': 'export const generateSummary=(...args)=>globalThis.__memoryStorageTest.generate(...args); export function parseSummaryJson(raw){try{return JSON.parse(raw);}catch{return null;}} export const isSummaryGenerationCancelledError=()=>false;',
    'modules/story-summary/maintenance/runner.js': 'export const createSharedMemoryAgent=()=>{throw Error("unexpected Agent request");}; export const runMemoryAgent=createSharedMemoryAgent; let sequence=0; export const memoryRunId=()=>"memory-storage-test-"+(++sequence);',
    'modules/story-summary/vector/utils/embedder.js': 'export const getEngineFingerprint=()=>"test-engine"; export const embed=(texts)=>globalThis.__memoryStorageTest.embed(texts);',
    'modules/story-summary/vector/llm/siliconflow.js': 'export const embed=(texts)=>globalThis.__memoryStorageTest.embed(texts);',
    'modules/story-summary/vector/llm/atom-extraction.js': 'export const extractAtomsForRound=(...args)=>globalThis.__memoryStorageTest.extract(...args);',
    'shared/common/async-errors.js': 'export const observeBackgroundTask=task=>globalThis.__memoryStorageTest.background.push(Promise.resolve(task).catch(error=>{globalThis.__memoryStorageTest.backgroundErrors.push(error);}));',
    'modules/story-summary/vector/retrieval/recall.js': 'export const recallMemory=(...args)=>globalThis.__memoryStorageTest.recall(...args); export const hydrateDirectEvidence=()=>{throw Error("unexpected hydration");}; export const releaseDirectEvidenceContext=async()=>{};',
};
const bundled = await build({
    stdin: { resolveDir: root, contents: [
        "export * from './modules/story-summary/data/store.js';",
        "export * from './modules/story-summary/data/memory-commit.js';",
        "export * from './modules/story-summary/data/summary-import.js';",
        "export { normalizeCharacterAliases, replaceCharacterAliases } from './modules/story-summary/data/character-aliases.js';",
        "export * from './modules/story-summary/data/summary-history.js';",
        "export * from './modules/story-summary/data/anchor-extraction.js';",
        "export * from './modules/story-summary/data/anchor-invalidation.js';",
        "export * from './modules/story-summary/data/message-sources.js';",
        "export * from './modules/story-summary/data/source-sync.js';",
        "export { applySourceOperations } from './modules/story-summary/vector/storage/source-operation.js';",
        "export * from './modules/story-summary/maintenance/domain.js';",
        "export * from './modules/story-summary/maintenance/history.js';",
        "export { repairMaintenanceIndexes } from './modules/story-summary/maintenance/indexes.js';",
        "export * from './modules/story-summary/maintenance/ranges.js';",
        "export * from './modules/story-summary/maintenance/session.js';",
        "export * from './modules/story-summary/maintenance/commit.js';",
        "export * from './modules/story-summary/maintenance/host.js';",
        "export * from './modules/story-summary/generate/generator.js';",
        "export { buildVectorPromptText, buildVectorPromptForReplay } from './modules/story-summary/generate/prompt.js';",
        "export { chunkMessage } from './modules/story-summary/vector/pipeline/chunk-text.js';",
        "export { collectChunkMaterials } from './modules/story-summary/vector/pipeline/chunk-materials.js';",
        "export { repairMissingChunks } from './modules/story-summary/vector/pipeline/chunk-repair.js';",
        "export { checkVectorCacheConsistency, createVectorPackage, restoreVectorPackage } from './modules/story-summary/vector/storage/package/service.js';",
        "export { inputDigest } from './modules/story-summary/vector/utils/vector-input-digest.js';",
        "export { incrementalExtractAtoms, getAnchorStats, vectorizeMissingStateAtoms } from './modules/story-summary/vector/pipeline/state-integration.js';",
        "export * from './modules/story-summary/vector/storage/state-store.js';",
        "export { initStateIntegration } from './modules/story-summary/vector/pipeline/state-integration.js';",
        "export { db, stateVectorsTable, chunksTable, chunkVectorsTable, metaTable } from './modules/story-summary/data/db.js';",
        "export { deleteChunksFromFloor, deleteChunksAtFloor, updateMeta, clearAllChunks, clearEventVectors, saveChunks, saveChunkVectors, getAllChunks } from './modules/story-summary/vector/storage/chunk-store.js';",
        "export { readMemorySources, projectSummarySources } from './modules/story-summary/data/source-read.js';",
        "export { reload } from 'script.js';",
    ].join('\n') },
    bundle: true, write: false, format: 'esm', platform: 'node',
    plugins: [{ name: 'host-boundaries', setup(api) {
        api.onResolve({ filter: /.*/ }, args => {
            const relative = path.relative(root, path.resolve(args.resolveDir, args.path)).replaceAll('\\', '/');
            const key = Object.hasOwn(shims, relative) ? relative : path.basename(args.path);
            return Object.hasOwn(shims, key) ? { path: key, namespace: 'host' } : null;
        });
        api.onLoad({ filter: /.*/, namespace: 'host' }, args => ({ contents: shims[args.path], resolveDir: root }));
    } }],
});
// eslint-disable-next-line no-unsanitized/method -- Generated local test bundle, never external code.
const mod = await import(await createTestModuleUrl(bundled.outputFiles[0].text));
const originalFetch = globalThis.fetch;
after(() => { mod.db.close(); globalThis.fetch = originalFetch; delete globalThis.__memoryStorageTest; delete globalThis.LWB_StateRollbackHook; });
const ext = () => host.metadata.extensions.LittleWhiteBox;
const disk = () => host.files.get(host.context.chatId).extensions.LittleWhiteBox;

beforeEach(async t => {
    sessionEntries.clear();
    host.delayFloors = 0;
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const expireReadback = () => {
        // Transport-failure integration cases advance the real transaction's
        // deadline; retry timing itself is covered by metadata-confirmation tests.
        setImmediate(() => t.mock.timers.tick(10_000));
    };
    for (const table of mod.db.tables) await table.clear();
    const fixture = maintenanceFixture();
    Object.assign(host, { fixture, mode: 'save', expireReadback: false, reads: 0, writes: 0, mutations: [], background: [], backgroundErrors: [], afterSave: null, files: new Map(), metadata: { extensions: { LittleWhiteBox: {} } } });
    host.vectorConfig = { enabled: false, embeddingApi: {} };
    host.generate = () => assert.fail('unexpected summary request');
    host.extract = () => assert.fail('unexpected anchor request');
    host.embed = () => assert.fail('unexpected embedding request');
    host.recall = () => assert.fail('unexpected recall request');
    host.context = { ...fixture, characterId: 0, characters: [{ name: '角色', chat: fixture.chatId, avatar: 'fixture.png' }],
        saveMetadata: async () => {
            host.writes++;
            if (host.mode !== 'old') host.files.set(host.context.chatId, structuredClone(host.metadata));
            await host.afterSave?.();
            if (host.mode === 'throw_after' || host.mode === 'old') throw new Error('transport');
        },
    };
    host.files.set(fixture.chatId, structuredClone(host.metadata));
    globalThis.fetch = async (url, request) => {
        host.reads++;
        if (host.mode === 'read_fail') { expireReadback(); throw new Error('read offline'); }
        if (['old', 'different'].includes(host.mode) || host.expireReadback) expireReadback();
        const key = JSON.parse(request.body).file_name;
        return new Response(JSON.stringify([{ chat_metadata: host.files.get(key) }]));
    };
    mod.reload();
    mod.getSummaryStore();
});

test('one delay covers anchors, raw vectors and L2; stopping or raising it never buys or trims the tail', async () => {
    host.delayFloors = 2;
    const { chatId, chat } = host.context;
    host.vectorConfig = { enabled: true, embeddingApi: { key: 'fixture' } };
    host.embed = texts => texts.map(() => [1, 0]);
    const repair = () => mod.repairMissingChunks({ chatId, chat, vectorConfig: host.vectorConfig });
    assert.equal((await mod.getAnchorStats()).total, 11);
    assert.equal(mod.buildIncrementalSlice(23, -1, 100, host.delayFloors).endMesId, 21);
    assert.equal((await repair()).success, true);
    assert.equal((await mod.metaTable.get(chatId)).lastChunkFloor, 21);
    assert.equal(await mod.chunkVectorsTable.count(), 22);
    host.delayFloors = 5;
    host.embed = () => assert.fail('raising the delay must not repurchase old inputs');
    await repair();
    assert.equal(await mod.chunkVectorsTable.count(), 22);
    assert.equal((await mod.metaTable.get(chatId)).lastChunkFloor, 21);
    host.delayFloors = 2;
    chat.push({ mes: 'newest', is_user: true });
    const batches = [];
    host.embed = texts => { batches.push(...texts); return texts.map(() => [1, 0]); };
    await repair();
    assert.equal(batches.length, 1);
    assert.equal((await mod.metaTable.get(chatId)).lastChunkFloor, 22);
    assert.equal(await mod.chunkVectorsTable.count(), 23);
});

async function importFixture() {
    const next = mod.prepareImportedSummary(mod.readSummaryMemory(), host.fixture.json, host.fixture.cutoff);
    await mod.commitSummaryMemory(host.context.chatId, next);
    return structuredClone(ext().storySummary.json);
}

// An empty summary still belongs to the chat: manual additions must reach its file.
test('the empty panel can create the first person after clearing a summary', async () => {
    await importFixture();
    await mod.clearSummaryData(host.context.chatId);
    let frame;
    const panel = entry(['sendFrameFullData', 'saveRelationGraph', 'buildFramePayload', 'getCurrentFloorHint'], {
        ...mod, structuredClone, getChatIdentity, applyGraphChoices, throwIfSignalAborted,
        getContext: () => host.context, runVectorWriteTask: vectorWrites.runVectorWriteTask,
        VECTOR_WRITE_SCOPES: vectorWrites.VECTOR_WRITE_SCOPES, postToFrame: value => { frame = value; },
        applySummarySectionEdit, stampEditedCharacters, sameMemory, cancelActiveSummaryExecution() {}, cancelRecallAndClearPrompt() {},
    });
    panel.sendFrameFullData(disk().storySummary, host.context.chat.length);
    const empty = { main: [], relationships: [] };
    await panel.saveRelationGraph(frame.payload.chatIdentity, [],
        { previous: empty, data: { ...empty, main: [{ name: '队长' }] } });
    assert.equal(disk().storySummary.json.characters.main[0].name, '队长');
    assert.deepEqual(relationGraph(frame.payload).people.map(person => person.name), ['队长']);
});

// Removing a graph person must survive a confirmed save and later summaries without
// deleting history. An abandoned/failed/cross-chat save must never alter another graph.
test('relationship graph choices are confirmed per chat without editing historical memory', async () => {
    const person = '桥头守卫';
    host.fixture.json.events[0].participants.push(person);
    host.fixture.json.facts.push({ id: 'graph-link', s: '夏实', p: '对旅人的看法', o: '朋友', since: 3 });
    const original = await importFixture();
    const panel = entry(['saveRelationGraph', 'buildFramePayload'], {
        ...mod, structuredClone, getChatIdentity, applyGraphChoices, throwIfSignalAborted,
        getContext: () => host.context, runVectorWriteTask: vectorWrites.runVectorWriteTask,
        VECTOR_WRITE_SCOPES: vectorWrites.VECTOR_WRITE_SCOPES, postToFrame() {},
    });
    const graph = () => relationGraph(panel.buildFramePayload(disk().storySummary));
    const identity = getChatIdentity(host.context);
    const change = (name, visible, owner = identity) => panel.saveRelationGraph(owner, [{ name, visible }]);
    const shown = name => graph().people.some(p => p.name === name);
    const endpoint = original.facts.find(f => mod.extractRelationshipsFromFacts([f]).length).s;
    assert.ok(shown(person) && shown(endpoint));
    await change(person, false);
    await change(endpoint, false);
    assert.ok(!shown(person) && !shown(endpoint));
    assert.ok(graph().relationships.every(r => r.from !== endpoint && r.to !== endpoint));
    assert.deepEqual(disk().storySummary.json, original);
    const reads = host.writes;
    await change(person, false);
    assert.equal(host.writes, reads);
    await assert.rejects(change(person, true, identity + 'other'), { code: 'summary_chat_changed_before_save' });
    host.mode = 'old';
    await assert.rejects(change(person, true));
    assert.ok(!shown(person));
    host.mode = 'save';
    host.context.chat.push({ mes: '守卫交班了。', is_user: true }, { mes: '伙伴见到了守卫。', is_user: false });
    host.generate = async () => JSON.stringify({ events: [], newCharacters: [person],
        factUpdates: [{ s: '伙伴', p: '对桥头守卫的看法', o: '可靠', isState: false, trend: '投缘' }] });
    const generation = await mod.runSummaryGeneration(25, { trigger: { delayFloors: 0 } });
    assert.ok(generation.success && !generation.noContent, generation.error?.cause?.message || JSON.stringify(generation));
    assert.equal(disk().storySummary.lastSummarizedMesId, 25);
    assert.ok(!shown(person) && !shown(endpoint));
    assert.equal((await mod.rollbackSummaryOnce(host.context.chatId)).success, true);
    assert.ok(!shown(person) && !shown(endpoint));
    const next = mod.readSummaryMemory();
    next.storySummary.json.events[0].participants.push('新面孔');
    next.storySummary.json.characterAliases.push({ from: person, to: '队长', evidence: '身份揭晓' });
    await mod.commitSummaryMemory(host.context.chatId, next);
    assert.ok(!shown('队长') && shown('新面孔'));
    await change('队长', true);
    assert.ok(shown('队长') && !shown(endpoint));
    await change('队长', false);
    const unlinked = mod.readSummaryMemory();
    unlinked.storySummary.json.characters.main.push({ name: '队长' });
    unlinked.storySummary.json.characterAliases = unlinked.storySummary.json.characterAliases.filter(alias => alias.from !== person);
    await mod.commitSummaryMemory(host.context.chatId, unlinked);
    assert.ok(!shown('队长') && shown(person));
    await change('队长', true);
    const imported = mod.prepareImportedSummary(mod.readSummaryMemory(), original, host.fixture.cutoff);
    assert.equal(imported.storySummary.removedGraphPeople, undefined);
    const owner = host.context;
    host.context = { ...owner, chatId: 'another-chat', characters: [{ ...owner.characters[0], chat: 'another-chat' }] };
    host.metadata = { extensions: { LittleWhiteBox: {} } };
    host.files.set(host.context.chatId, structuredClone(host.metadata));
    mod.reload(); await importFixture();
    assert.ok(shown(person) && shown(endpoint));
    assert.deepEqual(host.files.get(owner.chatId).extensions.LittleWhiteBox.storySummary.removedGraphPeople, [endpoint]);
    host.context = owner;
    host.metadata = structuredClone(host.files.get(owner.chatId)); mod.reload();
    await mod.clearSummaryData(host.context.chatId);
    assert.equal(disk().storySummary.removedGraphPeople, undefined);
});

// Acceptance: the opening never buys a summary or shifts the real floor numbers.
// Cost: premature paid calls, skipped dialogue after rollback, or wrong source references.
test('manual and automatic summaries keep the opening outside the batch and preserve progress', async () => {
    const context = host.context;
    context.chatMetadata = host.metadata;
    context.chat = Array.from({ length: 27 }, (_, i) => ({ mes: `line-${i + 1}`, is_user: i % 2 === 1 }));
    const trigger = { enabled: true, timing: 'after_ai', interval: 20, delayFloors: 2 };
    const automatic = chat => getAutoSummaryPlan(chat, -1, trigger, trigger.timing, host.metadata);
    setOpeningFloors(host.metadata, 100);
    assert.equal((await mod.runSummaryGeneration(26, { trigger })).noContent, true);
    assert.equal(automatic(context.chat).triggered, false);
    setOpeningFloors(host.metadata, 5);
    assert.equal(automatic(context.chat.slice(0, 26)).triggered, false);
    const { target, triggered } = automatic(context.chat);
    assert.equal(triggered, true);
    let sent;
    host.generate = request => {
        sent = request.newHistoryText;
        return JSON.stringify({ events: [], factUpdates: [{ s: '旅人', p: '行程', o: '出发', isState: false }] });
    };
    assert.equal((await mod.runSummaryGeneration(target, { trigger })).committed, true);
    assert.deepEqual([...sent.matchAll(/^#(\d+) /gm)].map(m => Number(m[1])), Array.from({ length: 20 }, (_, i) => i + 6));
    assert.equal(disk().storySummary.lastSummarizedMesId, 24);
    assert.equal((await mod.rollbackSummaryOnce(context.chatId)).success, true);
    assert.equal(disk().storySummary.lastSummarizedMesId, -1);
    assert.deepEqual(mod.buildIncrementalSlice(26, -1, 2).sourceFloors, [5, 6]);
    const panel = summaryExecutionHarness();
    await panel.sendFrameBaseData({ lastSummarizedMesId: 77 }, 80);
    const stats = panel.messages.at(-1).stats;
    assert.equal(stats.summarizedUpTo, 78);
    assert.equal(stats.pendingFloors, 2);
    await panel.sendFrameBaseData({}, 3);
    assert.equal(panel.messages.at(-1).stats.pendingFloors, 0);
});

async function openingPanel() {
    await importFixture();
    const context = host.context;
    context.chatMetadata = host.metadata;
    context.getRequestHeaders = () => ({});
    ext()[HIDE_OWNERSHIP_CLAIMED_KEY] = true;
    context.chat[2].is_system = true;
    const visibility = memoryVisibility();
    await visibility.applyHideState();
    const saved = [], invalidations = [];
    const panel = entry(['changeOpeningFloors'], {
        getContext: () => host.context, getChatIdentity, chatSummaryStateChanging: false,
        savedChatWithGroupHeader, readSavedHeaderWithRetry,
        isSummaryGenerating: () => false, assertMemoryWritable: mod.assertMemoryWritable,
        applyHideState: visibility.applyHideState, getPublishedSummaryStore: mod.getSummaryStore,
        cancelRecallAndClearPrompt: reason => invalidations.push(reason), sendFrameBaseData() {},
        async saveChatSummaryState(ctx) {
            await ctx.saveMetadata();
            saved.push(structuredClone(ctx.chat));
        },
    });
    return { panel, identity: getChatIdentity(context), context, saved, invalidations };
}

// Acceptance: a rejected change restores the original chat's setting and flags.
// Cost: exposing hidden text or silently losing the user's opening on reload.
test('opening changes persist with owned flags, revert on failure and ignore another chat', async () => {
    const { panel, identity, context, saved, invalidations } = await openingPanel();
    await panel.changeOpeningFloors(identity, 5);
    assert.equal(getOpeningFloors(host.files.get(context.chatId)), 5);
    assert.deepEqual(saved[0].slice(0, 6).map(m => !!m.is_system), [false, false, true, false, false, true]);
    assert.equal(invalidations.length, 1);
    host.mode = 'old';
    await assert.rejects(panel.changeOpeningFloors(identity, 0));
    assert.deepEqual(context.chat, saved[0]);
    assert.equal(getOpeningFloors(host.metadata), 5);
    host.mode = 'save';
    await panel.changeOpeningFloors(identity + 'other', 0);
    assert.equal(getOpeningFloors(host.metadata), 5);
    await mod.clearSummaryData(context.chatId);
    assert.equal(getOpeningFloors(host.files.get(context.chatId)), 5);
    await panel.changeOpeningFloors(identity, 0);
    assert.equal(getOpeningFloors(host.files.get(context.chatId)), 0);
});

// Acceptance: a lost receipt retries only the read and keeps the new opening.
// Cost: a later host save could silently overwrite an already saved preference.
test('opening readback recovers once or reports uncertainty without reverting visibility or resaving', async () => {
    const { panel, identity, context } = await openingPanel();
    const { reads, writes } = host;
    host.mode = 'throw_after';
    await panel.changeOpeningFloors(identity, 3);
    assert.equal(getOpeningFloors(host.metadata), 3);
    host.mode = 'read_fail';
    const retrying = panel.changeOpeningFloors(identity, 5);
    await nextTurn();
    host.mode = 'save';
    await retrying;
    assert.equal(host.reads - reads, 3);
    assert.equal(host.writes - writes, 2);
    assert.equal(getOpeningFloors(host.metadata), 5);

    host.mode = 'read_fail';
    await assert.rejects(panel.changeOpeningFloors(identity, 8), { code: 'metadata_save_unconfirmed', uncertain: true });
    await nextTurn();
    assert.equal(host.reads - reads, 5);
    assert.equal(host.writes - writes, 3);
    assert.equal(getOpeningFloors(host.metadata), 8);
    assert.equal(getOpeningFloors(host.files.get(context.chatId)), 8);
    assert.equal(context.chat[7].is_system, false);
    assert.equal(context.chat[2].is_system, true);
});

// Acceptance: a legacy group must verify the original chat, not the group's
// newly active chat. Cost: reverting a successful save or accepting a wrong one.
test('opening readback follows a headerless group file after switching chats', async () => {
    const metadata = {};
    setOpeningFloors(metadata, 5);
    const context = { chatId: 'scoped', groupId: 'group', hostChatId: 'first' };
    const read = savedChatWithGroupHeader(context, () => ({}), async url => new Response(JSON.stringify(
        url === '/api/chats/group/get' ? [{ mes: 'opening' }]
            : [{ id: 'group', chat_id: 'second', chat_metadata: {}, past_metadata: { first: metadata } }],
    )));
    context.hostChatId = 'second';
    const [row] = await read();
    assert.equal(getOpeningFloors(row.chat_metadata), 5);
});

// Acceptance: hidden variants occupy their original floors but supply no new
// source. Unhide is observed at the next read, without rewriting past memory.
// Cost: unwanted text silently reaches a model, or stored memories are lost.
test('L2 skips floors 37/39, preserves numbering, and keeps past memory intact', async () => {
    host.context.chat = Array.from({ length: 62 }, (_, floor) => ({ mes: `floor-${floor + 1}-text`, is_user: floor % 2 === 0 }));
    await mod.commitSummaryMemory(host.context.chatId,
        mod.prepareImportedSummary(mod.readSummaryMemory(), host.fixture.json, 29));
    for (let floor = 0; floor < 30; floor++) Object.assign(host.context.chat[floor], { is_system: true, xb_summary_hidden: true });
    for (const floor of [36, 38]) host.context.chat[floor].is_system = true;
    const before = structuredClone(disk());
    const slice = mod.buildIncrementalSlice(59, 29, 100, 0);
    assert.deepEqual([...slice.text.matchAll(/^#(\d+) /gm)].map(match => Number(match[1])),
        Array.from({ length: 30 }, (_, i) => i + 31).filter(floor => ![37, 39].includes(floor)));
    assert.equal(slice.endMesId, 59);
    assert.equal(slice.count, 30);
    assert.ok(mod.buildIncrementalSlice(29, -1, 100, 0).text.includes(host.context.chat[0].mes));
    assert.deepEqual(disk(), before);

    let sent;
    host.generate = async request => { sent = request.newHistoryText; return JSON.stringify({ events: [], factUpdates: [] }); };
    const result = await mod.runSummaryGeneration(59, { trigger: { delayFloors: 0 } });
    assert.equal(result.success, true);
    assert.deepEqual([...sent.matchAll(/^#(\d+) /gm)].map(match => Number(match[1])),
        Array.from({ length: 30 }, (_, i) => i + 31).filter(floor => ![37, 39].includes(floor)));
    assert.deepEqual(disk().storySummary.json.events, before.storySummary.json.events);
    host.context.chat[36].is_system = false;
    assert.ok(mod.buildIncrementalSlice(59, 29, 100, 0).text.includes(host.context.chat[36].mes));
});

test('hidden runs neither consume the summary batch limit nor issue empty model calls', async () => {
    host.context.chat = Array.from({ length: 150 }, (_, floor) => ({ mes: `source-${floor}`, is_system: floor < 145, is_user: false }));
    const slice = mod.buildIncrementalSlice(149, -1, 2, 0);
    assert.equal(slice.endMesId, 146);
    assert.deepEqual([...slice.text.matchAll(/^#(\d+) /gm)].map(match => Number(match[1])), [146, 147]);
    host.context.chat.forEach(message => { message.is_system = true; });
    const before = structuredClone(disk());
    const result = await mod.runSummaryGeneration(149, { trigger: { delayFloors: 0 } });
    assert.equal(result.noContent, true);
    assert.deepEqual(disk(), before);
});

for (const change of ['hide', 'unhide']) test(`L2 preserves its captured input when a floor changes visibility in flight: ${change}`, async () => {
    await importFixture();
    host.context.chat.push({ mes: 'captured raw source', is_user: false, is_system: change === 'unhide' },
        { mes: 'another captured source', is_user: false });
    const before = structuredClone(disk());
    let sent, respond, entered;
    const requested = new Promise(resolve => { entered = resolve; });
    host.generate = request => {
        sent = request.newHistoryText;
        entered();
        return new Promise(resolve => { respond = resolve; });
    };
    const running = mod.runSummaryGeneration(25, { trigger: { delayFloors: 0 } });
    await requested;
    assert.equal(sent.includes(host.context.chat[24].mes), change === 'hide');
    host.context.chat[24].is_system = change === 'hide';
    respond(JSON.stringify({ events: [], factUpdates: [] }));
    const result = await running;
    assert.equal(result.success, true);
    assert.equal(result.committed, true);
    assert.equal(result.stale, undefined);
    assert.equal(disk().storySummary.lastSummarizedMesId, 25);
    assert.deepEqual(disk().storySummary.json.events, before.storySummary.json.events);
});

test('L1 material reads preserve saved manual hides and unhide admits absent raw input', () => {
    const chat = [
        { mes: 'auto-hidden story', is_system: true, xb_summary_hidden: true },
        { mes: 'manual backup', is_system: true },
        { mes: 'visible story' },
    ];
    const saved = [{ chunkId: 'c-1-0', floor: 1, text: 'old backup source' }];
    const before = structuredClone(saved);
    assert.deepEqual(mod.chunkMessage(1, chat[1]), []);
    assert.deepEqual(mod.collectChunkMaterials(chat, [], []).map(chunk => chunk.floor), [0, 2]);
    assert.deepEqual(mod.collectChunkMaterials(chat, saved, []).map(chunk => chunk.floor).sort((a, b) => a - b), [0, 1, 2]);
    chat[1].is_system = false;
    assert.ok(mod.collectChunkMaterials(chat, [], []).some(chunk => chunk.floor === 1 && chunk.text === chat[1].mes));
    assert.ok(mod.collectChunkMaterials(chat, saved, []).some(chunk => chunk.text === saved[0].text));
    assert.deepEqual(saved, before);
});

// The scanner and repair share real storage inputs: a skipped manual floor is
// not an unrepairable gap; saved material stays authoritative through toggles.
test('L1 check -> repair -> recheck skips absent manual hides, includes auto hides, and reopens absent floors', async () => {
    host.context.chat = [
        { mes: 'visible raw input' },
        { mes: 'manual absent raw input', is_system: true },
        { mes: 'automatic hidden raw input', is_system: true, xb_summary_hidden: true },
        { mes: 'changed hidden raw input', is_system: true },
    ];
    const chatId = host.context.chatId;
    const saved = mod.chunkMessage(3, { mes: 'previously saved material' });
    await mod.saveChunks(chatId, saved);
    await mod.saveChunkVectors(chatId, saved.map(chunk => ({
        chunkId: chunk.chunkId, vector: [1, 0], sourceHash: mod.inputDigest('chunk', chunk.text),
    })), 'test-engine');
    await mod.updateMeta(chatId, { fingerprint: 'test-engine', lastChunkFloor: 3 });
    const savedVector = await mod.chunkVectorsTable.get([chatId, saved[0].chunkId]);
    const inputs = [];
    host.embed = async texts => { inputs.push(...texts); return texts.map(() => [1, 0]); };
    const check = await mod.checkVectorCacheConsistency();
    assert.equal(check.status, 'incomplete');
    assert.deepEqual(check.missingChunkFloors, [0, 2]);
    const repair = () => mod.repairMissingChunks({ chatId, chat: host.context.chat, vectorConfig: host.vectorConfig });
    assert.equal((await repair()).repaired, 2);
    assert.deepEqual(inputs, [host.context.chat[0].mes, host.context.chat[2].mes]);
    assert.equal((await mod.checkVectorCacheConsistency()).status, 'consistent');
    assert.equal(await mod.chunksTable.get([chatId, 'c-1-0']), undefined);
    assert.deepEqual(await mod.chunkVectorsTable.get([chatId, saved[0].chunkId]), savedVector);
    assert.equal((await mod.chunksTable.get([chatId, saved[0].chunkId])).text, saved[0].text);
    host.context.chat[1].is_system = false;
    const reopened = await mod.checkVectorCacheConsistency();
    assert.equal(reopened.status, 'incomplete');
    assert.deepEqual(reopened.missingChunkFloors, [1]);
    assert.equal((await repair()).repaired, 1);
    assert.equal(inputs.at(-1), host.context.chat[1].mes);
    assert.equal((await mod.checkVectorCacheConsistency()).status, 'consistent');
    const before = await Promise.all([mod.chunksTable.toArray(), mod.chunkVectorsTable.toArray(), mod.metaTable.toArray()]);
    host.context.chat.forEach(message => { message.is_system = true; delete message.xb_summary_hidden; });
    assert.equal((await mod.checkVectorCacheConsistency()).status, 'consistent');
    assert.equal((await repair()).repaired, 0);
    assert.deepEqual(await Promise.all([mod.chunksTable.toArray(), mod.chunkVectorsTable.toArray(), mod.metaTable.toArray()]), before);
    assert.equal(inputs.length, 3);
});

test('L1 repairs a saved hidden material from its saved input, not current hidden prose', async () => {
    host.context.chat = [{ mes: 'current hidden prose', is_system: true }];
    const chatId = host.context.chatId;
    const saved = mod.chunkMessage(0, { mes: 'saved embedding input' });
    await mod.saveChunks(chatId, saved);
    const check = await mod.checkVectorCacheConsistency();
    assert.equal(check.status, 'incomplete');
    assert.deepEqual(check.missingChunkFloors, [0]);
    const inputs = [];
    host.embed = async texts => { inputs.push(...texts); return texts.map(() => [1, 0]); };
    const result = await mod.repairMissingChunks({ chatId, chat: host.context.chat, vectorConfig: host.vectorConfig });
    assert.equal(result.success, true);
    assert.equal(result.repaired, 1);
    assert.deepEqual(inputs, [saved[0].text]);
    assert.equal((await mod.checkVectorCacheConsistency()).status, 'consistent');
});

test('L1 package source identity survives visibility toggles of already saved input', async () => {
    host.context.chat = [{ mes: 'portable saved source' }];
    const chatId = host.context.chatId;
    const chunks = mod.chunkMessage(0, host.context.chat[0]);
    await mod.saveChunks(chatId, chunks);
    await mod.saveChunkVectors(chatId, chunks.map(chunk => ({
        chunkId: chunk.chunkId, vector: [1, 0], sourceHash: mod.inputDigest('chunk', chunk.text),
    })), 'test-engine');
    const before = await mod.createVectorPackage();
    host.context.chat[0].is_system = true;
    const hidden = await mod.createVectorPackage();
    assert.equal(hidden.chunkCount, before.chunkCount);
    await mod.chunksTable.clear();
    await mod.chunkVectorsTable.clear();
    await mod.restoreVectorPackage(hidden.bytes);
    assert.equal((await mod.checkVectorCacheConsistency()).status, 'consistent');
    assert.equal((await mod.chunksTable.get([chatId, chunks[0].chunkId])).text, chunks[0].text);
});

test('L0 skips hidden floors without recording empty status, and processes them after unhide', async t => {
    t.mock.timers.reset();
    host.vectorConfig.enabled = true;
    host.context.chat = [{ mes: 'hidden reply', is_system: true }, { mes: 'next turn', is_user: true }];
    const requested = [];
    host.extract = async (_user, _ai, floor) => { requested.push(floor); return []; };
    await mod.incrementalExtractAtoms(host.context.chatId, host.context.chat);
    assert.deepEqual(requested, []);
    assert.equal(mod.readSummaryMemory().l0Index.byFloor[0], undefined);
    host.context.chat[0].is_system = false;
    await mod.incrementalExtractAtoms(host.context.chatId, host.context.chat);
    assert.deepEqual(requested, [0]);
    assert.equal(disk().l0Index.byFloor[0].status, 'empty');
});

for (const target of ['user', 'assistant']) test(`L0 commits an already requested result after in-flight ${target} hiding without retrying it`, async t => {
    t.mock.timers.reset();
    host.vectorConfig.enabled = true;
    host.context.chat = [{ mes: 'captured user input', is_user: true }, { mes: 'captured assistant input', is_user: false }];
    let entered, respond, calls = 0;
    const requested = new Promise(resolve => { entered = resolve; });
    host.extract = (_user, _ai, floor) => {
        calls++;
        assert.equal(floor, 1);
        entered();
        return new Promise(resolve => { respond = resolve; });
    };
    const running = mod.incrementalExtractAtoms(host.context.chatId, host.context.chat);
    await requested;
    host.context.chat[target === 'user' ? 0 : 1].is_system = true;
    respond([{ ...host.fixture.atoms[0], semantic: 'captured extraction result' }]);
    const result = await running;
    assert.equal(result.built, 1);
    assert.equal(result.cancelled, false);
    assert.equal(disk().l0Index.byFloor[1].status, 'ok');
    assert.equal(disk().stateAtoms[0].semantic, 'captured extraction result');
    host.context.chat.forEach(message => { message.is_system = false; });
    await mod.incrementalExtractAtoms(host.context.chatId, host.context.chat);
    assert.equal(calls, 1);
    assert.equal(disk().stateAtoms.length, 1);
});

test('L0 manual vector retry repairs failed input once without changing anchors or rebuying healthy vectors', async () => {
    await importFixture(); await seedAnchors();
    host.vectorConfig.enabled = true;
    const chatId = host.context.chatId;
    const [healthy] = mod.getStateAtoms();
    await mod.saveStateVectors(chatId, [{ atomId: healthy.atomId, floor: healthy.floor,
        vector: [0, 1], rVector: [0, 1], sourceHash: mod.inputDigest('state', healthy.semantic),
        relationHash: mod.inputDigest('relation', buildRAggregateText(healthy)),
    }], 'test-engine');
    const saved = await mod.stateVectorsTable.get([chatId, healthy.atomId]);
    const before = structuredClone(disk()), writes = host.writes;
    const inputs = [];
    const problem = createEmbeddingFailureError('timeout', { kind: 'timeout' });
    host.embed = texts => { inputs.push([...texts]); throw problem; };
    const repair = (options = {}) => mod.vectorizeMissingStateAtoms(chatId, null, options);
    assert.equal((await repair()).success, false);
    assert.equal(inputs.length, 1);
    host.embed = texts => { inputs.push([...texts]); return texts.map(() => [1, 0]); };
    assert.equal((await repair()).success, false);
    assert.equal(inputs.length, 1);
    const recovered = await repair({ retryFailed: true });
    assert.equal(recovered.success, true);
    assert.equal(recovered.vectorized, host.fixture.atoms.length - 1);
    assert.equal(inputs.length, 2);
    assert.deepEqual(inputs[1], inputs[0]);
    assert.equal(inputs.flat().includes(healthy.semantic), false);
    assert.equal(await mod.getStateVectorsCount(chatId), host.fixture.atoms.length);
    assert.deepEqual(await mod.stateVectorsTable.get([chatId, healthy.atomId]), saved);
    assert.equal((await repair({ retryFailed: true })).vectorized, 0);
    assert.equal(inputs.length, 2);
    assert.equal(host.writes, writes);
    assert.deepEqual(disk(), before);
});

test('L0 manual retry reuses a successful paid response after its vector save failed', async () => {
    await seedAnchors();
    host.vectorConfig.enabled = true;
    const inputs = [];
    host.embed = texts => { inputs.push([...texts]); return texts.map(() => [1, 0]); };
    const failed = await mod.vectorizeMissingStateAtoms(host.context.chatId, null, {
        commit: () => { throw new Error('vector storage unavailable'); },
    });
    assert.equal(failed.code, 'state_vector_write_failed');
    assert.equal(await mod.getStateVectorsCount(host.context.chatId), 0);
    assert.equal(inputs.length, 1);
    const recovered = await mod.vectorizeMissingStateAtoms(host.context.chatId, null, { retryFailed: true });
    assert.equal(recovered.success, true);
    assert.equal(recovered.vectorized, host.fixture.atoms.length);
    assert.equal(inputs.length, 1);
});

test('final prompt preserves saved L0/L1 and old L2 regardless of current manual or automatic hiding', async () => {
    await importFixture();
    const store = mod.getSummaryStore();
    const before = structuredClone(disk());
    host.context.chat[17].is_system = true;
    Object.assign(host.context.chat[19], { is_system: true, xb_summary_hidden: true });
    const chunks = [17, 19].map(floor => ({ floor, chunkIdx: 0, chunkId: `c-${floor}-0`, text: `raw-evidence-${floor}`, queryScore: 1 }));
    const recall = {
        events: [{ event: store.json.events[0], similarity: 1, rerankScore: 1 }],
        l0Selected: chunks.map(chunk => ({ floor: chunk.floor, atomId: `atom-${chunk.floor}-0`,
            text: `anchor-evidence-${chunk.floor}`, atom: { semantic: `anchor-evidence-${chunk.floor}`, edges: [], quality: 1 }, rerankScore: 1 })),
        directEvidenceL1: chunks, directEvidenceStatus: 'applied',
    };
    const read = async () => (await mod.buildVectorPromptForReplay(store, recall, [], { lastChunkFloor: 23 }, createMetrics())).promptText;
    const hidden = await read();
    assert.ok(hidden.includes('raw-evidence-17'));
    assert.ok(hidden.includes('anchor-evidence-17'));
    assert.ok(hidden.includes('raw-evidence-19'));
    assert.ok(hidden.includes(store.json.events[0].title));
    host.context.chat[17].is_system = false;
    assert.ok((await read()).includes('raw-evidence-17'));
    assert.deepEqual(disk(), before);
    // A protected opening must not be duplicated as recalled prose, even if
    // the two halves of a turn straddle it. Existing paid anchors stay usable.
    host.context.chatMetadata = host.metadata;
    setOpeningFloors(host.metadata, 18);
    for (const status of ['applied', 'skipped']) {
        recall.directEvidenceStatus = status;
        recall.l1ByFloor = new Map([[19, { userTop1: chunks[0], aiTop1: chunks[1] }]]);
        const protectedPrompt = await read();
        assert.ok(!protectedPrompt.includes('raw-evidence-17'));
        assert.ok(protectedPrompt.includes('raw-evidence-19'));
        assert.ok(protectedPrompt.includes('anchor-evidence-17'));
    }
});

// A record may name only the sources the model actually received. Presentation
// can group a USER passage under the next AI scene without owning its source.
test('dream capture preserves final prompt bytes and reports only admitted source locations', async () => {
    await importFixture();
    const store = mod.getSummaryStore();
    const event = store.json.events[0];
    const recall = () => ({
        events: [{ event, similarity: 1, rerankScore: 1 }],
        l0Selected: [],
        directEvidenceL1: [
            { floor: 18, chunkIdx: 0, chunkId: 'c-18-0', isUser: true, text: host.context.chat[18].mes, queryScore: 1 },
            { floor: 18, chunkIdx: 1, chunkId: 'c-18-1', isUser: true, text: '应当排除。', _directEvidencePassedMinScore: false },
        ],
        directEvidenceStatus: 'applied',
    });
    const replay = options => mod.buildVectorPromptForReplay(store, recall(), [], { lastChunkFloor: 23 }, createMetrics(), options);
    const before = await replay();
    const captured = await replay({ captureDreamSources: true });
    assert.equal(captured.promptText, before.promptText);
    assert.equal(before.dreamAdmission, undefined);
    assert.deepEqual(captured.dreamAdmission.events.map(item => item.event.id), [event.id]);
    const allExcerpts = [...captured.dreamAdmission.events.flatMap(item => item.excerpts), ...captured.dreamAdmission.excerpts];
    assert.deepEqual(allExcerpts, [{ floor: 18, index: 0, id: 'c-18-0', text: host.context.chat[18].mes }]);
    const card = captured.dreamAdmission.events[0].event;
    const plan = createDreamSourcePlan(captured.dreamAdmission, host.context, mod.chunkMessage);
    const bindEvents = admissions => mod.stageDreamEventSources(host.context.chatId, admissions);
    const sources = plan(host.context, bindEvents);
    const savedCard = sources.find(source => source.kind === 'event');
    const savedRaw = sources.find(source => source.kind === 'message') ?? savedCard.evidence[0];
    assert.equal(readDreamMessageExcerpt(host.context.chat[18], savedRaw,
        (message, index) => mod.chunkMessage(18, message).find(chunk => chunk.chunkIdx === index)), host.context.chat[18].mes);
    assert.equal(mod.getSummaryStore().json, store.json);
    assert.equal(typeof savedCard.id, 'string');
    assert.deepEqual(plan(host.context, bindEvents), sources);
    const floorOwner = store.json.events.indexOf(card.event);
    store.json.events[floorOwner] = { ...card.event };
    assert.deepEqual(plan(host.context, bindEvents), sources.filter(source => source.kind === 'message'));
});

// Acceptance: queued panel edits must preserve preceding source retirement and
// unrelated panel edits. Cost: silently unsaved changes or resurrected stale anchors.
function manualPanelEntry(errors, execution = null, messages = []) {
    return entry(['handleFrameMessage', 'buildFramePayload', 'cancelActiveSummaryExecution'], {
        ...mod, structuredClone, document: { getElementById: () => ({}) }, isTrustedMessage: () => true,
        getContext: () => host.context, getChatIdentity, VALID_SECTIONS: ['keywords', 'arcs', 'facts', 'characterAliases', 'events'],
        projectEditedSummaryEvents, cancelEmbeddingWriteTasks() {}, buildEventVectorText: event => event?.summary,
        async deleteEventVectorsByIds() {}, invalidateLexicalIndex() {}, async syncEventVectorsOnEdit() {},
        applySummarySectionEdit, getCurrentFloorHint: () => host.context.chat.length - 1,
        cancelRecallAndClearPrompt() {}, memoryMaintenance: { cancel: () => assert.fail('manual edit cancelled maintenance') },
        activeSummaryExecution: execution, cancelPendingHide() {}, refreshEntityLexiconAndWarmup() {},
        runVectorWriteTask: vectorWrites.runVectorWriteTask, VECTOR_WRITE_SCOPES: vectorWrites.VECTOR_WRITE_SCOPES,
        memorySaveError, postToFrame: message => messages.push(message), reportMemorySaveFailure: error => errors.push(error.code),
    });
}

function editSection(panel, section, data, previous = structuredClone(ext().storySummary.json[section])) {
    return panel.handleFrameMessage({ data: { type: 'UPDATE_SECTION', section, previous, data } });
}

// Acceptance: a dossier's single-record edit reports success only after durable
// readback, preserves other memory, and rejects a different chat. Cost: data loss.
for (const scenario of ['saved', 'failed', 'stale-chat']) {
    test(`dossier record save acknowledgement: ${scenario}`, async () => {
        await importFixture();
        const original = structuredClone(disk());
        const fact = structuredClone(ext().storySummary.json.facts[0]);
        const messages = [], errors = [];
        const panel = manualPanelEntry(errors, null, messages);
        if (scenario === 'failed') host.mode = 'old';
        const identity = scenario === 'stale-chat' ? 'another-chat' : getChatIdentity(host.context);
        const writes = host.writes;
        await panel.handleFrameMessage({ data: { type: 'UPDATE_SECTION', section: 'facts', previous: [fact],
            data: [{ ...fact, o: '人物档案里的修正' }], requestId: 41, identity } });
        const result = messages.find(message => message.type === 'SUMMARY_SECTION_SAVED');
        assert.equal(result.requestId, 41);
        assert.equal(result.identity, identity);
        if (scenario === 'saved') {
            assert.equal(result.error, undefined);
            const saved = disk().storySummary.json.facts;
            assert.equal(saved[0].o, '人物档案里的修正');
            assert.deepEqual(saved.slice(1), original.storySummary.json.facts.slice(1));
            assert.deepEqual(disk().storySummary.json.events, original.storySummary.json.events);
            assert.equal(messages.findIndex(message => message.type === 'SUMMARY_FULL_DATA') < messages.indexOf(result), true);
        } else {
            assert.ok(result.error);
            assert.deepEqual(disk(), original);
            if (scenario === 'stale-chat') assert.equal(host.writes, writes);
        }
    });
}

// Changing memory must not discard a paid summary. The last writer wins
// only the fields it changed; failure costs a request or silently loses data.
for (const order of ['manual-first', 'generation-first']) {
    test(`manual edits and incremental generation use confirmed save order (${order})`, async () => {
        const original = await importFixture();
        host.context.chat.push({ mes: '次日', is_user: true }, { mes: '共同出发', is_user: false });
        const controller = new AbortController(), errors = [];
        const panel = manualPanelEntry(errors, { controller });
        const facts = structuredClone(original.facts);
        facts[0].o = '用户刚保存的修正';
        facts[1].o = '保管药箱';
        facts[2].p = '居住地';
        const manual = async () => {
            await editSection(panel, 'facts', facts, original.facts);
            await editSection(panel, 'characterAliases', [{ from: '小夏', to: '夏实', evidence: '用户确认的身份' }], []);
        };
        let calls = 0, editing;
        host.generate = async () => {
            calls++;
            if (order === 'manual-first') await manual();
            return JSON.stringify({ events: [],
                factUpdates: [{ s: '夏实', p: '回收原因', o: '新剧情确认', isState: false },
                    { s: '小夏', p: '行程', o: '今天出发', isState: false },
                    { s: '旅人', p: '现居城市', o: '北京', isState: false }],
                characterAliasUpdates: [{ from: ['小夏', '远行者'], to: '旅人', evidence: '次日确认' }],
            });
        };
        if (order === 'generation-first') host.afterSave = () => {
            host.afterSave = null;
            editing = manual();
        };
        const result = await mod.runSummaryGeneration(25, { trigger: { delayFloors: 0 } }, {}, { signal: controller.signal });
        await editing;
        assert.equal(controller.signal.aborted, false);
        assert.equal(result.committed, true);
        assert.deepEqual(errors, []);
        assert.equal(calls, 1);
        const { json, lastSummarizedMesId } = disk().storySummary;
        assert.equal(lastSummarizedMesId, 25);
        assert.equal(json.facts.find(f => f.p === '回收原因').o, order === 'manual-first' ? '新剧情确认' : facts[0].o);
        assert.equal(json.facts.find(f => f.p === '物品').o, facts[1].o);
        assert.equal(json.facts.find(f => f.id === facts[2].id).p, '居住地');
        assert.equal(json.facts.find(f => f.id === facts[2].id).o, '北京');
        assert.equal(json.facts.some(f => f.p === '现居城市'), false);
        assert.equal(json.facts.find(f => f.p === '行程').s, '旅人');
        assert.equal(json.characterAliases.find(a => a.from === '小夏').to, order === 'manual-first' ? '旅人' : '夏实');
        assert.equal(json.characterAliases.find(a => a.from === '远行者').to, '旅人');
        assert.deepEqual(disk(), ext());
    });
}

for (const preceding of ['source-sync', 'panel-edit']) {
    test(`manual summary edit uses the memory published by preceding ${preceding}`, async () => {
        await importFixture(); await seedAnchors();
        const errors = [];
        const panel = manualPanelEntry(errors);
        const tracker = mod.createMessageSourceTracker(); tracker.reset(host.context);
        let release;
        const blocked = new Promise(resolve => { release = resolve; });
        const blocking = vectorWrites.runVectorWriteTask({ scope: vectorWrites.VECTOR_WRITE_SCOPES.IO }, () => blocked);
        let first;
        if (preceding === 'source-sync') {
            host.context.chat[1].mes += ' edited prose';
            first = vectorWrites.runVectorWriteTask({ scope: vectorWrites.VECTOR_WRITE_SCOPES.CONSISTENCY },
                () => mod.synchronizeSourceCaches(tracker, host.context, { kind: 'edit', floor: 1 }));
        } else {
            first = editSection(panel, 'arcs', [{ name: '新的故事线', moments: [] }]);
        }
        const second = editSection(panel, 'keywords', [{ text: '新的关键词', weight: '一般' }]);
        try { await nextTurn(); }
        finally { release(); }
        await Promise.all([blocking, first, second]);
        assert.deepEqual(errors, []);
        assert.deepEqual(disk().storySummary.json.keywords, [{ text: '新的关键词', weight: '一般' }]);
        if (preceding === 'source-sync') {
            assert.equal(disk().stateAtoms.some(atom => atom.floor === 1), true);
            assert.ok(disk().l0Index.byFloor[1]);
            assert.equal(tracker.inspect(host.context), null);
        } else assert.deepEqual(disk().storySummary.json.arcs, [{ name: '新的故事线', moments: [] }]);
        assert.deepEqual(disk(), ext());
    });
}

// Acceptance: a queued edit must never be applied to another character's chat,
// even when filenames match. Cost: cross-chat data corruption.
test('queued manual summary edit stays with its original character', async () => {
    await importFixture();
    const errors = [], panel = manualPanelEntry(errors);
    const before = structuredClone(ext()), saves = host.writes;
    let release;
    const blocked = new Promise(resolve => { release = resolve; });
    const blocking = vectorWrites.runVectorWriteTask({ scope: vectorWrites.VECTOR_WRITE_SCOPES.IO }, () => blocked);
    const editing = editSection(panel, 'keywords', [{ text: '旧聊天的修改', weight: '一般' }]);
    try {
        await nextTurn();
        host.context = { ...host.context, characterId: 1,
            characters: [...host.context.characters, { name: '另一角色', avatar: 'another.png', chat: host.context.chatId }] };
    } finally { release(); }
    await Promise.all([blocking, editing]);
    assert.equal(host.writes, saves);
    assert.deepEqual(ext(), before);
    assert.deepEqual(errors, []);
});

// Acceptance: an editor opened before a rollback must save only the user's
// changes, never revive untouched withdrawn facts. Cost: corrupt canonical memory.
for (const timing of ['queued', 'finished']) test(`manual edit preserves source rollback (${timing})`, async () => {
    await importFixture();
    const context = host.context;
    context.chat.push({ mes: '次日', is_user: true }, { mes: '共同出发', is_user: false });
    host.generate = async () => JSON.stringify({ events: [], factUpdates: [{ s: '旅人', p: '行程', o: '共同出发', isState: false }] });
    await mod.runSummaryGeneration(25, { trigger: { delayFloors: 0 } });
    const previous = structuredClone(ext().storySummary.json.facts);
    const edited = structuredClone(previous);
    edited.find(fact => fact.p === '物品').o = '代为保管药箱';
    const tracker = mod.createMessageSourceTracker(); tracker.reset(context);
    context.chat[25].mes = '独自留下';
    const errors = [], panel = manualPanelEntry(errors);
    let release;
    const blocking = vectorWrites.runVectorWriteTask({ scope: vectorWrites.VECTOR_WRITE_SCOPES.IO },
        () => new Promise(resolve => { release = resolve; }));
    await nextTurn();
    const rollback = vectorWrites.runVectorWriteTask({ scope: vectorWrites.VECTOR_WRITE_SCOPES.CONSISTENCY },
        () => mod.synchronizeSourceCaches(tracker, context, { kind: 'swipe', floor: 25 }));
    let editing;
    if (timing === 'queued') editing = editSection(panel, 'facts', edited, previous);
    release(); await Promise.all([blocking, rollback]);
    if (timing === 'finished') editing = editSection(panel, 'facts', edited, previous);
    await editing;
    assert.deepEqual(errors, []);
    assert.equal(disk().storySummary.lastSummarizedMesId, 23);
    assert.equal(disk().storySummary.json.facts.some(fact => fact.p === '行程'), false);
    assert.equal(disk().storySummary.json.facts.find(fact => fact.p === '物品').o, '代为保管药箱');
});

// Acceptance: manual edits and independent Agent edits may commit in either
// order without stopping the run or losing either result. Cost: lost maintenance.
for (const order of ['agent-first', 'user-first']) test(`manual edit coexists with maintenance (${order})`, async () => {
    await importFixture();
    const previous = structuredClone(ext().storySummary.json.facts);
    const edited = structuredClone(previous);
    edited.find(fact => fact.p === '物品').o = '代为保管药箱';
    const session = mod.createMemorySession(readMaintenanceState()); session.initial();
    session.runTool('EditMemory', { edits: [fixFact] });
    const errors = [], panel = manualPanelEntry(errors);
    if (order === 'agent-first') await saveMaintenanceSession(session);
    await editSection(panel, 'facts', edited, previous);
    if (order === 'user-first') await saveMaintenanceSession(session);
    assert.deepEqual(errors, []);
    assert.equal(disk().storySummary.json.facts[0].o, fixFact.patch.o);
    assert.equal(disk().storySummary.json.facts.find(fact => fact.p === '物品').o, '代为保管药箱');
});

// The same field must follow confirmed save order, including after reload.
// A stale editor or stale receipt would silently lose the later correction.
for (const order of ['agent-first', 'user-first']) test(`last saved fact value survives reload (${order})`, async () => {
    await importFixture();
    const session = mod.createMemorySession(readMaintenanceState()); session.initial();
    const previous = structuredClone(ext().storySummary.json.facts), edited = structuredClone(previous);
    edited[0].o = '用户补充的信息';
    session.runTool('EditMemory', { edits: [fixFact] });
    const errors = [];
    let saved;
    if (order === 'agent-first') saved = await saveMaintenanceSession(session);
    await editSection(manualPanelEntry(errors), 'facts', edited, previous);
    if (order === 'user-first') saved = await saveMaintenanceSession(session);
    assert.deepEqual(errors, []);
    assert.equal(saved.receipt.operations[0].changes[0].before.o, order === 'agent-first' ? previous[0].o : edited[0].o);
    const expected = order === 'agent-first' ? edited[0].o : fixFact.patch.o;
    assert.equal(disk().storySummary.json.facts[0].o, expected);
    host.metadata = structuredClone(host.files.get(host.context.chatId)); mod.reload(); mod.getSummaryStore();
    assert.equal(readMaintenanceState().json.facts[0].o, expected);
});

// Acceptance: editing visible facts cannot reactivate a hidden retracted fact.
// Cost: withdrawn memory becomes active again without the user's knowledge.
test('manual facts edit preserves retracted records without reviving them', async () => {
    await importFixture();
    const withdrawn = mod.readSummaryMemory(); withdrawn.storySummary.json.facts[0].retracted = true;
    await mod.commitSummaryMemory(host.context.chatId, withdrawn);
    const previous = structuredClone(ext().storySummary.json.facts.filter(fact => !fact.retracted));
    const edited = structuredClone(previous); edited[0].o = '代为保管药箱';
    const errors = [];
    await editSection(manualPanelEntry(errors), 'facts', edited, previous);
    assert.deepEqual(errors, []);
    assert.deepEqual(disk().storySummary.json.facts[0], withdrawn.storySummary.json.facts[0]);
});

// Acceptance: opt-in success feedback means both persistence and follow-up
// work finished. Cost: a hidden failed save or misleading completion signal.
for (const scenario of ['default', 'enabled', 'save-failed', 'followup-failed', 'chat-changed']) {
    test(`summary completion notification observes the actual result: ${scenario}`, async t => {
        await importFixture();
        host.context.chat.push({ mes: '次日', is_user: true }, { mes: '共同出发', is_user: false });
        host.generate = async () => JSON.stringify({ events: [], factUpdates: [] });
        const notices = [], previousWindow = globalThis.window;
        globalThis.window = { toastr: { success: value => notices.push(value) } };
        t.after(() => { globalThis.window = previousWindow; });
        if (scenario === 'save-failed') host.mode = 'old';
        const result = await mod.runSummaryGeneration(25, {
            trigger: { delayFloors: 0, ...(scenario === 'default' ? {} : { notifyOnComplete: true }) },
        }, { onComplete: async () => {
            assert.equal(notices.length, 0);
            if (scenario === 'followup-failed') throw new Error('index unavailable');
            if (scenario === 'chat-changed') host.context = { ...host.context, chatId: 'another-chat' };
        } });
        assert.equal(notices.length, scenario === 'enabled' ? 1 : 0);
        if (scenario === 'enabled' || scenario === 'default') assert.equal(result.success, true);
    });
}

test('switching characters with the same filename does not roll back or save the target summary', async () => {
    await importFixture();
    const tracker = mod.createMessageSourceTracker();
    tracker.reset({ ...host.context, characterId: 1, chat: [...host.context.chat, { mes: 'other owner extra floor' }] });
    tracker.switchChat(host.context);
    const before = structuredClone(disk());
    const writes = host.writes;
    assert.equal((await mod.synchronizeSourceCaches(tracker, host.context)).status, 'unchanged');
    assert.deepEqual(disk(), before);
    assert.equal(host.writes, writes);
});

for (const edited of [false, true]) test(`invalid L2 history does not block raw-source maintenance (edited: ${edited})`, async () => {
    await importFixture();
    ext().storySummary.summaryInvalid = true;
    const tracker = mod.createMessageSourceTracker(); tracker.reset(host.context);
    if (edited) host.context.chat[0].mes += ' edited';
    const gate = entry(['ensureCurrentSources', 'waitForSummaryPreparation'], {
        ...mod, ...vectorWrites, createAbortError, throwIfSignalAborted, memorySaveError,
        getContext: () => host.context, messageSources: tracker, isChatStale: () => false,
        ensureHideOwnership: async () => {},
        isStorySummaryConsumableForCurrentChat: () => mod.isSummaryConsumable(mod.getSummaryStore(), host.context.chat.length),
        synchronizeCurrentSources: () => mod.synchronizeSourceCaches(tracker, host.context),
    });
    await gate.ensureCurrentSources(null, { requireSummary: false });
    assert.equal(tracker.inspect(host.context), null);
    assert.equal(ext().storySummary.summaryInvalid, true);
    await assert.rejects(gate.ensureCurrentSources(), { code: 'summary_history_invalid' });
});

test('an uncertain save can be confirmed on the next operation without replaying the save', async () => {
    await importFixture();
    const next = mod.readSummaryMemory(); next.storySummary.json.facts[0].o = 'saved while offline';
    host.mode = 'read_fail';
    await assert.rejects(mod.commitSummaryMemory(host.context.chatId, next), { code: 'metadata_save_unconfirmed' });
    const writes = host.writes;
    host.mode = 'save';
    await mod.waitForMemoryCommit();
    assert.equal(mod.getMemoryCommitState(), 'ready');
    assert.equal(host.writes, writes);
    assert.deepEqual(mod.readPublishedSummaryMemory(), next);
    mod.assertMemoryWritable();
});

test('a stalled host save releases the task after sixty seconds and can be confirmed without replay', async t => {
    await importFixture();
    let release, entered;
    const started = new Promise(resolve => { entered = resolve; });
    host.afterSave = () => { entered(); return new Promise(resolve => { release = resolve; }); };
    t.after(() => release?.());
    const writes = host.writes;
    const next = mod.readSummaryMemory(); next.storySummary.json.facts[0].o = 'host save still pending';
    const saving = mod.commitSummaryMemory(host.context.chatId, next).catch(error => error);
    await started;
    t.mock.timers.tick(6000); await nextTurn();
    assert.equal(mod.getMemoryCommitState(), 'saving');
    t.mock.timers.tick(54_000);
    const error = await saving;
    assert.equal(error.code, 'metadata_save_unconfirmed');
    assert.equal(error.cause.code, 'metadata_save_timeout');
    assert.equal(mod.getMemoryCommitState(), 'unconfirmed');
    assert.equal(host.writes, writes + 1);
    // The server already has the exact candidate, even though the host promise
    // has not settled. Read-only recovery may confirm it without another write.
    await mod.waitForMemoryCommit();
    assert.equal(mod.getMemoryCommitState(), 'ready');
    assert.equal(mod.getPublishedSummaryStore().json.facts[0].o, 'host save still pending');
    assert.equal(host.writes, writes + 1);
    release(); await nextTurn();
    assert.equal(mod.getMemoryCommitState(), 'ready');
});

test('stalled readback releases the writer within its deadline, including a noncooperative transport', async t => {
    await importFixture();
    let entered, signal, otherWrite = false;
    const reading = new Promise(resolve => { entered = resolve; });
    globalThis.fetch = (_url, options) => {
        signal = options.signal;
        entered();
        return new Promise(() => {});
    };
    const next = mod.readSummaryMemory(); next.storySummary.json.facts[0].o = 'saved';
    const saving = assert.rejects(vectorWrites.runVectorWriteTask({ scope: vectorWrites.VECTOR_WRITE_SCOPES.IO },
        () => mod.commitSummaryMemory(host.context.chatId, next)), { code: 'metadata_save_unconfirmed' });
    const following = vectorWrites.runVectorWriteTask({ scope: vectorWrites.VECTOR_WRITE_SCOPES.CONFIG }, () => { otherWrite = true; });
    await reading;
    assert.equal(otherWrite, false);
    t.mock.timers.tick(METADATA_CONFIRMATION_TIMEOUT_MS);
    await Promise.all([saving, following]);
    assert.equal(signal.aborted, true);
    assert.equal(otherWrite, true);
    assert.equal(mod.getMemoryCommitState(), 'unconfirmed');
    await vectorWrites.shutdownVectorWriteCoordinator();
    vectorWrites.resumeVectorWriteCoordinator();
});

async function seedAnchors() {
    const next = mod.readSummaryMemory();
    next.stateAtoms = structuredClone(host.fixture.atoms);
    next.l0Index = structuredClone(host.fixture.l0Index);
    await mod.commitSummaryMemory(host.context.chatId, next);
}

async function maintain(commands) {
    const next = mod.readSummaryMemory();
    const { memory, results } = mod.editMemoryBatch({ json: next.storySummary.json, atoms: next.stateAtoms }, commands, host.fixture.cutoff);
    const operations = results.map((result, index) => ({ ...commands[index], changes: result.changes }));
    next.storySummary.json = memory.json;
    next.stateAtoms = memory.atoms;
    mod.appendMaintenanceReceipt(next.storySummary, { version: 2, id: `receipt-${host.writes}`, runId: 'storage-test', policy: memoryPolicy(), operations,
        coverage: { supplied: [], missingAnchors: [] } });
    await mod.commitSummaryMemory(host.context.chatId, next);
    return operations;
}
const fixFact = { kind: 'edit', collection: 'facts', key: 'f-1', patch: { o: '未经证实的传闻' } };
const fixAnchor = { kind: 'edit', collection: 'anchors', key: 'atom-1-0', patch: { semantic: '夏实说听说可能如此，自己没有确证。' } };

async function seedCacheRange(chatId, floors, lastChunkFloor = Math.max(...floors)) {
    const keys = floors.map(floor => ({ chatId, floor, chunkId: `c-${floor}-0` }));
    await mod.chunksTable.bulkPut(keys.map(row => ({ ...row, text: `floor ${row.floor}` })));
    await mod.chunkVectorsTable.bulkPut(keys.map(({ chatId: owner, chunkId }) => ({ chatId: owner, chunkId, vector: new ArrayBuffer(8) })));
    await mod.saveStateVectors(chatId, floors.map(floor => ({ atomId: `a-${floor}`, floor, vector: [1, 0] })), 'test');
    await mod.metaTable.put({ chatId, lastChunkFloor, fingerprint: 'test', updatedAt: 1 });
}

function observeCacheWrites(t) {
    let writes = 0;
    const record = () => { writes++; };
    for (const table of mod.db.tables) for (const event of ['creating', 'updating', 'deleting']) {
        table.hook(event, record);
        t.after(() => table.hook(event).unsubscribe(record));
    }
    return () => writes;
}

// Losing a surviving paid vector is irreversible. Compare original bytes and
// saved anchor positions, not just counts (identical counts can hide corruption).
for (const scenario of ['edit', 'continue', 'swipe', 'middle delete', 'tail delete']) {
    test('preserves every unaffected stored vector after reopen: ' + scenario, async () => {
        await seedAnchors();
        const { chatId, chat } = host.context;
        const tracker = mod.createMessageSourceTracker(); tracker.reset(host.context);
        await seedCacheRange(chatId, chat.map((_, i) => i));
        for (let floor = 0; floor < chat.length; floor++) await mod.chunkVectorsTable.update([chatId, 'c-' + floor + '-0'],
            { vector: new Float32Array([floor, 1]).buffer });
        const oldAtoms = structuredClone(ext().stateAtoms);
        const floor = scenario === 'middle delete' ? 2 : scenario === 'tail delete' ? 23 : 1;
        const del = scenario.endsWith('delete');
        if (del) chat.splice(floor, 1);
        else chat[floor].mes += ' changed';
        const result = await mod.synchronizeSourceCaches(tracker, host.context,
            { kind: del ? 'delete' : scenario, floor, remaining: chat.length });
        assert.equal(result.status, scenario === 'edit' ? 'unchanged' : 'synced');
        await host.context.saveMetadata();
        reloadSourceRecovery();
        const affected = scenario !== 'edit';
        assert.equal(await mod.chunkVectorsTable.count(), 24 - Number(affected));
        for (let old = 0; old < 24; old++) {
            if (old === floor && affected) continue;
            const now = old - Number(del && old > floor);
            const key = [chatId, 'c-' + now + '-0'];
            assert.equal((await mod.chunksTable.get(key)).text, 'floor ' + old);
            assert.deepEqual([...new Float32Array((await mod.chunkVectorsTable.get(key)).vector)], [old, 1]);
        }
        for (const atom of oldAtoms) {
            const invalid = affected && atom.floor === floor;
            const saved = ext().stateAtoms.find(row => row.semantic === atom.semantic);
            if (invalid) assert.equal(saved, undefined);
            else assert.equal(saved.floor, atom.floor - Number(del && atom.floor > floor));
        }
    });
}

// Exercise the real entry's hide wiring, not a second copy of its save policy.
function memoryVisibility() {
    const errors = [], rendered = [], saves = [];
    let warnings = 0;
    host.context.saveChat = async () => saves.push(host.context.chat.map(message => message.is_system));
    const ui = entry(['getSourceBoundSummary', 'hideState', 'hideOwnershipPreparation', 'applyHideState', 'clearHideState', 'isStorySummaryEnabledForCurrentChat'], {
        ...mod, createHideStateController, memorySaveError, shouldNotifyMemoryFailure,
        getContext: () => host.context,
        getStorySummaryEnablement: () => ({ context: host.context, effectiveEnabled: true }),
        getHideUiSettings: () => ({ hideSummarized: true, useVectorBoundary: false, keepVisibleCount: 4 }),
        getVectorConfig: () => host.vectorConfig,
        events: {}, MODULE_ID: 'story-summary',
        document: { querySelector: selector => ({ setAttribute: (_key, value) => rendered.push({ selector, value }) }) },
        window: { toastr: { warning: () => { warnings++; } } },
        xbLog: { error: (_module, _message, error) => errors.push(error.code) },
        EXT_ID: 'LittleWhiteBox',
    });
    // The host replaces chat_metadata on reload; read the live object.
    Object.defineProperty(ui, 'chat_metadata', { get: () => host.metadata });
    return { ...ui, errors, rendered, saves, warnings: () => warnings };
}

for (const unavailable of [false, true]) test(`first swipe during initial visibility needs no plugin save (readback unavailable: ${unavailable})`, async () => {
    await importFixture();
    const context = host.context;
    context.chat.push({ mes: '次日', is_user: true }, { mes: '原回复', is_user: false, swipe_id: 0 });
    const memory = mod.readSummaryMemory();
    memory.l0Index.byFloor[25] = { floor: 25, status: 'empty', atoms: 0 };
    await mod.commitSummaryMemory(context.chatId, memory);
    // Loaded persisted flags/cache, with no edit or generation in this session.
    context.chat.forEach((message, floor) => {
        message.is_system = floor <= 19;
        if (message.is_system) message.xb_summary_hidden = true;
    });
    ext()[HIDE_OWNERSHIP_CLAIMED_KEY] = true;
    const initial = context.chat.map(message => message.is_system);
    const tracker = mod.createMessageSourceTracker(); tracker.reset(context);
    const ui = memoryVisibility();
    const beforeIO = { writes: host.writes, reads: host.reads };
    if (unavailable) host.mode = 'read_fail';
    context.chat[25].swipe_id = 1;
    const syncing = mod.synchronizeSourceCaches(tracker, context, { kind: 'swipe', floor: 25 });
    assert.deepEqual(ext().l0Index.byFloor[25], memory.l0Index.byFloor[25]);
    assert.equal(mod.getMemoryCommitState(), 'ready');
    assert.equal((await syncing).status, 'unchanged');
    await ui.applyHideState();
    assert.deepEqual({ writes: host.writes, reads: host.reads }, beforeIO);
    assert.deepEqual(ui.saves, []);
    assert.equal(ui.warnings(), 0);
    assert.deepEqual(ui.errors, []);
    assert.equal(mod.getMemoryCommitState(), 'ready');
    assert.equal(mod.isSummaryConsumable(mod.getSummaryStore(), context.chat.length), true);
    // The changed tail is beyond the published summary; uncertainty cannot unhide it.
    assert.deepEqual(context.chat.map(message => message.is_system), initial);
    assert.deepEqual(ui.rendered, []);
    assert.equal(tracker.inspect(context), null);
    await host.context.saveMetadata();
    assert.deepEqual(disk(), ext());
});

// Acceptance: failure of the new range cannot alter the previous 980 floors.
// Cost: lost memory / unusable summaries. Run the real retry, generator and commit.
function summaryExecutionHarness(overrides = {}) {
    const messages = [], errors = [], toasts = [];
    const summaryDiagnostics = createSummaryDiagnostics();
    let running = false;
    const noop = () => {};
    const ui = entry(['AUTO_SUMMARY_MAX_ATTEMPTS', 'autoRunSummaryWithRetry', 'handleManualGenerate', 'ensureCurrentSources',
        'isSummaryGenerating', 'beginSummaryExecution', 'cancelActiveSummaryExecution', 'isSummaryExecutionActive',
        'finishSummaryExecution', 'notifySummaryState', 'postSummaryExecution', 'reportSummaryExecutionFailure',
        'assertSummaryExecutionActive', 'handleFrameMessage', 'prepareSummaryExecution', 'runSummaryAttempt', 'waitForSummaryPreparation',
        'sendFrameBaseData', 'sendFrameFullData', 'buildFramePayload', 'updateFrameStatsAfterSummary'], {
        ...mod, ...vectorWrites, AbortController, createAbortError, throwIfSignalAborted,
        createSummaryGenerationCancelledError: createAbortError, isSummaryGenerationCancelledError: () => false,
        memorySaveError, SUMMARY_FEEDBACK_COPY, summaryFailureReason,
        activeSummaryExecution: null, currentMesId: null, MODULE_ID: 'summary', summaryDiagnostics, getChatIdentity,
        getContext: () => host.context, document: { getElementById: noop }, isTrustedMessage: () => true,
        isStorySummaryEnabledForCurrentChat: () => true,
        isStorySummaryConsumableForCurrentChat: () => mod.isSummaryConsumable(mod.getSummaryStore(), host.context.chat.length),
        isChatStale: id => id !== host.context.chatId, messageSources: { inspect: () => null, isLoaded: () => true },
        ensureHideOwnership: async () => {},
        synchronizeCurrentSources: async () => {},
        guard: { isRunning: () => running, acquire: () => {
            if (running) return null;
            running = true;
            return () => { running = false; };
        } },
        postToFrame: message => messages.push(message), cancelPendingHide: noop,
        notifyStorySummaryChatState: () => messages.push({ type: 'CHAT_SUMMARY_STATE' }),
        xbLog: { error: (_module, _text, error) => errors.push(error) },
        window: { toastr: { error: (text, _title, options) => { assert.equal(options.escapeHtml, true); toasts.push(text); },
            warning: (text, _title, options) => { assert.equal(options.escapeHtml, true); toasts.push(text); } } },
        shouldNotifyMemoryFailure, sleep: async () => {},
        refreshEntityLexiconAndWarmup: noop, addEventDocuments: noop, replaceEventDocuments: noop,
        getHideUiSettings: () => ({ hideSummarized: true, keepVisibleCount: 4 }), getVectorConfig: () => host.vectorConfig,
        applyHideState: noop, applyHideStateDebounced: noop,
        autoVectorizeMissingEvents: noop, rebuildActiveVectorCacheAfterSummary: noop,
        scheduleVectorIntegrityCheck: noop, ...overrides,
    });
    return { ...ui, messages, errors, toasts, summaryDiagnostics, isRunning: () => running };
}

// Acceptance: a usable story with nonstandard labels saves once, survives
// reload and can be maintained and undone. Cost: duplicate charges or lost memory.
test('bad labels clear stale trends and single names and causes survive one save', async () => {
    const relationship = { id: 'f-6', s: '夏实', p: '对旅人的看法', o: '愿意同行', _isState: true, trend: '亲密', since: 23 };
    const unchanged = { id: 'f-7', s: '夏实', p: '对药君的看法', o: '值得信任', _isState: true, trend: '投缘', since: 23 };
    host.fixture.json.facts.push(relationship, unchanged);
    host.fixture.json.arcs.push({ name: '夏实', trajectory: '决定同行', progress: 0.6, moments: [] },
        { name: '旅人', trajectory: '学着独行', progress: 0.4, moments: [] });
    host.fixture.json.keywords.push({ text: '旅途', weight: '核心' });
    const before = await importFixture();
    host.context.chat.push({ mes: '要一起走吗？', is_user: true }, { mes: '夏实把地图还给旅人，决定断绝往来，独自去找向导。', is_user: false });
    let calls = 0;
    host.generate = async () => {
        calls++;
        return JSON.stringify({
            events: [
                { summary: '夏实把地图还给旅人。 (#25至#26)', memoryRole: '友情', participants: ['夏实', null, '旅人'],
                    causedBy: ['evt-4', 'evt-99', 'new-1'] },
                { summary: '夏实去找向导。 (#26)', participants: ' 向导 ', causedBy: 'new-1' },
            ],
            newCharacters: ' 向导 ',
            factUpdates: [
                { s: relationship.s, p: relationship.p, o: '拒绝往来', trend: '决裂' },
                { s: unchanged.s, p: unchanged.p, o: '依旧信任药君' },
                { s: '旅人', p: '对夏实的看法', o: '不愿分开', isState: 'false', trend: {} },
            ],
            arcUpdates: [{ name: '夏实', trajectory: '决定独行', progress: '有进展' },
                { name: '旅人', trajectory: '失去同伴', progress: 0 }],
            characterAliasUpdates: [{ to: '夏实', from: ['旅人'] }],
            keywords: [{ text: '同行', weight: '重要' }, null],
        });
    };
    const run = summaryExecutionHarness();
    await run.autoRunSummaryWithRetry(25, { trigger: { delayFloors: 0 } });
    assert.equal(calls, 1);
    assert.equal(disk().storySummary.lastSummarizedMesId, 25);
    assert.equal(run.messages.some(message => message.type === 'SUMMARY_ERROR'), false);
    host.metadata = structuredClone(host.files.get(host.context.chatId));
    mod.reload();
    const { json } = mod.getSummaryStore();
    assert.deepEqual(json, disk().storySummary.json);
    const [event, next] = json.events.slice(-2);
    assert.equal(event.summary, '夏实把地图还给旅人。 (#25-26)');
    assert.deepEqual(event.participants, ['夏实', '旅人']);
    assert.deepEqual(event.causedBy, ['evt-4']);
    assert.equal(event.memoryRole, '');
    assert.deepEqual(next.participants, ['向导']);
    assert.deepEqual(next.causedBy, [event.id]);
    assert.ok(json.characters.main.some(person => person.name === '向导'));
    const current = json.facts.find(fact => fact.id === relationship.id);
    assert.equal(current.o, '拒绝往来');
    assert.equal(current._isState, true);
    assert.equal(current.trend, undefined);
    const retained = json.facts.find(fact => fact.id === unchanged.id);
    assert.equal(retained.o, '依旧信任药君');
    assert.equal(retained.trend, unchanged.trend);
    const added = json.facts.find(fact => fact.p === '对夏实的看法');
    assert.equal(added._isState, false);
    assert.equal(added.trend, undefined);
    assert.deepEqual(json.arcs.map(arc => [arc.trajectory, arc.progress]), [['决定独行', 0.6], ['失去同伴', 0]]);
    assert.deepEqual(json.keywords, before.keywords);
    assert.deepEqual(json.characterAliases, before.characterAliases);
    for (const card of [event, next]) mod.validateRecord('events', card, 25);
    for (const fact of [current, retained, added]) mod.validateRecord('facts', fact, 25);
    for (const arc of json.arcs) mod.validateRecord('arcs', arc, 25);
    assert.equal((await mod.rollbackSummaryOnce(host.context.chatId)).success, true);
    assert.deepEqual(disk().storySummary.json, before);
});

// When several names become one person, the last update or withdrawal on
// any merged ID must win. Cost: progress advances with stale or lost facts.
for (const withdrawLast of [false, true]) {
    test(`a fact follows the final alias merge through reload and undo (withdraw last: ${withdrawLast})`, async () => {
        const p = '现居城市';
        host.fixture.json.facts.push(
            { id: 'f-6', s: '小舟', p, o: '成都', since: 15 },
            { id: 'f-7', s: '林舟', p, o: '北京', since: 23, _isState: true },
        );
        const before = await importFixture();
        host.context.chat.push({ mes: '你是小舟？', is_user: true }, { mes: '旅人承认自己是林舟，小名小舟。', is_user: false });
        const move = { s: '旅人', p, o: '苏州' };
        const withdraw = { s: '小舟', p, retracted: true };
        host.generate = async () => JSON.stringify({
            events: [],
            characterAliasUpdates: [{ from: ['旅人', '小舟'], to: '林舟', evidence: '#26 林舟确认身份' }],
            factUpdates: withdrawLast ? [move, withdraw] : [withdraw, move],
        });
        const result = await mod.runSummaryGeneration(25, { trigger: { delayFloors: 0 } });
        assert.equal(result.committed, true);
        host.metadata = structuredClone(host.files.get(host.context.chatId));
        mod.reload();
        const store = mod.getSummaryStore();
        assert.equal(store.lastSummarizedMesId, 25);
        const addresses = store.json.facts.filter(fact => fact.p === p);
        assert.deepEqual(addresses.map(fact => [fact.id, fact.s, fact.o, fact._isState]),
            withdrawLast ? [] : [['f-7', '林舟', '苏州', true]]);
        assert.equal((await mod.rollbackSummaryOnce(host.context.chatId)).success, true);
        assert.deepEqual(disk().storySummary.json.facts, before.facts);
    });
}

// A real deletion is not an alias merge. A stale model update must never
// overwrite a replacement fact just because it has the old name and predicate.
test('alias resolution cannot redirect a deleted fact to a new row with the same labels', async () => {
    const before = await importFixture();
    const old = before.facts.find(fact => fact.id === 'f-3');
    const replacement = { s: old.s, p: old.p, o: '广州' };
    const errors = [], panel = manualPanelEntry(errors);
    host.context.chat.push({ mes: '你是谁？', is_user: true }, { mes: '旅人自称林舟。', is_user: false });
    host.generate = async () => {
        await editSection(panel, 'facts', [replacement], [old]);
        return JSON.stringify({ events: [], factUpdates: [{ s: old.s, p: old.p, o: '苏州' }],
            characterAliasUpdates: [{ from: ['旅人'], to: '林舟', evidence: '#26 旅人自报姓名' }] });
    };
    const result = await mod.runSummaryGeneration(25, { trigger: { delayFloors: 0 } });
    assert.deepEqual(errors, []);
    assert.equal(result.committed, true);
    const addresses = disk().storySummary.json.facts.filter(fact => fact.p === old.p);
    assert.equal(addresses.length, 1);
    assert.notEqual(addresses[0].id, old.id);
    assert.equal(addresses[0].s, '林舟');
    assert.equal(addresses[0].o, replacement.o);
});

// Acceptance: a failed batch stays pending until the retry corrects the exact
// field. Cost: skipped dialogue or leaking a previous answer into another call.
test('only the retry of the same batch receives the rejected field, never the raw reply', async () => {
    const before = await importFixture();
    host.context.chat.push({ mes: '走吗？', is_user: true }, { mes: '夏实点头，两人出发。', is_user: false });
    const requests = [];
    host.generate = async request => {
        requests.push({ feedback: request.retryFeedback, saved: disk().storySummary });
        if (requests.length === 3) return JSON.stringify({ events: [] });
        return JSON.stringify({ events: [
            { title: '提议出发', summary: '旅人提议出发。 (#25)' },
            { title: '点头', summary: '夏实点头。 (#26)' },
            { title: '同行', summary: requests.length === 1 ? 'reply-only private content (#27)' : '两人出发。 (#26)' },
        ] });
    };
    const run = summaryExecutionHarness(), config = { trigger: { delayFloors: 0 } };
    await run.autoRunSummaryWithRetry(25, config);
    assert.equal(requests.length, 2);
    assert.equal(requests[0].feedback, undefined);
    assert.deepEqual(requests[1].saved.json, before);
    assert.equal(requests[1].saved.lastSummarizedMesId, 23);
    const { feedback } = requests[1];
    assert.equal(feedback.path, 'events[2].summary');
    assert.ok(feedback.reason);
    assert.equal(JSON.stringify(feedback).includes('reply-only'), false);
    assert.equal(disk().storySummary.json.events.length, before.events.length + 3);
    assert.equal(disk().storySummary.lastSummarizedMesId, 25);
    host.context.chat.push({ mes: '然后呢？', is_user: true }, { mes: '继续走。', is_user: false });
    await run.autoRunSummaryWithRetry(27, config);
    assert.equal(requests.length, 3);
    assert.equal(requests[2].feedback, undefined);
});

test('editing a floor between attempts drops the correction even when the range is unchanged', async () => {
    await importFixture();
    host.context.chat.push({ mes: '出发吗？', is_user: true }, { mes: '继续等。', is_user: false });
    const requests = [];
    host.generate = async request => {
        requests.push(request);
        return requests.length === 1 ? '{}' : JSON.stringify({ events: [{ summary: '两人启程。 (#26)' }] });
    };
    const run = summaryExecutionHarness({ sleep: async () => { host.context.chat.at(-1).mes = '两人启程。'; } });
    await run.autoRunSummaryWithRetry(25, { trigger: { delayFloors: 0 } });
    assert.equal(requests.length, 2);
    assert.notEqual(requests[1].newHistoryText, requests[0].newHistoryText);
    assert.equal(requests[1].retryFeedback, undefined);
    assert.equal(disk().storySummary.lastSummarizedMesId, 25);
});

for (const failure of ['request', 'empty', 'parse', 'structure']) {
    test(`1000 floors with 980 summarized: ${failure} failure preserves memory and permits manual retry`, async () => {
        host.context.chat = Array.from({ length: 1000 }, (_, i) => ({ mes: `floor ${i + 1}`, is_user: i % 2 === 0 }));
        await mod.commitSummaryMemory(host.context.chatId, mod.prepareImportedSummary(mod.readSummaryMemory(), host.fixture.json, 979));
        const visibility = memoryVisibility();
        await visibility.applyHideState();
        const before = mod.readSummaryMemory(), flags = host.context.chat.map(message => message.is_system);
        const writes = host.writes, requests = [];
        host.generate = async request => {
            requests.push(request);
            if (failure === 'request') throw new Error('HTTP 429 provider key=never-display-this-secret');
            return failure === 'empty' ? '' : failure === 'parse' ? '{' : '{}';
        };
        const run = summaryExecutionHarness();
        const config = { trigger: { delayFloors: 0 } };
        await run.autoRunSummaryWithRetry(999, config);
        assert.equal(requests.length, 3);
        assert.equal(requests[0].retryFeedback, undefined);
        for (const request of requests.slice(1)) {
            if (failure === 'request') assert.equal(request.retryFeedback, undefined);
            else assert.equal(request.retryFeedback.code, failure);
        }
        assert.equal(run.isRunning(), false);
        assert.equal(run.messages.at(-2).isGenerating, false);
        assert.equal(run.messages.at(-1).type, 'CHAT_SUMMARY_STATE');
        assert.equal(run.messages.filter(message => message.type === 'SUMMARY_ERROR').at(-1).uncertain, false);
        const reason = summaryFailureReason(run.errors.at(-1));
        assert.ok(run.messages.filter(message => message.type === 'SUMMARY_ERROR').at(-1).message.includes(reason));
        assert.ok(run.toasts.at(-1).includes(reason));
        if (failure === 'request') assert.ok(reason.includes('HTTP 429'));
        if (failure === 'structure') {
            assert.equal(run.errors.at(-1).cause.path, 'events');
            assert.ok(reason.includes(run.errors.at(-1).cause.message));
        }
        assert.equal(JSON.stringify(run.messages).includes('never-display-this-secret'), false);
        assert.deepEqual(mod.readSummaryMemory(), before);
        assert.deepEqual(host.context.chat.map(message => message.is_system), flags);
        assert.equal(host.writes, writes);
        await visibility.applyHideState();
        assert.deepEqual(host.context.chat.map(message => message.is_system), flags);
        const pending = mod.buildIncrementalSlice(999, before.storySummary.lastSummarizedMesId, 100, 0);
        assert.equal(pending.count, 20);
        await run.handleManualGenerate(999, config);
        assert.ok(run.messages.filter(message => message.type === 'SUMMARY_ERROR').at(-1).message.includes(reason));
        host.generate = async request => {
            requests.push(request);
            assert.equal(request.newHistoryText, pending.text);
            return JSON.stringify({ events: [], factUpdates: [{ s: '旅人', p: '行程', o: '继续出发', isState: false }] });
        };
        await run.handleManualGenerate(999, config);
        assert.equal(requests.length, 5);
        assert.ok(requests.slice(3).every(request => request.retryFeedback === undefined));
        assert.equal(mod.getPublishedSummaryStore().lastSummarizedMesId, pending.endMesId);
        assert.equal(run.isRunning(), false);
        const attempts = run.summaryDiagnostics.read(getChatIdentity(host.context)).attempts;
        assert.equal(attempts.length, 5);
        assert.equal(attempts[0].outcome, 'completed');
        assert.equal(attempts[0].saveState, 'confirmed');
        assert.equal(attempts[1].automatic, false);
        assert.deepEqual(attempts.slice(2).map(item => item.attempt), [3, 2, 1]);
        assert.equal(new Set(attempts.slice(2).map(item => item.runId)).size, 1);
        for (const item of attempts.slice(1)) {
            assert.equal(item.outcome, 'failed');
            assert.equal(item.stage, failure === 'empty' ? 'response' : failure);
            assert.equal(item.reason, reason);
            assert.deepEqual(item.range, { from: 981, to: 1000 });
            assert.equal(item.saveState, 'not_started');
        }
    });
}

// Acceptance: attempt diagnostics preserve the real stop/failure/save boundary,
// including failures after saving. Cost: duplicate paid requests or lost diagnosis.
for (const scenario of ['preparation', 'timeout', 'not_saved', 'followup', 'stale']) {
    test(`summary execution diagnostics preserve ${scenario} outcome`, async () => {
        await importFixture();
        host.context.chat.push({ mes: 'new question', is_user: true }, { mes: 'new answer', is_user: false });
        const problem = new Error('fixture failure');
        const vectorization = scenario === 'followup' ? entry(['autoVectorizeMissingEventsInner'], {
            assertSummaryExecutionActive() {}, isVectorWriteSessionCurrent: () => true,
            getVectorConfig: () => ({ enabled: true }), getEngineFingerprint: () => 'fixture',
            getContext: () => host.context, getChatIdentity,
            getMeta: async () => null, collectMissingEventVectorPairs: async () => [{ id: 'fixture', text: 'fixture' }],
            mergeAbortSignals: () => null, embedForStorage: async () => { throw problem; },
            acknowledgeStoredEmbeddings() {},
        }) : null;
        if (scenario === 'followup') problem.cause = Object.assign(new Error('upstream throttled api_key=fixture-secret'), {
            status: 429, request: { authorization: 'request-secret' },
        });
        const run = summaryExecutionHarness({
            ...(scenario === 'preparation' ? { applyHideState: () => { throw problem; } } : {}),
            ...(scenario === 'followup' ? { autoVectorizeMissingEvents: (store, execution) =>
                vectorization.autoVectorizeMissingEventsInner(store, execution, {}, { update() {} }) } : {}),
        });
        host.generate = async () => {
            if (scenario === 'timeout') throw Object.assign(problem, { name: 'AbortError' });
            if (scenario === 'stale') host.context.chat.at(-1).mes = 'changed source';
            return JSON.stringify({ events: [], factUpdates: [] });
        };
        if (scenario === 'not_saved') host.mode = 'old';
        await run.handleManualGenerate(25, { trigger: { delayFloors: 0 } });
        const record = run.summaryDiagnostics.read(getChatIdentity(host.context)).attempts[0];
        assert.equal(record.stage, { preparation: 'preparation', timeout: 'request', not_saved: 'saving', followup: 'followup', stale: 'source_validation' }[scenario]);
        assert.equal(record.outcome, scenario === 'followup' ? 'followup_failed' : scenario === 'stale' ? 'stale' : 'failed');
        assert.equal(record.saveState, scenario === 'followup' ? 'confirmed' : scenario === 'not_saved' ? 'not_saved' : 'not_started');
        assert.equal(mod.getPublishedSummaryStore().lastSummarizedMesId, scenario === 'followup' ? 25 : 23);
        if (['preparation', 'timeout', 'followup'].includes(scenario)) {
            assert.ok(record.reason.includes(summaryFailureReason(problem)));
            assert.ok(run.messages.filter(message => message.type === 'SUMMARY_ERROR').at(-1).message.includes(record.reason));
        }
        if (scenario === 'followup') {
            assert.ok(record.reason.includes('429'));
            assert.ok(record.reason.includes('upstream throttled'));
            for (const secret of ['fixture-secret', 'request-secret']) {
                assert.equal(JSON.stringify([record, run.messages]).includes(secret), false);
            }
        }
    });
}

test('unconfirmed new summary keeps published hiding and never saves its draft through visibility', async () => {
    await importFixture();
    host.context.chat.push({ mes: 'new question', is_user: true }, { mes: 'new answer', is_user: false });
    const visibility = memoryVisibility();
    await visibility.applyHideState();
    const flags = host.context.chat.map(message => message.is_system), before = mod.readPublishedSummaryMemory();
    let finishSave;
    host.mode = 'read_fail';
    host.afterSave = () => new Promise(resolve => { finishSave = resolve; });
    const next = mod.readSummaryMemory();
    next.storySummary.lastSummarizedMesId = 25;
    next.storySummary.json.facts[0].o = 'unpublished';
    const saving = assert.rejects(mod.commitSummaryMemory(host.context.chatId, next), { uncertain: true });
    while (!finishSave) await Promise.resolve();
    const projecting = visibility.applyHideState();
    assert.deepEqual(mod.readPublishedSummaryMemory(), before);
    assert.deepEqual(host.context.chat.map(message => message.is_system), flags);
    finishSave(); await saving; await projecting;
    assert.deepEqual(host.context.chat.map(message => message.is_system), flags);
    const saveCount = visibility.saves.length, writes = host.writes;
    await visibility.clearHideState();
    assert.ok(host.context.chat.every(message => !message.is_system));
    await visibility.applyHideState();
    assert.deepEqual(host.context.chat.map(message => message.is_system), flags);
    assert.equal(visibility.saves.length, saveCount);
    assert.equal(host.writes, writes);
    assert.deepEqual(mod.readPublishedSummaryMemory(), before);
});

// Acceptance: confirmation without new content must publish the recovered view.
// Cost: stale summary / wrong hidden range, or a duplicate paid model request.
for (const automatic of [false, true]) test(`confirmed retry refreshes data and hiding without another model request (automatic: ${automatic})`, async () => {
    await importFixture();
    host.context.chat.push({ mes: 'new question', is_user: true }, { mes: 'new answer', is_user: false });
    const visibility = memoryVisibility();
    await visibility.applyHideState();
    const flags = host.context.chat.map(message => message.is_system);
    let requests = 0;
    host.generate = async () => {
        requests++;
        return JSON.stringify({ events: [], factUpdates: [{ s: '旅人', p: '行程', o: '继续出发', isState: false }] });
    };
    const run = summaryExecutionHarness({ applyHideState: visibility.applyHideState });
    host.mode = 'read_fail';
    await run.handleManualGenerate(25, { trigger: { delayFloors: 0 } });
    const next = mod.readSummaryMemory();
    assert.equal(mod.getMemoryCommitState(), 'unconfirmed');
    assert.equal(mod.getPublishedSummaryStore().lastSummarizedMesId, 23);
    assert.deepEqual(host.context.chat.map(message => message.is_system), flags);
    const writes = host.writes;
    await run.handleManualGenerate(25, { trigger: { delayFloors: 0 } });
    assert.equal(run.isRunning(), false);
    assert.equal(run.messages.filter(message => message.type === 'SUMMARY_ERROR').at(-1).uncertain, true);
    const messageCount = run.messages.length;
    host.mode = 'save';
    await (automatic ? run.autoRunSummaryWithRetry : run.handleManualGenerate)(25, { trigger: { delayFloors: 0 } });
    assert.equal(mod.getMemoryCommitState(), 'ready');
    assert.deepEqual(mod.readPublishedSummaryMemory(), next);
    assert.equal(host.writes, writes);
    assert.equal(requests, 1);
    assert.equal(run.isRunning(), false);
    const recoveryMessages = run.messages.slice(messageCount);
    const data = recoveryMessages.find(message => message.type === 'SUMMARY_FULL_DATA')?.payload;
    assert.equal(data?.lastSummarizedMesId, 25);
    assert.deepEqual(data.facts, next.storySummary.json.facts);
    const stats = recoveryMessages.find(message => message.type === 'SUMMARY_BASE_DATA')?.stats;
    assert.equal(stats?.summarizedUpTo, 26);
    assert.equal(stats.pendingFloors, 0);
    assert.equal(stats.hiddenCount, 22);
    assert.deepEqual(host.context.chat.map(message => !!message.is_system), host.context.chat.map((_, floor) => floor < 22));
    const attempts = run.summaryDiagnostics.read(getChatIdentity(host.context)).attempts;
    assert.equal(attempts[0].outcome, 'no_content');
    assert.equal(attempts[1].stage, 'preparation');
    assert.equal(attempts[1].saveState, 'unconfirmed');
    assert.equal(attempts[2].stage, 'saving');
    assert.equal(attempts[2].saveState, 'unconfirmed');
});

// Acceptance: stop frees this run while independent consistency/IO work continues.
// Cost: locked retry entry, cross-chat late results, or duplicate model requests.
for (const stage of ['source', 'writer']) for (const automatic of [false, true]) {
    test(`stop during ${stage} preparation frees the run before independent work settles (automatic: ${automatic})`, async t => {
        await importFixture();
        let finish, entered, requests = 0;
        const pending = new Promise(resolve => { finish = resolve; });
        const started = new Promise(resolve => { entered = resolve; });
        let completed = false;
        const writing = vectorWrites.runVectorWriteTask({ chatId: host.context.chatId, scope: vectorWrites.VECTOR_WRITE_SCOPES.IO }, async () => {
            entered(); await pending; completed = true;
        });
        t.after(async () => { finish(); await writing; });
        await started;
        const run = summaryExecutionHarness({
            synchronizeCurrentSources: stage === 'source' ? () => writing : async () => {},
            runSummaryGeneration: async () => { requests++; return { success: true }; },
        });
        const generate = automatic ? run.autoRunSummaryWithRetry : run.handleManualGenerate;
        const first = generate(23, {});
        await nextTurn();
        await run.handleFrameMessage({ data: { type: 'REQUEST_CANCEL' } });
        await nextTurn();
        assert.equal(run.isRunning(), false);
        assert.equal(completed, false);
        assert.equal(requests, 0);
        await first;
        assert.equal(run.summaryDiagnostics.read(getChatIdentity(host.context)).attempts[0].outcome, 'cancelled');
        // Another request owns a new run while the cancelled waiter remains pending.
        const second = generate(23, {});
        await nextTurn();
        assert.equal(run.isRunning(), true);
        finish(); await writing; await second;
        assert.equal(requests, 1);
        assert.equal(run.isRunning(), false);
        assert.equal(run.messages.some(message => message.type === 'SUMMARY_ERROR'), false);
    });
}

test('a cancelled source waiter logs a late failure without touching the new chat or run', async () => {
    await importFixture();
    let rejectSource;
    const source = new Promise((_resolve, reject) => { rejectSource = reject; });
    const run = summaryExecutionHarness({ synchronizeCurrentSources: () => source });
    const first = run.handleManualGenerate(23, {});
    await nextTurn();
    run.cancelActiveSummaryExecution();
    host.context = { ...host.context, chatId: 'another-chat' };
    await first;
    const messageCount = run.messages.length;
    const error = new Error('independent source repair failed');
    rejectSource(error);
    await nextTurn();
    assert.equal(run.isRunning(), false);
    assert.equal(run.messages.length, messageCount);
    assert.ok(run.errors.includes(error));
});

test('reconfirmation publishes the saved range even when the remaining-range request fails', async () => {
    await importFixture();
    host.context.chat.push(...Array.from({ length: 4 }, (_, i) => ({ mes: `new ${i}`, is_user: i % 2 === 0 })));
    const visibility = memoryVisibility();
    const run = summaryExecutionHarness({ applyHideState: visibility.applyHideState });
    host.mode = 'read_fail';
    let requests = 0;
    host.generate = async () => {
        requests++;
        return JSON.stringify({ events: [], factUpdates: [{ s: '旅人', p: '行程', o: '继续出发', isState: false }] });
    };
    await run.handleManualGenerate(27, { trigger: { delayFloors: 0, maxPerRun: 2 } });
    assert.equal(mod.getMemoryCommitState(), 'unconfirmed');
    const next = mod.readSummaryMemory(), writes = host.writes;
    host.mode = 'save';
    host.generate = async request => {
        requests++;
        assert.equal(request.newHistoryText, mod.buildIncrementalSlice(27, 25, 2, 0).text);
        throw new Error('provider offline');
    };
    const messageCount = run.messages.length;
    await run.handleManualGenerate(27, { trigger: { delayFloors: 0, maxPerRun: 2 } });
    const recovery = run.messages.slice(messageCount);
    assert.equal(recovery.find(message => message.type === 'SUMMARY_FULL_DATA')?.payload.lastSummarizedMesId, 25);
    assert.equal(recovery.find(message => message.type === 'SUMMARY_BASE_DATA')?.stats.hiddenCount, 22);
    assert.deepEqual(mod.readPublishedSummaryMemory(), next);
    assert.equal(requests, 2);
    assert.equal(host.writes, writes);
    assert.equal(run.isRunning(), false);
});

for (const switchTarget of ['chat', 'character']) test(`late generation failure after a ${switchTarget} switch does not report into or cancel from the new chat`, async () => {
    await importFixture();
    host.context.chat.push({ mes: 'new question', is_user: true }, { mes: 'new answer', is_user: false });
    let rejectRequest;
    host.generate = () => new Promise((_resolve, reject) => { rejectRequest = reject; });
    const run = summaryExecutionHarness();
    const owner = getChatIdentity(host.context);
    const generating = run.handleManualGenerate(25, { trigger: { delayFloors: 0 } });
    while (!rejectRequest) await nextTurn();
    host.context = { ...host.context, ...(switchTarget === 'chat' ? { chatId: 'another-chat' }
        : { characterId: 1, characters: [...host.context.characters, { avatar: 'another-character.png' }] }) };
    run.notifySummaryState();
    assert.equal(run.messages.at(-1).isGenerating, false);
    const messageCount = run.messages.length;
    await run.handleFrameMessage({ data: { type: 'REQUEST_CANCEL' } });
    assert.equal(run.messages.length, messageCount);
    rejectRequest(new Error('late failure'));
    await generating;
    assert.equal(run.messages.slice(messageCount).some(message => message.type === 'SUMMARY_ERROR' || message.type === 'SUMMARY_STATUS'), false);
    assert.equal(run.isRunning(), false);
    assert.equal(run.summaryDiagnostics.read(getChatIdentity(host.context)).total, 0);
    assert.equal(run.summaryDiagnostics.read(owner).attempts[0].outcome, 'cancelled');
});

test('same-chat reload preserves every persisted L0/L1 row and extraction receipt with zero writes', async t => {
    await importFixture(); await seedAnchors();
    const context = host.context;
    await seedCacheRange(context.chatId, [0, 1, 2, 3]);
    const tracker = mod.createMessageSourceTracker(); tracker.reset(context);
    const beforeMemory = mod.readSummaryMemory();
    const beforeTables = await Promise.all(mod.db.tables.map(table => table.toArray()));
    const saves = host.writes, writes = observeCacheWrites(t);
    context.chat.splice(0, context.chat.length, ...structuredClone(context.chat));
    host.metadata = structuredClone(host.files.get(context.chatId));
    mod.reload();
    tracker.switchChat(context);
    assert.equal((await mod.synchronizeSourceCaches(tracker, context)).status, 'unchanged');
    assert.deepEqual(mod.readSummaryMemory(), beforeMemory);
    assert.deepEqual(await Promise.all(mod.db.tables.map(table => table.toArray())), beforeTables);
    assert.equal(host.writes, saves);
    assert.equal(writes(), 0);
});

// Acceptance: background synchronization during the host's clear -> fetch ->
// CHAT_CHANGED window must preserve memory, hidden flags and all persisted rows.
// Cost: lost summaries, a locked imported baseline, and runaway prompt tokens.
for (const history of ['generated', 'imported', 'invalid']) test(`empty reload window preserves ${history} memory without any writes`, async t => {
    if (history === 'generated') {
        host.generate = async () => JSON.stringify({ events: [], factUpdates: [
            { s: '旅人', p: '行程', o: '共同出发', isState: false },
        ] });
        await mod.runSummaryGeneration(23, { trigger: { delayFloors: 0 } });
    } else await importFixture();
    await seedAnchors();
    if (history === 'invalid') {
        ext().storySummary.summaryInvalid = true;
        await host.context.saveMetadata();
    }
    const context = host.context;
    context.chat.forEach((message, floor) => { message.is_system = floor < 20; });
    await seedCacheRange(context.chatId, [0, 1, 3, 23]);
    const tracker = mod.createMessageSourceTracker(); tracker.reset(context);
    const before = mod.readSummaryMemory(), stored = structuredClone(disk());
    const tables = await Promise.all(mod.db.tables.map(table => table.toArray()));
    const saves = host.writes, writes = observeCacheWrites(t);
    const savedChat = structuredClone(context.chat);
    context.chat.length = 0;
    for (let probe = 0; probe < 3; probe++) {
        assert.equal((await mod.synchronizeSourceCaches(tracker, context)).status, 'deferred');
        assert.deepEqual(mod.readSummaryMemory(), before);
        assert.deepEqual(disk(), stored);
    }
    context.chat.push(...savedChat);
    host.metadata = structuredClone(host.files.get(context.chatId));
    mod.reload(); tracker.switchChat(context);
    assert.equal((await mod.synchronizeSourceCaches(tracker, context)).status, 'unchanged');
    assert.equal(tracker.inspect(context), null);
    assert.deepEqual(mod.readSummaryMemory(), before);
    assert.deepEqual(disk(), stored);
    assert.deepEqual(context.chat, savedChat);
    assert.deepEqual(await Promise.all(mod.db.tables.map(table => table.toArray())), tables);
    assert.equal(host.writes, saves);
    assert.equal(writes(), 0);
});

function sourceReloadEntry(tracker, overrides = {}) {
    const noop = () => {};
    return entry(['handleChatChanged', 'synchronizeCurrentSources', 'ensureCurrentSources', 'waitForSummaryPreparation',
        'runContentChangeSync', 'handleMessageDeleted'], {
        pendingEmptyDeletion: null, AbortController,
        ...mod, ...vectorWrites, createAbortError, throwIfSignalAborted, memorySaveError, SUMMARY_FEEDBACK_COPY,
        getContext: () => host.context, getChatIdentity, messageSources: tracker, isChatStale: () => false,
        memoryMaintenance: { deleted: noop, rolledBack: noop },
        ensureHideOwnership: async () => {},
        isStorySummaryEnabledForCurrentChat: () => true, events: {}, frameReady: false,
        MODULE_ID: 'summary', lastRecallLogText: '', activeChatId: host.context.chatId,
        runVectorWriteTask: async (_options, work) => work(),
        clearDeferredBackgroundTasks: noop, postToFrame: noop, notifySummaryState: noop,
        notifyStorySummaryChatState: noop, initButtonsForAll: noop, logRecallRuntimeCheckpoint: noop,
        retainRecallRuntimeOnly: noop, applyHideState: noop, refreshEntityLexiconAndWarmup: noop,
        replaceEventDocuments: noop, invalidateLexicalIndex: noop, scheduleLexicalWarmup: noop,
        CHAT_CHANGE_LEXICAL_WARMUP_MS: 0, embeddingConnection: { warmup: noop },
        scheduleVectorIntegrityCheck: noop, getMeta: chatId => mod.metaTable.get(chatId),
        cancelPendingHide: noop,
        reportMemorySaveFailure: assert.fail, xbLog: { error: assert.fail },
        rememberVectorMaintenance: noop, recallReuse: { invalidate: noop, historyChanged: noop },
        removeDocumentsFromFloor: noop, removeDocumentsByFloor: noop,
        scheduleAutoL0Backfill: noop, AUTO_L0_BACKFILL_DELAY_MS: 0,
        clearHideState: () => assert.fail('reload cleared hidden flags'),
        ...overrides,
    });
}

// A partial body (including a nonempty prefix) never retires persisted memory.
for (const loadedBeforeEvent of [0, 1, 24]) test(`opening a chat preserves every persisted row with ${loadedBeforeEvent} floors visible before CHAT_CHANGED`, async () => {
    await importFixture(); await seedAnchors();
    const context = host.context, savedChat = structuredClone(context.chat);
    await seedCacheRange(context.chatId, [0, 1, 3, 23]);
    context.chat.length = 0;
    const tracker = mod.createMessageSourceTracker(); tracker.reset(context);
    const before = mod.readSummaryMemory(), stored = structuredClone(disk()), saves = host.writes;
    const tables = await Promise.all(mod.db.tables.map(table => table.toArray()));
    context.chat.push(...structuredClone(savedChat.slice(0, loadedBeforeEvent)));
    const ui = sourceReloadEntry(tracker, { runVectorWriteTask: () => assert.fail('loading started a write') });
    await ui.handleChatChanged(context.chatId, { reload: true });
    assert.deepEqual(mod.readSummaryMemory(), before);
    assert.deepEqual(disk(), stored);
    assert.equal(host.writes, saves);
    assert.deepEqual(await Promise.all(mod.db.tables.map(table => table.toArray())), tables);
    context.chat.splice(0, context.chat.length, ...structuredClone(savedChat));
    tracker.switchChat(context);
    assert.equal(tracker.inspect(context), null);
    await sourceReloadEntry(tracker).handleChatChanged(context.chatId, { reload: true });
    assert.deepEqual(mod.readSummaryMemory(), before);
    assert.equal(host.writes, saves);
    await context.saveMetadata();
    host.metadata = structuredClone(host.files.get(context.chatId)); mod.reload();
    assert.deepEqual(mod.readSummaryMemory(), before);
    assert.deepEqual(await Promise.all(mod.db.tables.map(table => table.toArray())), tables);
});

for (const shortened of [false, true]) {
    test(`loaded ${shortened ? 'shortened' : 'unchanged'} body initializes the panel without rolling back saved memory`, async () => {
        await generatedSourceRecoveryFixture();
        const context = host.context, tracker = mod.createMessageSourceTracker();
        const visibility = memoryVisibility();
        await visibility.applyHideState();
        // The saved summary reaches 25, but the loaded file only has floors 0..23.
        if (shortened) context.chat.splice(24);
        tracker.reset(context);
        const initialized = new Set(), panel = [];
        const boundary = mod.getSummaryStore().lastSummarizedMesId;
        const ui = sourceReloadEntry(tracker, {
            frameReady: true,
            runVectorWriteTask: () => assert.fail('loading started a write'),
            applyHideState: async () => { initialized.add('hide'); await visibility.applyHideState(); },
            sendFrameBaseData: async (store, length) => { panel.push({ boundary: store.lastSummarizedMesId, length }); },
            sendFrameFullData: (store, length) => { panel.push({ boundary: store.lastSummarizedMesId, length }); },
            sendAnchorStatsToFrame: async () => { initialized.add('anchor-stats'); },
            sendVectorStatsToFrame: async () => { initialized.add('vector-stats'); },
            refreshEntityLexiconAndWarmup: () => { initialized.add('lexicon'); },
            replaceEventDocuments: () => { initialized.add('index'); },
            scheduleLexicalWarmup: () => { initialized.add('index-warmup'); },
            embeddingConnection: { warmup: async () => { initialized.add('connection'); } },
            scheduleVectorIntegrityCheck: () => { initialized.add('integrity'); },
            notifyStorySummaryChatState: () => { if (initialized.has('integrity')) initialized.add('state'); },
        });
        await ui.handleChatChanged(context.chatId, { reload: true });
        assert.deepEqual(initialized, new Set(['hide', 'anchor-stats', 'vector-stats', 'lexicon', 'index',
            'index-warmup', 'connection', 'integrity', 'state']));
        assert.deepEqual(panel, Array.from({ length: 2 }, () => ({ boundary, length: context.chat.length })));
        assert.equal(mod.getSummaryStore().lastSummarizedMesId, boundary);
        assert.equal(disk().storySummary.lastSummarizedMesId, boundary);
    });
}

test('a queued native deletion is not replayed as a new deletion during reload', async () => {
    await importFixture();
    const context = host.context;
    context.chat.push({ mes: 'new question', is_user: true }, { mes: 'new reply', is_user: false });
    await seedAnchors();
    await seedCacheRange(context.chatId, Array.from({ length: 26 }, (_, floor) => floor));
    const tracker = mod.createMessageSourceTracker(); tracker.reset(context);
    context.chat.pop();
    const saved = structuredClone(context.chat), before = mod.readSummaryMemory(), saves = host.writes;
    const ui = sourceReloadEntry(tracker, {
        runVectorWriteTask: async (_options, work) => { context.chat.length = 0; return work(); },
    });
    assert.equal((await ui.synchronizeCurrentSources(context.chatId, 'delete', null, { remaining: saved.length })).status, 'deferred');
    context.chat.push(...saved); tracker.switchChat(context);
    assert.equal(tracker.inspect(context).rollbackFromFloor, 25);
    assert.equal((await mod.synchronizeSourceCaches(tracker, context)).status, 'synced');
    assert.deepEqual(mod.readSummaryMemory().storySummary, before.storySummary);
    assert.ok(host.writes > saves);
    await context.saveMetadata();
    host.metadata = structuredClone(host.files.get(context.chatId)); mod.reload();
    assert.deepEqual(mod.readSummaryMemory().stateAtoms, before.stateAtoms);
    assert.deepEqual((await mod.getAllChunks(context.chatId)).map(row => row.floor).sort((a, b) => a - b),
        Array.from({ length: 25 }, (_, floor) => floor));
    assert.equal(await mod.chunkVectorsTable.get([context.chatId, 'c-25-0']), undefined);
});

test('a zero notification with 23 saved messages cannot clear paid memory or overwrite the chat', async () => {
    await importFixture(); await seedAnchors();
    const ctx = host.context, tracker = mod.createMessageSourceTracker();
    tracker.reset(ctx);
    await seedCacheRange(ctx.chatId, ctx.chat.map((_, i) => i));
    const messages = ctx.chat.slice(0, -1), before = structuredClone(disk()), saves = host.writes;
    const vectors = await mod.chunkVectorsTable.toArray();
    ctx.chat.length = 0;
    const read = Promise.withResolvers();
    globalThis.fetch = async () => { read.resolve(); return Response.json([{ chat_metadata: host.files.get(ctx.chatId) }, ...messages]); };
    const ui = sourceReloadEntry(tracker);
    const pending = ui.handleMessageDeleted(ctx.chatId, 0);
    await read.promise;
    ctx.chat.push(...structuredClone(messages));
    reloadSourceRecovery(); tracker.switchChat(ctx);
    ui.pendingEmptyDeletion.abort();
    assert.equal((await pending).status, 'deferred');
    assert.equal(tracker.inspect(ctx), null);
    assert.deepEqual(disk(), before);
    assert.deepEqual(ext().stateAtoms, before.stateAtoms);
    assert.deepEqual(await mod.chunkVectorsTable.toArray(), vectors);
    assert.equal(host.writes, saves);
});

test('deleting an unmemorized last reply adds no host save or readback; older memory survives reopen', async () => {
    await importFixture(); await seedAnchors();
    const ctx = host.context, tracker = mod.createMessageSourceTracker();
    await seedCacheRange(ctx.chatId, [1, 3, 10]);
    ctx.chat.push({ mes: 'not summarized yet' });
    tracker.reset(ctx); ctx.chat.pop();
    const io = [host.writes, host.reads], before = structuredClone(disk()), vectors = await mod.chunkVectorsTable.toArray();
    assert.equal((await sourceReloadEntry(tracker).handleMessageDeleted(ctx.chatId, ctx.chat.length)).status, 'synced');
    assert.deepEqual([host.writes, host.reads], io);
    await ctx.saveMetadata(); reloadSourceRecovery();
    assert.deepEqual(ext().stateAtoms, before.stateAtoms);
    assert.deepEqual(ext().storySummary.json, before.storySummary.json);
    assert.deepEqual(await mod.chunkVectorsTable.toArray(), vectors);
});

for (const fastSend of [false, true]) test('last-message delete saved after its notification resumes the same chat, fast send=' + fastSend, async t => {
    host.generate = async () => JSON.stringify({ events: [], factUpdates: [
        { s: '旅人', p: '行程', o: '共同出发', isState: false },
    ] });
    await mod.runSummaryGeneration(23, { trigger: { delayFloors: 0 } });
    await seedAnchors();
    const ctx = host.context, tracker = mod.createMessageSourceTracker();
    await seedCacheRange(ctx.chatId, [1, 3]);
    await seedCacheRange('untouched', [1]);
    tracker.reset(ctx);
    const old = ctx.chat.slice(), read = Promise.withResolvers();
    ctx.chat.length = 0;
    let wake;
    const originalObserver = globalThis.PerformanceObserver;
    t.after(() => { globalThis.PerformanceObserver = originalObserver; });
    globalThis.PerformanceObserver = class {
        constructor(callback) { wake = () => callback({ getEntries: () => [{ name: 'http://localhost/api/chats/save' }] }); }
        observe() {} disconnect() { wake = null; }
    };
    const normalFetch = globalThis.fetch;
    let saved = false, confirming = true;
    globalThis.fetch = async (...args) => {
        if (!saved) { read.resolve(); return Response.json([{ chat_metadata: host.files.get(ctx.chatId) }, ...old]); }
        if (confirming) { confirming = false; return Response.json([{ chat_metadata: host.files.get(ctx.chatId) }, ...ctx.chat]); }
        return normalFetch(...args);
    };
    const pending = sourceReloadEntry(tracker).handleMessageDeleted(ctx.chatId, 0);
    await read.promise;
    const send = () => {
        ctx.chat.push({ mes: 'first of the new story', is_user: true, send_date: 'after deletion' });
        tracker.observeFirstSent(ctx, 0);
    };
    if (fastSend) send();
    saved = true; wake();
    assert.equal((await pending).status, 'synced');
    if (!fastSend) send();
    tracker.retain(ctx);
    ctx.chat.push({ mes: 'new reply' });
    assert.equal(tracker.observeCompletion(ctx, 1), true);
    assert.equal(tracker.isLoaded(ctx), true);
    await ctx.saveMetadata(); reloadSourceRecovery();
    assert.equal(ext().storySummary.lastSummarizedMesId, -1);
    assert.deepEqual(ext().stateAtoms, []);
    assert.equal(await mod.chunkVectorsTable.where('chatId').equals(ctx.chatId).count(), 0);
    assert.equal(await mod.chunkVectorsTable.where('chatId').equals('untouched').count(), 1);
});

test('an explicit delete-all event still rolls back generated memory through the native entry', async () => {
    host.generate = async () => JSON.stringify({ events: [], factUpdates: [
        { s: '旅人', p: '行程', o: '共同出发', isState: false },
    ] });
    await mod.runSummaryGeneration(23, { trigger: { delayFloors: 0 } });
    const context = host.context, tracker = mod.createMessageSourceTracker();
    await seedAnchors();
    await seedCacheRange(context.chatId, [0, 1, 2, 3]);
    await seedCacheRange('another-chat', [0, 1]);
    const otherChunks = await mod.getAllChunks('another-chat');
    const otherVectors = await mod.chunkVectorsTable.where('chatId').equals('another-chat').toArray();
    tracker.reset(context);
    const ui = sourceReloadEntry(tracker, {
        handleMessageUpdated() {}, cancelPendingHide() {},
    });
    context.chat.length = 0;
    assert.equal((await ui.handleMessageDeleted(context.chatId, 0)).status, 'synced');
    assert.equal(mod.getSummaryStore().lastSummarizedMesId, -1);
    assert.equal(mod.getSummaryStore().json, null);
    assert.equal(disk().storySummary.lastSummarizedMesId, -1);
    assert.equal(tracker.inspect(context), null);
    host.metadata = structuredClone(host.files.get(context.chatId)); mod.reload();
    assert.deepEqual(mod.readSummaryMemory().stateAtoms, []);
    assert.deepEqual(await mod.getAllChunks(context.chatId), []);
    assert.deepEqual(await mod.getAllChunks('another-chat'), otherChunks);
    assert.deepEqual(await mod.chunkVectorsTable.where('chatId').equals('another-chat').toArray(), otherVectors);
});

test('editing the first floor while appending keeps every unaffected paid vector after saving and reopening', async () => {
    await importFixture(); await seedAnchors();
    const context = host.context;
    const tracker = mod.createMessageSourceTracker(); tracker.reset(context);
    const floors = Array.from({ length: context.chat.length }, (_, floor) => floor);
    await seedCacheRange(context.chatId, floors);
    const preservedChunks = await mod.getAllChunks(context.chatId);
    const preservedVectors = await mod.chunkVectorsTable.toArray();
    const beforeAnchors = structuredClone(ext().stateAtoms);
    const summary = structuredClone(ext().storySummary.json);
    context.chat[0].mes += ' revised';
    context.chat.push({ mes: 'a new floor', is_user: true });
    assert.equal((await sourceReloadEntry(tracker).synchronizeCurrentSources(context.chatId, 'edit', 0)).status, 'unchanged');
    await context.saveMetadata();
    host.metadata = structuredClone(host.files.get(context.chatId)); mod.reload();
    assert.deepEqual(await mod.getAllChunks(context.chatId), preservedChunks);
    assert.deepEqual(await mod.chunkVectorsTable.toArray(), preservedVectors);
    assert.deepEqual(ext().stateAtoms, beforeAnchors);
    assert.deepEqual(ext().storySummary.json, summary);
    const read = mod.readMemorySources({
        chat: context.chat, store: ext().storySummary, atoms: ext().stateAtoms,
        byFloor: ext().l0Index.byFloor, chunks: [],
    });
    assert.deepEqual(read.store.json, summary);
    assert.deepEqual(read.atoms, beforeAnchors);
});

test('preparation stops cleanly while reloading and resumes after CHAT_CHANGED', async () => {
    await importFixture();
    const context = host.context, saved = structuredClone(context.chat);
    const tracker = mod.createMessageSourceTracker(); tracker.reset(context);
    const ui = sourceReloadEntry(tracker);
    context.chat.length = 0;
    await assert.rejects(ui.ensureCurrentSources(null, { requireSummary: false }), { name: 'AbortError' });
    context.chat.push(...saved); tracker.switchChat(context);
    await ui.ensureCurrentSources(null, { requireSummary: false });
    assert.equal(tracker.inspect(context), null);
});

// Acceptance: variable rollback cannot retire summary sources; the source owner
// handles real edits and preserves later floors. Cost: unrelated memory loss.
test('variable rollback leaves summary sources to their own change tracker', async () => {
    await seedAnchors();
    await seedCacheRange(host.context.chatId, [0, 1, 2, 3]);
    const tracker = mod.createMessageSourceTracker(); tracker.reset(host.context);
    const before = mod.readSummaryMemory();
    const beforeTables = await Promise.all(mod.db.tables.map(table => table.toArray()));
    const io = { writes: host.writes, reads: host.reads };
    // Execute the real shared rollback entry without unrelated variable parsing.
    const source = readFileSync(new URL('../../variables/variables-core.js', import.meta.url), 'utf8');
    const declaration = parse(source, { sourceType: 'module', ecmaVersion: 'latest' }).body
        .find(node => node.type === 'FunctionDeclaration' && node.id.name === 'rollbackToPreviousOfAsync');
    const rolledBack = [];
    const rollback = runInNewContext(`(${source.slice(declaration.start, declaration.end)})`, {
        globalThis, console, stateApi: null, getVariablesMode: () => '1.0',
        rollbackToPreviousOf: floor => rolledBack.push(floor),
    });
    mod.initStateIntegration();
    await rollback(1);
    await Promise.all(host.background);
    assert.deepEqual(rolledBack, [1]);
    assert.deepEqual(mod.readSummaryMemory(), before);
    assert.deepEqual(await Promise.all(mod.db.tables.map(table => table.toArray())), beforeTables);
    assert.equal(globalThis.LWB_StateRollbackHook, undefined);
    assert.equal((await mod.synchronizeSourceCaches(tracker, host.context, { kind: 'edit', floor: 1 })).status, 'unchanged');
    assert.deepEqual({ writes: host.writes, reads: host.reads }, io);

    host.context.chat[1].mes += ' corrected';
    assert.equal((await mod.synchronizeSourceCaches(tracker, host.context, { kind: 'edit', floor: 1 })).status, 'unchanged');
    assert.deepEqual(ext().stateAtoms, before.stateAtoms);
    assert.deepEqual(await Promise.all(mod.db.tables.map(table => table.toArray())), beforeTables);
    assert.deepEqual({ writes: host.writes, reads: host.reads }, io);
});

for (const failure of ['cache', 'save']) test(`source safety depends on cache cleanup, not an extra ${failure} save`, async t => {
    await seedAnchors();
    await seedCacheRange(host.context.chatId, [0, 1, 2, 3]);
    const tracker = mod.createMessageSourceTracker(); tracker.reset(host.context);
    host.context.chat[0].mes += ' changed';
    if (failure === 'cache') {
        const fail = () => { throw new Error('storage unavailable'); };
        mod.chunkVectorsTable.hook('deleting', fail);
        t.after(() => mod.chunkVectorsTable.hook('deleting').unsubscribe(fail));
    } else host.mode = 'old';
    const beforeIO = { writes: host.writes, reads: host.reads };
    assert.equal((await mod.synchronizeSourceCaches(tracker, host.context)).status, 'unchanged');
    assert.equal(tracker.inspect(host.context), null);
    assert.equal(mod.isSummaryConsumable(ext().storySummary, host.context.chat.length), true);
    assert.deepEqual({ writes: host.writes, reads: host.reads }, beforeIO);
});

for (const kind of ['edit', 'swipe']) test(`queued ${kind} survives leaving and returning before the consistency writer runs`, async () => {
    await importFixture(); await seedAnchors();
    const context = host.context;
    await seedCacheRange(context.chatId, [0, 1, 2, 3]);
    const tracker = mod.createMessageSourceTracker(); tracker.reset(context);
    context.chat[1].mes += ' changed';
    mod.retainSourceChange(tracker, context, { kind, floor: 1, remaining: context.chat.length });
    const other = { chatId: 'other', chat: [] };
    tracker.switchChat(other);
    assert.equal((await mod.synchronizeSourceCaches(tracker, other, { kind, floor: 1, isCurrent: () => false })).status, 'stale');
    tracker.switchChat(context);
    const result = await mod.synchronizeSourceCaches(tracker, context);
    assert.equal(await mod.chunksTable.where('[chatId+floor]').equals([context.chatId, 1]).count(), Number(kind === 'edit'));
    if (kind === 'edit') {
        assert.equal(result.status, 'unchanged');
        assert.equal(tracker.inspect(context), null);
        assert.equal(mod.isSummaryConsumable(ext().storySummary, context.chat.length), true);
        await context.saveMetadata();
    } else {
        // Historical swipe crossed the imported baseline: preserve, but block L2.
        assert.equal(result.status, 'failed');
        assert.equal(ext().storySummary.sourceRollbackFromFloor, 1);
        assert.equal(ext().storySummary.sourceInvalidFromFloor, undefined);
        assert.equal(mod.isSummaryConsumable(ext().storySummary, context.chat.length), false);
    }
    await assertMemoryAfterSourceReopen();
});

function importEntry(tracker) {
    const noop = () => {};
    return entry(['importSummaryMemoryPackage', 'extractSummaryImportJson', 'cloneSummaryJsonForPortability',
        'normalizePortableFact', 'normalizeInternalFact', 'stripFloorMarker'], { ...mod, getContext: () => host.context, messageSources: tracker,
        invalidateLexicalIndex: noop, refreshEntityLexiconAndWarmup: noop, scheduleLexicalWarmup: noop,
        clearHideState: noop, sendFrameBaseData: noop, sendFrameFullData: noop, sendAnchorStatsToFrame: noop,
        sendVectorStatsToFrame: noop, notifyStorySummaryChatState: noop });
}

for (const order of ['event-first', 'background-first']) for (const sameText of [false, true]) test(`${order}: a selected swipe change cannot leave imported L2 consumable (same text: ${sameText})`, async () => {
    await importFixture(); await seedAnchors();
    const context = host.context;
    context.chat[1].swipe_id = 0;
    const tracker = mod.createMessageSourceTracker(); tracker.reset(context);
    context.chat[1].swipe_id = 1;
    if (!sameText) context.chat[1].mes += ' selected another branch';
    const first = await mod.synchronizeSourceCaches(tracker, context, order === 'event-first' ? { kind: 'swipe', floor: 1 } : {});
    assert.equal(first.status, !sameText && order === 'event-first' ? 'failed' : 'unchanged');
    await mod.synchronizeSourceCaches(tracker, context, { kind: 'swipe', floor: 1 });
    assert.equal(mod.isSummaryConsumable(ext().storySummary, context.chat.length), sameText);
    assert.equal(ext().storySummary.sourceRollbackFromFloor, sameText ? undefined : 1);
    await assertMemoryAfterSourceReopen();
});

for (const generated of [false, true]) test(`unselected swipe deletion then immediate edit preserves L2 (generated: ${generated})`, async t => {
    await importFixture(); await seedAnchors();
    const context = host.context;
    if (generated) {
        context.chat.push({ mes: '次日', is_user: true }, { mes: '共同出发', is_user: false });
        host.generate = async () => JSON.stringify({ events: [], factUpdates: [{ s: '旅人', p: '行程', o: '共同出发', isState: false }] });
        await mod.runSummaryGeneration(25, { trigger: { delayFloors: 0 } });
    }
    const floor = generated ? 25 : 1;
    await seedCacheRange(context.chatId, [floor]);
    const message = context.chat[floor];
    message.swipes = ['unused', message.mes]; message.swipe_id = 1;
    const tracker = mod.createMessageSourceTracker(); tracker.reset(context);
    const before = structuredClone(ext().storySummary);
    const metadataWrites = host.writes, cacheWrites = observeCacheWrites(t);
    message.swipes.splice(0, 1); message.swipe_id = 0;
    mod.retainSourceChange(tracker, context, { kind: 'swipe', floor });
    assert.equal(host.writes, metadataWrites);
    assert.equal(cacheWrites(), 0);
    // No intervening inspect/sync: the edit must not disguise the renumbering as a branch replacement.
    message.mes += ' ordinary edit'; message.swipes[0] = message.mes;
    assert.equal((await mod.synchronizeSourceCaches(tracker, context, { kind: 'edit', floor })).status, 'unchanged');
    assert.deepEqual(ext().storySummary.json, before.json);
    assert.equal(ext().storySummary.lastSummarizedMesId, before.lastSummarizedMesId);
    assert.equal(mod.isSummaryConsumable(ext().storySummary, context.chat.length), true);
    assert.equal(await mod.chunksTable.where('[chatId+floor]').equals([context.chatId, floor]).count(), 1);
    assert.equal(host.writes, metadataWrites);
    await context.saveMetadata();
    assert.deepEqual(disk(), ext());
});

// Verified native contracts: 1.14 loads the replacement before deletion notification
// and then reloads; 1.18 notifies first, then loads it and emits MESSAGE_SWIPED.
for (const order of ['body-before-notice', 'body-after-notice']) for (const sameText of [false, true]) {
    test(`selected swipe deletion rolls generated L2 back once (${order}, same text: ${sameText})`, async () => {
        await importFixture();
        const baselineFacts = structuredClone(ext().storySummary.json.facts);
        const context = host.context;
        context.chat.push({ mes: '次日', is_user: true }, { mes: '共同出发', is_user: false });
        host.generate = async () => JSON.stringify({ events: [], factUpdates: [{ s: '旅人', p: '行程', o: '共同出发', isState: false }] });
        await mod.runSummaryGeneration(25, { trigger: { delayFloors: 0 } });
        assert.equal(ext().storySummary.lastSummarizedMesId, 25);
        assert.ok(ext().storySummary.json.facts.some(fact => fact.p === '行程' && fact.o === '共同出发'));
        const message = context.chat[25];
        message.swipes = [message.mes, sameText ? message.mes : '独自留下']; message.swipe_id = 0;
        const tracker = mod.createMessageSourceTracker(); tracker.reset(context);
        message.swipes.splice(0, 1);
        if (order === 'body-before-notice') message.mes = message.swipes[0];
        await mod.synchronizeSourceCaches(tracker, context, { kind: 'swipe', floor: 25 });
        if (order === 'body-after-notice') assert.equal(ext().storySummary.lastSummarizedMesId, 25);
        if (order === 'body-after-notice') {
            message.mes = message.swipes[0];
            await mod.synchronizeSourceCaches(tracker, context, { kind: 'swipe', floor: 25 });
        } else {
            context.chat = structuredClone(context.chat);
            tracker.switchChat(context);
        }
        assert.equal(tracker.inspect(context), null);
        assert.equal(ext().storySummary.lastSummarizedMesId, sameText ? 25 : 23);
        if (!sameText) assert.deepEqual(ext().storySummary.json.facts, baselineFacts);
        await assertMemoryAfterSourceReopen();
    });
}

for (const kind of ['swipe', 'delete']) for (const stage of ['queued', 'failed']) for (const action of ['import', 'clear']) test(`confirmed ${action} resolves ${stage} ${kind} rollback intent without confirming source caches`, async () => {
    await importFixture(); await seedAnchors();
    const context = host.context;
    await seedCacheRange(context.chatId, [0, 1, 2, 3]);
    const tracker = mod.createMessageSourceTracker(); tracker.reset(context);
    if (kind === 'swipe') context.chat[1].mes += ' swiped';
    else context.chat.splice(1, 1);
    mod.retainSourceChange(tracker, context, { kind, floor: 1, remaining: context.chat.length });
    if (stage === 'failed') assert.equal((await mod.synchronizeSourceCaches(tracker, context)).status, 'failed');
    // Explicit recovery can follow a queued, cancelled or failed consistency task.
    const sourceBasis = tracker.capture(context);
    let imported;
    if (action === 'import') {
        await importEntry(tracker).importSummaryMemoryPackage(JSON.stringify({ ...mod.SUMMARY_MEMORY_PACKAGE,
            data: { facts: [{ 人物名字: '夏实', 种类: '去向', 描述: '导入后确认的新路线' }] } }), context.chatId);
        imported = structuredClone(mod.readSummaryMemory().storySummary.json);
    } else await mod.clearSummaryData(context.chatId);
    tracker.resolveRollback(sourceBasis, context);
    assert.ok(tracker.inspect(context));
    assert.equal((await mod.synchronizeSourceCaches(tracker, context)).status, 'synced');
    assert.equal(tracker.inspect(context), null);
    assert.equal(await mod.chunksTable.where('[chatId+floor]').equals([context.chatId, 1]).count(), Number(kind === 'delete' && action === 'clear'));
    assert.ok(ext().stateAtoms.every(atom => atom.floor !== 1));
    assert.equal(ext().storySummary.sourceInvalidFromFloor, undefined);
    assert.equal(ext().storySummary.sourceRollbackFromFloor, undefined);
    if (action === 'import') {
        assert.equal(mod.isSummaryConsumable(ext().storySummary, context.chat.length), true);
        assert.deepEqual(ext().storySummary.json, imported);
    }
    await assertMemoryAfterSourceReopen();
});

test('tail invalidation preserves other chats and earlier floors, with a matching durable L1 boundary', async () => {
    const chatId = host.context.chatId;
    await seedCacheRange(chatId, [0, 5, 22, 23]);
    await seedCacheRange('other-chat', [22, 23]);
    host.mutations = [];
    assert.equal(await mod.deleteStateVectorsFromFloor(chatId, 22), 2);
    assert.deepEqual(await mod.deleteChunksFromFloor(chatId, 22), { deletedCount: 2, boundaryChanged: true, lastChunkFloor: 21 });
    assert.deepEqual((await mod.chunksTable.where('chatId').equals(chatId).toArray()).map(row => row.floor).sort((a, b) => a - b), [0, 5]);
    assert.deepEqual((await mod.stateVectorsTable.where('chatId').equals(chatId).toArray()).map(row => row.floor).sort((a, b) => a - b), [0, 5]);
    assert.equal(await mod.chunkVectorsTable.where('chatId').equals(chatId).count(), 2);
    for (const table of [mod.chunksTable, mod.chunkVectorsTable, mod.stateVectorsTable]) {
        assert.equal(await table.where('chatId').equals('other-chat').count(), 2);
    }
    const meta = await mod.metaTable.get(chatId);
    assert.equal(meta.lastChunkFloor, 21);
    assert.equal(meta.fingerprint, 'test');
    assert.ok(host.mutations.every(change => change.chatId === chatId));
});

for (const failureStage of ['vectors', 'boundary']) test(`L1 range deletion rolls back all tables when ${failureStage} fail`, async t => {
    const chatId = host.context.chatId;
    await seedCacheRange(chatId, [20, 22, 23]);
    const before = await Promise.all(mod.db.tables.map(table => table.toArray()));
    host.mutations = [];
    const fail = () => { throw new Error('fixture storage failure'); };
    const table = failureStage === 'vectors' ? mod.chunkVectorsTable : mod.metaTable;
    const event = failureStage === 'vectors' ? 'deleting' : 'updating';
    table.hook(event, fail);
    t.after(() => table.hook(event).unsubscribe(fail));
    await assert.rejects(mod.deleteChunksFromFloor(chatId, 22));
    assert.deepEqual(await Promise.all(mod.db.tables.map(table => table.toArray())), before);
    assert.deepEqual(host.mutations, []);
});

test('empty invalidation does not write, create metadata or announce cache changes', async t => {
    const chatId = host.context.chatId;
    await seedCacheRange(chatId, [0, 5], 5);
    const originalMeta = await mod.metaTable.get(chatId);
    host.mutations = [];
    const writes = observeCacheWrites(t);
    for (const owner of [chatId, 'missing-chat']) {
        assert.equal(await mod.deleteStateVectorsFromFloor(owner, 22), 0);
        assert.deepEqual(await mod.deleteChunksFromFloor(owner, 22), {
            deletedCount: 0, boundaryChanged: false, lastChunkFloor: owner === chatId ? 5 : -1,
        });
    }
    assert.equal(writes(), 0);
    assert.deepEqual(await mod.metaTable.get(chatId), originalMeta);
    assert.equal(await mod.metaTable.get('missing-chat'), undefined);
    assert.deepEqual(host.mutations, []);
});

test('L1 boundary rewinds even when a processed range contains no chunks', async () => {
    const chatId = host.context.chatId;
    await seedCacheRange(chatId, [0], 23);
    host.mutations = [];
    assert.deepEqual(await mod.deleteChunksFromFloor(chatId, 22), { deletedCount: 0, boundaryChanged: true, lastChunkFloor: 21 });
    assert.equal((await mod.metaTable.get(chatId)).lastChunkFloor, 21);
    assert.equal(host.mutations.length, 1);
});

test('ordinary tail edits without affected memory do not add a memory save or readback', async t => {
    await importFixture(); await seedAnchors();
    const before = mod.readSummaryMemory(), saves = host.writes, reads = host.reads;
    const cacheWrites = observeCacheWrites(t);
    host.mutations = [];
    host.context.chat[22].mes = 'edited user text';
    await mod.rollbackSummaryIfNeeded({ invalidateFloors: [22, 23] });
    await mod.deleteChunksAtFloor(host.context.chatId, 22);
    assert.deepEqual(mod.readSummaryMemory(), before);
    assert.equal(host.writes, saves);
    assert.equal(host.reads, reads);
    assert.equal(cacheWrites(), 0);
    assert.deepEqual(host.mutations, []);
});

test('an empty extraction status is retired live and persisted by the next host save', async () => {
    await importFixture();
    const memory = mod.readSummaryMemory();
    memory.l0Index.byFloor[23] = { floor: 23, status: 'empty', atoms: 0 };
    await mod.commitSummaryMemory(host.context.chatId, memory);
    const saves = host.writes;
    await mod.rollbackSummaryIfNeeded({ invalidateFloors: [22, 23] });
    assert.equal(host.writes, saves);
    assert.equal(ext().l0Index.byFloor[23], undefined);
    await host.context.saveMetadata();
    assert.deepEqual(disk(), ext());
});

test('ordinary edit preserves later memory/vectors and retires only the affected anchor history', async () => {
    await importFixture(); await seedAnchors(); await maintain([fixAnchor]); await completeRange();
    const chatId = host.context.chatId;
    await seedCacheRange(chatId, [0, 1, 3, 22, 23]);
    await seedCacheRange('other', [1, 3]);
    const before = structuredClone(ext());
    await mod.rollbackSummaryIfNeeded({ invalidateFloors: [1] });
    await mod.deleteChunksAtFloor(chatId, 1);
    assert.deepEqual(ext().stateAtoms, before.stateAtoms.filter(atom => atom.floor !== 1));
    assert.deepEqual(ext().storySummary.json, before.storySummary.json);
    assert.equal(ext().l0Index.byFloor[1], undefined);
    assert.deepEqual(mod.maintenanceRanges(ext().storySummary.summaryHistory, 23).pending, [{ from: 2, to: 2 }]);
    for (const table of [mod.chunksTable, mod.stateVectorsTable]) {
        assert.deepEqual((await table.where('chatId').equals(chatId).toArray()).map(row => row.floor).sort((a, b) => a - b), [0, 3, 22, 23]);
        assert.equal(await table.where('chatId').equals('other').count(), 2);
    }
    assert.equal(await mod.chunkVectorsTable.where('chatId').equals(chatId).count(), 4);
    assert.equal((await mod.metaTable.get(chatId)).lastChunkFloor, 0);
    await host.context.saveMetadata();
    assert.deepEqual(disk(), ext());
});

for (const failureStage of ['vectors', 'boundary']) test(`local edit invalidation is atomic on ${failureStage} failure`, async t => {
    const chatId = host.context.chatId;
    await seedCacheRange(chatId, [0, 1, 3]);
    const before = await Promise.all(mod.db.tables.map(table => table.toArray()));
    host.mutations = [];
    const table = failureStage === 'vectors' ? mod.chunkVectorsTable : mod.metaTable;
    const event = failureStage === 'vectors' ? 'deleting' : 'updating';
    const fail = () => { throw new Error('fixture storage failure'); };
    table.hook(event, fail);
    t.after(() => table.hook(event).unsubscribe(fail));
    await assert.rejects(mod.deleteChunksAtFloor(chatId, 1));
    assert.deepEqual(await Promise.all(mod.db.tables.map(table => table.toArray())), before);
    assert.deepEqual(host.mutations, []);
});

test('pure source retirement preserves its input, including absent anchors and completed history', async () => {
    await importFixture(); await seedAnchors(); await maintain([{ ...fixAnchor, kind: 'delete' }]); await completeRange();
    const before = mod.readSummaryMemory(), original = structuredClone(before);
    const result = mod.invalidateMemoryAnchors(before, 1);
    assert.deepEqual(before, original);
    assert.deepEqual(result.next.storySummary.json, original.storySummary.json);
    assert.ok(result.atomIds.includes('atom-1-0'));
    assert.ok(result.retired > 0);
    assert.ok(result.next.stateAtoms.every(atom => atom.floor < 1));
    assert.deepEqual(mod.maintenanceRanges(result.next.storySummary.summaryHistory, 23).pending, [{ from: 2, to: 24 }]);
    const repeated = mod.invalidateMemoryAnchors(result.next, 1);
    assert.deepEqual(repeated.next, result.next);
    assert.equal(repeated.retired, 0);
    assert.deepEqual(repeated.atomIds, []);
});

for (const identityShape of ['portable', 'duplicate']) {
    test(`imported ${identityShape} fact identities support maintenance and undo without changing their content`, async () => {
        // The portable decoder supplies empty IDs; import is the identity boundary.
        const facts = host.fixture.json.facts;
        for (const fact of facts) fact.id = identityShape === 'portable' ? '' : 'f-8';
        facts.at(-1).id = 'retained-identity';
        const content = facts.map(({ id: _id, ...fact }) => fact);
        const imported = await importFixture();
        assert.equal(new Set(imported.facts.map(f => f.id)).size, facts.length);
        assert.ok(imported.facts.every(f => f.id));
        assert.equal(imported.facts.at(-1).id, 'retained-identity');
        if (identityShape === 'duplicate') assert.equal(imported.facts[0].id, 'f-8');
        assert.deepEqual(imported.facts.map(({ id: _id, _addedAt: _floor, ...fact }) => fact),
            content.map(({ _addedAt: _floor, ...fact }) => fact));
        assert.deepEqual(disk().storySummary.json.facts, imported.facts);

        await maintain([{ ...fixFact, key: imported.facts[0].id }]);
        assert.equal(ext().storySummary.json.facts[0].o, fixFact.patch.o);
        assert.equal((await mod.rollbackSummaryOnce(host.context.chatId)).success, true);
        assert.deepEqual(ext().storySummary.json.facts, imported.facts);
        assert.deepEqual(disk().storySummary.json.facts, imported.facts);
    });
}

function readMaintenanceState() {
    const store = mod.getSummaryStore();
    return { chatId: host.context.chatId, chat: host.context.chat, store, json: store.json,
        cutoff: store.lastSummarizedMesId, atoms: mod.getStateAtoms(), l0Index: mod.getL0Index() };
}

async function saveMaintenanceSession(session) {
    return mod.commitMemorySession(session, { runId: 'session-test', calls: [] }, {
        read: readMaintenanceState,
        commit: (next, previous, _impact, validate) => mod.commitSummaryMemory(host.context.chatId, next,
            { previous, validate }),
    });
}

for (const change of ['append', 'edit']) test(`content-sync entry keeps maintenance alive while retiring ${change} caches`, async () => {
    await importFixture(); await seedAnchors();
    const original = structuredClone(ext().storySummary.json);
    const tracker = mod.createMessageSourceTracker(); tracker.reset(host.context);
    const session = mod.createMemorySession(readMaintenanceState()); session.initial();
    session.runTool('ReadSource', { floor: 2 }, readMaintenanceState());
    let syncing;
    const sync = () => { syncing = mod.synchronizeSourceCaches(tracker, host.context); return syncing; };
    const gate = entry(['runContentChangeSync'], {
        getContext: () => host.context, getChatIdentity, isStorySummaryEnabledForCurrentChat: () => true,
        messageSources: tracker, memoryMaintenance: { cancel: () => assert.fail('source-only change cancelled maintenance') },
        handleMessageUpdated: sync, handleMessageDeleted() {}, recallReuse: { invalidate() {}, historyChanged() {} },
        cancelPendingHide() {}, cancelEmbeddingWriteTasks: vectorWrites.cancelEmbeddingWriteTasks,
        isChatStale: () => false, clearHideState: async () => {}, reportMemorySaveFailure: assert.fail,
        xbLog: { error: assert.fail },
    });
    if (change === 'append') host.context.chat.push({ mes: '新的尾楼', is_user: false });
    else host.context.chat[1].mes = '修改后的真实原因，原先只是传闻。';
    gate.runContentChangeSync(sync);
    assert.equal((await syncing).status, 'unchanged');
    assert.deepEqual(ext().storySummary.json, original);
    assert.equal(ext().storySummary.lastSummarizedMesId, 23);
    assert.equal(session.runTool('ReadSource', { floor: 2 }, readMaintenanceState()).items[0].text, host.context.chat[1].mes);
    session.runTool('EditMemory', { edits: [fixFact] });
    const saved = await saveMaintenanceSession(session);
    assert.equal(saved.receipt.operations.length, 1);
    assert.equal(disk().storySummary.json.facts[0].o, fixFact.patch.o);
});

test('source edits after reading do not reject confirmed maintenance completion', async () => {
    await importFixture();
    const session = mod.createMemorySession(readMaintenanceState()); session.initial();
    session.runTool('ReadSource', { floor: 2 }, readMaintenanceState());
    host.context.chat = structuredClone(host.context.chat);
    host.context.chat[1].mes += ' 原文修订';
    host.context.chat[20].mes += ' 未读原文修订';
    host.context.chat.push({ mes: '边界以后的新楼', is_user: false });
    session.runTool('ReadSource', { floor: 2 }, readMaintenanceState());
    session.runTool('CompleteMaintenance', { from: 1, to: 24 });
    const saved = await saveMaintenanceSession(session);
    assert.deepEqual(saved.ranges.completed, [{ from: 1, to: 24 }]);
    assert.deepEqual(saved.ranges, progress());
    assert.deepEqual(disk(), ext());
});

test('an existing source warning does not erase newly confirmed maintenance on later saves', async () => {
    await importFixture(); await completeRange();
    mod.noteInvalidMemorySource(5);
    const marked = mod.readSummaryMemory(); marked.storySummary.sourceInvalidFromFloor = 5;
    await mod.commitSummaryMemory(host.context.chatId, marked);
    assert.deepEqual(progress().pending, [{ from: 6, to: 24 }]);
    const session = mod.createMemorySession(readMaintenanceState()); session.initial();
    session.runTool('CompleteMaintenance', { from: 6, to: 24 });
    const saved = await saveMaintenanceSession(session);
    assert.deepEqual(saved.ranges, progress());
    assert.deepEqual(progress().pending, []);
    assert.equal(ext().storySummary.sourceInvalidFromFloor, 5);
    assert.equal(mod.isSummaryConsumable(ext().storySummary, host.context.chat.length), false);
    const unrelated = mod.readSummaryMemory(); unrelated.storySummary.updatedAt = Date.now();
    await mod.commitSummaryMemory(host.context.chatId, unrelated);
    assert.deepEqual(progress().pending, []);
    assert.deepEqual(disk(), ext());
    const expanded = mod.readSummaryMemory(); expanded.storySummary.sourceInvalidFromFloor = 2;
    await mod.commitSummaryMemory(host.context.chatId, expanded);
    assert.deepEqual(progress().pending, [{ from: 3, to: 24 }]);
    assert.deepEqual(disk(), ext());
});

// Acceptance: earlier maintenance cannot discard a paid generation; new facts
// and arcs win, causal links follow merges, and undo restores the maintained base.
// Cost: wasted calls, lost memory, mislinked events or broken rollback.
for (const change of ['merge', 'chained-merge', 'delete']) {
    test(`generation rebases ${change} maintenance with new facts and exact undo`, async () => {
        await importFixture();
        const initial = mod.readSummaryMemory();
        initial.storySummary.json.arcs = [{ name: '夏实', trajectory: '出发前', progress: 0.1, moments: [], _addedAt: 23 }];
        await mod.commitSummaryMemory(host.context.chatId, initial);
        host.context.chat.push({ mes: '次日', is_user: true }, { mes: '共同出发，确认了新的回收原因。', is_user: false });
        let release, entered, calls = 0;
        const started = new Promise(resolve => { entered = resolve; });
        host.generate = () => { calls++; entered(); return new Promise(resolve => { release = resolve; }); };
        const generating = mod.runSummaryGeneration(25, { trigger: { delayFloors: 0 } });
        await started;
        let maintained;
        try {
            const session = mod.createMemorySession(readMaintenanceState()); session.initial();
            const edit = session.runTool('EditMemory', { edits: [
                change === 'delete' ? { kind: 'delete', collection: 'events', key: 'evt-4' }
                    : { kind: 'merge', collection: 'events', key: 'evt-2', removeIds: ['evt-4'], patch: { summary: '和解后约定启程。(#21-24)' } },
                fixFact,
                { kind: 'edit', collection: 'facts', key: 'f-3', patch: { o: '北京' } },
                { kind: 'edit', collection: 'arcs', key: '夏实', patch: { trajectory: '旧剧情修正', progress: 40 } },
            ] });
            assert.equal(edit.status, 'staged', JSON.stringify(edit));
            await saveMaintenanceSession(session);
            if (change === 'chained-merge') {
                const second = mod.createMemorySession(readMaintenanceState()); second.initial();
                const merged = second.runTool('EditMemory', { edits: [{ kind: 'merge', collection: 'events', key: 'evt-1',
                    removeIds: ['evt-2'], patch: { summary: '争吵、和解后约定启程。(#17-24)' } }] });
                assert.equal(merged.status, 'staged', JSON.stringify(merged));
                await saveMaintenanceSession(second);
            }
            maintained = mod.readSummaryMemory();
        } finally {
            release(JSON.stringify({ events: [
                { title: '次日出发', summary: '两人共同出发。(#25-26)', causedBy: ['evt-4'] },
                { title: '途中确认', summary: '途中确认新的原因。(#26)', causedBy: ['new-1', 'evt-4'] },
            ], factUpdates: [{ s: '夏实', p: '回收原因', o: '新剧情确认的原因', isState: false }],
            arcUpdates: [{ name: '夏实', trajectory: '新剧情进展', progress: 80 }], newCharacters: ['同行者'] }));
        }
        const result = await generating;
        assert.equal(result.success, true, JSON.stringify(result));
        assert.equal(calls, 1);
        // Never reissue the removed evt-4, even when it was the highest number.
        assert.deepEqual(result.newEventIds, ['evt-5', 'evt-6']);
        const events = ext().storySummary.json.events;
        const cause = change === 'delete' ? [] : [change === 'chained-merge' ? 'evt-1' : 'evt-2'];
        assert.deepEqual(events.at(-2).causedBy, cause);
        assert.deepEqual(events.at(-1).causedBy, ['evt-5', ...cause]);
        assert.deepEqual(events.slice(0, -2), maintained.storySummary.json.events);
        assert.equal(ext().storySummary.json.facts.find(fact => fact.id === 'f-1').o, '新剧情确认的原因');
        assert.equal(ext().storySummary.json.facts.find(fact => fact.id === 'f-3').o, '北京');
        assert.equal(ext().storySummary.json.arcs[0].trajectory, '新剧情进展');
        assert.equal(ext().storySummary.json.arcs[0].progress, 0.8);
        assert.equal(ext().storySummary.json.characters.main.at(-1).name, '同行者');
        assert.deepEqual(ext().storySummary.summaryHistory[0], maintained.storySummary.summaryHistory[0]);
        assert.deepEqual(disk(), ext());
        assert.equal((await mod.rollbackSummaryOnce(host.context.chatId)).success, true);
        assert.deepEqual(ext().storySummary.json, maintained.storySummary.json);
        assert.deepEqual(ext().storySummary.summaryHistory, maintained.storySummary.summaryHistory);
        assert.deepEqual(disk(), ext());
    });
}

// Upgrading an existing chat must include retired numbers from its history.
// Reuse would let an old editor or undo point at a different person's memory.
test('a pre-counter chat keeps retired IDs and a rejected save spends no number', async () => {
    await importFixture();
    await maintain([{ kind: 'delete', collection: 'events', key: 'evt-4' }, { kind: 'delete', collection: 'facts', key: 'f-5' }]);
    const legacy = disk().storySummary;
    delete legacy.lastEventNumber;
    delete legacy.lastFactNumber;
    const writes = host.writes;
    host.metadata = structuredClone(host.files.get(host.context.chatId)); mod.reload();
    const store = mod.getSummaryStore();
    assert.equal(store.updatedAt, legacy.updatedAt);
    assert.equal(host.writes, writes);
    const errors = [], panel = manualPanelEntry(errors);
    const events = [...store.json.events, { title: '出发', summary: '次日出发', participants: [], causedBy: [] }];
    host.mode = 'old';
    await editSection(panel, 'events', events);
    assert.deepEqual(errors, ['metadata_not_saved']);
    assert.deepEqual(store.json.events, legacy.json.events);
    host.mode = 'save';
    await editSection(panel, 'events', events);
    await editSection(panel, 'facts', [{ s: '旅人', p: '下一站', o: '杭州' }], []);
    assert.equal(disk().storySummary.json.events.at(-1).id, 'evt-5');
    assert.equal(disk().storySummary.json.facts.at(-1).id, 'f-6');
    assert.deepEqual(disk(), ext());
});

// One open editor and one background summary must not take each other's
// records, including after an undo and reload. Cost: lost data and broken links.
test('generation and manual additions never reuse IDs after rollback and reload', async () => {
    const base = await importFixture();
    host.context.chat.push({ mes: '次日', is_user: true }, { mes: '出发', is_user: false });
    host.generate = async () => JSON.stringify({ events: [{ title: '启程', summary: '他们启程。(#25-26)' }],
        factUpdates: [{ s: '旅人', p: '行程', o: '启程', isState: false }] });
    const generate = () => mod.runSummaryGeneration(25, { trigger: { delayFloors: 0 } });
    assert.equal((await generate()).success, true);
    const first = disk().storySummary.json;
    assert.equal((await mod.rollbackSummaryOnce(host.context.chatId)).success, true);
    host.metadata = structuredClone(host.files.get(host.context.chatId)); mod.reload(); mod.getSummaryStore();
    assert.equal((await generate()).success, true);
    const second = disk().storySummary.json;
    assert.notEqual(second.events.at(-1).id, first.events.at(-1).id);
    assert.notEqual(second.facts.at(-1).id, first.facts.at(-1).id);
    const errors = [], panel = manualPanelEntry(errors);
    const manual = { title: '新事件', summary: '路上遇雨。', causedBy: [], participants: [], memoryRole: '' };
    await editSection(panel, 'events', [...base.events, manual], base.events);
    assert.deepEqual(errors, []);
    const events = disk().storySummary.json.events;
    assert.deepEqual(events.slice(0, -1), second.events);
    assert.equal(events.at(-1).title, manual.title);
    assert.equal(new Set(events.map(event => event.id)).size, events.length);
    assert.deepEqual(disk(), ext());
});

for (const action of ['completion', 'outcome', 'anchor', 'summary']) {
    test(`pending generation preserves ${action} maintenance while committing new content`, async () => {
        await importFixture(); await seedAnchors();
        const initial = mod.readSummaryMemory();
        initial.storySummary.updatedAt = 1;
        await mod.commitSummaryMemory(host.context.chatId, initial);
        host.context.chat.push({ mes: '次日', is_user: true }, { mes: '共同出发', is_user: false });
        const session = mod.createMemorySession(readMaintenanceState()); session.initial();
        let release, entered;
        const started = new Promise(resolve => { entered = resolve; });
        host.generate = () => { entered(); return new Promise(resolve => { release = resolve; }); };
        const generating = mod.runSummaryGeneration(25, { trigger: { delayFloors: 0 } });
        await started;
        if (action === 'completion') session.runTool('CompleteMaintenance', { from: 1, to: 24 });
        else if (action === 'outcome') session.conclude({ status: 'partial', summary: '下次继续' });
        else session.runTool('EditMemory', { edits: [action === 'anchor' ? fixAnchor : fixFact] });
        let saved;
        try { saved = await saveMaintenanceSession(session); }
        finally { release(JSON.stringify({ events: [], factUpdates: [{ s: '旅人', p: '行程', o: '共同出发', isState: false }] })); }
        const result = await generating;
        assert.equal(result.success, true, JSON.stringify(result));
        assert.equal(result.stale, undefined);
        assert.equal(saved.current.store.updatedAt === 1, action !== 'summary');
        assert.ok(ext().storySummary.summaryHistory[0].maintenance.some(receipt => receipt.id === saved.receipt.id));
        assert.equal(ext().storySummary.lastSummarizedMesId, 25);
        if (action === 'summary') assert.equal(ext().storySummary.json.facts[0].o, fixFact.patch.o);
        if (action === 'anchor') assert.equal(ext().stateAtoms[0].semantic, fixAnchor.patch.semantic);
    });
}

for (const scenario of ['completion', 'outcome', 'anchor', 'summary', 'source-edit', 'cancel', 'chat-switch', 'save-rejected', 'save-unconfirmed']) {
    test(`summary response during ${scenario} maintenance save waits, then revalidates before committing`, async () => {
        await importFixture(); await seedAnchors();
        const initial = mod.readSummaryMemory();
        host.context.chat.push({ mes: '次日', is_user: true }, { mes: '共同出发', is_user: false });
        const session = mod.createMemorySession(readMaintenanceState()); session.initial();
        const controller = new AbortController();
        let release, entered, calls = 0, settled = false;
        const started = new Promise(resolve => { entered = resolve; });
        host.generate = () => { calls++; entered(); return new Promise(resolve => { release = resolve; }); };
        const generating = mod.runSummaryGeneration(25, { trigger: { delayFloors: 0 } }, {}, { signal: controller.signal })
            .then(result => { settled = true; return result; });
        await started;
        if (scenario === 'outcome') session.conclude({ status: 'partial', summary: '下次继续' });
        else if (scenario === 'anchor' || scenario === 'summary') {
            session.runTool('EditMemory', { edits: [scenario === 'anchor' ? fixAnchor : fixFact] });
        } else session.runTool('CompleteMaintenance', { from: 1, to: 24 });
        let finishSave, saveEntered;
        const saveStarted = new Promise(resolve => { saveEntered = resolve; });
        host.afterSave = () => { saveEntered(); return new Promise(resolve => { finishSave = resolve; }); };
        if (scenario === 'save-rejected') {
            host.expireReadback = true;
            host.mode = 'old';
            const saveMetadata = host.context.saveMetadata;
            host.context.saveMetadata = async () => {
                try { await saveMetadata(); }
                finally { host.mode = 'save'; host.context.saveMetadata = saveMetadata; }
            };
        }
        if (scenario === 'save-unconfirmed') host.mode = 'read_fail';
        const writes = host.writes;
        const saving = saveMaintenanceSession(session);
        const saved = scenario === 'save-rejected'
            ? assert.rejects(saving, { code: 'metadata_not_saved', uncertain: false })
            : scenario === 'save-unconfirmed'
                ? assert.rejects(saving, { code: 'metadata_save_unconfirmed', uncertain: true }) : saving;
        let result, maintenance;
        try {
            await saveStarted;
            release(JSON.stringify({ events: [], factUpdates: [{ s: '旅人', p: '行程', o: '共同出发', isState: false }] }));
            await nextTurn();
            assert.equal(settled, false);
            assert.equal(host.writes, writes + 1);
            if (scenario === 'source-edit') host.context.chat[24].mes = '修改后的来源';
            if (scenario === 'chat-switch') host.context = { ...host.context, chatId: 'other-chat' };
            if (scenario === 'cancel') {
                controller.abort();
                await nextTurn();
                assert.equal(settled, true); // Cancellation must not wait for the unrelated save.
            }
        } finally {
            host.afterSave = null;
            finishSave?.();
            try { maintenance = await saved; }
            finally { host.mode = 'save'; host.expireReadback = false; result = await generating; }
        }
        const commits = ['completion', 'outcome', 'anchor', 'summary', 'save-rejected', 'save-unconfirmed'].includes(scenario);
        assert.equal(result.success, commits, JSON.stringify(result));
        assert.equal(result.stale === true, scenario === 'source-edit');
        assert.equal(result.cancelled === true, ['cancel', 'chat-switch'].includes(scenario));
        assert.equal(mod.getMemoryCommitState(), 'ready');
        assert.equal(calls, 1);
        assert.equal(host.writes, writes + 1 + Number(commits));
        assert.equal(ext().storySummary.lastSummarizedMesId, commits ? 25 : 23);
        if (maintenance) assert.ok(ext().storySummary.summaryHistory[0].maintenance.some(receipt => receipt.id === maintenance.receipt.id));
        if (scenario === 'save-rejected') assert.deepEqual(ext().storySummary.summaryHistory[0].maintenance,
            initial.storySummary.summaryHistory[0].maintenance);
        assert.equal(ext().storySummary.json.facts.some(fact => fact.s === '旅人' && fact.p === '行程' && fact.o === '共同出发'), commits);
        if (scenario === 'summary') assert.equal(ext().storySummary.json.facts[0].o, fixFact.patch.o);
        if (scenario === 'anchor') assert.equal(ext().stateAtoms[0].semantic, fixAnchor.patch.semantic);
        assert.deepEqual(host.files.get(host.fixture.chatId).extensions.LittleWhiteBox, ext());
    });
}

for (const kind of ['edit', 'merge']) {
    test(`${kind} event canonicalizes names and causes before receipts; reload preserves exact rollback`, async () => {
        const original = await importFixture();
        await maintain([{ kind, collection: 'events', key: 'evt-1',
            ...(kind === 'merge' ? { removeIds: ['evt-2'] } : {}),
            patch: { ...(kind === 'merge' ? joinedEventPatch : {}), participants: [' 夏实 ', ' 药君 '], causedBy: [' evt-3 '] } }]);
        const receipt = disk().storySummary.summaryHistory[0].maintenance[0];
        const savedEvent = disk().storySummary.json.events.find(event => event.id === 'evt-1');
        assert.deepEqual(savedEvent.participants, ['夏实', '药君']);
        assert.deepEqual(savedEvent.causedBy, ['evt-3']);
        assert.deepEqual(receipt.operations[0].changes.find(change => change.key === 'evt-1').after, savedEvent);
        host.metadata = structuredClone(host.files.get(host.context.chatId)); mod.reload(); mod.getSummaryStore();
        assert.deepEqual(ext().storySummary.json.events.find(event => event.id === 'evt-1'), savedEvent);
        assert.equal((await mod.rollbackSummaryOnce(host.context.chatId)).success, true);
        assert.deepEqual(ext().storySummary.json, original);
        assert.deepEqual(disk(), ext());
    });
}

test('index status and repair include earlier runs regardless of results pagination', async () => {
    await importFixture(); await seedAnchors();
    await maintain([{ kind: 'edit', collection: 'events', key: 'evt-1', patch: { title: '红山项链误会' } }, fixAnchor]);
    const next = mod.readSummaryMemory();
    for (let i = 0; i < 10; i++) mod.appendMaintenanceReceipt(next.storySummary, {
        version: 2, id: `later-${i}`, runId: `later-run-${i}`, policy: memoryPolicy(), operations: [],
        coverage: { supplied: [], missingAnchors: [] }, outcome: { status: 'partial' },
    });
    await mod.commitSummaryMemory(host.context.chatId, next);
    host.vectorConfig.enabled = true;
    const maintenance = mod.createMemoryMaintenanceHost({ isEnabled: () => true, changed() {} });
    const first = await maintenance.results(), older = await maintenance.results(10);
    assert.equal(first.items.length, 10); assert.equal(older.items.length, 1);
    assert.deepEqual(first.index, { status: 'pending', count: 2 });
    assert.deepEqual(older.index, first.index);
    const before = structuredClone(disk()), writes = host.writes;
    let embedded = 0;
    host.embed = texts => { embedded += texts.length; return texts.map(() => [1, 0]); };
    const impact = mod.maintenanceHistoryImpact(mod.getSummaryStore());
    assert.equal((await mod.repairMaintenanceIndexes(host.context.chatId, impact)).status, 'ready');
    assert.equal(embedded, 3); // One event, one anchor's scene and one relation vector.
    assert.deepEqual((await maintenance.results()).index, { status: 'ready', count: 0 });
    assert.deepEqual((await maintenance.results(10)).index, { status: 'ready', count: 0 });
    assert.deepEqual(disk(), before);
    assert.equal(host.writes, writes);
});

test('maintenance results expose only safe classified failure after automatic index request fails', async () => {
    await importFixture(); await seedAnchors();
    await maintain([{ kind: 'edit', collection: 'events', key: 'evt-1', patch: { title: '红山项链误会' } }, fixAnchor]);
    host.vectorConfig = { enabled: true, embeddingApi: { key: 'private-test-api-key' } };
    const problem = createEmbeddingFailureError('private-test-api-key: private provider response',
        { kind: 'http', status: 401, response: 'private provider response' });
    let calls = 0;
    host.embed = () => { calls++; throw problem; };
    const impact = mod.maintenanceHistoryImpact(mod.getSummaryStore());
    await assert.rejects(mod.repairMaintenanceIndexes(host.context.chatId, impact), error => error === problem);
    const maintenance = mod.createMemoryMaintenanceHost({ isEnabled: () => true, changed() {} });
    const expected = { status: 'pending', count: 2, failure: { reason: 'credentials', httpStatus: 401 } };
    assert.deepEqual((await maintenance.results()).index, expected);
    await assert.rejects(mod.repairMaintenanceIndexes(host.context.chatId, impact), error => error === problem);
    assert.deepEqual((await maintenance.results()).index, expected);
    assert.equal(calls, 1);
});

for (const boundary of ['storage', 'model_changed']) {
    test(`maintenance results classify ${boundary} index inspection without exposing the underlying error`, async t => {
        await importFixture(); await seedAnchors();
        await maintain([fixAnchor]);
        host.vectorConfig.enabled = true;
        if (boundary === 'storage') t.mock.method(mod.stateVectorsTable, 'where', () => { throw new Error('private storage details'); });
        else await mod.updateMeta(host.context.chatId, { fingerprint: 'different-model' });
        const maintenance = mod.createMemoryMaintenanceHost({ isEnabled: () => true, changed() {} });
        assert.deepEqual((await maintenance.results()).index, { status: 'pending',
            code: boundary === 'storage' ? 'index_read_failed' : 'fingerprint_mismatch',
            failure: { reason: boundary } });
    });
}

test('orphan-only maintenance index cleanup reports no missing memories', async () => {
    await importFixture(); await seedAnchors();
    await mod.saveStateVectors(host.context.chatId, [{ atomId: fixAnchor.key, floor: 1, vector: [1, 0], rVector: [1, 0] }], 'test-engine');
    await maintain([{ ...fixAnchor, kind: 'delete' }]);
    host.vectorConfig.enabled = true;
    const maintenance = mod.createMemoryMaintenanceHost({ isEnabled: () => true, changed() {} });
    assert.deepEqual((await maintenance.results()).index, { status: 'pending', count: 0 });
    const impact = mod.maintenanceHistoryImpact(mod.getSummaryStore());
    assert.equal((await mod.repairMaintenanceIndexes(host.context.chatId, impact)).status, 'ready');
    assert.equal(await mod.stateVectorsTable.get([host.context.chatId, fixAnchor.key]), undefined);
    assert.deepEqual((await maintenance.results()).index, { status: 'ready', count: 0 });
});

async function completeRange(from = 1, to = 24) {
    const next = mod.readSummaryMemory();
    mod.appendMaintenanceReceipt(next.storySummary, { version: 2, id: `complete-${host.writes}`, runId: 'complete-run', policy: memoryPolicy(),
        cutoff: next.storySummary.lastSummarizedMesId + 1, operations: [], completion: { from, to }, coverage: { supplied: [], missingAnchors: [] } });
    await mod.commitSummaryMemory(host.context.chatId, next);
}
const progress = () => mod.maintenanceRanges(ext().storySummary.summaryHistory, ext().storySummary.lastSummarizedMesId);

test('a player correction preserves completed floors after saving and reloading', async () => {
    await importFixture(); await completeRange();
    const errors = [], previous = structuredClone(ext().storySummary.json.facts);
    const edited = structuredClone(previous);
    edited[0].o = '用户改动';
    await editSection(manualPanelEntry(errors), 'facts', edited, previous);
    assert.deepEqual(errors, []);
    host.metadata = structuredClone(host.files.get(host.context.chatId)); mod.reload(); mod.getSummaryStore();
    assert.deepEqual(progress().pending, []);
    assert.equal(ext().storySummary.json.facts[0].o, '用户改动');
    assert.deepEqual(disk(), ext());
});

test('clear keeps progress; rebuilding the same anchor ID reopens only its own floor after reload', async () => {
    await importFixture(); await completeRange();
    const next = mod.readSummaryMemory(); next.stateAtoms.push(structuredClone(host.fixture.atoms[0]));
    await mod.commitSummaryMemory(host.context.chatId, next);
    assert.deepEqual(progress().pending, [{ from: 2, to: 2 }]);
    await completeRange(2, 2);
    await mod.invalidateSummaryAnchors(host.context.chatId, 0, 'anchors_cleared');
    assert.equal(ext().stateAtoms.length, 0);
    assert.deepEqual(progress().pending, []);
    host.metadata = structuredClone(host.metadata); mod.reload(); mod.getSummaryStore();
    assert.deepEqual(progress().pending, []);
    const rebuilt = mod.readSummaryMemory(); rebuilt.stateAtoms.push(structuredClone(host.fixture.atoms[0]));
    await mod.commitSummaryMemory(host.context.chatId, rebuilt);
    assert.deepEqual(progress().pending, [{ from: 2, to: 2 }]);
    assert.deepEqual(disk(), ext());
});

// Rebuilding 30 of 1,000 floors must neither lose those 30 nor reassign the
// other 970. Multiple atoms on one floor count once. Cost: missed or paid duplicate work.
test('a partial rebuild reopens only floors receiving anchors across reload', async () => {
    host.context.chat = Array.from({ length: 1000 }, (_, index) => ({ mes: String(index), is_user: false }));
    host.fixture.cutoff = 999;
    await importFixture();
    const anchors = Array.from({ length: 30 }, (_, floor) => ({ ...host.fixture.atoms[0], floor, atomId: `atom-${floor}-0` }));
    const seeded = mod.readSummaryMemory();
    seeded.stateAtoms = anchors;
    await mod.commitSummaryMemory(host.context.chatId, seeded);
    await completeRange(1, 1000);
    await mod.invalidateSummaryAnchors(host.context.chatId, 0, 'anchors_cleared');
    assert.deepEqual(progress().completed, [{ from: 1, to: 1000 }]);
    const extraction = mod.createAnchorExtractionDraft(host.context.chatId, host.context.chat);
    extraction.addAtoms([...anchors, { ...anchors[0], atomId: 'atom-0-1' }]);
    for (const { floor } of anchors) extraction.setStatus(floor, { status: 'ok', atoms: floor ? 1 : 2 });
    extraction.setStatus(30, { status: 'empty', atoms: 0 });
    await extraction.commit();
    host.metadata = structuredClone(host.files.get(host.context.chatId)); mod.reload(); mod.getSummaryStore();
    assert.deepEqual(progress().pending, [{ from: 1, to: 30 }]);
    assert.deepEqual(progress().completed, [{ from: 31, to: 1000 }]);
    assert.deepEqual(disk(), ext());
});

// New work in a previously completed block is not part of the running assignment.
// Losing that distinction either erases the gap or purchases a redundant model turn.
test('a late extraction reopens an earlier receipt without interrupting the assigned floors', async () => {
    await importFixture(); await completeRange(1, 12);
    const session = mod.createMemorySession(readMaintenanceState());
    assert.deepEqual(session.initial().task.pending, [{ from: 13, to: 24 }]);
    const draft = mod.createAnchorExtractionDraft(host.context.chatId, host.context.chat);
    draft.addAtoms([host.fixture.atoms[0]]);
    draft.setStatus(1, { status: 'ok', atoms: 1 });
    await draft.commit();
    const current = readMaintenanceState();
    assert.deepEqual(session.runTool('CompleteMaintenance', { from: 1, to: 24 }, current).task.pending, []);
    session.conclude({ status: 'completed' });
    const saved = await saveMaintenanceSession(session);
    assert.equal(saved.outcome.status, 'completed');
    assert.deepEqual(saved.deferredAnchors, [{ from: 2, to: 2 }]);
    assert.deepEqual(saved.receipts.filter(r => r.completion).map(r => r.completion), [{ from: 13, to: 24 }]);
    host.metadata = structuredClone(host.files.get(host.context.chatId)); mod.reload();
    const next = mod.createMemorySession(readMaintenanceState());
    assert.deepEqual(next.task().pending, saved.deferredAnchors);
    assert.deepEqual(disk(), ext());
});

test('own edits retain completed ranges; import replacement and rollback remove their receipts', async () => {
    await importFixture(); await completeRange();
    const next = mod.readSummaryMemory(); next.storySummary.json.facts[0].o = '维护修正';
    await mod.commitSummaryMemory(host.context.chatId, next);
    assert.deepEqual(progress().pending, []);
    await mod.rollbackSummaryOnce(host.context.chatId);
    assert.deepEqual(progress().completed, []);
    await completeRange(); await importFixture();
    assert.deepEqual(progress().completed, []);
});

test('old-server save and uncertain save never publish newly completed ranges', async () => {
    for (const mode of ['old', 'read_fail']) {
        host.mode = 'save'; await importFixture();
        host.mode = mode;
        await assert.rejects(completeRange());
        const published = mod.readPublishedSummaryMemory();
        assert.deepEqual(mod.maintenanceRanges(published.storySummary.summaryHistory, 23).completed, []);
        if (mode === 'read_fail') assert.equal(mod.getMemoryCommitState(), 'unconfirmed');
    }
});

test('actual import baseline: repeated maintenance is reversible but imported events/facts are not erased', async () => {
    const original = await importFixture();
    assert.equal(mod.getRollbackOnceTargetEndMesId(ext().storySummary), null);
    await maintain([fixFact]);
    await maintain([{ ...fixFact, patch: { o: '夏实只听说，未查证' } }]);
    host.metadata = structuredClone(host.metadata); mod.reload();
    const result = await mod.rollbackSummaryOnce(host.context.chatId);
    assert.equal(result.success, true);
    assert.equal(result.targetEndMesId, 23);
    assert.deepEqual(ext().storySummary.json, original);
    assert.equal(original.events.length, 4);
    assert.equal(original.facts.length, 5);
    assert.equal(mod.getRollbackOnceTargetEndMesId(ext().storySummary), null);
    assert.deepEqual(disk(), ext());
});

test('fact correction survives the next generated batch; batch then maintenance rollback restores the original facts', async () => {
    host.fixture.json.facts.push({ id: 'f-6', s: '药君', p: '物品', o: '拥有药杖', since: 3, _addedAt: 19 });
    const original = await importFixture();
    const correction = { kind: 'edit', collection: 'facts', key: 'f-2', patch: { s: '药君', o: '拥有药箱和药杖' } };
    await assert.rejects(maintain([correction]), { code: 'fact_conflict' });
    assert.deepEqual(disk().storySummary.json, original);
    await maintain([correction, { kind: 'delete', collection: 'facts', key: 'f-6' }]);
    const corrected = structuredClone(ext().storySummary.json);
    const next = mod.readSummaryMemory();
    const merged = mod.mergeNewData(next.storySummary.json, { factUpdates: [] }, 25, { returnMeta: true });
    assert.deepEqual(merged.json.facts, corrected.facts);
    next.storySummary.json = merged.json;
    next.storySummary.lastSummarizedMesId = 25;
    mod.addSummarySnapshot(next.storySummary, 23, 25, merged.undo);
    host.context.chat.push({ mes: '次日', is_user: true }, { mes: '出发' });
    await mod.commitSummaryMemory(host.context.chatId, next);
    assert.equal((await mod.rollbackSummaryOnce(host.context.chatId)).success, true);
    assert.deepEqual(ext().storySummary.json, corrected);
    assert.equal((await mod.rollbackSummaryOnce(host.context.chatId)).success, true);
    assert.deepEqual(ext().storySummary.json, original);
    assert.deepEqual(disk(), ext());
});

test('upstream import boundary converts once; corrupt exact inverse cannot become a baseline', () => {
    const oldImport = [{ endMesId: 23 }];
    const upgraded = mod.upgradeSummaryHistory(oldImport);
    assert.equal(upgraded.value[0].kind, 'baseline');
    assert.equal(mod.getRollbackOnceTargetEndMesId({ lastSummarizedMesId: 23, summaryHistory: upgraded.value }), null);
    assert.throws(() => mod.upgradeSummaryHistory([{ format: 1, previousEndMesId: -1, endMesId: 23, undo: { version: 1, unknown: true } }]));
});

for (const kind of ['edit', 'delete']) {
    test(`${kind} anchor: clear retires history, reload and same-ID extraction cannot resurrect old source`, async () => {
        const original = await importFixture();
        await seedAnchors();
        await maintain([fixFact, { ...fixAnchor, kind }]);
        await mod.saveStateVectors(host.context.chatId, [{ atomId: 'atom-1-0', floor: 1, vector: [1, 0] }], 'test');
        const writes = host.writes;
        await mod.invalidateSummaryAnchors(host.context.chatId, 0, 'anchors_cleared');
        assert.equal(host.writes - writes, 1);
        assert.equal((await mod.getAllStateVectors(host.context.chatId)).length, 0);
        const receipt = ext().storySummary.summaryHistory[0].maintenance[0];
        assert.equal(receipt.operations[1].changes[0].retired.reason, 'anchors_cleared');
        assert.equal(mod.maintenanceImpact(receipt.operations).atomIds.length, 0);
        assert.ok(receipt.operations[1].changes[0].before);
        host.metadata = structuredClone(host.metadata); mod.reload();
        const extraction = mod.createAnchorExtractionDraft(host.context.chatId, host.context.chat);
        const regenerated = { ...host.fixture.atoms[0], semantic: '重新提取的新正文，不能被旧撤销覆盖' };
        extraction.addAtoms([regenerated]);
        extraction.setStatus(1, { status: 'ok', atoms: 1 });
        await extraction.commit();
        assert.equal((await mod.rollbackSummaryOnce(host.context.chatId)).success, true);
        assert.deepEqual(ext().storySummary.json, original);
        assert.deepEqual(ext().stateAtoms, [regenerated]);
    });
}

test('active anchor conflicts still refuse undo; retirement only skips explicitly invalidated changes', async () => {
    await importFixture(); await seedAnchors(); await maintain([fixFact, fixAnchor]);
    const edit = mod.readSummaryMemory();
    edit.stateAtoms[0].semantic = '人工修改';
    await mod.commitSummaryMemory(host.context.chatId, edit);
    const before = structuredClone(ext());
    const result = await mod.rollbackSummaryOnce(host.context.chatId);
    assert.equal(result.reason, 'history_discontinuous');
    assert.deepEqual(ext(), before);
});

test('source invalidation scans every batch, including absent anchors, before undoing a generated batch', async () => {
    await importFixture(); await seedAnchors();
    await maintain([{ ...fixAnchor, kind: 'delete' }]);
    // Add a new generated batch after the imported baseline.
    const next = mod.readSummaryMemory();
    const merged = mod.mergeNewData(next.storySummary.json, { factUpdates: [{ s: '夏实', p: '城市', o: '北京' }] }, 25, { returnMeta: true });
    next.storySummary.json = merged.json;
    next.storySummary.lastSummarizedMesId = 25;
    mod.addSummarySnapshot(next.storySummary, 23, 25, merged.undo);
    await mod.commitSummaryMemory(host.context.chatId, next);
    host.context.chat.push({ mes: 'new', is_user: true }, { mes: 'new reply', is_user: false });
    // Ordinary edit keeps L2 but retires the older, already absent L0 operation.
    await mod.rollbackSummaryIfNeeded({ invalidateFromFloor: 1 });
    assert.equal(ext().storySummary.lastSummarizedMesId, 25);
    assert.ok(ext().storySummary.summaryHistory[0].maintenance[0].operations[0].changes[0].retired);
    const result = await mod.rollbackSummaryIfNeeded({ changedFromFloor: 24 });
    assert.equal(result.status, 'rolled_back');
    assert.equal(ext().storySummary.lastSummarizedMesId, 23);
    assert.equal((await mod.rollbackSummaryOnce(host.context.chatId)).success, true);
    assert.equal(ext().stateAtoms.length, 0);
});

test('source replacement across baseline preserves imported content and persists only source invalidity', async () => {
    const original = await importFixture(); await seedAnchors();
    host.context.chat[20].mes = 'changed';
    const result = await mod.rollbackSummaryIfNeeded({ changedFromFloor: 20 });
    assert.equal(result.reason, 'source_boundary_invalid');
    assert.deepEqual(ext().storySummary.json, original);
    assert.equal(ext().storySummary.sourceRollbackFromFloor, 20);
    assert.equal(ext().storySummary.summaryInvalid, undefined);
    assert.equal(mod.isSummaryConsumable(ext().storySummary, 24), false);
    assert.deepEqual(disk(), ext());
});

test('undoing baseline maintenance cannot clear an unresolved source boundary', async () => {
    const original = await importFixture(); await maintain([fixFact]);
    await mod.rollbackSummaryIfNeeded({ changedFromFloor: 20 });
    assert.equal((await mod.rollbackSummaryOnce(host.context.chatId)).success, true);
    assert.deepEqual(ext().storySummary.json, original);
    assert.equal(ext().storySummary.sourceRollbackFromFloor, 20);
    assert.equal(mod.isSummaryConsumable(ext().storySummary, 24), false);
});

test('source stays blocked when both rollback and safety-marker saves are confirmed not saved', async () => {
    await importFixture();
    host.mode = 'old';
    await assert.rejects(mod.rollbackSummaryIfNeeded({ changedFromFloor: 20 }), { code: 'metadata_not_saved' });
    assert.equal(mod.getMemoryCommitState(), 'source_invalid');
    assert.equal(mod.isSummaryConsumable(ext().storySummary, 24), false);
    assert.equal(ext().storySummary.summaryInvalid, undefined);
    host.mode = 'save';
    await mod.clearSummaryData(host.context.chatId);
    assert.equal(mod.getMemoryCommitState(), 'ready');
});

test('ordinary source edit with failed vector cleanup blocks old anchors without corrupting history', async t => {
    await importFixture(); await seedAnchors(); await maintain([fixAnchor]);
    const original = structuredClone(ext().storySummary.json);
    const cacheFailure = t.mock.method(mod.stateVectorsTable, 'where', () => { throw new Error('cache offline'); });
    host.context.chat[1].mes = 'edited source';
    await assert.rejects(mod.rollbackSummaryIfNeeded({ invalidateFromFloor: 1 }), { code: 'memory_cache_invalidation_failed' });
    assert.deepEqual(ext().storySummary.json, original);
    assert.equal(ext().storySummary.summaryInvalid, undefined);
    assert.equal(ext().storySummary.sourceInvalidFromFloor, 1);
    assert.equal(mod.isSummaryConsumable(ext().storySummary, 24), false);
    await host.context.saveMetadata();
    assert.deepEqual(disk(), ext());
    cacheFailure.mock.restore();
    await mod.clearSummaryData(host.context.chatId);
    assert.equal(ext().stateAtoms.length, 0);
    assert.equal(mod.getMemoryCommitState(), 'ready');
});

test('ordinary source edit never calls a failing host save', async () => {
    await importFixture(); await seedAnchors(); await maintain([fixAnchor]);
    host.mode = 'old';
    const beforeIO = { writes: host.writes, reads: host.reads };
    host.context.chat[1].mes = 'edited source';
    assert.equal((await mod.rollbackSummaryIfNeeded({ invalidateFromFloor: 1 })).status, 'not_needed');
    assert.deepEqual({ writes: host.writes, reads: host.reads }, beforeIO);
    assert.equal(mod.isSummaryConsumable(ext().storySummary, 24), true);
    host.mode = 'save';
    await mod.clearSummaryData(host.context.chatId);
    assert.equal(ext().stateAtoms.length, 0);
    assert.deepEqual(ext().l0Index.byFloor, {});
    assert.equal(mod.getMemoryCommitState(), 'ready');
});

test('a local L1 cleanup failure preserves L2 but cannot restore the retired anchor', async t => {
    await importFixture(); await seedAnchors();
    const chatId = host.context.chatId;
    await seedCacheRange(chatId, [0, 1, 3]);
    const before = structuredClone(ext());
    const fail = () => { throw new Error('L1 storage offline'); };
    mod.chunkVectorsTable.hook('deleting', fail);
    t.after(() => mod.chunkVectorsTable.hook('deleting').unsubscribe(fail));
    await assert.rejects(mod.rollbackSummaryIfNeeded({ invalidateFloors: [1],
        invalidateSourceCache: () => mod.deleteChunksAtFloor(chatId, 1) }));
    assert.deepEqual(ext().stateAtoms, before.stateAtoms.filter(atom => atom.floor !== 1));
    assert.deepEqual(ext().storySummary.json, before.storySummary.json);
    assert.equal(ext().storySummary.sourceInvalidFromFloor, 1);
    assert.equal(mod.isSummaryConsumable(ext().storySummary, 24), false);
    await host.context.saveMetadata();
    assert.deepEqual(disk(), ext());
    mod.chunkVectorsTable.hook('deleting').unsubscribe(fail);
    await mod.clearSummaryData(chatId);
    assert.deepEqual((await mod.chunksTable.where('chatId').equals(chatId).toArray()).map(row => row.floor), [0]);
    assert.equal(ext().storySummary.sourceInvalidFromFloor, undefined);
    assert.equal(ext().storySummary.sourceRollbackFromFloor, undefined);
    assert.deepEqual(disk(), ext());
});

async function generatedSourceRecoveryFixture() {
    const baseline = await importFixture(); await seedAnchors();
    host.context.chat.push({ mes: '次日', is_user: true }, { mes: '共同出发', is_user: false });
    host.generate = async () => JSON.stringify({ events: [], factUpdates: [{ s: '旅人', p: '行程', o: '共同出发', isState: false }] });
    await mod.runSummaryGeneration(25, { trigger: { delayFloors: 0 } });
    return baseline;
}

function reloadSourceRecovery() {
    host.metadata = structuredClone(host.files.get(host.context.chatId));
    host.context.chat = structuredClone(host.context.chat);
    mod.reload(); mod.getSummaryStore();
    const tracker = mod.createMessageSourceTracker(); tracker.reset(host.context);
    assert.equal(tracker.inspect(host.context), null); // No old page-local observation survives.
}

// Moving paid records must neither exchange their owners nor buy them again.
for (const tail of [false, true]) for (const done of [false, true]) test('swap 49/50 then delete; suffix=' + tail + ', edit confirmed=' + done, async () => {
    const { chatId, chat } = host.context;
    while (chat.length <= 100) chat.push({ mes: 'original ' + chat.length, is_user: chat.length % 2 === 1 });
    const next = mod.readSummaryMemory();
    next.stateAtoms = [{ floor: 50, atomId: 'atom-50-0', semantic: 'the key' }];
    next.l0Index.byFloor = { 50: { floor: 50, status: 'ok', atoms: 1 } };
    await mod.commitSummaryMemory(chatId, next);
    await seedCacheRange(chatId, [48, 49, 50, 51, 100]);
    await mod.saveStateVectors(chatId, [{ floor: 50, atomId: 'atom-50-0', vector: [3, 4] }], 'test');
    for (const n of [48, 49, 50, 51, 100]) await mod.chunkVectorsTable.update([chatId, 'c-' + n + '-0'], { vector: new Float32Array([n]).buffer });
    const tracker = mod.createMessageSourceTracker(); tracker.reset(host.context);
    [chat[49], chat[50]] = [chat[50], chat[49]];
    await mod.synchronizeSourceCaches(tracker, host.context, { kind: 'move', floor: 50 });
    assert.equal((await mod.chunksTable.get([chatId, 'c-50-0'])).text, 'floor 49');
    assert.deepEqual(ext().stateAtoms.map(a => a.floor), [49]);
    if (done) tracker.retain(host.context, { kind: 'edit', floor: 50 });
    chat.splice(50, tail ? 51 : 1);
    await mod.synchronizeSourceCaches(tracker, host.context, { kind: 'delete', remaining: chat.length });
    await host.context.saveMetadata();
    await assertMemoryAfterSourceReopen();
    assert.deepEqual(ext().stateAtoms.map(a => [a.floor, a.atomId, a.semantic]), [[49, 'atom-49-0', 'the key']]);
    assert.equal(ext().l0Index.byFloor[49].atoms, 1);
    assert.deepEqual([...new Float32Array((await mod.stateVectorsTable.get([chatId, 'atom-49-0'])).vector)], [3, 4]);
    const byFloor = await mod.chunksTable.where('chatId').equals(chatId).sortBy('floor');
    assert.deepEqual(byFloor.map(row => row.text), (tail ? [48, 50] : [48, 50, 51, 100]).map(n => 'floor ' + n));
    for (const row of byFloor) assert.deepEqual([...new Float32Array((await mod.chunkVectorsTable.get([chatId, row.chunkId])).vector)], [Number(row.text.split(' ')[1])]);
});

// The host can still carry the last completed operation until its next save.
// A fresh page must immediately recover the same memory without another upload.
async function assertMemoryAfterSourceReopen() {
    const expected = structuredClone(ext()), io = [host.writes, host.reads];
    reloadSourceRecovery();
    const tracker = mod.createMessageSourceTracker(); tracker.reset(host.context);
    await mod.synchronizeSourceCaches(tracker, host.context);
    // Load normalization can restamp updatedAt. Compare every memory field
    // and the exact outstanding queue, without fixing the wall clock.
    const actual = structuredClone(ext());
    delete expected.storySummary.updatedAt;
    delete actual.storySummary.updatedAt;
    assert.deepEqual(actual, expected);
    assert.deepEqual([host.writes, host.reads], io);
}

// A failed database move must survive a page restart; retrying it twice must
// never shift records twice. Empty/short reload observations cannot enlarge it.
test('middle deletion resumes the exact saved move after a database failure and reopen', async t => {
    await seedAnchors();
    const { chatId, chat } = host.context;
    await seedCacheRange(chatId, chat.map((_, i) => i));
    const before = await mod.getAllChunks(chatId);
    let tracker = mod.createMessageSourceTracker(); tracker.reset(host.context);
    chat.splice(2, 1);
    const failure = t.mock.method(mod.stateVectorsTable, 'where', () => { throw Error('fixture offline'); });
    await assert.rejects(mod.synchronizeSourceCaches(tracker, host.context, { kind: 'delete', remaining: 23 }));
    assert.deepEqual(await mod.getAllChunks(chatId), before);
    assert.deepEqual(disk().storySummary.sourceOperations[0].move.removed, [2]);
    failure.mock.restore();
    reloadSourceRecovery();
    tracker = mod.createMessageSourceTracker(); tracker.reset(host.context);
    await mod.synchronizeSourceCaches(tracker, host.context);
    await mod.synchronizeSourceCaches(tracker, host.context);
    assert.equal(await mod.chunksTable.count(), 23);
    assert.equal((await mod.chunksTable.get([chatId, 'c-2-0'])).text, 'floor 3');
    assert.equal((await mod.chunksTable.get([chatId, 'c-22-0'])).text, 'floor 23');
    await assertMemoryAfterSourceReopen();
    assert.equal((await mod.chunksTable.get([chatId, 'c-2-0'])).text, 'floor 3');
});

// Losing a paid vector or moving it twice costs the user the original embedding.
test('moving dense floors across decimal boundaries is atomic and keeps every vector byte', async t => {
    const chatId = host.context.chatId, table = mod.chunkVectorsTable;
    const rows = [];
    for (const floor of [8, 9, 10, 98, 99, 100, 140]) for (let i = 0; i < 35; i++) {
        rows.push({ chatId, chunkId: 'c-' + floor + '-' + i, vector: new Uint32Array([floor, i, 0xffeeddcc]).buffer });
    }
    await table.bulkAdd(rows);
    const op = [{ id: 'several-batches', move: { length: 141, removed: [8], dependent: [] } }];
    const write = table.bulkAdd.bind(table);
    let batches = 0;
    const fail = t.mock.method(table, 'bulkAdd', values => {
        if (++batches === 3) throw Error('interrupted move');
        return write(values);
    });
    await assert.rejects(mod.applySourceOperations(chatId, op, null, true), /interrupted move/);
    fail.mock.restore();
    assert.deepEqual(await table.bulkGet(rows.map(row => [chatId, row.chunkId])), rows);
    for (let attempt = 0; attempt < 2; attempt++) await mod.applySourceOperations(chatId, op, null, true);
    const expected = rows.filter(row => new Uint32Array(row.vector)[0] !== 8).map(row => {
        const [floor, i] = new Uint32Array(row.vector);
        return { ...row, chunkId: 'c-' + (floor - 1) + '-' + i };
    });
    assert.equal(await table.count(), expected.length);
    assert.deepEqual(await table.bulkGet(expected.map(row => [chatId, row.chunkId])), expected);
});

test('manual L2 undo does not claim pending raw-source caches were cleaned', async () => {
    const baseline = await generatedSourceRecoveryFixture();
    const chatId = host.context.chatId;
    await seedCacheRange(chatId, [0, 1, 3]);
    const next = mod.readSummaryMemory(); next.storySummary.sourceInvalidFromFloor = 1;
    await mod.commitSummaryMemory(chatId, next);
    assert.equal((await mod.rollbackSummaryOnce(chatId)).success, true);
    assert.deepEqual(ext().storySummary.json, baseline);
    assert.equal(ext().storySummary.sourceInvalidFromFloor, 1);
    assert.equal(await mod.chunksTable.where('[chatId+floor]').equals([chatId, 1]).count(), 1);
    assert.equal((await mod.rollbackSummaryIfNeeded()).status, 'not_needed');
    assert.deepEqual(ext().storySummary.json, baseline);
    assert.equal(ext().storySummary.lastSummarizedMesId, 23);
    assert.equal(ext().storySummary.sourceInvalidFromFloor, undefined);
    assert.equal(await mod.chunksTable.where('[chatId+floor]').equals([chatId, 1]).count(), 0);
    await host.context.saveMetadata();
    assert.deepEqual(disk(), ext());
});

test('saving a cache marker cannot discard an unpersisted runtime rollback boundary', async () => {
    await generatedSourceRecoveryFixture();
    host.mode = 'old';
    await assert.rejects(mod.rollbackSummaryIfNeeded({ changedFromFloor: 25 }), { code: 'metadata_not_saved' });
    host.mode = 'save';
    const cacheOnly = mod.readSummaryMemory(); cacheOnly.storySummary.sourceInvalidFromFloor = 1;
    await mod.commitSummaryMemory(host.context.chatId, cacheOnly);
    assert.equal(mod.getRuntimeSourceRollbackFloor(), 25);
    assert.equal((await mod.rollbackSummaryIfNeeded()).status, 'rolled_back');
    assert.equal(ext().storySummary.lastSummarizedMesId, 23);
    assert.equal(mod.getMemoryCommitState(), 'ready');
});

for (const cancel of [false, true]) test(`manual summary owns cancellation while an earlier edit is saving (cancel: ${cancel})`, async () => {
    await importFixture();
    host.context.chat.push({ mes: 'new question', is_user: true }, { mes: 'new answer', is_user: false });
    const messageSources = mod.createMessageSourceTracker();
    messageSources.reset(host.context);
    let finishSave, running = false, requests = 0;
    host.afterSave = () => new Promise(resolve => { finishSave = resolve; });
    const next = mod.readSummaryMemory();
    next.storySummary.json.facts[0].o = 'edited fact';
    const saving = mod.commitSummaryMemory(host.context.chatId, next);
    while (!finishSave) await Promise.resolve();
    const messages = [], errors = [];
    const noop = () => {};
    const ui = entry(['handleFrameMessage', 'handleManualGenerate', 'ensureCurrentSources', 'waitForSummaryPreparation',
        'prepareSummaryExecution', 'runSummaryAttempt', 'assertSummaryExecutionActive', 'isSummaryExecutionActive',
        'isSummaryGenerating', 'beginSummaryExecution', 'cancelActiveSummaryExecution',
        'finishSummaryExecution', 'notifySummaryState', 'postSummaryExecution', 'reportSummaryExecutionFailure'], {
        ...mod, ...vectorWrites, messageSources, AbortController, createAbortError, throwIfSignalAborted,
        memorySaveError, SUMMARY_FEEDBACK_COPY, summaryFailureReason, activeSummaryExecution: null, currentMesId: null,
        summaryDiagnostics: createSummaryDiagnostics(), getChatIdentity, isSummaryGenerationCancelledError: () => false,
        getContext: () => host.context, document: { getElementById: noop }, isTrustedMessage: () => true,
        isStorySummaryEnabledForCurrentChat: () => true,
        isStorySummaryConsumableForCurrentChat: () => mod.isSummaryConsumable(mod.getSummaryStore(), host.context.chat.length),
        isChatStale: () => false, synchronizeCurrentSources: async () => {}, ensureHideOwnership: async () => {},
        guard: { isRunning: () => running, acquire: () => {
            if (running) return null;
            running = true;
            return () => { running = false; };
        } },
        postToFrame: message => messages.push(message), cancelPendingHide: noop, notifyStorySummaryChatState: noop,
        applyHideState: noop, replaceEventDocuments: noop, refreshEntityLexiconAndWarmup: noop,
        sendFrameFullData: noop, updateFrameStatsAfterSummary: noop, createSummaryGenerationCancelledError: createAbortError,
        reportMemorySaveFailure: error => errors.push(error),
        xbLog: { error: (_module, _text, error) => errors.push(error) }, MODULE_ID: 'summary',
        runSummaryGeneration: async () => { requests++; return { success: true, committed: false }; },
    });
    const request = ui.handleFrameMessage({ data: { type: 'REQUEST_GENERATE' } });
    await nextTurn();
    const registeredWhileSaving = running;
    const requestsWhileSaving = requests;
    if (cancel) await ui.handleFrameMessage({ data: { type: 'REQUEST_CANCEL' } });
    await nextTurn();
    const runningAfterCancel = running;
    const saveStateAfterCancel = mod.getMemoryCommitState();
    finishSave();
    await saving;
    await request;
    await nextTurn();
    assert.equal(registeredWhileSaving, true);
    assert.equal(requestsWhileSaving, 0);
    assert.equal(runningAfterCancel, !cancel);
    assert.equal(saveStateAfterCancel, 'saving');
    assert.equal(requests, cancel ? 0 : 1);
    assert.equal(running, false);
    assert.equal(messages.some(message => message.type === 'SUMMARY_ERROR'), false);
    assert.deepEqual(errors, []);
    assert.deepEqual(disk(), next); // Stopping summary does not cancel the separate edit's save.
});

test('in-flight saves publish no draft receipt and queue another writer without overwriting it', async () => {
    await importFixture(); await seedAnchors();
    const before = mod.readPublishedSummaryMemory();
    const releases = [];
    host.afterSave = () => new Promise(resolve => releases.push(resolve));
    const next = mod.readSummaryMemory(); next.storySummary.json.facts[0].o = 'pending';
    next.stateAtoms = [];
    const saving = mod.commitSummaryMemory(host.context.chatId, next);
    while (!releases.length) await Promise.resolve();
    let resumed = false;
    const waiting = mod.waitForMemoryCommit().then(() => { resumed = true; });
    const controller = new AbortController();
    const cancelled = mod.waitForMemoryCommit(controller.signal);
    controller.abort();
    await assert.rejects(cancelled, { name: 'AbortError' });
    await Promise.resolve();
    assert.equal(resumed, false);
    assert.equal(mod.getMemoryCommitState(), 'saving');
    assert.notEqual(mod.readPublishedSummaryMemory().storySummary.json.facts[0].o, 'pending');
    assert.deepEqual(mod.getPublishedSummaryStore(), before.storySummary);
    assert.deepEqual(mod.getPublishedStateAtoms(), before.stateAtoms);
    assert.deepEqual(mod.getFacts(), before.storySummary.json.facts.filter(fact => !fact.retracted));
    // Busy is not an error: the second writer queues behind the in-flight save.
    // Fold the outcome into a value so the pre-fix code fails with a telling
    // message instead of an unhandled rejection.
    const queued = mod.commitSummaryMemory(host.context.chatId, mod.readSummaryMemory())
        .then(() => 'settled', error => `rejected:${error.code}`);
    releases.forEach(resolve => resolve());
    await saving;
    await waiting;
    for (let i = 0; i < 100 && releases.length < 2; i++) await Promise.resolve();
    assert.equal(releases.length, 2, 'the queued writer must reach its own host save');
    releases.forEach(resolve => resolve());
    assert.equal(await queued, 'settled');
    assert.equal(resumed, true);
    assert.equal(mod.readPublishedSummaryMemory().storySummary.json.facts[0].o, 'pending');
    assert.deepEqual(mod.getPublishedStateAtoms(), []);
});

test('a writer arriving during an in-flight save queues behind it instead of being rejected as busy', async () => {
    await importFixture(); await seedAnchors();
    const chatId = host.context.chatId;
    // The host save is slow (TT queues saveMetadata behind full chat saves), so the
    // first writer holds the transaction across many event-loop turns.
    const releases = [];
    host.afterSave = () => new Promise(resolve => releases.push(resolve));
    const first = mod.readSummaryMemory();
    first.storySummary.json.facts[0].o = 'first-writer';
    const saving = mod.commitSummaryMemory(chatId, first);
    while (!releases.length) await Promise.resolve(); // installed; host save in flight
    // The second writer drafts from the installed state: its payload is valid and
    // it only lost the race for the transaction, not the data.
    const second = mod.readSummaryMemory();
    second.storySummary.json.facts[0].o = 'second-writer';
    const queued = mod.commitSummaryMemory(chatId, second)
        .then(() => 'settled', error => `rejected:${error.code}`);
    releases.forEach(resolve => resolve());
    await saving;
    // Pre-fix the entry rejected the writer at this point; post-fix it is still queued.
    const early = await Promise.race([queued, Promise.resolve('still-queued')]);
    assert.equal(early, 'still-queued', 'busy is not an error: the writer must queue behind the in-flight save');
    for (let i = 0; i < 100 && releases.length < 2; i++) await Promise.resolve();
    assert.equal(releases.length, 2, 'the queued writer must reach its own host save');
    releases.forEach(resolve => resolve());
    assert.equal(await queued, 'settled');
    assert.equal(mod.readPublishedSummaryMemory().storySummary.json.facts[0].o, 'second-writer');
});

for (const mode of ['save', 'old']) test(`recall started before a ${mode} commit never follows its unpublished draft`, async () => {
    host.fixture.json.arcs = [{ name: '夏实', trajectory: '仍在学习信任旅人', moments: [] }];
    await importFixture();
    const publishedArc = structuredClone(mod.getPublishedSummaryStore().json.arcs[0]);
    const draftArc = { ...publishedArc, trajectory: '已经决定独自离开' };
    host.vectorConfig.enabled = true;
    let enterRecall, finishRecall, finishSave;
    const started = new Promise(resolve => { enterRecall = resolve; });
    const recalled = new Promise(resolve => { finishRecall = resolve; });
    host.recall = async events => {
        enterRecall();
        await recalled;
        return { events: [{ event: events[0], similarity: 1, _recallType: 'DIRECT' }], focusCharacters: [publishedArc.name] };
    };
    const borrowed = mod.getPublishedSummaryStore();
    const boundary = borrowed.lastSummarizedMesId;
    const prompt = mod.buildVectorPromptText();
    await started;
    host.mode = mode;
    host.afterSave = () => new Promise(resolve => { finishSave = resolve; });
    const next = mod.readSummaryMemory();
    next.storySummary.json.arcs = [draftArc];
    next.storySummary.lastSummarizedMesId = boundary + 1;
    const saving = mod.commitSummaryMemory(host.context.chatId, next).then(() => null, error => error);
    while (!finishSave) await Promise.resolve();
    finishRecall();
    const result = await prompt;
    const assemblyState = mod.getMemoryCommitState();
    const borrowedBoundary = borrowed.lastSummarizedMesId;
    finishSave();
    const error = await saving;
    assert.equal(assemblyState, 'saving');
    // The assertions identify injected fixture data, not prompt wording.
    assert.ok(result.text.includes(publishedArc.trajectory));
    assert.equal(result.text.includes(draftArc.trajectory), false);
    assert.equal(borrowedBoundary, boundary);
    assert.equal(error?.code ?? null, mode === 'old' ? 'metadata_not_saved' : null);
    assert.equal(mod.getMemoryCommitState(), 'ready');
    assert.deepEqual(borrowed.json.arcs, [publishedArc]);
    assert.deepEqual(mod.getPublishedSummaryStore().json.arcs, [mode === 'save' ? draftArc : publishedArc]);
});

test('failed save confirmed old restores the entire previous snapshot in one place', async () => {
    await importFixture(); await seedAnchors();
    const before = structuredClone(ext());
    host.mode = 'old';
    const next = mod.prepareImportedSummary(mod.readSummaryMemory(), { events: [], facts: [] }, 23);
    await assert.rejects(mod.commitSummaryMemory(host.context.chatId, next), { code: 'metadata_not_saved', uncertain: false });
    assert.deepEqual(ext(), before);
    assert.deepEqual(disk(), before);
    assert.equal(mod.getMemoryCommitState(), 'ready');
});

for (const mode of ['read_fail', 'different']) {
    test(`${mode}: ambiguous import never restores old memory, gates every write, and reload is read-only recovery`, async () => {
        await importFixture(); await seedAnchors();
        const before = mod.readPublishedSummaryMemory();
        host.mode = mode;
        if (mode === 'different') host.afterSave = () => { disk().storySummary.json.facts[0].o = 'external disk edit'; };
        const next = mod.prepareImportedSummary(mod.readSummaryMemory(), host.fixture.json, 23);
        next.storySummary.json.facts[0].o = 'new import';
        const reads = host.reads;
        await assert.rejects(mod.commitSummaryMemory(host.context.chatId, next), { uncertain: true });
        assert.equal(ext().storySummary.json.facts[0].o, 'new import');
        assert.equal(ext().stateAtoms.length, 0);
        assert.equal(mod.getMemoryCommitState(), 'unconfirmed');
        assert.deepEqual(mod.getPublishedSummaryStore(), before.storySummary);
        assert.deepEqual(mod.getPublishedStateAtoms(), before.stateAtoms);
        assert.deepEqual(mod.getFacts(), before.storySummary.json.facts.filter(fact => !fact.retracted));
        if (mode === 'read_fail') await assert.rejects(mod.waitForMemoryCommit(), { code: 'metadata_save_unconfirmed' });
        else await assert.rejects(mod.waitForMemoryCommit(), { code: 'metadata_save_conflict' });
        assert.throws(() => mod.assertMemoryWritable(), { uncertain: true });
        assert.equal(ext().storySummary.summaryInvalid, undefined);
        assert.equal(mod.isSummaryConsumable(ext().storySummary, 24), false);
        assert.ok(host.reads > reads);
        const writes = host.writes;
        await assert.rejects(mod.clearSummaryData(host.context.chatId), { uncertain: true });
        await assert.rejects(mod.invalidateSummaryAnchors(host.context.chatId), { uncertain: true });
        assert.throws(() => mod.createAnchorExtractionDraft(host.context.chatId, host.context.chat), { uncertain: true });
        assert.equal(host.writes, writes);
        host.metadata = structuredClone(host.files.get(host.context.chatId)); mod.reload(); mod.getSummaryStore();
        assert.equal(mod.getMemoryCommitState(), 'ready');
        assert.equal(host.writes, writes);
    });
}

test('thrown save with confirmed new disk is success, not a false rollback', async () => {
    await importFixture(); host.mode = 'throw_after';
    const next = mod.readSummaryMemory(); next.storySummary.json.facts[0].o = 'confirmed';
    await mod.commitSummaryMemory(host.context.chatId, next);
    assert.deepEqual(disk(), ext());
    assert.equal(mod.getMemoryCommitState(), 'ready');
});

test('concurrent manual mutation during a failed save is preserved and quarantined, never restored over', async () => {
    await importFixture(); host.mode = 'old';
    host.afterSave = () => { ext().storySummary.json.facts[1].o = 'later manual edit'; };
    const next = mod.readSummaryMemory(); next.storySummary.json.facts[0].o = 'staged';
    await assert.rejects(mod.commitSummaryMemory(host.context.chatId, next), { uncertain: true });
    assert.equal(ext().storySummary.json.facts[1].o, 'later manual edit');
    assert.equal(mod.getMemoryCommitState(), 'unconfirmed');
});

test('draft validation and vector failure leave canonical memory unchanged and release the write gate', async () => {
    await importFixture();
    const before = structuredClone(ext());
    const writes = host.writes;
    await assert.rejects(mod.commitSummaryMemory(host.context.chatId, mod.readSummaryMemory(), {
        invalidate: async () => { throw new Error('cache unavailable'); },
    }));
    assert.deepEqual(ext(), before);
    assert.equal(host.writes, writes);
    assert.equal(mod.getMemoryCommitState(), 'ready');
});

test('L0 results remain draft-only, merge with newer summary, but cannot overwrite an edited source', async () => {
    await importFixture();
    const extraction = mod.createAnchorExtractionDraft(host.context.chatId, host.context.chat);
    extraction.addAtoms(host.fixture.atoms.slice(0, 1)); extraction.setStatus(1, { status: 'ok', atoms: 1 });
    assert.equal(ext().stateAtoms.length, 0);
    await maintain([fixFact]);
    await extraction.commit();
    assert.equal(ext().storySummary.json.facts[0].o, fixFact.patch.o);
    const stale = mod.createAnchorExtractionDraft(host.context.chatId, host.context.chat);
    stale.setStatus(3, { status: 'empty', atoms: 0 });
    host.context.chat[2].mes = 'changed USER';
    await assert.rejects(stale.commit(), { code: 'metadata_draft_conflict' });
    assert.equal(ext().l0Index.byFloor[3], undefined);
});

// Acceptance: waiting writers must not overwrite restored data or another chat (cost: data loss).
for (const mode of ['old', 'switch']) test(`queued writer after ${mode} save preserves the settled chat`, async () => {
    await importFixture();
    const chatId = host.context.chatId;
    const baseline = mod.readSummaryMemory();
    let release;
    if (mode === 'old') host.mode = 'old';
    host.afterSave = () => new Promise(resolve => { release = resolve; });
    const first = structuredClone(baseline); first.storySummary.json.facts[0].o = 'first';
    const saving = mod.commitSummaryMemory(chatId, first).then(() => null, error => error);
    while (!release) await nextTurn();
    const second = mod.readSummaryMemory(); second.storySummary.json.facts[0].o = 'second';
    const queued = mod.commitSummaryMemory(chatId, second).then(() => null, error => error);
    if (mode === 'switch') {
        host.metadata = { extensions: { LittleWhiteBox: { storySummary: { json: { facts: ['other chat'] } } } } };
        host.context = { ...host.context, chatId: 'other' }; mod.reload();
    }
    release();
    await saving;
    const error = await queued;
    assert.equal(error.code, mode === 'old' ? 'metadata_draft_conflict' : 'summary_chat_changed_before_save');
    if (mode === 'switch') assert.deepEqual(ext().storySummary.json.facts, ['other chat']);
    else {
        assert.deepEqual(mod.readSummaryMemory(), baseline);
        host.mode = 'save'; host.afterSave = null;
        await mod.commitSummaryMemory(chatId, first);
        assert.equal(mod.readPublishedSummaryMemory().storySummary.json.facts[0].o, 'first');
    }
});

test('a chat switch during confirmation never restores or installs into the newly opened chat', async () => {
    await importFixture();
    const old = host.metadata;
    host.afterSave = () => {
        host.metadata = { extensions: { LittleWhiteBox: { storySummary: { json: { facts: ['other chat'] } } } } };
        host.context = { ...host.context, chatId: 'other' }; mod.reload();
    };
    const next = mod.readSummaryMemory(); next.storySummary.json.facts[0].o = 'first chat';
    await mod.commitSummaryMemory(host.context.chatId, next);
    assert.equal(old.extensions.LittleWhiteBox.storySummary.json.facts[0].o, 'first chat');
    assert.deepEqual(ext().storySummary.json.facts, ['other chat']);
    assert.equal(mod.getMemoryCommitState(), 'ready');
});

// Acceptance: automatic L0 adds no full-chat IO; explicit bulk work survives a slow save.
// Cost: chat stalls or silently lost manual work.
for (const persistence of ['host', 'confirmed']) test(`anchor extraction persistence is explicit: ${persistence}`, async t => {
    await importFixture();
    const beforeIO = { writes: host.writes, reads: host.reads };
    const draft = mod.createAnchorExtractionDraft(host.context.chatId, host.context.chat, { persistence });
    draft.addAtoms(host.fixture.atoms.slice(0, 1));
    draft.setStatus(1, { status: 'ok', atoms: 1 });
    let release, finished = false;
    if (persistence === 'confirmed') host.afterSave = () => new Promise(resolve => { release = resolve; });
    const writing = draft.commit().then(() => { finished = true; });
    await nextTurn();
    if (persistence === 'confirmed') {
        assert.ok(release);
        t.mock.timers.tick(30_000); await nextTurn();
        assert.equal(finished, false);
        assert.equal(host.reads, beforeIO.reads);
        release();
    }
    await writing;
    assert.equal(ext().stateAtoms.length, 1);
    assert.deepEqual({ writes: host.writes, reads: host.reads }, {
        writes: beforeIO.writes + Number(persistence === 'confirmed'),
        reads: beforeIO.reads + Number(persistence === 'confirmed'),
    });
    host.afterSave = null;
    if (persistence === 'host') {
        assert.equal(disk().stateAtoms.length, 0);
        await host.context.saveMetadata();
    }
    assert.deepEqual(disk(), ext());
});

// Acceptance: source changes win over both outcomes of a submitted manual/Agent save.
// Cost: old-branch anchors resurrected or unrelated durable edits lost.
for (const outcome of ['saved-original', 'saved-retired', 'not-saved', 'conflict']) {
    test(`retirement during a durable save preserves its actual outcome: ${outcome}`, async () => {
        await importFixture(); await seedAnchors(); await maintain([fixAnchor]);
        const chatId = host.context.chatId;
        const previous = mod.readSummaryMemory();
        const next = structuredClone(previous);
        next.storySummary.json.facts[0].o = 'durable edit';
        if (outcome === 'not-saved') host.mode = 'old';
        let release;
        host.afterSave = () => new Promise(resolve => { release = resolve; });
        const writing = mod.commitSummaryMemory(chatId, next).then(() => null, error => error.code);
        while (!release) await nextTurn();
        const beforeIO = { writes: host.writes, reads: host.reads };
        host.context.chat[1].mes += ' replaced source';
        mod.retireSummaryMemorySources(chatId, { floors: [1] });
        assert.equal(mod.getPublishedStateAtoms().some(atom => atom.floor === 1), false);
        assert.equal(ext().l0Index.byFloor[1], undefined);
        assert.deepEqual({ writes: host.writes, reads: host.reads }, beforeIO);
        if (outcome === 'saved-retired') host.files.set(chatId, structuredClone(host.metadata));
        if (outcome === 'conflict') { disk().storySummary.json.facts[1].o = 'unrelated external edit'; host.expireReadback = true; }
        release();
        const error = await writing;
        assert.equal(error, outcome === 'not-saved' ? 'metadata_not_saved' : outcome === 'conflict' ? 'metadata_save_conflict' : null);
        assert.equal(ext().stateAtoms.some(atom => atom.floor === 1), false);
        assert.equal(mod.getPublishedStateAtoms().some(atom => atom.floor === 1), false);
        assert.equal(mod.readPublishedSummaryMemory().storySummary.json.facts[0].o,
            outcome.startsWith('saved') ? 'durable edit' : previous.storySummary.json.facts[0].o);
        assert.ok(mod.readPublishedSummaryMemory().storySummary.summaryHistory[0].maintenance[0].operations[0].changes[0].retired);
    });
}

test('an entirely superseded manual extraction is not reported as saved', async () => {
    await importFixture();
    const draft = mod.createAnchorExtractionDraft(host.context.chatId, host.context.chat, { persistence: 'confirmed' });
    draft.addAtoms(host.fixture.atoms.slice(0, 1)); draft.setStatus(1, { status: 'ok', atoms: 1 });
    let release;
    host.afterSave = () => new Promise(resolve => { release = resolve; });
    const writing = draft.commit().then(() => null, error => error.code);
    while (!release) await nextTurn();
    mod.retireSummaryMemorySources(host.context.chatId, { floors: [1] });
    release();
    assert.equal(await writing, 'metadata_source_changed');
    assert.equal(ext().stateAtoms.length, 0);
    assert.equal(mod.getMemoryCommitState(), 'ready');
});

for (const mixed of [false, true]) test(`Agent reports the post-swipe receipt, preserving unrelated edits: ${mixed}`, async () => {
    await importFixture(); await seedAnchors();
    const session = mod.createMemorySession(readMaintenanceState()); session.initial();
    session.runTool('EditMemory', { edits: mixed ? [fixAnchor, fixFact] : [fixAnchor] });
    session.conclude({ status: 'completed' });
    let release;
    host.afterSave = () => new Promise(resolve => { release = resolve; });
    const writing = saveMaintenanceSession(session).then(saved => ({ saved }), error => ({ error: error.code }));
    while (!release) await nextTurn();
    mod.retireSummaryMemorySources(host.context.chatId, { floors: [1] });
    release();
    const result = await writing;
    assert.equal(result.error, undefined);
    session.acknowledge(result.saved);
    assert.equal(session.savedCount, mixed ? 1 : 0);
    assert.equal(result.saved.outcome.status, mixed ? 'partially_superseded' : 'superseded');
    const history = mod.projectMaintenanceRun(ext().storySummary, 'session-test');
    assert.equal(history.outcome.status, result.saved.outcome.status);
    assert.equal(history.counts.anchors, 0);
    if (mixed) {
        assert.equal(result.error, undefined);
        assert.equal(result.saved.current.atoms.some(atom => atom.floor === 1), false);
        assert.deepEqual(result.saved.impact.atomIds, []);
        assert.equal(result.saved.current.json.facts[0].o, fixFact.patch.o);
        assert.ok(result.saved.receipt.operations[0].changes[0].retired);
    } else assert.equal(result.saved.current.atoms.some(atom => atom.floor === 1), false);
    assert.equal(mod.getMemoryCommitState(), 'ready');
});

test('cleanup releases only the source boundary it actually handled', async t => {
    await importFixture(); await seedAnchors();
    let release;
    const cleaning = new Promise(resolve => { release = resolve; });
    const mock = t.mock.method(mod.stateVectorsTable, 'where', () => ({ between: () => ({ delete: () => cleaning }) }));
    const cleanup = mod.rollbackSummaryIfNeeded({ invalidateFromFloor: 20 });
    await nextTurn();
    mod.noteInvalidMemorySource(1);
    release(0);
    assert.equal((await cleanup).status, 'deferred');
    assert.equal(mod.getRuntimeInvalidSourceFloor(), 1);
    mock.mock.restore();
});

test('automatic preparation waits for an active save but never recovers an uncertain one', async () => {
    await importFixture();
    host.mode = 'read_fail';
    const next = mod.readSummaryMemory(); next.storySummary.json.facts[0].o = 'awaiting confirmation';
    await assert.rejects(mod.commitSummaryMemory(host.context.chatId, next), { code: 'metadata_save_unconfirmed' });
    const beforeIO = { writes: host.writes, reads: host.reads };
    assert.equal(await mod.waitForMemoryCommit(undefined, { recover: false }), false);
    assert.equal((await mod.rollbackSummaryIfNeeded({ invalidateFloors: [1] })).status, 'deferred');
    assert.deepEqual({ writes: host.writes, reads: host.reads }, beforeIO);
});

// Acceptance: pinned native saves carry automatic metadata, without a preceding plugin save.
// Cost: lost L0 or extra whole-chat traffic on supported hosts.
for (const version of hostSaveVersions) test(`official ST ${version} saves live swipe retirement and automatic extraction together`, async () => {
    await seedAnchors();
    const { chatId, chat } = host.context;
    const posted = [];
    const native = hostSaveEntry(version, { read: () => host.context, metadata: () => host.metadata,
        fetch: async (url, request) => { posted.push({ url, body: JSON.parse(request.body) }); return { ok: true }; } });
    host.context.saveMetadata = native.context.saveMetadata;
    const beforeReads = host.reads;
    const tracker = mod.createMessageSourceTracker(); tracker.reset(host.context);
    chat[1].swipe_id = 1; chat[1].mes = 'replacement branch';
    const retiring = mod.synchronizeSourceCaches(tracker, host.context, { kind: 'swipe', floor: 1 });
    assert.equal(ext().stateAtoms.some(atom => atom.floor === 1), false);
    assert.equal((await retiring).status, 'synced');
    const draft = mod.createAnchorExtractionDraft(chatId, chat, { persistence: 'host' });
    draft.setStatus(1, { status: 'empty', atoms: 0 });
    await draft.commit();
    assert.deepEqual(posted, []);
    assert.equal(host.reads, beforeReads);
    await native.context.saveChatConditional();
    assert.equal(posted.length, 1);
    assert.equal(posted[0].url, '/api/chats/save');
    assert.deepEqual(JSON.parse(JSON.stringify(posted[0].body.chat[0].chat_metadata.extensions.LittleWhiteBox)), ext());
    assert.equal(host.reads, beforeReads);
    assert.deepEqual(native.errors, []);
});
