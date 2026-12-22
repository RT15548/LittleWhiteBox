import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { parseDialogue, projectDialogue, readableLines } from '../studio/agent/dialogue.js';
import { mountPrompts } from '../studio/agent/index.js';
import { buildMessages, promptLabels, readTemplate, SCRIPT } from '../studio/agent/prompts.js';
import { extractDialogue, newConnection, recentRequests } from '../studio/agent/runtime.js';
import { lyric } from '../studio/script.js';

const roles = [
    { id: 'local-id-a', name: '小夏', aliases: ['夏一', '姐姐'], group: '甲', provider: 'fish', avatar: 'local-photo' },
    { id: 'local-id-b', name: '小夏', aliases: ['夏二', '妹妹'], group: '乙', provider: 'fish' },
    { id: 'local-id-c', name: '北风', aliases: ['小北'], provider: 'gemini' },
];
const settings = {
    apiPresets: [{ ...newConnection(), model: 'fixture', baseUrl: 'https://example.invalid' }],
    retries: 1, director: true, avatarChain: true, includeThoughts: true, ambienceEnabled: true,
    ambienceAssets: [{ id: 'saved-asset-id', name: '/private/path/rain.ogg?secret', path: 'do-not-send', cue: 'asset' }],
};
const options = { settings, characters: roles, provider: 'fish', model: 's3-pro-free', includeNarration: true };
const parse = (source, segments, config = options) => parseDialogue(JSON.stringify({ segments }), readableLines(source), config);
const result = segments => Response.json({ choices: [{ message: { content: JSON.stringify({ segments }) }, finish_reason: 'stop' }] });

test('dialogue classification, addressed listeners and ambience bind only to local identities', () => {
    const source = '灯熄了。\n妹妹恐惧地屏住呼吸，夏一轻声对妹妹说：“别怕。”\n她想：门在哪里？\n两人齐声说：“走！”\n路上风很大。\n北风：“听！”';
    const rows = parse(source, [
        { type: '旁白', line: 1, text: '灯熄了。' },
        { type: '话语', line: 2, text: '[inhale]别怕。', speaker: '夏一', roleId: 'forged',
            addressees: ['姐姐', '夏二', '妹妹', '小夏', '小北#CN_1'], addresseeIds: ['forged'],
            ambience: { cue: 'breath', speaker: '妹妹', roleId: 'forged' } },
        { type: '心理', line: 3, text: '门在哪里？', speaker: '姐姐', addressees: ['小北'] },
        { type: '合音', line: 4, text: '走！', speakers: ['夏一', '夏二', '姐姐'], addressees: ['小北', '北风'],
            ambience: { type: '环境', cue: 'asset', asset: 1, assetId: 'forged' } },
        { type: '环境', line: 5, text: '路上风很大。', cue: 'stop' },
        { type: '话语', line: 6, text: '听！', speaker: '北风' },
    ]);
    assert.deepEqual(rows.map(r => r.type), ['旁白', '话语', '心理', '合音', '话语']);
    assert.equal(rows[1].roleId, roles[0].id);
    assert.deepEqual(rows[1].addressees, ['小夏']);
    assert.deepEqual(rows[1].addresseeIds, [roles[1].id]);
    assert.equal(rows[1].ambience, undefined);
    assert.equal(rows[1].sounds, undefined);
    assert.equal(rows[2].thought, true);
    assert.equal(rows[2].addressees, undefined);
    assert.equal(rows[2].ambience, undefined);
    assert.equal(rows[3].roleId, undefined);
    assert.deepEqual(rows[3].parts.map(p => p.roleId), [roles[0].id, roles[1].id]);
    assert.deepEqual(rows[3].addresseeIds, [roles[2].id]);
    assert.equal(rows[3].ambience.assetId, 'saved-asset-id');
    assert.deepEqual(rows[4].ambience, { type: '环境', cue: 'stop' });
    assert.doesNotMatch(JSON.stringify(rows), /forged/);
    const prompts = buildMessages(readableLines(source), options);
    assert.match(JSON.parse(prompts.at(-1).content).passage, /【配1】别怕。【\/配1】/);
    assert.doesNotMatch(prompts[1].content, /saved-asset-id|private|secret|local-id|local-photo|do-not-send/);
    assert.match(prompts[1].content, /rain.ogg/);
});

test('optional direction cannot change the quote, select paid models or request arbitrary assets', () => {
    const item = { text: '[inhale]等等[shaky breath]我！[exhale]', speaker: '姐姐', leadCue: 'oho', addressees: ['妹妹'],
        fishModel: 'drama-3', fishReason: '剧烈喘息', ambience: { cue: 'asset', assetId: 'not-in-library' } };
    const source = '等等我！';
    const [enabled] = parse(source, [item]);
    assert.equal(enabled.leadCue, undefined);
    assert.equal(enabled.ambience, undefined);
    assert.equal(lyric(enabled.text), source);
    assert.equal(enabled.fishModel, undefined);
    const [plain] = parse(source, [item], { ...options, settings: { director: false } });
    assert.equal(plain.leadCue, undefined);
    assert.equal(plain.addressees, undefined);
    assert.equal(parse(source, [{ ...item, speaker: '北风' }])[0].leadCue, undefined);
    assert.equal(parse('哦齁！', [{ ...item, text: '哦齁！' }])[0].leadCue, undefined);
    assert.throws(() => parse(source, [{ ...item, text: '哦齁！等等我！' }]), /对应原文/);
    assert.throws(() => parse('note book', [{ text: 'notebook' }]), /对应原文/);
    assert.throws(() => parse('一句', [{ text: '<untrusted>一句' }]), /标记/);
    assert.throws(() => parse(source, [{ ...item, speaker: '小夏' }]), /多个角色/);
});

