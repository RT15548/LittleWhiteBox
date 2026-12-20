import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { parseHTML } from 'linkedom';
import { createCharacterReferenceEditor } from '../../shared/character-reference-editor.js';
import { apiFieldsFor, createDefaultSettings, validateConnection } from './settings-model.js';
import { createSettingsRepository } from './settings-repository.js';
import { bindSettingsPresetList } from './settings-preset-list.js';
import { bindStyleReferences } from './settings-style-references.js';
import { bindTestView } from './settings-test-view.js';
import { bindImageApiFields } from './settings-image-api.js';
import { createApiPresetPage } from '../../shared/api-preset-page.js';
import { pullModelsForProvider } from '../../../agent-core/model-list.js';
import { setHostChatCompletionsRequestHeadersProvider } from '../../../../shared/host-llm/chat-completions/client.js';

const PAGE = readFileSync(new URL('./settings.html', import.meta.url), 'utf8');
const IMAGE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN3sAAAAASUVORK5CYII=';

test('shared portrait editor reflects paid opt-in, restores failed changes and survives rerender during save', async () => {
    const { document, window } = parseHTML(PAGE);
    const file = 'lwb-novel-character-ref-0b2cde11-542d-474d-8bea-962ac6745011.png';
    const character = { id: 'alice', novelReferenceFile: file };
    const operation = Promise.withResolvers();
    const mount = createCharacterReferenceEditor({ save: async ({ characterId, toggle }) => {
        assert.equal(characterId, 'alice');
        if (toggle.provider === 'gemini') throw new Error('save failed');
        return operation.promise;
    } });
    let row = mount(document, character);
    const switches = () => [...row.querySelectorAll('[data-reference-provider]')];
    const toggle = index => {
        const box = switches()[index];
        box.checked = !box.checked;
        box.dispatchEvent(new window.Event('change'));
    };
    assert.match(row.textContent, /NovelAI.*\+5 Anlas/);
    assert.deepEqual(switches().map(box => box.checked), [false, false, true]);
    toggle(1);
    await nextTurn();
    assert.match(row.textContent, /save failed/);
    assert.equal(switches()[1].checked, false);
    toggle(2);
    row = mount(document, character);
    assert.ok(switches().every(box => box.disabled));
    operation.resolve({ file, providers: [] });
    await nextTurn();
    assert.ok(switches().every(box => !box.checked && !box.disabled));
    assert.equal(row.querySelector('img').hidden, false);
});

