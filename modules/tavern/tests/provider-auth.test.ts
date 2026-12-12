import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveXbTavernProviderConfig, TAVERN_DELEGATE_REQUIRED_MESSAGE } from '../app-src/runtime/provider.js';
import { mergeSharedAgentSettings } from '../../agent-core/settings-repository.js';

test('main and explicitly configured delegate models are ready without a key', () => {
    const preset = { provider: 'openai-compatible', model: 'test-model', baseUrl: 'http://localhost:1234/v1', apiKey: '' };
    const config = { currentPresetName: 'test', presets: { test: preset }, delegatePresetName: 'test' };
    for (const role of ['main', 'delegate'] as const) {
        const resolved = resolveXbTavernProviderConfig(config, { role });
        assert.equal(resolved.readiness.ok, true);
        assert.deepEqual(resolved.readiness.missing, []);
        assert.equal(resolved.apiKey, '');
    }
});

test('clearing the saved delegate model leaves its connection intact and returns not ready', () => {
    const preset = { provider: 'openai-compatible', model: '', baseUrl: 'http://localhost:1234/v1', apiKey: 'fixture-key' };
    const config = mergeSharedAgentSettings({}, { presetLibraryEdit: { type: 'create', role: 'delegate', name: 'D', preset } });
    assert.equal(config.presets.D.apiKey, preset.apiKey);
    const { readiness } = resolveXbTavernProviderConfig(config, { role: 'delegate' });
    assert.equal(readiness.ok, false);
    assert.equal(readiness.message, TAVERN_DELEGATE_REQUIRED_MESSAGE);
    const restored = mergeSharedAgentSettings(config, { presetLibraryEdit: { type: 'update', role: 'delegate', source: 'D', preset: { ...preset, model: 'restored' } } });
    assert.equal(resolveXbTavernProviderConfig(restored, { role: 'delegate' }).readiness.ok, true);
});
