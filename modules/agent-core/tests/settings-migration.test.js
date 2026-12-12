import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { upgradeAgentSettings } from '../settings-migration.js';
import { loadSharedAgentSettings, onSharedAgentSettingsSaved, saveSharedAgentSettings } from '../settings-repository.js';
import { resolveActiveProviderConfig } from '../provider-resolution.js';
import { AGENT_SETTINGS_CONFIG_VERSION } from '../config.js';
import { rolePreset } from '../api-roles.js';
import { loadAssistantPermission, saveAssistantPermission } from '../../assistant/shared/permission-settings.js';
import { applyPresetAction, createPreset, hostPresetOptions, TEXT_API_VERSION } from '../../text-api/model.js';

// Acceptance (lost configuration / wrong credentials): an actual v1 record,
// with credentials/addresses/model names redacted, retains its selected fields;
// reading or failed saving never modifies the source, and reload uses the current
// format. Old discovery defaults switch to Bearer without changing generation.
const frozen = JSON.parse(await readFile(new URL('./fixtures/agent-settings-v1.json', import.meta.url), 'utf8'));
// Captured from the v3 built assistant in a fresh isolated SillyTavern account.
const frozenV3 = JSON.parse(await readFile(new URL('./fixtures/agent-settings-v3.json', import.meta.url), 'utf8'));

function memoryStorage(initial) {
    let disk = structuredClone(initial);
    return {
        snapshot: () => structuredClone(disk),
        async getStrict(key, missing = null) { return structuredClone(disk[key] ?? missing); },
        async updateAndSave(update) {
            const draft = structuredClone(disk);
            await update(draft);
            if (this.fail) return false;
            disk = draft;
            return true;
        },
        setAndSave(key, value) { return this.updateAndSave(draft => { draft[key] = value; }); },
    };
}

// Wrong API use / overwritten credentials: merge one selection against durable
// settings, and publish only successful saves, including to already-open consumers.
test('quick selection uses the latest preset and only publishes durable changes', async t => {
    const storage = memoryStorage({ settings: { configVersion: AGENT_SETTINGS_CONFIG_VERSION,
        currentPresetName: 'A', presets: { A: { model: 'old', savedModels: ['new'] }, B: { model: 'other' } } } });
    const options = { storage, source: 'test' };
    const received = [];
    t.after(onSharedAgentSettingsSaved((config, source) => received.push({ config, source })));
    await storage.updateAndSave(record => { record.settings.presets.A.apiKey = 'updated-key'; });
    const select = (presetName, value) => saveSharedAgentSettings({ presetSelection: { presetName, field: 'model', value } }, options);
    storage.fail = true;
    assert.equal((await select('A', 'new')).ok, false);
    storage.fail = false;
    assert.equal((await select('B', 'new')).ok, false);
    assert.equal((await select('A', 'removed')).ok, false);
    assert.deepEqual(received, []);
    assert.equal((await select('A', 'new')).ok, true);
    const saved = await loadSharedAgentSettings(options);
    assert.deepEqual(received, [{ config: saved, source: 'test' }]);
    assert.equal(saved.presets.A.apiKey, 'updated-key');
    assert.equal(saved.presets.A.model, 'new');
    assert.equal(saved.presets.B.model, 'other');
});

