import { normalizeAgentConfig } from '../../agent-core/config.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHistoryCompactionController } from '../app-src/runtime/history-compaction.js';
import { currentHistorySummary, rewindUserTurn } from '../app-src/state/compaction-history.js';
import { projectModelHistory } from '../app-src/state/message-history.js';
import { selectCompactionRange } from '../app-src/runtime/compaction-range.js';
import { buildProviderMessagesFromHistory } from '../../agent-core/runtime/protocol.js';
import { estimateConversationTokens } from '../../agent-core/runtime/context-tokens.js';
import { readResponseCompletion } from '../../agent-core/runtime/response-completion.js';
import { settleAssistantRunFailure } from '../app-src/runtime/run-failure.js';
import { summaryResult, summarySource } from './helpers/summary.js';
import { resolveCompactionProviderConfig } from '../app-src/runtime/compaction-provider.js';
import { createAssistantRuntime } from '../app-src/runtime.js';

// Contracts: preserve the user's instruction and complete newest groups within budget
// (lost work / invalid provider requests); use one visible operation even for chunked summaries.
const message = (role, content) => ({ role, content });
const batch = id => [{ role: 'assistant', toolCalls: [{ id, name: 'Write', arguments: '{}' }] }, { role: 'tool', toolCallId: id, content: 'ok' }];
test('one crossing batch survives intact within the ceiling and the available room', () => {
    const user = message('user', '开始写我的卡');
    const older = message('user', 'Previous');
    const big = batch('large');
    const recent = ['a', 'b', 'c'].flatMap(batch);
    const messages = [older, user, ...big, ...recent];
    // The three recent pairs cost 100. The pinned user is already in the fixed request.
    for (const [cost, capacity, kept] of [[50, 200, true], [51, 200, true], [150, 300, true], [151, 300, false], [50, 149, false]]) {
        const { archived, retained } = selectCompactionRange(messages, [1, 900, cost - 1, 1, 20, 10, 20, 10, 30, 10], 1000, capacity);
        assert.deepEqual(archived, kept ? [older] : [older, ...big]);
        assert.deepEqual(retained, [user, ...(kept ? big : []), ...recent]);
    }
    const latest = selectCompactionRange([older, user, ...big], [1, 900, 1, 799], 1000);
    assert.deepEqual(latest.retained, [user]);
    assert.deepEqual(latest.archived, [older, ...big]);
});

// Losing a complete recent result at a user boundary forces the next step to buy the same evidence again.
test('recent raw evidence crosses the latest user only when newer batches leave room', () => {
    const earlier = message('user', 'Original task'), current = message('user', '开始干活');
    const before = batch('before-user'), after = batch('after-user');
    for (const [newer, cost, keepBefore] of [[[], [], true], [after, [20, 60], true], [after, [20, 61], true], [after, [20, 130], false]]) {
        const { archived, retained, priorCount } = selectCompactionRange(
            [earlier, ...before, current, ...newer], [1000, 10, 60, 500, ...cost], 1000);
        assert.deepEqual(retained, [...(keepBefore ? before : []), current, ...newer]);
        assert.deepEqual(archived, [earlier, ...(keepBefore ? [] : before)]);
        assert.equal(priorCount, archived.length);
    }
});

function harness(respond, options = {}) {
    const state = { messages: [{ ...message('user', 'historical '.repeat(2000)), handoff: 'card handoff fixture' }, ...batch('old-call'), message('assistant', 'previous task finished'),
        message('user', '开始写我的卡'), ...batch('latest')],
        compactions: [{ summary: 'original memory' }], contextStats: {} };
    const requests = [], stages = [];
    let saves = 0;
    const providerConfig = { provider: 'openai-compatible', maxTokens: 200 };
    const controller = createHistoryCompactionController({
        state, render() { stages.push(state.compactionPending); }, persistSession() { saves++; },
        getActiveProviderConfig: () => providerConfig, formatToolResultDisplay: () => ({}),
        buildTextWithAttachmentSummary: text => text,
        compactionThreshold: () => 3000, requestInputLimit: () => 4000,
        toProviderMessages: (messages, { historySummary = currentHistorySummary(state) } = {}) => [message('system', historySummary), ...buildProviderMessagesFromHistory(projectModelHistory(messages))],
        updateContextStats(messages) { state.contextStats = { usedTokens: estimateConversationTokens({ messages, providerConfig }) }; },
        ...options,
    });
    const adapter = { chat: async request => { requests.push(request); return respond(request, requests.length); } };
    return { state, requests, stages, adapter, run: (signal, options) => controller.ensureContextBudget(adapter, signal, options), saves: () => saves };
}

