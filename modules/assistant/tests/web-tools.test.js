import test from 'node:test';
import assert from 'node:assert/strict';
import { createAssistantRuntime } from '../app-src/runtime.js';
import { commitUserTurn } from '../app-src/context/handoff.js';
import { TOOL_NAMES, getAssistantToolDefinitions, formatToolResultDisplay } from '../app-src/tooling.js';
import { toolOutcome } from '../app-src/ui/tool-activity.js';
import { TOOL_RESULT_PAGE_CHARS } from '../../agent-core/runtime/tool-result-pages.js';
import { estimateConversationTokens } from '../../agent-core/runtime/context-tokens.js';
import { WEB_RESPONSE_BYTES } from '../../agent-core/web/http.js';

// 验收：主助手和委托助手使用各自配置获得同一搜索/读取契约，未配置时不暴露；代价：协议错误、错误计费。
// 验收：正文、来源及部分失败证据完整进入下一轮与会话，失败不冒充成功；代价：证据丢失和错误结论。
// 验收：取消停止当前请求且不发下一请求，错误不泄露 Key、不自动重试；代价：泄露凭据、重复计费。
const urls = ['https://example.com/guide', 'https://example.org/reference'];
const text = 'Evidence from the requested page.';
const settings = (provider, key = 'fixture-secret') => ({ provider: 'openai-compatible', model: 'fixture',
    webProvider: provider, [`${provider}ApiKey`]: key });
const call = (name, args) => ({ text: '', toolCalls: [{ id: name, name, arguments: JSON.stringify(args) }] });
const done = { text: 'Verified.', toolCalls: [] };

function runtimeHarness(t, { config = settings('tavily'), delegateConfig = settings('exa'), steps, delegateSteps = [], session = false }) {
    t.mock.method(console, 'info', () => {});
    const run = { id: 'web-test', controller: new AbortController(), toolRequestIds: new Set(), workspaceBaseline: [] };
    const state = { activeRun: run, messages: [{ role: 'user', content: 'Read the public reference.' }], archivedTurnCount: 0,
    };
    const requests = [], saved = [];
    let requestId = 0;
    const queues = { main: [...steps], delegate: [...delegateSteps] };
    const runtime = createAssistantRuntime({
        state, TOOL_NAMES, pendingToolCalls: new Map(), pendingApprovals: new Map(),
        render() {}, persistSession() { saved.push(JSON.parse(JSON.stringify(state.messages))); return { ok: true }; },
        createRequestId: () => `request-${++requestId}`, safeJsonParse: JSON.parse, describeError: error => error.message,
        formatToolResultDisplay, normalizeAttachments: () => [], normalizeThoughtBlocks: () => [],
        buildUserContentParts: message => message.content,
        getActiveProviderConfig: () => config, getDelegateProviderConfig: () => delegateConfig,
        getToolDefinitions: ({ providerConfig, role, skillIds }) => getAssistantToolDefinitions({ providerConfig: providerConfig ?? (role === 'delegate' ? delegateConfig : config), role, skillIds }),
        SYSTEM_PROMPT: '', MAX_CONTEXT_TOKENS: 100000, SUMMARY_TRIGGER_TOKENS: 90000,
        REQUEST_TIMEOUT_MS: 1000,
        isAbortError: error => error.name === 'AbortError' || error.message === 'assistant_aborted',
        createAdapter: providerConfig => {
            const role = providerConfig === delegateConfig ? 'delegate' : 'main';
            return { supportsSessionToolLoop: session, async chat(task) {
                requests.push({ role, provider: providerConfig.provider, tools: task.tools, messages: structuredClone(task.messages || []), toolResponses: structuredClone(task.toolResponses || []) });
                assert.ok(queues[role].length, 'Unexpected model retry');
                const step = queues[role].shift();
                return typeof step === 'function' ? step(task) : step;
            } };
        },
        post() { assert.fail('Web tools must not dispatch to the workspace host'); },
    });
    return { run, state, requests, saved, runtime, queues, start: () => runtime.runAssistantLoop(run),
        selectMain: next => { config = next; }, selectDelegate: next => { delegateConfig = next; } };
}

