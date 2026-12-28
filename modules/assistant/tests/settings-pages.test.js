import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { StorageFile } from '../../../core/storage-file.js';
import { installSelectValue } from '../../agent-core/tests/helpers/select-value.js';
import { normalizeAgentConfig } from '../../agent-core/config.js';
import { syncAgentSettingsPanelFeedback } from '../../agent-core/ui/settings-markup.js';
import {
    loadSharedAgentSettings, mergeSharedAgentSettings, onSharedAgentSettingsSaved, saveSharedAgentSettings,
} from '../../agent-core/settings-repository.js';
import { buildAppMarkup } from '../app-src/ui/app-shell.js';
import { bindApiPopover, renderApiSummary } from '../app-src/ui/api-entry.js';
import { bindSettingsMenu } from '../app-src/ui/settings-menu.js';
import { createSettingsPanel } from '../app-src/ui/settings-panel.js';
import { bindModelPicker } from '../app-src/ui/model-picker.js';
import { composerBusy } from '../app-src/ui/composer.js';
import { createSendWorkflow } from '../app-src/runtime/send-workflow.js';
import { createConfigSave } from '../app-src/config-save.js';
import { setImmediate } from 'node:timers/promises';

const catalog = {
    mainModelId: 'a1', selections: { compaction: 'b1' }, tavilyApiKey: 'search-a',
    services: [
        { id: 'a', name: 'One', apiKey: 'key-a', models: [{ id: 'a1', model: 'shared-name' }] },
        { id: 'b', name: 'Two', apiKey: 'key-b', models: [{ id: 'b1', model: 'shared-name' }] },
    ],
};

function mount(t, initial = catalog, readBack = assert.fail) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const state = { config: normalizeAgentConfig({ ...normalizeAgentConfig(), ...initial }), configSave: {} };
    const { document, window } = parseHTML(`<html><body>${buildAppMarkup(state)}</body></html>`);
    installSelectValue(t, window);
    const create = document.createElement.bind(document);
    t.mock.method(document, 'createElement', tag => {
        const node = create(tag);
        if (tag === 'dialog') Object.assign(node, { showModal() {}, close: () => node.remove() });
        return node;
    });
    const root = document.body;
    const get = selector => root.querySelector(selector);
    const field = name => get('#xb-assistant-' + name);
    const edit = (name, value) => {
        const input = field(name);
        input.value = value;
        input.dispatchEvent(new window.Event(input.tagName === 'SELECT' ? 'change' : 'input'));
    };
    let pending;
    const writes = [];
    const panel = createSettingsPanel({
        state, showToast: assert.fail, saveConfig: request => saver.start(request), render,
    });
    const manage = bindApiPopover(root, bindSettingsMenu(root), panel);
    const picker = bindModelPicker(root, {
        read: () => ({ config: state.config }), choose: panel.choose, manage,
        disabled: () => false, saving: () => state.configSave.status === 'saving',
    });
    function render() {
        if (state.configFormSyncPending) {
            panel.syncConfigToForm(root);
            state.configFormSyncPending = false;
        }
        picker.refresh();
        renderApiSummary(root, state);
        syncAgentSettingsPanelFeedback(root, { configSave: state.configSave });
    }
    const saver = createConfigSave({
        state, panel, render, readBack, offerFirstChoice: picker.offerFirstChoice,
        write(request) { pending = request; writes.push(request); },
        notify() { pending = undefined; render(); },
    });
    get('[data-recheck-save]').addEventListener('click', saver.retry);
    panel.bindSettingsPanelEvents(root);
    panel.syncConfigToForm(root);
    t.after(() => panel.destroy());
    function finish(ok = true) {
        const { requestId, payload } = pending;
        if (ok) saver.saved({ requestId, config: mergeSharedAgentSettings(state.config, payload) });
        else saver.failed({ requestId, error: 'storage full' });
    }
    return { field, edit, get, finish, state, picker, panel, saver, writes, pending: () => pending };
}