// Pruning unseen results can repeat expensive tools; pinning the whole turn can block a retry.
test('a fitting outstanding parallel batch survives repeated preparation', async () => {
    const h = harness(() => summaryResult('combined'), { requestInputLimit: () => 5200 });
    const user = message('user', 'continue');
    const [oldCall, oldResult] = batch('seen');
    oldResult.content = 'already reviewed '.repeat(400);
    const [call, first] = batch('left');
    const [other, second] = batch('right');
    call.toolCalls.push(...other.toolCalls);
    first.content = 'left '.repeat(500);
    second.content = 'right '.repeat(500);
    const outstanding = [call, first, second];
    h.state.messages = [user, oldCall, oldResult, ...outstanding];
    for (let attempt = 0; attempt < 2; attempt++) {
        const prepared = await h.run(undefined, { unseenBatchSize: outstanding.length });
        assert.deepEqual(prepared.slice(-2).map(m => m.content), [first.content, second.content]);
        assert.deepEqual(h.state.messages, [user, ...outstanding]);
    }
    assert.equal(h.saves(), 1);
});

// The same parallel batch must survive a short handoff, but must not consume the
// next turn's headroom after a long one. Neither decision buys the same evidence twice.
for (const keep of [true, false]) test('the actual summary decides whether to keep all unread results: ' + keep, async () => {
    const h = harness(() => summaryResult('m'.repeat(keep ? 26800 : 40200)), {
        requestInputLimit: preset => preset ? 300000 : 224000, compactionThreshold: () => 204800,
    });
    const user = message('user', 'u'.repeat(40000));
    const [call, left] = batch('left'), [parallel, right] = batch('right');
    call.toolCalls.push(...parallel.toolCalls);
    left.content = 'a'.repeat(112500);
    right.content = 'b'.repeat(112500) + 'END-OF-BATCH';
    const unseen = [call, left, right];
    h.state.messages = [user, message('assistant', 'old'.repeat(163000)), ...unseen];
    const next = await h.run(undefined, { unseenBatchSize: unseen.length });
    assert.deepEqual(h.state.messages, keep ? [user, ...unseen] : [user]);
    assert.ok(estimateConversationTokens({ messages: next }) <= (keep ? 89600 : 56000));
    assert.ok(summarySource(h.requests[0]).includes('END-OF-BATCH'));
    h.state.messages.push(message('assistant', 'OK'), message('user', '继续'));
    await h.run();
    assert.equal(h.requests.length, 1);
    assert.equal(h.saves(), 1);
});

// Lost work / paid retries: a batch larger than the whole request must be covered before it leaves history.
test('oversized unread results are archived intact only when compaction is enabled', async () => {
    for (const disabled of [true, false]) {
        const h = harness(() => summaryResult('saved'), { compactionThreshold: () => disabled ? null : 3000 });
        const user = message('user', 'continue');
        h.state.messages = [user, ...batch('oversized')];
        h.state.messages.at(-1).content = 'large receipt '.repeat(4000) + 'RECEIPT-END';
        let pending = 2;
        const run = () => h.run(undefined, { unseenBatchSize: pending, onUnseenArchived() { pending = 0; } });
        if (disabled) {
            const original = structuredClone(h.state.messages);
            await assert.rejects(run(), { code: 'assistant_context_over_budget' });
            assert.deepEqual(h.state.messages, original);
            assert.equal(h.requests.length, 0);
            assert.equal(h.saves(), 0);
        } else {
            await run();
            assert.ok(h.requests.map(summarySource).join('').includes('RECEIPT-END'));
            assert.deepEqual(h.state.messages, [user]);
            assert.equal(pending, 0);
            await run();
            assert.equal(h.saves(), 1);
        }
    }
});