// Switching presets must not mix protocols or spend the next preset's search credit on an in-flight job.
test('a delegate keeps its request tools and search provider until the next delegation', async t => {
    const claude = { ...settings('exa'), provider: 'anthropic' }, openai = settings('tavily');
    for (const [initial, next] of [[openai, claude], [claude, openai]]) await t.test(initial.provider, async t => {
        const searches = [];
        t.mock.method(globalThis, 'fetch', async url => {
            searches.push(new URL(url).hostname);
            return Response.json({ results: [{ title: 'Guide', url: urls[0], content: text, highlights: [text] }] });
        });
        const search = call(TOOL_NAMES.WEB_SEARCH, { query: 'reference' });
        const delegate = call(TOOL_NAMES.DELEGATE_RUN, { task: 'Find the reference' });
        const h = runtimeHarness(t, { delegateConfig: initial, steps: [delegate, delegate, done],
            delegateSteps: [() => { h.selectDelegate(next); return search; }, done, search, done] });
        await h.start();
        const requests = h.requests.filter(r => r.role === 'delegate');
        assert.deepEqual(requests.map(r => r.provider), [initial.provider, initial.provider, next.provider, next.provider]);
        for (const { provider, tools } of requests) {
            assert.deepEqual(tools.filter(tool => tool.eager_input_streaming).map(tool => tool.function.name),
                provider === 'anthropic' ? [TOOL_NAMES.WRITE, TOOL_NAMES.APPLY_PATCH] : []);
        }
        assert.deepEqual(searches, [initial, next].map(config => config.webProvider === 'exa' ? 'api.exa.ai' : 'api.tavily.com'));
    });
});

// A thought-only search completion stays visible, while a follow-up replays the paid
// search exactly once with no empty assistant turn and no local notice in the next request.
test('a thought-only final-answer reminder keeps the transcript separate from the next request', async t => {
    let searches = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        searches++;
        return Response.json({ results: [{ title: 'Guide', url: urls[0], content: 'Evidence' }] });
    });
    const first = { label: 'A', text: 'before reminder' }, second = { label: 'B', text: 'after reminder' };
    const h = runtimeHarness(t, { steps: [
        call(TOOL_NAMES.WEB_SEARCH, { query: 'reference' }),
        task => { task.onStreamProgress({ thoughts: [first] }); return { text: '', toolCalls: [] }; },
        { text: '', thoughts: [second], toolCalls: [] }, done,
    ] });
    await h.start();
    assert.deepEqual(h.state.messages.flatMap(m => m.thoughts || []), [first, second]);
    assert.equal(h.state.messages.at(-1).role, 'notice');
    const historyWithNotice = h.runtime.toProviderMessages(h.state.messages);
    await commitUserTurn({ state: h.state, pushMessage: h.runtime.pushMessage, content: 'Follow up', attachments: [] });
    assert.equal(h.state.messages.some(message => message.role === 'notice'), false);
    assert.deepEqual(h.runtime.toProviderMessages(h.state.messages).slice(0, -1), historyWithNotice);
    await h.start();
    const replay = h.requests.at(-1).messages;
    assert.deepEqual(replay.map(m => m.role), ['system', 'user', 'assistant', 'tool', 'user']);
    assert.equal(replay[2].tool_calls[0].id, replay[3].tool_call_id);
    assert.equal(JSON.parse(replay[3].content).ok, true);
    assert.equal(searches, 1);
});

test('only the configured channel exposes its native retrieval parameters', () => {
    for (const provider of ['tavily', 'exa']) {
            for (const configured of [true, false]) {
                const providerConfig = { ...settings(provider, configured ? 'fixture-only' : ''),
                    [`${provider === 'tavily' ? 'exa' : 'tavily'}ApiKey`]: 'other-channel-only' };
                const tools = getAssistantToolDefinitions({ providerConfig });
                const search = tools.find(tool => tool.function.name === TOOL_NAMES.WEB_SEARCH)?.function.parameters.properties;
                const fetch = tools.find(tool => tool.function.name === TOOL_NAMES.WEB_FETCH)?.function.parameters.properties;
                assert.equal(Boolean(search), configured);
                assert.equal(Boolean(fetch), configured);
                if (configured) {
                    assert.equal('include_images' in search, provider === 'tavily');
                    assert.equal('contents' in search, provider === 'exa');
                    assert.equal('subpages' in fetch, provider === 'exa');
                }
                assert.equal(tools.some(tool => tool.function.name === TOOL_NAMES.RUN_JAVASCRIPT_API), true);
                assert.equal(tools.some(tool => tool.function.name === TOOL_NAMES.WRITE), true);
            }
    }
});

