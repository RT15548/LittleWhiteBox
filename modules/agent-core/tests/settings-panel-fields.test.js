import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { parseHTML } from 'linkedom';
import { installSelectValue } from './helpers/select-value.js';
import { mergeSharedAgentSettings } from '../settings-repository.js';
import { normalizeAgentConfig } from '../config.js';
import { PROVIDER_OPTIONS, resolveActiveProviderConfig } from '../provider-resolution.js';
import { createAgentSettingsPanel } from '../ui/settings-panel.js';
import { buildAgentSettingsPanelMarkup } from '../ui/settings-markup.js';

// Acceptance (lost configuration / wrong model or credentials):
// - Changing only provider never changes ANY saved field, for main or delegate,
//   including empty values and options hidden by the current channel.
// - Edits in any channel update that preset, survive save/reload and never change
//   another preset or the other role. A failed save keeps the editable draft.
const preset = name => ({
    provider: 'openai-compatible', baseUrl: `https://${name}.invalid/v1`, apiKey: `${name}-key`, model: `${name}-alias`,
    temperature: 0, maxTokens: 1200, sendTemperature: false, toolMode: 'native', modelListAuth: 'bearer',
    reasoning: { mode: 'on', effort: 'xhigh', budgetTokens: 4096 },
    sampling: { topP: { enabled: true, value: 0.7 }, topK: { enabled: false, value: 8 } },
    vertex: { authMode: 'relay', projectId: 'saved-project', location: 'us-central1', serviceAccountJson: 'saved-json', streamFunctionCallArguments: false },
});

function fixture(t, overrides = {}, savedOk = true, markupOptions = {}, pullModels) {
    const { document, window } = parseHTML(`<html><body>${buildAgentSettingsPanelMarkup(markupOptions)}</body></html>`);
    installSelectValue(t, window);
    const globals = { document: globalThis.document, window: globalThis.window };
    Object.assign(globalThis, { document, window });
    let stored = normalizeAgentConfig({ currentPresetName: 'A', presets: {
        A: { ...preset('a'), ...overrides }, B: preset('b'), D: { ...preset('delegate'), ...overrides }, L: preset('logistics'),
    }, delegatePresetName: 'D', logisticsPresetName: 'L' });
    const original = structuredClone(stored);
    const state = { config: stored };
    let submitted, allowed = savedOk;
    const panel = createAgentSettingsPanel({ state, pullModels, render: () => panel.syncConfigToForm(document.body),
        saveConfig: ({ payload }) => {
            submitted = structuredClone(payload);
            if (allowed) stored = normalizeAgentConfig(mergeSharedAgentSettings(stored, JSON.parse(JSON.stringify(payload))));
            return { ok: allowed, config: stored };
        } });
    panel.syncConfigToForm(document.body); panel.bindSettingsPanelEvents(document.body);
    t.after(() => { panel.destroy(); Object.assign(globalThis, globals); });
    const field = (scope, name) => document.getElementById(`xb-assistant-${scope === 'main' ? '' : `${scope}-`}${name}`);
    return { state, original, panel, stored: () => stored, submitted: () => submitted,
        allowSave: value => { allowed = value; },
        saveFromAnotherPage(patch, notify) {
            stored = normalizeAgentConfig(mergeSharedAgentSettings(stored, patch));
            if (notify) panel.acceptSavedConfig(stored);
        },
        edit(scope, name, value) {
            const input = field(scope, name); input.value = value;
            input.dispatchEvent(new window.Event(input.tagName === 'SELECT' ? 'change' : 'input'));
        },
        save(scope) { field(scope, 'save').dispatchEvent(new window.Event('click')); },
        reload() { state.config = stored; state.configDraft = null; panel.syncConfigToForm(document.body); },
        toggle(scope, name, checked) {
            const input = field(scope, name); input.checked = checked;
            input.dispatchEvent(new window.Event('change'));
        },
        field,
    };
}

