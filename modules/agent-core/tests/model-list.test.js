import test from 'node:test';
import assert from 'node:assert/strict';
import { pullModelsForProvider, pullServiceModels } from '../model-list.js';
import { createAgentAdapter } from '../provider-config.js';
import { setHostChatCompletionsRequestHeadersProvider } from '../../../shared/host-llm/chat-completions/client.js';
import { normalizeService } from '../config.js';
import { resolveActiveProviderConfig } from '../provider-resolution.js';

// Missing catalog entries: shared relay listings include models for multiple
// protocols and modalities. Only text-only callers filter this catalog.
test('service discovery returns the entire relay catalog while chat discovery keeps its filter', async t => {
    const ids = ['gpt-5', 'claude-opus', 'gemini-flash-tts', 'image-1', 'text-embedding-3'];
    t.mock.method(globalThis, 'fetch', async () => Response.json({ data: ids.map(id => ({ id })) }));
    for (const provider of ['openai-compatible', 'anthropic', 'google']) {
        const service = { provider, baseUrl: 'https://relay.invalid/v1', modelListAuth: 'bearer' };
        assert.deepEqual(await pullServiceModels(service), ids);
        assert.deepEqual(await pullModelsForProvider(service), ['gpt-5', 'claude-opus']);
    }
});

// Protocol mismatch: only a successful, empty catalog may be presented as
// empty. An invalid payload or a rejected connection must surface an error.
test('service discovery distinguishes an empty list from a failed lookup', async t => {
    const service = { provider: 'openai-compatible', baseUrl: 'https://relay.invalid/v1' };
    const replies = [Response.json({ data: [] }), Response.json({ error: 'invalid' }), Response.json({ data: [] }, { status: 403 })];
    t.mock.method(globalThis, 'fetch', async () => replies.shift());
    assert.deepEqual(await pullServiceModels(service), []);
    await assert.rejects(pullServiceModels(service));
    await assert.rejects(pullServiceModels(service), { status: 403 });
});

// Missing catalog entries / leaked credentials: follow the provider's cursor on
// the same route and credentials, and never publish a partial list as success.
test('Claude direct discovery collects every page and falls back to the last model ID', async t => {
    const requests = [];
    const pages = [
        { data: [{ id: 'claude-first' }], last_id: 'provided-cursor', has_more: true },
        { data: [{ id: 'claude-first' }, { id: 'claude-second' }], has_more: true },
        { data: [{ id: 'claude-third' }], has_more: false },
    ];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        requests.push({ url: new URL(url), headers: new Headers(options.headers), signal: options.signal });
        return Response.json(pages[requests.length - 1]);
    });
    const { signal } = new AbortController();
    assert.deepEqual(await pullModelsForProvider({ provider: 'anthropic', baseUrl: 'https://api.anthropic.com',
        apiKey: 'fixture', modelListAuth: 'x-api-key' }, { signal }), ['claude-first', 'claude-second', 'claude-third']);
    assert.deepEqual(requests.map(({ url }) => [url.pathname, url.searchParams.get('limit'), url.searchParams.get('after_id')]), [
        ['/v1/models', '1000', null], ['/v1/models', '1000', 'provided-cursor'], ['/v1/models', '1000', 'claude-second'],
    ]);
    assert.ok(requests.every(item => item.signal === signal && item.headers.get('x-api-key') === 'fixture'));
});

test('Gemini direct discovery follows nextPageToken without losing the selected auth or route', async t => {
    const requests = [];
    const { signal } = new AbortController();
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        requests.push(new URL(url));
        assert.equal(options.signal, signal);
        return Response.json(requests.length === 1
            ? { models: [{ name: 'models/text-embedding-fixture' }], nextPageToken: 'next+/' }
            : { models: [{ name: 'models/gemini-second' }] });
    });
    assert.deepEqual(await pullModelsForProvider({ provider: 'google', baseUrl: 'https://relay.test/gateway/v1beta',
        apiKey: 'fixture+/', modelListAuth: 'x-goog-api-key' }, { signal }), ['gemini-second']);
    assert.deepEqual(requests.map(url => [url.pathname, url.searchParams.get('key'), url.searchParams.get('pageToken')]), [
        ['/gateway/v1beta/models', 'fixture+/', null], ['/gateway/v1beta/models', 'fixture+/', 'next+/'],
    ]);
});