for (const provider of ['tavily', 'exa']) {
    // 付费契约：模型选择的选项原样送达，省略不代填，搜索与取图只访问当次渠道的检索端点。
    test(`${provider}: native options, image-only pages and channel selection survive the paid round trip`, async t => {
        const exa = provider === 'exa', image = 'https://example.org/alpine.png', sites = ['example.org'];
        const many = Array.from({ length: 5 }, (_, i) => `https://example.org/photo-${i}`);
        const terms = { query: 'alpine' }, filters = exa
            ? { numResults: 3, type: 'auto', includeDomains: sites, contents: { extras: { richImageLinks: 1 } } }
            : { max_results: 3, search_depth: 'basic', chunks_per_source: 2, include_domains: sites, include_images: true, include_image_descriptions: true };
        const fetchArgs = exa ? { urls: many, extras: { imageLinks: 1 } } : { urls: many, include_images: true };
        const requests = [], expected = [terms, { ...terms, ...filters }, { ...terms, [exa ? 'numResults' : 'max_results']: 12 }, fetchArgs];
        t.mock.method(globalThis, 'fetch', async (url, request) => {
            const { api_key, ...body } = JSON.parse(request.body);
            const i = requests.push(url) - 1;
            assert.equal(url, `https://api.${exa ? 'exa.ai' : 'tavily.com'}/${i < 3 ? 'search' : exa ? 'contents' : 'extract'}`);
            assert.deepEqual(body, expected[i]);
            assert.equal(api_key ?? request.headers['x-api-key'] ?? request.headers.Authorization, !exa && i === 3 ? 'Bearer initial-key' : 'initial-key');
            if (i < 3) return Response.json(exa
                ? { results: [{ url: many[0], extras: { richImageLinks: [{ url: image, alt: 'Alps' }] } }],
                    output: { content: 'Alps', grounding: [{ citations: [{ url: many[0] }] }] } }
                : { images: [{ url: image, description: 'Alps' }], answer: 'Alps', results: [{ url: many[0], images: [image] }] });
            return Response.json({ results: many.map(url => exa ? { url, extras: { imageLinks: [image] } } : { url, images: [image] }),
                statuses: many.map(id => ({ id, status: 'success' })) });
        });
        const search = args => call(TOOL_NAMES.WEB_SEARCH, args);
        const h = runtimeHarness(t, { config: settings(provider, 'initial-key'), steps: [
            () => { h.selectMain(settings(exa ? 'tavily' : 'exa', 'other-key')); return search(terms); },
            () => search(expected[1]),
            task => { const r = latestToolResult(task);
                assert.equal(exa ? r.results[0].extras.richImageLinks[0].url : r.images[0].url, image);
                assert.equal(exa ? r.output.grounding[0].citations[0].url : r.answer, exa ? many[0] : 'Alps');
                return search(expected[2]); },
            call(TOOL_NAMES.WEB_FETCH, fetchArgs),
            task => { const r = latestToolResult(task);
                assert.equal(r.ok, true); assert.equal(r.results.length, many.length);
                assert.equal((exa ? r.results[4].extras.imageLinks : r.results[4].images)[0], image);
                return done; },
        ] });
        await h.start();
        assert.equal(requests.length, expected.length);
        assert.equal(JSON.stringify(h.state.messages).includes('initial-key'), false);
    });

    test(`${provider}: other-channel, routing, and independent research arguments never spend a credit`, async t => {
        let paidCalls = 0;
        t.mock.method(globalThis, 'fetch', () => { paidCalls++; return Response.json({ results: [] }); });
        const deepSearch = provider === 'exa' ? [{ type: 'deep' }, { type: 'deep-lite' }, { type: 'deep-reasoning' }, { additionalQueries: ['mountains'] }] : [];
        for (const extra of [{ [provider === 'exa' ? 'include_images' : 'numResults']: 1 }, { endpoint: '/research' }, { effort: 'auto' }, { api_key: 'override' }, ...deepSearch]) {
            const h = runtimeHarness(t, { config: settings(provider), steps: [call(TOOL_NAMES.WEB_SEARCH, { query: 'alpine', ...extra }), done] });
            await h.start();
            assert.equal(JSON.parse(h.state.messages.find(m => m.role === 'tool').content).error, 'invalid_tool_input');
        }
        assert.equal(paidCalls, 0);
    });

    for (const role of ['main', 'delegate']) {
        test(`${role}: ${provider} search then fetch delivers complete sources to the next model round`, async t => {
            const config = settings(provider, `${role}-fixture-secret`), network = [];
            t.mock.method(globalThis, 'fetch', async (url, options) => {
                network.push(url);
                const body = JSON.parse(options.body);
                if (url.endsWith('/search')) {
                    assert.equal(body.query, 'reference');
                    if (provider === 'tavily') assert.equal(body.api_key, config.tavilyApiKey);
                    else assert.equal(options.headers['x-api-key'], config.exaApiKey);
                    return Response.json({ results: [{ title: 'Guide', url: urls[0], content: 'Excerpt', highlights: ['Excerpt'] }] });
                }
                assert.deepEqual(body.urls, [urls[0]]);
                if (provider === 'tavily') assert.equal(options.headers.Authorization, `Bearer ${config.tavilyApiKey}`);
                else assert.equal(options.headers['x-api-key'], config.exaApiKey);
                return Response.json({ results: [{ url: urls[0], title: 'Guide', [provider === 'exa' ? 'text' : 'raw_content']: text }],
                    statuses: [{ id: urls[0], status: 'success' }] });
            });
            const steps = [call(TOOL_NAMES.WEB_SEARCH, { query: 'reference' }), call(TOOL_NAMES.WEB_FETCH, { urls: [urls[0]] }), done];
            const harness = runtimeHarness(t, role === 'main' ? { config, steps } : {
                config: settings('tavily', 'main-only'), delegateConfig: config,
                steps: [call(TOOL_NAMES.DELEGATE_RUN, { task: 'Read the reference' }), done], delegateSteps: steps,
            });
            await harness.start();
            const request = harness.requests.filter(item => item.role === role).at(-1);
            assert.ok(request.tools.some(tool => tool.function.name === TOOL_NAMES.WEB_FETCH));
            const receipt = request.messages.find(message => message.role === 'tool' && message.tool_call_id === TOOL_NAMES.WEB_FETCH);
            const result = JSON.parse(receipt.content);
            assert.deepEqual(result.results, [{ url: urls[0], title: 'Guide', text }]);
            assert.equal(result.ok, true);
            assert.equal(result.provider, provider);
            assert.equal(network.length, 2);
            assert.ok(harness.saved.length);
            if (role === 'main') assert.ok(harness.saved.at(-1).some(message => message.content === receipt.content));
            else assert.equal(JSON.parse(harness.state.messages.find(message => message.role === 'tool').content).ok, true);
        });
    }

    test(`${provider}: partial and total extraction failure retain evidence without retry or false success`, async t => {
        for (const partial of [true, false]) {
            let calls = 0;
            t.mock.method(globalThis, 'fetch', async () => {
                calls++;
                const failed = partial ? urls.slice(1) : urls;
                return Response.json({
                    results: partial ? [{ url: urls[0], title: 'Guide', raw_content: text, text }] : [],
                    failed_results: failed.map(url => ({ url, error: 'not found' })),
                    statuses: [...(partial ? [{ id: urls[0], status: 'success' }] : []),
                        ...failed.map(url => ({ id: url, status: 'error', error: { tag: 'not_found', httpStatusCode: 404 } }))],
                });
            });
            const harness = runtimeHarness(t, { config: settings(provider), steps: [call(TOOL_NAMES.WEB_FETCH, { urls }), done] });
            await harness.start();
            const message = harness.state.messages.find(item => item.role === 'tool');
            const result = JSON.parse(message.content);
            assert.equal(result.ok, false);
            assert.equal(result.error, 'web_extract_failed');
            assert.deepEqual(result.failedUrls, partial ? urls.slice(1) : urls);
            assert.equal(result.results.length, partial ? 1 : 0);
            assert.equal(toolOutcome(result, TOOL_NAMES.WEB_FETCH).status, partial ? 'partial' : 'failed');
            const display = formatToolResultDisplay(message);
            if (partial) {
                assert.ok(display.details.includes(text));
                assert.ok(display.details.includes(urls[0]));
            }
            assert.ok(display.details.includes(urls[1]));
            assert.ok(display.details.includes(result.failures[0].code));
            assert.equal(calls, 1);
        }
    });
}

