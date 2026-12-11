'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const { once } = require('node:events');
const { test } = require('node:test');
const { bundle } = require('./runtime-fixture.js');
const { registerServiceRoutes } = require('../service-routes.js');

const api = bundle.createRuntime();
const filters = { query: '温柔', gender: 'female', language: 'zh', sort: 'score' };
const baseUrl = 'https://8.8.8.8/fixture';
const body = { text: '长'.repeat(3000), format: 'mp3', reference_id: 'voice', prosody: { speed: 1.4 } };
const synth = { baseUrl, apiKey: 'test-fish-key', model: 's3-pro', body };

async function listen(t, handler) {
    const server = http.createServer(handler).listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => { server.closeAllConnections(); server.close(); });
    return `http://127.0.0.1:${server.address().port}`;
}

async function fixture(t, upstream, provider = 'fish') {
    const address = await listen(t, upstream);
    const requests = [];
    const localRequest = http.request;
    const route = (url, options, callback) => {
        requests.push({ url, options });
        return localRequest(address + url.pathname + url.search, { ...options, lookup: undefined }, callback);
    };
    t.mock.method(https, 'request', route);
    t.mock.method(http, 'request', route);
    let references = 0;
    let release;
    const released = new Promise(resolve => { release = resolve; });
    let handler;
    registerServiceRoutes({ post(path, run) { if (path.startsWith('/v1/services/')) handler = run; } },
        async () => ({ api, retain() { references++; }, release() { references--; release(); } }));
    const server = await listen(t, async (req, res) => {
        if (req.headers.cookie) req.user = { profile: { handle: 'fixture' } };
        req.params = { domain: 'tts', provider, operation: req.url.split('/').at(-1) };
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        req.body = JSON.parse(Buffer.concat(chunks));
        res.status = function (status) { this.statusCode = status; return this; };
        res.send = function (json) { this.setHeader('Content-Type', 'application/json'); this.end(JSON.stringify(json)); };
        await handler(req, res);
    });
    return {
        requests, released, references: () => references,
        post: (operation, payload, { signal, authenticated = true } = {}) =>
            fetch(`${server}/v1/services/tts/${provider}/${operation}`, { method: 'POST', signal,
                headers: { 'Content-Type': 'application/json',
                    ...(authenticated && { Cookie: 'tavern-fixture', 'X-CSRF-Token': 'csrf-fixture' }) },
                body: JSON.stringify(payload) }),
    };
}

test('authenticated Fish relay preserves prefixes and neither probes private destinations nor forwards credentials on search or redirect', async t => {
    const host = await fixture(t, async (req, res) => {
        const url = new URL(req.url, baseUrl);
        if (url.pathname === '/fixture/model') {
            assert.equal(req.method, 'GET');
            assert.deepEqual(Object.fromEntries(url.searchParams), {
                page_size: '50', page_number: '1', sort_by: 'score', title: '温柔', language: 'zh', tag: 'female',
            });
            assert.equal(req.headers.authorization, undefined);
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ items: [{ _id: 'voice', title: '候选音色' }] }));
        } else {
            assert.equal(req.url, '/fixture/v1/tts');
            assert.equal(req.headers.authorization, 'Bearer test-fish-key');
            req.resume();
            res.writeHead(307, { Location: 'https://1.1.1.1/secret' }).end('test-fish-key');
        }
        assert.equal(req.headers.cookie, undefined);
        assert.equal(req.headers['x-csrf-token'], undefined);
    });
    assert.equal((await host.post('search', { baseUrl, filters }, { authenticated: false })).status, 403);
    for (const address of ['https://127.0.0.1', 'https://[::ffff:127.0.0.1]', 'http://8.8.8.8']) {
        const response = await host.post('speak', { ...synth, baseUrl: address });
        assert.equal(response.status, 400);
        assert.deepEqual(await response.json(), { code: 'fish_invalid_address' });
    }
    assert.equal((await host.post('search', { ...synth, filters })).status, 400);
    assert.equal(host.requests.length, 0);
    const result = await host.post('search', { baseUrl, filters });
    assert.deepEqual(await result.json(), { voices: [{ value: 'voice', name: '候选音色', tags: [] }] });
    const redirected = await host.post('speak', synth);
    assert.equal(redirected.status, 502);
    assert.equal(redirected.headers.get('Location'), null);
    assert.deepEqual(await redirected.json(), { code: 'fish_upstream' });
    assert.equal(host.requests.length, 2);
});