test('logistics credentials and compression choice survive independent saves without changing either chat API', async () => {
    const logisticsConfig = { provider: 'anthropic', baseUrl: 'https://summary.invalid', apiKey: 'fixture', model: 'budget' };
    const storage = memoryStorage({ settings: { configVersion: 5, logisticsConfig,
        currentPresetName: 'Main', presets: { Main: { model: 'main' }, 后勤: { model: 'already-exists' } } } });
    const previous = await loadSharedAgentSettings({ storage });
    assert.equal(previous.compactionApi, 'main');
    for (const patch of [{ compactionApi: 'logistics' }, { executionApi: { scope: 'xiaobai-os', role: 'logistics' } },
        { executionApi: { scope: 'draw', role: 'delegate' } }, { currentPresetName: 'Main' }]) {
        assert.ok((await saveSharedAgentSettings(patch, { storage })).ok);
    }
    const chosen = await loadSharedAgentSettings({ storage });
    assert.equal(chosen.compactionApi, 'logistics');
    assert.deepEqual(chosen.presets, previous.presets);
    assert.equal(chosen.delegatePresetName, previous.delegatePresetName);
    assert.deepEqual(chosen.executionApis, { 'xiaobai-os': 'logistics', draw: 'delegate' });
    assert.equal(chosen.presets['后勤'].model, 'already-exists');
    for (const [key, value] of Object.entries(logisticsConfig)) assert.equal(rolePreset(chosen, 'logistics')[key], value);
    await saveSharedAgentSettings({ compactionApi: 'main' }, { storage });
    assert.deepEqual(rolePreset(await loadSharedAgentSettings({ storage }), 'logistics'), rolePreset(chosen, 'logistics'));
});

// Lost credentials / unwanted templates: v5 forms stay in their owner even
// when disabled; v6 has no provenance and must preserve user-named templates.
test('upgrades preserve the library names, independent values and inactive delegate', async () => {
    const legacy = { configVersion: 5, currentPresetName: 'A', presets: { A: { model: 'main' } },
        delegateConfigured: false, delegateConfig: { model: 'inactive' }, logisticsConfig: { model: 'budget' } };
    const storage = memoryStorage({ settings: legacy });
    const saved = (await saveSharedAgentSettings({ compactionApi: 'logistics' }, { storage })).config;
    assert.deepEqual(Object.values(saved.presets).map(p => p.model), ['main', 'inactive', 'budget']);
    assert.equal(rolePreset(saved, 'delegate'), undefined);
    assert.equal(rolePreset(saved, 'logistics').model, 'budget');
    const six = { configVersion: 6, presets: { 分身: { model: 'user' }, 后勤: { model: 'other' } },
        currentPresetName: '分身', delegatePresetName: '分身', logisticsPresetName: '后勤' };
    const migrated = memoryStorage({ settings: six });
    for (const source of Object.keys(six.presets)) {
        assert.equal((await saveSharedAgentSettings({ presetLibraryEdit: { type: 'delete', source } }, { storage: migrated })).ok, false);
    }
    const reopened = await loadSharedAgentSettings({ storage: migrated });
    assert.deepEqual(Object.keys(reopened.presets), Object.keys(six.presets));
    assert.deepEqual(['main', 'delegate', 'logistics'].map(role => rolePreset(reopened, role).model), ['user', 'user', 'other']);
});

test('v7 roles reuse named connections and take all settings from the selected preset', async () => {
    const connection = { baseUrl: 'https://relay.invalid/v1', apiKey: 'fixture' };
    const presets = {
        Fast: { ...connection, model: 'fast', toolMode: 'native-simple' },
        Chat: { ...connection, model: 'chat', temperature: 0.3 },
    };
    const storage = memoryStorage({ settings: {
        configVersion: 7, presets, currentPresetName: 'Chat', delegatePresetName: 'Fast',
        mainConfig: { ...presets.Fast },
        delegateConfig: { ...connection, baseUrl: 'https://relay.invalid/v1/', model: 'other', toolMode: 'native' },
        logisticsConfig: { ...connection, model: 'chat', maxTokens: 100, savedModels: ['different'] },
    } });
    const loaded = await loadSharedAgentSettings({ storage });
    assert.deepEqual(Object.keys(loaded.presets), ['Fast', 'Chat']);
    assert.deepEqual([loaded.currentPresetName, loaded.delegatePresetName, loaded.logisticsPresetName], ['Chat', 'Fast', 'Chat']);
    assert.equal(rolePreset(loaded).temperature, 0.3);
    assert.equal(rolePreset(loaded, 'delegate').toolMode, 'native-simple');
    assert.equal(rolePreset(loaded, 'logistics').model, 'chat');
    assert.deepEqual(storage.snapshot().settings.presets, presets);
    const saved = await saveSharedAgentSettings({ compactionApi: 'logistics' }, { storage });
    assert.equal(saved.ok, true);
    assert.deepEqual(await loadSharedAgentSettings({ storage }), saved.config);
    assert.deepEqual(saved.config.presets, loaded.presets);
});