test('provider failure preserves diagnostics, redacts credentials and does not retry', async t => {
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => { calls++; return new Response('denied fixture-secret', { status: 401 }); });
    const harness = runtimeHarness(t, { steps: [call(TOOL_NAMES.WEB_FETCH, { urls }), done] });
    await harness.start();
    const message = harness.state.messages.find(item => item.role === 'tool');
    const result = JSON.parse(message.content);
    assert.equal(result.httpStatus, 401);
    assert.equal(result.error, 'web_http_failed');
    assert.equal(JSON.stringify(harness.state.messages).includes('fixture-secret'), false);
    assert.equal(toolOutcome(result, TOOL_NAMES.WEB_FETCH).status, 'failed');
    assert.equal(calls, 1);
});

// 付费契约：lite 不支持的参数必须在请求前报告；普通模式找图、lite 取摘录应各自只请求一次。
test('Exa rejects incompatible lite options locally and sends only the selected valid searches', async t => {
    const network = [];
    t.mock.method(globalThis, 'fetch', async (_url, request) => {
        network.push(JSON.parse(request.body)); return Response.json({ results: [] });
    });
    const search = args => call(TOOL_NAMES.WEB_SEARCH, { query: 'mountains', ...args });
    for (const [args, fields] of [
        [{ contents: { extras: { richImageLinks: 3 } } }, ['contents.extras']],
        [{ outputSchema: { type: 'text' }, contents: { maxAgeHours: 0 } }, ['outputSchema', 'contents.maxAgeHours']],
    ]) {
        const h = runtimeHarness(t, { config: settings('exa'), steps: [search({ type: 'lite', ...args }), done] });
        await h.start();
        const result = latestToolResult(h.requests.at(-1));
        assert.equal(result.executed, false);
        assert.deepEqual(result.fields, fields);
    }
    assert.equal(network.length, 0);
    const valid = [{ type: 'lite', contents: { highlights: true } }, { type: 'auto', contents: { extras: { richImageLinks: 3 } } }];
    await runtimeHarness(t, { config: settings('exa'), steps: [...valid.map(search), done] }).start();
    assert.deepEqual(network, valid.map(args => ({ query: 'mountains', ...args })));
});

