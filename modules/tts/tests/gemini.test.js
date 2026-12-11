import { Buffer } from 'node:buffer';
import test from 'node:test';
import assert from 'node:assert/strict';
import { COPY, listSpeechModels, searchVoices } from '../providers/gemini/api.js';
import { buildCacheKey, synthesize } from '../providers/gemini/synthesis.js';
import { normalizeSettings, resolveApiBase, SPEECH_APIS } from '../providers/gemini/config.js';
import { recommendedVoices } from '../providers/gemini/catalog.js';
import { previewPcmSampleRate, describeError } from '../providers/gemini/adapter.js';
import { createSettingsPreview } from '../settings/host-preview.js';
import { createTtsExternalSynthesis } from '../tts-external.js';

const audio = { event_type: 'step.delta', delta: { type: 'audio', data: 'AAABAA==' } };
const terminal = status => ({ event_type: 'interaction.completed', interaction: { status } });
const encode = event => new TextEncoder().encode(`data: ${JSON.stringify(event)}\r\n\r\n`);
const sse = body => new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
const createCache = () => {
    const entries = new Map();
    return {
        entries,
        tryLoadLocalCache: async request => ({ entry: entries.get(buildCacheKey(request)) }),
        storeLocalCache: (key, blob) => entries.set(key, { blob }),
    };
};
const settings = { baseUrl: 'https://proxy.test/speech', apiKey: 'proxy-fixture', model: 'proxy-model', speechApi: SPEECH_APIS.auto };
const official = { ...settings, baseUrl: '' };

test('Google model discovery follows pages and preserves aliases without changing the saved model', async t => {
    const newSettings = {};
    normalizeSettings(newSettings);
    assert.equal(newSettings.model, 'gemini-3.8-flash-tts');
    const saved = { ...official, model: 'gemini-3.8-flash-lite-tts' };
    normalizeSettings(saved);
    const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
        const endpoint = new URL(url);
        assert.equal(endpoint.origin + endpoint.pathname, 'https://generativelanguage.googleapis.com/v1beta/models');
        assert.equal(init.method, 'GET');
        assert.equal(init.headers['x-goog-api-key'], saved.apiKey);
        assert.equal(init.redirect, 'error');
        assert.equal(endpoint.searchParams.has('key'), false);
        return endpoint.searchParams.has('pageToken')
            ? Response.json({ models: [{ name: 'models/studio-tts' }, { name: 'models/studio-tts-v2' }] })
            : Response.json({ models: [{ name: 'models/gemini-text' }, { name: 'models/studio-tts' }], nextPageToken: 'next' });
    });
    assert.deepEqual(await listSpeechModels(saved), ['studio-tts', 'studio-tts-v2', 'gemini-text']);
    assert.equal(fetch.mock.callCount(), 2);
    assert.equal(new URL(fetch.mock.calls[1].arguments[0]).searchParams.get('pageToken'), 'next');
    assert.equal(saved.model, 'gemini-3.8-flash-lite-tts');
});

test('featured voices filter by gender together with the keyword', () => {
    const female = recommendedVoices('', 'female');
    const male = recommendedVoices('', 'male');
    assert.equal(female.length + male.length, recommendedVoices('').length);
    assert.ok(female.some(voice => voice.value === 'Kore') && !female.some(voice => voice.value === 'Puck'));
    assert.deepEqual(recommendedVoices('坚定', 'male').map(voice => voice.value), ['Orus', 'Alnilam']);
    assert.deepEqual(recommendedVoices('', 'neutral'), []);
});

