import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { createAmbience, cues, sceneAt, speaking, smoothLoop, storeSound } from '../studio/ambience.js';
import { compile } from '../studio/engine.js';
import { historyKey, lyric, sourceKey } from '../studio/script.js';
import { playbackKey } from '../studio/drafts.js';
import { searchSounds, fetchPreview } from '../studio/freesound.js';
import { saveTake, readReply, watchPage } from '../studio/recordings/store.js';

test('stable replay survives unrelated configuration changes while scope and privacy masks partition the same floor', () => {
    const message = { mes: '春天。\n夏天。', swipe_id: 5 };
    const context = { chatId: 'test', characterId: 8, groupId: null, messageId: 1, message };
    const source = sourceKey(context);
    const key = playbackKey(source, {});
    for (let i = 0; i < 128; i++) {
        const config = { studio: { provider: String(i), prefetch: !!(i % 2), agent: { templateIndex: i, languageMode: String(i) },
            voices: { characters: [{ name: '甲' + i, language: i % 2 ? 'zh' : 'ko' }] } } };
        assert.equal(playbackKey(source, config), key);
        assert.notEqual(playbackKey(source, { ...config, skipRanges: [{ start: String(i), end: 'end' }] }), key);
        assert.notEqual(historyKey({ ...context, chatId: String(i) }), historyKey(context));
        assert.notEqual(playbackKey(sourceKey({ ...context, messageId: i + 2 }), config), key);
    }
});

test('exhaustive four-row timelines obey last event, manual pin, stop, inactive states and speaker identity', () => {
    const a = { cue: 'breath', roleId: 'a', speaker: '兰' }, b = { cue: 'panting', roleId: 'b', speaker: '兰' };
    const scenes = [undefined, a, b, { cue: 'stop' }];
    for (let bits = 0; bits < 256; bits++) {
        const rows = Array.from({ length: 4 }, (_, i) => ({ ambience: scenes[(bits >> (i * 2)) & 3] }));
        let expected = null;
        for (let index = 0; index < 4; index++) {
            const event = rows[index].ambience;
            if (event) expected = event.cue === 'stop' ? null : event;
            for (const status of ['paused', 'ended', 'error', 'idle', 'blocked', 'extracting', 'playing', 'sending', 'waiting']) {
                const active = ['playing', 'sending', 'waiting'].includes(status);
                assert.equal(sceneAt({ rows, index, status }), active ? expected : null);
                assert.equal(sceneAt({ rows, index, status }, b), active ? b : null);
            }
        }
    }
    for (let mask = 0; mask < 16; mask++) {
        const parts = Array.from({ length: 4 }, (_, i) => mask & (1 << i) ? a : b);
        assert.equal(speaking(a, { parts }), !!mask);
        assert.equal(speaking(b, { parts }), mask < 15);
    }
});

test('bounded fade never overshoots audio and rejoins the next frame, including short stereo clips', () => {
    for (let n = 2; n < 1050; n += 7) {
        const channels = [1, 2].map(c => Float32Array.from({ length: n }, (_, i) => Math.sin(c * i / n * 9)));
        const before = channels.map(a => a.slice());
        const frames = Math.round(smoothLoop({ length: n, sampleRate: 1000, numberOfChannels: 2, getChannelData: i => channels[i] }) * 1000);
        if (!frames) continue;
        for (const [i, channel] of channels.entries()) {
            assert.equal(channel.at(-1), before[i][frames - 1]);
            assert.equal(channel[frames], before[i][frames]);
            assert.ok(channel.every(x => Math.abs(x) <= 1));
        }
    }
});

test('obsolete lead-ins stay out of all engines, explicit loop presets each reuse a single paid request', async t => {
    const row = { text: '停一下。', leadCue: 'oho' };
    for (const provider of ['fish', 'gemini', 'doubao']) {
        const result = compile(row, { provider }, { fish: { model: 'drama-3' } });
        assert.equal(result.text, row.text);
        assert.equal(lyric(row.text), '停一下。');
    }
    const sent = [];
    const ambience = { enabled: true, intimateAmbience: false };
    const manager = createAmbience({
        getConfig: () => ({ studio: { ambience } }),
        characters: () => [{ id: 'a', name: '兰' }],
        resolve: async () => ({ provider: 'fish', voiceId: 'a'.repeat(32) }),
        async request(line, voice) {
            const compiled = compile(line, voice, {});
            return { synthesize() { sent.push(compiled); return new Blob(['audio']); } };
        },
    });
    t.after(() => manager.dispose());
    const signal = new AbortController().signal;
    for (const cue of Object.keys(cues)) {
        const scene = { speaker: '兰', roleId: 'a', cue };
        const first = await manager.generate(scene, signal);
        assert.equal(first.id, (await manager.generate(scene, signal)).id);
        assert.equal(sent.at(-1).model, 'drama-3');
        assert.match(sent.at(-1).text, /\[.*\]/);
    }
    assert.equal(sent.length, Object.keys(cues).length);
    await storeSound({ roleId: 'other', name: '禁用角色' }, new Blob(['test']));
    assert.equal((await manager.context()).ambienceAssets.length, 0);
    ambience.intimateAmbience = true;
    const catalog = await manager.context();
    assert.deepEqual(new Set(catalog.ambienceAssets.map(a => a.cue)), new Set(Object.keys(cues)));
    assert.doesNotMatch(JSON.stringify(catalog), /禁用角色|phoneme_start|https:|apiKey/);
});

test('Freesound authentication goes only to search, never to CDN, filenames, Agent or arbitrary hosts', async t => {
    const token = 'DO_NOT_FORWARD';
    const seen = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        seen.push([url, init]);
        if (seen.length > 1) return new Response(new Blob(['audio'], { type: 'audio/mpeg' }));
        return Response.json({ results: ['cdn.freesound.org', 'freesound.org.invalid', 'fake.test', 'freesound.org@fake.test']
            .map(host => ({ name: 'Rain', url: 'https://freesound.org/s/1/', previews: { 'preview-hq-mp3': 'https://' + host + '/file.mp3' } })) });
    });
    const items = await searchSounds('rain & wind', token);
    assert.equal(items.length, 1);
    assert.equal(seen[0][1].headers.Authorization, 'Token ' + token);
    assert.ok(!seen[0][0].includes(token));
    assert.equal((await fetchPreview(items[0])).size, 5);
    assert.ok(!JSON.stringify([seen[1], items]).includes(token));
    await assert.rejects(fetchPreview({ preview: 'http://example.net/' }));
    assert.equal(seen.length, 2);
});

test('history contains the adopted takes of one conversation, cache retains every sampled variant', async t => {
    const page = chatKey => new Promise((resolve, reject) => {
        const sub = watchPage({ query: t.name, page: 1, pageSize: 200, chatKey }, rows => { sub.unsubscribe(); resolve(rows); }, reject);
    });
    for (let i = 0; i < 4; i++) {
        const chatKey = t.name + i;
        for (const index of [2, 0, 1]) {
            for (let version = 1; version <= 3; version++) {
                await saveTake({ sourceId: chatKey, index, start: index, total: 3, text: t.name,
                    requestKey: 'req', blob: new Blob(['clip']), chatKey: version === 1 ? undefined : chatKey });
            }
        }
        await readReply(chatKey, chatKey);
        const { rows } = await page(chatKey);
        assert.deepEqual(rows.map(r => r.index), [0, 1, 2]);
        assert.ok(rows.every(r => r.version === 3 && r.chatKey === chatKey));
    }
    await wait(0);
    assert.equal((await page()).total, 36);
});
