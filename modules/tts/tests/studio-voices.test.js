import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { parseHTML } from 'linkedom';
import { activeCards, defaultVoice, getAvatar, getCharacters, learnNames, mountPicker, mountVoices, resolveVoice } from '../studio/voices/index.js';
import { findCommunity } from '../studio/voices/catalog.js';
import { hintQueries, voiceDescription } from '../studio/voices/hints.js';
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
    assert.equal(lib().characters[0].bindings.fish.ref, '白子#CN_1');
    assert.equal(getAvatar(ctx.getConfig(), { speaker: '白子' }), 'https://public-platform.r2.fish.audio/coverimage/a');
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

test('editing a legacy ungrouped role preserves its identity and binds only the selected card', async t => {
    const { root, ctx, lib } = host({ characters: [actor('无分组', 'voice')] });
    const context = { characterId: 0, characters: [{ name: '卡', avatar: 'a.png' }, { name: '卡', avatar: 'b.png' }] };
    const [{ id }] = getCharacters(ctx.getConfig());
    t.after(mountVoices(root, { ...ctx, getContext: () => context }));
    root.querySelector('.vc-open').click();
    const select = root.querySelector('select[aria-label="绑定角色卡"]');
    assert.match(select.options[1].textContent, /当前/);
    select.options[2].selected = true;
    await click(root, '保存角色');
    assert.equal(lib().characters[0].cardAvatar, 'b.png');
    assert.deepEqual(getCharacters(ctx.getConfig(), context), []);
    context.characterId = 1;
    assert.equal(getCharacters(ctx.getConfig(), context)[0].id, id);
    root.querySelector('.vc-open').click();
    assert.equal(root.querySelector('select[aria-label="绑定角色卡"]').value, 'b.png');
});

test('localized names can be edited and previewed without changing voice IDs or identity aliases', async t => {
    const { root, ctx, lib, events } = host();
    await ctx.save(withCharacter(lib(), actor('芙宁娜', 'fish-ja', { language: 'ja', aliases: ['芙芙'] })));
    t.after(mountVoices(root, ctx));
    root.querySelector('.vc-open').click();
    const editor = root.querySelector('.vc-editor');
    const names = { zh: '芙宁娜', ja: 'フリーナ', en: 'Furina', ko: '푸리나' };
    for (const [code, label] of [['zh', '中文'], ['ja', '日语'], ['en', '英语'], ['ko', '韩语']]) {
        editor.querySelector('[aria-label="' + label + '译名"]').value = names[code];
    }
    assert.equal(editor.querySelector('.vc-auto-name input').checked, false);
    editor.querySelector('.vc-auto-name input').checked = true;
    await click(editor, '试听');
    assert.match(events.at(-1)[1].text, /フリーナ/);
    await click(editor, '保存角色');
    const [entry] = getCharacters(ctx.getConfig());
    assert.equal(entry.autoName, true);
    assert.deepEqual(entry.namesByLanguage, names);
    assert.deepEqual(entry.aliases, ['芙芙']);
    assert.equal(lib().characters[0].bindings.fish.voiceId, 'fish-ja');
    const restored = importLibrary(readLibrary({}), exportLibrary(lib())).library.characters[0];
    assert.deepEqual(restored.namesByLanguage, names);
    assert.equal(restored.autoName, true);
    root.querySelector('.vc-open').click();
    assert.equal(root.querySelector('[aria-label="日语译名"]').value, names.ja);
    assert.equal(root.querySelector('.vc-auto-name input').checked, true);
});