// Lost credentials: the standalone web page must commit only its own edits,
// retaining an unfinished provider and the other channel even after a retry.
test('web and model service drafts survive navigation and commit independently', t => {
    const { field, edit, get, finish, state, pending } = mount(t);
    field('settings-toggle').click();
    field('api-summary').click();
    get('[data-service-id="b"]').click();
    edit('api-key', 'updated-b');
    get('[data-back-services]').click();
    field('api-close').click();
    field('web-summary').click();
    edit('web-provider', 'exa');
    edit('exa-api-key', 'search-b');
    field('save-web').click();
    assert.deepEqual(pending().payload, { webProvider: 'exa', exaApiKey: 'search-b' });
    finish(false);
    field('save-web').click();
    finish();
    assert.equal(state.config.services[1].apiKey, 'key-b');
    field('web-close').click();
    field('api-summary').click();
    get('[data-service-id="b"]').click();
    assert.equal(field('api-key').value, 'updated-b');
    field('save').click();
    finish();
    const saved = normalizeAgentConfig(JSON.parse(JSON.stringify(state.config)));
    assert.deepEqual(saved.services.map(service => service.apiKey), ['key-a', 'updated-b']);
    assert.deepEqual([saved.webProvider, saved.tavilyApiKey, saved.exaApiKey], ['exa', 'search-a', 'search-b']);
    assert.equal(saved.mainModelId, 'a1');
});

// Wrong recipient: an incoming web update must not redirect a new key to a saved provider.
test('an unrelated settings notification keeps the new provider form independent', t => {
    const { field, edit, state, pending, panel } = mount(t);
    field('settings-toggle').click();
    field('api-summary').click();
    field('add-service').click();
    panel.acceptSavedConfig(mergeSharedAgentSettings(state.config, { exaApiKey: 'elsewhere' }));
    edit('service-name', 'Third');
    edit('api-key', 'only-third');
    field('save').click();
    assert.equal(pending().payload.serviceEdit.previous, null);
    assert.equal(pending().payload.serviceEdit.service.apiKey, 'only-third');
});

// Deletion must identify the original record, never an unconfirmed rename.
// Losing its local ID on undo would also break previously saved selections.
test('undoing removal from the editor restores the exact model and its bindings', t => {
    const { field, get, edit, state, pending } = mount(t);
    const original = structuredClone(state.config);
    const previousWindow = globalThis.window;
    let confirmed;
    globalThis.window = { confirm: message => { confirmed = message; return true; } };
    t.after(() => { globalThis.window = previousWindow; });
    field('settings-toggle').click();
    field('api-summary').click();
    get('[data-service-id="a"]').click();
    get('[data-edit-model="a1"]').click();
    edit('model', 'other-model');
    edit('display-name', 'other-alias');
    field('remove-model').click();
    assert.ok(confirmed.includes(original.services[0].models[0].model));
    assert.ok(!confirmed.includes('other-model') && !confirmed.includes('other-alias'));
    assert.equal(state.configDraft.service.models.length, 0);
    field('undo-model').click();
    assert.deepEqual(state.configDraft.service, original.services[0]);
    assert.deepEqual(state.config, original);
    assert.equal(pending(), undefined);
});

// Lost credentials / wrong paid model: model an upload whose response never
// arrives. The next reader or queued writer must see what reached disk.
function lostReceipt(t, { committed = true, stallRead = false } = {}) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let disk = { settings: normalizeAgentConfig({ ...normalizeAgentConfig(), ...catalog }) };
    const uploaded = Promise.withResolvers();
    let writes = 0, reads = 0;
    const events = [];
    t.after(onSharedAgentSettingsSaved((config, source) => events.push({ config, source })));
    const storage = new StorageFile('assistant-test.json', {
        readTimeoutMs: 100,
        async fetch(url, options) {
            if (options.method !== 'POST') {
                if (++reads === 2 && stallRead) return new Promise(() => {});
                return { ok: true, text: async () => JSON.stringify(disk) };
            }
            writes++;
            if (writes > 1 || committed) disk = JSON.parse(atob(JSON.parse(options.body).data));
            if (writes > 1) return { ok: true };
            uploaded.resolve();
            return new Promise(() => {});
        },
    });
    const save = patch => saveSharedAgentSettings(patch, { storage, silent: false, source: 'assistant' });
    const first = save({ selection: { scope: 'main', modelId: 'b1' } });
    return { first, save, storage, events, uploaded: uploaded.promise, writes: () => writes, saved: () => disk.settings };
}

