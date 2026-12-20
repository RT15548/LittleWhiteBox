import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { upgradeAgentSettings } from '../settings-migration.js';
import { loadSharedAgentSettings, onSharedAgentSettingsSaved, saveSharedAgentSettings } from '../settings-repository.js';
import { resolveActiveProviderConfig } from '../provider-resolution.js';
import { AGENT_SETTINGS_CONFIG_VERSION } from '../config.js';
import { connectionFor, findModel, selectedModelId } from '../models.js';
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

function selected(config, scope = 'main') {
    const entry = findModel(config, selectedModelId(config, scope));
    return entry && connectionFor(entry);
}
function record(config, name) {
    const service = config.services.find(item => item.name === name);
    return connectionFor({ service, model: service.models[0] });
}
function edit(previous, service) {
    return { serviceEdit: { previous, service, id: previous.id } };
}

// Wrong API use / overwritten credentials: publish only successful saves.
test('quick selection uses the latest preset and only publishes durable changes', async t => {
    const storage = memoryStorage({ settings: { configVersion: 8,
        currentPresetName: 'B', presets: { A: { model: 'new' }, B: { model: 'other' } } } });
    const options = { storage, source: 'test' };
    const received = [];
    t.after(onSharedAgentSettingsSaved((config, source) => received.push({ config, source })));
    await storage.updateAndSave(record => { record.settings.presets.A.apiKey = 'updated-key'; });
    const modelId = (await loadSharedAgentSettings(options)).services[0].models[0].id;
    const select = id => saveSharedAgentSettings({ selection: { scope: 'main', modelId: id } }, options);
    storage.fail = true;
    assert.equal((await select(modelId)).ok, false);
    storage.fail = false;
    assert.equal((await select('removed')).ok, false);
    assert.deepEqual(received, []);
    assert.equal((await select(modelId)).ok, true);
    const saved = await loadSharedAgentSettings(options);
    assert.deepEqual(received, [{ config: saved, source: 'test' }]);
    assert.equal(selected(saved).apiKey, 'updated-key');
    assert.equal(selected(saved).model, 'new');
    assert.equal(record(saved, 'B').model, 'other');
});

test('logistics credentials and compression choice survive independent saves without changing either chat API', async () => {
    const logisticsConfig = { provider: 'anthropic', baseUrl: 'https://summary.invalid', apiKey: 'fixture', model: 'budget' };
    const storage = memoryStorage({ settings: { configVersion: 5, logisticsConfig, compactionApi: 'logistics',
        currentPresetName: 'Main', presets: { Main: { model: 'main' }, 后勤: { model: 'already-exists' } } } });
    const previous = await loadSharedAgentSettings({ storage });
    const modelId = previous.selections.compaction;
    await saveSharedAgentSettings({ selection: { scope: 'draw', modelId } }, { storage });
    await saveSharedAgentSettings({ selection: { scope: 'compaction', modelId: null } }, { storage });
    const chosen = await loadSharedAgentSettings({ storage });
    assert.deepEqual(chosen.services, previous.services);
    assert.equal(selected(chosen, 'compaction').model, 'main');
    for (const [key, value] of Object.entries(logisticsConfig)) assert.equal(selected(chosen, 'draw')[key], value);
});

// Lost credentials / unwanted templates: v5 forms stay in their owner even
// when disabled; v6 has no provenance and must preserve user-named templates.
test('upgrades preserve the library names, independent values and inactive delegate', async () => {
    const legacy = { configVersion: 5, currentPresetName: 'A', presets: { A: { model: 'main' } },
        delegateConfigured: false, delegateConfig: { model: 'inactive' }, logisticsConfig: { model: 'budget' } };
    const storage = memoryStorage({ settings: legacy });
    const saved = (await saveSharedAgentSettings({}, { storage })).config;
    assert.deepEqual(saved.services.map(p => p.models[0].model), ['main', 'inactive', 'budget']);
    assert.equal(selected(saved, 'assistantDelegate'), undefined);
    const six = { configVersion: 6, presets: { 分身: { model: 'user' }, 后勤: { model: 'other' } },
        currentPresetName: '分身', delegatePresetName: '分身', logisticsPresetName: '后勤' };
    const migrated = memoryStorage({ settings: six });
    await saveSharedAgentSettings({}, { storage: migrated });
    const reopened = await loadSharedAgentSettings({ storage: migrated });
    assert.deepEqual(reopened.services.map(p => p.name), Object.keys(six.presets));
    assert.equal(selected(reopened, 'assistantDelegate').model, 'user');
});