test('native directives are locally authoritative, skipped regions stay private, and no connection is needed', async t => {
    const source = '<think>(tts:id=隐藏#1)隐藏内容</think>\n' +
        '<vic>(tts:id=芙宁娜#CN_1)[inhale]一。\n二。</vic>\n[tts:provider=gemini;id=Kore]三。\n' +
        '芙宁娜#JP_2：「こんにちは。」\n[voice:happy:四。]\n<omit>[语音:不读]</omit>';
    const fetch = t.mock.method(globalThis, 'fetch', async () => { throw new Error('unexpected request'); });
    const rows = await extractDialogue({ source, skipRanges: [{ start: '<omit>', end: '</omit>' }] });
    assert.equal(fetch.mock.callCount(), 0);
    assert.deepEqual(rows.map(row => lyric(row.text)), ['一。\n二。', '三。', 'こんにちは。', '四。']);
    assert.deepEqual(rows.slice(0, 3).map(row => row.ref), ['芙宁娜#CN_1', 'Kore', '芙宁娜#JP_2']);
    assert.equal(rows[3].emotion, 'happy');
});

test('skip rules precede every native syntax, including partial and unclosed ranges', () => {
    const skip = [{ start: '<skip>', end: '</skip>' }];
    for (const marker of ['[voice:happy:秘密]', '[语音:秘密]', '(tts:id=芙宁娜#1)秘密', '<vic>[tts:speaker=兰]秘密</vic>', '兰#JP_2：“秘密”']) {
        for (const source of ['<skip>' + marker + '</skip>', '<skip>' + marker, '<skip>\n' + marker + '\n</skip>']) {
            assert.deepEqual(projectDialogue(source, skip), { native: [], lines: [] });
        }
    }
    const only = projectDialogue('[voice:happy:<skip>秘密</skip>]', skip);
    assert.deepEqual(only, { native: [], lines: [] });
    const result = projectDialogue('[tts:speaker=A]公开<skip>秘密\n[tts:speaker=B]秘密\n</skip>乙：“第二句”', skip);
    assert.deepEqual(result.native.map(n => n.text), ['公开']);
    assert.deepEqual(result.lines.map(l => l.text), ['乙：“第二句”']);
    assert.doesNotMatch(JSON.stringify(result), /秘密/);
    const mixed = projectDialogue('[voice:happy:开头<skip>秘密</skip>结尾]', skip);
    assert.equal(mixed.native[0].text, '开头结尾');
});

test('optional prompt sections are individually editable and resettable without persisting transient assets', async t => {
    const legacy = { name: '旧模板', role: '原角色任务', selection: '原选择', performance: '原语气', apiKey: 'unrelated' };
    const template = readTemplate(legacy);
    assert.equal(template.apiKey, undefined);
    assert.equal(template.performance, legacy.performance);
    assert.equal(template.consistency, SCRIPT.consistency);
    const { document, Event } = parseHTML('<main></main>');
    const previous = globalThis.document;
    globalThis.document = document;
    t.after(() => { globalThis.document = previous; });
    const root = document.querySelector('main');
    let saved;
    const dispose = mountPrompts(root, {
        settings: { templates: [legacy], languageMode: 'default', director: false }, source: '小夏：“走！”',
        ambienceContext: { ambienceEnabled: true, ambienceAssets: settings.ambienceAssets },
        save: next => { saved = next; }, notify() {},
    });
    const preview = [...root.querySelectorAll('summary')].find(el => el.textContent === '预览发送内容').parentElement;
    preview.open = true;
    preview.dispatchEvent(new Event('toggle'));
    assert.match(preview.textContent, /rain.ogg/);
    assert.doesNotMatch(preview.textContent, /private|saved-asset-id|unrelated/);
    const field = key => root.querySelector('textarea[aria-label="' + promptLabels[key] + '"]');
    for (const key of Object.keys(SCRIPT)) assert.ok(field(key), key);
    for (const key of ['consistency', 'director', 'ambience']) {
        const control = field(key);
        control.value = '自定义_' + key;
        control.dispatchEvent(new Event('input'));
    }
    assert.match(preview.textContent, /自定义_consistency/);
    assert.match(preview.textContent, /自定义_ambience/);
    assert.doesNotMatch(preview.textContent, /自定义_director/);
    assert.match(preview.textContent, /【配1】走！【\/配1】/);
    field('ambience').parentNode.querySelector('button').click();
    assert.equal(field('ambience').value, SCRIPT.ambience);
    assert.doesNotMatch(preview.textContent, /自定义_ambience/);
    [...root.querySelectorAll('button')].find(b => b.textContent === '保存').click();
    await Promise.resolve();
    assert.equal(saved.templates[0].consistency, '自定义_consistency');
    assert.equal(saved.ambienceEnabled, undefined);
    assert.equal(saved.ambienceAssets, undefined);
    const inactive = buildMessages([], { settings: { ...saved, languageMode: 'off' } });
    assert.doesNotMatch(inactive[0].content, /自定义_consistency/);
    dispose();
});