// Wrong-model requests / lost settings: the picker writes only the selected field
// to the active saved preset; a failed save must never publish the settings draft.
test('switching Claude editions and reopening settings preserves both thinking choices', t => {
    const h = fixture(t, { provider: 'anthropic', model: 'claude-opus-4-7', maxTokens: 8192 });
    const field = name => h.field('main', `reasoning-${name}`);
    const effortOption = () => Array.from(field('effort').options).find(option => option.value === 'xhigh');
    assert.equal(effortOption().disabled, false);
    h.edit('main', 'model', 'claude-sonnet-4-6');
    assert.equal(effortOption().disabled, true);
    h.edit('main', 'model', 'claude-haiku-4.5');
    h.edit('main', 'reasoning-budget', '2048');
    h.save('main');
    h.reload();
    assert.equal(field('budget').value, '2048');
    h.edit('main', 'model', 'claude-opus-5-5');
    assert.equal(Array.from(field('mode').options).find(option => option.value === 'off').disabled, true);
    assert.equal(effortOption().disabled, false);
    assert.equal(field('effort').value, 'xhigh');
    h.save('main');
    assert.deepEqual(h.stored().mainConfig.reasoning, { mode: 'on', budgetTokens: 2048, effort: 'xhigh' });
});

test('picker and settings use one confirmed preset while retaining unrelated drafts', t => {
    const h = fixture(t, { savedModels: ['new-model'] }, false);
    h.edit('main', 'base-url', 'https://draft.invalid');
    h.edit('main', 'model', 'unsaved-model');
    h.save('main');
    assert.deepEqual(h.panel.getSavedConfig(), h.original);
    h.panel.saveModelSelection('model', 'new-model');
    assert.deepEqual(h.panel.getSavedConfig(), h.original);
    assert.equal(h.field('main', 'model').value, 'unsaved-model');
    h.allowSave(true);
    h.panel.saveModelSelection('model', 'new-model');
    assert.deepEqual(h.submitted(), { presetSelection: { presetName: 'A', field: 'model', value: 'new-model' } });
    assert.deepEqual(h.stored().presets, h.original.presets);
    assert.equal(h.panel.getSavedConfig().mainConfig.model, 'new-model');
    assert.equal(h.field('main', 'model').value, 'new-model');
    assert.equal(h.field('main', 'base-url').value, 'https://draft.invalid');
    h.edit('main', 'preset-select', 'B');
    h.edit('main', 'model', 'draft-B');
    h.panel.saveModelSelection('provider', 'anthropic');
    assert.deepEqual(h.stored().mainConfig, { ...h.original.mainConfig, model: 'new-model', provider: 'anthropic' });
    assert.deepEqual(h.stored().presets.B, h.original.presets.B);
    assert.deepEqual(h.stored().delegateConfig, h.original.delegateConfig);
    assert.equal(h.field('main', 'preset-select').value, 'B');
    assert.equal(h.field('main', 'model').value, 'draft-B');
    assert.equal(h.panel.getSavedConfig().currentPresetName, 'A');
    h.save('main');
    assert.equal(h.panel.getSavedConfig().currentPresetName, 'B');
    assert.equal(h.panel.getSavedConfig().mainConfig.model, 'draft-B');
});

// Wrong-model requests: catalog edits belong to just one preset, only after saving;
// a late or failed pull must not replace another endpoint's usable list.
test('saved catalog survives reopen, prune and failed pull; late results cannot cross presets', async t => {
    let finish, fail;
    const f = fixture(t, { savedModels: ['old'] }, true, {}, () => new Promise((resolve, reject) => { finish = resolve; fail = reject; }));
    const clickPull = () => f.field('main', 'pull-models').click();
    clickPull();
    f.edit('main', 'preset-select', 'B');
    finish(['only-in-A']); await setImmediate();
    assert.deepEqual(f.state.configDraft.savedModels, []);
    f.edit('main', 'preset-select', 'A');
    clickPull(); finish(['one', 'two', 'three']); await setImmediate();
    assert.deepEqual(f.state.configDraft.savedModels, ['one', 'two', 'three']);
    assert.deepEqual(f.stored().presets.A.savedModels, ['old']);
    f.edit('main', 'saved-models', 'one\nthree');
    f.save('main'); f.reload();
    clickPull(); fail(new Error('offline')); await setImmediate();
    assert.deepEqual(f.state.configDraft.savedModels, ['one', 'three']);
    assert.deepEqual(f.stored().presets.B.savedModels, []);
    assert.equal(f.stored().presets.A.model, 'a-alias');
});