// An already-open consumer must receive the confirmed settings once, never
// a failed candidate, even when two checks finish together.
for (const committed of [true, false]) {
    test(`a lost receipt publishes only the confirmed shared selection (stored: ${committed})`, async t => {
        const h = lostReceipt(t, { committed });
        await h.uploaded;
        t.mock.timers.tick(5000);
        assert.equal((await h.first).unconfirmed, true);
        assert.deepEqual(h.events, []);
        // A different page can save an unrelated key before the check.
        h.saved().exaApiKey = 'elsewhere';
        h.saved().updatedAt = Date.now() + 1;
        const verify = () => loadSharedAgentSettings({ storage: h.storage, verify: true });
        const [verified] = await Promise.all([verify(), verify()]);
        assert.equal(verified.mainModelId, committed ? 'b1' : 'a1');
        assert.deepEqual(h.events, committed ? [{ config: verified, source: 'assistant' }] : []);
        assert.equal(h.writes(), 1);
    });
}

test('closing before verification cannot make a queued web save revert the committed model', async t => {
    const h = lostReceipt(t);
    await h.uploaded;
    const second = h.save({ tavilyApiKey: 'changed' });
    await setImmediate();
    t.mock.timers.tick(5000);
    assert.equal((await h.first).unconfirmed, true);
    assert.ok((await second).ok);
    assert.equal(h.saved().mainModelId, 'b1');
    assert.equal(h.saved().tavilyApiKey, 'changed');
    const verified = await loadSharedAgentSettings({ storage: h.storage, verify: true });
    assert.deepEqual(h.events.map(({ config }) => [config.mainModelId, config.tavilyApiKey]), [
        ['b1', 'search-a'], ['b1', 'changed'],
    ]);
    assert.deepEqual(h.events.at(-1), { config: verified, source: 'assistant' });
});

test('a stalled read after a lost receipt releases the write queue without saving empty defaults', async t => {
    const h = lostReceipt(t, { stallRead: true });
    await h.uploaded;
    t.mock.timers.tick(5000);
    await h.first;
    const stalled = h.save({ tavilyApiKey: 'stalled' });
    await setImmediate();
    t.mock.timers.tick(100);
    assert.equal((await stalled).ok, false);
    assert.equal(h.writes(), 1);
    assert.ok((await h.save({ tavilyApiKey: 'retry' })).ok);
    assert.equal(h.saved().mainModelId, 'b1');
    assert.equal(h.saved().tavilyApiKey, 'retry');
});

// Lost chat access / wrong paid model: stop blocking after five seconds, use
// only confirmed settings, and do not let either old reply finish a newer save.
test('a missing receipt releases chat and settings while one read runs in the background', async t => {
    const read = Promise.withResolvers();
    let reads = 0;
    const h = mount(t, catalog, () => { reads++; return read.promise; });
    const sent = [];
    h.state.draftAttachments = [];
    const chat = createSendWorkflow({
        state: h.state, normalizeAttachments: files => files, freezeHandoff: () => ({}),
        prepareRun: () => ({ modelId: h.panel.getSavedConfig().mainModelId }),
        commit: () => ({ ok: true }), executeRun: run => sent.push(run.modelId), render() {},
    });
    const input = { value: 'hello' };
    const change = { selection: { scope: 'main', modelId: 'b1' } };
    const late = mergeSharedAgentSettings(h.state.config, change);
    h.panel.choose(change);
    t.mock.timers.tick(4999);
    await chat.submit(input, () => {});
    assert.deepEqual(sent, []);
    assert.ok(h.get('[data-xb-agent-config-fields]').hasAttribute('disabled'));
    assert.equal(reads, 0);
    t.mock.timers.tick(1);
    await chat.submit(input, () => {});
    assert.deepEqual(sent, ['a1']);
    assert.equal(h.get('[data-xb-agent-config-fields]').hasAttribute('disabled'), false);
    h.panel.choose(structuredClone(change));
    assert.equal(h.writes.length, 1);
    assert.equal(reads, 1);
    h.panel.choose({ selection: { scope: 'main', modelId: 'a1' } });
    assert.equal(h.writes.length, 2);
    h.saver.saved({ requestId: h.writes[0].requestId, config: late });
    read.resolve(late);
    await setImmediate();
    assert.equal(h.state.config.mainModelId, 'a1');
    assert.equal(h.state.configSave.requestId, h.writes[1].requestId);
    assert.ok(composerBusy(h.state));
    h.finish();
});

