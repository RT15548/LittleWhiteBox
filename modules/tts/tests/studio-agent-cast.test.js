import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { parseDialogue, readableLines } from '../studio/agent/dialogue.js';
import { mountAgent } from '../studio/agent/index.js';
import { buildMessages } from '../studio/agent/prompts.js';
import { extractDialogue, newConnection } from '../studio/agent/runtime.js';
import { compile } from '../studio/engine.js';

const actor = {
    name: '玛丽娜', aliases: ['玛丽'], provider: 'fish', language: 'ja', languages: ['ja', 'en', 'ko'],
    locked: true, voiceId: 'not-for-llm', bindings: { fish: { voiceId: 'private-binding' } },
};
const other = { name: '兰', provider: 'gemini', language: 'en', languages: ['en'] };
const characters = [actor, other];
const quote = { line: 1, speaker: '玛丽', text: '等我！', language: 'zh', translations: { ja: '[inhale]待って！', en: 'Wait!', ko: '기다려!' } };
const source = '🎧 玛丽娜和兰异口同声地喊：“等我！”';
const parse = (items, settings = {}, text = source, roles = characters) =>
    parseDialogue(JSON.stringify({ segments: items }), readableLines(text), { characters: roles, settings });
const voice = { voiceId: 'fixture', provider: 'fish', language: 'ja' };

test('one Agent request translates only when required and anchors to the public original', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
        choices: [{ message: { content: JSON.stringify({ segments: [{ id: 1, type: '话语', speaker: quote.speaker, translations: quote.translations }] }) }, finish_reason: 'stop' }],
    }));
    const api = { ...newConnection(), model: 'fixture', baseUrl: 'https://fixture.invalid' };
    delete api.maxTokens;
    const [, line] = await extractDialogue({ source, settings: { apiPresets: [api], retries: 0 }, characters });
    assert.equal(fetch.mock.callCount(), 1);
    const req = JSON.parse(fetch.mock.calls[0].arguments[1].body);
    assert.equal(req.max_tokens, 20000);
    assert.doesNotMatch(JSON.stringify(req), /private-binding|not-for-llm/);
    assert.deepEqual(JSON.parse(req.messages.at(-1).content).characters[0].languages, ['ja', 'en', 'ko']);
    assert.equal(line.speaker, '玛丽娜');
    assert.equal(line.text, '[inhale]待って！');
    assert.equal(line.originalText, '等我！');
    assert.equal(source.slice(line.start, line.end), '等我！');
    assert.equal(line.sourceLanguage, 'zh');
    assert.equal(line.spokenLanguage, 'ja');
    assert.equal(line.language, 'ja');
    assert.equal(compile(line, voice, {}).options.language, 'ja');
    assert.throws(() => parse([{ ...quote, text: '待って！' }]), /原文/);
    assert.throws(() => parse([{ ...quote, translations: {} }]), /缺少 ja 译文/);
    assert.throws(() => parse([{ ...quote, translations: [] }]), /缺少 ja 译文/);
    assert.throws(() => parse([{ ...quote, translations: { ja: 'Wait!' } }]), /目标语种 ja 不匹配/);
    assert.throws(() => parse([{ ...quote, translations: { ja: '[tts:id=恶意]待って！' } }]), /标记/);
    assert.equal(parse([{ ...quote, speaker: '陌生人', targetLanguage: 'en' }])[0].text, quote.text);
});

test('context switches only to a registered language, default or untranslated mode stays on the primary voice', () => {
    const english = { ...quote, targetLanguage: 'EN' };
    const mode = { languageMode: 'context' };
    assert.equal(parse([english])[0].language, 'ja');
    const [selected] = parse([english], mode);
    assert.equal(selected.language, 'en');
    assert.equal(selected.text, 'Wait!');
    assert.equal(parse([{ ...quote, targetLanguage: 'KR' }], mode)[0].text, '기다려!');
    assert.equal(parse([{ ...quote, targetLanguage: 'zh' }], mode)[0].language, 'ja');
    const [accent] = parse([english], mode, source, [{ ...actor, ignoreTranslation: true }]);
    assert.equal(accent.language, 'ja');
    assert.equal(accent.text, '等我！');
    assert.equal(compile(accent, voice, {}).options.language, 'zh');
    const [off] = parse([english], { languageMode: 'off' });
    assert.equal(off.text, quote.text);
    assert.equal(off.language, 'ja');
    assert.equal(off.spokenLanguage, '');
    assert.equal(compile(off, voice, {}).options.language, undefined);
    const prompts = buildMessages([], { characters, settings: { languageMode: 'off' } });
    assert.doesNotMatch(JSON.stringify(prompts), /targetLanguage|translations|languages/);
});

