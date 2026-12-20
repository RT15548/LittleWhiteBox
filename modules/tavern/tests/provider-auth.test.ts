import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveXbTavernProviderConfig, TAVERN_DELEGATE_REQUIRED_MESSAGE } from '../app-src/runtime/provider.js';
import { mergeSharedAgentSettings } from '../../agent-core/settings-repository.js';
import { createXbTavernAgentRuntime } from '../app-src/runtime/agent-runtime.js';

// Wrong request parameters: both roles must honor the chosen model's own window and sampling.
test('chat and maintenance preserve explicit sampling and omitted temperature', () => {
    const sampling = { topP: { enabled: true, value: 0.55 } };
    const config = { configVersion: 9, mainModelId: 'a', selections: { tavernMaintenance: 'b' },
        services: [{ id: 'service', name: 'fixture', models: [
            { id: 'a', model: 'chat', contextWindow: 1000000, sendTemperature: false, sampling },
            { id: 'b', model: 'worker', contextWindow: 64000, sendTemperature: false, sampling },
        ] }] };
    for (const role of ['main', 'delegate'] as const) {
        const provider = resolveXbTavernProviderConfig(config, { role });
        assert.equal(provider.contextWindow, role === 'main' ? 1000000 : 64000);
        assert.deepEqual(provider.sampling, sampling);
        assert.equal(createXbTavernAgentRuntime(provider).buildChatTask({ messages: [] }).temperature, undefined);
    }
});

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

test('removing the maintenance model retains the service without silently billing the chat model', () => {
    const config = mergeSharedAgentSettings({ configVersion: 8, currentPresetName: 'A', delegatePresetName: 'D',
        presets: { A: { model: 'chat' }, D: { model: 'worker', apiKey: 'fixture-key' } } });
    const previous = config.services[1];
    const cleared = mergeSharedAgentSettings(config, { serviceEdit: { id: previous.id, previous, service: { ...previous, models: [] } } });
    assert.equal(cleared.services[1].apiKey, 'fixture-key');
    const { readiness } = resolveXbTavernProviderConfig(cleared, { role: 'delegate' });
    assert.equal(readiness.ok, false);
    assert.equal(readiness.message, TAVERN_DELEGATE_REQUIRED_MESSAGE);
    const restored = mergeSharedAgentSettings(cleared, { selection: { scope: 'tavernMaintenance', modelId: null } });
    assert.equal(resolveXbTavernProviderConfig(restored, { role: 'delegate' }).model, 'chat');
});