test('v7 roles reuse named connections and take all settings from the selected preset', async () => {
    const connection = { baseUrl: 'https://relay.invalid/v1', apiKey: 'fixture' };
    const presets = {
        Fast: { ...connection, model: 'fast', toolMode: 'native-simple' },
        Chat: { ...connection, model: 'chat', temperature: 0.3 },
    };
    const storage = memoryStorage({ settings: {
        configVersion: 7, compactionApi: 'logistics', presets, currentPresetName: 'Chat', delegatePresetName: 'Fast',
        mainConfig: { ...presets.Fast },
        delegateConfig: { ...connection, baseUrl: 'https://relay.invalid/v1/', model: 'other', toolMode: 'native' },
        logisticsConfig: { ...connection, model: 'chat', maxTokens: 100, savedModels: ['different'] },
    } });
    const loaded = await loadSharedAgentSettings({ storage });
    assert.deepEqual(loaded.services.map(p => p.name), ['Fast', 'Chat']);
    assert.equal(selected(loaded, 'compaction').id, loaded.mainModelId);
    assert.equal(selected(loaded).temperature, 0.3);
    assert.equal(selected(loaded, 'assistantDelegate').toolMode, 'native-simple');
    assert.equal(selected(loaded, 'compaction').model, 'chat');
    assert.deepEqual(storage.snapshot().settings.presets, presets);
    const saved = await saveSharedAgentSettings({}, { storage });
    assert.equal(saved.ok, true);
    assert.deepEqual(await loadSharedAgentSettings({ storage }), saved.config);
    assert.deepEqual(saved.config.services, loaded.services);
});

test('v7 imports distinct connections once under collision-safe model names', () => {
    const original = { baseUrl: 'https://a.invalid', apiKey: 'first', model: 'chat' };
    const next = upgradeAgentSettings({
        configVersion: 7, compactionApi: 'logistics', presets: { '旧版导入 · chat': original },
        mainConfig: { ...original, apiKey: 'second' },
        delegateConfig: { ...original, baseUrl: 'https://b.invalid' },
        logisticsConfig: { ...original, apiKey: 'second', model: 'other' },
    });
    assert.deepEqual(next.services.map(p => p.name), ['旧版导入 · chat', '旧版导入 · chat 2', '旧版导入 · chat 3']);
    assert.equal(selected(next).apiKey, 'second');
    assert.equal(selected(next, 'assistantDelegate').baseUrl, 'https://b.invalid');
    assert.equal(next.selections.compaction, next.mainModelId);
    assert.equal(next.services[0].apiKey, 'first');
});

// Distinct independent forms without a complete connection still need a usable preset.
test('v7 shared names, independent connections and an existing name collision survive save and reopen', async () => {
    const legacy = { configVersion: 7, compactionApi: 'logistics', currentPresetName: 'A', delegatePresetName: 'A', delegateConfigured: true,
        presets: { A: { model: 'shared' }, '后勤 API': { model: 'other' } },
        mainConfig: { model: 'old-main' }, delegateConfig: { model: 'shared' },
        logisticsConfig: { model: 'independent', apiKey: 'fixture' } };
    const storage = memoryStorage({ settings: legacy });
    const first = await loadSharedAgentSettings({ storage });
    assert.deepEqual(storage.snapshot().settings, legacy);
    assert.deepEqual(first.services.map(p => p.models[0].model).sort(), ['independent', 'old-main', 'other', 'shared']);
    assert.equal(selected(first, 'compaction').apiKey, 'fixture');
    assert.equal(selected(first, 'main').model, legacy.mainConfig.model);
    assert.equal(selected(first, 'assistantDelegate').model, legacy.delegateConfig.model);
    const previous = first.services[0];
    const result = await saveSharedAgentSettings(edit(previous, { ...previous, models: [{ ...previous.models[0], model: 'new' }] }), { storage });
    assert.equal(result.ok, true);
    const disk = storage.snapshot().settings;
    for (const key of ['mainConfig', 'delegateConfig', 'delegateConfigured', 'logisticsConfig']) assert.ok(!Object.hasOwn(disk, key));
    const reopened = await loadSharedAgentSettings({ storage });
    assert.deepEqual(reopened, disk);
    assert.equal(selected(reopened).model, legacy.mainConfig.model);
    assert.equal(selected(reopened, 'assistantDelegate').model, 'new');
    assert.equal(selected(reopened, 'compaction').model, 'independent');
});