test('Gemini keeps custom paths and credentials scoped to the selected endpoint, including directory search', async t => {
    const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({ voices: [
        { id: 'custom', display_name: 'Proxy Voice', gender: 'FEMALE' }, { id: 'other', gender: 'robot' },
    ] }));
    assert.equal(resolveApiBase(''), 'https://generativelanguage.googleapis.com/v1beta');
    assert.equal(resolveApiBase('https://proxy.test/speech/v1beta/'), 'https://proxy.test/speech/v1beta');
    assert.throws(() => resolveApiBase('https://proxy.test/speech?key=value'));
    const result = await searchVoices(settings, { query: 'warm', language: 'en-US', gender: '', pageToken: 'next' });
    assert.deepEqual(result.voices.map(({ value, gender }) => [value, gender]), [['custom', 'female'], ['other', '']]);
    const [url, options] = calls.mock.calls[0].arguments;
    assert.equal(url, 'https://proxy.test/speech/v1beta/voices?type=prebuilt&page_size=50&search=warm&language_code=en-US&page_token=next');
    assert.equal(options.headers.Authorization, 'Bearer ' + settings.apiKey);
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
});

test('official Gemini streams in one request; style stays separate and completed WAV is scoped to the account', async t => {
    let stream;
    const calls = t.mock.method(globalThis, 'fetch', async () => sse(new ReadableStream({
        start(controller) {
            stream = controller;
            const event = encode(audio);
            controller.enqueue(event.slice(0, 12));
            controller.enqueue(event.slice(12));
        },
    })));
    const text = '长'.repeat(3000);
    const options = { speaker: 'custom', emotion: '压低声音' };
    const cache = createCache();
    let firstChunk;
    const chunk = new Promise(resolve => { firstChunk = resolve; });
    const result = synthesize(text, options, { gemini: official }, cache, 'message', firstChunk);
    assert.equal((await chunk).byteLength, 4);
    assert.equal(cache.entries.size, 0);
    stream.enqueue(encode(terminal('completed')));
    const wav = await result;
    assert.equal(wav.type, 'audio/wav');
    assert.equal(Buffer.from(await wav.slice(0, 4).arrayBuffer()).toString(), 'RIFF');
    assert.equal(wav.size, 48);
    assert.equal(await synthesize(text, options, { gemini: official }, cache), wav);
    assert.equal(calls.mock.callCount(), 1);
    const [url, init] = calls.mock.calls[0].arguments;
    assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/interactions');
    const body = JSON.parse(init.body);
    assert.equal(body.model, 'proxy-model');
    assert.equal(body.stream, true);
    assert.deepEqual(body.input[0].content[0], { type: 'text', text, annotations: [{ type: 'speech_metadata', style: options.emotion }] });
    let nextChunk;
    const other = new Promise(resolve => { nextChunk = resolve; });
    const second = synthesize(text, options, { gemini: { ...official, apiKey: 'another-account' } }, cache, 'message', nextChunk);
    await other;
    stream.enqueue(encode(terminal('completed')));
    await second;
    assert.equal(calls.mock.callCount(), 2);
});

test('Gemini does not cache interrupted, truncated or cancelled audio', async t => {
    let request;
    t.mock.method(globalThis, 'fetch', async (_url, { signal }) => sse(new ReadableStream({
        start(controller) {
            request = controller;
            controller.enqueue(encode(audio));
            signal?.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        },
    })));
    const cache = createCache();
    for (const exit of [() => request.close(), () => request.enqueue(encode(terminal('incomplete'))), controller => controller.abort()]) {
        const controller = new AbortController();
        const result = synthesize('文本', { speaker: 'custom', signal: controller.signal }, { gemini: official }, cache, 'message', () => exit(controller));
        await assert.rejects(result);
        assert.equal(cache.entries.size, 0);
    }
});

test('Gemini rejects an incompatible audio declaration before playback or caching', async t => {
    let declaration;
    t.mock.method(globalThis, 'fetch', async () => {
        const event = { ...audio, delta: { ...audio.delta, ...declaration } };
        return sse(new Blob([encode(event), encode(terminal('completed'))]));
    });
    const cache = createCache();
    for (declaration of [
        { mime_type: 'audio/mp3' }, { sample_rate: 16000 }, { channels: 2 },
        { mime_type: 'audio/L16;rate=16000;channels=2' },
        { mime_type: 'audio/L16;rate=24000;channels=2', channels: 1 },
    ]) {
        await assert.rejects(synthesize('文本', { speaker: 'custom' }, { gemini: official }, cache, 'message',
            () => assert.fail('Incompatible audio reached playback')), { code: 'invalid_result' });
        assert.equal(cache.entries.size, 0);
    }
    declaration = { mime_type: 'audio/L16; Rate="24000"; Channels=1', sample_rate: 24000, channels: 1 };
    assert.equal((await synthesize('文本', { speaker: 'custom' }, { gemini: official }, cache)).type, 'audio/wav');
});