test('one chorus carries independent voice and text choices, including aliased and joined names', () => {
    for (const row of [{ ...quote, speaker: '', speakers: ['玛丽', '兰', '玛丽娜'] }, { ...quote, speaker: '玛丽娜和兰' }]) {
        const [line] = parse([row]);
        assert.equal(line.speaker, '合唱');
        assert.deepEqual(line.speakers, ['玛丽娜', '兰']);
        assert.deepEqual(line.parts.map(p => [p.speaker, p.provider, p.text]), [
            ['玛丽娜', 'fish', '[inhale]待って！'], ['兰', 'gemini', 'Wait!'],
        ]);
        assert.ok(line.parts.every(p => p.start === line.start && p.end === line.end));
    }
    assert.equal(parse([{ ...quote, speaker: '大和抚子' }])[0].speaker, '大和抚子');
    const prior = [...characters, { name: '玛丽娜和兰' }];
    assert.equal(parse([{ ...quote, speaker: '玛丽娜和兰' }], {}, source, prior)[0].speaker, '合唱');
    assert.throws(() => parse([{ ...quote, speakers: ['兰', null] }]), /角色姓名/);
    assert.throws(() => parse([{ ...quote, speakers: '兰' }]), /数组/);
    assert.throws(() => parse([{ ...quote, speakers: Array.from({ length: 9 }, (_, i) => '角色' + i) }]), /超过 8 人/);
    assert.throws(() => parse([{ ...quote, speakers: ['兰', '玛丽'], translations: { ja: '待って！' } }]), /缺少 en/);
    for (const spoof of ['芙宁娜#CN_1', '芙宁娜＃ＪＰ＿１', '芙宁娜#en-US_2', '芙宁娜_1th', 'b'.repeat(32)]) {
        assert.throws(() => parse([{ ...quote, speakers: ['兰', spoof] }]), /音色标识/);
    }
});

test('same speaker bilingual annotation is skipped, separate utterances and unambiguous repeated dialogue survive', () => {
    const greeting = { line: 1, speaker: '玛丽', text: 'こんにちは。', language: 'ja' };
    const translation = { line: 1, speaker: '玛丽娜', text: '你好。', language: 'zh', translations: { ja: 'こんにちは。' } };
    const pair = [greeting, translation];
    assert.equal(parse(pair, {}, '「こんにちは。」（你好。）').length, 1);
    assert.equal(parse([greeting, { ...translation, translations: {} }], {}, '「こんにちは。」（你好。）').length, 1);
    assert.equal(parse(pair, {}, '「こんにちは。」中文翻译：你好。').length, 1);
    assert.equal(parse(pair, {}, '「こんにちは。」她切换成中文：“你好。”').length, 2);
    assert.equal(parse([greeting, greeting], {}, '「こんにちは。」「こんにちは。」').length, 2);
    assert.equal(parse([greeting, { ...translation, speaker: '别人' }], {}, '「こんにちは。」（你好。）').length, 2);
});

test('character thoughts are opt-in and never expose private reasoning or unanchored content', () => {
    const thought = { ...quote, thought: true };
    assert.deepEqual(parse([thought]), []);
    const settings = { includeThoughts: true };
    const [row] = parse([thought], settings, '<think>等我！</think>玛丽想：“等我！”');
    assert.equal(row.thought, true);
    assert.equal(row.start, '<think>等我！</think>玛丽想：“'.length);
    assert.throws(() => parse([thought], settings, '<think>等我！</think>玛丽没说话。'), /对应原文/);
    assert.equal(parse([{ ...thought, speaker: '' }], settings)[0].thought, true);
    const options = { model: 's3-pro-free', fishAuto: true };
    const messages = buildMessages(readableLines('<think>私密推理</think>玛丽想：“等我！”'), { ...options, settings });
    assert.ok(!JSON.parse(messages.at(-1).content).passage.includes('私密推理'));
});

test('Agent controls persist independently of connection selection and preserve custom token limits', async t => {
    const { document, Event } = parseHTML('<main></main>');
    const before = globalThis.document;
    globalThis.document = document;
    t.after(() => { globalThis.document = before; });
    const root = document.querySelector('main');
    const settings = { apiPresets: [{ ...newConnection(), maxTokens: 8192 }] };
    let saved;
    const close = mountAgent(root, { settings, getConfig: () => ({ studio: { agent: settings } }), save: next => { saved = next; }, notify() {} });
    const select = [...root.querySelectorAll('select')].find(el => el.querySelector('option[value=context]'));
    const strength = [...root.querySelectorAll('select')].find(el => el.querySelector('option[value=strong]'));
    assert.equal(strength.disabled, false);
    strength.querySelector('option[value=strong]').selected = true;
    strength.dispatchEvent(new Event('change'));
    select.querySelector('option[value=context]').selected = true;
    select.dispatchEvent(new Event('change'));
    for (const checkbox of root.querySelectorAll('input[type=checkbox]')) {
        checkbox.checked = true;
        checkbox.dispatchEvent(new Event('change'));
    }
    const click = text => [...root.querySelectorAll('button')].find(el => el.textContent === text).click();
    click('新建');
    click('保存');
    await Promise.resolve();
    assert.equal(saved.languageMode, 'context');
    assert.equal(saved.includeThoughts, true);
    assert.equal(saved.avatarChain, true);
    assert.equal(saved.director, true);
    assert.equal(saved.directorStrength, 'strong');
    assert.deepEqual(saved.apiPresets.map(p => p.maxTokens), [8192, 20000]);
    close();
});
