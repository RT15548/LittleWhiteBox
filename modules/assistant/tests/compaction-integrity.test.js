import assert from 'node:assert/strict';
import test from 'node:test';
import { createModelRequestRetry } from '../app-src/runtime/model-retry.js';
import { createHistoryCompactionController } from '../app-src/runtime/history-compaction.js';
import { buildProviderMessagesFromHistory } from '../../agent-core/runtime/protocol.js';
import { estimateConversationTokens } from '../../agent-core/runtime/context-tokens.js';
import { currentHistorySummary } from '../app-src/state/compaction-history.js';
import { summaryResult, summarySource } from './helpers/summary.js';
import { formatToolResultDisplay, TOOL_NAMES } from '../app-src/tooling.js';
import { createWebResults } from '../../agent-core/runtime/web-results.js';

// Acceptance contracts:
// - Repeated compaction keeps parallel calls and their replies together (broken provider protocol).
// - Empty/failed/cancelled summary chunks keep the unarchived history and memory (lost work).
// - Oversized final requests never reach the provider; complete tool results remain available (paid failures / lost evidence).
const cycle = (id, size = 6000) => {
    const calls = [0, 1].map(n => ({ id: `${id}-${n}`, name: 'Read', arguments: JSON.stringify({ filePath: `local/${id}-${n}.md` }) }));
    return [{ role: 'assistant', content: '', toolCalls: calls,
        providerPayload: { anthropicContent: [{ type: 'thinking', thinking: 'plan', signature: 'signature' },
            ...calls.map(call => ({ type: 'tool_use', id: call.id, name: call.name, input: JSON.parse(call.arguments) }))] } },
    ...calls.map(call => ({ role: 'tool', toolCallId: call.id, toolName: call.name, content: `${id}:` + 'x'.repeat(size / 2) }))];
};

function harness({ messages, summary = '', threshold = 2500, inputLimit = 5000, provider = 'anthropic', model, respond = () => summaryResult('memory'), saveResult,
    format = () => ({}) } = {}) {
    const state = { messages: [{ role: 'user', content: 'Continue the card.' }, ...(messages || Array.from({ length: 5 }, (_, i) => cycle(`c${i}`)).flat())],
        compactions: summary ? [{ summary }] : [], archivedSkillIds: [], contextStats: {} };
    const requests = [], saved = [];
    const providerConfig = { provider, model, maxTokens: 1000 };
    const controller = createHistoryCompactionController({ createRequestRetry: () => createModelRequestRetry({ wait: async () => {} }), state, render() {}, persistSession() { saved.push(structuredClone(state)); return saveResult; }, showToast() {},
        getActiveProviderConfig: () => providerConfig, formatToolResultDisplay: format, buildTextWithAttachmentSummary: text => text,
        compactionThreshold: () => threshold, requestInputLimit: () => inputLimit,
        toProviderMessages: (messages, { historySummary = currentHistorySummary(state) } = {}) => [...(historySummary ? [{ role: 'system', content: historySummary }] : []), ...buildProviderMessagesFromHistory(messages)],
        updateContextStats(messages) { state.contextStats = { usedTokens: estimateConversationTokens({ messages, providerConfig }), budgetTokens: 256000 }; },
    });
    const adapter = { chat: async request => {
        requests.push(request); return respond(request, requests.length);
    } };
    return { state, requests, saved, run: (signal, options) => controller.ensureContextBudget(adapter, signal, options) };
}

test('an archived delegation hands saved paths and unpaid recovery handles to the next model request', async () => {
    const name = TOOL_NAMES.DELEGATE_RUN;
    const paths = ['local/images/first.png', 'local/images/second.png'];
    const receiptId = 'pending-batch-452';
    const result = { status: 'failed', summary: 'No final answer', toolTrace: [],
        images: paths.map((path, i) => ({ path, name: path.split('/').at(-1), kind: 'image', blobId: 'blob-' + i })),
        drawingFailures: [{ error: 'workspace_image_save_failed', receiptId }] };
    const h = harness({ messages: [{ role: 'assistant', toolCalls: [{ id: 'delegate', name, arguments: '{}' }] },
        { role: 'tool', toolCallId: 'delegate', toolName: name, content: JSON.stringify(result) }, ...cycle('big', 15000)],
    format: formatToolResultDisplay });
    const next = await h.run();
    const source = h.requests.map(summarySource).join('\n');
    for (const fact of [...paths, receiptId]) {
        assert.ok(source.includes(fact), 'summary source has ' + fact);
        assert.ok(next[0].content.includes(fact), 'next request has ' + fact + ' even when the summarizer returned only prose');
        assert.ok(currentHistorySummary(h.saved.at(-1)).includes(fact), 'checkpoint restores ' + fact);
    }
    h.state.messages.push(...cycle('more-work', 15000));
    const again = await h.run();
    assert.ok(again[0].content.includes(paths[0]) && again[0].content.includes(receiptId));
    const epoch = h.state.compactions.length;
    h.state.messages.push({ role: 'user', content: 'Unrelated task.', compactionEpoch: epoch }, ...cycle('new-task', 15000));
    await h.run();
    assert.equal(h.state.compactions.at(-1).drawingHandoffs, undefined, 'old batches no longer pinned in a different task');
});