// Relative relay routes must fetch a complete catalog without moving its credentials to another host.
test('relative Claude and Gemini relay addresses work for single and paginated catalogs', async t => {
    const pageBase = 'https://tavern.test/app/';
    for (const [provider, baseUrl, modelListAuth, path, parameter] of [
        ['anthropic', '/relay', 'x-api-key', '/relay/v1/models', 'after_id'],
        ['sillytavern-claude', '/relay', 'x-api-key', '/relay/v1/models', 'after_id'],
        ['google', './relay', 'x-goog-api-key', '/app/relay/v1beta/models', 'pageToken'],
    ]) {
        for (const paginated of [false, true]) await t.test(`${provider}/${paginated ? 'multiple' : 'single'}`, async t => {
            const requests = [];
            t.mock.method(globalThis, 'fetch', async (url, options) => {
                const target = new URL(url, pageBase);
                assert.equal(target.origin + target.pathname, new URL(path, pageBase).href);
                assert.equal(target.searchParams.get(parameter), requests.length ? 'cursor+/' : null);
                if (provider === 'google') assert.equal(target.searchParams.get('key'), 'fixture+/');
                else assert.equal(new Headers(options.headers).get('x-api-key'), 'fixture+/');
                requests.push(target);
                const more = paginated && requests.length === 1;
                const id = 'model-' + requests.length;
                return Response.json(parameter === 'after_id'
                    ? { data: [{ id }], has_more: more, last_id: 'cursor+/' }
                    : { models: [{ name: 'models/' + id }], ...(more ? { nextPageToken: 'cursor+/' } : {}) });
            });
            assert.deepEqual(await pullModelsForProvider({ provider, baseUrl, apiKey: 'fixture+/', modelListAuth }),
                paginated ? ['model-1', 'model-2'] : ['model-1']);
        });
    }
});

test('Claude and Gemini reject a failed or looping next page instead of returning the first page', async t => {
    for (const [provider, page, second] of [
        ['anthropic', { data: [{ id: 'fixture-first' }], has_more: true, last_id: 'next' }, 403],
        ['sillytavern-claude', { data: [{ id: 'fixture-first' }], has_more: true, last_id: 'next' }, 404],
        ['google', { models: [{ name: 'models/gemini-first' }], nextPageToken: 'next' }, 200],
    ]) {
        await t.test(provider, async t => {
            const requests = [];
            t.mock.method(globalThis, 'fetch', async (url) => {
                requests.push(new URL(url));
                return Response.json(page, { status: requests.length === 1 ? 200 : second });
            });
            await assert.rejects(pullModelsForProvider({ provider, baseUrl: 'https://relay.test', apiKey: 'fixture' }),
                provider === 'google' ? /分页游标/ : { status: second });
            assert.equal(requests.length, 2);
            assert.equal(requests[0].search, '');
            assert.equal(requests[1].searchParams.get(provider === 'google' ? 'pageToken' : 'after_id'), 'next');
        });
    }
});