test('portrait strip adds up to four photos, selects a new primary and removes the chosen photo', async t => {
    const { document, window } = parseHTML(PAGE);
    const originalDocument = globalThis.document;
    const originalBitmap = globalThis.createImageBitmap;
    globalThis.document = document;
    const decode = Promise.withResolvers();
    globalThis.createImageBitmap = () => decode.promise;
    t.after(() => { globalThis.document = originalDocument; globalThis.createImageBitmap = originalBitmap; });
    const create = document.createElement.bind(document);
    t.mock.method(document, 'createElement', tag => tag === 'canvas' ? {
        getContext: () => ({ fillRect() {}, drawImage() {} }),
        toBlob: callback => callback(new Blob([atob(IMAGE)])),
    } : create(tag));
    const files = [1, 2, 3, 4].map(i => `lwb-novel-character-ref-0b2cde11-542d-474d-8bea-962ac674501${i}.png`);
    const changes = [];
    let saving = false;
    const submit = document.getElementById('mm-generate');
    const view = bindTestView({ document, provider: 'gemini', isSaving: () => saving, report() {} });
    t.after(() => view.destroy());
    async function whileSaving(operation) {
        saving = true;
        view.refreshSubmit();
        try { return await operation(); }
        finally { saving = false; view.refreshSubmit(); }
    }
    const mount = createCharacterReferenceEditor({ provider: 'gemini', whileSaving, save: async change => {
        changes.push(change);
        if (change.operation === 'add') return { file: files[0], extraFiles: files.slice(1), providers: ['gemini'] };
        if (change.operation === 'promote') return { file: files[2], extraFiles: [files[0], files[1], files[3]], providers: ['gemini'] };
        return { file: files[2], extraFiles: [files[0], files[1]], providers: ['gemini'] };
    } });
    const row = mount(document, { id: 'alice', characterReference: { file: files[0], providers: ['gemini'] } });
    const add = row.querySelector('.nd-reference-add');
    const input = row.querySelector('.nd-character-reference-input');
    const pick = async count => {
        add.click();
        input.files = Array.from({ length: count }, () => new Blob(['sample'], { type: 'image/jpeg' }));
        input.dispatchEvent(new window.Event('change'));
        await nextTurn();
    };
    await pick(4);
    assert.equal(changes.length, 0);
    assert.match(row.textContent, /最多添加 4 张/);
    await pick(3);
    assert.equal(submit.disabled, true);
    assert.equal(changes.length, 0);
    decode.resolve({ width: 10, height: 10, close() {} });
    await nextTurn();
    assert.equal(submit.disabled, false);
    assert.equal(changes.length, 1);
    assert.equal(changes[0].images.length, 3);
    assert.equal(add.hidden, true);
    const thumbs = () => [...row.querySelectorAll('.nd-reference-thumb')];
    const [promote, , remove] = row.querySelectorAll('.nd-reference-actions button');
    assert.ok(promote.hidden);
    thumbs()[2].click();
    assert.equal(promote.hidden, false);
    promote.click();
    await nextTurn();
    assert.equal(changes[1].targetFile, files[2]);
    assert.equal(thumbs()[0].dataset.file, files[2]);
    assert.equal(thumbs()[0].textContent, '主图');
    thumbs()[3].click();
    remove.click();
    await nextTurn();
    assert.equal(changes[2].targetFile, files[3]);
    assert.equal(changes[2].characterId, 'alice');
    assert.equal(add.hidden, false);
    globalThis.createImageBitmap = async () => { throw new Error('bad image'); };
    await pick(1);
    assert.equal(submit.disabled, false);
    assert.equal(changes.length, 3);
    assert.match(row.textContent, /PNG/);
});

// 错用旧鉴权会发起无效的付费分析；未保存时不得启动试画。
test('Gemini test drawing waits for the selected authentication to be saved or reverted', async () => {
    const { document } = parseHTML(PAGE);
    const provider = 'gemini', settings = createDefaultSettings(provider);
    const fields = bindImageApiFields({ document, provider, report() {} });
    fields.fill(settings);
    const sent = [];
    const view = bindTestView({ document, provider, getSettings: () => settings, report() {},
        hasUnsavedAuth: () => fields.read().authMode !== settings.authMode,
        loadRuntime: async () => ({ generateTestImage: async (_provider, input) => {
            sent.push(input.settings.authMode);
            return { images: [] };
        } }),
    });
    document.getElementById('mm-prompt').value = 'winter bridge';
    async function draw() {
        view.refreshSubmit();
        document.getElementById('mm-generate').click();
        await nextTurn();
    }
    try {
        document.querySelector('[data-auth-mode="bearer"]').click();
        await draw();
        assert.deepEqual(sent, []);
        Object.assign(settings, fields.read());
        await draw();
        document.querySelector('[data-auth-mode="native"]').click();
        await draw();
        assert.deepEqual(sent, ['bearer']);
        document.querySelector('[data-auth-mode="bearer"]').click();
        await draw();
        assert.deepEqual(sent, ['bearer', 'bearer']);
    } finally { view.destroy(); }
});

// 鉴权协议错配：旧预设保持原生，另存 Bearer 后重载、切换不能串用。
test('Gemini auth follows the selected API preset after reload', async () => {
    const provider = 'gemini';
    let disk = createDefaultSettings(provider);
    delete disk.apiPresets[0].config.authMode;
    const create = () => createSettingsRepository(() => ({
        getStrict: async () => structuredClone(disk),
        setAndSave: async (_key, value) => { disk = structuredClone(value); },
    }));
    const { document } = parseHTML(PAGE);
    const binding = bindImageApiFields({ document, provider, report() {} });
    const repository = create();
    binding.fill(await repository.load(provider));
    assert.equal(binding.read().authMode, 'native');
    document.querySelector('[data-auth-mode="bearer"]').click();
    await repository.update(provider, draft => {
        draft.apiPresets.push({ id: 'relay', name: 'Relay', config: { ...draft.apiPresets[0].config } });
        draft.activeApiPresetId = 'relay';
        Object.assign(draft, binding.read());
    });
    assert.equal(Object.hasOwn(disk, 'authMode'), false);
    const restored = await create().load(provider);
    assert.equal(restored.authMode, 'bearer');
    for (const preset of restored.apiPresets) {
        binding.fill(preset.config);
        assert.equal(binding.read().authMode, preset.id === 'relay' ? 'bearer' : 'native');
    }
});

