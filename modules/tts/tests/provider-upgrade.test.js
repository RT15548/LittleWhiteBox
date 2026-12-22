import assert from 'node:assert/strict';
import test from 'node:test';
import { migrateTtsSelection, getTtsProvider, ttsSettingsPath } from '../providers/registry.js';
import { readTtsConfig, mergeTtsConfig, settingsView, replyAction, withReplyAction } from '../tts-config.js';
import { draftKey } from '../studio/drafts.js';
import { extractSpeakText } from '../tts-text.js';

const provider = await getTtsProvider('doubao').load();
const prior = { showFloatingButton: true, volc: { seed3ApiKey: 'fixture-key', defaultSpeaker: 'S_fixture',
    mySpeakers: [{ name: '旧试用', value: 'female_1', source: 'free' },
        { name: '旧复刻', value: 'S_fixture', source: 'auth', resourceId: 'doubao-seed-tts-3.0' }],
    speechRate: 1.1, cacheDays: 5, cacheMaxEntries: 71, cacheMaxMB: 47, localCacheEnabled: true } };

test('upgrading a configured reader keeps automatic playback on the existing engine', () => {
    const { config } = readTtsConfig({ ...prior, autoSpeak: true }, provider);
    assert.equal(config.studio.mode, 'legacy');
    assert.equal(config.studio.provider, 'doubao');
    assert.equal(replyAction(config.studio), 'play');
});

test('new profiles start in Agent mode and retain manual choices', () => {
    const agent = { apiPresets: [{ name: '配音', model: 'fixture' }] };
    for (const mode of [undefined, 'script', 'local', 'legacy', 'agent']) {
        const stored = mode ? { studio: { mode, agent, fishAuto: true }, autoSpeak: true } : {};
        const { config, migrated } = readTtsConfig(stored, provider);
        assert.equal(migrated, true);
        assert.equal(config.studio.mode, mode ?? 'agent');
        assert.equal(replyAction(config.studio), ['script', 'legacy'].includes(mode) ? 'play' : 'manual');
        assert.equal(stored.studio?.mode, mode);
        if (mode) {
            assert.deepEqual(config.studio.agent, agent);
            assert.equal(config.studio.fishAuto, true);
        }
        for (const choice of ['agent', 'script', 'local', 'legacy']) {
            const saved = mergeTtsConfig(config, { studio: { ...config.studio, mode: choice } }, provider.settingsKey);
            const reloaded = readTtsConfig(JSON.parse(JSON.stringify(saved)), provider);
            assert.equal(reloaded.migrated, false);
            assert.equal(reloaded.config.studio.mode, choice);
            assert.equal(replyAction(reloaded.config.studio), choice === mode && ['script', 'legacy'].includes(choice) ? 'play' : 'manual');
        }
    }
});

test('upgrading keeps explicit Fish settings, bindings and engine selection', () => {
    const saved = { studio: { provider: 'doubao', modeVersion: 1, mode: 'local', fishAuto: true,
        voices: { characters: [{ name: '莉莉', provider: 'gemini' }] } },
    fish: { apiKey: 'test', model: 's2-pro' }, showFloatingButton: false };
    const { config } = readTtsConfig(saved, provider);
    assert.equal(config.fish.model, saved.fish.model);
    assert.equal(config.fish.apiKey, 'test');
    assert.equal(config.studio.provider, saved.studio.provider);
    assert.equal(config.studio.mode, 'local');
    assert.equal(config.studio.fishAuto, true);
    assert.equal(config.showFloatingButton, false);
    assert.deepEqual(config.studio.voices, saved.studio.voices);
    config.fish.model = 's3-pro';
    config.studio.fishAuto = true;
    config.studio.provider = 'gemini';
    assert.deepEqual(readTtsConfig(config, provider), { config, migrated: false });
});

test('missing or invalid modes share only Agent drafts and cannot start automatic synthesis', () => {
    const key = mode => draftKey('same-floor', { studio: { mode } });
    assert.notEqual(key('script'), key('agent'));
    for (const mode of [undefined, '', 'unrecognized']) {
        assert.equal(key(mode), key('agent'));
        assert.equal(replyAction({ mode }), 'manual');
    }
    assert.equal(replyAction(), 'manual');
});

// 原版自动朗读和高级设置保存不能授权 Agent 发正文或买音频（泄露、计费）。
test('automatic preparation is scoped to one reader and survives the advanced settings frame', () => {
    const { config } = readTtsConfig({ ...prior, autoSpeak: true }, provider);
    const agent = { ...config.studio, mode: 'agent' };
    assert.equal(replyAction(agent), 'manual');
    config.studio = withReplyAction(agent, 'prepare');
    const frame = settingsView(config, provider.settingsKey);
    assert.equal(frame.autoSpeak, false);
    const saved = mergeTtsConfig(config, frame, provider.settingsKey);
    const restored = readTtsConfig(JSON.parse(JSON.stringify(saved)), provider).config;
    assert.equal(replyAction(restored.studio), 'prepare');
    assert.equal(replyAction({ ...restored.studio, mode: 'legacy' }), 'play');
    assert.equal(replyAction({ ...restored.studio, mode: 'local' }), 'manual');
});

// Losing a choice in either the host or its master-off snapshot can restart paid auto-reading.
test('both saved switch positions survive upgrade and master switch restoration', () => {
    for (const enabled of [false, true]) {
        const host = { tts: { enabled }, prevModuleStatesV2: { modules: { tts: !enabled, preview: true } } };
        assert.equal(migrateTtsSelection(host), true);
        assert.deepEqual(host, { ttsProvider: enabled ? 'doubao' : 'disabled', prevModuleStatesV2: {
            ttsProvider: enabled ? 'disabled' : 'doubao', modules: { preview: true } } });
        assert.equal(migrateTtsSelection(host), false);
    }
});