test('v7 imports distinct connections once under collision-safe model names', () => {
    const original = { baseUrl: 'https://a.invalid', apiKey: 'first', model: 'chat' };
    const next = upgradeAgentSettings({
        configVersion: 7, presets: { '旧版导入 · chat': original },
        mainConfig: { ...original, apiKey: 'second' },
        delegateConfig: { ...original, baseUrl: 'https://b.invalid' },
        logisticsConfig: { ...original, apiKey: 'second', model: 'other' },
    });
    assert.deepEqual(Object.keys(next.presets), ['旧版导入 · chat', '旧版导入 · chat 2', '旧版导入 · chat 3']);
    assert.equal(next.currentPresetName, '旧版导入 · chat 2');
    assert.equal(next.delegatePresetName, '旧版导入 · chat 3');
    assert.equal(next.logisticsPresetName, next.currentPresetName);
    assert.equal(next.presets['旧版导入 · chat'].apiKey, 'first');
});

// Distinct independent forms without a complete connection still need a usable preset.
test('v7 shared names, independent connections and an existing name collision survive save and reopen', async () => {
    const legacy = { configVersion: 7, currentPresetName: 'A', delegatePresetName: 'A', delegateConfigured: true,
        presets: { A: { model: 'shared' }, '后勤 API': { model: 'other' } },
        mainConfig: { model: 'old-main' }, delegateConfig: { model: 'shared' },
        logisticsConfig: { model: 'independent', apiKey: 'fixture' } };
    const storage = memoryStorage({ settings: legacy });
    const first = await loadSharedAgentSettings({ storage });
    assert.deepEqual(storage.snapshot().settings, legacy);
    assert.deepEqual(Object.values(first.presets).map(p => p.model).sort(), ['independent', 'old-main', 'other', 'shared']);
    assert.equal(rolePreset(first, 'logistics').apiKey, 'fixture');
    assert.equal(rolePreset(first, 'main').model, legacy.mainConfig.model);
    assert.equal(first.delegatePresetName, 'A');
    assert.equal(rolePreset(first, 'delegate').model, legacy.delegateConfig.model);
    const result = await saveSharedAgentSettings({ presetLibraryEdit: {
        type: 'update', role: 'delegate', source: 'A', preset: { model: 'new' },
    } }, { storage });
    assert.equal(result.ok, true);
    const disk = storage.snapshot().settings;
    for (const key of ['mainConfig', 'delegateConfig', 'delegateConfigured', 'logisticsConfig']) assert.ok(!Object.hasOwn(disk, key));
    const reopened = await loadSharedAgentSettings({ storage });
    assert.deepEqual(reopened, disk);
    assert.equal(rolePreset(reopened).model, legacy.mainConfig.model);
    assert.equal(rolePreset(reopened, 'delegate').model, 'new');
    assert.equal(rolePreset(reopened, 'logistics').model, 'independent');
});

// Wrong connection after upgrade: identical named copies must remain independently editable.
test('v7 keeps an exact binding among duplicates and reuses a matching independent connection', () => {
    const same = { model: 'shared' }, active = { model: 'active' };
    const next = upgradeAgentSettings({ configVersion: 7, presets: { A: same, B: same, C: active },
        currentPresetName: 'A', mainConfig: same, delegatePresetName: 'B', delegateConfig: active,
        logisticsPresetName: 'A', logisticsConfig: active });
    assert.deepEqual([next.currentPresetName, next.delegatePresetName, next.logisticsPresetName], ['A', 'C', 'C']);
    assert.deepEqual(Object.keys(next.presets), ['A', 'B', 'C']);
});

