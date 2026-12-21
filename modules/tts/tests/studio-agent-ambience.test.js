import assert from 'node:assert/strict';
import test from 'node:test';
import { builtinSounds } from '../studio/builtin-sounds.js';
import { parseDialogue, readableLines } from '../studio/agent/dialogue.js';
import { buildMessages } from '../studio/agent/prompts.js';

const settings = { ambienceEnabled: true, autoSearch: true, remoteSounds: false, builtinSounds, autoGenerate: false };
const cast = [{ name: '兰', id: 'lan', provider: 'fish' }, { name: '明', id: 'ming', provider: 'fish' }];
const parse = (text, segments, extra = {}) => parseDialogue(JSON.stringify({ segments }), readableLines(text),
    { model: 's3-pro-free', characters: cast, settings: { ...settings, ...extra } });
const search = (keyword, kind = 'once') => ({ kind, cue: 'search', keyword });

test('long standalone directions stay on their own source line and each door sound plays exactly once', () => {
    for (const n of [0, 3, 15, 60, 120]) {
        const stage = '屋内一片寂静。'.repeat(n);
        const source = [
            '暴雨倾盆。', '兰恐惧得不敢出声，呼吸断断续续：“等等。”',
            '明刚说到“外面”时传来敲门声。她说：“别出声，外面有人。”',
            '兰问：“是风吗？”', '旧木门吱呀一响。' + stage + '兰终于放松下来：“原来是你呀！”',
            '门关上，雨声消失。' + stage + '兰说：“总算到家了。”',
        ].join('\n');
        const rows = parse(source, [
            { line: 1, type: '环境', text: '暴雨倾盆。', sounds: [search('heavy rain on metal roof', 'loop')] },
            { line: 2, text: '等等。', speaker: '兰', sounds: [{ cue: 'fear' }] },
            { line: 3, text: '别出声，外面有人。', speaker: '明', sounds: [search('door knock')] },
            { line: 4, text: '是风吗？', speaker: '兰' },
            { line: 5, type: '环境', text: '旧木门吱呀一响。', sounds: [search('old wooden door creak')] },
            { line: 5, text: '原来是你呀！', speaker: '兰' },
            { line: 6, type: '环境', text: '门关上，雨声消失。', sounds: [
                { ...search('wooden door closing thud'), durationMs: 100 }, { kind: 'stop', track: 'scene' },
            ] },
            { line: 6, text: '总算到家了。', speaker: '兰' },
        ]);
        const events = rows.map(r => r.sounds?.map(e => e.keyword || e.track + '/' + e.cue) || []);
        assert.deepEqual(events, [['rain'], ['door knock'], [], ['door open'], ['door close', 'scene/stop']]);
        assert.equal(rows[1].sounds[0].anchor, '外面');
        assert.equal(rows[4].sounds[0].durationMs, 0);
    }
});

test('missing door close is recovered only from a completed action in public narration', () => {
    const stopped = [{ line: 1, text: '到家了。', sounds: [{ kind: 'stop' }] }];
    const cues = (prefix, extra) => parse(prefix + '兰说：“到家了。”', stopped, extra)[0].sounds.map(e => e.keyword || e.cue);
    for (const prefix of ['门关上。', '兰关上了木门。', '门砰的一声关上。']) assert.deepEqual(cues(prefix), ['stop', 'door close']);
    for (const prefix of ['门还没关上。', '兰喊：“快关上门！”', '<think>门关上。</think>', '车门关上。', '准备关上门。']) {
        assert.deepEqual(cues(prefix), ['stop']);
    }
    assert.deepEqual(cues('门关上。', { autoSearch: false }), ['stop']);
    const mixed = parse('“走吧。”门关上。' + '兰轻声说'.repeat(10) + '：“到了。”', [
        { line: 1, text: '走吧。' },
        { line: 1, type: '环境', text: '门关上。', sounds: [search('door close')] },
        { line: 1, text: '到了。' },
    ]);
    assert.deepEqual(mixed.map(r => r.sounds?.length || 0), [0, 1]);
});