// Lost paid work: an unread mixed batch can disappear before the main model
// sees it. A prose-only summary must not lose the handle for a free save.
test('archiving an unread batch preserves a direct drawing receipt alongside a large read', async () => {
    const draw = TOOL_NAMES.DRAW_IMAGE, read = TOOL_NAMES.READ;
    const failure = { error: 'workspace_image_save_failed', receiptId: 'direct-123', receivedCount: 2 };
    const batch = [
        { role: 'assistant', toolCalls: [{ id: 'draw', name: draw, arguments: '{"prompt":"mountain"}' },
            { id: 'read', name: read, arguments: '{"filePath":"local/card.txt","scope":"local"}' }] },
        { role: 'tool', toolCallId: 'draw', toolName: draw, content: JSON.stringify({ ok: false, ...failure, images: [] }) },
        { role: 'tool', toolCallId: 'read', toolName: read, content: JSON.stringify({ path: 'local/card.txt', content: '文'.repeat(8000) }) },
    ];
    const h = harness({ messages: batch, inputLimit: 12000, format: formatToolResultDisplay });
    const next = await h.run(undefined, { unseenBatchSize: batch.length });
    assert.ok(h.requests.some(request => summarySource(request).includes(failure.receiptId)));
    assert.ok(next[0].content.includes(failure.receiptId));
    assert.deepEqual(h.saved.at(-1).compactions.at(-1).drawingHandoffs, [{ images: [], drawingFailures: [failure] }]);
});

// Losing the document identity can resume an inspection on the wrong page.
test('an archived page inspection gives the summarizer the exact next inspection arguments', async () => {
    const name = TOOL_NAMES.INSPECT_PAGE;
    const args = { action: 'styles', selector: '.card', properties: ['font', '--color'], pseudo: '::before' };
    const next = { ...args, frameId: 'frame-1', documentId: 'original-document', offset: 11999 };
    const result = { ok: true, action: args.action, content: 'x'.repeat(next.offset), nextOffset: next.offset, next };
    const h = harness({ inputLimit: 8000, format: formatToolResultDisplay, messages: [
        { role: 'assistant', toolCalls: [{ id: 'page', name, arguments: JSON.stringify(args) }] },
        { role: 'tool', toolCallId: 'page', toolName: name, content: JSON.stringify(result) },
    ] });
    await h.run(undefined, { unseenBatchSize: 2 });
    assert.ok(h.requests.some(request => summarySource(request).includes(JSON.stringify(next))));
    const last = { ...result, next: null, nextOffset: null };
    assert.equal(formatToolResultDisplay({ toolName: name, content: JSON.stringify(last) }).readNext, undefined);
});

// A long paid fetch must supply the summarizer with an actionable cursor, not just page text.
test('an archived web page still identifies exactly where to resume the same fetch', async () => {
    const pages = createWebResults(() => 'archive-fixture');
    const first = pages.project({ ok: true, results: [{ text: 'x'.repeat(15000) + 'END-OF-SOURCE' }] });
    const { reference, nextOffset } = first.data;
    const h = harness({ inputLimit: 12000, threshold: 2000, format: formatToolResultDisplay,
        messages: [{ role: 'assistant', toolCalls: [{ id: 'fetch', name: TOOL_NAMES.WEB_FETCH, arguments: '{}' }] },
            { role: 'tool', toolName: TOOL_NAMES.WEB_FETCH, toolCallId: 'fetch', content: JSON.stringify(first) }],
        respond(request) {
            const line = summarySource(request).split('\n').find(line => line.includes(reference));
            return summaryResult(line?.slice(line.indexOf('{')) || 'No continuation');
        },
    });
    const next = await h.run();
    const args = JSON.parse(next[0].content);
    assert.deepEqual(args, { reference, offset: nextOffset });
    assert.ok(pages.read(args).data.text.includes('END-OF-SOURCE'));
});