test('OpenAI model listing and chat share the same base without rewriting saved addresses', async t => {
    setHostChatCompletionsRequestHeadersProvider(() => ({}));
    t.after(() => setHostChatCompletionsRequestHeadersProvider(null));
    for (const provider of ['openai-compatible', 'openai-responses', 'sillytavern-openai-compatible']) {
        for (const [path, expectedPath, preResolved] of [
            ['', '/v1', false], ['/','/v1', false], ['/v1', '/v1', false], ['/v3', '/v3', false],
            ['/gateway/openai', '/gateway/openai', false], ['', '', true],
        ]) {
            await t.test(`${provider}/${path || '(domain)'}${preResolved ? ' (explicit unversioned base)' : ''}`, async t => {
                const origin = 'https://relay.test';
                const baseUrl = origin + path;
                const expectedBase = origin + expectedPath;
                const isHosted = provider === 'sillytavern-openai-compatible';
                const isResponses = provider === 'openai-responses';
                const endpoint = isResponses ? '/responses' : '/chat/completions';
                const requests = [];
                t.mock.method(globalThis, 'fetch', async (url, options) => {
                    const target = String(url);
                    const listing = target.endsWith(isHosted ? '/status' : '/models');
                    const actual = isHosted ? `${JSON.parse(options.body).reverse_proxy}${listing ? '/models' : endpoint}` : target;
                    requests.push(actual);
                    if (actual !== expectedBase + (listing ? '/models' : endpoint)) {
                        return Response.json({ error: { message: 'route not found' } }, { status: 404 });
                    }
                    if (listing) return Response.json({ data: [{ id: 'fixture-model' }] });
                    return Response.json(isResponses
                        ? { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: 'OK' }] }] }
                        : { choices: [{ message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }] });
                });
                const config = Object.freeze({ provider, baseUrl, model: 'fixture-model', apiKey: 'fixture',
                    ...(preResolved ? { resolvedBaseUrl: baseUrl } : {}) });
                assert.deepEqual(await pullModelsForProvider(config, { baseUrlResolved: preResolved }), ['fixture-model']);
                const adapter = createAgentAdapter(config);
                assert.equal((await adapter.chat({ messages: [{ role: 'user', content: 'fixture' }] })).text, 'OK');
                assert.deepEqual(requests, [expectedBase + '/models', expectedBase + endpoint]);
            });
        }
    }
});

// Google discovery contracts (credential disclosure/protocol failure): selected
// auth survives saved config; Bearer never duplicates the key in the URL or Google
// headers; hosted discovery preserves the endpoint/key and generation protocol;
// rejected credentials are not retried with a different identity.
// Endpoint/ID contracts (protocol failure): Bearer discovery defaults to /v1
// like Claude, explicit paths remain exact, both external list formats work,
// and only Google's resource-name prefix is removed, never an opaque model ID.
test('Google Bearer discovery matches Claude endpoints and preserves explicit paths', async t => {
    setHostChatCompletionsRequestHeadersProvider(() => ({}));
    t.after(() => setHostChatCompletionsRequestHeadersProvider(null));
    for (const provider of ['google', 'sillytavern-google', 'anthropic', 'sillytavern-claude']) {
        for (const [baseUrl, baseUrlResolved, expected] of [
            ['https://relay.test', false, 'https://relay.test/v1/models'],
            ['https://relay.test/v1/', false, 'https://relay.test/v1/models'],
            ['https://relay.test/v1beta', false, 'https://relay.test/v1beta/models'],
            ['https://relay.test/custom/v3', false, 'https://relay.test/custom/v3/models'],
            ['https://relay.test/gateway', true, 'https://relay.test/gateway/models'],
        ]) {
            await t.test(`${provider}/${baseUrl}`, async t => {
                const requests = [];
                t.mock.method(globalThis, 'fetch', async (url, options) => {
                    const body = options?.body ? JSON.parse(options.body) : null;
                    const endpoint = body ? `${body.reverse_proxy}/models` : String(url);
                    requests.push(endpoint);
                    return endpoint === expected
                        ? Response.json({ data: [{ id: 'vendor/gemini-test' }] })
                        : Response.json({ error: { message: 'missing endpoint' } }, { status: 404 });
                });
                const config = { provider, baseUrl, modelListAuth: 'bearer', apiKey: 'fixture' };
                const before = structuredClone(config);
                assert.deepEqual(await pullModelsForProvider(config, { baseUrlResolved }), ['vendor/gemini-test']);
                assert.deepEqual(requests, [expected]);
                assert.deepEqual(config, before);
            });
        }
    }
});