// Upgrading preserves the active permission, rather than a different preset's
// permission. Switching permission and saving API settings never rewrite one another.
for (const [version, jsApiPermission, active, expected] of [
    [3, 'deny', 'A', 'default'], [3, 'allow', 'A', 'full'], [4, undefined, 'A', 'full'], [4, undefined, 'B', 'default'],
]) test(`v${version} ${jsApiPermission ?? 'combined'} preset ${active} keeps ${expected} independently of API settings`, async () => {
    const legacy = { ...structuredClone(frozenV3), configVersion: version, jsApiPermission, currentPresetName: active, presets: {
        A: { ...frozenV3.presets['默认'], permissionMode: 'full', apiKey: 'fixture-key', model: 'fixture-model', modelListAuth: 'x-api-key' },
        B: { ...frozenV3.presets['默认'], provider: 'google', permissionMode: 'default' },
    } };
    const storage = memoryStorage({ settings: legacy });
    const permissionStorage = memoryStorage({});
    const readPermission = () => loadAssistantPermission(permissionStorage, () => storage.getStrict('settings'));
    assert.equal(await readPermission(), expected);
    assert.deepEqual(storage.snapshot(), { settings: legacy });
    // First save may happen outside Assistant, including switching the selected preset.
    const saved = await saveSharedAgentSettings({ currentPresetName: active === 'A' ? 'B' : 'A' }, { storage, permissionStorage });
    assert.equal(saved.ok, true);
    assert.equal(await readPermission(), expected);
    assert.equal(saved.config.presets.A.apiKey, legacy.presets.A.apiKey);
    assert.equal(saved.config.presets.A.modelListAuth, 'x-api-key');
    assert.ok(Object.values(saved.config.presets).every(preset => !Object.hasOwn(preset, 'permissionMode')));
    assert.equal(Object.hasOwn(saved.config, 'jsApiPermission'), false);
    const snapshot = storage.snapshot();
    const switched = expected === 'full' ? 'default' : 'full';
    await saveAssistantPermission(permissionStorage, switched);
    assert.deepEqual(storage.snapshot(), snapshot);
    const configured = await saveSharedAgentSettings({ presets: { ...saved.config.presets,
        B: { ...saved.config.presets.B, model: 'new-model' },
    } }, { storage, permissionStorage });
    assert.equal(configured.config.presets.B.model, 'new-model');
    assert.equal(await readPermission(), switched);
});
for (const provider of Object.keys(frozen.presets['captured-preset'].modelConfigs)) {
    test(`v1 ${provider}: preserve the selected record, empty values and independent delegate through save/reload`, async () => {
        const disk = structuredClone(frozen);
        disk.presets['captured-preset'].provider = provider;
        disk.presets.other = { ...structuredClone(disk.presets['captured-preset']), provider: 'anthropic' };
        disk.delegatePresetName = 'other';
        disk.delegateConfig = { provider: 'google', modelConfigs: { google: {
            baseUrl: 'https://delegate.invalid', apiKey: '', model: 'delegate-model', temperature: 0, sendTemperature: false,
        } } };
        const original = structuredClone(disk);
        const storage = memoryStorage({ settings: disk });
        storage.fail = true;
        const loaded = await loadSharedAgentSettings({ storage });
        const active = original.presets['captured-preset'].modelConfigs[provider];
        for (const [key, value] of Object.entries(active)) {
            assert.deepEqual(loaded.presets['captured-preset'][key], key === 'modelListAuth' ? 'bearer' : value);
        }
        assert.equal(rolePreset(loaded, 'delegate').modelListAuth, 'bearer');
        assert.equal(rolePreset(loaded, 'delegate').model, 'delegate-model');
        assert.equal(rolePreset(loaded, 'delegate').apiKey, '');
        assert.equal(loaded.presets.other.apiKey, 'fixture-anthropic');
        assert.equal(JSON.stringify(loaded).includes('modelConfigs'), false);
        assert.deepEqual(storage.snapshot().settings, original);
        loaded.presets['captured-preset'].provider = 'anthropic';
        loaded.presets['captured-preset'].apiKey = 'edited-preset-key';
        assert.equal((await saveSharedAgentSettings(loaded, { storage })).ok, false);
        assert.deepEqual(storage.snapshot().settings, original);
        storage.fail = false;
        assert.equal((await saveSharedAgentSettings(loaded, { storage })).ok, true);
        const restored = await loadSharedAgentSettings({ storage });
        assert.deepEqual(restored.presets, loaded.presets);
        assert.equal(restored.configVersion, AGENT_SETTINGS_CONFIG_VERSION);
        assert.equal(resolveActiveProviderConfig(restored).apiKey, 'edited-preset-key');
        assert.equal(resolveActiveProviderConfig(restored).model, active.model);
        const upgraded = storage.snapshot().settings;
        assert.equal(upgradeAgentSettings(upgraded), upgraded);
    });
}

