import assert from 'node:assert/strict';
import test from 'node:test';
import { enqueueMessage, normalizeSettings, playbackPreferences, setLiveSpeed, speedPatch } from '../providers/doubao/adapter.js';
import { prepareTtsRequest, speedToSpeechRate } from '../providers/doubao/request.js';
import { normalizeSpeed } from '../providers/doubao/speed.js';
import { buildTtsV3Body } from '../providers/doubao/request-body.js';
import { buildSeed3Body, SEED3_MODEL } from '../providers/doubao/seed3.js';
import { makeRequest } from '../studio/engine.js';

const fixture = speechRate => ({ volc: { speechRate, appId: 'fixture', accessKey: 'fixture', seed3ApiKey: 'fixture' } });

test('legacy percentages, absent fields and blank input become a safe multiplier before range controls or requests', () => {
    for (const [value, expected] of [
        ...[undefined, null, '', '   ', 'NaN', false, NaN, Infinity, -100, 101, {}, 0, '0'].map(v => [v, 1]),
        [-50, .5], [-20, .8], ['-20', .8], ['15', 1.15], [100, 2], ['0.5', .5], [1.25, 1.25],
    ]) {
        const config = fixture(value);
        assert.equal(normalizeSpeed(value), expected);
        assert.equal(playbackPreferences(config).speed, expected);
        assert.equal(speedPatch(value).volc.speechRate, expected);
        normalizeSettings(config.volc);
        normalizeSettings(config.volc);
        assert.equal(config.volc.speechRate, expected);
        assert.equal(prepareTtsRequest(config, '你好', { speaker: 'female_1' }).speed, expected);
    }
});

test('all hundredth-step multipliers from 0.5 to 2 remain stable across trial, V3 and Seed 3 requests', () => {
    for (let n = 50; n <= 200; n++) {
        const speed = n / 100;
        const config = fixture(speed);
        const v3 = prepareTtsRequest(config, '问候', { speaker: 'auth-example' });
        const seed3 = prepareTtsRequest(config, '问候', { speaker: 'seed-example', resourceId: SEED3_MODEL });
        assert.equal(buildTtsV3Body(v3).req_params.audio_params.speech_rate, n - 100);
        assert.equal(buildSeed3Body(seed3).voice_settings.speed, speed);
        assert.equal(prepareTtsRequest(config, '问候', { speaker: 'female_1' }).speed, speed);
        assert.equal(speedToSpeechRate(String(speed)), n - 100);
        assert.equal(prepareTtsRequest(config, '问候', { speaker: 'auth-example', speechRate: 0 }).speechRate, 0);
    }
});

test('Studio compiles mixed voices at their own rate; zero, blank and 1x share a cache key, explicit 0.5 remains distinct', async () => {
    for (const [voiceId, resourceId, field] of [['female_1', '', 'freeSpeed'], ['auth-example', 'seed-tts-2.0', 'speechRate'],
        ['multi_female_tuanzi_v3_uranus_bigtts', SEED3_MODEL, 'speed']]) {
        let normal;
        for (const raw of [1, undefined, null, '', 0, '0', .5, 1.2]) {
            let observed;
            const cache = () => ({
                tryLoadLocalCache(params) {
                    observed = params[field];
                    return { entry: { blob: new Blob(['offline']) } };
                },
            });
            const cfg = { ...fixture(raw), studio: { rate: 1.25 }, fish: { speed: .5 } };
            const voice = { provider: 'doubao', voiceId, resourceId };
            const request = await makeRequest({ text: '同一段话。' }, voice, cfg, cache);
            await request.synthesize(new AbortController().signal);
            const speed = raw === .5 || raw === 1.2 ? raw : 1;
            assert.equal(observed, field === 'speechRate' ? Math.round(100 * speed) - 100 : speed);
            assert.equal(cfg.volc.speechRate, raw);
            normal ??= request.requestKey;
            assert.equal(request.requestKey === normal, speed === 1);
        }
    }
});

test('legacy mixed queue previews relative to the existing recording and never changes the next item playback rate', async () => {
    const queue = [];
    const player = { playbackRate: 1, enqueue(item) { queue.push(item); return true; } };
    const segments = [
        { text: '你好', resolvedSpeaker: 'auth-example', resolvedSource: 'auth' },
        { text: '晚安', resolvedSpeaker: 'female_1', resolvedSource: 'free' },
    ];
    for (const speed of [1, .5, .7, 1.2]) {
        await enqueueMessage({ segments, messageId: 2, batchId: 3, config: fixture(speed), player,
            cache: { tryLoadLocalCache: () => ({ entry: { blob: new Blob(['offline']) } }) },
            updateState() {}, signal: new AbortController().signal });
        assert.equal(queue.length, 2);
        while (queue.length) {
            player.currentItem = queue.shift();
            assert.equal(player.currentItem.synthesisRate, speed);
            player.currentAudio = { playbackRate: player.playbackRate };
            assert.equal(player.currentAudio.playbackRate, 1);
            for (const desired of [1, .5, .7, 1.2]) {
                setLiveSpeed(player, desired);
                assert.ok(Math.abs(speed * player.currentAudio.playbackRate - desired) < 1e-8);
                assert.equal(player.playbackRate, 1);
            }
        }
    }
});