// Wrong connection after upgrade: identical named copies must remain independently editable.
test('v7 keeps an exact binding among duplicates and reuses a matching independent connection', () => {
    const same = { model: 'shared' }, active = { model: 'active' };
    const next = upgradeAgentSettings({ configVersion: 7, compactionApi: 'logistics', presets: { A: same, B: same, C: active },
        currentPresetName: 'A', mainConfig: same, delegatePresetName: 'B', delegateConfig: active,
        logisticsPresetName: 'A', logisticsConfig: active });
    assert.equal(next.services[0].models[0].id, next.mainModelId);
    assert.equal(next.services[2].models[0].id, next.selections.assistantDelegate);
    assert.equal(next.selections.assistantDelegate, next.selections.compaction);
    assert.deepEqual(next.services.map(p => p.name), ['A', 'B', 'C']);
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
    const modelId = record(await loadSharedAgentSettings({ storage }), active === 'A' ? 'B' : 'A').id;
    const saved = await saveSharedAgentSettings({ selection: { scope: 'main', modelId } }, { storage, permissionStorage });
    assert.equal(saved.ok, true);
    assert.equal(await readPermission(), expected);
    assert.equal(saved.config.services[0].apiKey, legacy.presets.A.apiKey);
    assert.equal(saved.config.services[0].modelListAuth, 'x-api-key');
    assert.ok(Object.values(saved.config.services).every(preset => !Object.hasOwn(preset, 'permissionMode')));
    assert.equal(Object.hasOwn(saved.config, 'jsApiPermission'), false);
    const snapshot = storage.snapshot();
    const switched = expected === 'full' ? 'default' : 'full';
    await saveAssistantPermission(permissionStorage, switched);
    assert.deepEqual(storage.snapshot(), snapshot);
    const before = saved.config.services[1];
    const configured = await saveSharedAgentSettings(edit(before, { ...before, models: [{ ...before.models[0], model: 'new-model' }] }),
        { storage, permissionStorage });
    assert.equal(record(configured.config, 'B').model, 'new-model');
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
            assert.deepEqual(record(loaded, 'captured-preset')[key], key === 'modelListAuth' ? 'bearer' : value);
        }
        assert.equal(selected(loaded, 'assistantDelegate').modelListAuth, 'bearer');
        assert.equal(selected(loaded, 'assistantDelegate').model, 'delegate-model');
        assert.equal(selected(loaded, 'assistantDelegate').apiKey, '');
        assert.equal(loaded.services[1].apiKey, 'fixture-anthropic');
        assert.equal(JSON.stringify(loaded).includes('modelConfigs'), false);
        assert.deepEqual(storage.snapshot().settings, original);
        const previous = structuredClone(loaded.services[0]);
        loaded.services[0].provider = 'anthropic';
        loaded.services[0].apiKey = 'edited-preset-key';
        const patch = edit(previous, loaded.services[0]);
        assert.equal((await saveSharedAgentSettings(patch, { storage })).ok, false);
        assert.deepEqual(storage.snapshot().settings, original);
        storage.fail = false;
        assert.equal((await saveSharedAgentSettings(patch, { storage })).ok, true);
        const restored = await loadSharedAgentSettings({ storage });
        assert.deepEqual(restored.services, loaded.services);
        assert.equal(restored.configVersion, AGENT_SETTINGS_CONFIG_VERSION);
        assert.equal(resolveActiveProviderConfig(restored).apiKey, 'edited-preset-key');
        assert.equal(resolveActiveProviderConfig(restored).model, active.model);
        const upgraded = storage.snapshot().settings;
        assert.equal(upgradeAgentSettings(upgraded), upgraded);
    });
}

test('unversioned named connections retain their selected credentials and model through save/reload', async () => {
    const legacy = structuredClone(frozen);
    delete legacy.configVersion;
    const preset = legacy.presets[legacy.currentPresetName];
    preset.provider = 'anthropic';
    const { baseUrl, apiKey, model } = preset.modelConfigs.anthropic;
    for (const connection of [preset, { provider: preset.provider, baseUrl, apiKey, model }]) {
        const storage = memoryStorage({ settings: { ...legacy, presets: { [legacy.currentPresetName]: connection } } });
        const loaded = await loadSharedAgentSettings({ storage });
        const active = selected(loaded);
        assert.deepEqual([active.baseUrl, active.apiKey, active.model], [baseUrl, apiKey, model]);
        assert.equal((await saveSharedAgentSettings({}, { storage })).ok, true);
        assert.deepEqual(selected(await loadSharedAgentSettings({ storage })), active);
    }
});

test('pre-version top-level provider settings convert only at the read boundary', async () => {
    const legacy = { provider: 'sillytavern-claude', modelConfigs: { 'sillytavern-claude': { apiKey: '', model: '' } } };
    const loaded = await loadSharedAgentSettings({ storage: { get: async () => legacy } });
    assert.equal(loaded.services[0].baseUrl, '');
    assert.equal(loaded.mainModelId, '');
    assert.equal(loaded.services[0].apiKey, '');
    assert.equal(loaded.services[0].provider, 'sillytavern-claude');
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
        for (const [key, value] of Object.entries(preset)) assert.equal(record(loaded, name)[key], key === 'modelListAuth' ? 'bearer' : value);
    }
    assert.equal(selected(loaded, 'assistantDelegate').modelListAuth, 'bearer');
    assert.equal(selected(loaded, 'assistantDelegate').apiKey, 'delegate-key');
    assert.deepEqual(storage.snapshot().settings, original);
    for (const [i, modelListAuth] of ['x-api-key', 'x-goog-api-key'].entries()) {
        const previous = structuredClone(loaded.services[i]);
        loaded.services[i].modelListAuth = modelListAuth;
        assert.equal((await saveSharedAgentSettings(edit(previous, loaded.services[i]), { storage })).ok, true);
    }
    const restored = await loadSharedAgentSettings({ storage });
    assert.deepEqual(restored.services, loaded.services);
    assert.deepEqual(selected(restored, 'assistantDelegate'), selected(loaded, 'assistantDelegate'));
});