test('pre-version top-level provider settings convert only at the read boundary', async () => {
    const legacy = { provider: 'sillytavern-claude', modelConfigs: { 'sillytavern-claude': { apiKey: '', model: '' } } };
    const loaded = await loadSharedAgentSettings({ storage: { get: async () => legacy } });
    assert.equal(loaded.presets['默认'].baseUrl, '');
    assert.equal(loaded.presets['默认'].model, '');
    assert.equal(loaded.presets['默认'].apiKey, '');
    assert.equal(loaded.presets['默认'].provider, 'sillytavern-claude');
    assert.ok(legacy.modelConfigs);
});

test('Text API saving another channel retains every field including inactive Vertex options', () => {
    const preset = createPreset('a', 'A', { provider: 'google-vertex', baseUrl: 'https://relay.invalid', apiKey: 'fixture', model: 'alias',
        modelListAuth: 'x-goog-api-key', vertex: { authMode: 'relay', serviceAccountJson: 'fixture-json', streamFunctionCallArguments: false } });
    const state = { version: TEXT_API_VERSION, presets: [preset], bindings: { summary: 'a', planner: 'a', outline: 'a' }, hostPreset: hostPresetOptions() };
    const changed = applyPresetAction(state, 'summary', { type: 'save', id: 'a', preset: { ...preset, provider: 'anthropic' } });
    assert.deepEqual(changed.presets[0], { ...preset, provider: 'anthropic' });
});

// Acceptance (401 / lost settings): every stored preset and the independent
// delegate upgrade once; saving/reloading a later native choice must retain it.
test('v2 presets upgrade discovery once while preserving fields and later manual selections', async () => {
    const disk = { configVersion: 2, currentPresetName: 'claude', delegatePresetName: 'google', delegateConfigured: true,
        presets: {
            claude: { provider: 'anthropic', baseUrl: 'https://relay.invalid/v1', apiKey: 'claude-key', model: 'alias', modelListAuth: 'x-api-key' },
            google: { provider: 'sillytavern-google', baseUrl: 'https://relay.invalid/v3', apiKey: 'google-key', model: 'alias-2', modelListAuth: 'x-goog-api-key' },
        },
        delegateConfig: { provider: 'google', baseUrl: 'https://delegate.invalid', apiKey: 'delegate-key', model: 'alias-3', modelListAuth: 'x-goog-api-key' } };
    const original = structuredClone(disk);
    const storage = memoryStorage({ settings: disk });
    const loaded = await loadSharedAgentSettings({ storage });
    for (const [name, preset] of Object.entries(original.presets)) {
        for (const [key, value] of Object.entries(preset)) assert.equal(loaded.presets[name][key], key === 'modelListAuth' ? 'bearer' : value);
    }
    assert.equal(rolePreset(loaded, 'delegate').modelListAuth, 'bearer');
    assert.equal(rolePreset(loaded, 'delegate').apiKey, 'delegate-key');
    assert.deepEqual(storage.snapshot().settings, original);
    assert.equal((await saveSharedAgentSettings(loaded, { storage })).ok, true);
    assert.deepEqual((await loadSharedAgentSettings({ storage })).presets, loaded.presets);
    loaded.presets.claude.modelListAuth = 'x-api-key';
    loaded.presets.google.modelListAuth = 'x-goog-api-key';
    assert.equal((await saveSharedAgentSettings(loaded, { storage })).ok, true);
    const restored = await loadSharedAgentSettings({ storage });
    assert.deepEqual(restored.presets, loaded.presets);
    assert.deepEqual(rolePreset(restored, 'delegate'), rolePreset(loaded, 'delegate'));
});
