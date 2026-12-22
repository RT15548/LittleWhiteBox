import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { createPlayerView } from '../studio/player.js';

function environment(t) {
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
    return view => t.after(() => { view.dispose(); Object.assign(globalThis, before); });
}

test('Fish drawer previews the actual take, allows per-line overrides and can return to the Agent choice', async t => {
    const cleanup = environment(t);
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
    cleanup(view);
    view.refresh();
    document.querySelector('#xb-tts-floating').shadowRoot.querySelector('[aria-label="台词与下载"]').click();
    const drawer = document.querySelector('#xb-tts-lines').shadowRoot;
    const line = (i, selector) => {
        drawer.querySelector('[aria-label="第 ' + (i + 1) + ' 句"]').click();
        assert.equal(drawer.querySelectorAll('.line').length, 1);
        return drawer.querySelector('.line').querySelector(selector);
    };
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

test('Fish actions insert at the caret without replacing selected words or changing other engines', t => {
    const cleanup = environment(t);
    const config = { showFloatingButton: true, fish: { model: 's3-pro-free' } };
    const applied = [];
    const state = { messageId: 1, status: 'idle', index: 0, rows: [
        { text: '等一下，我来了。', provider: 'fish' },
        { text: '好的。', provider: 'doubao' },
        { text: '又见面了。', provider: 'fish', fishOverride: 's1' },
    ], takes: [] };
    const transport = { state, edit(i, patch) { applied.push([i, patch.text]); } };
    const view = createPlayerView({ transport, getConfig: () => config, provider: () => 'fish' });
    cleanup(view);
    view.refresh();
    document.querySelector('#xb-tts-floating').shadowRoot.querySelector('[aria-label="台词与下载"]').click();
    const root = document.querySelector('#xb-tts-lines').shadowRoot;
    const click = label => root.querySelector('[aria-label="' + label + '"]').click();
    click('编辑台词');
    const field = root.querySelector('textarea');
    // linkedom implements neither text selections nor setRangeText.
    Object.assign(field, { selectionStart: 4, selectionEnd: 7, setRangeText(value, from, to, mode) {
        assert.equal(mode, 'end');
        this.value = this.value.slice(0, from) + value + this.value.slice(to);
    } });
    click('喘息');
    assert.equal(field.value, '等一下，[panting]我来了。');
    assert.equal(state.rows[0].text, '等一下，我来了。');
    click('保存并重试本句');
    assert.deepEqual(applied, [[0, '等一下，[panting]我来了。']]);
    for (const index of [2, 3]) {
        click('第 ' + index + ' 句');
        click('编辑台词');
        assert.equal(root.querySelector('.cue-tools'), null);
    }
});

test('generation timing is independent of pacing, radio shares ambience and chorus retries as a group', async t => {
    const cleanup = environment(t);
    const actions = [], listeners = new Set();
    const parts = [
        { speaker: '玛丽娜', roleId: 'marina', text: '待って！', language: 'ja', originalText: '等等！' },
        { speaker: '兰', roleId: 'ran', text: '等等！', language: 'zh' },
    ];
    const line = { speaker: '合唱', parts, type: '合音', addressees: ['天'], addresseeIds: ['sky'], text: parts[0].text,
        ambience: { type: '环境', cue: 'breath' } };
    const state = { messageId: 7, index: 0, status: 'waiting', waitTarget: 0, rows: [line], takes: [] };
    const transport = {
        state, start: id => actions.push(['start', id]), jump: (...args) => actions.push(['jump', ...args]),
        edit: (...args) => actions.push(['edit', ...args]), setRadio: enabled => actions.push(['radio', enabled]),
    };
    const ambience = {
        state: { title: '雨夜', enabled: false, volume: 0.6 },
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        toggle() { this.state.enabled = !this.state.enabled; listeners.forEach(fn => fn()); },
    };
    const config = { studio: { pacing: 'manual', prefetch: true } };
    const view = createPlayerView({
        transport, ambience, getConfig: () => config, provider: () => 'fish',
        preferences(patch) { Object.assign(config.studio, patch); view.refresh(); },
        avatar: (name, id) => id ? 'https://voice.invalid/' + id : '',
        settings: { open: (page, options) => actions.push([page, options.roleId]) },
    });
    cleanup(view);
    view.refresh();
    const find = id => document.querySelector('#xb-tts-' + id).shadowRoot;
    const click = (root, name) => root.querySelector('[aria-label="' + name + '"]').click();
    click(find('floating'), '下一句');
    assert.deepEqual(actions.pop(), ['jump', 0]);
    const trigger = document.createElement('button');
    document.body.append(trigger);
    view.quick(trigger, 5);
    click(find('quick'), '朗读');
    assert.deepEqual(actions.pop(), ['start', 5]);
    view.quick(trigger, 5);
    assert.equal(listeners.size, 0);
    click(find('floating'), '展开');
    const quick = find('quick');
    assert.equal(quick.querySelector('.line-types').textContent, '合音环境');
    assert.equal(quick.querySelector('.quick-source').textContent, '等等！');
    assert.equal(quick.querySelectorAll('.face').length, 3);
    assert.equal(quick.querySelector('[aria-label="提前一句"]').getAttribute('aria-pressed'), 'true');
    click(quick, '按需生成');
    assert.deepEqual(config.studio, { pacing: 'manual', prefetch: false });
    click(quick, '自动');
    assert.deepEqual(config.studio, { pacing: 'auto', prefetch: false });
    click(quick, '环境音开关');
    assert.equal(quick.querySelector('[aria-label="环境音开关"]').getAttribute('aria-pressed'), 'true');
    click(quick, '电台模式');
    assert.equal(listeners.size, 1);
    assert.deepEqual(actions.pop(), ['radio', true]);
    assert.equal(find('radio').querySelector('.radio-name').textContent, '玛丽娜、兰 → 天');
    click(find('radio'), '退出电台');
    assert.deepEqual(actions.pop(), ['radio', false]);
    assert.equal(listeners.size, 0);
    click(find('floating'), '台词与下载');
    const sheet = find('lines');
    click(sheet, '整楼连播');
    assert.deepEqual(actions.pop(), ['jump', 0, { continuous: true }]);
    assert.match(sheet.querySelector('.line-source').textContent, /等等！/);
    assert.match(sheet.querySelector('.line').textContent, /实验性.*玛丽娜、兰/);
    assert.equal(sheet.querySelector('.fish-model,[aria-label="编辑台词"]'), null);
    click(sheet, '整组重抽');
    assert.deepEqual(actions.pop(), ['jump', 0, { single: true, fresh: true }]);
    assert.equal(parts[0].text, '待って！');
});

test('reply switch, per-line sound editor, and radio preserve the host composer across floors', async t => {
    const cleanup = environment(t);
    const form = document.createElement('form');
    form.id = 'send_form';
    const input = document.createElement('textarea');
    input.value = '还没发出的草稿';
    form.append(input);
    document.body.append(form);
    Object.assign(window, { innerWidth: 320, innerHeight: 680 });
    let top = 610;
    form.getBoundingClientRect = () => ({ width: 320, top });
    const actions = [];
    const state = { messageId: 0, index: 0, status: 'ended', takes: [], rows: [
        { speaker: '小雨', text: '等一等。', sounds: [
            { kind: 'loop', name: '夜雨' }, { kind: 'once', keyword: '铃声', offsetMs: 500, durationMs: 1300 },
        ] },
        { text: '再见。', sounds: [{ kind: 'stop', track: 'rain' }] },
    ] };
    const config = { studio: { pacing: 'manual', prefetch: false, bottomBar: true }, showFloatingButton: true };
    const transport = { state, setRadio: enabled => actions.push(['radio', enabled]), stop: () => actions.push(['stop']) };
    const ambience = {
        state: { title: '夜雨', enabled: true, playing: true, volume: 0.5 },
        open: (...args) => actions.push(['sound', ...args]),
    };
    const view = createPlayerView({
        getConfig: () => config, setAuto(value) { config.studio.onReply = { agent: value ? 'play' : 'manual' }; view.refresh(); },
        settings: { open: page => actions.push(['settings', page]) }, provider: () => 'fish', transport, ambience,
    });
    cleanup(view);
    view.refresh();
    const find = id => document.querySelector('#xb-tts-' + id).shadowRoot;
    const get = (id, label) => find(id).querySelector('[aria-label="' + label + '"]');
    const dot = get('floating', '自动朗读新回复');
    assert.equal(dot.getAttribute('aria-pressed'), 'false');
    dot.click();
    await Promise.resolve();
    assert.equal(dot.getAttribute('aria-pressed'), 'true');
    get('floating', '展开').click();
    assert.equal(get('quick', '自动朗读新回复').getAttribute('aria-pressed'), 'true');
    assert.equal(get('quick', '手动').getAttribute('aria-pressed'), 'true');
    assert.equal(get('quick', '按需生成').getAttribute('aria-pressed'), 'true');
    assert.match(get('quick', '环境音库').textContent, /播放中/);
    get('quick', '环境音库').click();
    assert.match(get('quick', '编辑本句环境音').textContent, /循环 夜雨.*单次 铃声.*0.5s.*1.3s/);
    get('quick', '编辑本句环境音').click();
    get('quick', '提示词').click();
    get('floating', '台词与下载').click();
    get('lines', '第 2 句').click();
    assert.match(get('lines', '编辑本句环境音').textContent, /停止 rain/);
    get('lines', '编辑本句环境音').click();
    assert.deepEqual(actions, [['sound'], ['sound', 0], ['settings', 'prompt'], ['sound', 1]]);
    get('lines', '电台模式').click();
    const radio = find('radio');
    assert.equal(radio.querySelector('.radio-mode').textContent, '电台');
    assert.equal(radio.querySelector('.radio').style.height, '610px');
    for (const id of ['radio', 'bottom']) assert.ok(!get(id, '停止朗读').disabled);
    top = 550;
    window.dispatchEvent(new window.Event('resize'));
    assert.equal(radio.querySelector('.radio').style.height, '550px');
    transport.state = { messageId: 2, index: 0, status: 'extracting', takes: [], rows: [] };
    view.refresh();
    transport.state.rows.push({ speaker: '小兰', text: '我还在。' });
    transport.state.status = 'playing';
    view.refresh();
    assert.equal(find('radio'), radio);
    assert.equal(radio.querySelector('.radio-spoken').textContent, '我还在。');
    assert.equal(document.querySelector('#send_form textarea'), input);
    assert.equal(input.value, '还没发出的草稿');
    get('radio', '退出电台').click();
    assert.deepEqual(actions.slice(-2), [['radio', true], ['radio', false]]);
});
