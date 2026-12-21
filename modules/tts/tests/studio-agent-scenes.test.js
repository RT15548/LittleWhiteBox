import assert from 'node:assert/strict';
import test from 'node:test';
import { parseDialogue, readableLines } from '../studio/agent/dialogue.js';
import { buildMessages } from '../studio/agent/prompts.js';
import { extractDialogue, newConnection, recentRequests } from '../studio/agent/runtime.js';
import { compile } from '../studio/engine.js';
import { lyric } from '../studio/script.js';
import { lineEvents, previousLoops } from '../studio/sound-timeline.js';

const roles = [
    { id: 'local-a', name: '兰', aliases: ['小兰'], provider: 'fish' },
    { id: 'local-b', name: '明', provider: 'fish' },
];
const parse = (source, segments, options = {}) => parseDialogue(JSON.stringify({ segments }), readableLines(source), {
    characters: roles, ...options,
});
const sounds = {
    ambienceEnabled: true, autoGenerate: true, autoSearch: true,
    ambienceAssets: [
        { id: 'local-breath', name: '呼吸', cue: 'breath', roleId: 'local-a', speaker: '兰' },
        { id: 'local-rain', name: 'rain.ogg', cue: 'asset' },
    ],
};

test('concurrent loop, one-shot and per-character tracks honor line anchors and trusted library identities', () => {
    const source = '下雨了。\n成人亲密场景。明刚说到“外面”时有人敲门。她说：“别出声，外面有人。”\n成人亲密场景。兰说：“进来。”';
    const rows = parse(source, [
        { line: 1, type: '环境', text: '下雨了。', sounds: [{ kind: 'loop', cue: 'asset', asset: 2, assetId: 'fake' }] },
        { line: 2, text: '[inhale]别出声，[emphasis]外面有人。', speaker: '明', sounds: [
            { kind: 'loop', cue: 'breath', speaker: '小兰', roleId: 'fake', track: 'fake' },
            { kind: 'loop', cue: 'panting', speaker: '明' },
            { kind: 'once', cue: 'search', keyword: 'door knock', durationMs: 870 },
        ] },
        { line: 3, text: '进来。', speaker: '兰', sounds: [
            { kind: 'stop', speaker: '明' }, { kind: 'loop', speaker: '兰', cue: 'breath', offsetMs: 110 },
        ] },
    ], { settings: { ...sounds, intimateAmbience: true } });
    assert.deepEqual(rows[0].sounds.map(e => e.track), ['scene', 'role:local-a', 'role:local-b', 'effect']);
    assert.equal(rows[0].sounds[0].assetId, 'local-rain');
    assert.equal(rows[0].sounds[1].assetId, 'local-breath');
    assert.equal(rows[0].sounds[2].cue, 'panting');
    assert.equal(rows[0].sounds[3].anchor, '外面');
    assert.equal(rows[0].sounds[3].durationMs, 0);
    assert.equal(lineEvents(rows[0], 9).at(-1).time, 4);
    assert.doesNotMatch(JSON.stringify(rows), /fake/);
    const loops = previousLoops(rows, 2);
    assert.deepEqual([...loops.keys()], ['scene', 'role:local-a']);
    assert.equal(rows[1].sounds[1].cue, 'breath');
    assert.equal(rows[1].sounds[1].offsetMs, 110);
    assert.equal(rows[1].ambience.cue, 'breath');
});