test('a New API root lists opaque IDs and speaks the selected ID using the studio wire format', async t => {
    const gateway = { ...settings, baseUrl: 'http://relay.test:3000' };
    const calls = t.mock.method(globalThis, 'fetch', async (url, init) => {
        assert.equal(init.headers.Authorization, 'Bearer ' + settings.apiKey);
        if (init.method === 'GET') {
            assert.equal(url, gateway.baseUrl + '/v1/models');
            return Response.json({ data: [{ id: 'studio/voice' }, { id: 'gemini-tts' }] });
        }
        assert.equal(url, gateway.baseUrl + '/v1beta/models/studio%2Fvoice:generateContent');
        assert.deepEqual(JSON.parse(init.body), {
            contents: [{ role: 'user', parts: [{ text: '你好' }] }],
            generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } } },
        });
        return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ inlineData: {
            mimeType: 'audio/L16;rate=24000', data: 'AAABAA==',
        } }] } }] });
    });
    const models = await listSpeechModels(gateway);
    assert.ok(models.includes('gemini-tts'));
    assert.ok(models.includes('studio/voice'));
    const cache = createCache();
    const options = { speaker: 'Kore', model: 'studio/voice' };
    const wav = await synthesize('你好', options, { gemini: gateway }, cache);
    const differentModel = { ...options, model: 'other' };
    const api = SPEECH_APIS.generateContent;
    assert.notEqual(buildCacheKey({ base: gateway.baseUrl, apiKey: '', api, speech: { ...options, text: '你好' } }),
        buildCacheKey({ base: gateway.baseUrl, apiKey: '', api, speech: { ...differentModel, text: '你好' } }));
    assert.equal(wav.size, 48);
    assert.equal(calls.mock.callCount(), 2);
});

test('gateway WAV playback and replay preserve the file but never play metadata or cache broken audio', async t => {
    // 2 PCM samples and a trailing RIFF metadata chunk, as in the studio recording.
    const wav = Buffer.from('524946463400000057415645666d74201000000001000100c05d000080bb0000020010006461746104000000000001004332504104000000feedabcd', 'hex');
    let data = wav;
    let finishReason = 'STOP';
    const calls = t.mock.method(globalThis, 'fetch', async () => Response.json({ candidates: [{ finishReason, content: { parts: [
        { inlineData: { mimeType: 'audio/wav', data: data.toString('base64') } },
    ] } }] }));
    const cache = createCache();
    const play = (text, chunk) => synthesize(text, { speaker: 'Kore' }, { gemini: settings }, cache, 'message', chunk);
    for (let i = 0; i < 2; i++) {
        const output = [];
        const result = await play('你好', bytes => output.push(...bytes));
        assert.deepEqual(output, [0, 0, 1, 0]);
        assert.deepEqual(Buffer.from(await result.arrayBuffer()), wav);
    }
    assert.equal(calls.mock.callCount(), 1);
    for (const [reason, bytes] of [['MAX_TOKENS', wav], ['STOP', wav.subarray(0, 46)]]) {
        finishReason = reason;
        data = bytes;
        await assert.rejects(play('坏音频', () => assert.fail('Broken audio reached playback')));
        assert.equal(cache.entries.size, 1);
    }
});

