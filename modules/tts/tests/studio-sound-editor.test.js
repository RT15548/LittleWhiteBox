import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { soundEditor } from '../studio/sound-editor.js';

function setup(t) {
    const { document } = parseHTML('<html><body></body></html>');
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
        const node = create('option');
        node.value = id;
        node.textContent = label;
        return node;
    }
    const before = { document: globalThis.document, Option: globalThis.Option };
    Object.assign(globalThis, { document, Option });
    t.after(() => Object.assign(globalThis, before));
    const state = { index: 1, rows: [
        { text: '请等我。' },
        { text: '我等你。', ambience: { cue: 'breath', speaker: '兰', roleId: 'a' } },
    ] };
    const saved = [];
    const transport = {
        state,
        async setSounds(owner, i, sounds) {
            assert.equal(owner, state);
            saved.push([i, sounds]);
            state.rows[i] = { text: state.rows[i].text, sounds };
        },
    };
    const ctx = { transport, characters: () => [{ id: 'a', name: '兰' }] };
    const items = [{ id: 'rain', name: '小雨' }];
    const root = soundEditor(ctx, 0, items);
    const control = label => [...root.querySelectorAll('label')].find(n => n.firstChild.textContent === label)
        ?.querySelector('select,input');
    const change = (label, value) => {
        const node = control(label);
        assert.ok(node, label);
        node.value = String(value);
        node.onchange?.();
    };
    const click = async label => {
        root.querySelector('[aria-label="' + label + '"]').click();
        await Promise.resolve();
    };
    return { ctx, saved, root, control, change, click };
}

test('per-line editor saves local scenes, changes to a one-shot search and removes it without touching other rows', async t => {
    const { ctx, saved, root, change, click } = setup(t);
    assert.equal(root.open, true);
    assert.equal(soundEditor(ctx).open, false);
    assert.match(root.querySelector('.sound-positions').textContent, /第 2 句.*兰/);
    change('本地素材', 'rain');
    change('锚词', '等我');
    change('额外延迟（毫秒）', 100);
    change('持续毫秒（0 自动）', 1234);
    change('音量（0–1）', .45);
    await click('保存本句音效');
    assert.deepEqual(saved[0], [0, [{ authored: true, cue: 'asset', assetId: 'rain', name: '小雨', speaker: '', track: 'scene',
        kind: 'loop', anchor: '等我', offsetMs: 100, durationMs: 1234, volume: .45 }]]);
    await click('编辑');
    change('音效来源', 'search');
    change('英文关键词', 'door knock');
    change('播放方式', 'once');
    await click('保存本句音效');
    assert.deepEqual(saved[1], [0, [{ cue: 'search', keyword: 'door knock', track: 'effect', kind: 'once',
        anchor: '等我', offsetMs: 100, durationMs: 1234, volume: .45 }]]);
    await click('删除');
    assert.deepEqual(saved[2], [0, []]);
    assert.equal(ctx.transport.state.rows[1].ambience.roleId, 'a');
});

test('fear recordings persist manual selection only for the fear cue, with automatic as the default', async t => {
    const { root, saved, control, change, click } = setup(t);
    change('音效来源', 'role');
    change('绑定角色', 'a');
    assert.equal(control('呼吸版本').value, '');
    for (const variant of ['', 'female', 'male', '']) {
        change('呼吸版本', variant);
        await click('保存本句音效');
        const event = saved.at(-1)[1][0];
        assert.equal(event.cue, 'fear');
        assert.equal(event.roleId, 'a');
        assert.equal(Object.hasOwn(event, 'fearVariant'), Boolean(variant));
        assert.equal(event.fearVariant, variant || undefined);
        if (variant) assert.match(root.querySelector('.sound-item').textContent, variant === 'female' ? /女声/ : /男声/);
        await click('编辑');
        assert.equal(control('呼吸版本').value, variant);
    }
    change('呼吸版本', 'male');
    change('角色动作', 'breath');
    assert.equal(control('呼吸版本'), undefined);
    await click('保存本句音效');
    assert.equal(Object.hasOwn(saved.at(-1)[1][0], 'fearVariant'), false);
});

test('jump to existing events, bind roles, stop one track, reject stale edits and handle missing floors', async t => {
    const { ctx, saved, root, change, click } = setup(t);
    root.querySelector('.position').click();
    await click('编辑');
    change('角色动作', 'panting');
    await click('保存本句音效');
    assert.deepEqual(saved[0], [1, [{ authored: true, cue: 'panting', roleId: 'a', speaker: '兰', kind: 'loop', track: 'role:a',
        offsetMs: 0, durationMs: 0, anchor: '', volume: 1 }]]);
    await click('添加音效');
    change('音效来源', 'stop');
    change('停止轨道', 'role:a');
    await click('保存本句音效');
    assert.deepEqual(saved[1][1][1], { kind: 'stop', cue: 'stop', track: 'role:a', offsetMs: 0, anchor: '' });
    ctx.transport.state = null;
    await click('删除');
    assert.equal(saved.length, 2);
    assert.match(soundEditor(ctx).textContent, /先朗读/);
});