test('untrusted sound fields, disabled options and missing anchors never leak links or arbitrary asset IDs', () => {
    const spoof = [
        { kind: 'once', cue: 'search', keyword: 'https://evil.invalid' },
        { kind: 'loop', cue: 'asset', asset: '1', assetId: 'evil' },
        { kind: 'loop', cue: 'breath', speaker: 'file://evil' },
        { kind: 'evil', cue: 'stop' },
        { kind: 'once', cue: 'search', keyword: 'door knock', anchor: 'evil', offsetMs: -999, durationMs: 'evil' },
    ];
    const run = settings => parse('开门。', [{ text: '开门。', sounds: spoof }], { settings })[0];
    const enabled = run(sounds);
    assert.equal(enabled.sounds.length, 1);
    assert.equal(enabled.sounds[0].offsetMs, 0);
    assert.equal(enabled.sounds[0].durationMs, 0);
    assert.doesNotMatch(JSON.stringify(enabled), /evil/);
    assert.equal(run({ ...sounds, autoSearch: false }).sounds, undefined);
    assert.equal(run({ ...sounds, ambienceEnabled: false }).sounds, undefined);
    const [spoken] = parse('开门。\n风吹过。', [
        { line: 1, text: '开门。' }, { line: 2, type: '环境', text: '风吹过。', sounds: [{ kind: 'stop' }] },
    ], { settings: sounds });
    assert.equal(spoken.sounds[0].kind, 'stop');
});

test('Fish defaults to active direction, preserves the words, restores translated cues and honors explicit opt-out', () => {
    const source = '兰气喘吁吁地喊：“等等，我还没准备好！”';
    const item = { text: '等等，我还没准备好！', speaker: '兰' };
    const [local] = parse(source, [item]);
    assert.equal(local.directionSource, 'local');
    assert.equal(local.text, '[panting]' + item.text);
    assert.equal(lyric(local.text), item.text);
    assert.equal(source.slice(local.start, local.end), item.text);
    assert.equal(parse(source, [item], { settings: { director: false } })[0].text, item.text);
    assert.equal(parse(source, [item], { model: 's1' })[0].text, item.text);
    const characters = [{ ...roles[0], language: 'en' }];
    const withCues = { ...item, text: '[panting]等等，[inhale]我还没准备好！[exhale]', translations: { en: '[panting]Wait, I’m not ready!' } };
    const [restored] = parse(source, [withCues], { characters });
    assert.equal(restored.directionSource, 'restored');
    assert.equal(restored.text, '[panting]Wait,[inhale] I’m not ready![exhale]');
    assert.equal(lyric(restored.text), 'Wait, I’m not ready!');
    assert.equal(restored.originalText, withCues.text);
    const compiled = compile(restored, { provider: 'fish', voiceId: 'voice' }, { fish: { model: 's3-pro-free' } });
    assert.equal(compiled.text, restored.text);
    const system = buildMessages([], { settings: { directorStrength: 'strong' } })[0].content;
    assert.match(system, /强度为丰富/);
    assert.match(system, /每份对应译文/);
    assert.doesNotMatch(buildMessages([], { settings: { director: false } })[0].content, /开启了声优导演补全/);
});

test('manual translated names only affect whole words in the target voice, never the anchored original', () => {
    const source = '兰：“兰和荷兰。”';
    const characters = [{ ...roles[0], language: 'en', namesByLanguage: { en: 'Lan' } }];
    const item = { speaker: '兰', text: '兰和荷兰。', translations: { en: '[inhale]兰 and 荷兰.' } };
    const [row] = parse(source, [item], { characters });
    assert.equal(row.originalText, item.text);
    assert.equal(row.text, '[inhale]Lan and 荷兰.');
    assert.equal(source.slice(row.start, row.end), item.text);
    assert.equal(parse(source, [item], { characters, settings: { languageMode: 'off' } })[0].text, item.text);
});

test('localized Fish actions keep exact lyrics across bracket positions, punctuation, emoji and scripts', () => {
    const source = '等一下，我还没有说完。';
    const characters = [{ ...roles[0], language: 'en' }];
    for (const en of ['Wait, I’m not done.', 'Wait 2.34 seconds!', '🎧 Listen!', '[soft tone]Wait, please!', 'A… B? C!']) {
        for (let i = 0; i <= source.length; i++) {
            const text = source.slice(0, i) + '[inhale]' + source.slice(i);
            const [row] = parse(source, [{ text, speaker: '兰', translations: { en } }], { characters });
            assert.equal(lyric(row.text), lyric(en));
            assert.equal(lyric(row.originalText), source);
            assert.equal(row.text.match(/\[inhale\]/g)?.length, 1);
            assert.doesNotMatch(row.text, /2\.\[inhale\]34/);
        }
    }
    const [lead] = parse('兰发出一声双拍哦齁音，轻声说：“听。”', [{ text: '听。', speaker: '兰' }]);
    assert.equal(lead.leadCue, undefined);
    assert.equal(lead.directionSource, 'local');
    assert.equal(lead.text, '[whispering]听。');
});