// A chosen protocol must survive reload and drive only speech requests; model discovery is unchanged.
test('Gemini speech API override lets custom relays stream via Interactions and official use generateContent without affecting model discovery', async t => {
    const fresh = {};
    assert.equal(normalizeSettings(fresh), true);
    assert.equal(fresh.speechApi, SPEECH_APIS.auto);
    assert.equal(normalizeSettings(fresh), false);
    const manual = { ...fresh, speechApi: SPEECH_APIS.interactions };
    assert.equal(normalizeSettings(manual), false);
    assert.equal(manual.speechApi, SPEECH_APIS.interactions);

    let stream;
    const relay = { ...settings, speechApi: SPEECH_APIS.interactions };
    const calls = t.mock.method(globalThis, 'fetch', async (url, init) => {
        if (init.method === 'GET') {
            assert.equal(url, 'https://proxy.test/speech/v1/models');
            assert.equal(init.headers.Authorization, 'Bearer ' + relay.apiKey);
            return Response.json({ data: [{ id: 'proxy-tts' }] });
        }
        if (url === 'https://proxy.test/speech/v1beta/interactions') {
            assert.equal(init.headers.Authorization, 'Bearer ' + relay.apiKey);
            assert.equal(init.headers.Accept, 'text/event-stream');
            return sse(new ReadableStream({
                start(controller) {
                    stream = controller;
                    controller.enqueue(encode(audio));
                },
            }));
        }
        assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/proxy-model:generateContent');
        assert.equal(init.headers['x-goog-api-key'], official.apiKey);
        return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ inlineData: {
            mimeType: 'audio/L16;rate=24000', data: 'AAABAA==',
        } }] } }] });
    });

    assert.deepEqual(await listSpeechModels(relay), ['proxy-tts']);
    const cache = createCache();
    let firstChunk;
    const chunked = new Promise(resolve => { firstChunk = resolve; });
    const streamed = synthesize('你好', { speaker: 'Kore', emotion: '轻声' }, { gemini: relay }, cache, 'message', firstChunk);
    assert.equal((await chunked).byteLength, 4);
    assert.equal(cache.entries.size, 0);
    stream.enqueue(encode(terminal('completed')));
    assert.equal((await streamed).size, 48);

    const officialGenerate = { ...official, speechApi: SPEECH_APIS.generateContent };
    assert.equal((await synthesize('你好', { speaker: 'Kore' }, { gemini: officialGenerate }, cache)).size, 48);
    assert.equal(calls.mock.callCount(), 3);
});

// Keys generated before the protocol became selectable; changing one buys the same audio twice.
test('recordings made before the speech API option keep their keys; the other protocol caches separately', () => {
    const official = resolveApiBase('');
    const custom = resolveApiBase(settings.baseUrl);
    const speech = { model: 'proxy-model', voice: 'Kore', text: '你好', style: '' };
    const key = (base, api) => buildCacheKey({ base, apiKey: 'k', api, speech });
    assert.equal(key(official, SPEECH_APIS.interactions), 'tts:gemini:08fe0c1090cb1d9c3c2748c479bb278ebb9a7938024bb12f7a0c34efc65f2ced');
    assert.equal(key(custom, SPEECH_APIS.generateContent), 'tts:gemini:a461bbb4a7223372e6e27c914206e005971a2b91fd1c8c23013f6e68e620660f');
    assert.notEqual(key(official, SPEECH_APIS.generateContent), key(official, SPEECH_APIS.interactions));
    assert.notEqual(key(custom, SPEECH_APIS.interactions), key(custom, SPEECH_APIS.generateContent));
});

