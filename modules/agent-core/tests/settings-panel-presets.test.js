import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeAgentConfig } from '../config.js';
import { resolveExecutionProviderConfig } from '../provider-resolution.js';
import { mergeSharedAgentSettings as merge } from '../settings-repository.js';
import { registerLegacySelections } from '../settings-migration.js';

const fixture = () => {
    const relay = { baseUrl: 'https://relay.invalid', apiKey: 'fake', model: 'same' };
    return { configVersion: 8, currentPresetName: 'A', delegatePresetName: 'B', logisticsPresetName: 'C',
        presets: {
            A: { ...relay, savedModels: ['listed', 'same'], contextWindows: { same: 1000000, other: 64000 },
                maxTokens: 7000, imageInput: false, reasoning: { mode: 'on', effort: 'high' } },
            B: { ...relay, provider: 'anthropic', modelListAuth: 'x-api-key' },
            C: { ...relay, provider: 'google', modelListAuth: 'x-goog-api-key' },
        }, webProvider: 'exa', tavilyApiKey: 't', exaApiKey: 'e', tavilyBaseUrl: 'https://t.invalid', exaBaseUrl: 'https://e.invalid',
        compactionApi: 'logistics', executionApis: { draw: 'main', 'xiaobai-os': 'delegate', 'story-summary': 'logistics' } };
};
const use = (config, scope) => resolveExecutionProviderConfig(config, scope);
const edit = (previous, service) => ({ serviceEdit: { id: previous.id, previous, service } });

// Lost accounts / paid requests: identical URLs and model strings must not collapse.
test('v8 keeps only each preset’s configured model and snapshots the selected feature targets exactly once', t => {
    registerLegacySelections(() => ({ variables2: 'delegate', variables3: 'logistics' }));
    t.after(() => registerLegacySelections(() => ({})));
    const legacy = fixture();
    const config = normalizeAgentConfig(legacy);
    const [a, b, c] = config.services;
    assert.deepEqual(config.services.map(s => s.name), ['A', 'B', 'C']);
    assert.equal(new Set(config.services.flatMap(s => s.models.map(m => m.id))).size, 3);
    assert.deepEqual(a.models.map(m => m.model), ['same']);
    assert.equal(a.models[0].imageInput, false);
    assert.equal(a.models[0].maxTokens, 7000);
    assert.equal(a.models[0].contextWindow, 1000000);
    assert.equal(a.models[0].reasoning.effort, 'high');
    assert.equal(b.modelListAuth, 'x-api-key');
    assert.equal(c.modelListAuth, 'x-goog-api-key');
    const switched = merge(legacy, { selection: { scope: 'main', modelId: b.models[0].id } });
    registerLegacySelections(() => ({ variables2: 'main' }));
    const saved = normalizeAgentConfig(JSON.parse(JSON.stringify(merge(switched, edit(b, { ...b, name: 'new-name' })))));
    assert.equal(use(saved, 'draw').provider, 'anthropic');
    for (const scope of ['variables2', 'assistantDelegate', 'ebookReview', 'tavernMaintenance', 'xiaobai-os']) {
        assert.equal(use(saved, scope).provider, 'anthropic');
    }
    for (const scope of ['variables3', 'compaction', 'story-summary']) assert.equal(use(saved, scope).provider, 'google');
    for (const key of ['webProvider', 'tavilyApiKey', 'exaApiKey', 'tavilyBaseUrl', 'exaBaseUrl']) assert.equal(saved[key], legacy[key]);
});

test('deleting a pinned recipient cannot redirect a request even if the same wire name exists elsewhere', () => {
    const config = normalizeAgentConfig(fixture());
    const b = config.services[1];
    const removed = merge(config, edit(b, null));
    assert.throws(() => use(removed, 'assistantDelegate'));
    assert.throws(() => merge(removed, { selection: { scope: 'draw', modelId: b.models[0].id } }));
    assert.equal(use(removed, 'draw').model, 'same');
    assert.equal(use(merge(removed, { selection: { scope: 'assistantDelegate', modelId: null } }), 'assistantDelegate').provider, 'openai-compatible');
});

test('stale saves cannot overwrite a newer key or delete an edited connection', () => {
    const config = normalizeAgentConfig(fixture());
    const [a, b] = config.services;
    const remote = merge(config, edit(a, { ...a, apiKey: 'rotated' }));
    assert.throws(() => merge(remote, edit(a, null)));
    assert.throws(() => merge(remote, edit(a, { ...a, name: 'stale' })));
    const saved = merge(remote, edit(b, { ...b, name: 'updated' }));
    assert.equal(use(saved, 'main').apiKey, 'rotated');
    assert.equal(saved.services[1].name, 'updated');
});
