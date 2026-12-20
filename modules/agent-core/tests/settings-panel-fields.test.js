import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { parseHTML } from 'linkedom';
import { installSelectValue } from './helpers/select-value.js';
import { mergeSharedAgentSettings } from '../settings-repository.js';
import { normalizeAgentConfig } from '../config.js';
import { resolveActiveProviderConfig } from '../provider-resolution.js';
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
    const create = document.createElement.bind(document);
    t.mock.method(document, 'createElement', (...args) => {
        const node = create(...args);
        if (args[0] === 'dialog') {
            node.showModal = () => { node.open = true; };
            node.close = () => { node.open = false; node.dispatchEvent(new window.Event('close')); };
        }
        return node;
    });
    const globals = { document: globalThis.document, window: globalThis.window };
    Object.assign(globalThis, { document, window });
    let stored = normalizeAgentConfig({ currentPresetName: 'A', presets: {
        A: { ...preset('a'), ...overrides }, B: preset('b'), D: { ...preset('delegate'), ...overrides }, L: preset('logistics'),
    }, delegatePresetName: 'D', logisticsPresetName: 'L' });
    const original = structuredClone(stored);
    const state = { config: stored, configDirty: false };
    let submitted, allowed = savedOk;
    const panel = createAgentSettingsPanel({ state, pullModels, showToast: assert.fail, render: () => panel.syncConfigToForm(document.body),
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
        openModel(id) { document.querySelector('[data-edit-model="' + id + '"]').click(); },
        applyModel() { field('main', 'apply-model').click(); },
        field,
    };
}

test('switching between saved models isolates context, vision, output and sampling across a reload', t => {
    const h = fixture(t);
    h.field('main', 'add-model').click();
    h.edit('main', 'model', 'second');
    h.applyModel();
    h.save('main');
    const [a, b] = h.stored().services[0].models;
    assert.equal(b.model, 'second');
    h.openModel(a.id);
    h.edit('main', 'context-window', '1000000');
    h.applyModel();
    h.openModel(b.id);
    h.edit('main', 'context-window', '64000');
    h.edit('main', 'max-tokens', '4096');
    h.toggle('main', 'model-image-input', false);
    h.applyModel();
    h.save('main');
    h.reload();
    const first = resolveActiveProviderConfig(h.stored());
    const second = resolveActiveProviderConfig(h.stored(), { modelId: b.id });
    assert.equal(first.contextWindow, 1000000);
    assert.equal(first.maxTokens, a.maxTokens);
    assert.equal(first.imageInput, true);
    assert.equal(first.sampling.topP.value, 0.7);
    assert.equal(second.contextWindow, 64000);
    assert.equal(second.maxTokens, 4096);
    assert.equal(second.imageInput, false);
    assert.deepEqual(h.stored().services.slice(1), h.original.services.slice(1));
});

// Billing / request mismatch: changing a label must not pin a previously
// implicit level. Choosing an effort, disabling it or deferring to the provider
// must reach the selected model after saving and reloading.
test('reasoning choices preserve implicit settings and commit the requested mode and effort', t => {
    const h = fixture(t, { model: 'gpt-5', reasoning: { mode: 'on' } });
    function change(field, value) {
        h.openModel(h.original.mainModelId);
        h.edit('main', field, value);
        h.applyModel();
        h.save('main');
        h.reload();
        return resolveActiveProviderConfig(h.stored()).reasoning;
    }
    change('display-name', 'renamed');
    assert.deepEqual(h.stored().services[0].models[0].reasoning, { mode: 'on' });
    for (const effort of ['high', 'low']) {
        const selected = change('reasoning-mode', effort);
        assert.equal(selected.mode, 'on');
        assert.equal(selected.effort, effort);
        assert.equal(change('reasoning-mode', 'off').mode, 'off');
        assert.equal(change('reasoning-mode', 'inherit').mode, 'inherit');
    }
    assert.deepEqual(h.stored().services.slice(1), h.original.services.slice(1));
});

test('web and service receipts commit independently and a rejected save retains the editable draft', t => {
    const h = fixture(t, {}, false);
    h.edit('main', 'web-provider', 'exa');
    h.edit('main', 'exa-api-key', 'search-only');
    h.edit('main', 'api-key', 'chat-only');
    h.save('main');
    assert.deepEqual(h.stored(), h.original);
    h.allowSave(true);
    h.field('main', 'save-web').click();
    assert.equal(h.stored().exaApiKey, 'search-only');
    assert.deepEqual(h.stored().services, h.original.services);
    assert.equal(h.field('main', 'api-key').value, 'chat-only');
    h.save('main');
    h.reload();
    assert.equal(h.stored().services[0].apiKey, 'chat-only');
    assert.equal(h.stored().exaApiKey, 'search-only');
});