// Losing a delivered answer among tool arguments drops the basis of later comparisons.
test('completed answers reach the summary once, alongside evidence from the same batch', async () => {
    const h = harness(() => summaryResult('combined'));
    const answer = 'first-topic-conclusion';
    const [request, result] = batch('other');
    result.content = 'parallel-evidence';
    request.toolCalls.push({ id: 'reply', name: 'deliver_response', arguments: JSON.stringify({ body: answer }) });
    h.state.messages = [message('user', 'first topic'), request, result,
        { role: 'tool', toolName: 'deliver_response', toolCallId: 'reply', content: JSON.stringify({ ok: true }) },
        message('user', 'next topic')];
    await h.run(undefined, { manual: true });
    const source = summarySource(h.requests[0]);
    assert.equal(source.split(answer).length, 2);
    assert.ok(source.includes('parallel-evidence'));
    assert.ok(!source.includes('deliver_response'));
});

test('a later receipt updates a chunked handoff once and is still replayed verbatim', async () => {
    const h = harness(request => summaryResult(summarySource(request).includes('check-passed') ? 'verified' : 'pending'));
    const old = batch('investigate'), latest = batch('verify');
    old[1].content = 'needs verification '.repeat(1300);
    latest[1].content = 'check-passed';
    const user = message('user', 'Resolve this finding');
    h.state.messages = [user, ...old, ...latest];
    const next = await h.run();
    const sources = h.requests.map(summarySource);
    assert.ok(sources.length > 1);
    assert.deepEqual(sources.filter(s => s.includes('check-passed')), [sources.at(-1)]);
    assert.ok(sources.at(-1).includes('pending'));
    assert.equal(currentHistorySummary(h.state), 'verified');
    assert.deepEqual(h.state.messages, [user, ...latest]);
    assert.equal(next.at(-1).content, latest[1].content);
});

// Only the archive needs a summary. The main request must still replay the entire recent batch.
test('manual compaction with a smaller preset skips unaffordable background, not the archive', async () => {
    const h = harness(() => summaryResult('prior only'), { requestInputLimit: preset => preset ? 4000 : 32000 });
    h.state.messages[0].content = 'historical '.repeat(300);
    h.state.messages.at(-1).content = 'latest result '.repeat(1200);
    const latest = structuredClone(h.state.messages.slice(4));
    const next = await h.run(undefined, { manual: true });
    assert.equal(h.requests.length, 1);
    assert.ok(summarySource(h.requests[0]).includes('previous task finished'));
    assert.ok(!summarySource(h.requests[0]).includes('latest result'));
    assert.deepEqual(h.state.messages, latest);
    assert.equal(next.at(-1).content, latest.at(-1).content);
    assert.equal(currentHistorySummary(h.state), 'prior only');
    assert.equal(h.saves(), 1);
});

// The background fits alone, but may stop fitting once the archive has been summarized.
for (const fits of [true, false]) test(`auto compaction reuses a paid archive when the merged background fits: ${fits}`, async () => {
    const memory = '字'.repeat(fits ? 100 : 800);
    const h = harness((_, n) => summaryResult(n === 1 ? memory : 'verified'), {
        getActiveProviderConfig: () => ({ provider: 'openai-compatible', maxTokens: 1000 }),
        compactionThreshold: () => 3500, requestInputLimit: preset => preset ? 4000 : 13000,
    });
    const old = batch('old'), latest = batch('latest');
    old[1].content = 'earlier '.repeat(650);
    latest[1].content = 'latest result '.repeat(500);
    const user = message('user', 'verify');
    h.state.messages = [user, ...old, ...latest];
    const next = await h.run();
    const sources = h.requests.map(summarySource);
    assert.equal(sources.length, fits ? 2 : 1);
    assert.ok(sources[0].includes('earlier '));
    assert.ok(!sources[0].includes('latest result'));
    if (fits) assert.ok(sources[1].includes(memory) && sources[1].includes('latest result') && !sources[1].includes('earlier '));
    assert.equal(currentHistorySummary(h.state), fits ? 'verified' : memory);
    assert.deepEqual(h.state.messages, [user, ...latest]);
    assert.equal(next.at(-1).content, latest[1].content);
    assert.equal(h.saves(), 1);
});

