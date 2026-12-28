import assert from 'node:assert/strict';
import test from 'node:test';
import { createAssistantRuntime } from '../app-src/runtime.js';
import { createAttachmentsManager } from '../app-src/attachments.js';
import { createRequestImageProjection, imageDataUrl } from '../app-src/runtime/request-images.js';
import { TOOL_NAMES, TOOL_DEFINITIONS, formatToolResultDisplay } from '../app-src/tooling.js';
import { SUMMARY_TOOLS } from '../app-src/runtime/summary-request.js';
import { summaryResult, summarySource } from './helpers/summary.js';
import { currentCheckpoint, currentHistorySummary, rewindUserTurn } from '../app-src/state/compaction-history.js';
import { projectTaskPlan } from '../app-src/state/task-plan.js';
import { GoogleAdapter } from '../../agent-core/adapters/google.js';
import { AnthropicAdapter } from '../../agent-core/adapters/anthropic.js';
import { buildNativeMessages } from '../../agent-core/adapters/openai-compatible.js';

// Acceptance: compaction, reloading the saved projection, and reroll agree on
// the exact plan without extra requests or a broken call/result pair (cost / lost work).
for (const retain of [false, true]) test(`a plan ${retain ? 'retained in history' : 'archived'} survives consecutive compactions and rewinds to the prior turn`, async t => {
    t.mock.method(console, 'info', () => {});
    const original = [{ content: '核对旧草稿', status: 'in_progress' }];
    const latest = [{ content: '核对旧草稿', status: 'completed' }, { content: '修改开场白', status: 'in_progress' }];
    const pair = (id, name, args, result) => [
        { role: 'assistant', content: '', toolCalls: [{ id, name, arguments: JSON.stringify(args) }] },
        { role: 'tool', toolCallId: id, toolName: name, content: JSON.stringify(result) },
    ];
    const current = { goal: '完成新开场', status: 'active', criteria: [{ title: '保留原角色名', met: false }], steps: latest };
    const write = (id, steps) => pair(id, TOOL_NAMES.PLAN_WRITE, id === 'new' ? current : { steps }, { ok: true });
    const large = id => pair(id, TOOL_NAMES.READ, { filePath: 'local/data.txt' }, { content: 'input '.repeat(6000) });
    const evidence = pair('kept', TOOL_NAMES.READ, { filePath: 'local/result.txt' }, { content: 'verified fact' });
    const [latestCall, latestReceipt] = write('new', latest);
    const [pairedRead, pairedReceipt] = pair('paired', TOOL_NAMES.READ, {}, { content: 'paired evidence' });
    latestCall.toolCalls.push(...pairedRead.toolCalls);
    const mixed = [latestCall, latestReceipt, pairedReceipt];
    const pinned = { role: 'user', content: '现在继续做开场。' };
    const state = { compactions: [], messages: [
        { role: 'user', content: '请核对草稿。' }, ...write('old', original), pinned,
        ...(retain ? [...large('big'), ...mixed] : [...mixed, ...large('big')]), ...evidence,
    ] };
    const requests = [], sources = [];
    let saved;
    const runtime = createAssistantRuntime({
        state, TOOL_NAMES, TOOL_DEFINITIONS, pendingToolCalls: new Map(), pendingApprovals: new Map(),
        render() {}, persistSession() { saved = structuredClone({ messages: state.messages, compactions: state.compactions }); }, showToast() {},
        buildUserContentParts: m => m.content, buildTextWithAttachmentSummary: text => text,
        normalizeAttachments: () => [], normalizeThoughtBlocks: () => [], normalizeSlashSkillTrigger: () => '',
        describeError: error => error.message, createRequestId: () => 'plan-fixture', formatToolResultDisplay,
        getToolDefinitions: () => TOOL_DEFINITIONS.filter(tool => [TOOL_NAMES.PLAN_WRITE, TOOL_NAMES.READ].includes(tool.function.name)),
        getActiveProviderConfig: () => ({ provider: 'openai-compatible', maxTokens: 1000 }),
        SYSTEM_PROMPT: 'Fixture', HISTORY_SUMMARY_PREFIX: 'Memory',
        MAX_CONTEXT_TOKENS: 15000, SUMMARY_TRIGGER_TOKENS: 5000, REQUEST_TIMEOUT_MS: 1200,
        isAbortError: error => error.name === 'AbortError',
        createAdapter: () => ({ async chat(request) {
            if (request.tools.some(tool => tool.function.name === SUMMARY_TOOLS.submit)) {
                sources.push(summarySource(request));
                return summaryResult('The relevant findings are saved.');
            }
            requests.push(structuredClone(request.messages));
            return { text: '接着完成开场。' };
        } }),
    });
    const run = async () => {
        state.activeRun = { id: 'plan-fixture', controller: new AbortController(), toolRequestIds: new Set() };
        await runtime.runAssistantLoop(state.activeRun);
    };
    await run();
    const first = requests[0];
    const planText = request => request.filter(m => m.role === 'user').map(m => m.content).join('\n');
    assert.equal(planText(first).includes('修改开场白'), !retain);
    assert.equal(first.some(m => m.tool_calls?.some(call => call.id === 'new')), retain);
    assert.equal(first.some(m => m.role === 'tool' && m.tool_call_id === 'new'), retain);
    assert.deepEqual(projectTaskPlan(state.messages, currentCheckpoint(state).plan).steps, latest);
    assert.equal(JSON.stringify(first).match(/修改开场白/g)?.length, 1);
    state.messages.push(...large('another'), ...pair('after', TOOL_NAMES.READ, {}, { content: 'fresh evidence' }));
    await run();
    assert.equal(requests.length, 2);
    assert.equal(state.compactions.length, 2);
    assert.equal(JSON.stringify(requests[1]).match(/修改开场白/g)?.length, 1);
    assert.ok(planText(requests[1]).includes('修改开场白'));
    const toolIndex = requests[1].findIndex(m => m.role === 'tool');
    assert.equal(requests[1][toolIndex - 1].tool_calls[0].id, requests[1][toolIndex].tool_call_id);
    const config = { provider: 'openai-compatible', apiKey: 'fixture', model: 'fixture', maxTokens: 1000 };
    const request = { messages: requests[1], systemPrompt: 'Fixture',
        tools: TOOL_DEFINITIONS.filter(tool => tool.function.name === TOOL_NAMES.READ), maxTokens: config.maxTokens };
    const google = new GoogleAdapter({ ...config, model: 'gemini-3-flash-preview' }).buildChatPayload(request);
    const claude = new AnthropicAdapter({ ...config, model: 'claude-sonnet-4-5' }).buildRequestBody(request);
    const openai = buildNativeMessages(request);
    for (const payload of [google, claude.messages, openai]) {
        assert.equal(JSON.stringify(payload).match(/修改开场白/g)?.length, 1);
    }
    assert.equal(google.createPayload.history.at(-1).parts.at(-1).functionCall.name, TOOL_NAMES.READ);
    assert.equal(google.sendPayload.message[0].functionResponse.name, TOOL_NAMES.READ);
    assert.equal(claude.messages.at(-2).content.at(-1).id, claude.messages.at(-1).content[0].tool_use_id);
    assert.equal(openai.at(-2).tool_calls[0].id, openai.at(-1).tool_call_id);
    assert.ok(sources.every(source => !source.includes('PlanWrite') && !source.includes('修改开场白')));
    assert.ok(sources.some(source => source.includes('paired evidence')));
    Object.assign(state, saved);
    assert.deepEqual(projectTaskPlan(state.messages, currentCheckpoint(state).plan).plan, current);
    Object.assign(state, rewindUserTurn(state, state.messages.findIndex(m => m.role === 'user'), true));
    assert.deepEqual(projectTaskPlan(state.messages, currentCheckpoint(state).plan).steps, original);
    assert.match(planText(runtime.toProviderMessages()), /核对旧草稿/);
    assert.doesNotMatch(planText(runtime.toProviderMessages()), /修改开场白/);
});

