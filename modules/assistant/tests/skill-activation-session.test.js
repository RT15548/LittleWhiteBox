import { currentCheckpoint, currentHistorySummary, rewindUserTurn, isTimelineCompaction } from '../app-src/state/compaction-history.js';
import { DELEGATE_RUN } from '../shared/plan-contract.js';
import { DRAW_IMAGE, SAVE_DRAW_IMAGES } from '../../draw/assistant/contract.js';
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createSessionStore } from '../app-src/state/session-store.js';
import { createHistoryCompactionController } from '../app-src/runtime/history-compaction.js';
import { buildProviderMessagesFromHistory } from '../../agent-core/runtime/protocol.js';
import { estimateConversationTokens } from '../../agent-core/runtime/context-tokens.js';
import db, { sessionsTable } from '../shared/session-db.js';
import { loadedSkillIds } from '../shared/skill-tools.js';
import { summaryResult, summarySource } from './helpers/summary.js';

// Contract: destructive compaction checkpoints confirmed skill IDs, never prose, in the same persisted session.
// Reopening preserves both compacted and active receipts; clear rotates the session and drops activation.
function receipt(id, suffix) {
    return [
        { role: 'assistant', content: '', toolCalls: [{ id: suffix, name: 'ReadSkill', arguments: JSON.stringify({ id }) }] },
        { role: 'tool', toolName: 'ReadSkill', toolCallId: suffix, content: JSON.stringify({ ok: true, builtin: true, id, content: 'Fixture.' }) },
    ];
}

async function harness() {
    await db.delete();
    await db.open();
    const state = { assistantSessionId: '', messages: [], historySummary: '', archivedTurnCount: 0, archivedSkillIds: [], contextStats: {} };
    let compaction;
    const store = createSessionStore({ state, createRequestId: () => 'restored-tool',
        normalizeAttachments: values => values || [], normalizeThoughtBlocks: values => values || [],
        getActiveContextMessages: () => compaction ? compaction.getActiveContextMessages() : state.messages });
    compaction = createHistoryCompactionController({
        state, render() {}, showToast() {}, persistSession: store.persistSession,
        getActiveProviderConfig: () => ({}), formatToolResultDisplay: () => ({}), buildTextWithAttachmentSummary: text => text,
        compactionThreshold: () => 100, requestInputLimit: () => 6000,
        toProviderMessages: (messages, { historySummary = currentHistorySummary(state) } = {}) => [
            { role: 'system', content: historySummary }, ...buildProviderMessagesFromHistory(messages)],
        updateContextStats(messages) { state.contextStats = { usedTokens: estimateConversationTokens({ messages }) }; },
    });
    await store.restoreSession();
    return { state, store, compaction };
}

for (const failed of [false, true]) test(`confirmed skill receipts survive ${failed ? 'failed' : 'successful'} compaction and IndexedDB reopening`, async () => {
    const { state, store, compaction } = await harness();
    state.messages = [
        { role: 'user', content: 'Earlier task.' }, ...receipt('builtin-card-files', 'archived'),
        { role: 'assistant', content: 'Earlier answer.'.repeat(350) },
        { role: 'user', content: 'Current task.' }, ...receipt('builtin-live-page', 'active'),
    ];
    await store.persistSession();
    const original = structuredClone(state.messages);
    const compact = compaction.ensureContextBudget({ async chat() {
        if (failed) throw new Error('fixture summary outage');
        return summaryResult('A prose summary mentions builtin-skill-management but contains no skill receipt.');
    } }, new AbortController().signal);
    if (failed) await assert.rejects(compact, { code: 'assistant_summary_failed' });
    else await compact;
    const archived = failed ? [] : ['builtin-card-files'];
    if (failed) assert.deepEqual(state.messages, original);
    else assert.deepEqual(state.messages, original.slice(original.findLastIndex(message => message.role === 'user')));
    assert.deepEqual(state.archivedSkillIds, archived);
    assert.deepEqual(loadedSkillIds(state.messages, state.archivedSkillIds), ['builtin-card-files', 'builtin-live-page']);
    await store.persistSession();
    const stored = await sessionsTable.get(state.assistantSessionId);
    assert.deepEqual(stored.archivedSkillIds, archived);
    state.messages = [];
    state.archivedSkillIds = [];
    await store.restoreSession();
    assert.deepEqual(state.archivedSkillIds, archived);
    if (failed) {
        assert.equal(state.messages.length, original.length);
        original.forEach((message, index) => {
            for (const key of Object.keys(message)) assert.deepEqual(state.messages[index][key], message[key]);
        });
        assert.equal(currentHistorySummary(state), '');
    }
    assert.deepEqual(loadedSkillIds(state.messages, state.archivedSkillIds), ['builtin-card-files', 'builtin-live-page']);
    assert.equal(loadedSkillIds(state.messages, state.archivedSkillIds).includes('builtin-skill-management'), false);
    const oldSessionId = state.assistantSessionId;
    const cleared = await store.clearSession();
    assert.equal(cleared.ok, true);
    assert.notEqual(state.assistantSessionId, oldSessionId);
    assert.deepEqual(state.archivedSkillIds, []);
    assert.deepEqual(loadedSkillIds(state.messages, state.archivedSkillIds), []);
    await store.restoreSession();
    assert.deepEqual(state.archivedSkillIds, []);
});

