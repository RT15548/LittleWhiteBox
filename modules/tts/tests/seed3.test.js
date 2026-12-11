import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import { buildSeed3Body, SEED3_MAX_TEXT, SEED3_MODEL, splitSeed3Text, synthesizeSeed3 } from '../providers/doubao/seed3.js';
import { readTtsVoices } from '../providers/doubao/voices.js';
import { buildSynthesizeParams, prepareTtsRequest } from '../providers/doubao/request.js';
import { inferResourceIdBySpeaker, VOICE_DATA } from '../providers/doubao/catalog.js';

const speaker = 'multi_male_lubanqihao_v3_uranus_bigtts';
const oldSpeaker = 'zh_female_vv_uranus_bigtts';
const makeConfig = volc => ({ volc: { defaultSpeaker: 'female_1', ...volc, mySpeakers: [
    { value: oldSpeaker, name: '旧旁白' }, { value: speaker, name: '新旁白' },
    { value: 'MyVoice', resourceId: SEED3_MODEL },
] } });

test('aliases, official voices and explicit clones route to the right credential without switching defaults', () => {
    const legacy = makeConfig({ appId: 'legacy-id', accessKey: 'legacy-key' });
    const seed3 = makeConfig({ seed3ApiKey: 'seed3-key' });
    assert.equal(inferResourceIdBySpeaker(speaker, 'seed-tts-2.0'), SEED3_MODEL);
    const presetIds = VOICE_DATA.filter(voice => voice.resourceId === SEED3_MODEL).map(voice => voice.value);
    assert.ok(presetIds.includes(speaker));
    assert.equal(new Set(presetIds).size, presetIds.length);
    assert.equal(prepareTtsRequest(legacy, 'abc', { speaker: '旧旁白' }).resourceId, 'seed-tts-2.0');
    assert.equal(prepareTtsRequest(seed3, 'abc', { speaker: 'MyVoice' }).resourceId, SEED3_MODEL);
    assert.throws(() => prepareTtsRequest(legacy, 'abc', { speaker }), { code: 'not_configured' });
    assert.throws(() => prepareTtsRequest(seed3, 'abc', { speaker: oldSpeaker }), { code: 'not_configured' });
    assert.equal(prepareTtsRequest(seed3, 'abc').providerMode, 'free');
    const { voices, defaultVoice } = readTtsVoices(seed3);
    assert.equal(defaultVoice, 'female_1');
    assert.equal(voices.find(voice => voice.id === speaker).available, true);
    assert.equal(voices.find(voice => voice.id === oldSpeaker).available, false);
    assert.equal(JSON.stringify(voices).includes('seed3-key'), false);
});

test('SeedTTS 3.0 does not silently send legacy-only options or lose language and delivery instructions', () => {
    const config = makeConfig({ seed3ApiKey: 'seed3-key' });
    const params = prepareTtsRequest(config, '今天出门啦', {
        speaker: '新旁白', language: 'zh-CN-x-sichuan', speed: 1.25, emotion: 'happy', contextTexts: ['轻柔地读'],
    });
    const body = buildSeed3Body(params);
    assert.equal(body.language_code, 'zh-CN-x-sichuan');
    assert.equal(body.voice_settings.speed, 1.25);
    assert.match(body.voice_settings.instructions[0], /happy.*\n轻柔地读/u);
    assert.equal(body.output_format.format, 'mp3');
    assert.equal(buildSeed3Body(prepareTtsRequest(config, 'x', { speaker, language: 'en-US' })).language_code, 'en');
    assert.throws(() => prepareTtsRequest(config, 'x', { speaker, cacheConfig: { use_cache: true } }),
        { code: 'unsupported_field', field: 'cacheConfig' });
    assert.throws(() => prepareTtsRequest(config, 'x', { speaker, format: 'wav' }),
        { code: 'unsupported_field', field: 'format' });
});

test('the active voice owns its version even when upgrading a save with a stale default version', () => {
    const config = makeConfig({ defaultSpeaker: oldSpeaker, defaultResourceId: SEED3_MODEL, appId: 'legacy-id', accessKey: 'legacy-key' });
    assert.equal(prepareTtsRequest(config, 'abc').resourceId, 'seed-tts-2.0');
    assert.equal(readTtsVoices(config).voices.find(voice => voice.id === oldSpeaker).available, true);
});