// 丢失证据：压缩模型须收到原始结论与出处之间的对应关系，以及所请求的子页和结构化判断。
test('archived web receipts give the summarizer their complete source evidence', async () => {
    const url = 'https://example.org/report';
    const search = { ok: true, query: 'results', results: [{ url }],
        output: { content: { score: 7 }, grounding: [{ field: 'score', citations: [{ url: url + '/table' }] }] },
        decisions: { accepted: { answer: true } } };
    const fetch = { ok: true, results: [{ url, subpages: [{ url: url + '/appendix', text: 'A supporting passage.' }] }] };
    const messages = [ [TOOL_NAMES.WEB_SEARCH, search], [TOOL_NAMES.WEB_FETCH, fetch] ].flatMap(([name, value]) => [
        { role: 'assistant', toolCalls: [{ id: name, name, arguments: '{}' }] },
        { role: 'tool', toolCallId: name, toolName: name, content: JSON.stringify(value) },
    ]);
    const h = harness({ messages: [...messages, ...cycle('newer', 15000)], format: formatToolResultDisplay });
    await h.run();
    const source = h.requests.map(summarySource).join('\n');
    for (const receipt of [search, fetch]) assert.ok(source.includes(JSON.stringify(receipt)));
});

// A partial DeepSeek tool turn after compaction can reject the very next request.
test('DeepSeek Messages keeps native thinking and its signature with retained calls on disk and in the next request', async () => {
    const recent = cycle('recent', 400);
    const h = harness({ model: 'relay/deepseek-v4-flash', messages: [...cycle('big', 12000), ...recent] });
    const result = await h.run(new AbortController().signal);
    assert.equal(h.saved.length, 1);
    for (const messages of [result, h.saved[0].messages]) {
        assert.deepEqual(messages.find(m => m.role === 'assistant').providerPayload.anthropicContent,
            recent[0].providerPayload.anthropicContent);
    }
});

// Lost evidence / paid rereads: price the complete batch as it will be replayed after compaction.
for (const provider of ['anthropic', 'sillytavern-claude']) test(provider + ' retains both tool receipts when only invalidated thinking exceeds the tail budget', async () => {
    const recent = cycle('c4', 400);
    recent[0].providerPayload.anthropicContent.unshift({ type: 'redacted_thinking', data: 'r'.repeat(6000) });
    recent[0].providerPayload.anthropicContent[1].thinking = 't'.repeat(6000);
    const h = harness({ provider, messages: [...cycle('big', 12000), ...recent] });
    const result = await h.run(new AbortController().signal);
    const calls = result.flatMap(message => (message.tool_calls || []).map(call => call.id));
    const replies = result.filter(message => message.role === 'tool').map(message => message.tool_call_id);
    assert.deepEqual(calls, ['c4-0', 'c4-1']);
    assert.deepEqual(replies, calls);
    assert.equal(h.saved.length, 1);
    assert.deepEqual(result.filter(m => m.role === 'tool').map(m => m.content), recent.slice(1).map(m => m.content));
    assert.deepEqual(result.find(m => m.tool_calls).providerPayload.anthropicContent, recent[0].providerPayload.anthropicContent.slice(2));
    assert.deepEqual(recent[0].providerPayload.anthropicContent.slice(0, 2).map(b => b.type), ['redacted_thinking', 'thinking']);
});

// Lost work / paid failure: the unseen batch must fit the actual replay, including any mandatory thinking.
for (const model of ['claude-sonnet-4-5', 'deepseek-v4-flash']) test(model + ' prices the unread batch as replayed after a checkpoint', async () => {
    const unread = cycle('unread', 9000);
    unread[0].providerPayload.anthropicContent[0].thinking = 't'.repeat(17000);
    const h = harness({ model, messages: [...cycle('old', 12000), ...unread], inputLimit: 8000 });
    const run = () => h.run(undefined, { unseenBatchSize: unread.length });
    if (model === 'deepseek-v4-flash') {
        const next = await run();
        assert.deepEqual(next.map(m => m.role), ['system', 'user']);
        const source = h.requests.map(summarySource).join('');
        for (const result of unread.slice(1)) assert.ok(source.includes(result.content));
        assert.equal(h.saved.length, 1);
        return;
    }
    const next = await run();
    for (const messages of [next, h.saved.at(-1).messages]) {
        assert.deepEqual(messages.filter(m => m.role === 'tool').map(m => m.content), unread.slice(1).map(m => m.content));
        assert.deepEqual(messages.find(m => m.role === 'assistant').providerPayload.anthropicContent,
            unread[0].providerPayload.anthropicContent.slice(1));
    }
});