// Favorites, clone version, credentials and cache limits must survive saving a different default and reloading.
test('persisted favorites are shared by both players without losing clone credentials or attributes', () => {
    const { config, migrated } = readTtsConfig(prior, provider);
    assert.equal(migrated, true);
    assert.deepEqual(config.cache, { days: 5, maxEntries: 71, maxMB: 47 });
    assert.deepEqual(provider.playbackPreferences(config).favorites, prior.volc.mySpeakers);
    assert.equal(getTtsProvider('doubao').publicVoices(config).defaultVoice, 'S_fixture');
    const updated = mergeTtsConfig(config, provider.voicePatch('female_1'), provider.settingsKey);
    const restored = readTtsConfig(JSON.parse(JSON.stringify(updated)), provider);
    assert.equal(restored.migrated, false);
    assert.equal(restored.config.volc.seed3ApiKey, prior.volc.seed3ApiKey);
    assert.equal(restored.config.showFloatingButton, true);
    assert.equal(provider.playbackPreferences(restored.config).defaultSpeaker, 'female_1');
    const lines = [{ text: '第一段' }, { text: '第二段', speaker: '旧复刻' }];
    const { playable, missing } = provider.prepareSegments(lines, restored.config);
    assert.deepEqual(missing, []);
    assert.deepEqual(playable.map(s => [s.resolvedSpeaker, s.resolvedResourceId]), [
        ['female_1', null], ['S_fixture', 'doubao-seed-tts-3.0']]);
    assert.deepEqual(provider.playbackPreferences(restored.config).favorites, prior.volc.mySpeakers);
});

// An upgrade must keep applying the saved filtering rules; otherwise previously excluded text is sent for synthesis.
test('migration keeps working range rules and removes unused fields once', () => {
    const skipRanges = [{ start: '<状态栏>', end: '</状态栏>' }];
    const readRanges = [{ start: '「', end: '」' }];
    const initial = readTtsConfig(prior, provider).config;
    const { config, migrated } = readTtsConfig({
        ...initial, skipTags: ['状态栏'], skipCodeBlocks: true, skipRanges, readRanges, readRangesEnabled: true,
    }, provider);
    assert.equal(migrated, true);
    assert.equal(Object.hasOwn(config, 'skipTags'), false);
    assert.equal(Object.hasOwn(config, 'skipCodeBlocks'), false);
    assert.equal(extractSpeakText('旁白「对白」<状态栏>「私有信息」</状态栏>', config), '对白');
    assert.equal(readTtsConfig(JSON.parse(JSON.stringify(config)), provider).migrated, false);
});

// One settings window must never receive or overwrite the credentials and favorites of another provider.
test('the registered settings shell reads and writes only the active provider and shared rules', async () => {
    const ids = ['doubao', 'fish', 'gemini'];
    const registered = ids.map(getTtsProvider);
    const adapters = await Promise.all(registered.map(item => item.load()));
    const saved = adapters.reduce((config, adapter) => readTtsConfig(config, adapter).config, {
        ...prior, skipRanges: [{ start: '<思考>', end: '</思考>' }],
        fish: { apiKey: 'fish-fixture', favorites: [{ value: 'f', name: 'Fish' }] },
        gemini: { apiKey: 'gemini-fixture', favorites: [{ value: 'g', name: 'Gemini' }] },
    });
    assert.equal(ttsSettingsPath(registered[1]).split('?')[0], ttsSettingsPath(registered[2]).split('?')[0]);
    for (const active of adapters) {
        const others = adapters.filter(adapter => adapter !== active);
        const view = settingsView(saved, active.settingsKey);
        assert.deepEqual(view.skipRanges, saved.skipRanges);
        assert.deepEqual(view[active.settingsKey], saved[active.settingsKey]);
        for (const other of others) assert.equal(Object.hasOwn(view, other.settingsKey), false);

        // Simulate removing exactly this provider's configuration, then reopening each remaining provider.
        const remaining = structuredClone(saved);
        delete remaining[active.settingsKey];
        for (const other of others) {
            const restored = readTtsConfig(remaining, other).config;
            assert.deepEqual(restored, remaining);
            const write = settingsView(other.speedPatch(1.4), other.settingsKey);
            const next = mergeTtsConfig(restored, write, other.settingsKey);
            assert.equal(Object.hasOwn(next, active.settingsKey), false);
            for (const key of Object.keys(remaining).filter(key => key !== other.settingsKey)) {
                assert.deepEqual(next[key], remaining[key]);
            }
        }
    }
});

// These are keys generated by the shipped implementation; changing one buys the same audio twice.
test('recordings from all three existing cache formats retain their original keys', () => {
    const key = provider.buildCacheKey;
    assert.equal(key({ providerMode: 'free', text: '旧录音', speaker: 'female_1', freeSpeed: 1, emotion: '' }), 'tts:f7b5e4ce');
    assert.equal(key({ resourceId: 'seed-tts-2.0', text: '旧录音', speaker: 'Voice', appId: 'mock' }), 'tts:9f2aebcc');
    assert.equal(key({ resourceId: 'doubao-seed-tts-3.0', text: '旧录音', speaker: 'S_fixture', cacheAccount: 'mock' }),
        'tts3:90136473cb1be295ba6149c5cba4815ea4a99f54658a2545ea69bd8ed586ea86');
});
