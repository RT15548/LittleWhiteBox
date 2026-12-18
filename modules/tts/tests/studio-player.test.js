import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { createPlayerView } from '../studio/player.js';

test('minimized player keeps the active floor, status, controls and progress across transitions', t => {
    const { window, document } = parseHTML('<html><body></body></html>');
    const globals = { document, window, getComputedStyle: () => ({ getPropertyValue: () => '' }), matchMedia: () => ({ matches: true }) };
    const prior = Object.fromEntries(Object.keys(globals).map(k => [k, globalThis[k]]));
    Object.assign(globalThis, globals);
    const actions = [];
    const transport = {
        start: id => actions.push(['start', id]),
        stop: () => actions.push(['stop']),
        jump: i => actions.push(['jump', i]),
    };
    const config = { showFloorButton: false, showFloatingButton: true };
    const view = createPlayerView({ transport, latest: () => 20, getConfig: () => config, provider: () => 'fish' });
    t.after(() => { view.dispose(); Object.assign(globalThis, prior); });

    view.refresh();
    const root = document.querySelector('#xb-tts-floating').shadowRoot;
    const find = selector => root.querySelector(selector);
    const control = name => find('[aria-label="' + name + '"]');
    control('朗读').click();
    const state = transport.state = { messageId: 2, status: 'extracting', index: 0, rows: [], takes: [], progress: 0, duration: 0 };
    view.refresh();
    assert.equal(find('.mini-label').textContent, '分析');
    assert.ok(find('.mini-spinner'));
    assert.ok(control('上一句').hidden && control('下一句').hidden && control('台词与下载').hidden);

    state.rows = [{ text: '一' }, { text: '二' }, { text: '三' }];
    state.status = 'sending';
    view.refresh();
    const mini = find('.mini');
    assert.equal(mini.previousElementSibling, control('上一句'));
    assert.equal(mini.nextElementSibling, control('下一句'));
    assert.equal(find('.mini-label').textContent, '合成');
    assert.ok(control('上一句').disabled && !control('下一句').disabled);
    assert.ok(find('.mini-spinner'));
    assert.equal(control('台词与下载').textContent, '词');
    const panel = find('.floating');
    const grip = find('.mini .grip');
    Object.assign(window, { innerWidth: 390, innerHeight: 844 });
    panel.getBoundingClientRect = () => ({ left: 0, top: 0, width: 244, height: 134 });
    grip.setPointerCapture = () => {};
    grip.onpointerdown({ isPrimary: true, button: 0, pointerId: 7, clientX: 100, clientY: 60 });
    grip.onpointermove({ pointerId: 7, clientX: 390, clientY: 844 });
    assert.equal(panel.style.left, '140px');
    assert.equal(panel.style.top, '704px');
    grip.onlostpointercapture();
    control('下一句').click();

    Object.assign(state, { index: 1, status: 'playing', duration: 8 });
    view.refresh();
    assert.equal(find('.mini'), mini);
    assert.equal(find('.mini-spinner'), null);
    assert.equal(find('.mini-label').textContent, '在读');
    assert.equal(find('.mini-count').textContent, '2/3');
    state.progress = 2;
    view.refresh(state, true);
    assert.equal(mini.style.getPropertyValue('--played'), '25.00%');
    control('暂停').click();
    state.status = 'paused';
    view.refresh();
    control('播放').click();
    control('上一句').click();
    control('停止朗读').click();
    assert.deepEqual(actions, [['start', 20], ['jump', 1], ['start', 2], ['start', 2], ['jump', 0], ['stop']]);

    Object.assign(state, { index: 2, status: 'ended' });
    view.refresh();
    assert.ok(control('下一句').disabled && !control('上一句').disabled);
    assert.equal(find('.mini-count').textContent, '3/3');
    control('展开').click();
    assert.ok(find('.deck') && !find('.mini'));
    control('最小化').click();
    assert.equal(find('.mini-label').textContent, '完毕');
});
