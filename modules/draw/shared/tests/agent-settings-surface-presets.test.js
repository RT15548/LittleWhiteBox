import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { parseHTML } from 'linkedom';
import { createDrawAgentSettingsSurface } from '../agent-settings-surface.js';
import { mergeSharedAgentSettings } from '../../../agent-core/settings-repository.js';

test('drawing saves its service without changing main and reloads later changes after confirmation', async t => {
    const { document, window } = parseHTML('<html><body><div id="root"></div></body></html>');
    const prototype = window.HTMLSelectElement.prototype;
    const originalValue = Object.getOwnPropertyDescriptor(prototype, 'value');
    Object.defineProperty(prototype, 'value', {
        configurable: true,
        get() { return this.querySelector('option[selected]')?.value || ''; },
        set(value) { this.querySelectorAll('option').forEach(option => option.toggleAttribute('selected', option.value === String(value))); },
    });
    const originals = Object.fromEntries(['document', 'window', 'CustomEvent'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    Object.assign(globalThis, { document, window, CustomEvent: window.CustomEvent });
    let stored = { currentPresetName: 'A', presets: {
        A: { provider: 'openai-compatible', model: 'saved' },
        B: {},
    } };
    let loads = 0;
    let finishSave;
    let submitted;
    const root = document.getElementById('root');
    const surface = createDrawAgentSettingsSurface({
        getRoot: () => root,
        loadSettings: async () => { loads += 1; return stored; },
        saveSettings: patch => new Promise(resolve => {
            submitted = mergeSharedAgentSettings(stored, patch);
            finishSave = () => { stored = submitted; resolve({ ok: true, config: stored }); };
        }),
    });
    t.after(() => {
        surface.destroy();
        Object.defineProperty(prototype, 'value', originalValue);
        for (const [key, descriptor] of Object.entries(originals)) {
            if (descriptor) Object.defineProperty(globalThis, key, descriptor);
            else delete globalThis[key];
        }
    });
    const click = selector => root.querySelector(selector).dispatchEvent(new window.Event('click', { bubbles: true }));
    const edit = value => {
        const input = root.querySelector('#xb-assistant-model');
        input.value = value;
        input.dispatchEvent(new window.Event('input', { bubbles: true }));
    };
    await surface.refresh();
    click('[data-edit-model]');
    edit('unsaved');
    await surface.refresh();
    assert.equal(loads, 1);
    assert.equal(root.querySelector('#xb-assistant-model').value, 'unsaved');
    click('#xb-assistant-apply-model');
    click('#xb-assistant-save');
    assert.equal(submitted.services[0].models[0].model, 'unsaved');
    finishSave();
    await nextTurn();
    const before = stored.services[1];
    stored = mergeSharedAgentSettings(stored, { serviceEdit: { id: before.id, previous: before, service: { ...before, name: 'Remote' } } });
    await surface.refresh();
    assert.equal(surface.getState().config.services[1].name, 'Remote');
    assert.equal(stored.mainModelId, stored.services[0].models[0].id);
});
