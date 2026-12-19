import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { createPlayerView } from '../studio/player.js';

test('Fish drawer previews the actual take, allows per-line overrides and can return to the Agent choice', async t => {
    const { window, document } = parseHTML('<html><body></body></html>');
    // linkedom lacks Option(), select.add() and the select.value setter.
    const create = document.createElement.bind(document);
    t.mock.method(document, 'createElement', tag => {
        const node = create(tag);
        if (tag === 'select') {
            node.add = option => node.append(option);
            Object.defineProperty(node, 'value', { writable: true });
        }
        return node;
    });
    function Option(label, id) {
        const option = create('option');
        option.value = id;
        option.textContent = label;
        return option;
    }
    const env = { document, window, Option, matchMedia: () => ({ matches: true }),
        getComputedStyle: () => ({ getPropertyValue: () => '' }) };
    const before = Object.fromEntries(Object.keys(env).map(k => [k, globalThis[k]]));
    Object.assign(globalThis, env);
    const config = { showFloatingButton: true, fish: { model: 's2-pro' } };
    const state = {
        messageId: 2, status: 'ended', index: 0, progress: 0, duration: 0, rate: 1,
        rows: [
            { text: '到家了。', provider: 'fish' },
            { text: '等等！', provider: 'fish', fishModel: 'drama-3', fishReason: '剧烈喘息' },
            { text: '我来了。', provider: 'doubao' },
        ],
        takes: [{ id: 1, provider: 'fish', model: 's3-pro' }],
    };
    const applied = [];
    const transport = { state, edit(index, patch) {
        applied.push([index, patch]);
        state.rows[index] = { ...state.rows[index], ...patch };
        view.refresh();
    } };
    const view = createPlayerView({ transport, getConfig: () => config, provider: () => 'fish' });
    t.after(() => { view.dispose(); Object.assign(globalThis, before); });
    view.refresh();
    document.querySelector('#xb-tts-floating').shadowRoot.querySelector('[aria-label="台词与下载"]').click();
    const drawer = document.querySelector('#xb-tts-lines').shadowRoot;
    const line = (i, selector) => drawer.querySelectorAll('.line')[i].querySelector(selector);
    const submit = () => line(1, '[aria-label="应用并播放本句"]');
    const change = async value => {
        const choice = line(1, 'select[aria-label="本句 Fish 模型"]');
        choice.value = value;
        await choice.onchange();
    };
    assert.equal(line(0, '.fish-model').textContent, 'S3 Pro');
    assert.ok(line(0, '[aria-label="版本"]'));
    assert.equal(line(2, '.fish-model'), null);
    assert.equal(line(1, '.fish-model').textContent, 'Drama 3');
    line(1, '.fish-model').click();
    assert.match(line(1, '.editor').textContent, /剧烈喘息/);
    assert.ok(submit().disabled);
    await change('drama-3');
    assert.ok(submit().disabled);
    await change('s2-pro');
    assert.equal(submit().disabled, false);
    line(1, '[aria-label="取消"]').click();
    assert.deepEqual(applied, []);
    line(1, '.fish-model').click();
    await change('s2-pro');
    submit().click();
    assert.equal(line(1, '.fish-model').textContent, 'S2 Pro');
    line(1, '.fish-model').click();
    assert.equal(line(1, 'select').value, 's2-pro');
    await change('');
    submit().click();
    assert.equal(line(1, '.fish-model').textContent, 'Drama 3');
    assert.deepEqual(applied, [[1, { fishOverride: 's2-pro' }], [1, { fishOverride: '' }]]);
    assert.equal(config.fish.model, 's2-pro');
});