// 证据契约：同一批中缺正文的页面不能冒充成功；仍保留其图片和其他已读页面，不重新购买。
for (const provider of ['exa', 'tavily']) test(provider + ': a missing requested body preserves other evidence without claiming a successful read', async t => {
    const exa = provider === 'exa', image = 'https://example.org/mountain.jpg', key = exa ? 'text' : 'raw_content';
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        calls++;
        return Response.json({ results: [{ url: urls[0], [key]: '  ', ...(exa ? { extras: { imageLinks: [image] } } : { images: [image] }) },
            { url: urls[1], [key]: text }], statuses: urls.map(id => ({ id, status: 'success' })) });
    });
    for (const args of [exa ? { text: true } : {}, exa ? { text: {}, extras: { imageLinks: 1 } } : { format: 'text', include_images: true }]) {
        const h = runtimeHarness(t, { config: settings(provider), steps: [call(TOOL_NAMES.WEB_FETCH, { urls, ...args }), done] });
        await h.start();
        const result = latestToolResult(h.requests.at(-1));
        assert.equal(toolOutcome(result, TOOL_NAMES.WEB_FETCH).status, 'partial');
        assert.deepEqual(result.results.map(page => page.url), [urls[1]]);
        assert.deepEqual(result.failedUrls, [urls[0]]);
        assert.equal(result.failures[0].code, 'web_empty_text');
        const available = result.failures[0].available;
        assert.deepEqual(exa ? available.extras.imageLinks : available.images, [image]);
    }
    assert.equal(calls, 2);
});

// 付费契约：超出传输上限只能返回一次失败，不能留下假分页或自动发送第二次请求。
test('an oversized paid response produces no evidence or continuation and is not retried', async t => {
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        calls++;
        return Response.json({ results: [{ url: urls[0], text: 'a'.repeat(WEB_RESPONSE_BYTES) }] });
    });
    const h = runtimeHarness(t, { config: settings('exa'), steps: [call(TOOL_NAMES.WEB_FETCH, { urls: [urls[0]], text: true }), done] });
    await h.start();
    const result = latestToolResult(h.requests.at(-1));
    assert.equal(result.error, 'web_response_too_large');
    assert.equal(result.responseLimitBytes, WEB_RESPONSE_BYTES);
    assert.equal(result.results, undefined);
    assert.equal(result.data, undefined);
    assert.equal(calls, 1);
});