// Image input belongs to each preset: the Assistant edits it per role, and surfaces
// without the control must keep whatever the preset already stores.
test('a delegate image binding uses the saved recipient when the editor previews another preset', t => {
    const h = fixture(t, { imageInput: false }, true, { showImageInput: true });
    h.edit('delegate', 'preset-select', 'B');
    const binding = h.panel.bindImageInput({ role: 'delegate', runtime: true });
    assert.equal(resolveActiveProviderConfig(h.panel.getSavedConfig(), { role: 'delegate' }).model, 'delegate-alias');
    assert.equal(binding.enabled(), false);
    h.toggle('delegate', 'model-image-input', false);
    h.toggle('delegate', 'model-image-input', true);
    assert.equal(binding.enabled(), false);
    h.save('delegate');
    assert.equal(h.panel.isImageInputEnabled({ role: 'delegate', runtime: true }), true);
    assert.equal(binding.enabled(), false);
    binding.release();
});

// Lost global credentials: saving a model must not send untouched web fields,
// whether or not this host displays the web form.
for (const showWebSettings of [false, true]) {
    test(`model-only save preserves newer global credentials (web form: ${showWebSettings})`, t => {
        const h = fixture(t, {}, true, { showWebSettings });
        h.edit('main', 'model', 'local-model');
        h.save('main');
        const latest = mergeSharedAgentSettings(h.original, { exaApiKey: 'other-surface', webProvider: 'exa' });
        const next = mergeSharedAgentSettings(latest, h.submitted());
        assert.equal(next.exaApiKey, 'other-surface');
        assert.equal(next.webProvider, 'exa');
        assert.equal(next.mainConfig.model, 'local-model');
    });
}

// Wrong recipient: a save must write the complete form the user sees, without
// rewriting another role or the template it started from.
for (const role of ['main', 'delegate', 'logistics']) {
    for (const notify of [true, false]) {
        test(`${role}: last complete form wins (${notify ? 'with' : 'without'} notification)`, t => {
            const h = fixture(t);
            const configKey = `${role}Config`, name = h.field(role, 'preset-select').value;
            h.edit(role, 'model', 'local-model');
            const remote = { ...h.original[configKey], baseUrl: 'https://new.invalid', apiKey: 'remote-key' };
            h.saveFromAnotherPage({ formWrite: { role, name, preset: remote } }, notify);
            assert.deepEqual(h.stored()[configKey], remote);
            assert.equal(h.field(role, 'api-key').value, h.original[configKey].apiKey);
            assert.equal(h.field(role, 'base-url').value, h.original[configKey].baseUrl);
            h.save(role);
            h.reload();
            assert.deepEqual(h.stored()[configKey], { ...h.original[configKey], model: 'local-model' });
            assert.equal(h.field(role, 'model').value, 'local-model');
            for (const other of ['mainConfig', 'delegateConfig', 'logisticsConfig'].filter(key => key !== configKey)) {
                assert.deepEqual(h.stored()[other], h.original[other]);
            }
            assert.deepEqual(h.stored().presets, h.original.presets);
        });
    }
}

for (const scope of ['main', 'delegate']) {
    test(`${scope}: a running recipient keeps its last permission when the form switches routes`, t => {
        const h = fixture(t, {}, true, { showImageInput: true });
        const a = h.panel.bindImageInput({ role: scope });
        h.toggle(scope, 'model-image-input', false);
        if (scope === 'delegate') h.edit(scope, 'preset-select', 'B');
        else h.edit(scope, 'base-url', 'https://b.invalid/v1');
        h.toggle(scope, 'model-image-input', true);
        const b = h.panel.bindImageInput({ role: scope });
        assert.equal(a.enabled(), false);
        assert.equal(b.enabled(), true);
        b.release(); a.release();
    });
    test(`${scope}: image input defaults on and persists per role`, t => {
        const h = fixture(t, {}, true, { showImageInput: true });
        const other = scope === 'main' ? 'delegate' : 'main';
        assert.equal(h.field(scope, 'model-image-input').checked, true);
        assert.equal(h.panel.isImageInputEnabled({ role: scope }), true);
        h.toggle(scope, 'model-image-input', false);
        assert.equal(h.panel.isImageInputEnabled({ role: scope }), false);
        assert.equal(h.panel.isImageInputEnabled({ role: other }), true);
        h.save(scope);
        const saved = config => config[`${scope}Config`];
        assert.equal(saved(h.stored()).imageInput, false);
        assert.equal((scope === 'main' ? h.stored().delegateConfig : h.stored().mainConfig).imageInput, true);
        h.reload();
        assert.equal(h.field(scope, 'model-image-input').checked, false);
        assert.equal(h.panel.isImageInputEnabled({ role: scope }), false);
    });
    test(`${scope}: surfaces without the image input control keep the stored value`, t => {
        const saved = config => config[`${scope}Config`];
        const plain = fixture(t, { imageInput: false });
        assert.equal(plain.field(scope, 'model-image-input'), null);
        plain.edit(scope, 'model', 'edited-alias');
        plain.save(scope);
        assert.equal(saved(plain.stored()).imageInput, false);
    });
}