test('Responses preset writes validate before prompting, and discovery sends the current draft by the chosen route', async t => {
    const { document } = parseHTML(PAGE);
    const previousOption = document.defaultView.Option;
    document.defaultView.Option = function Option(label, value) {
        const node = document.createElement('option');
        node.value = value;
        node.textContent = label;
        return node;
    };
    t.after(() => { document.defaultView.Option = previousOption; });
    const query = selector => document.querySelector(selector);
    const provider = 'openai', fields = apiFieldsFor(provider);
    let sendMode = 'frontend', writes = 0, prompts = 0, focusCount = 0;
    let persisted = createDefaultSettings(provider);
    const baseUrl = 'https://offline.invalid/custom/v1', apiKey = 'offline-draft-key';
    const model = query('[name="responsesModel"]');
    model.focus = () => { focusCount++; };
    query('[name="apiBaseUrl"]').value = baseUrl;
    query('[name="apiKey"]').value = apiKey;
    setHostChatCompletionsRequestHeadersProvider(() => ({ 'X-Test-CSRF': 'offline-token' }));
    t.after(() => setHostChatCompletionsRequestHeadersProvider(null));
    const data = [{ id: 'luna' }, { id: 'luna-image' }, { id: 'luna-image' }];
    const network = t.mock.method(globalThis, 'fetch', async () => Response.json({ data }));
    const binding = bindImageApiFields({ document, provider, report: () => {}, getSendMode: () => sendMode,
        pullModels: pullModelsForProvider });
    binding.fill(persisted);
    const page = createApiPresetPage({
        presetOptions: { fields, normalizeConfig: value => validateConnection(provider, { ...persisted.apiPresets[0].config, ...value }) },
        getSettings: () => persisted, getSettingsDocument: () => document, querySettings: query,
        containerSelector: '#mm-api-presets', panelSelector: '[data-page="api"]', formSelector: '#mm-api-form',
        readConfig: () => ({ apiBaseUrl: baseUrl, apiKey, timeout: 180000, sendMode, ...binding.read() }),
        fillConfig: binding.fill, validateForm: binding.validate,
        prompt: () => { prompts++; return 'Responses preset'; },
        persist: async change => { writes++; change(persisted); return true; },
        createListView: () => ({ refresh() {}, destroy() {} }),
    });
    t.after(() => { page.destroy(); binding.destroy(); });
    page.ensureBar();
    query('[data-image-api="responses"]').click();
    for (const action of ['overwrite', 'save-as']) {
        query(`[data-action="${action}"]`).click();
        await nextTurn();
    }
    assert.equal(writes, 0);
    assert.equal(prompts, 0);
    assert.equal(focusCount, 2);
    assert.equal(model.getAttribute('aria-invalid'), 'true');
    for (sendMode of ['frontend', 'backend']) {
        query('#mm-pull-models').click();
        await nextTurn();
        assert.deepEqual([...query('#mm-model-list').querySelectorAll('option')].map(option => option.value).filter(Boolean), ['luna', 'luna-image']);
    }
    const [[direct, directInit], [host, hostInit]] = network.mock.calls.map(call => call.arguments);
    assert.equal(direct, `${baseUrl}/models`);
    assert.equal(directInit.headers.Authorization, `Bearer ${apiKey}`);
    assert.equal(host, '/api/backends/chat-completions/status');
    assert.deepEqual(JSON.parse(hostInit.body), { chat_completion_source: 'openai', reverse_proxy: baseUrl, proxy_password: apiKey });
    assert.equal(network.mock.callCount(), 2);
    model.value = 'manual-caller';
    query('[data-action="save-as"]').click();
    await nextTurn();
    assert.equal(writes, 1);
    assert.equal(persisted.apiPresets.find(preset => preset.id === persisted.activeApiPresetId).config.responsesModel, 'manual-caller');
    query('[data-image-api="images"]').click();
    query('[data-action="overwrite"]').click();
    await nextTurn();
    const saved = persisted.apiPresets.find(preset => preset.id === persisted.activeApiPresetId).config;
    assert.equal(saved.imageApi, 'images');
    assert.equal(saved.responsesModel, 'manual-caller');
    binding.fill(saved);
    query('[data-image-api="responses"]').click();
    assert.equal(binding.read().responsesModel, 'manual-caller');
    assert.deepEqual(await pullModelsForProvider({ provider: 'openai-responses', baseUrl, apiKey }), ['luna']);
});