test('Fish relay rejects a declared WAV for an MP3 request without relabeling the audio', async t => {
    const host = await fixture(t, (req, res) => {
        req.resume();
        res.writeHead(200, { 'Content-Type': 'audio/wav' }).end('RIFF0000WAVE');
    });
    const result = await host.post('speak', synth);
    assert.equal(result.status, 502);
    assert.deepEqual(await result.json(), { code: 'fish_invalid_audio' });
});

test('Fish relay passes third-party model IDs without falling back to a billable official model', async t => {
    const model = 'private-voice-engine';
    const host = await fixture(t, (req, res) => {
        assert.equal(req.headers.model, model);
        req.resume();
        res.writeHead(200, { 'Content-Type': 'audio/mpeg' }).end('audio');
    });
    assert.equal((await host.post('speak', { ...synth, model, baseUrl: '' })).status, 400);
    assert.equal(host.requests.length, 0);
    assert.equal(await (await host.post('speak', { ...synth, model })).text(), 'audio');
    assert.equal(host.requests.length, 1);
});

test('Gemini relay lists speech models with the current service key, using only the list endpoint', async t => {
    const host = await fixture(t, (req, res) => {
        const url = new URL(req.url, baseUrl);
        assert.equal(req.method, 'GET');
        assert.equal(url.pathname, '/fixture/v1/models');
        assert.equal(url.searchParams.get('pageToken'), 'next');
        assert.equal(req.headers.authorization, 'Bearer gemini-fixture-key');
        assert.equal(req.headers.cookie, undefined);
        res.end(JSON.stringify({ data: [{ id: 'custom-tts' }, { id: 'house-voice' }], nextPageToken: 'last' }));
    }, 'gemini');
    const input = { baseUrl: baseUrl.replace('https:', 'http:'), apiKey: 'gemini-fixture-key', pageToken: 'next' };
    assert.equal((await host.post('models', input, { authenticated: false })).status, 403);
    assert.equal((await host.post('models', { ...input, baseUrl: 'https://127.0.0.1' })).status, 400);
    assert.equal(host.requests.length, 0);
    const result = await host.post('models', input);
    assert.deepEqual(await result.json(), { models: ['custom-tts', 'house-voice'], next: 'last' });
    assert.equal(host.requests[0].url.protocol, 'http:');
    assert.equal(host.requests.length, 1);
});

test('long Fish synthesis forwards the first bytes and stops the upstream connection on browser cancellation', { timeout: 5000 }, async t => {
    let closeUpstream;
    const closed = new Promise(resolve => { closeUpstream = resolve; });
    const host = await fixture(t, async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        assert.deepEqual(JSON.parse(Buffer.concat(chunks)), body);
        assert.equal(req.headers.model, synth.model);
        res.on('close', () => closeUpstream(res.writableEnded));
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.write('first');
    });
    const abort = new AbortController();
    const result = await host.post('speak', synth, { signal: abort.signal });
    assert.equal(result.headers.get('Content-Type'), 'application/octet-stream');
    assert.match(result.headers.get('Cache-Control'), /no-transform/);
    assert.equal(result.headers.get('X-Accel-Buffering'), 'no');
    const reader = result.body.getReader();
    assert.equal(Buffer.from((await reader.read()).value).toString(), 'first');
    assert.equal(host.references(), 1);
    abort.abort();
    assert.equal(await closed, false);
    await host.released;
    assert.equal(host.references(), 0);
    assert.equal(host.requests.length, 1);
});

