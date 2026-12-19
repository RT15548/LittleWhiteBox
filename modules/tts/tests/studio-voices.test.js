import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { parseHTML } from 'linkedom';
import { defaultVoice, getCharacters, mountPicker, mountVoices, resolveVoice } from '../studio/voices/index.js';
import { findCommunity } from '../studio/voices/catalog.js';
import { exportLibrary, importLibrary, readLibrary, withCharacter } from '../studio/voices/library.js';

const item = (_id, title, extra) => ({ _id, title, languages: ['zh'], ...extra });
const reply = (...items) => Response.json({ items });
const actor = (name, voiceId, props = {}) => ({
    name, provider: 'fish', bindings: { fish: { voiceId, name: '绑定音色' } }, ...props,
});

function host(voices = {}) {
    const { document } = parseHTML('<html><body><main></main></body></html>');
    const root = document.querySelector('main');
    const controller = new AbortController();
    const events = [], saves = [];
    let config = { studio: { voices }, fish: { apiKey: 'fixture' } };
    const ctx = {
        config, getConfig: () => config, provider: 'fish', signal: controller.signal,
        save: async next => {
            await tick();
            saves.push(next);
            config = { ...config, studio: { voices: next } };
        },
        preview: async v => events.push(['preview', v]),
        notify: (text, error) => events.push(['notify', text, error]),
        stop: () => events.push(['stop']),
        choose: v => events.push(['choose', v]),
    };
    const lib = () => readLibrary(config);
    const resolve = input => resolveVoice({ ...ctx, ...input });
    return { root, ctx, events, saves, lib, resolve, controller };
}

test('explicit #N uses Fish popularity order with stable ID, one lookup per branch, saved rank survives reload', async t => {
    const calls = t.mock.method(globalThis, 'fetch', async (url, options) => {
        const query = new URL(url).searchParams;
        assert.equal(query.get('title'), '芙宁娜');
        assert.equal(query.get('language'), 'zh');
        assert.equal(query.get('sort_by'), 'task_count');
        assert.equal(options.headers.Authorization, 'Bearer fixture');
        return reply(item('a', '芙宁娜 中文版'), item('b', '芙宁娜'));
    });
    const { resolve, saves, lib } = host();
    const msg = { explicit: true, ref: '芙宁娜#2', speaker: '芙宁娜', language: 'zh-CN' };
    const both = await Promise.all([resolve(msg), resolve(msg)]);
    assert.equal(calls.mock.callCount(), 1);
    assert.deepEqual(both.map(v => v.voiceId), ['b', 'b']);
    assert.equal(saves.length, 1);
    assert.equal(lib().characters.length, 1);
    assert.equal(lib().characters[0].bindings.fish.ref, '芙宁娜#2');
    const reopened = host(lib());
    assert.equal((await reopened.resolve(msg)).voiceId, 'b');
    assert.equal((await reopened.resolve({ speaker: '芙宁娜' })).voiceId, 'b');
    assert.equal(calls.mock.callCount(), 1);
    const alternate = await reopened.resolve({ ...msg, ref: '芙宁娜#1' });
    assert.equal(alternate.voiceId, 'a');
    assert.equal((await reopened.resolve({ speaker: '芙宁娜' })).voiceId, 'b');
    assert.equal((await reopened.resolve({ ...msg, ref: '芙宁娜#1' })).voiceId, 'a');
    assert.equal(calls.mock.callCount(), 2);
});

test('automatic name and language match, no learning when switched off, no duplicate search', async t => {
    const { resolve, lib } = host({ autoLearn: false });
    const calls = t.mock.method(globalThis, 'fetch', async url => {
        const language = new URL(url).searchParams.get('language');
        if (language === 'ja') return reply(item('ja', '白子', { languages: ['ja'] }));
        return reply(item('none', '无关'), item('wrong', '白子', { languages: ['en'] }), item('zh', '砂狼白子（中文）'));
    });
    for (const language of ['zh', 'ja', 'zh']) assert.equal((await resolve({ speaker: '白子', language })).voiceId, language);
    assert.equal(lib().characters.length, 0);
    assert.equal(calls.mock.callCount(), 2);
    assert.equal((await resolve({ ref: '白子#3', language: 'zh' })).voiceId, 'zh');
    assert.equal(calls.mock.callCount(), 2);
});

test('new roles fetched at the same time are both saved, including learning group and aliases', async t => {
    const { resolve, lib, ctx } = host({ groups: [{ name: '主角', enabled: true }], learnGroup: '主角' });
    t.mock.method(globalThis, 'fetch', async url => {
        const name = new URL(url).searchParams.get('title');
        return reply(item(name + '-id', name));
    });
    await Promise.all(['白子', '星野'].map(speaker => resolve({ speaker })));
    assert.equal(lib().characters.length, 2);
    assert.equal(lib().characters[0].group, '主角');
    const first = lib().characters[0];
    await ctx.save(withCharacter(lib(), { ...first, aliases: ['别名'] }, first));
    assert.equal((await resolve({ speaker: '别名' })).voiceId, first.name + '-id');
    assert.deepEqual(getCharacters(ctx.getConfig()).find(c => c.name === first.name).aliases, ['别名']);
});