// 缺句在同一次准备中补全，保留已确认内容且不泄露手写配音（跳句、额外费用）。
test('a partial reply completes only missing marks before playback', async t => {
    const source = '甲说：“上句。”\n<vic>[tts:speaker=晓晓]手写。</vic>\n乙说：“中句。”\n丙说：“末句。”';
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        requests.push(JSON.parse(JSON.parse(init.body).messages.at(-1).content));
        if (requests.length === 1) return result([
            { id: 1, type: '话语', speaker: '甲' }, { id: 3, type: '话语', speaker: '丙' },
        ]);
        return result([{ id: 2, type: '话语', speaker: '乙' }, { id: 3, type: '话语', speaker: '冒名' }]);
    });
    const rows = (await extractDialogue({ ...options, source })).filter(r => !r.narration);
    assert.deepEqual(rows.map(r => r.text), ['上句。', '手写。', '中句。', '末句。']);
    assert.deepEqual(rows.map(r => r.speaker), ['甲', '晓晓', '乙', '丙']);
    assert.equal(rows[2].start, source.indexOf('中句。'));
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1].missing.map(r => r.id), [2]);
    assert.doesNotMatch(requests[1].passage, /【配[13]】/);
    assert.doesNotMatch(JSON.stringify(requests), /晓晓|手写/);
    assert.equal(recentRequests()[0].missing, 0);
    const [missing] = parse('甲说：“忘记了。”', [], { ...options, recover: true });
    assert.ok(missing.invalid);
    assert.equal(missing.text, '');
    const text = '甲说：“出门。”乙答：“等我。”';
    const partial = parse(text, [{ line: 1, text: '出门。' }], { ...options, recover: true });
    assert.equal(partial.length, 2);
    assert.ok(partial[1].invalid);
    assert.equal(text.slice(partial[1].start, partial[1].end), '等我。');
});

test('a malformed row cannot publish fake roles, change ambience, or discard its valid neighbors', () => {
    const source = '上句。\n中句。\n下句。';
    const mid = { type: '话语', line: 2, text: '中句。', speaker: '姐姐', ambience: { cue: 'stop' } };
    for (const malformed of [
        null, { ...mid, line: { toString: null } }, { ...mid, speaker: roles[0].id },
        { ...mid, speaker: 'https://example.invalid' }, { ...mid, speakers: [null] }, { ...mid, type: '无效' },
    ]) {
        const rows = parse(source, [{ line: 1, text: '上句。' }, malformed, { line: 3, text: '下句。' }], options);
        assert.deepEqual(rows.map(row => row.text), ['上句。', '', '下句。']);
        assert.ok(rows[1].invalid);
        assert.equal(rows[1].roleId, undefined);
        assert.equal(rows[2].ambience, undefined);
    }
});

// Repeatable generated properties, deliberately independent of a live model.
test('any invalid position preserves every other UTF-16 anchor across scripts, markup and action insertions', () => {
    for (let seed = 1; seed <= 60; seed++) {
        const parts = Array.from({ length: 2 + seed % 7 }, (_, i) => {
            const word = ['行', '試す', 'Hello', '기다려', '🌱', '👩‍💻'][(seed + i) % 6] + i + '！';
            const cue = ['[gasping]', '[exhale]', '[break]', '[shaky breath]'][(7 * seed + i) % 4];
            return { word, cue, prefix: '<think>' + word + '</think>🎧 ' + '🚲'.repeat(i % 3) + '姐姐说：“' };
        });
        const source = parts.map(({ prefix, word }) => prefix + word + '”').join('\n');
        for (let bad = 0; bad < parts.length; bad++) {
            const segments = parts.map(({ word, cue }, i) => ({
                type: '话语', speaker: ['姐姐', '夏一'][i % 2], roleId: 'forged', line: i + 1,
                text: i === bad ? '这句不存在。' : cue + word,
            }));
            const rows = parse(source, segments, { ...options, recover: true });
            assert.equal(rows.length, parts.length);
            rows.forEach((row, i) => {
                if (i === bad) {
                    assert.ok(row.invalid);
                    assert.equal(row.retryLine, bad + 1);
                    assert.equal(row.text, '');
                } else {
                    assert.equal(row.roleId, roles[0].id);
                    assert.equal(source.slice(row.start, row.end), lyric(row.text));
                    assert.equal(row.start, source.indexOf(parts[i].prefix) + parts[i].prefix.length);
                }
            });
        }
    }
});