// A JSON-heavy archive can fit as text but exceed the native tool-description budget after escaping.
// Keep every source fragment exactly once and resume with the latest paid result, including mid-record splits.
test('escaped records are split to fit the complete summary request without losing evidence', async () => {
    const preset = { provider: 'openai-compatible', maxTokens: 64000 };
    const memory = '既有参考'.repeat(550);
    const limit = 6500;
    const h = harness((request, n) => {
        const tokens = estimateConversationTokens({ messages: [{ role: 'system', content: request.systemPrompt }, ...request.messages],
            tools: request.tools, providerConfig: preset });
        assert.ok(tokens <= limit);
        assert.equal(request.maxTokens, preset.maxTokens);
        assert.ok(summarySource(request).includes(n === 1 ? memory : `paid-${n - 1}`));
        return summaryResult(`${memory} paid-${n}`);
    }, { getActiveProviderConfig: () => preset, requestInputLimit: () => limit });
    const receipt = batch('json');
    const markers = Array.from({ length: 900 }, (_, i) => String.fromCodePoint(0x20000 + i));
    receipt[1].content = markers.map(mark => JSON.stringify([mark, '"', '\\'])).join(',');
    h.state.compactions = [{ summary: memory }];
    h.state.messages = [message('user', 'Review'), ...receipt];
    await h.run();
    const evidence = h.requests.map(summarySource).join('');
    assert.ok(h.requests.length > 1);
    assert.ok(evidence.isWellFormed());
    assert.deepEqual(evidence.match(/[\u{20000}-\u{20383}]/gu), markers);
    assert.equal(currentHistorySummary(h.state), `${memory} paid-${h.requests.length}`);
    assert.equal(h.saves(), 1);
});

// Reserve the actual handoff, not the main model's unrelated output cap. Crossing the user boundary
// while extending the archive must not turn the live update into the pre-turn memory used on reroll.
for (const crossUser of [false, true]) test(`a long handoff can displace another complete batch without rebuying the archive, cross user: ${crossUser}`, async () => {
    const main = { provider: 'openai-compatible', maxTokens: 200 };
    const summary = { ...main, maxTokens: 64000, currentPresetName: 'Independent' };
    const memory = '细'.repeat(1650);
    const h = harness((request, n) => {
        assert.equal(request.maxTokens, summary.maxTokens);
        const source = summarySource(request);
        return summaryResult(memory + (source.includes('CURRENT') || source.includes('live') ? 'live' : 'past') + `-${n}`);
    }, { getActiveProviderConfig: () => main, getCompactionProviderConfig: () => summary,
        createAdapter: () => h.adapter,
        requestInputLimit: config => config ? 32000 : 10000, compactionThreshold: () => crossUser ? 9500 : 9900 });
    const user = message('user', 'CURRENT' + 'p'.repeat(crossUser ? 1250 : 100));
    const earlier = batch('earlier'), newer = batch('newer');
    earlier[1].content = 'a'.repeat(2250);
    newer[1].content = 'b'.repeat(2150);
    const history = message('user', 'ONCE-' + 'z'.repeat(32000));
    h.state.compactions = [];
    h.state.messages = [history, user, ...(crossUser ? [] : [message('assistant', 'work'.repeat(1800))]), ...earlier, ...newer];
    const next = await h.run();
    assert.equal(h.saves(), 1);
    assert.equal(h.state.compactions.length, 1);
    assert.ok(h.state.compactions[0].after <= 10000);
    assert.deepEqual(h.state.messages, crossUser ? [user] : [user, ...newer]);
    assert.equal(next.at(-1).content, crossUser ? user.content : newer[1].content);
    const sources = h.requests.map(summarySource);
    assert.equal(sources.filter(source => source.includes('ONCE-')).length, 1);
    assert.ok(sources.at(-1).includes(earlier[1].content));
    assert.equal(sources.filter(source => source.includes(earlier[1].content)).length, 1);
    assert.ok(currentHistorySummary(h.state).includes('live'));
    assert.ok(currentHistorySummary(rewindUserTurn(h.state, 0, true)).includes('past'));
    h.state.messages.push(message('assistant', 'OK'), message('user', 'Continue.'));
    await h.run();
    assert.equal(h.requests.length, sources.length);
});