test('an invalid saved SeedTTS language cannot reach a paid request unless explicitly overridden', () => {
    const config = makeConfig({ defaultSpeaker: speaker, seed3ApiKey: 'seed3-key', explicitLanguage: 'zh-CM' });
    assert.throws(() => buildSynthesizeParams({ text: 'abc', speaker, resourceId: SEED3_MODEL }, config),
        { code: 'invalid_request', field: 'explicitLanguage' });
    assert.throws(() => prepareTtsRequest(config, 'abc'), { code: 'invalid_request', field: 'explicitLanguage' });
    assert.equal(buildSeed3Body(prepareTtsRequest(config, 'abc', { language: '' })).language_code, 'auto');
    assert.throws(() => prepareTtsRequest(config, 'abc', { language: 'zh-CN-x-sichun' }),
        { code: 'invalid_request', field: 'language' });
});

test('a disabled SillyTavern proxy reports its missing configuration, separately from an upstream 404', async t => {
    const original = globalThis.fetch;
    t.after(() => { globalThis.fetch = original; });
    const params = { speaker, text: 'abc' };
    globalThis.fetch = async () => new Response('CORS proxy is disabled. Enable it in config.yaml or use the --corsProxy flag.', { status: 404 });
    await assert.rejects(synthesizeSeed3(params, {}), { code: 'not_configured', field: 'enableCorsProxy' });
    globalThis.fetch = async () => Response.json({ event: 'error', error: { type: 'not_found' } }, { status: 404 });
    await assert.rejects(synthesizeSeed3(params, {}), error => error.status === 404 && !error.field);
});

test('a long floor keeps all text in order and never splits Unicode surrogate pairs', () => {
    const text = '字'.repeat(SEED3_MAX_TEXT - 1) + '🙂' + '尾'.repeat(17);
    const chunks = splitSeed3Text(text);
    assert.equal(chunks.join(''), text);
    assert.ok(chunks.every(chunk => chunk.length <= SEED3_MAX_TEXT));
    assert.ok(chunks[1].startsWith('🙂'));
});

test('streaming decodes arbitrary HTTP fragments; cancellation, provider error and incomplete audio cannot report completion', async t => {
    const original = globalThis.fetch;
    t.after(() => { globalThis.fetch = original; });
    const key = 'fixture-only';
    const params = { speaker: 'Clone/id', text: '测试' };
    const headers = { 'X-Api-Key': key };
    const audio = { event: 'audio', audio: btoa('part') };
    const final = { event: 'final', reason: 'TTS_STREAM_FINAL_REASON_CLOSED' };
    function respond(events) {
        return async (url, request) => {
            assert.ok(decodeURIComponent(url.slice('/proxy/'.length)).endsWith('/Clone%2Fid/streaming'));
            assert.equal(request.headers['X-Api-Key'], key);
            assert.equal(JSON.parse(request.body).text, params.text);
            const data = new TextEncoder().encode(events.map(event => JSON.stringify(event)).join('\n'));
            return new Response(new ReadableStream({
                start(controller) {
                    for (let i = 0; i < data.length; i += 7) controller.enqueue(data.subarray(i, i + 7));
                    controller.close();
                },
            }));
        };
    }
    const received = [];
    globalThis.fetch = respond([{ event: 'ready' }, audio, { event: 'audio', audio: btoa(' two') }, final]);
    await synthesizeSeed3(params, headers, { onChunk: bytes => received.push(Buffer.from(bytes)) });
    assert.equal(Buffer.concat(received).toString(), 'part two');
    const controller = new AbortController();
    await assert.rejects(synthesizeSeed3(params, headers, { signal: controller.signal, onChunk: () => controller.abort() }),
        { name: 'AbortError' });
    for (const events of [[audio], [final], [audio, { ...final, reason: 'failure' }]]) {
        globalThis.fetch = respond(events);
        await assert.rejects(synthesizeSeed3(params, headers), { code: 'invalid_result' });
    }
    globalThis.fetch = respond([audio, { event: 'error', error: { type: 'authorization_error', message: key } }]);
    await assert.rejects(synthesizeSeed3(params, headers), error => !error.message.includes(key) && /权限/u.test(error.message));
});
