import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { installSelectValue } from '../../agent-core/tests/helpers/select-value.js';
import { bindDeliveryPanel } from '../plugins/delivery/panel.js';
import { DEFAULT_REQUIREMENTS } from '../plugins/delivery/protocol.js';
import { bindSettingsMenu } from '../app-src/ui/settings-menu.js';
import { bindCompactionPanel } from '../app-src/ui/compaction-panel.js';
import { bindApiPopover } from '../app-src/ui/api-entry.js';
import { buildAppMarkup } from '../app-src/ui/app-shell.js';

function mount(adapter) {
    const { document, window } = parseHTML(`<html><body>${buildAppMarkup({ config: {}, configSave: {} })}</body></html>`);
    const root = document.body;
    const bindPopover = bindSettingsMenu(root);
    const openApi = bindApiPopover(root, bindPopover);
    const { refreshStatus: refresh } = bindDeliveryPanel(root, { getProviderConfig: () => ({ provider: 'google' }), ...adapter, bindPopover });
    const get = selector => root.querySelector(selector);
    const event = (name, extra) => Object.assign(new window.Event(name, { bubbles: true, cancelable: true }), extra);
    const openSettings = () => get('#xb-assistant-settings-toggle').click();
    return { get, event, refresh, openApi, openSettings, root, bindPage: bindPopover, summary: get('#xb-assistant-delivery-summary'), text: get('#xb-assistant-delivery-requirements'),
        panel: get('#xb-assistant-delivery-popover'), enabled: get('[data-delivery-enabled]'), save: get('[data-delivery-save]') };
}

test('settings preserve drafts across dismissal; only saving changes running preferences', () => {
    let stored = { enabled: false, requirements: DEFAULT_REQUIREMENTS }, reject = true;
    const { get, event, openSettings, summary, text, enabled, panel, save } = mount({ load: () => stored, save(value) {
        if (reject) throw new Error('storage full');
        stored = value;
    } });
    assert.ok(!get('#xb-assistant-api-popover').contains(panel));
    assert.equal(get('.xb-assistant-sidebar').contains(summary), false);
    openSettings();
    summary.click(); enabled.checked = true; enabled.dispatchEvent(event('change'));
    text.value = 'test draft'; text.dispatchEvent(event('input'));
    const escape = event('keydown', { key: 'Escape' });
    text.dispatchEvent(escape);
    assert.ok(get('#xb-assistant-settings-menu').hidden && escape.defaultPrevented);
    openSettings();
    summary.click(); assert.equal(text.value, 'test draft'); assert.equal(save.disabled, false);
    save.click(); assert.ok(!stored.enabled && !save.disabled);
    reject = false; save.click(); assert.deepEqual(stored, { enabled: true, requirements: 'test draft' });
    get('[data-delivery-default]').click(); assert.equal(text.value, DEFAULT_REQUIREMENTS); assert.equal(enabled.checked, true);
    get('[data-delivery-discard]').click(); assert.equal(text.value, 'test draft'); assert.ok(save.disabled);
    get('#xb-assistant-input').dispatchEvent(event('pointerdown')); assert.ok(get('#xb-assistant-settings-menu').hidden);
});

test('host and keyboard activation share one popover and preserve the draft across preset changes', () => {
    let config = { provider: 'openai-compatible', toolMode: 'native' };
    const { get, event, summary, text, panel, refresh, openApi, openSettings } = mount({ getProviderConfig: () => config,
        load: () => ({ enabled: true, requirements: 'saved' }), save: assert.fail });
    const api = get('#xb-assistant-api-popover'), notice = get('[data-delivery-availability]');
    openSettings(); summary.click(); text.value = 'unsaved'; text.dispatchEvent(event('input'));
    assert.ok(notice.hidden);
    openApi(); openApi(); assert.ok(panel.hidden && !api.hidden);
    config.toolMode = 'tagged-json'; refresh();
    get('#xb-assistant-api-close').click();
    summary.click(); assert.ok(!panel.hidden && api.hidden && notice.hidden); assert.equal(text.value, 'unsaved');
    config = { provider: 'google', toolMode: 'tagged-json' }; refresh();
    assert.ok(notice.hidden); // An inactive compatibility field does not change Gemini's native protocol.
    const escape = event('keydown', { key: 'Escape' }); text.dispatchEvent(escape);
    assert.ok(get('#xb-assistant-settings-menu').hidden && escape.defaultPrevented);
});

test('unreadable preferences leave the shell available and require explicit reset and save to recover', () => {
    let persisted;
    const { get, openSettings, summary, enabled, save } = mount({ load() { throw new Error('invalid settings'); }, save(value) { persisted = value; } });
    openSettings(); summary.click(); assert.ok(enabled.disabled); assert.ok(save.disabled);
    get('[data-delivery-default]').click(); assert.ok(!save.disabled && !enabled.disabled);
    assert.equal(persisted, undefined); save.click();
    assert.deepEqual(persisted, { enabled: false, requirements: DEFAULT_REQUIREMENTS });
});

test('choosing unconfigured logistics opens its API editor immediately; follow-main keeps the logistics settings', t => {
    const { root, bindPage, get, openSettings, event, openApi } = mount({ load: () => ({}), save: assert.fail });
    installSelectValue(t, root.ownerDocument.defaultView);
    let choice = 'main', configured = false, opens = 0;
    bindCompactionPanel(root, { bindPage, getConfig: () => ({ currentPresetName: 'Main',
        logisticsPresetName: configured ? 'Cheap' : '', presets: { Main: { model: 'Main' }, Cheap: { model: 'Cheap' } } }),
        getChoice: () => choice, choose(role) { choice = role; }, openApi(role) { assert.equal(role, 'logistics'); opens++; openApi(); } });
    openSettings();
    get('#xb-assistant-compaction-summary').click();
    const select = get('#xb-assistant-compaction-api');
    select.value = 'logistics'; select.dispatchEvent(event('change'));
    assert.equal(choice, 'logistics'); assert.equal(opens, 1);
    assert.equal(get('#xb-assistant-api-popover').hidden, false);
    configured = true;
    get('#xb-assistant-api-close').click(); get('#xb-assistant-compaction-summary').click();
    select.value = 'main'; select.dispatchEvent(event('change'));
    assert.equal(choice, 'main'); assert.equal(opens, 1);
    get('[data-compaction-back]').click(); get('#xb-assistant-settings-close').click();
    assert.ok(get('#xb-assistant-settings-menu').hidden);
});
