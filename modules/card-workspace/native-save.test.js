import assert from 'node:assert/strict';
import test from 'node:test';
import { runCardMerge } from '../../shared/common/character-write.js';
import { connectNativeCardSaves } from './native-save.js';

// C2: On either side of an image merge, the host's complete form must keep
// both the artwork and the author's edits. A failure must not strand the next
// save, and a switch must never route a draft to another card (data loss).
test('C2: native edits before and during a card merge keep their own changes', async t => {
    const avatar = '小晴.png', url = '/api/characters/edit';
    const form = new EventTarget();
    const data = { first_mes: '旧开场', alternate_greetings: ['甲', '乙'], extensions: {} };
    form.getAttribute = () => 'editcharacter';
    form.elements = { avatar_url: { value: avatar }, json_data: { value: JSON.stringify({ data }) } };
    const submit = (text, greetings) => {
        const body = new FormData();
        body.set('avatar_url', form.elements.avatar_url.value);
        body.set('json_data', form.elements.json_data.value);
        body.set('description', text);
        body.set('first_mes', '旧开场');
        form.dispatchEvent(Object.assign(new Event('formdata'), { formData: body }));
        for (const greeting of greetings) body.append('alternate_greetings', greeting);
        return fetch(url, { method: 'POST', body });
    };
    const sent = [], release = Promise.withResolvers();
    t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
        if (body.get('avatar_url') !== avatar) return new Response();
        if (!sent.length) await release.promise;
        Object.assign(data, JSON.parse(body.get('json_data')).data, {
            description: body.get('description'), first_mes: body.get('first_mes'),
            alternate_greetings: body.getAll('alternate_greetings'),
        });
        sent.push(structuredClone(data));
        return new Response();
    });
    const read = t.mock.fn(async name => ({ avatar: name, data, json_data: JSON.stringify({ data }) }));
    let confirm;
    t.after(connectNativeCardSaves(form, { read, pending: () => confirm, enabled: () => true }));
    const first = submit('之前', ['甲', '乙']);
    const artwork = { tasks: [{ id: 'art', x: { images: ['图片'] } }] };
    const merging = runCardMerge(avatar, () => {
        assert.equal(data.description, '之前');
        data.extensions['xiaobaix-tasks'] = artwork;
        data.first_mes = '新开场';
        data.alternate_greetings = ['助手写入'];
    });
    const second = submit('期间', ['甲', '乙']);
    const third = submit('最终', ['乙', '作者修改']);
    form.elements.avatar_url.value = '另一张.png';
    await submit('另一张', []);
    release.resolve();
    await Promise.all([first, merging, second, third]);
    assert.deepEqual(sent.map(entry => entry.description), ['之前', '期间', '最终']);
    assert.deepEqual(sent[1].alternate_greetings, ['助手写入']);
    assert.deepEqual(data.alternate_greetings, ['乙', '作者修改']);
    assert.equal(data.first_mes, '新开场');
    assert.deepEqual(data.extensions['xiaobaix-tasks'], artwork);
    assert.deepEqual(read.mock.calls.map(call => call.arguments[0]), [avatar, avatar]);

    form.elements.avatar_url.value = avatar;
    const failed = runCardMerge(avatar, () => { throw new Error('offline'); });
    const next = submit('重试', []);
    await assert.rejects(failed);
    await next;
    assert.deepEqual(data.alternate_greetings, []);
    assert.deepEqual(data.extensions['xiaobaix-tasks'], artwork);
    confirm = () => { throw new Error('unconfirmed'); };
    await assert.rejects(submit('等候确认', []));
    assert.equal(data.description, '重试');
});
