import assert from 'node:assert/strict';
import test from 'node:test';
import 'fake-indexeddb/auto';
import { mixPerformance, preparePerformance } from '../studio/performance.js';
import { compile } from '../studio/engine.js';
import { readStem, saveTake, deleteTakes, readReply } from '../studio/recordings/store.js';
import { gapCharacters, readingClock } from '../studio/pacing.js';
import { draftKey } from '../studio/drafts.js';
import { splitParagraph } from '../studio/segments.js';
import { readTtsConfig } from '../tts-config.js';

test('reading clock uses visible narration only and waits for the next line to re-enter the window', () => {
    const source = '前<think>不读</think>中间的十个字只读这些。<x>过滤</x>后';
    const chars = gapCharacters(source, { end: 1 }, { start: source.length - 1 }, [{ start: '<x>', end: '</x>' }]);
    assert.equal(chars, 10);
    const timed = readingClock(chars, { readingSpeed: 300 }, 0, null);
    assert.equal(timed(1000, null), 0.5);
    assert.equal(timed(2000, null), 0);
    const visible = readingClock(chars, { readingDelay: 2 }, 0, 500);
    assert.equal(visible(9000, 500), 1);
    assert.ok(visible(10000, 120) < visible(11000, 400));
    assert.equal(visible(12000, 0), 0.22);
    assert.equal(visible(13000, 0), 0.11);
    assert.ok(visible(14000, 40) > 0.22);
    assert.equal(visible(15000, 0), 0.22);
    assert.equal(visible(17000, 0), 0);
});

test('manual language edits produce new scripts, learning, gain and pacing do not', () => {
    const key = studio => draftKey('test', { studio });
    const character = { name: '琴', language: 'ja', provider: 'fish', learned: true };
    const studio = { voices: { characters: [character] }, pacing: 'manual', normalize: true };
    assert.equal(key({}), key(studio));
    character.learned = false;
    const first = key(studio);
    assert.notEqual(key({}), first);
    assert.notEqual(key({ ...studio, agent: { languageMode: 'off' } }), first);
    assert.notEqual(key({ ...studio, agent: { includeThoughts: true } }), first);
    character.ignoreTranslation = true;
    assert.notEqual(key(studio), first);
    const second = key(studio);
    character.languageBindings = { en: { fish: { voiceId: 'test' } } };
    assert.notEqual(key(studio), second);
});

test('old 4096 default follows new local generation limit without changing shared or later custom presets', () => {
    const preset = size => ({ provider: 'openai-compatible', maxTokens: size });
    const provider = { settingsKey: 'fish', normalizeSettings: () => false };
    const stored = { studio: { agent: { apiPresets: [preset(4096), preset(8192), { provider: 'shared', maxTokens: 4096 }] } } };
    const { config } = readTtsConfig(stored, provider);
    assert.deepEqual(config.studio.agent.apiPresets.map(p => p.maxTokens), [undefined, 8192, 4096]);
    config.studio.agent.apiPresets[0].maxTokens = 4096;
    assert.equal(readTtsConfig(config, provider).config.studio.agent.apiPresets[0].maxTokens, 4096);
});

const samples = data => ({ length: data.length, sampleRate: 48000, numberOfChannels: 1, getChannelData: () => data });

test('chorus is simultaneous with independent stereo balance and no clipping, thought has a tail', () => {
    const mixed = mixPerformance([samples([1, 1]), samples([1, 0, 1])], 0);
    const left = mixed.getChannelData(0), right = mixed.getChannelData(1);
    assert.equal(mixed.length, 3);
    assert.ok(left[0] > left[1] && left[0] <= 0.921);
    assert.ok(left[1] > right[1] && left[2] < right[2]);
    const dry = samples([0.4, 0, 0]);
    const wet = mixPerformance([dry], 40);
    assert.equal(wet.length, 48003);
    assert.ok(wet.getChannelData(0).slice(1300).some(n => n > 0));
    assert.equal(mixPerformance([dry], 0).length, 3);
});

test('multiple translations produce one mixed take; original voices are individually retained and cleaned', async t => {
    const original = globalThis.OfflineAudioContext;
    globalThis.OfflineAudioContext = class {
        async decodeAudioData(data) { return samples(new Uint8Array(data)); }
    };
    t.after(() => {
        if (original) globalThis.OfflineAudioContext = original;
        else delete globalThis.OfflineAudioContext;
    });
    const parts = [{ text: '出发！', language: 'zh', speaker: '兰' }, { text: 'Go!', language: 'en', speaker: '玛丽娜' }];
    const group = { speaker: '合唱', text: parts[0].text, parts };
    const requests = [];
    const resolve = async row => ({ provider: 'fish', speaker: row.speaker, voiceId: row.speaker + '-voice' });
    const request = async (row, voice) => ({
        ...compile(row, voice, {}),
        synthesize: async (signal, fresh) => {
            requests.push([row.text, voice.voiceId, fresh]);
            return new Blob([new Uint8Array([0, 1, 0, 1])]);
        },
    });
    const { signal } = new AbortController();
    const { api, voice } = await preparePerformance(group, {}, resolve, request, signal);
    assert.equal(voice.speaker, '合唱');
    const blob = await api.synthesize(signal, true);
    assert.deepEqual(requests, [['出发！', '兰-voice', true], ['Go!', '玛丽娜-voice', true]]);
    assert.equal(blob.type, 'audio/wav');
    assert.equal(blob.size, 44 + 4 * 4);
    const take = await saveTake({ ...voice, stems: api.stems, sourceId: t.name, requestKey: api.requestKey, index: 0, total: 1, blob });
    const [saved] = await readReply(t.name);
    assert.equal(saved.stems[1].speaker, '玛丽娜');
    assert.equal(saved.stems[0].blob, undefined);
    assert.equal((await readStem(take.id, 1)).size, 4);
    assert.equal(take.size, blob.size + 8);
    await deleteTakes([take.id]);
    await assert.rejects(readStem(take.id, 1), /清理/);
    const long = { ...parts[0], text: '很长。'.repeat(600) };
    const uncut = { text: long.text, parts: [long, parts[1]] };
    assert.equal(splitParagraph(uncut).length, 1);
    const chunks = [];
    await preparePerformance(uncut, {}, resolve, async (part, v) => {
        chunks.push(part.text);
        return request(part, v);
    }, signal);
    assert.ok(chunks.every(text => text.length <= 800));
    assert.equal(chunks.join(''), long.text + parts[1].text);
});