// Lost credentials: saving one search key must not undo a different key or
// provider saved elsewhere, even if a notification is delayed or a save fails.
for (const notify of [true, false]) {
    test(`web edits survive retries without overwriting another page (notify: ${notify})`, t => {
        const h = fixture(t, {}, false);
        h.saveFromAnotherPage({ tavilyApiKey: 'old', exaApiKey: 'original' }, true);
        h.edit('main', 'tavily-api-key', '');
        h.field('main', 'save-web').click();
        assert.equal(h.stored().tavilyApiKey, 'old');
        h.saveFromAnotherPage({ webProvider: 'exa', exaApiKey: 'new' }, notify);
        h.edit('main', 'service', h.original.services[1].id);
        assert.equal(h.field('main', 'tavily-api-key').value, '');
        if (notify) assert.equal(h.field('main', 'exa-api-key').value, 'new');
        h.allowSave(true);
        h.field('main', 'save-web').click();
        assert.deepEqual(h.submitted(), { tavilyApiKey: '' });
        assert.equal(h.state.configDirty, false);
        h.reload();
        assert.equal(h.field('main', 'tavily-api-key').value, '');
        assert.equal(h.field('main', 'exa-api-key').value, 'new');
        assert.equal(h.field('main', 'web-provider').value, 'exa');
    });
}

test('changing protocols retains existing model options and discovery auth stays with the service', t => {
    const h = fixture(t, { provider: 'openai-responses', responsesInstructionRole: 'developer' });
    h.edit('main', 'provider', 'anthropic');
    h.edit('main', 'model-list-auth', 'x-api-key');
    h.save('main');
    h.reload();
    assert.equal(h.stored().services[0].modelListAuth, 'x-api-key');
    assert.deepEqual(h.stored().services[0].models, h.original.services[0].models);
    assert.deepEqual(h.stored().services[0].vertex, h.original.services[0].vertex);
});

test('a late model list cannot enter a different connection or overwrite per-model settings', async t => {
    const pending = Promise.withResolvers();
    const h = fixture(t, {}, true, {}, () => pending.promise);
    document.querySelector('[data-services]').open = true;
    h.field('main', 'pull-models').click();
    h.edit('main', 'base-url', 'https://changed.invalid');
    pending.resolve(['wrong']);
    await setImmediate();
    h.save('main');
    assert.deepEqual(h.stored().services[0].models, h.original.services[0].models);
});

test('an in-flight image permission changes only on a committed edit for that same recipient', t => {
    const h = fixture(t);
    const binding = h.panel.bindImageInput({ role: 'main' });
    h.openModel(h.original.mainModelId);
    h.toggle('main', 'model-image-input', false);
    h.applyModel();
    assert.equal(binding.enabled(), true);
    h.save('main');
    assert.equal(binding.enabled(), false);
    h.saveFromAnotherPage({ selection: { scope: 'main', modelId: h.original.services[1].models[0].id } }, true);
    assert.equal(h.panel.isImageInputEnabled(), true);
    assert.equal(binding.enabled(), false);
    binding.release();
});

test('Vertex waits for the selected file before allowing a service write', async t => {
    const h = fixture(t, { provider: 'google-vertex', vertex: { authMode: 'service-account', serviceAccountJson: 'old' } });
    const pending = Promise.withResolvers();
    const file = h.field('main', 'vertex-file');
    file.files = [{ text: () => pending.promise }];
    file.dispatchEvent(new window.Event('change'));
    h.edit('main', 'web-provider', 'exa');
    h.field('main', 'save-web').click();
    assert.equal(h.stored().webProvider, 'exa');
    h.saveFromAnotherPage({ compactionPercent: 80 }, true);
    h.edit('main', 'vertex-location', 'us-central1');
    h.save('main');
    assert.equal(h.submitted().serviceEdit, undefined);
    const json = JSON.stringify({ type: 'service_account', project_id: 'new-project',
        client_email: 'test@new-project.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----fixture' });
    pending.resolve(json);
    await setImmediate();
    h.save('main');
    h.reload();
    assert.equal(h.field('main', 'vertex-serviceAccountJson').value, json);
    assert.equal(h.field('main', 'vertex-location').value, 'us-central1');
});