test('Agent writes localized names by scoped ID only, preserving user names, identity and bindings for every group permutation', async () => {
    for (const mask of [0, 1, 2, 3]) {
        for (const reversed of [false, true]) {
            const groups = ['甲', '乙'].map((name, i) => ({ name, enabled: !!(mask & (1 << i)) }));
            const roles = groups.map(({ name }, i) => actor('小夏', 'voice-' + name, {
                id: 'role-' + i, group: name, aliases: ['夏' + name], autoName: true, namesByLanguage: { ja: 'なつ' + i },
                cardAvatar: 'home.png', languageBindings: { ja: { fish: { voiceId: 'ja-' + name } } },
            }));
            const { ctx, lib, saves } = host({ groups, characters: reversed ? roles.toReversed() : roles });
            const entries = roles.map((role, i) => ({ roleId: role.id, sourceName: role.name, voiceId: 'bad',
                namesByLanguage: { ja: 'wrong', EN: 'Natsu ' + i, ko: '[cue]', zh: '<input>', xx: 'ignore' } }));
            const context = { characterId: 0, characters: [{ avatar: 'other.png' }, { avatar: 'home.png' }] };
            ctx.getContext = () => context;
            await learnNames(ctx, entries);
            context.characterId = 1;
            await learnNames(ctx, entries.map(v => ({ ...v, sourceName: '旧名' })));
            assert.equal(saves.length, 0);
            await Promise.all([learnNames(ctx, entries), learnNames(ctx, entries.toReversed())]);
            assert.equal(saves.length, mask ? 1 : 0);
            for (const [i, role] of roles.entries()) {
                const expected = groups[i].enabled ? { ...role, namesByLanguage: { ja: 'なつ' + i, en: 'Natsu ' + i } } : role;
                assert.deepEqual(lib().characters.find(c => c.id === role.id), expected);
            }
        }
    }
});

test('opting out or editing a name while the Agent is running wins over a late suggestion', async () => {
    const { ctx, lib, saves } = host();
    await ctx.save(withCharacter(lib(), actor('兰', 'one', { autoName: true })));
    const [role] = lib().characters;
    const entry = { roleId: role.id, sourceName: role.name, namesByLanguage: { ja: 'ラン', en: 'Lan' } };
    await ctx.save(withCharacter(lib(), { ...role, autoName: false, namesByLanguage: { ja: 'らん' } }, role));
    await learnNames(ctx, [entry]);
    assert.equal(saves.length, 2);
    assert.deepEqual(lib().characters[0].namesByLanguage, { ja: 'らん' });
    await ctx.save(withCharacter(lib(), { ...lib().characters[0], autoName: true }, lib().characters[0]));
    await learnNames(ctx, [entry]);
    assert.deepEqual(lib().characters[0].namesByLanguage, { ja: 'らん', en: 'Lan' });
    assert.throws(() => withCharacter(lib(), { ...role, namesByLanguage: { ja: '[cue]' } }, lib().characters[0]), /纯文本/);
});

test('one role persists one Fish ID per language, even when two rankings arrive concurrently', async t => {
    const { lib, resolve, ctx } = host();
    const codes = { CN: 'zh', JP: 'ja', EN: 'en', KR: 'ko' };
    const calls = t.mock.method(globalThis, 'fetch', async url => {
        const params = new URL(url).searchParams;
        assert.equal(params.get('title'), '芙宁娜');
        const lang = params.get('language');
        return reply(item('id-' + lang, '芙宁娜', { languages: [lang] }));
    });
    const voices = await Promise.all(Object.keys(codes).map(code => resolve({ ref: '芙宁娜#' + code + '_1', language: 'fr' })));
    assert.deepEqual(voices.map(v => v.voiceId), ['id-zh', 'id-ja', 'id-en', 'id-ko']);
    assert.equal(lib().characters.length, 1);
    const [profile] = getCharacters(ctx.getConfig());
    assert.deepEqual(profile.languages.toSorted(), ['en', 'ja', 'ko', 'zh']);
    assert.ok(!JSON.stringify(profile).includes('id-'));
    const saved = importLibrary(readLibrary({}), exportLibrary(lib())).library;
    const reopened = host(saved);
    for (const [code, language] of Object.entries(codes)) {
        for (const tag of [code, language, language + '-' + code]) {
            const voice = await reopened.resolve({ speaker: '芙宁娜', language: tag });
            assert.equal(voice.voiceId, 'id-' + language);
            assert.equal(voice.language, language);
        }
        assert.equal((await reopened.resolve({ ref: '芙宁娜#' + code + '_1' })).voiceId, 'id-' + language);
    }
    assert.equal(calls.mock.callCount(), 4);
});

test('legacy voice-only locale supplies the role default without rewriting the library', async t => {
    const character = actor('兰', 'jp-manual', { language: '', locked: true });
    character.bindings.fish.language = 'ja-JP';
    const { resolve, ctx, saves } = host({ characters: [character] });
    const calls = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected'); });
    assert.equal(getCharacters(ctx.getConfig())[0].language, 'ja');
    assert.deepEqual(getCharacters(ctx.getConfig())[0].languages, ['ja']);
    const selected = await resolve({ speaker: '兰' });
    assert.deepEqual([selected.voiceId, selected.language], ['jp-manual', 'ja']);
    assert.equal(calls.mock.callCount(), 0);
    assert.deepEqual(saves, []);
});