// Lost credentials: a delayed confirmation updates the saved baseline, never
// the next key being typed, and the same form must still be able to save it.
test('a verified supplier keeps the next edit and can save it without a false conflict', async t => {
    const read = Promise.withResolvers();
    const h = mount(t, catalog, () => read.promise);
    h.edit('api-key', 'first');
    h.field('save').click();
    t.mock.timers.tick(5000);
    h.edit('api-key', 'second');
    read.resolve(mergeSharedAgentSettings(h.state.config, h.writes[0].payload));
    await setImmediate();
    assert.equal(h.state.config.services[0].apiKey, 'first');
    assert.equal(h.field('api-key').value, 'second');
    assert.ok(h.state.configDirty);
    h.field('save').click();
    h.finish();
    assert.equal(h.state.config.services[0].apiKey, 'second');
    assert.equal(h.state.configDirty, false);
});

// Lost credentials: while a read is still pending, accept our own last write
// as a baseline, but never a credential changed by a different page.
test('saving a second supplier edit before verification still checks for conflicts', async t => {
    const read = Promise.withResolvers();
    const h = mount(t, catalog, () => read.promise);
    h.edit('api-key', 'first');
    h.field('save').click();
    const initial = h.state.config;
    const first = mergeSharedAgentSettings(initial, h.writes[0].payload);
    t.mock.timers.tick(5000);
    h.edit('api-key', 'second');
    h.field('save').click();
    const { requestId, payload } = h.writes[1];
    const elsewhere = structuredClone(first);
    elsewhere.services[0].apiKey = 'elsewhere';
    assert.throws(() => mergeSharedAgentSettings(elsewhere, payload));
    assert.equal(mergeSharedAgentSettings(initial, payload).services[0].apiKey, 'second');
    h.saver.saved({ requestId, config: mergeSharedAgentSettings(first, payload) });
    read.resolve(first);
    await setImmediate();
    assert.equal(h.state.config.services[0].apiKey, 'second');
    assert.equal(h.state.configDirty, false);
});

// False conflicts / lost edits: a web receipt must neither cancel a supplier
// check nor let the earlier supplier result replace the new web credential.
for (const webFirst of [true, false]) {
    test(`a supplier check survives a separate web save (web receipt first: ${webFirst})`, async t => {
        const read = Promise.withResolvers();
        const h = mount(t, catalog, () => read.promise);
        h.edit('api-key', 'first');
        h.field('save').click();
        const first = mergeSharedAgentSettings(h.state.config, h.writes[0].payload);
        t.mock.timers.tick(5000);
        h.edit('api-key', 'second');
        h.edit('tavily-api-key', 'new-search');
        h.field('save-web').click();
        const web = h.writes[1];
        const saved = mergeSharedAgentSettings(first, web.payload);
        if (webFirst) h.saver.saved({ requestId: web.requestId, config: saved });
        read.resolve(first);
        await setImmediate();
        if (!webFirst) {
            assert.ok(composerBusy(h.state));
            assert.equal(h.field('tavily-api-key').value, 'new-search');
            h.saver.saved({ requestId: web.requestId, config: saved });
        }
        assert.equal(h.state.config.tavilyApiKey, 'new-search');
        assert.equal(h.field('api-key').value, 'second');
        h.field('save').click();
        h.finish();
        assert.equal(h.state.config.services[0].apiKey, 'second');
        assert.equal(h.state.config.tavilyApiKey, 'new-search');
        assert.equal(h.state.configDirty, false);
    });
}

test('a late receipt preserves an explicit return to the earlier web credential', async t => {
    const read = Promise.withResolvers();
    const h = mount(t, catalog, () => read.promise);
    h.edit('tavily-api-key', 'first');
    h.field('save-web').click();
    t.mock.timers.tick(5000);
    h.edit('tavily-api-key', 'search-a');
    read.resolve(h.state.config);
    h.finish();
    await setImmediate();
    assert.equal(h.state.config.tavilyApiKey, 'first');
    assert.equal(h.field('tavily-api-key').value, 'search-a');
    h.field('save-web').click();
    h.finish();
    assert.equal(h.state.config.tavilyApiKey, 'search-a');
});