test('Google direct and hosted Bearer discovery accept both list formats without truncating IDs', async t => {
    setHostChatCompletionsRequestHeadersProvider(() => ({}));
    t.after(() => setHostChatCompletionsRequestHeadersProvider(null));
    for (const provider of ['google', 'sillytavern-google']) {
        for (const [format, payload, expected] of [
            ['openai', { data: [{ id: 'vendor/gemini-test' }, { id: 'models/vendor/gemini-test' }] }, ['vendor/gemini-test', 'models/vendor/gemini-test']],
            ['google', { models: [{ name: 'models/gemini-test' }, { name: 'models/vendor/gemini-test' }, { id: 'vendor/opaque-id', name: 'models/ignored' }] }, ['gemini-test', 'vendor/gemini-test', 'vendor/opaque-id']],
        ]) {
            await t.test(`${provider}/${format}`, async t => {
                t.mock.method(globalThis, 'fetch', async () => Response.json(payload));
                assert.deepEqual(await pullModelsForProvider({ provider, baseUrl: 'https://relay.test/v1beta', apiKey: 'fixture', modelListAuth: 'bearer' }), expected);
            });
        }
    }
});

test('Google native discovery keeps its native endpoint, authentication and resource names', async t => {
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        requests.push({ url, headers: new Headers(options.headers) });
        return Response.json({ models: [{ name: 'models/vendor/gemini-test' }] });
    });
    assert.deepEqual(await pullModelsForProvider({ provider: 'google', baseUrl: 'https://native.test', apiKey: 'fixture', modelListAuth: 'x-goog-api-key' }), ['vendor/gemini-test']);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, 'https://native.test/v1beta/models?key=fixture');
    assert.equal(requests[0].headers.get('authorization'), null);
    assert.equal(requests[0].headers.get('x-goog-api-key'), 'fixture');
});

test('hosted Google Bearer discovery stops on failures or cancellation without changing credentials', async t => {
    setHostChatCompletionsRequestHeadersProvider(() => ({}));
    t.after(() => setHostChatCompletionsRequestHeadersProvider(null));
    for (const failure of [401, 403, 500, 'abort']) {
        await t.test(String(failure), async t => {
            const requests = [];
            const controller = new AbortController();
            t.mock.method(globalThis, 'fetch', async (url, options) => {
                requests.push({ url, signal: options.signal, body: JSON.parse(options.body) });
                if (failure === 'abort') {
                    controller.abort();
                    throw controller.signal.reason;
                }
                return Response.json({ error: { message: 'denied' } }, { status: failure });
            });
            await assert.rejects(pullModelsForProvider({ provider: 'sillytavern-google', baseUrl: 'https://relay.test', apiKey: 'fixture', modelListAuth: 'bearer' }, { signal: controller.signal }));
            assert.equal(requests.length, 1);
            assert.equal(requests[0].body.reverse_proxy, 'https://relay.test/v1');
            assert.equal(requests[0].body.proxy_password, 'fixture');
            assert.equal(requests[0].body.chat_completion_source, 'openai');
            assert.equal(requests[0].signal, controller.signal);
        });
    }
});

test('Google model-list auth survives Agent settings and resolved provider config', () => {
    for (const provider of ['google', 'sillytavern-google']) {
        for (const modelListAuth of [undefined, 'x-goog-api-key', 'bearer']) {
            const preset = normalizeService({ provider, modelListAuth });
            const config = resolveActiveProviderConfig({ currentPresetName: 'test', presets: { test: { ...preset, model: 'test' } } });
            assert.equal(config.modelListAuth, modelListAuth ?? 'bearer');
        }
    }
});