// A request full of signed thinking still needs a real checkpoint; the next legal request must retain the newest receipts.
test('Claude can compact when all tool batches fit after removing old thinking but the original request cannot be sent', async () => {
    const groups = ['first', 'middle', 'latest'].map(id => cycle(id, 40));
    for (const [call] of groups) call.providerPayload.anthropicContent[0].thinking = 't'.repeat(11000);
    const h = harness({ messages: groups.flat(), inputLimit: 8000 });
    const result = await h.run();
    assert.deepEqual(result.filter(m => m.role === 'tool').map(m => m.tool_call_id), ['middle-0', 'middle-1', 'latest-0', 'latest-1']);
    assert.ok(h.state.compactions.at(-1).before > 8000 && h.state.compactions.at(-1).after <= 8000);
});

for (const failure of ['empty-first', 'empty-later', 'error-later', 'cancel-later', 'text-later', 'truncated-later', 'invalid-later']) {
    test(`summary ${failure} keeps original memory, messages and persisted state`, async () => {
        const abort = new AbortController();
        const h = harness({ summary: 'original memory', respond: (_request, n) => {
            if (n === (failure === 'empty-first' ? 1 : 2)) {
                if (failure === 'error-later') throw new Error('provider unavailable');
                if (failure === 'cancel-later') abort.abort();
                if (failure === 'text-later') return { text: '抱歉，我无法协助处理这段内容。' };
                if (failure === 'truncated-later') return { ...summaryResult('cut off'), truncated: true };
                if (failure === 'invalid-later') return { toolCalls: [{ name: 'submit_summary', arguments: '{"content":"partial' }] };
                return summaryResult('   ');
            }
            return summaryResult('temporary partial summary');
        } });
        const original = structuredClone(h.state);
        await assert.rejects(h.run(abort.signal), failure === 'cancel-later' ? { name: 'AbortError' } : { code: 'assistant_summary_failed' });
        assert.equal(currentHistorySummary(h.state), currentHistorySummary(original));
        assert.deepEqual(h.state.messages, original.messages);
        assert.equal(h.state.compactionPending, false);
        assert.equal(h.saved.length, 0);
    });
}

test('even a latest batch larger than one request is summarized in pieces without replaying it', async () => {
    const h = harness({ messages: cycle('latest', 1000000), threshold: 200000, inputLimit: 210000 });
    const result = await h.run(new AbortController().signal);
    assert.deepEqual(result.map(m => m.role), ['system', 'user']);
    assert.ok(h.requests.length > 1);
    assert.equal(h.saved.length, 1);
});

// Even if the latest batch alone would fit below the trigger, it must not consume the next turn's headroom.
test('a parallel batch above the raw cap is archived whole even below the trigger', async () => {
    const latest = cycle('latest', 0);
    latest[1].content = '甲'.repeat(2000);
    latest[2].content = '乙'.repeat(2000);
    const h = harness({ messages: [...cycle('older'), ...latest], threshold: 5000, inputLimit: 7000 });
    const next = await h.run();
    assert.ok(h.state.compactions.at(-1).after < 5000);
    assert.deepEqual(next.map(m => m.role), ['system', 'user']);
    const sources = h.requests.map(summarySource).join('');
    for (const result of latest.slice(1)) assert.equal(sources.split(result.content[0]).length - 1, result.content.length);
    const count = h.requests.length;
    h.state.messages.push(...cycle('small', 100));
    await h.run();
    assert.equal(h.requests.length, count);
});

// Wrong main usage: invalidate the old input only on commit, never include summary receipts.
test('a checkpoint only replaces the prior context measurement when it commits', async () => {
    for (const ok of [true, false]) {
        const h = harness({ saveResult: { ok, error: 'quota' },
            respond: () => ({ ...summaryResult('memory'), usage: { input_tokens: 300 } }) });
        h.state.modelUsage = { last: { inputTokens: 9000 }, total: { inputTokens: 9000 } };
        if (ok) await h.run();
        else await assert.rejects(h.run(), error => error.compactionReported === true);
        assert.equal(h.saved.at(-1).modelUsage.last, undefined);
        assert.equal(h.state.modelUsage.last?.inputTokens, ok ? undefined : 9000);
        assert.equal(h.state.modelUsage.total.inputTokens, 9000);
    }
});