test('saving a prompt leaves later edits dirty until the user saves them', async () => {
    const { window, document } = parseHTML(PAGE);
    window.confirm = () => true;
    window.prompt = () => null;
    const root = document.querySelector('[data-presets="prompt"]');
    const saved = { promptPresets: [{ id: 'p', name: 'P', opening: 'original' }], selectedPromptPresetId: 'p' };
    const firstSave = Promise.withResolvers();
    let text, pending = firstSave.promise;
    const list = bindSettingsPresetList({ root, label: 'Prompt', getState: () => saved,
        persist: async mutator => { await pending; mutator(saved); },
        listKey: 'promptPresets', selectionKey: 'selectedPromptPresetId',
        readFields: () => ({ opening: text }), fillFields: fields => { text = fields.opening; },
    });
    try {
        const save = root.querySelector('[data-preset-action="save"]');
        text = 'first';
        save.click();
        text = 'first and second';
        firstSave.resolve();
        await nextTurn();
        assert.equal(saved.promptPresets[0].opening, 'first');
        assert.equal(text, 'first and second');
        assert.equal(list.isDirty(), true);
        pending = undefined;
        save.click();
        await nextTurn();
        assert.equal(saved.promptPresets[0].opening, 'first and second');
        assert.equal(list.isDirty(), false);
    } finally { list.destroy(); }
});

test('parameter presets save drafts, survive failed writes, switch and delete safely', async () => {
    const { window, document } = parseHTML(PAGE);
    const provider = 'gemini';
    let persisted;
    let failure = false;
    let name = 'Portrait';
    window.prompt = () => name;
    window.confirm = () => true;
    const settings = createSettingsRepository(() => ({ getStrict: async () => null, setAndSave: async (_key, value) => {
        if (failure) throw Error('unavailable');
        persisted = value;
    } }));
    const root = document.querySelector('[data-presets="params"]');
    const input = document.querySelector('[name="positivePrefix"]');
    let fields;
    const bar = bindSettingsPresetList({ root, label: 'Parameters', getState: () => settings.get(provider),
        persist: mutator => settings.update(provider, mutator), listKey: 'paramsPresets', selectionKey: 'selectedParamsPresetId',
        readFields: () => ({ ...fields, positivePrefix: input.value }),
        fillFields: value => { fields = value; input.value = value.positivePrefix; },
    });
    const action = async action => { root.querySelector(`[data-preset-action="${action}"]`).click(); await nextTurn(); };
    const selectPreset = async id => {
        root.querySelector(`.preset-row[data-preset-id="${id}"]`).click();
        await nextTurn();
    };
    input.value = 'Watercolor';
    assert.equal(bar.isDirty(), true);
    await action('add');
    const portrait = persisted.selectedParamsPresetId;
    assert.notEqual(portrait, 'default');
    assert.equal(persisted.paramsPresets[1].positivePrefix, 'Watercolor');
    input.value = 'Unsaved';
    failure = true;
    await action('save');
    assert.equal(input.value, 'Unsaved');
    assert.equal(persisted.paramsPresets[1].positivePrefix, 'Watercolor');
    assert.ok(root.querySelector('[role="status"]').classList.contains('error'));
    failure = false;
    name = 'Illustration';
    const renameInput = root.querySelector('[aria-current="true"] input');
    renameInput.dispatchEvent(new window.Event('focusin', { bubbles: true }));
    renameInput.value = name;
    renameInput.dispatchEvent(new window.Event('change', { bubbles: true }));
    renameInput.dispatchEvent(new window.Event('focusout', { bubbles: true }));
    await nextTurn();
    assert.equal(persisted.paramsPresets[1].name, name);
    assert.equal(input.value, 'Unsaved');
    await selectPreset('default');
    assert.equal(persisted.selectedParamsPresetId, 'default');
    assert.equal(input.value, '');
    await selectPreset(portrait);
    assert.equal(input.value, 'Watercolor');
    root.querySelector(`[data-preset-action="delete"][data-preset-id="${portrait}"]`).click();
    await nextTurn();
    assert.deepEqual(persisted.paramsPresets.map(item => item.id), ['default']);
    assert.equal(persisted.selectedParamsPresetId, 'default');
    bar.destroy();
});