test('Google direct model discovery sends only the selected auth and stops on rejection', async t => {
    for (const modelListAuth of [undefined, 'x-goog-api-key', 'bearer']) {
        for (const apiKey of ['', ' private+/key ']) {
            for (const status of [200, 401, 403]) {
                await t.test(`${modelListAuth}/${Boolean(apiKey)}/${status}`, async t => {
                    const requests = [];
                    const controller = new AbortController();
                    t.mock.method(globalThis, 'fetch', async (url, options) => {
                        requests.push({ url: new URL(url), headers: new Headers(options.headers), signal: options.signal });
                        return Response.json(status === 200 ? { data: [{ id: 'gemini-test' }] } : { error: { message: 'denied' } }, { status });
                    });
                    const config = { provider: 'google', baseUrl: 'https://relay.test/v1', apiKey, modelListAuth };
                    if (status === 200) assert.deepEqual(await pullModelsForProvider(config, { signal: controller.signal }), ['gemini-test']);
                    else await assert.rejects(pullModelsForProvider(config), error => error.status === status && !error.message.includes('private'));
                    assert.equal(requests.length, 1);
                    const request = requests[0];
                    const key = apiKey.trim();
                    const bearer = modelListAuth !== 'x-goog-api-key';
                    assert.equal(request.url.pathname, '/v1/models');
                    assert.equal(request.url.searchParams.get('key'), !bearer && key ? key : null);
                    assert.equal(request.headers.get('authorization'), bearer && key ? `Bearer ${key}` : null);
                    assert.equal(request.headers.get('x-goog-api-key'), bearer ? null : key);
                    assert.equal(request.headers.get('x-api-key'), null);
                    if (status === 200) assert.equal(request.signal, controller.signal);
                });
            }
        }
    }
});