// Cost / lost evidence: old memory must not evict a short user instruction that fits the raw tail.
test('an existing summary carried by an older user does not buy another summary of fitting raw history', async () => {
    const h = harness(() => assert.fail('No summary purchase for fitting history'), {
        compactionThreshold: () => 39000, requestInputLimit: () => 247808,
        toProviderMessages: (...args) => runtime.toProviderMessages(...args),
    });
    const runtime = createAssistantRuntime({ state: h.state, SYSTEM_PROMPT: 'Fixture', HISTORY_SUMMARY_PREFIX: 'Memory',
        buildUserContentParts: m => m.content, isImageInputEnabled: () => false });
    const evidence = batch('ledger');
    evidence[1].content = 'r'.repeat(108000);
    h.state.messages = [message('user', '只核对到账金额。'), ...evidence, message('user', '继续')];
    h.state.compactions = [{ summary: 'm'.repeat(25000) }];
    const original = runtime.toProviderMessages(h.state.messages);
    assert.ok(estimateConversationTokens({ messages: original }) > 39000);
    assert.deepEqual(await h.run(), original);
    assert.equal(h.requests.length, 0);
});

// Lost prior work: after removing the pinned user, a remaining tool batch can be archived and recalled.
test('manual compaction after deleting the last user archives the remaining tool exchange exactly once', async () => {
    const h = harness(() => summaryResult('Ledger checked'));
    const evidence = batch('ledger');
    evidence[1].content = 'paid-evidence '.repeat(80);
    h.state.messages = [...evidence, message('user', 'discard this turn')];
    Object.assign(h.state, rewindUserTurn(h.state, 2, false));
    await h.run(undefined, { manual: true });
    assert.ok(h.requests.some(r => summarySource(r).includes('paid-evidence')));
    assert.deepEqual(h.state.messages, []);
    assert.equal(currentHistorySummary(h.state), 'Ledger checked');
    const n = h.requests.length;
    await h.run(undefined, { manual: true });
    assert.equal(h.requests.length, n);
});

// A summary must not report a stopped write as successful, or save a replay-only receipt as real.
test('compaction keeps an unreceived write unconfirmed and preserves genuine receipts', async () => {
    const h = harness(() => summaryResult('memory'));
    const oldBatch = h.state.messages[1];
    oldBatch.toolCalls.push({ id: 'unfinished-write', name: 'Write', arguments: '{}' });
    h.state.messages[2].content = '{"saved":"first-file"}';
    const latest = structuredClone(h.state.messages.slice(4));
    await h.run(new AbortController().signal, { manual: true });
    const source = h.requests.map(summarySource).join('\n');
    assert.ok(source.includes('"saved":"first-file"'));
    assert.ok(source.includes('"status":"unconfirmed"'));
    assert.deepEqual(h.state.messages, latest);
});

test('manual compression takes one logistics snapshot per run; an unavailable logistics API never bills main', async () => {
    let resolutions = 0, chunks = 0;
    const cheap = { provider: 'openai-compatible', model: 'Cheap', maxTokens: 1000, temperature: 0.65,
        reasoning: { mode: 'off' }, sampling: { topP: { enabled: true, value: 0.8 } } };
    const config = normalizeAgentConfig({ currentPresetName: 'main', presets: { main: { model: 'Main' }, cheap }, logisticsPresetName: 'cheap', compactionApi: 'logistics' });
    const id = config.selections.compaction;
    const options = {
        getCompactionProviderConfig() { resolutions++; return resolveCompactionProviderConfig(config); },
        createAdapter(selected) {
            assert.equal(selected.model, 'Cheap');
            assert.deepEqual(selected.sampling, cheap.sampling);
            return { async chat(request) {
                chunks++; config.selections.compaction = '';
                assert.equal(request.temperature, 0.65);
                assert.equal(request.reasoning.mode, 'off');
                return summaryResult('supplied by Cheap');
            } };
        },
    };
    const h = harness(assert.fail, options);
    await h.run(new AbortController().signal, { manual: true });
    assert.ok(chunks > 1);
    assert.equal(resolutions, 1);
    assert.equal(currentHistorySummary(h.state), 'supplied by Cheap');
    for (const name of ['', id]) {
        config.selections.compaction = name;
        const broken = harness(assert.fail, { ...options, createAdapter: () => ({ async chat() { throw new Error('unavailable'); } }) });
        const original = structuredClone(broken.state.messages);
        await assert.rejects(broken.run(new AbortController().signal, { manual: true }), name ? /unavailable/ : Error);
        assert.deepEqual(broken.state.messages, original);
        assert.equal(currentHistorySummary(broken.state), 'original memory');
    }
    assert.equal(resolveCompactionProviderConfig({ ...config, selections: {} }), null);
});