// Lost access: a failed read leaves the draft usable without an automatic repeat write.
test('an offline verification does not keep the chat or the next manual save locked', async t => {
    const h = mount(t, catalog, async () => { throw new Error('offline'); });
    h.edit('tavily-api-key', 'new');
    h.field('save-web').click();
    t.mock.timers.tick(5000);
    await setImmediate();
    assert.equal(composerBusy(h.state), false);
    assert.equal(h.writes.length, 1);
    assert.equal(h.field('tavily-api-key').value, 'new');
    h.field('save-web').click();
    assert.equal(h.writes.length, 2);
    h.finish();
    assert.equal(h.state.config.tavilyApiKey, 'new');
});

// Lost edits: explicitly rechecking a failed read must never issue a second write.
// An unrelated saved key cannot be mistaken for the requested one.
for (const persisted of [true, false]) {
    test(`read-back checks the submitted key and keeps unsaved edits (stored: ${persisted})`, async t => {
        let reads = 0;
        const h = mount(t, catalog, async () => {
            if (++reads === 1) throw new Error('offline');
            return mergeSharedAgentSettings(h.state.config, {
                exaApiKey: 'unrelated', ...(persisted ? { tavilyApiKey: 'new' } : {}),
            });
        });
        h.edit('tavily-api-key', 'new');
        h.field('save-web').click();
        t.mock.timers.tick(5000);
        await setImmediate();
        h.get('[data-recheck-save]').click();
        h.get('[data-recheck-save]').click();
        await setImmediate();
        assert.equal(reads, 2);
        assert.equal(h.writes.length, 1);
        assert.equal(h.state.config.exaApiKey, 'unrelated');
        assert.equal(h.state.config.tavilyApiKey, persisted ? 'new' : 'search-a');
        assert.equal(h.field('tavily-api-key').value, 'new');
        assert.equal(h.state.configDirty, !persisted);
        assert.equal(h.state.configSave.status, persisted ? 'success' : 'error');
    });
}

// Billing: a delegate choice must target the right supplier even for identical
// model names, and never move the main or compression recipient.
test('pinning and unpinning a delegate leaves both other recipients intact', t => {
    const { field, get, finish, state, pending } = mount(t);
    field('settings-toggle').click();
    field('delegate-summary').click();
    get('.xb-model-chooser [aria-label="Two"] button').click();
    assert.deepEqual(pending().payload, { selection: { scope: 'assistantDelegate', modelId: 'b1' } });
    finish();
    assert.equal(state.config.mainModelId, 'a1');
    assert.deepEqual(state.config.selections, { compaction: 'b1', assistantDelegate: 'b1' });
    field('delegate-summary').click();
    get('.xb-model-chooser [aria-pressed]').click();
    finish();
    assert.deepEqual(state.config.selections, { compaction: 'b1' });
    assert.equal(state.config.mainModelId, 'a1');
});

// Billing: even the first successful setup needs an explicit selection.
// A failure or a late receipt after closing settings must not start a choice.
for (const leave of [false, true]) {
    test(`saving the first model never activates it implicitly (leave: ${leave})`, t => {
        const { field, edit, get, finish, state, picker, pending } = mount(t, {});
        picker.openModels();
        edit('service-name', 'First');
        field('add-model').click();
        edit('model', 'first-model');
        field('apply-model').click();
        field('save').click();
        finish(false);
        assert.equal(get('.xb-model-chooser'), null);
        assert.equal(state.config.services.length, 0);
        field('save').click();
        if (leave) field('api-close').click();
        finish();
        assert.equal(state.config.mainModelId, '');
        assert.equal(pending(), undefined);
        if (leave) {
            assert.equal(get('.xb-model-chooser'), null);
            picker.openModels();
        }
        get('.xb-model-chooser [aria-pressed]').click();
        finish();
        assert.equal(state.config.mainModelId, state.config.services[0].models[0].id);
    });
}