test('hosted Google uses selected model-list channel but keeps Google generation', async t => {
    setHostChatCompletionsRequestHeadersProvider(() => ({ 'X-CSRF-Token': 'fixture' }));
    t.after(() => setHostChatCompletionsRequestHeadersProvider(null));
    for (const modelListAuth of ['x-goog-api-key', 'bearer']) {
        await t.test(modelListAuth, async t => {
            const requests = [];
            t.mock.method(globalThis, 'fetch', async (url, options) => {
                requests.push({ url, body: JSON.parse(options.body) });
                return url.endsWith('/status') ? Response.json({ data: [{ id: 'gemini-test' }] })
                    : new Response(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] })}\n\n`, {
                        headers: { 'Content-Type': 'text/event-stream' },
                    });
            });
            const config = { provider: 'sillytavern-google', baseUrl: 'https://relay.test/v1', apiKey: 'fixture-key', modelListAuth, model: 'gemini-test' };
            const before = structuredClone(config);
            assert.deepEqual(await pullModelsForProvider(config), ['gemini-test']);
            assert.equal(requests[0].url, '/api/backends/chat-completions/status');
            assert.equal(requests[0].body.chat_completion_source, modelListAuth === 'bearer' ? 'openai' : 'makersuite');
            assert.equal(requests[0].body.reverse_proxy, modelListAuth === 'bearer' ? config.baseUrl : 'https://relay.test');
            assert.equal(requests[0].body.proxy_password, config.apiKey);
            assert.equal((await createAgentAdapter(config).chat({ messages: [{ role: 'user', content: 'fixture' }] })).text, 'OK');
            assert.equal(requests.at(-1).body.chat_completion_source, 'makersuite');
            assert.deepEqual(config, before);
        });
    }
});

// Contracts: discovery must not change generation protocol, disclose another
// credential, or retry a rejected identity. Failed discovery must stay failed.
test('hosted Claude discovers relay models through OpenAI without changing generation', async t => {
    setHostChatCompletionsRequestHeadersProvider(() => ({ 'X-CSRF-Token': 'fixture' }));
    t.after(() => setHostChatCompletionsRequestHeadersProvider(null));
    for (const apiKey of ['', 'fixture-key']) {
        for (const failure of [404, 405, 501, 'cors']) {
            await t.test(`${failure}/${apiKey ? 'key' : 'no-key'}`, async t => {
                const requests = [];
                t.mock.method(globalThis, 'fetch', async (url, options) => {
                    requests.push({ url, options, body: options?.body ? JSON.parse(options.body) : null });
                    if (String(url).startsWith('https://relay.test/')) {
                        if (failure === 'cors') throw new TypeError('Failed to fetch');
                        return Response.json({ error: { message: 'unsupported model list' } }, { status: failure });
                    }
                    if (url === '/api/backends/chat-completions/status') return Response.json({ data: [{ id: 'relay-claude' }] });
                    const events = [
                        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'OK' } },
                        { type: 'message_delta', delta: { stop_reason: 'end_turn' } },
                    ];
                    return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join(''), {
                        headers: { 'Content-Type': 'text/event-stream' },
                    });
                });
                const config = { provider: 'sillytavern-claude', baseUrl: 'https://relay.test/custom/v3', apiKey, model: 'relay-claude' };
                const before = structuredClone(config);
                assert.deepEqual(await pullModelsForProvider(config), ['relay-claude']);
                const listing = requests.at(-1);
                assert.equal(listing.url, '/api/backends/chat-completions/status');
                assert.equal(listing.body.chat_completion_source, 'openai');
                assert.equal(listing.body.reverse_proxy, config.baseUrl);
                assert.equal(listing.body.proxy_password, apiKey || undefined);
                assert.equal(new Headers(listing.options.headers).get('x-csrf-token'), 'fixture');
                const reply = await createAgentAdapter(config).chat({ messages: [{ role: 'user', content: 'fixture' }] });
                assert.equal(reply.text, 'OK');
                assert.equal(requests.at(-1).body.chat_completion_source, 'claude');
                assert.equal(requests.at(-1).body.proxy_password, apiKey || undefined);
                assert.deepEqual(config, before);
            });
        }
    }
});

test('hosted Claude discovery preserves resolved prefixes and adds v1 only for unresolved bare addresses', async t => {
    setHostChatCompletionsRequestHeadersProvider(() => ({}));
    t.after(() => setHostChatCompletionsRequestHeadersProvider(null));
    for (const [baseUrl, baseUrlResolved, expected] of [
        ['https://relay.test', false, 'https://relay.test/v1'],
        ['https://relay.test/gateway', true, 'https://relay.test/gateway'],
        ['https://relay.test/custom/v3', false, 'https://relay.test/custom/v3'],
    ]) {
        await t.test(baseUrl, async t => {
            const requests = [];
            t.mock.method(globalThis, 'fetch', async (url, options) => {
                requests.push({ url, body: options?.body ? JSON.parse(options.body) : null });
                return url === '/api/backends/chat-completions/status'
                    ? Response.json({ data: [{ id: 'relay-claude' }] })
                    : Response.json({}, { status: 404 });
            });
            assert.deepEqual(await pullModelsForProvider({ provider: 'sillytavern-claude', baseUrl, apiKey: '' }, { baseUrlResolved }), ['relay-claude']);
            assert.equal(requests.at(-1).body.reverse_proxy, expected);
        });
    }
});

test('hosted Claude never retries authentication, server failures or cancellation through discovery fallback', async t => {
    for (const status of [401, 403, 500]) {
        await t.test(String(status), async t => {
            const requests = [];
            t.mock.method(globalThis, 'fetch', async url => {
                requests.push(url);
                return Response.json({ error: { message: 'rejected' } }, { status });
            });
            await assert.rejects(pullModelsForProvider({ provider: 'sillytavern-claude', baseUrl: 'https://relay.test/v1', apiKey: '' }));
            assert.equal(requests.length, 1);
            await assert.rejects(pullServiceModels({ provider: 'sillytavern-claude', baseUrl: '', apiKey: 'fixture' }), { status });
            assert.equal(requests.length, 2);
        });
    }
    const controller = new AbortController();
    const requests = [];
    t.mock.method(globalThis, 'fetch', async url => {
        requests.push(url); controller.abort(); throw new TypeError('Failed to fetch');
    });
    await assert.rejects(pullModelsForProvider({ provider: 'sillytavern-claude', baseUrl: 'https://relay.test/v1', apiKey: '' }, { signal: controller.signal }));
    assert.equal(requests.length, 1);
});

test('unsupported OpenAI model listing remains a failure instead of returning a built-in catalog', async t => {
    setHostChatCompletionsRequestHeadersProvider(() => ({}));
    t.after(() => setHostChatCompletionsRequestHeadersProvider(null));
    const requests = [];
    t.mock.method(globalThis, 'fetch', async url => {
        requests.push(url);
        return Response.json({ error: { message: 'unsupported' } }, { status: 404 });
    });
    await assert.rejects(pullModelsForProvider({ provider: 'sillytavern-claude', baseUrl: 'https://relay.test/v1', apiKey: '' }));
    assert.deepEqual(requests, ['https://relay.test/v1/models', '/api/backends/chat-completions/status']);
});