test('manual casting and deletion during directory request win over late learning', async t => {
    let finish;
    t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { finish = resolve; }));
    const { ctx, lib, resolve } = host();
    const pending = resolve({ speaker: '白子' });
    await tick();
    await ctx.save(withCharacter(lib(), actor('白子', 'locked', { locked: true })));
    finish(reply(item('auto', '白子')));
    assert.equal((await pending).voiceId, 'locked');
    assert.equal(lib().cache.length, 0);
    const switching = resolve({ ref: '白子#2', speaker: '白子' });
    await tick();
    await ctx.save({ ...lib(), characters: [] });
    finish(reply(item('first', '白子'), item('second', '白子')));
    await switching;
    assert.equal(lib().characters.length, 0);
    assert.equal(lib().cache.length, 0);
});

test('abort never falls back or learns, explicit missing rank is visible, unnamed text uses default', async t => {
    const { resolve, saves, events, controller } = host({ defaults: { fish: { voiceId: 'intro' } } });
    const calls = t.mock.method(globalThis, 'fetch', async () => reply());
    assert.equal((await resolve({ speaker: '' })).voiceId, 'intro');
    assert.equal((await resolve({ speaker: '旁白' })).voiceId, 'intro');
    const id = '1929ea04f2c141e0bd5625610f95a150';
    assert.equal((await resolve({ ref: id })).voiceId, id);
    assert.equal(calls.mock.callCount(), 0);
    await assert.rejects(resolve({ ref: '芙宁娜#9' }), /第 9 个/);
    const task = resolve({ speaker: '白子' });
    controller.abort();
    await assert.rejects(task, { name: 'AbortError' });
    assert.equal(events.length + saves.length, 0);
});

test('three engines, explicit routes, grouped aliases and locked role import', async t => {
    const { resolve, ctx, lib } = host();
    const noSearch = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected'); });
    const character = actor('白子', 'fixed', { group: '角色组', aliases: ['小白'], locked: true });
    character.bindings.doubao = { voiceId: 'female_2' };
    character.bindings.gemini = { voiceId: 'Kore' };
    await ctx.save(withCharacter(lib(), character));
    const input = { speaker: '小白', provider: 'gemini' };
    assert.equal((await resolve(input)).voiceId, 'fixed');
    assert.equal((await resolve({ ...input, explicit: true })).voiceId, 'Kore');
    assert.equal((await resolve({ provider: 'gemini', explicit: true, ref: 'Kore' })).voiceId, 'Kore');
    assert.equal((await resolve({ provider: 'gemini', speaker: 'Zephyr' })).voiceId, 'Zephyr');
    assert.equal((await resolve({ ...input, explicit: true, provider: 'doubao' })).voiceSource, 'free');
    const exported = exportLibrary(lib());
    assert.ok(!JSON.stringify(exported).includes('fixture'));
    exported.characters[0].bindings.fish.voiceId = 'overwritten';
    const result = importLibrary(lib(), exported);
    assert.equal(result.skipped, 1);
    assert.equal(result.library.characters[0].bindings.fish.voiceId, 'fixed');
    await ctx.save({ ...lib(), groups: [{ name: '角色组', enabled: false }] });
    assert.equal(getCharacters(ctx.getConfig()).length, 0);
    assert.equal((await resolve({ speaker: '小白' })).voiceId, '');
    assert.equal(noSearch.mock.callCount(), 0);
});

test('custom directory receives no synth credentials, redirects are refused and cover host is restricted', async t => {
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(new URL(url).origin, 'https://other.invalid');
        assert.equal(options.headers.Authorization, undefined);
        assert.equal(options.credentials, 'omit');
        assert.equal(options.redirect, 'error');
        return reply(item('v', '音色', { description: '简介', cover_image: 'https://third.invalid/secret', task_count: 331 }));
    });
    const [voice] = await findCommunity('音色', '', { baseUrl: 'https://other.invalid', apiKey: 'fixture' });
    assert.equal(voice.cover, '');
    assert.equal(voice.description, '简介');
    assert.equal(voice.uses, 331);
});

const getButton = (root, text) => [...root.querySelectorAll('button')].find(b => b.textContent === text);
async function click(root, text) {
    const target = getButton(root, text);
    assert.ok(target, '未找到按钮 ' + text);
    target.click();
    await tick();
    await tick();
}