test('a reroll after archiving only current-turn work keeps the earlier summary and plan', () => {
    const plan = { steps: [{ content: '核对进度', status: 'in_progress' }] };
    const old = { summary: 'Prior verified facts.', plan };
    const state = {
        messages: [{ role: 'user', content: '继续', compactionEpoch: 1 }],
        compactions: [old, { summary: 'Current work now rewritten.', turnStart: { archivedSkillIds: [] } }],
    };
    const rewound = rewindUserTurn(state, 0, true);
    assert.equal(currentHistorySummary(rewound), old.summary);
    assert.deepEqual(projectTaskPlan(rewound.messages, currentCheckpoint(rewound).plan).steps, plan.steps);
});

// Contract: changing the main reply budget must not buy extra summaries on an independent API (cost).
test('independent compaction uses the selected reply budget for all summary chunks', async () => {
    const batches = [];
    const memory = '保留交接细节。'.repeat(3800) + 'END-OF-HANDOFF';
    for (const mainMax of [8192, 128000]) {
        const main = { provider: 'openai-compatible', model: 'main', maxTokens: mainMax };
        const cheap = { ...main, model: 'cheap', maxTokens: 64000, currentPresetName: 'Economy' };
        const latest = { role: 'user', content: 'latest' };
        const state = { messages: [{ role: 'user', content: 'history '.repeat(97000) + 'END-OF-ARCHIVE' }, latest], compactions: [] };
        const requests = [];
        const runtime = createAssistantRuntime({ state, TOOL_NAMES, TOOL_DEFINITIONS: [],
            SYSTEM_PROMPT: 'Fixture', HISTORY_SUMMARY_PREFIX: 'Memory', MAX_CONTEXT_TOKENS: 256000, SUMMARY_TRIGGER_TOKENS: 200000,
            render() {}, persistSession() {}, showToast() {}, buildUserContentParts: m => m.content, buildTextWithAttachmentSummary: text => text,
            getActiveProviderConfig: () => main, getCompactionProviderConfig: () => cheap,
            createAdapter: () => ({ async chat(request) {
                requests.push({ source: summarySource(request), maxTokens: request.maxTokens });
                return summaryResult(memory);
            } }),
        });
        await runtime.compactConversation({ controller: new AbortController() });
        assert.ok(!requests[0].source.includes('END-OF-ARCHIVE'));
        assert.equal(requests.slice(1).filter(request => request.source.includes('END-OF-ARCHIVE')).length, 1);
        assert.ok(requests.every(request => request.maxTokens === cheap.maxTokens));
        assert.ok(requests.slice(1).every(request => request.source.includes(memory)));
        assert.equal(currentHistorySummary(state), memory);
        assert.ok(runtime.toProviderMessages().some(message => message.content.includes(memory)));
        assert.deepEqual(state.messages, [latest]);
        batches.push(requests);
    }
    assert.deepEqual(batches[1], batches[0], 'The main reply budget must not change paid summary requests');
});