test('unconfigured channels and invalid page targets cannot send a request', async t => {
    t.mock.method(globalThis, 'fetch', () => assert.fail('Rejected web call reached the network'));
    for (const [config, targets, expected] of [
        [settings('tavily', ''), urls, 'web_search_not_configured'],
        [settings('exa', ''), urls, 'web_search_not_configured'],
        [settings('tavily'), ['http://127.0.0.1/private'], 'web_url_invalid'],
        [settings('exa'), ['https://user:password@example.com/'], 'web_url_invalid'],
        [settings('tavily'), [], 'invalid_tool_input'],
    ]) {
        const harness = runtimeHarness(t, { config, steps: [call(TOOL_NAMES.WEB_FETCH, { urls: targets }), done] });
        await harness.start();
        const result = JSON.parse(harness.state.messages.find(message => message.role === 'tool').content);
        assert.equal(result.error, expected);
        assert.equal(result.ok, false);
        if (!targets.length) assert.ok(result.issues.some(issue => issue.path === 'urls' && issue.expected.minItems === 1));
    }
});

for (const name of [TOOL_NAMES.WEB_SEARCH, TOOL_NAMES.WEB_FETCH]) {
    test(`cancelling ${name} aborts the single request and leaves subsequent calls unexecuted`, async t => {
        let started, calls = 0, requestSignal;
        const ready = new Promise(resolve => { started = resolve; });
        t.mock.method(globalThis, 'fetch', (_url, { signal }) => {
            calls++;
            requestSignal = signal;
            started();
            return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true }));
        });
        const step = call(name, name === TOOL_NAMES.WEB_SEARCH ? { query: 'reference' } : { urls });
        step.toolCalls.push({ ...step.toolCalls[0], id: 'second' });
        const harness = runtimeHarness(t, { steps: [step] });
        const pending = harness.start();
        await ready;
        const [first, second] = harness.state.messages.at(-1).toolCalls;
        harness.runtime.cancelActiveRun();
        await assert.rejects(pending, { name: 'AbortError' });
        assert.equal(requestSignal.aborted, true);
        assert.equal(harness.runtime.getToolActivity(first), 'stopped');
        assert.equal(harness.runtime.getToolActivity(second), 'not-executed');
        assert.equal(harness.state.messages.some(message => message.role === 'tool'), false);
        assert.equal(calls, 1);
    });
}

// 验收：长网页只分批进入模型和会话，续读不得重新联网；代价：上下文超限、重复计费。
// 验收：结果引用只在所属主运行或委托内有效，跨运行和委托不能串读；代价：证据串用。
function latestToolResult(task) {
    return task.toolResponses?.at(-1)?.response
        ?? JSON.parse(task.messages.filter(message => message.role === 'tool').at(-1).content);
}

for (const role of ['main', 'delegate']) {
    for (const session of [false, true]) {
        test(`${role}: large web evidence stays paged in ${session ? 'session' : 'replay'} tool loops without a paid reread`, async t => {
            const provider = session ? 'exa' : 'tavily';
            const body = 'Public reference: alpha beta gamma delta epsilon 12345.\n'.repeat(26000) + 'END_OF_REFERENCE';
            let network = 0, reference;
            t.mock.method(globalThis, 'fetch', async () => {
                network++;
                return Response.json({ results: [{ url: urls[0], title: 'Guide', [session ? 'text' : 'raw_content']: body }],
                    statuses: [{ id: urls[0], status: 'success' }] });
            });
            const steps = [call(TOOL_NAMES.WEB_FETCH, { urls: [urls[0]] }), task => {
                const receipt = latestToolResult(task);
                assert.equal(receipt.ok, true);
                assert.ok(receipt.data.totalChars > 1_000_000);
                assert.ok(receipt.data.text.length <= TOOL_RESULT_PAGE_CHARS);
                assert.ok(receipt.data.nextOffset > 0);
                assert.equal(receipt.data.text.includes('END_OF_REFERENCE'), false);
                reference = receipt.data.reference;
                return call(TOOL_NAMES.TOOL_RESULT_READ, { reference, offset: receipt.data.totalChars - 100 });
            }, task => {
                const receipt = latestToolResult(task);
                assert.equal(receipt.data.reference, reference);
                assert.equal(receipt.data.nextOffset, null);
                assert.ok(receipt.data.text.includes('END_OF_REFERENCE'));
                return done;
            }];
            const config = settings(provider);
            const harness = runtimeHarness(t, role === 'main' ? { config, steps, session } : {
                delegateConfig: config, session, steps: [call(TOOL_NAMES.DELEGATE_RUN, { task: 'Read the reference' }), done], delegateSteps: steps,
            });
            await harness.start();
            assert.equal(network, 1);
            for (const request of harness.requests) {
                const messages = [...request.messages, ...request.toolResponses.map(item => ({ role: 'tool', content: JSON.stringify(item.response) }))];
                assert.ok(estimateConversationTokens({ messages, tools: request.tools, providerConfig: config }) < 30000);
            }
            assert.ok(JSON.stringify(harness.saved).length < body.length);
            if (role === 'main') {
                harness.state.messages.push({ role: 'user', content: 'Continue the old result.' });
                harness.queues.main.push(call(TOOL_NAMES.TOOL_RESULT_READ, { reference }), task => {
                    assert.equal(latestToolResult(task).error, 'tool_result_expired');
                    return done;
                });
                await harness.start();
                assert.equal(network, 1);
            }
        });
    }
}

