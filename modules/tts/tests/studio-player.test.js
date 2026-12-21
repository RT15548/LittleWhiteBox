import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { createPlayerView } from '../studio/player.js';

function setup(t) {
    const { window, document } = parseHTML('<html><body><form id="send_form"></form></body></html>');
    const globals = { document, window, getComputedStyle: () => ({ getPropertyValue: () => '' }), matchMedia: () => ({ matches: true }) };
    const prior = Object.fromEntries(Object.keys(globals).map(k => [k, globalThis[k]]));
    Object.assign(globalThis, globals);
    Object.assign(window, { innerWidth: 390, innerHeight: 844 });
    const actions = [];
    const transport = {
        start: id => actions.push(['start', id]),
        stop: () => actions.push(['stop']),
        jump: i => actions.push(['jump', i]),
    };
    const config = { showFloorButton: false, showFloatingButton: true, studio: {} };
    const view = createPlayerView({ transport, latest: () => 20, getConfig: () => config, provider: () => 'fish',
        settings: { open: () => actions.push(['settings']) } });
    t.after(() => { view.dispose(); Object.assign(globalThis, prior); });
    view.refresh();
    const root = document.querySelector('#xb-tts-floating').shadowRoot;
    const find = selector => root.querySelector(selector);
    const control = name => find('[aria-label="' + name + '"]');
    return { actions, config, view, transport, find, control };
}

test('one capsule across transitions, numeric lyrics trigger, waiting ring and immediate advance', t => {
    const { actions, view, transport, find, control } = setup(t);
    control('朗读').click();
    const state = transport.state = { messageId: 2, status: 'extracting', index: 0, rows: [], takes: [], progress: 0, duration: 0 };
    view.refresh();
    assert.ok(find('.mini-spinner'));
    assert.ok(control('上一句').disabled && control('下一句').disabled && control('台词与下载').hidden);
    state.rows = [{ text: '一' }, { text: '二' }, { text: '三' }];
    state.status = 'sending';
    view.refresh();
    const mini = find('.mini');
    assert.equal(mini.previousElementSibling, control('上一句'));
    assert.equal(mini.nextElementSibling, control('下一句'));
    assert.ok(control('上一句').disabled && !control('下一句').disabled);
    assert.equal(control('台词与下载').textContent, '1/3');
    assert.equal(control('停止朗读'), null);
    control('下一句').click();

    Object.assign(state, { index: 1, status: 'playing', duration: 8 });
    view.refresh();
    assert.equal(find('.mini'), mini);
    assert.equal(find('.mini-spinner'), null);
    assert.equal(control('台词与下载').textContent, '2/3');
    state.progress = 2;
    view.refresh(state, true);
    const panel = find('.floating');
    assert.equal(panel.style.getPropertyValue('--played'), '25.00%');
    control('暂停').click();
    state.status = 'paused';
    view.refresh();
    control('播放').click();
    control('上一句').click();
    Object.assign(state, { status: 'waiting', waitRatio: 1 });
    view.refresh();
    assert.ok(panel.classList.contains('counting'));
    state.waitRatio = 0.44;
    view.refresh(state, true);
    assert.equal(panel.style.getPropertyValue('--wait'), '0.44turn');
    state.waitRatio = null;
    view.refresh(state, true);
    assert.ok(!panel.classList.contains('counting'));
    control('立即播放下一句').click();
    assert.deepEqual(actions, [['start', 20], ['jump', 1], ['start', 2], ['start', 2], ['jump', 0], ['start', 2]]);
    Object.assign(state, { index: 2, status: 'ended' });
    view.refresh();
    assert.ok(control('下一句').disabled && !control('上一句').disabled);
    assert.equal(control('台词与下载').textContent, '3/3');
});

test('dragging on the controls docks at the edge, first press only pulls it back', t => {
    const { find, control } = setup(t);
    const panel = find('.floating');
    panel.getBoundingClientRect = () => ({ left: 80, top: 400, width: 74, height: 34 });
    const pointer = (target, type, extra) => {
        const event = new window.Event(type, { bubbles: true, cancelable: true });
        Object.assign(event, { button: 0, pointerId: 7, clientX: 100, clientY: 412 }, extra);
        target.dispatchEvent(event);
    };
    pointer(control('朗读'), 'pointerdown');
    pointer(panel, 'pointermove', { clientX: 389, clientY: 844 });
    assert.equal(panel.style.left, '316px');
    assert.equal(panel.style.top, '780px');
    pointer(panel, 'pointerup');
    assert.equal(panel.dataset.dock, 'right');
    pointer(control('朗读'), 'pointerdown');
    assert.ok(!panel.dataset.dock);
    pointer(panel, 'pointerup');
    pointer(control('展开'), 'pointerdown');
    pointer(panel, 'pointermove', { clientX: 0 });
    pointer(panel, 'pointerup');
    assert.equal(panel.dataset.dock, 'left');
});

test('bottom strip is opt-in and sticks to the input even without an active floor', t => {
    const { config, view, actions } = setup(t);
    const bar = () => document.querySelector('#xb-tts-bottom')?.shadowRoot;
    assert.equal(bar(), undefined);
    document.querySelector('#send_form').getBoundingClientRect = () => ({ top: 710, left: 0, width: 390 });
    config.studio.bottomBar = true;
    view.refresh();
    assert.equal(bar().querySelector('.docked').style.top, '705px');
    bar().querySelector('[aria-label="设置"]').click();
    assert.deepEqual(actions, [['settings']]);
    config.studio.bottomBar = false;
    view.refresh();
    assert.equal(bar(), undefined);
});