test('manual compaction opens only the selected connection, even when the main connection cannot start', async () => {
    for (const independent of [true, false]) {
        const latest = { role: 'user', content: 'latest turn' };
        const state = { messages: [{ role: 'user', content: 'old history '.repeat(200) }, latest], compactions: [] };
        const main = { provider: 'openai-compatible', model: 'main', maxTokens: 1000 };
        const cheap = { ...main, model: 'cheap', currentPresetName: 'Economy' };
        const opened = [], requests = [];
        const runtime = createAssistantRuntime({ state, TOOL_NAMES, TOOL_DEFINITIONS: [],
            SYSTEM_PROMPT: 'Fixture', HISTORY_SUMMARY_PREFIX: 'Memory', MAX_CONTEXT_TOKENS: 256000, SUMMARY_TRIGGER_TOKENS: 200000,
            render() {}, persistSession() {}, showToast() {}, buildUserContentParts: m => m.content, buildTextWithAttachmentSummary: text => text,
            getActiveProviderConfig: () => main, getCompactionProviderConfig: () => independent ? cheap : null,
            createAdapter(config) {
                opened.push(config.model);
                if (independent && config === main) throw new Error('main credentials unavailable');
                return { async chat() { requests.push(config.model); return summaryResult('short memory'); } };
            },
        });
        const run = () => runtime.compactConversation({ controller: new AbortController() });
        await run();
        await run(); // Only the latest turn remains: no second connection or request.
        const expected = [independent ? 'cheap' : 'main'];
        assert.deepEqual(opened, expected);
        assert.deepEqual(requests, [expected[0], expected[0]], 'Rollback and live handoff use the same selected connection');
        assert.equal(state.compactions[0].summary, 'short memory');
        assert.deepEqual(state.messages, [latest]);
    }
});