// Wrong credentials: failed or late file reads must never replace the current account on save.
test('Vertex imports keep the last valid account and respect newer manual edits', async t => {
    const h = fixture(t, { provider: 'google-vertex', vertex: { authMode: 'service-account' } });
    const file = h.field('main', 'vertex-file');
    const json = project => JSON.stringify({ type: 'service_account', project_id: project,
        client_email: `test@${project}.iam.gserviceaccount.com`, private_key: '-----BEGIN PRIVATE KEY-----fixture' });
    const select = text => {
        file.files = [{ text }];
        file.dispatchEvent(new window.Event('change'));
    };
    select(async () => json('first-project'));
    await setImmediate();
    select(async () => '{}');
    await setImmediate();
    h.save('main');
    h.reload();
    assert.equal(h.field('main', 'vertex-serviceAccountJson').value, json('first-project'));
    const pending = Promise.withResolvers();
    select(() => pending.promise);
    h.edit('main', 'vertex-serviceAccountJson', json('manual-project'));
    pending.resolve(json('late-project'));
    await setImmediate();
    h.save('main');
    h.reload();
    assert.equal(h.field('main', 'vertex-serviceAccountJson').value, json('manual-project'));
});

// Lost settings / billing: a remote listing is read-only until confirmed. Search
// and batch edits must preserve existing model IDs, options and pinned recipients.
test('only confirmed models survive a filtered batch, save and reload', async t => {
    const h = fixture(t, {}, true, {}, async () => ['a-alias', 'c1', 'c2', 'g1', 'c1', 'unused']);
    document.querySelector('[data-services]').open = true;
    const pull = async () => {
        h.field('main', 'pull-models').click();
        await setImmediate();
        return document.querySelector('.xb-model-batch');
    };
    const first = await pull();
    first.querySelector('.xb-batch-search button').click();
    first.close();
    assert.deepEqual(h.state.configDraft.service, h.original.services[0]);
    assert.equal(h.state.configDirty, false);
    const dialog = await pull();
    const selectResults = term => {
        const search = dialog.querySelector('input[type=search]');
        search.value = term;
        search.dispatchEvent(new window.Event('input'));
        dialog.querySelector('.xb-batch-search button').click();
    };
    selectResults('g1');
    selectResults('C');
    selectResults('c1');
    dialog.querySelector('.xb-batch-add').click();
    assert.equal(h.submitted(), undefined);
    h.save('main');
    h.reload();
    const [existing, ...added] = h.stored().services[0].models;
    assert.deepEqual(existing, h.original.services[0].models[0]);
    assert.deepEqual(added.map(item => item.model).sort(), ['c2', 'g1']);
    assert.equal(h.stored().mainModelId, existing.id);
    assert.deepEqual(h.stored().selections, h.original.selections);
});

test('a fully added catalog stays read-only and cannot replace existing parameters', async t => {
    const h = fixture(t, {}, true, {}, async () => ['a-alias', 'a-alias']);
    h.field('main', 'pull-models').click();
    const picker = document.querySelector('.xb-model-batch');
    assert.ok(picker.open);
    await setImmediate();
    assert.equal(picker.querySelector('input[type=checkbox]'), null);
    assert.ok(picker.querySelector('.xb-batch-add').disabled);
    picker.close();
    assert.deepEqual(h.state.configDraft.service, h.original.services[0]);
    assert.equal(h.state.configDirty, false);
});

// Lost settings / wrong recipient: a single deletion is reversible until saved,
// and saving never switches a removed main model to another one.
test('delete and undo preserve the model identity and only commit on service save', t => {
    const h = fixture(t);
    const remove = () => document.querySelector('[data-delete-model="' + h.original.mainModelId + '"]').click();
    remove();
    assert.deepEqual(h.state.configDraft.service.models, []);
    assert.deepEqual(h.stored(), h.original);
    h.field('main', 'undo-model').click();
    assert.deepEqual(h.state.configDraft.service, h.original.services[0]);
    assert.equal(h.state.configDirty, false);
    remove();
    h.save('main');
    h.reload();
    assert.deepEqual(h.stored().services[0].models, []);
    assert.deepEqual(h.stored().services.slice(1), h.original.services.slice(1));
    assert.deepEqual(h.stored().selections, h.original.selections);
    assert.throws(() => resolveActiveProviderConfig(h.stored()));
});