test('cancelled compaction leaves receipts and checkpoint unchanged', async () => {
    const { state, compaction } = await harness();
    state.messages = [{ role: 'user', content: 'Earlier.' }, ...receipt('builtin-card-files', 'before-cancel'),
        { role: 'assistant', content: 'Answered.'.repeat(500) }, { role: 'user', content: 'Current.' }];
    const original = structuredClone(state.messages);
    const controller = new AbortController();
    await assert.rejects(compaction.ensureContextBudget({ async chat() {
        controller.abort();
        return summaryResult('Late summary.');
    } }, controller.signal), { name: 'AbortError' });
    assert.deepEqual(state.archivedSkillIds, []);
    assert.deepEqual(state.messages, original);
    assert.equal(currentHistorySummary(state), '');
});

// The summarizer omits all file names and receipt IDs. Only real receipts can restore paid work.
for (const { mixed, newTurn } of [{ mixed: false }, { mixed: true }, { mixed: true, newTurn: true }]) test(
    `reopening and rewinding repeated drawing checkpoints, mixed archive: ${mixed}, new turn: ${!!newTurn}`, async () => {
    const { state, store, compaction } = await harness();
    const drawing = id => [
        { role: 'assistant', toolCalls: [{ id, name: DELEGATE_RUN, arguments: '{}' }] },
        { role: 'tool', toolName: DELEGATE_RUN, toolCallId: id, content: JSON.stringify({
            images: [{ kind: 'image', name: `${id}.png`, path: `local/images/${id}.png`, blobId: id }],
            drawingFailures: [{ error: 'workspace_image_save_failed', receiptId: `paid-${id}`, receivedCount: 2 }],
        }) },
    ];
    const adapter = { async chat() { return summaryResult('Artwork reviewed.'); } };
    const check = (ids, text = currentHistorySummary(state)) => {
        const handoffs = currentCheckpoint(state).drawingHandoffs;
        assert.deepEqual(handoffs?.flatMap(item => item.images), ids.map(id => `local/images/${id}.png`));
        assert.deepEqual(handoffs.flatMap(item => item.drawingFailures.map(f => f.receiptId)), ids.map(id => `paid-${id}`));
        for (const id of ['first', 'second', 'current']) {
            for (const fact of [`local/images/${id}.png`, `paid-${id}`]) assert.equal(text.split(fact).length - 1, Number(ids.includes(id)));
        }
    };
    const user = { role: 'user', content: 'Continue.' };
    state.messages = [{ role: 'user', content: 'Old task.' }, ...drawing('first'),
        { role: 'assistant', content: 'Old draft. '.repeat(2000) }, ...drawing('second'),
        { role: 'assistant', content: 'Prior answer. '.repeat(120) }];
    if (!newTurn) state.messages.push(user);
    await compaction.ensureContextBudget(adapter);
    await store.restoreSession();
    check(['first']);
    if (newTurn) state.messages.push({ ...user, compactionEpoch: state.compactions.length });
    if (mixed) state.messages.push(...drawing('current'), { role: 'assistant', content: 'New work. '.repeat(2100) });
    const next = await compaction.ensureContextBudget(adapter, undefined, { manual: !mixed });
    await store.restoreSession();
    assert.equal(state.compactions.length, 2);
    const live = newTurn ? ['second'] : ['first', 'second'];
    if (mixed) live.push('current');
    check(live, next[0].content);
    const saved = structuredClone(state);
    for (const keepUser of [false, true]) {
        Object.assign(state, rewindUserTurn(saved, 0, keepUser));
        assert.equal((await store.persistSession()).ok, true);
        await store.restoreSession();
        check(['first', 'second']);
        assert.deepEqual(state.messages.map(m => m.content), keepUser ? [user.content] : []);
    }
    state.messages.push(...drawing('current'), { role: 'assistant', content: 'Rerolled. '.repeat(2100) });
    await compaction.ensureContextBudget(adapter);
    await store.restoreSession();
    check(['first', 'second', 'current']);
    Object.assign(state, rewindUserTurn(state, 0, true));
    check(['first', 'second']);
});