for (const scope of ['main', 'delegate']) {
    for (const empty of [false, true]) {
        test(`${scope}: repeated provider switches preserve all ${empty ? 'empty' : 'populated'} fields`, t => {
            const h = fixture(t, empty ? { baseUrl: '', apiKey: '', model: '', reasoning: {} } : {});
            const initial = scope === 'main' ? h.original.mainConfig : h.original.delegateConfig;
            const fields = { ...initial };
            delete fields.provider;
            for (const provider of [...PROVIDER_OPTIONS, ...PROVIDER_OPTIONS.toReversed()]) {
                h.edit(scope, 'provider', provider.value);
                h.save(scope);
                const saved = scope === 'main' ? h.stored().mainConfig : h.stored().delegateConfig;
                assert.deepEqual(saved, { provider: provider.value, ...fields });
                assert.deepEqual(h.stored().presets.B, h.original.presets.B);
            }
            h.reload();
            h.save(scope);
            assert.deepEqual(scope === 'main' ? h.stored().mainConfig : h.stored().delegateConfig,
                { ...fields, provider: PROVIDER_OPTIONS[0].value });
        });
    }
    for (const ok of [true, false]) {
        test(`${scope}: Vertex edits are the preset's values, including after a ${ok ? 'successful' : 'failed'} save`, t => {
            const h = fixture(t, {}, ok);
            h.edit(scope, 'provider', 'google-vertex');
            h.edit(scope, 'base-url', 'https://edited.invalid');
            h.edit(scope, 'api-key', 'edited-key');
            h.edit(scope, 'model', 'edited-alias');
            h.save(scope);
            h.edit(scope, 'provider', 'anthropic');
            h.save(scope);
            const submitted = h.submitted().formWrite.preset;
            assert.equal(submitted.baseUrl, 'https://edited.invalid');
            assert.equal(submitted.apiKey, 'edited-key');
            assert.equal(submitted.model, 'edited-alias');
            const other = scope === 'main' ? h.stored().delegateConfig : h.stored().mainConfig;
            assert.deepEqual(other, scope === 'main' ? h.original.delegateConfig : h.original.mainConfig);
            const runtime = resolveActiveProviderConfig(mergeSharedAgentSettings(h.stored(), h.submitted()), { role: scope });
            assert.equal(runtime.apiKey, 'edited-key');
            assert.equal(runtime.model, 'edited-alias');
        });
    }
}

test('saving the complete logistics form changes only that API, including after reloading', async t => {
    const h = fixture(t, {}, true, { showImageInput: true });
    h.edit('main', 'model', 'unsaved-main');
    h.edit('logistics', 'base-url', 'https://logistics.invalid');
    h.edit('logistics', 'api-key', 'logistics-key');
    h.edit('logistics', 'model', 'gpt-5');
    h.edit('logistics', 'reasoning-mode', 'on');
    h.edit('logistics', 'reasoning-effort', 'low');
    h.edit('logistics', 'temperature', '0.35');
    h.toggle('logistics', 'topP-enabled', true);
    h.edit('logistics', 'topP', '0.63');
    h.edit('logistics', 'max-tokens', '1850');
    h.toggle('logistics', 'model-image-input', false);
    h.field('logistics', 'model').reportValidity = () => true;
    h.save('logistics'); await Promise.resolve();
    assert.deepEqual(Object.keys(h.submitted()), ['formWrite']);
    for (const [name, preset] of Object.entries(h.original.presets)) assert.deepEqual(h.stored().presets[name], preset);
    assert.deepEqual(h.stored().delegateConfig, h.original.delegateConfig);
    assert.equal(h.field('main', 'model').value, 'unsaved-main');
    h.reload();
    const preset = h.stored().logisticsConfig;
    assert.equal(preset.apiKey, 'logistics-key'); assert.equal(preset.baseUrl, 'https://logistics.invalid');
    assert.equal(preset.temperature, 0.35); assert.deepEqual(preset.sampling.topP, { enabled: true, value: 0.63 });
    assert.equal(preset.maxTokens, 1850); assert.equal(preset.imageInput, false);
    assert.equal(preset.reasoning.mode, 'on'); assert.equal(preset.reasoning.effort, 'low');
    assert.equal(h.field('logistics', 'model').value, 'gpt-5');
});