test('Gemini relay uses the public gateway studio endpoint and stops forwarding on cancellation', { timeout: 5000 }, async t => {
    const speech = { text: body.text, style: '低声', model: 'custom-model', voice: 'Kore' };
    const config = { baseUrl: baseUrl.replace('https:', 'http:') + '/v1/', apiKey: 'gemini-fixture-key' };
    const filters = { query: 'warm', gender: '', language: 'en-US', pageToken: 'next' };
    const frame = '{"candidates":[';
    let closeUpstream;
    const closed = new Promise(resolve => { closeUpstream = resolve; });
    const host = await fixture(t, async (req, res) => {
        assert.equal(req.headers.cookie, undefined);
        assert.equal(req.headers['x-csrf-token'], undefined);
        assert.equal(req.headers.authorization, 'Bearer ' + config.apiKey);
        const url = new URL(req.url, baseUrl);
        if (url.pathname === '/fixture/v1beta/voices') {
            assert.equal(req.method, 'GET');
            assert.deepEqual(Object.fromEntries(url.searchParams), {
                type: 'prebuilt', page_size: '50', search: 'warm', language_code: 'en-US', page_token: 'next',
            });
            return res.end(JSON.stringify({
                voices: [{ id: 'Kore', display_name: 'Voice', language_code: 'en-US' }],
                next_page_token: 'another',
            }));
        }
        assert.equal(url.pathname, '/fixture/v1beta/models/custom-model:generateContent');
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        assert.deepEqual(JSON.parse(Buffer.concat(chunks)), {
            contents: [{ role: 'user', parts: [{ text: '低声\n\n' + body.text }] }],
            generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } } },
        });
        res.on('close', () => closeUpstream(res.writableEnded));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.write(frame);
    }, 'gemini');
    assert.equal((await host.post('speak', { ...config, baseUrl: 'http://127.0.0.1', speech, speechApi: 'generateContent' })).status, 400);
    assert.equal((await host.post('speak', { ...config, speech: { ...speech, tools: [] }, speechApi: 'generateContent' })).status, 400);
    assert.equal(host.requests.length, 0);
    const voices = await host.post('search', { ...config, filters });
    assert.deepEqual(await voices.json(), { voices: [{ value: 'Kore', name: 'Voice', gender: '', tags: ['en-US'] }], next: 'another' });
    const controller = new AbortController();
    const result = await host.post('speak', { ...config, speech, speechApi: 'generateContent' }, { signal: controller.signal });
    assert.equal(result.headers.get('Content-Type'), 'application/json');
    assert.match(result.headers.get('Cache-Control'), /no-transform/);
    const reader = result.body.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), frame);
    controller.abort();
    assert.equal(await closed, false);
    assert.equal(host.requests.length, 2);
});

// A relay that supports /interactions must stream through the host; a relay that answers in the other
// protocol must be reported as such after exactly one upstream request (no silent second, billed attempt).
test('Gemini relay sends the chosen speech API once and reports a protocol mismatch without fallback', { timeout: 5000 }, async t => {
    const speech = { text: '你好', style: '低声', model: 'custom-model', voice: 'Kore' };
    const config = { baseUrl: baseUrl.replace('https:', 'http:'), apiKey: 'gemini-fixture-key' };
    const sseFrame = 'data: {"event_type":"step.delta"}\n\n';
    let answerWithJson = false;
    let closeUpstream;
    const closed = new Promise(resolve => { closeUpstream = resolve; });
    const host = await fixture(t, async (req, res) => {
        const url = new URL(req.url, baseUrl);
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        assert.equal(url.pathname, '/fixture/v1beta/interactions');
        assert.equal(req.headers.authorization, 'Bearer ' + config.apiKey);
        assert.equal(req.headers.accept, 'text/event-stream');
        assert.equal(JSON.parse(Buffer.concat(chunks)).stream, true);
        if (answerWithJson) {
            res.writeHead(200, { 'Content-Type': 'application/json' });
            return res.end('{"candidates":[]}');
        }
        res.on('close', () => closeUpstream(res.writableEnded));
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        res.write(sseFrame);
    }, 'gemini');

    for (const speechApi of [undefined, 'auto', 'invalid']) {
        assert.equal((await host.post('speak', { ...config, speech, speechApi })).status, 400);
    }
    assert.equal((await host.post('models', { ...config, pageToken: '', speechApi: 'interactions' })).status, 400);
    assert.equal(host.requests.length, 0);

    const controller = new AbortController();
    const streamed = await host.post('speak', { ...config, speech, speechApi: 'interactions' }, { signal: controller.signal });
    assert.equal(streamed.status, 200);
    assert.equal(streamed.headers.get('Content-Type'), 'text/event-stream');
    assert.match(streamed.headers.get('Cache-Control'), /no-transform/);
    const reader = streamed.body.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value), sseFrame);
    controller.abort();
    assert.equal(await closed, false);

    answerWithJson = true;
    const mismatch = await host.post('speak', { ...config, speech, speechApi: 'interactions' });
    assert.equal(mismatch.status, 502);
    assert.deepEqual(await mismatch.json(), { code: 'gemini_speech_api_mismatch' });
    assert.equal(host.requests.length, 2);
});