// A model can omit both the recovery ID and destination. Only a real save receipt closes a failed batch.
for (const separate of [false, true]) test(`a parent save replaces only its matching drawing failure, earlier checkpoint: ${separate}`, async () => {
    const { state, store, compaction } = await harness();
    const adapter = { async chat() { return summaryResult('Reviewed.'); } };
    const pending = ['one', 'two', 'direct'].map(receiptId => ({ receiptId, receivedCount: 1, error: 'workspace_image_save_failed' }));
    const file = { kind: 'image', name: 'done.png', path: 'local/art/done.png', blobId: 'saved' };
    const direct = { ...file, name: 'direct.png', path: 'local/art/direct.png', blobId: 'direct' };
    const large = { role: 'assistant', content: 'Draft. '.repeat(3200) };
    const user = { role: 'user', content: 'Continue.' };
    state.messages = [{ role: 'user', content: 'Earlier.' },
        { role: 'assistant', toolCalls: [{ id: 'draw', name: DELEGATE_RUN, arguments: '{}' }] },
        { role: 'tool', toolName: DELEGATE_RUN, toolCallId: 'draw', content: JSON.stringify({ drawingFailures: pending.slice(0, 2) }) },
        { role: 'assistant', toolCalls: [{ id: 'draw', name: DRAW_IMAGE, arguments: '{"prompt":"a lake"}' }] },
        { role: 'tool', toolName: DRAW_IMAGE, toolCallId: 'draw', content: JSON.stringify({ ok: false, ...pending[2], images: [] }) }, large, user];
    if (separate) {
        await compaction.ensureContextBudget(adapter);
        await store.restoreSession();
    }
    const name = SAVE_DRAW_IMAGES;
    state.messages.push({ role: 'assistant', toolCalls: pending.map(({ receiptId: id }) => ({ id, name, arguments: JSON.stringify({ receiptId: id }) })) },
        { role: 'tool', toolName: name, toolCallId: 'two', content: JSON.stringify({ ok: false, error: 'workspace_image_save_failed' }) },
        { role: 'tool', toolName: name, toolCallId: 'direct', content: JSON.stringify({ ok: separate, images: [direct] }) },
        { role: 'tool', toolName: name, toolCallId: 'one', content: JSON.stringify({ ok: !separate, images: [file] }) });
    if (separate) {
        const text = currentHistorySummary(state);
        assert.ok(text.includes('"two"') && !text.includes('"one"') && !text.includes('"direct"'));
        assert.ok(!text.includes(file.path) && !text.includes(direct.path), 'Retained receipts still supply their paths');
    }
    state.messages.push({ ...large });
    for (let round = 0; round < 2; round++) {
        const next = await compaction.ensureContextBudget(adapter);
        await store.restoreSession();
        for (const text of [next[0].content, currentHistorySummary(state)]) {
            assert.equal(text.split(file.path).length - 1, 1);
            assert.equal(text.split(direct.path).length - 1, 1);
            assert.ok(text.includes('"two"') && !text.includes('"one"') && !text.includes('"direct"'));
        }
        if (!round) state.messages.push({ ...large });
    }
    for (const keep of [true, false]) {
        const old = currentHistorySummary(rewindUserTurn(state, 0, keep));
        assert.ok(old.includes('"one"') && old.includes('"two"') && old.includes('"direct"'));
        assert.ok(!old.includes(file.path) && !old.includes(direct.path));
    }
});

// Restart and discard only this run's memory/skill receipts; losing earlier turns is irreversible.
for (const keepUser of [false, true]) test('rewind mixed and repeated checkpoints after reopening, keep user: ' + keepUser, async () => {
    const { state, store, compaction } = await harness();
    const current = { role: 'user', content: 'Trace the ferryman.' };
    state.messages = [{ role: 'user', content: 'Earlier place: harbor.' + ' old detail'.repeat(500) }, ...receipt('builtin-card-files', 'old'),
        { role: 'user', content: 'Earlier color: green.' }, current, ...receipt('builtin-live-page', 'new')];
    const sources = [];
    const adapter = { async chat(request) {
        const source = summarySource(request);
        sources.push(source);
        return summaryResult(['harbor', 'green', 'ferryman', 'island-draft'].filter(fact => source.includes(fact)).join(' '));
    } };
    await compaction.ensureContextBudget(adapter);
    await store.restoreSession();
    assert.equal(currentHistorySummary(state), 'harbor green ferryman');
    const earlierUser = state.messages.findIndex(message => message.role === 'user');
    assert.equal(currentHistorySummary(rewindUserTurn(state, earlierUser, false)), 'harbor');
    assert.deepEqual(state.messages.filter(m => m.role === 'tool').map(m => m.toolCallId), ['old', 'new']);
    state.messages.push({ role: 'assistant', content: 'island-draft '.repeat(1800), compactionEpoch: 1 });
    await compaction.ensureContextBudget(adapter);
    // The current request guides the handoff, without leaking into memory restored by a reroll.
    assert.ok(sources.some(source => source.includes(current.content)));
    assert.equal(currentHistorySummary(state), 'harbor green ferryman island-draft');
    assert.equal(state.compactions.length, 2);
    await store.restoreSession();
    Object.assign(state, rewindUserTurn(state, 0, keepUser));
    await store.persistSession();
    await store.restoreSession();
    assert.deepEqual(state.messages.map(m => m.content), keepUser ? [current.content] : []);
    assert.equal(currentHistorySummary(state), 'harbor green');
    assert.deepEqual(state.archivedSkillIds, ['builtin-card-files']);
    assert.ok(!state.compactions.some(isTimelineCompaction));
});