test('style tiles stage until save, preview, retry, toggle, copy, switch and retire only the last binding', async t => {
    const { document, window } = parseHTML(PAGE);
    const provider = 'gemini';
    const query = selector => document.querySelector(selector);
    window.prompt = () => 'Copy';
    window.confirm = () => true;
    const retired = [], uploads = [];
    const root = {};
    const storage = { getStrict: async key => root[key], setAndSave: async (key, value) => { root[key] = value; } };
    const repo = createSettingsRepository(() => storage, removed => retired.push(...removed));
    const styles = bindStyleReferences(document, { getCurrentUserHandle: () => 'user', getRequestHeaders: () => ({}) });
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem() { return null; }, setItem() {}, removeItem() {} } });
    const bitmap = globalThis.createImageBitmap;
    globalThis.createImageBitmap = async () => ({ width: 1800, height: 900, close() {} });
    t.after(() => {
        globalThis.createImageBitmap = bitmap;
        if (original) Object.defineProperty(globalThis, 'localStorage', original);
        else delete globalThis.localStorage;
        styles.destroy();
    });
    const create = document.createElement.bind(document);
    t.mock.method(document, 'createElement', tag => {
        const node = create(tag);
        if (tag === 'canvas') {
            node.getContext = () => ({ fillRect() {}, drawImage() {} });
            node.toBlob = callback => {
                assert.equal(node.width, 1536);
                assert.equal(node.height, 768);
                callback(new Blob([atob(IMAGE)]));
            };
        }
        return node;
    });
    t.mock.method(globalThis, 'fetch', async (url, { body }) => {
        assert.equal(url, '/api/files/upload');
        uploads.push(JSON.parse(body).name);
        return new Response('', { status: uploads.length === 2 ? 500 : 200 });
    });
    const dialog = query('#mm-style-preview');
    dialog.showModal = () => { dialog.open = true; };
    dialog.close = () => { dialog.open = false; };
    const picker = query('#mm-style-files');
    const checkbox = query('[name="styleReferenceEnabled"]');
    const pick = count => {
        picker.files = Array.from({ length: count }, () => new Blob(['sample'], { type: 'image/webp' }));
        picker.dispatchEvent(new window.Event('change'));
    };
    let fields;
    const bar = bindSettingsPresetList({ root: query('[data-presets="params"]'), label: 'Parameters',
        getState: () => repo.get(provider), listKey: 'paramsPresets', selectionKey: 'selectedParamsPresetId',
        persist: (mutate, value) => styles.save(value, () => repo.update(provider, mutate)),
        readFields: () => ({ ...fields, ...styles.read() }),
        fillFields: value => { fields = value; styles.fill(value); } });
    t.after(() => bar.destroy());
    const action = async name => { query(`[data-preset-action="${name}"]`).click(); await nextTurn(); };
    pick(2);
    const names = styles.read().styleReferenceFiles;
    assert.equal(names.length, 2);
    assert.equal(checkbox.checked, true);
    assert.equal(bar.isDirty(), true);
    assert.equal(uploads.length, 0);
    query('.mm-style-thumb').click();
    assert.equal(dialog.open, true);
    dialog.click();
    assert.equal(dialog.open, false);
    pick(3);
    assert.match(query('#mm-style-status').textContent, /4/);
    await action('save');
    assert.equal(root.settings, undefined);
    assert.equal(bar.isDirty(), true);
    await action('save');
    assert.deepEqual(uploads, [...names, ...names]);
    assert.deepEqual(root.settings.paramsPresets[0].styleReferenceFiles, names);
    assert.equal(bar.isDirty(), false);
    assert.ok(query('.mm-style-thumb img').src.endsWith(names[0]));
    assert.equal(query('.mm-style-thumb img').loading, 'lazy');
    await action('duplicate');
    assert.equal(root.settings.paramsPresets.length, 2);
    checkbox.checked = false;
    await action('save');
    assert.equal(root.settings.paramsPresets[1].styleReferenceEnabled, false);
    assert.deepEqual(root.settings.paramsPresets[1].styleReferenceFiles, names);
    query('.mm-style-remove').click();
    await action('save');
    assert.deepEqual(root.settings.paramsPresets[1].styleReferenceFiles, names.slice(1));
    assert.deepEqual(retired, []);
    query('.preset-row[data-preset-id="default"]').click();
    await nextTurn();
    assert.equal(checkbox.checked, true);
    assert.deepEqual(styles.read().styleReferenceFiles, names);
    await action('delete');
    assert.deepEqual(retired, [names[0]]);
    assert.equal(uploads.length, 4);
    query('.mm-style-remove').click();
    assert.equal(checkbox.disabled, true);
    await action('save');
    assert.deepEqual(retired, names);
});