// Contract: a single user action writes once, reads, then compacts and answers in the same run.
// Breaking this loses the user's task or re-executes an already committed write.
for (const { sessions, skip, changeImageInput, separate } of [{sessions: false}, {sessions: true}, {sessions: true, skip: true},
    { sessions: true, separate: true },
    { sessions: true, changeImageInput: true }, { sessions: true, skip: true, changeImageInput: true },
    { sessions: true, changeImageInput: 'cycle' }, { sessions: true, changeImageInput: 'retry-cycle' }]) test(
    'write → read → ' + (skip ? 'reject longer summary' : 'compact') + ' → answer, session transport: ' + sessions + ', toggle images: ' + (changeImageInput || false) + ', separate summarizer: ' + !!separate, async t => {
    t.mock.method(console, 'info', () => {});
    const run = { id: 'island', controller: new AbortController(), toolRequestIds: new Set(), workspaceBaseline: [] };
    run.imageProjection = createRequestImageProjection({ encode: async blob => {
        if (changeImageInput === 'retry-cycle') imageInput = false;
        return { url: await imageDataUrl(blob) };
    }, readBlob: async () => assert.fail('No workspace images in this fixture') });
    const user = '开始写我的卡';
    const state = { activeRun: run, messages: [{ role: 'user', content: user }], compactions: [] };
    const image = { kind: 'image', name: 'fixture.png', type: 'image/png', size: 7, dataUrl: 'data:image/png;base64,Zml4dHVyZQ==' };
    const attachments = createAttachmentsManager({ acceptedImageMimeTypes: ['image/png'] });
    const initiallyEnabled = !['cycle', 'retry-cycle'].includes(changeImageInput);
    let imageInput = initiallyEnabled;
    if (changeImageInput) state.messages[0].attachments = [image];
    const files = new Map([['runtime/api.ts', 'API fixture ' + 'r'.repeat(4600)]]);
    const pendingToolCalls = new Map(), operations = [], main = [], stages = new Set();
    let nextId = 0, summaries = 0;
    const call = (name, args) => ({ text: '', toolCalls: [{ id: name, name, arguments: JSON.stringify(args) }] });
    const adapterFor = isSummaryAdapter => ({
        supportsSessionToolLoop: sessions,
        async chat(request) {
            if (request.tools.some(tool => tool.function.name === SUMMARY_TOOLS.submit)) {
                assert.equal(isSummaryAdapter, !!separate, 'A paid summary belongs to the selected connection');
                assert.equal(state.compactionPending, true);
                summaries++;
                assert.equal(JSON.stringify(request).includes(image.dataUrl), false, 'Summaries use attachment names, not image bytes');
                if (changeImageInput && skip) imageInput = false;
                if (['cycle', 'retry-cycle'].includes(changeImageInput)) imageInput = true;
                const source = summarySource(request);
                return summaryResult(skip && source.includes('END-OF-WRITE') ? 'm'.repeat(source.length + 8000) : 'The island definition has been written.');
            }
            assert.equal(isSummaryAdapter, false, 'The real reply still belongs to the main connection');
            main.push(request);
            if (main.length === 1) return call('Write', { filePath: 'local/island.json', content: 'x'.repeat(24000) + 'END-OF-WRITE' });
            if (main.length === 2) {
                assert.equal(summaries, 0, 'the write alone is below the trigger');
                assert.ok(request.toolResponses?.some(r => r.id === 'Write') || request.messages.some(m => m.tool_call_id === 'Write'));
                return call('Read', { filePath: 'runtime/api.ts' });
            }
            assert.equal(main.length, 3);
            request.onStreamProgress({ text: '岛屿卡完成。' });
            return { text: '岛屿卡完成。' };
        },
    });
    const adapter = adapterFor(false);
    const runtime = createAssistantRuntime({
        state, TOOL_NAMES, TOOL_DEFINITIONS, pendingToolCalls, pendingApprovals: new Map(),
        render() { if (state.compactionPending) stages.add('pending'); },
        persistSession() { if (changeImageInput && changeImageInput !== 'retry-cycle' && !skip && state.compactions.length) imageInput = false; }, showToast() {},
        post(type, payload) {
            if (type !== 'xb-assistant:tool-call') return;
            operations.push(payload.name);
            if (payload.name === 'Write') files.set(payload.arguments.filePath, payload.arguments.content);
            const result = { ok: true, content: payload.name === 'Read' ? files.get(payload.arguments.filePath) : 'saved' };
            queueMicrotask(() => pendingToolCalls.get(payload.requestId).resolve(result));
        },
        createRequestId: () => 'island-' + ++nextId, safeJsonParse: JSON.parse, describeError: error => error.message,
        formatToolResultDisplay, buildTextWithAttachmentSummary: attachments.buildTextWithAttachmentSummary,
        buildUserContentParts: changeImageInput ? attachments.buildUserContentParts : m => m.content,
        normalizeAttachments: attachments.normalizeAttachments, normalizeThoughtBlocks: () => [], normalizeSlashSkillTrigger: () => '',
        isImageInputEnabled: () => imageInput,
        getActiveProviderConfig: () => ({ provider: 'openai-compatible', maxTokens: 1000 }),
        getCompactionProviderConfig: () => separate ? { provider: 'openai-compatible', maxTokens: 900, currentPresetName: 'Cheap' } : null,
        getToolDefinitions: () => TOOL_DEFINITIONS.filter(tool => ['Write', 'Read', ...(changeImageInput && imageInput ? ['ReadImage'] : [])].includes(tool.function.name)),
        SYSTEM_PROMPT: 'Fixture', HISTORY_SUMMARY_PREFIX: 'Memory',
        MAX_CONTEXT_TOKENS: 15000, SUMMARY_TRIGGER_TOKENS: changeImageInput && initiallyEnabled ? 10100 : 8500, REQUEST_TIMEOUT_MS: 1200,
        isAbortError: error => error.name === 'AbortError', createAdapter: config => config.currentPresetName === 'Cheap' ? adapterFor(true) : adapter,
    });
    await runtime.runAssistantLoop(run);
    assert.deepEqual(operations, ['Write', 'Read']);
    assert.ok(files.get('local/island.json').endsWith('END-OF-WRITE'));
    assert.ok(summaries > 0 && stages.has('pending'));
    assert.equal(state.compactions.length, 1);
    if (skip) {
        assert.equal(state.compactions[0].skipped, true);
        assert.ok(main[2].messages.some(m => m.tool_calls?.some(c => c.function.arguments.includes('END-OF-WRITE'))));
    } else {
        // The summary opens the retained history (cache-stable position), carried by the pinned user turn.
        const firstUser = main[2].messages.find(m => m.role === 'user');
        const text = m => typeof m.content === 'string' ? m.content : m.content[0].text;
        assert.ok(text(firstUser).includes(state.compactions[0].summary));
        assert.ok(text(firstUser).endsWith(user));
        assert.equal(main[2].messages.filter(m => m.role === 'system').every(m => !m.content.includes(state.compactions[0].summary)), true);
        assert.equal(main[2].messages.at(-1).tool_call_id, 'Read');
    }
    assert.equal(main[2].toolResponses, undefined, 'Do not continue the stale provider session');
    assert.deepEqual(state.messages.filter(m => m.role === 'user').map(m => m.content), [user]);
    assert.equal(state.messages.at(-1).content, '岛屿卡完成。');
    if (changeImageInput) {
        assert.equal(imageInput, false);
        assert.equal(JSON.stringify(main[0]).includes(image.dataUrl), initiallyEnabled, 'Initial request follows its own image setting');
        for (const request of main.slice(2)) {
            assert.equal(JSON.stringify(request).includes(image.dataUrl), false, 'Rebuilt requests cannot leak the old image projection');
            assert.equal(request.tools.some(tool => tool.function.name === 'ReadImage'), false);
        }
        const projectedUser = main[2].messages.find(message => message.role === 'user');
        assert.ok(projectedUser.content.some(part => part.text?.includes(image.name)));
        assert.deepEqual(state.messages.find(message => message.role === 'user').attachments, [image]);
    }
    assert.equal(state.messages.at(-1).compactionEpoch, 1);
});