test('first chorus of unnamed characters and unidentified thoughts retain independent casting and effects', () => {
    const source = '两名学生齐声说：“等等！”\n女孩心想：“错过了。”\n“来不及。”\n她说：“别跑！”';
    const recentCast = [{ speaker: '红伞学生', aliases: ['拿伞的'], voiceHint: '清冷女声', roleId: 'private' }];
    const settings = { includeThoughts: true };
    const rows = parse(source, [
        { type: '合音', line: 1, text: '等等！', speakers: ['拿伞的', '短发学生'], voiceHints: ['甜美女声', '活泼女声'] },
        { type: '心理', line: 2, text: '错过了。', voiceHint: '温柔女声' },
        { type: '心理', line: 3, text: '来不及。', voiceHint: 'https://evil.invalid' },
        { type: '话语', line: 4, text: '别跑！', speaker: '短发学生', voiceHint: '清冷男声' },
    ], { settings, recentCast });
    assert.deepEqual(rows[0].speakers, ['红伞学生', '短发学生']);
    assert.deepEqual(rows[0].parts.map(p => p.voiceHint), ['清冷女声', '活泼女声']);
    assert.equal(rows[1].speaker, '女孩');
    assert.equal(rows[1].thought, true);
    assert.equal(rows[1].voiceHint, '温柔女声');
    assert.equal(rows[2].speaker, '');
    assert.equal(rows[2].thought, true);
    assert.equal(rows[2].voiceHint, undefined);
    assert.equal(rows[3].voiceHint, '活泼女声');
    const [fresh] = parse('走吧。', [{ type: '合音', text: '走吧。', speakers: ['女孩', 'OL', '学生'] }]);
    assert.deepEqual(fresh.parts.map(p => p.voiceHint), ['少女音', '成熟女声', '青年音']);
    const messages = buildMessages([], { settings, recentCast });
    assert.match(messages[0].content, /voiceHints/);
    assert.match(messages[1].content, /清冷女声/);
    assert.doesNotMatch(messages[1].content, /private/);
});

test('one Agent request learns only valid missing names for participating local roles and tolerates a failed save', async t => {
    const source = '兰：“你好。”';
    const characters = [{ ...roles[0], namesByLanguage: { ja: 'ラン' }, autoName: true }, { ...roles[1], autoName: true }];
    const raw = { segments: [{ line: 1, text: '你好。', speaker: '兰' }], names: [
        { speaker: '小兰', roleId: 'local-b', namesByLanguage: { en: 'Lan', ja: 'ランラン', ko: '[inject]란', ru: 'Лан' } },
        { speaker: '明', namesByLanguage: { en: 'Ming' } },
        { speaker: 'local-a', namesByLanguage: { en: 'Fake' } },
    ] };
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
        choices: [{ message: { content: JSON.stringify(raw) }, finish_reason: 'stop' }],
    }));
    const settings = { apiPresets: [{ ...newConnection(), model: 'fixture', baseUrl: 'https://fixture.invalid' }], retries: 2 };
    let learned;
    const [row] = await extractDialogue({ source, settings, characters, learnNames: async updates => {
        learned = updates;
        throw new Error('cannot save');
    } });
    assert.equal(fetch.mock.callCount(), 1);
    const req = JSON.parse(fetch.mock.calls[0].arguments[1].body);
    assert.match(req.messages.at(-1).content, /ラン/);
    assert.doesNotMatch(req.messages.at(-1).content, /local-[ab]/);
    assert.equal(row.text, '你好。');
    assert.deepEqual(learned, [{ roleId: 'local-a', sourceName: '兰', namesByLanguage: { en: 'Lan' } }]);
    assert.match(recentRequests()[0].attempts[0].error, /译名未能保存/);
});