test('locale rank cache accepts old #1 plus language, refuses a different region and a wrong-language response', async t => {
    const { resolve } = host({ autoLearn: false, cache: [{ voiceId: 'original', ref: '芙宁娜#1', language: 'zh' }] });
    const calls = t.mock.method(globalThis, 'fetch', async () => reply(item('zh-id', '芙宁娜')));
    assert.equal((await resolve({ ref: '芙宁娜#CN_1' })).voiceId, 'original');
    await assert.rejects(resolve({ ref: '芙宁娜#JP_1' }), /第 1 个音色/);
    assert.equal(calls.mock.callCount(), 1);
});

test('the inline editor keeps the list, independently binds JP and CN from community and changes the default', async t => {
    const { root, ctx, lib, resolve } = host();
    const calls = t.mock.method(globalThis, 'fetch', async url => {
        const params = new URL(url).searchParams;
        const lang = params.get('language');
        return reply(item('fish-' + lang, '芙芙 · ' + lang, { languages: [lang] }));
    });
    await ctx.save(withCharacter(lib(), actor('兰', 'lan')));
    const close = mountVoices(root, ctx);
    await click(root, '添加角色');
    assert.equal(root.querySelector('.vc-open strong').textContent, '兰');
    const editor = root.querySelector('.vc-editor');
    editor.querySelector('[aria-label="角色名称"]').value = '芙宁娜';
    for (const code of ['CN', 'JP']) {
        editor.querySelector('[aria-label="社区音色名称"]').value = '芙芙#' + code + '_1';
        await click(editor, '搜社区');
        editor.querySelector('.vc-choice').click();
    }
    assert.equal(editor.querySelector('[aria-label="音色 ID"]').value, 'fish-ja');
    await click(editor, '设为默认语言');
    await click(editor, '中文');
    assert.equal(editor.querySelector('[aria-label="音色 ID"]').value, 'fish-zh');
    editor.querySelector('.vc-translation input').checked = true;
    await click(editor, '保存角色');
    const [role] = getCharacters(ctx.getConfig());
    assert.equal(role.name, '芙宁娜');
    assert.equal(role.language, 'ja');
    assert.equal(role.ignoreTranslation, true);
    assert.deepEqual(role.languages, ['ja', 'zh']);
    assert.equal((await resolve({ speaker: '芙宁娜' })).voiceId, 'fish-ja');
    assert.equal((await resolve({ speaker: '芙宁娜', language: 'CN' })).voiceId, 'fish-zh');
    assert.equal(lib().characters.length, 2);
    assert.equal(calls.mock.callCount(), 2);
    close();
});