test('main and successive delegates own distinct result references while the main result remains readable', async t => {
    const body = 'Reference facts. '.repeat(3000);
    let network = 0, mainReference, delegateReference;
    t.mock.method(globalThis, 'fetch', async () => {
        network++;
        return Response.json({ results: [{ url: urls[0], raw_content: body, text: body }], statuses: [{ id: urls[0], status: 'success' }] });
    });
    const delegate = call(TOOL_NAMES.DELEGATE_RUN, { task: 'Read this reference' });
    const harness = runtimeHarness(t, {
        steps: [call(TOOL_NAMES.WEB_FETCH, { urls: [urls[0]] }), task => {
            mainReference = latestToolResult(task).data.reference;
            return delegate;
        }, () => call(TOOL_NAMES.TOOL_RESULT_READ, { reference: delegateReference }), task => {
            assert.equal(latestToolResult(task).error, 'tool_result_expired');
            return delegate;
        }, () => call(TOOL_NAMES.TOOL_RESULT_READ, { reference: mainReference }), task => {
            assert.equal(latestToolResult(task).data.reference, mainReference);
            return done;
        }],
        delegateSteps: [call(TOOL_NAMES.WEB_FETCH, { urls: [urls[0]] }), task => {
            delegateReference = latestToolResult(task).data.reference;
            assert.notEqual(delegateReference, mainReference);
            return done;
        }, () => call(TOOL_NAMES.TOOL_RESULT_READ, { reference: delegateReference }), task => {
            assert.equal(latestToolResult(task).error, 'tool_result_expired');
            return call(TOOL_NAMES.TOOL_RESULT_READ, { reference: mainReference });
        }, task => {
            assert.equal(latestToolResult(task).error, 'tool_result_expired');
            return done;
        }],
    });
    await harness.start();
    assert.equal(network, 2);
});

test('paged partial extraction retains failure status and reconstructs all evidence through free continuations', async t => {
    const body = '网页正文😀'.repeat(5000);
    let network = 0, restored = '';
    t.mock.method(globalThis, 'fetch', async () => {
        network++;
        return Response.json({ results: [{ url: urls[0], raw_content: body }], failed_results: [{ url: urls[1], error: 'not found' }] });
    });
    const follow = task => {
        const receipt = latestToolResult(task);
        if (!restored) {
            assert.equal(toolOutcome(receipt, TOOL_NAMES.WEB_FETCH).status, 'partial');
            assert.equal(receipt.error, 'web_extract_failed');
        }
        restored += receipt.data.text;
        if (receipt.data.nextOffset === null) return done;
        return call(TOOL_NAMES.TOOL_RESULT_READ, { reference: receipt.data.reference, offset: receipt.data.nextOffset });
    };
    const harness = runtimeHarness(t, { steps: [call(TOOL_NAMES.WEB_FETCH, { urls }), follow, follow, follow, follow] });
    await harness.start();
    const complete = JSON.parse(restored);
    assert.equal(complete.results[0].text, body);
    assert.equal(complete.ok, false);
    assert.deepEqual(complete.failedUrls, [urls[1]]);
    assert.equal(network, 1);
});