// A protocol failure must cost exactly one request and say which interface to change.
test('Gemini fails directly on the chosen speech API without retrying or falling back to another interface', async t => {
    let reply;
    const calls = t.mock.method(globalThis, 'fetch', async () => reply());
    const cache = createCache();
    const relay = { gemini: { ...settings, speechApi: SPEECH_APIS.interactions } };

    reply = () => new Response('not found', { status: 404 });
    await assert.rejects(synthesize('你好', { speaker: 'Kore' }, relay, cache), error => error.status === 404);
    assert.equal(calls.mock.callCount(), 1);
    assert.equal(calls.mock.calls[0].arguments[0], 'https://proxy.test/speech/v1beta/interactions');

    reply = () => new Response('not implemented', { status: 501 });
    await assert.rejects(synthesize('你好', { speaker: 'Kore' }, { gemini: { ...official, speechApi: SPEECH_APIS.generateContent } }, cache),
        error => error.status === 501);
    assert.equal(calls.mock.callCount(), 2);
    assert.equal(calls.mock.calls[1].arguments[0], 'https://generativelanguage.googleapis.com/v1beta/models/proxy-model:generateContent');

    // Answered in the other protocol: distinct from broken audio, so the user knows to switch interfaces.
    reply = () => Response.json({ candidates: [] });
    await assert.rejects(synthesize('你好', { speaker: 'Kore' }, relay, cache), { message: COPY.speechApiMismatch(SPEECH_APIS.interactions) });
    reply = () => new Response('{}', { headers: { 'Content-Type': 'text/html' } });
    await assert.rejects(synthesize('你好', { speaker: 'Kore' }, relay, cache), { code: 'invalid_result' });
    assert.equal(calls.mock.callCount(), 4);
    assert.equal(cache.entries.size, 0);
});

// A live preview must play before completion, and Stop must cancel the paid request.
test('Gemini settings preview plays the first Interactions chunk and cancels the open stream without saving audio', { timeout: 3000 }, async t => {
    const audioContext = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
    let played = 0;
    globalThis.AudioContext = function () {
        return {
            state: 'running', currentTime: 0,
            resume: async () => {}, close: async () => {},
            createBuffer: (_channels, count, rate) => ({ duration: count / rate, getChannelData: () => new Float32Array(count) }),
            createBufferSource: () => ({ playbackRate: {}, connect() {}, disconnect() {}, stop() {}, start() { played++; } }),
        };
    };
    t.after(() => {
        if (audioContext) Object.defineProperty(globalThis, 'AudioContext', audioContext);
        else delete globalThis.AudioContext;
    });

    let signal;
    let cancelled;
    const upstreamCancelled = new Promise(resolve => { cancelled = resolve; });
    const calls = t.mock.method(globalThis, 'fetch', async (url, init) => {
        assert.equal(url, 'https://proxy.test/speech/v1beta/interactions');
        assert.deepEqual(JSON.parse(init.body).generation_config.speech_config, [{ voice: 'Kore' }]);
        signal = init.signal;
        return sse(new ReadableStream({
            start(controller) {
                controller.enqueue(encode(audio));
                signal.addEventListener('abort', () => { controller.error(signal.reason); cancelled(); }, { once: true });
            },
        }));
    });
    const config = { gemini: { ...settings, speechApi: SPEECH_APIS.interactions } };
    const cache = {
        tryLoadLocalCache() { return null; },
        storeLocalCache: t.mock.fn(),
    };
    const external = createTtsExternalSynthesis({
        isEnabled: () => true,
        synthesize: (text, options, purpose, append) => synthesize(text, options, config, cache, purpose, append),
    });
    const preview = createSettingsPreview({ synthesize: external.synthesize, pcmSampleRate: previewPcmSampleRate, describeError });
    t.after(() => { preview.stop(); external.dispose(); });
    const messages = [];
    let started;
    const playing = new Promise(resolve => { started = resolve; });
    await preview.start({ text: '你好', speaker: 'Kore', previewId: 'sample' }, config, (type, payload) => {
        messages.push([type, payload]);
        if (payload.state === 'playing') started();
    });
    await playing;
    assert.equal(played, 1);
    assert.equal(signal.aborted, false);
    preview.stop();
    await upstreamCancelled;
    assert.equal(calls.mock.callCount(), 1);
    assert.equal(cache.storeLocalCache.mock.callCount(), 0);
    assert.deepEqual(messages, [['test-state', { previewId: 'sample', state: 'playing' }]]);
});