test('logistics switches to a shared preset and edits only the logistics form after a confirmed save', async t => {
    const h = fixture(t, {}, true, { showImageInput: true });
    const source = h.original.presets.B;
    h.edit('logistics', 'preset-select', 'B');
    assert.equal(h.field('logistics', 'provider').value, source.provider);
    assert.equal(h.field('logistics', 'base-url').value, source.baseUrl);
    assert.equal(h.field('logistics', 'api-key').value, source.apiKey);
    assert.equal(h.field('logistics', 'model').value, source.model);
    assert.deepEqual(h.stored(), h.original);

    h.edit('logistics', 'model', 'compression-model');
    h.field('logistics', 'model').reportValidity = () => true;
    h.save('logistics'); await Promise.resolve();
    assert.deepEqual(h.stored(), {
        ...h.original,
        updatedAt: h.stored().updatedAt,
        logisticsPresetName: 'B',
        logisticsConfig: { ...source, model: 'compression-model' },
    });
    h.reload();
    assert.equal(h.field('logistics', 'preset-select').value, 'B');
    assert.equal(h.field('logistics', 'model').value, 'compression-model');
});

// Wrong endpoint / credentials: the single-feature editor, runtime and persisted
// execution choice must agree, including on a rejected switch and a cold reopen.
test('single-feature selector edits exactly its execution form; a failed switch restores the saved role', t => {
    const h = fixture(t, {}, true, { executionScope: 'draw' });
    const doc = h.field('main', 'provider').ownerDocument;
    const selector = doc.querySelector('[data-agent-execution]');
    const visible = () => [...doc.querySelectorAll('[data-config-page-panel]')].filter(p => !p.hidden).map(p => p.dataset.configPagePanel);
    const choose = role => { selector.value = role; selector.dispatchEvent(new window.Event('change')); };
    assert.equal(doc.querySelector('[data-config-page], [data-agent-execution-configure]'), null);
    for (const role of ['delegate', 'logistics', 'main']) {
        choose(role);
        assert.deepEqual(visible(), [role]);
        h.edit(role, 'preset-select', 'A');
        h.edit(role, 'model', role);
        h.save(role);
    }
    h.allowSave(false); choose('delegate');
    assert.equal(selector.value, 'main'); assert.deepEqual(visible(), ['main']);
    h.allowSave(true); choose('logistics'); h.reload();
    assert.deepEqual(visible(), ['logistics']);
    assert.equal(h.stored().executionApis.draw, 'logistics');
    assert.deepEqual(h.stored().presets, h.original.presets);
    for (const role of ['main', 'delegate', 'logistics']) assert.equal(resolveActiveProviderConfig(h.stored(), { role }).model, role);
});

test('multi-role assistant keeps all three pages and an explicit template update never changes another saved form', t => {
    const h = fixture(t);
    const doc = h.field('main', 'provider').ownerDocument;
    assert.equal(doc.querySelector('[data-agent-execution]'), null);
    for (const role of ['main', 'delegate', 'logistics']) {
        doc.querySelector(`[data-config-page="${role}"]`).click();
        assert.equal(doc.querySelector(`[data-config-page-panel="${role}"]`).hidden, false);
        assert.deepEqual([...h.field(role, 'preset-select').options].map(o => o.value).filter(Boolean), Object.keys(h.original.presets));
    }
    h.edit('logistics', 'preset-select', 'A');
    h.edit('logistics', 'model', 'template-only');
    h.field('logistics', 'update-preset').click();
    assert.equal(h.stored().presets.A.model, 'template-only');
    assert.equal(h.stored().mainConfig.model, h.original.mainConfig.model);
    assert.deepEqual(h.stored().logisticsConfig, h.original.logisticsConfig);
});
