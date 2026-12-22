import 'fake-indexeddb/auto';
import Dexie from '../../../libs/dexie.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareEffect } from '../studio/sound-timeline.js';
import { soundLibrary, storeSound } from '../studio/sound-library.js';
import { useLocalSamples } from './studio-sample-fixture.js';
import { pickSound } from '../studio/freesound.js';

test('no API key is needed to replace the old rain and door picks, even by old ID', async t => {
    useLocalSamples(t);
    const signal = new AbortController().signal;
    const api = soundLibrary({ prefs: () => ({ enabled: true }), characters: () => [] });
    const settings = await api.context();
    assert.equal(settings.remoteSounds, false);
    assert.equal(settings.autoSearch, true);
    const cases = [['heavy rain on metal roof', 'loop', 'rain'], ['two heavy knocks on wooden door', 'once', 'knock'],
        ['old wooden door creak', 'once', 'open'], ['wooden door closing thud', 'once', 'close']];
    for (const [keyword, kind, key] of cases) {
        const auto = await api.locate({ keyword, kind, cue: 'search' }, signal);
        const id = 'builtin:' + key;
        assert.equal(auto.id, id);
        assert.equal((await api.locate({ assetId: id, kind, cue: 'asset', authored: true }, signal)).id, id);
        assert.ok((await api.read(id, signal)).size > 5000);
    }
    // A matching catalog entry chosen automatically must remain directly
    // accessible when the user explicitly selects that original recording.
    const saved = await storeSound({ name: 'Door Open Close Heavy Wooden', keyword: cases.at(-1)[0], kind: 'once' }, new Blob(['old']));
    const db = new Dexie('xb-tts-sound-library');
    await db.open();
    try { await db.table('catalog').update(saved.id, { source: 'freesound' }); }
    finally { db.close(); }
    const old = { cue: 'asset', assetId: saved.id, kind: 'once' };
    assert.equal((await api.locate(old, signal)).id, 'builtin:close');
    assert.equal(api.allowed(old, saved), true);
    assert.equal((await api.locate({ ...old, authored: true }, signal)).id, saved.id);
    await api.remove(saved.id);
});

test('legacy role beds stay available to manual playback, never charged on automatic replay', async t => {
    const seen = useLocalSamples(t);
    const prefs = { enabled: true };
    const api = soundLibrary({ prefs: () => prefs, characters: () => [] });
    const signal = new AbortController().signal;
    for (const cue of ['breath', 'panting', 'moan', 'intense', 'oho', 'mixed']) {
        const event = { speaker: '兰', cue, kind: 'loop' };
        assert.equal(await api.locate(event, signal), null);
        assert.equal(api.allowed({ ...event, authored: true }), true);
        assert.equal(api.allowed({ ...event, manual: true }), true);
        assert.equal(api.allowed({ ...event, vocalScene: 'intimate' }), false);
    }
    assert.equal(api.allowed({ cue: 'asset' }, { name: '喘息.wav' }), false);
    prefs.intimateAmbience = true;
    assert.equal(api.allowed({ cue: 'panting', vocalScene: 'intimate' }), true);
    assert.equal(api.allowed({ cue: 'panting' }), false);
    for (const enabled of [true, false]) {
        prefs.intimateAmbience = enabled;
        for (const vocalScene of ['neutral', 'fear', undefined]) {
            for (const cue of ['fear', 'breath', 'panting']) {
                assert.equal(await api.locate({ cue, vocalScene, speaker: '兰' }, signal), null);
            }
        }
        assert.equal(api.allowed({ cue: 'search', keyword: 'breathing' }), false);
        assert.equal(api.allowed({ cue: 'asset' }, { name: '呼吸.wav' }), false);
        assert.equal(api.allowed({ cue: 'breath', vocalScene: 'intimate' }), enabled);
        assert.equal(api.allowed({ cue: 'fear', vocalScene: 'intimate' }), false);
    }
    assert.deepEqual(seen, []);
    const fear = { cue: 'fear', speaker: '兰', manual: true };
    const a = await api.locate(fear, signal);
    assert.equal(a.id, (await api.locate(fear, signal)).id);
    assert.notEqual(a.id, (await api.locate({ ...fear, speaker: '明' }, signal)).id);
    assert.ok((await api.read(a.id, signal)).size > 1000);
    const male = await api.locate({ ...fear, voiceHint: '年轻男声' }, signal);
    const explicit = await api.locate({ ...fear, voiceHint: '年轻男声', fearVariant: 'female' }, signal);
    assert.notEqual(male.id, a.id);
    assert.equal(explicit.id, a.id);
    await api.read(male.id, signal);
    assert.deepEqual(seen, ['fear-female', 'fear-male']);
});

test('online automatic selection rejects identified voice contamination and combined door actions', () => {
    const sound = { name: 'steady rain.wav', license: 'publicdomain/zero', duration: 4 };
    for (const extra of [{ tags: ['chatter'] }, { description: 'Intro includes a spoken slate' }, { name: 'voices_1' }]) {
        assert.equal(pickSound([{ ...sound, ...extra }], 'loop', 'rain'), undefined);
    }
    assert.equal(pickSound([{ ...sound, name: 'Door Open Close Heavy Wooden Hard Loud Creak Seal Theatre' }], 'once', 'wooden door closing thud'), undefined);
    assert.equal(pickSound([{ ...sound, description: 'no voices' }], 'loop').name, sound.name);
});

test('a late transient survives a 500 ms effect window at different sample rates and channel counts', () => {
    const ctx = { createBuffer(numberOfChannels, length, sampleRate) {
        const channels = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
        return { numberOfChannels, length, sampleRate, getChannelData: i => channels[i] };
    } };
    for (const rate of [16000, 44100, 48000]) for (const ch of [1, 2]) {
        const raw = ctx.createBuffer(ch, rate * 3, rate);
        raw.getChannelData(ch - 1)[rate * 2] = .2;
        const fixed = prepareEffect(ctx, raw);
        const at = fixed.getChannelData(ch - 1).findIndex(v => v > .7);
        assert.ok(at > 0 && at <= rate * .04);
        assert.equal(fixed.numberOfChannels, ch);
        assert.throws(() => prepareEffect(ctx, ctx.createBuffer(ch, rate, rate)), /无声/);
    }
});