// Manual action contracts (paid requests / lost conversation): below the threshold,
// archive only older turns; no older turn means no request; failure leaves history intact.
test('manual compaction works below threshold and preserves the latest user and complete tool group', async () => {
    const h = harness(request => summaryResult(summarySource(request).includes('saved-current') ? 'current verified' : 'prior only'));
    h.state.messages[0].content = 'earlier '.repeat(100);
    h.state.messages.at(-1).content = 'saved-current';
    const latest = structuredClone(h.state.messages.slice(4));
    await h.run(new AbortController().signal);
    assert.equal(h.requests.length, 0);
    await h.run(new AbortController().signal, { manual: true });
    assert.equal(h.requests.length, 2);
    assert.equal(currentHistorySummary(h.state), 'current verified');
    assert.equal(currentHistorySummary(rewindUserTurn(h.state, 0, true)), 'prior only');
    assert.deepEqual(h.state.messages, latest);
    await h.run(new AbortController().signal, { manual: true });
    assert.equal(h.requests.length, 2);
});

for (const cancel of [false, true]) test(`manual compaction keeps history on ${cancel ? 'cancellation' : 'failure'}`, async () => {
    const abort = new AbortController();
    const h = harness(() => { if (cancel) abort.abort(); throw new Error('fixture failure'); });
    h.state.messages[0].content = 'earlier '.repeat(100);
    const original = structuredClone(h.state.messages);
    await assert.rejects(h.run(abort.signal, { manual: true }));
    assert.deepEqual(h.state.messages, original);
    assert.equal(currentHistorySummary(h.state), 'original memory');
    assert.equal(h.saves(), 0);
});

for (const reason of ['stop', 'tool_calls', undefined]) {
    test(`one checkpoint for all chunks after ${reason || 'missing completion'}; next call continues with original user and tool pair`, async () => {
        const h = harness((_, n) => ({ ...readResponseCompletion('openai', reason), ...summaryResult('merged memory ' + n) }));
        const messages = await h.run(new AbortController().signal);
        const record = h.state.compactions.at(-1);
        assert.ok(record.after < record.before);
        assert.equal(record.summary, 'merged memory ' + h.requests.length);
        assert.deepEqual(h.stages, [true, false]);
        assert.equal(h.saves(), 1);
        assert.ok(h.requests.length > 1);
        assert.ok(summarySource(h.requests[0]).includes('original memory'));
        const sources = h.requests.map(summarySource);
        assert.ok(sources.slice(0, -1).every(source => !source.includes('previous task finished') && !source.includes('开始写我的卡')));
        assert.ok(sources.at(-1).includes('previous task finished'));
        assert.equal(sources.at(-1).split('开始写我的卡').length, 2);
        // The page handoff stored with an archived user message must survive into the summary.
        assert.ok(h.requests.some(request => summarySource(request).includes('card handoff fixture')));
        for (let i = 1; i < h.requests.length; i++) assert.ok(summarySource(h.requests[i]).includes('merged memory ' + i));
        assert.deepEqual(messages.map(m => m.role), ['system', 'assistant', 'tool', 'assistant', 'user', 'assistant', 'tool']);
        assert.equal(messages[2].tool_call_id, 'old-call');
        assert.equal(messages[3].content, 'previous task finished');
        assert.equal(messages[4].content, '开始写我的卡');
        assert.equal(messages[6].tool_call_id, 'latest');
        const count = h.requests.length;
        await h.run(new AbortController().signal);
        assert.equal(h.requests.length, count);
    });
}

test('failure settlement retains completed tool evidence and persists silent interruption', () => {
    const group = [{ role: 'assistant', content: 'reading', toolCalls: [{ id: 'a', name: 'Read', arguments: '{}' }] },
        { role: 'tool', toolCallId: 'a', content: 'observed' }];
    const messages = [{ role: 'user', content: 'earlier' }, { role: 'assistant', content: 'answered' },
        { role: 'user', content: 'current' }, ...structuredClone(group),
        { role: 'assistant', content: 'partial', streaming: true }];
    let saved;
    settleAssistantRunFailure({ messages, notice: '', pushMessage() { assert.fail('No notice requested'); },
        persistSession() { saved = structuredClone(messages); } });
    assert.deepEqual(saved.slice(3, 5), group);
    assert.equal(saved[1].error, undefined);
    assert.equal(saved.at(-1).error, true);
    assert.equal(saved.at(-1).streaming, false);
});