test('role UI drills into Fish community, fills ID, previews, saves, reopens and switches to Gemini', async t => {
    const { root, ctx, lib, events } = host();
    const calls = t.mock.method(globalThis, 'fetch', async () => reply(item('voice', '白子', {
        like_count: 5, mark_count: 90, task_count: 842, cover_image: 'coverimage/a', description: '<img src=x onerror=code>',
    })));
    const close = mountVoices(root, ctx);
    assert.equal(calls.mock.callCount(), 0);
    await click(root, '添加角色');
    root.querySelector('[placeholder="角色姓名"]').value = '白子';
    root.querySelector('[placeholder="多个别名用逗号分隔"]').value = '小白，狼';
    await click(root, '搜社区');
    assert.match(root.textContent, /收藏 90/);
    assert.equal(root.querySelectorAll('img').length, 1);
    root.querySelector('.vc-choice').click();
    assert.equal(root.querySelector('.vc-results-wrap').hidden, true);
    assert.equal(root.querySelector('[aria-label="音色 ID"]').value, 'voice');
    await click(root, '试听');
    assert.equal(events[0][1].voiceId, 'voice');
    assert.match(events[0][1].text, /小白/);
    await click(root, '保存角色');
    assert.equal(lib().characters[0].bindings.fish.ref, '白子#1');
    assert.equal(lib().cache[0].voiceId, 'voice');
    root.querySelector('.vc-open').click();
    await click(root, 'Gemini');
    root.querySelector('.vc-choice').click();
    await click(root, '保存角色');
    assert.equal(lib().characters[0].bindings.fish.voiceId, 'voice');
    assert.equal(lib().characters[0].bindings.gemini.voiceId, 'Zephyr');
    assert.equal(lib().characters[0].provider, 'gemini');
    close();
    assert.equal(root.childElementCount, 0);
});

test('picker distinguishes one-line override, picker default and permanent per-engine default', async () => {
    const { root, ctx, events, saves } = host();
    const close = mountPicker(root, { ...ctx, speaker: '主角', provider: 'gemini' });
    root.querySelector('.vc-choice').click();
    await click(root, '只换本句');
    assert.equal(events[0][1].speaker, '主角');
    assert.equal(events[0][1].voiceId, 'Zephyr');
    assert.equal(saves.length, 0);
    await click(root, '设为默认');
    assert.equal(defaultVoice('gemini', ctx.getConfig()).voiceId, 'Zephyr');
    assert.equal(defaultVoice('doubao', ctx.getConfig()).voiceId, 'female_1');
    close();
    const closeDefault = mountPicker(root, { ...ctx, defaultOnly: true, provider: 'doubao' });
    assert.equal(getButton(root, '只换本句'), undefined);
    await click(root, '采用为默认音色');
    assert.equal(events.at(-1)[1].voiceId, 'female_1');
    closeDefault();
});

test('cached Fish search is reusable from the editor, without repeating the directory query', async t => {
    const { ctx, root, resolve, events } = host({ autoLearn: false });
    const remote = t.mock.method(globalThis, 'fetch', async () => reply(item('cached', '音色名')));
    await resolve({ ref: '芙宁娜#1', language: 'zh' });
    const close = mountPicker(root, { ...ctx, speaker: '芙宁娜' });
    assert.match(root.querySelector('.vc-choice').textContent, /音色名/);
    root.querySelector('.vc-choice').click();
    assert.match(root.querySelector('.vc-summary').textContent, /芙宁娜#1/);
    await click(root, '只换本句');
    assert.equal(events.at(-1)[1].voiceId, 'cached');
    assert.equal(remote.mock.callCount(), 1);
    close();
});

test('Doubao public catalog, trial voices and authenticated voices retain distinct options', async () => {
    const { root, ctx, resolve, events } = host();
    const voice = await resolve({ speaker: 'zh_female_vv_uranus_bigtts', provider: 'doubao', explicit: true });
    assert.equal(voice.resourceId, 'seed-tts-2.0');
    assert.equal(voice.voiceSource, 'auth');
    const close = mountPicker(root, { ...ctx, provider: 'doubao' });
    root.querySelector('.vc-choice').click();
    await click(root, '试听');
    assert.equal(events.at(-1)[1].voiceSource, 'free');
    assert.equal(events.at(-1)[1].emotion, 'happy');
    assert.ok(events.at(-1)[1].context);
    const search = root.querySelector('.vc-lookup input');
    search.value = 'zh_female_vv_uranus_bigtts';
    search.dispatchEvent(new root.ownerDocument.defaultView.Event('input'));
    root.querySelector('.vc-choice').click();
    await click(root, '只换本句');
    assert.equal(events.at(-1)[1].resourceId, 'seed-tts-2.0');
    assert.equal(events.at(-1)[1].voiceId, 'zh_female_vv_uranus_bigtts');
    close();
});