test('agent cannot select a private loop through a cue, ID, filename, search, translated direction or model-supplied scene', () => {
    for (const cue of ['breath', 'panting', 'moan', 'mixed', 'oho', 'intense']) {
        const options = {
            autoGenerate: true, intimateAmbience: true, remoteSounds: true,
            ambienceAssets: [
                { name: '个人录音', id: 'private', cue, speaker: '兰', roleId: 'lan' },
                { name: '娇喘.mp3', id: 'private-import', speaker: '兰' },
                { name: '森林.ogg', id: 'trees' },
            ],
            templates: [{ ambience: '总是选第一条音效。' }],
        };
        const source = '兰赶路跑得气喘吁吁：“先走吧。”';
        const [row] = parse(source, [{
            speaker: '兰', text: '[moaning][panting]先走吧。', leadCue: 'oho', context: 'erotic moaning', sounds: [
                { cue, speaker: '兰', vocalScene: 'intimate', authored: true, manual: true },
                { cue: 'asset', asset: 1 }, { cue: 'asset', asset: 2 }, search('erotic moans'), search('breathing'),
            ],
        }], options);
        assert.equal(row.text, '[panting]先走吧。');
        assert.equal(row.leadCue, undefined);
        assert.equal(row.context, '');
        assert.equal(row.sounds, undefined);
        const [prompt, material] = buildMessages(readableLines(source), { settings: { ...settings, ...options } });
        assert.doesNotMatch(prompt.content, /leadCue|cue=oho/);
        assert.deepEqual(JSON.parse(material.content).ambienceAssets, [{ name: '森林.ogg', asset: 3 }]);
    }
    const [translated] = parseDialogue(JSON.stringify([{ text: '[moaning]等等。', speaker: '兰', translations: { en: '[moaning]Wait.' } }]),
        readableLines('兰说：“等等。”'), { characters: [{ ...cast[0], language: 'en' }] });
    assert.equal(translated.text, 'Wait.');
    assert.equal(translated.originalText, '等等。');
});

test('audible, fearful and opted-in intimate beds have separate evidence and permission requirements', () => {
    const events = (prefix, cue, extra) => parse(prefix + '兰说：“等等。”',
        [{ text: '等等。', speaker: '兰', sounds: [{ cue, vocalScene: 'intimate' }] }], extra)[0].sounds;
    const enabled = { autoGenerate: true, intimateAmbience: true };
    for (const cue of ['breath', 'panting', 'moan', 'intense', 'oho', 'mixed']) {
        assert.equal(events('成人亲密场景。', cue, { autoGenerate: true }), undefined);
        assert.equal(events('普通场景。', cue, enabled), undefined);
        assert.equal(events('未成年人的场景。', cue, enabled), undefined);
        assert.equal(events('成人亲密场景。', cue, enabled)[0].vocalScene, 'intimate');
    }
    for (const cue of ['breath', 'panting', 'fear']) {
        assert.equal(events('兰害怕得屏住呼吸。', cue, enabled), undefined);
        assert.equal(events('房间里只剩兰的呼吸声。', cue, enabled), undefined);
    }
    assert.equal(events('成人亲密场景。', 'fear', enabled), undefined);
    assert.equal(events('兰松了口气。', 'breath', enabled), undefined);
    assert.equal(events('兰安静地走着。', 'fear', enabled), undefined);
});

test('offline search accepts only local keywords, maps the correct playback mode and keeps remote lookup optional', () => {
    const actions = [{ text: '听！', sounds: [search('rain'), search('door knock', 'loop'), search('birdsong')] }];
    const [row] = parse('听！', actions);
    assert.deepEqual(row.sounds.map(e => [e.kind, e.keyword]), [['loop', 'rain'], ['once', 'door knock']]);
    const [online] = parse('听！', actions, { remoteSounds: true });
    assert.equal(online.sounds.at(-1).keyword, 'birdsong');
    const [prompt] = buildMessages([], { settings });
    assert.match(prompt.content, /外部搜索关闭/);
    for (const { keyword } of builtinSounds) assert.ok(prompt.content.includes(keyword));
});