test('confirming a learned voice makes the cast manual without losing another language', async t => {
    const { root, ctx, lib, resolve } = host();
    const calls = t.mock.method(globalThis, 'fetch', async url => {
        const lang = new URL(url).searchParams.get('language');
        return reply(item('learned-' + lang, '芙宁娜', { languages: [lang] }));
    });
    for (const language of ['zh', 'ja']) await resolve({ speaker: '芙宁娜', language });
    assert.ok(lib().characters[0].learned);
    const close = mountVoices(root, ctx);
    root.querySelector('.vc-open').click();
    const id = root.querySelector('[aria-label="音色 ID"]');
    id.value = 'manual-zh';
    id.dispatchEvent(new root.ownerDocument.defaultView.Event('input'));
    await click(root, '保存角色');
    assert.equal(lib().characters[0].learned, false);
    assert.equal((await resolve({ speaker: '芙宁娜' })).voiceId, 'manual-zh');
    assert.equal((await resolve({ speaker: '芙宁娜', language: 'ja' })).voiceId, 'learned-ja');
    assert.equal(calls.mock.callCount(), 2);
    close();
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

test('same-name role IDs isolate voice, face and explicit aliases across group, card and order permutations', async t => {
    const remote = t.mock.method(globalThis, 'fetch', () => { throw new Error('unexpected'); });
    const cards = [{ name: '同名卡', avatar: 'first.png' }, { name: '同名卡', avatar: 'second.png' }];
    for (const reversed of [true, false]) {
        for (const mask of [0, 1, 2, 3]) {
            const groups = ['甲', '乙'].map((name, i) => ({ name, enabled: !!(mask & (1 << i)) }));
            const roles = cards.map((card, i) => actor('小夏', 'voice-' + i, {
                id: 'role-' + i, aliases: ['夏' + groups[i].name], group: groups[i].name, cardAvatar: card.avatar,
                bindings: { fish: { voiceId: 'voice-' + i, cover: 'https://public-platform.r2.fish.audio/' + i + '.png' } },
            }));
            const { ctx, resolve } = host({ groups, characters: reversed ? roles.toReversed() : roles });
            for (const current of [0, 1, 'both', 'none']) {
                const context = current === 'both' ? { groupId: 0, groups: [{ id: '0', members: cards.map(c => c.avatar) }] }
                    : { characterId: current, characters: cards };
                const cast = getCharacters(ctx.getConfig(), context);
                for (const [i, role] of roles.entries()) {
                    const present = groups[i].enabled && activeCards(context).includes(cards[i].avatar);
                    const line = { roleId: role.id, speaker: '小夏', getContext: () => context };
                    assert.equal(cast.some(c => c.id === role.id), present);
                    if (present) {
                        assert.equal((await resolve(line)).voiceId, 'voice-' + i);
                        assert.equal(getAvatar(ctx.getConfig(), line, context), role.bindings.fish.cover);
                    } else {
                        await assert.rejects(resolve(line), /绑定的角色/);
                        assert.equal(getAvatar(ctx.getConfig(), line, context), '');
                    }
                    assert.doesNotMatch(JSON.stringify(cast), /voice-|fish\.audio|first\.png|second\.png/);
                }
                if (cast.length === 2) {
                    await assert.rejects(resolve({ speaker: '小夏', getContext: () => context }), /多个角色/);
                    for (const c of cast) {
                        const selected = await resolve({ speaker: c.aliases[0], getContext: () => context });
                        assert.equal(selected.voiceId, c.id.replace('role-', 'voice-'));
                    }
                }
            }
        }
    }
    assert.equal(remote.mock.callCount(), 0);
});

test('community cover is remembered, local thumbnail takes priority, and imported arbitrary URLs never load', async t => {
    const { resolve, ctx, lib } = host();
    t.mock.method(globalThis, 'fetch', async () => reply(item('actor', '小夏', { cover_image: '/covers/role.jpg' })));
    await resolve({ speaker: '小夏', language: 'zh' });
    const original = lib().characters[0];
    const line = { roleId: original.id, speaker: '小夏' };
    assert.equal(getAvatar(ctx.getConfig(), line), 'https://public-platform.r2.fish.audio/covers/role.jpg');
    const avatar = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    await ctx.save(withCharacter(lib(), { ...original, avatar }, original));
    assert.equal(getAvatar(ctx.getConfig(), line), avatar);
    for (const raw of ['data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,PHN2Zz4=', 'https://external.invalid/avatar']) {
        const bad = { ...original, avatar: raw, bindings: { fish: { voiceId: 'none', cover: raw } } };
        assert.equal(getAvatar(host({ characters: [bad] }).ctx.getConfig(), line), '');
    }
});

test('scoped and global roles can coexist under the same name without leaking rank caches into other cards', async t => {
    const { ctx, lib, resolve } = host();
    const other = () => ({ characterId: 0, characters: [{ avatar: 'other.png' }] });
    const home = () => ({ characterId: 0, characters: [{ avatar: 'local.png' }] });
    await ctx.save(withCharacter(lib(), actor('小夏', 'public')));
    await ctx.save(withCharacter(lib(), actor('小夏', 'private', {
        cardAvatar: 'local.png', language: 'zh', bindings: { fish: { voiceId: 'private', ref: '小夏#CN_1' } },
    })));
    assert.equal((await resolve({ speaker: '小夏', getContext: home })).voiceId, 'private');
    assert.equal((await resolve({ speaker: '小夏', getContext: other })).voiceId, 'public');
    const remote = t.mock.method(globalThis, 'fetch', async () => reply(item('directory', '小夏')));
    assert.equal((await resolve({ ref: '小夏#CN_1', getContext: other })).voiceId, 'directory');
    assert.equal(remote.mock.callCount(), 1);
    assert.equal((await resolve({ speaker: '小夏', getContext: home })).voiceId, 'private');
});

test('DeepSeek 青年声 descriptions normalize to searchable categories and reject untrusted syntax', () => {
    for (const [source, expected] of [['清亮青年声', '清亮青年音'], ['偏低青年声', '偏低青年音'], ['青年音', '青年音'],
        ['清冷少女声', '清冷少女音'], ['低沉大叔声线', '低沉大叔音'], ['  温 柔 女音 ', '温柔女声'], ['中性音', '中性声']]) {
        assert.equal(voiceDescription(source), expected);
        assert.equal(voiceDescription(expected), expected);
    }
    assert.deepEqual(hintQueries('清亮青年声'), ['清亮青年音', '青年音']);
    assert.deepEqual(hintQueries('偏低青年声'), ['偏低青年音', '青年音']);
    assert.deepEqual(hintQueries('青年声'), ['青年音']);
    assert.deepEqual(hintQueries('清冷少女声'), ['清冷少女音', '少女音']);
    for (const invalid of [null, {}, 'https://host/青年声', 'abc青年声', '<笑>青年声', '高\n冷女声',
        '芙宁娜#CN_1青年音', '清'.repeat(10) + '青年声', '[tts]女声', 'a'.repeat(32)]) {
        assert.equal(voiceDescription(invalid), '');
        assert.deepEqual(hintQueries(invalid), []);
    }
});

test('unnamed chorus uses one description lookup, different voices and isolated, reloadable chat-local memory', async t => {
    const context = { chatId: 'classroom-11', characterId: 0, characters: [{ avatar: 'school.png' }, { avatar: 'office.png' }] };
    const getContext = () => context;
    const { ctx, lib, resolve } = host({ autoLearn: false });
    const remote = t.mock.method(globalThis, 'fetch', async url => {
        const query = new URL(url).searchParams;
        assert.equal(query.get('title'), '清冷女声');
        const language = query.get('language');
        return reply(item('wrong', '清冷女声', { languages: ['ko'] }),
            ...[1, 2, 3].map(i => item(language + i, '清冷女声' + i, { languages: [language], cover_image: 'role/' + i })));
    });
    const names = ['红伞学生', '短发学生', '女孩'];
    const cast = speaker => ({ speaker, voiceHint: '清冷女声', language: 'zh', getContext });
    const voices = await Promise.all([...names, names[1]].map(speaker => resolve(cast(speaker))));
    assert.deepEqual(voices.map(v => v.voiceId), ['zh1', 'zh2', 'zh3', 'zh2']);
    assert.equal(remote.mock.callCount(), 1);
    assert.equal(lib().characters.length, 0);
    assert.equal(lib().cache.length, 0);
    assert.doesNotMatch(JSON.stringify(exportLibrary(lib())), /classroom|学生|清冷女声/);
    assert.doesNotMatch(JSON.stringify(lib().sceneVoices), /classroom-11|school\.png/);
    const roles = getCharacters(ctx.getConfig(), context);
    assert.equal(roles.length, 3);
    assert.ok(roles.every(role => role.temporary && role.voiceHint === '清冷女声'));
    const reopened = host(structuredClone(lib()));
    const { id: roleId } = roles.find(role => role.name === names[0]);
    const line = { speaker: names[0], getContext, roleId };
    assert.equal((await reopened.resolve(line)).voiceId, 'zh1');
    assert.equal(getAvatar(reopened.ctx.getConfig(), line, context), 'https://public-platform.r2.fish.audio/role/1');
    assert.equal(remote.mock.callCount(), 1);
    const foreign = await reopened.resolve({ ...line, language: 'ja' });
    assert.equal(foreign.voiceId, 'ja1');
    assert.equal((await reopened.resolve(line)).voiceId, 'zh1');
    for (const other of [{ ...context, chatId: 'classroom-12' }, { ...context, characterId: 1 }, { ...context, groupId: 7 }]) {
        assert.equal(getCharacters(reopened.ctx.getConfig(), other).length, 0);
        await assert.rejects(reopened.resolve({ ...line, getContext: () => other }), /当前角色卡/);
    }
    await reopened.ctx.save(withCharacter(reopened.lib(), actor('学生甲', 'manual', { aliases: [names[0]] })));
    assert.equal((await reopened.resolve({ ...line, voiceHint: '清冷女声' })).voiceId, 'manual');
    assert.equal(getCharacters(reopened.ctx.getConfig(), context).some(c => c.id === roleId), false);
    assert.equal(remote.mock.callCount(), 2);
});

test('a descriptor can widen to a voice category and is never globally learned, even with auto-learning on', async t => {
    const context = { chatId: 'classroom', groupId: 'g', groups: [{ id: 'g', members: ['school.png'] }] };
    const getContext = () => context;
    const { ctx, lib, resolve } = host();
    const queries = [];
    t.mock.method(globalThis, 'fetch', async url => {
        const query = new URL(url).searchParams.get('title');
        queries.push(query);
        return query === '男声' ? reply(item('broad', '青年男声')) : reply();
    });
    assert.equal((await resolve({ speaker: '学生', voiceHint: '稳重男声', getContext })).voiceId, 'broad');
    assert.deepEqual(queries, ['稳重男声', '男声']);
    assert.equal(lib().characters.length, 0);
    context.groups[0].members.push('office.png');
    assert.equal((await resolve({ speaker: '学生', getContext })).voiceId, 'broad');
    assert.equal(queries.length, 2);
    assert.equal(getCharacters(ctx.getConfig(), context).length, 1);
    assert.equal(getCharacters(ctx.getConfig()).length, 0);
});

test('a late description lookup cannot overrule manual casting or cross a chat switch', async t => {
    const context = { chatId: 'one' };
    const { ctx, lib, resolve } = host();
    const line = { speaker: '高个学生', getContext: () => context, voiceHint: '青年男声' };
    let wake;
    const remote = t.mock.method(globalThis, 'fetch', async () => {
        await new Promise(resolve => { wake = resolve; });
        return reply(item('result', '青年男声'));
    });
    const pending = resolve(line);
    context.chatId = 'two';
    wake();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(lib().sceneVoices, undefined);
    const second = resolve(line);
    await ctx.save(withCharacter(lib(), actor(line.speaker, 'manual')));
    wake();
    assert.equal((await second).voiceId, 'manual');
    assert.equal(lib().sceneVoices, undefined);
    assert.equal(remote.mock.callCount(), 2);
});

test('one matching result widens once to avoid a duplicate and preserves a usable candidate on fallback failure', async t => {
    const { ctx, resolve } = host();
    const context = { chatId: 'office' };
    const query = speaker => resolve({ speaker, voiceHint: '温柔女声', getContext: () => context });
    let wide = 0;
    const remote = t.mock.method(globalThis, 'fetch', async url => {
        const name = new URL(url).searchParams.get('title');
        if (name === '温柔女声') return reply(item('one', '温柔女声'));
        assert.equal(name, '女声');
        if (wide++) return new Response(null, { status: 500 });
        return reply(item('two', '女声'));
    });
    const voices = await Promise.all(['短发OL', '长发OL'].map(query));
    assert.deepEqual(voices.map(voice => voice.voiceId), ['one', 'two']);
    assert.equal(remote.mock.callCount(), 2);
    assert.equal((await query('女孩')).voiceId, 'one');
    assert.equal(getCharacters(ctx.getConfig(), context).length, 3);
});

test('temporary memory is bounded per chat and across chats; pruning never promotes entries to shared roles', async t => {
    const { ctx, resolve, lib } = host();
    const context = { chatId: 'zero' };
    const query = speaker => resolve({ speaker, voiceHint: '女声', getContext: () => context });
    t.mock.method(globalThis, 'fetch', async () => reply(item('one', '女声')));
    for (let i = 0; i < 33; i++) await query('学生' + i);
    const cast = getCharacters(ctx.getConfig(), context);
    assert.equal(cast.length, 32);
    assert.equal(cast.some(c => c.name === '学生0'), false);
    for (let i = 0; i < 12; i++) {
        context.chatId = 'chat-' + i;
        await query('女孩');
    }
    assert.equal(lib().sceneVoices.length, 12);
    assert.deepEqual(getCharacters(ctx.getConfig(), { chatId: 'zero' }), []);
    assert.deepEqual(lib().characters, []);
    assert.deepEqual(lib().cache, []);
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