test('a failed checkpoint write restores tool evidence and the previous summary before reporting the failure', async () => {
    const h = harness({ summary: 'prior summary', saveResult: { ok: false, error: 'quota' } });
    const original = structuredClone(h.state.messages);
    await assert.rejects(h.run(new AbortController().signal), error => error.compactionReported === true);
    assert.equal(currentHistorySummary(h.state), 'prior summary');
    assert.deepEqual(h.state.messages, original);
    assert.equal(h.state.compactionPending, false);
    assert.ok(h.state.compactions.at(-1).error.includes('quota'));
});

test('an oversized pinned user request stops before buying summaries of available history', async () => {
    const h = harness({ messages: cycle('archivable') });
    h.state.messages[0].content = 'u'.repeat(100000);
    const original = structuredClone(h.state.messages);
    await assert.rejects(h.run(new AbortController().signal), { code: 'assistant_context_over_budget' });
    assert.equal(h.requests.length, 0);
    assert.deepEqual(h.state.messages, original);
});

test('a legal pinned input leaves room for the summary by archiving an otherwise fitting recent batch', async () => {
    const h = harness({ messages: [{role: 'assistant', toolCalls: [{id: 'a', name: 'Read', arguments: '{}'}]},
        {role: 'tool', toolCallId: 'a', content: 'x'.repeat(245)}], threshold: 3970, inputLimit: 4000 });
    h.state.messages[0].content = 'p'.repeat(13100);
    const next = await h.run();
    assert.deepEqual(next.map(m => m.role), ['system', 'user']);
    assert.ok(h.state.compactions.at(-1).after <= 4000);
});

for (const inputLimit of [4000, 5000]) test('an unhelpful summary preserves original inputs, input limit ' + inputLimit, async () => {
    const h = harness({ messages: cycle('large', 14000), threshold: 4000, inputLimit,
        respond: request => summaryResult(summarySource(request).includes('END-OF-EVIDENCE') ? 'm'.repeat(15500) : 'partial') });
    h.state.messages.at(-1).content += 'END-OF-EVIDENCE';
    const original = structuredClone(h.state.messages);
    if (inputLimit === 4000) await assert.rejects(h.run(), { code: 'assistant_context_over_budget' });
    else {
        assert.deepEqual((await h.run()).map(m => m.role), original.map(m => m.role));
        const requests = h.requests.length;
        await h.run();
        assert.equal(h.requests.length, requests, 'do not buy the same rejected summary again');
    }
    assert.deepEqual(h.state.messages, original);
    assert.equal(currentHistorySummary(h.state), '');
    assert.ok(h.state.compactions.every(record => !record.summary));
});

test('an oversized running summary stops before sending another chunk and preserves history', async () => {
    const h = harness({ summary: 'original memory', respond: () => summaryResult('large summary '.repeat(2000)) });
    const original = structuredClone(h.state.messages);
    await assert.rejects(h.run(new AbortController().signal), { code: 'assistant_summary_failed' });
    assert.equal(h.requests.length, 1);
    assert.equal(currentHistorySummary(h.state), 'original memory');
    assert.deepEqual(h.state.messages, original);
    assert.equal(h.saved.length, 0);
});

for (const exhaust of [false, true]) test(`summary retries only the failed chunk, preserving earlier work (exhaust=${exhaust})`, async () => {
    const failure = Object.assign(new Error('fixture server failure'), { status: 500 });
    const h = harness({ summary: 'prior memory', respond: (_request, n) => {
        if (n >= 2 && n <= (exhaust ? 5 : 3)) throw failure;
        return summaryResult('updated memory');
    } });
    const original = structuredClone(h.state.messages);
    if (exhaust) {
        await assert.rejects(h.run(), error => error.code === 'assistant_summary_failed' && error.cause === failure);
        assert.equal(h.requests.length, 5);
        assert.deepEqual(h.state.messages, original);
        assert.equal(currentHistorySummary(h.state), 'prior memory');
        assert.equal(h.saved.length, 0);
    } else {
        await h.run();
        assert.equal(h.saved.length, 1);
        assert.equal(currentHistorySummary(h.state), 'updated memory');
    }
    const inputs = h.requests.map(summarySource);
    assert.equal(inputs.filter(input => input === inputs[0]).length, 1);
    assert.equal(inputs.filter(input => input === inputs[1]).length, exhaust ? 4 : 3);
});