test('uploaded references reach only the current test request; removed and closed references do not leak', async () => {
    const { window, document } = parseHTML(PAGE);
    window.HTMLElement.prototype.scrollIntoView = () => {};
    const provider = 'openai';
    const settings = createDefaultSettings(provider);
    const image = new Blob([Uint8Array.from(atob(IMAGE), character => character.charCodeAt(0))], { type: 'image/png' });
    const inputs = [];
    let finish, saving = false;
    const binding = bindTestView({ document, provider, getSettings: () => settings, report: () => {}, isSaving: () => saving,
        readBlob: async blob => `data:${blob.type};base64,${IMAGE}`,
        loadRuntime: async () => ({ generateTestImage: (id, input) => {
            assert.equal(id, provider);
            inputs.push(input);
            return new Promise(resolve => { finish = resolve; });
        } }),
    });
    const $ = id => document.getElementById(id);
    const upload = async files => {
        $('mm-reference-files').files = files;
        $('mm-reference-files').dispatchEvent(new window.Event('change'));
        await nextTurn();
    };
    await upload([new Blob(['fake'], { type: 'text/html' }), image]);
    assert.equal($('mm-references').children.length, 0);
    await upload([image, image]);
    assert.equal($('mm-references').children.length, 2);
    $('mm-references').querySelector('button').click();
    $('mm-prompt').value = 'Retain the frame';
    saving = true;
    binding.refreshSubmit();
    assert.equal($('mm-generate').disabled, true);
    $('mm-generate').dispatchEvent(new window.Event('click'));
    await nextTurn();
    assert.equal(inputs.length, 0);
    saving = false;
    binding.refreshSubmit();
    assert.equal($('mm-generate').disabled, false);
    $('mm-generate').click();
    await nextTurn();
    assert.deepEqual(inputs[0].referenceImages, [{ mimeType: 'image/png', data: IMAGE }]);
    assert.equal(inputs[0].prompt, 'Retain the frame');
    binding.refreshSubmit();
    assert.equal($('mm-generate').disabled, true);
    assert.equal(Object.hasOwn(inputs[0].settings, 'referenceImages'), false);
    $('mm-cancel').click();
    assert.equal(inputs[0].signal.aborted, true);
    finish({ images: [image] });
    await nextTurn();
    assert.equal($('mm-test-results').children.length, 1);
    $('mm-test-results').querySelector('button').click();
    await nextTurn();
    assert.equal($('mm-references').children.length, 2);
    binding.destroy();
    assert.equal($('mm-references').children.length, 0);
    assert.equal($('mm-test-results').children.length, 0);
});
