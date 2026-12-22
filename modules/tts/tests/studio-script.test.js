import test from 'node:test';
import assert from 'node:assert/strict';
import { directivePattern, lyric, parseMarker, parseScript, stripCues } from '../studio/script.js';

const labels = [{ name: '小雪', aliases: ['雪儿'] }];
const local = { studio: { mode: 'local' } };
const narrated = { studio: { mode: 'local', includeNarration: true } };
const skipRanges = [{ start: '[', end: ']' }];
const read = (...readRanges) => ({ readRangesEnabled: true, readRanges });
const texts = rows => rows.map(row => row.text);
const anchors = (source, rows) => rows.map(row => source.slice(row.start, row.end));

test('mixed native script preserves inline events, explicit voices, ranks and original offsets', () => {
    const source = '🙂此前的旁白。<vic>[tts:emotion=开心；speaker=晓晓;context="响亮; 清晰"]第一句。</vic>' +
        '<vic>(tts:id=芙宁娜_1th)[开心]第二句。[换气]接着说！</vic>' +
        '<vic>[tts:provider=gemini;id=Kore;lang=ja]<sigh>はい。</vic>尾声。';
    const rows = parseScript(source, { studio: { mode: 'script', includeNarration: true } });
    assert.deepEqual(texts(rows), ['第一句。', '[开心]第二句。[换气]接着说！', '<sigh>はい。']);
    assert.deepEqual(anchors(source, rows), texts(rows));
    assert.deepEqual(rows.map(row => row.provider), ['doubao', 'fish', 'gemini']);
    assert.ok(rows.every(row => row.explicit));
    assert.equal(rows[0].speaker, '晓晓');
    assert.equal(rows[0].context, '响亮; 清晰');
    assert.equal(rows[1].speaker, '芙宁娜');
    assert.equal(rows[1].ref, '芙宁娜#1');
    assert.equal(rows[2].ref, 'Kore');
    assert.equal(rows[2].language, 'ja');
    const matches = [...source.matchAll(directivePattern())];
    assert.ok(matches[0][1].includes('speaker=晓晓'));
    assert.equal(matches[1][2], 'id=芙宁娜_1th');
});

test('plain paragraphs stay whole, successive native directives reset speaker and direction', () => {
    const plain = '第一句。第二句！\n下一段。';
    assert.deepEqual(texts(parseScript(plain)), [plain]);
    const rows = parseScript("[tts:speaker='米娅';emotion=开心]一[tts:context=平静]二");
    assert.equal(rows[0].speaker, '米娅');
    assert.equal(rows[1].speaker, '');
    assert.equal(rows[1].emotion, '');
    const id = '9fbfd06bdace4c088a483aa53992cc52';
    assert.equal(parseMarker('id=' + id, true).ref, id);
    assert.equal(parseMarker('id=' + id, true).speaker, '');
    for (const suffix of ['_2nd', '_2th', '#2']) {
        assert.equal(parseMarker('id=Jean' + suffix, true).ref, 'Jean#2');
    }
});

test('locale ranks select Fish in native markers, speaker tags and local dialogue without changing the quote', () => {
    const source = '(tts:id=芙宁娜#CN_1)你好。[tts:speaker=芙宁娜#EN_2]Hi![tts:id=芙宁娜#KR_3;lang=zh]안녕!';
    const rows = parseScript(source);
    assert.deepEqual(rows.map(v => [v.speaker, v.ref, v.language]), [
        ['芙宁娜', '芙宁娜#CN_1', 'zh'], ['芙宁娜', '芙宁娜#EN_2', 'en'], ['芙宁娜', '芙宁娜#KR_3', 'ko'],
    ]);
    assert.deepEqual(anchors(source, rows), ['你好。', 'Hi!', '안녕!']);
    assert.ok(rows.every(v => v.provider === 'fish' && v.explicit));
    const localRows = parseScript('小雪#JP_1：「こんにちは。」\n小雪#CN_2：下午好。', local);
    assert.deepEqual(localRows.map(v => [v.ref, v.language, v.text]), [
        ['小雪#JP_1', 'ja', 'こんにちは。'], ['小雪#CN_2', 'zh', '下午好。'],
    ]);
});

test('lyrics and Gemini style remove known cues and retain bracketed content', () => {
    const actions = ['低语', '换气', '停顿2秒', '轻声耳语', '语调上扬', '生气', 'laughing', 'shaky breath',
        'whispering', 'break', 'long-break', 'moaning, breathless, voice breaking'];
    const body = '《故事》[第一章][1][a+b][微笑是种习惯][happy](url)[1, happy, 3]。';
    const marked = actions.map(cue => '[' + cue + ']').join('') + body;
    const found = [];
    assert.equal(stripCues(marked, cue => found.push(cue)), body);
    assert.deepEqual(found, actions);
    assert.equal(lyric('<vic>(tts:id=小雪#3)<sigh>' + marked + '</vic>'), body);
    assert.equal(lyric('[tts:speaker=A][voice:happy:你好]<laugh>[语音:世界]'), '你好世界');
    assert.deepEqual(parseScript('<vic>[换气][break]</vic>'), []);
});

test('bracket exclusion protects directives, recognized acting cues and voice bubbles only', () => {
    const source = '[注释]<vic>[tts:speaker=A;emotion=开心]你[隐藏]好[voice:happy:！]</vic>' +
        '<vic>(tts:id=小雪#2)[break][开心]出[换气]发[注释]！</vic>';
    const rows = parseScript(source, { skipRanges });
    assert.deepEqual(texts(rows), ['你好！', '[break][开心]出[换气]发！']);
    assert.equal(rows[0].speaker, 'A');
    assert.equal(rows[1].ref, '小雪#2');
    assert.deepEqual(anchors(source, rows), ['你[隐藏]好[voice:happy:！]', '[break][开心]出[换气]发[注释]！']);
    const skipped = parseScript(source, { skipRanges: [{ start: '<vic>', end: '</vic>' }, ...skipRanges] });
    assert.deepEqual(skipped, []);
});

test('only-read mode never falls back to the whole message on empty or absent spans', () => {
    const source = '前|后';
    for (const rule of [null, {}, { start: ' ', end: '' }, { start: '<x>' }, { end: '</x>' }, { start: '|', end: 'missing' }]) {
        assert.deepEqual(parseScript(source, read(rule)), []);
    }
    assert.deepEqual(parseScript(source, read()), []);
    assert.deepEqual(texts(parseScript(source, read({ start: '|' }))), ['后']);
    assert.deepEqual(texts(parseScript(source, read({ end: '|' }))), ['前']);
    assert.deepEqual(parseScript('头<a>正文</a>尾', { ...read({ start: '<a>', end: '</a>' }), skipRanges: [{ start: '<a>', end: '</a>' }] }), []);
});

test('read spans merge overlaps once, isolate directions and retain raw anchors', () => {
    const source = '🙂<a>[tts:speaker=小雪]哈<b>哈</b>哈</a><a>哈哈哈</a>';
    const rows = parseScript(source, read({ start: '<a>', end: '</a>' }, { start: '<b>', end: '</b>' }));
    assert.deepEqual(texts(rows), ['哈哈哈', '哈哈哈']);
    assert.deepEqual(anchors(source, rows), ['哈<b>哈</b>哈', '哈哈哈']);
    assert.equal(rows[0].speaker, '小雪');
    assert.equal(rows[1].speaker, undefined);
    assert.equal(rows[1].start, source.lastIndexOf('哈哈哈'));
});

// 每组完整引号只生成一个播放位置，句内换行、引用与同名标签都不能重复配音（错播、重复计费）。
test('local reading preserves outer turns, nested speech and original anchors', () => {
    const first = '等我。\n他说「很快！」别走。';
    const source = '雪儿：«' + first + '»小雪：＂好！＂\nAlex: "I’m here. Don’t go."';
    const rows = parseScript(source, local, labels);
    assert.deepEqual(texts(rows), [first, '好！', 'I’m here. Don’t go.']);
    assert.deepEqual(anchors(source, rows), texts(rows));
    assert.deepEqual(rows.map(r => r.speaker), ['小雪', '小雪', '']);
});

test('local quotes resolve aliases and repeated words at exact visible offsets', () => {
    const source = '🙂<think>“你好！”<think>隐藏</think>“你好！”</think><!--“你好！”-->' +
        '天黑了，雪儿转身说：“你好！” 小雪：「你好！」\n小雪：[换气]“出发”\n她说：“好！”\nAlex: "Alex"';
    const rows = parseScript(source, local, labels);
    assert.deepEqual(texts(rows), ['你好！', '你好！', '[换气]出发', '好！', 'Alex']);
    assert.deepEqual(anchors(source, rows), ['你好！', '你好！', '出发', '好！', 'Alex']);
    assert.deepEqual(rows.map(r => r.speaker), ['小雪', '小雪', '小雪', '', '']);
    assert.equal(rows[0].start, source.indexOf('你好！', source.indexOf('转身')));
    assert.equal(rows[1].start, source.lastIndexOf('你好！'));
    assert.equal(rows[4].start, source.lastIndexOf('Alex'));
});

// 本地只读对白时，姓名或旁白字段后有冒号不等于发言；全读必须保留原文（错播、漏读）。
test('only marked or quoted speech is selected, even when a colon follows a known alias', () => {
    const source = '天黑了。\n旁白：窗外飘起了雪。\n雪儿：喂！不分段。\n小雪：「再见！」\n夜深了。';
    const spoken = parseScript(source, local, labels);
    assert.deepEqual(texts(spoken), ['再见！']);
    assert.deepEqual(spoken.map(row => row.speaker), ['小雪']);
    const rows = parseScript(source, narrated, labels);
    assert.deepEqual(texts(rows), ['天黑了。', '窗外飘起了雪。', '雪儿：喂！不分段。', '再见！', '夜深了。']);
    assert.deepEqual(rows.map(row => !!row.narration), [true, true, true, false, true]);
    assert.deepEqual(anchors(source, rows), texts(rows));
    assert.deepEqual(parseScript('只有旁白。', local), []);
});

// 动作、时间地点不参与选声；明确指定的音色、语音气泡仍各保留一次（错配、重复计费）。
test('local colon prose stays intact without creating speakers or obscuring explicit voices', () => {
    const prose = '时间: 23:45\n地点：旧车站\n沈砚说：快走。\n沈砚一把按住门把手：';
    const source = prose + '「别开。」\n小夏#CN_1：等我。\n备注：录音[语音:开心:你好]';
    const rows = parseScript(source, local, [{ name: '沈砚' }]);
    assert.deepEqual(texts(rows), ['别开。', '等我。', '你好']);
    assert.deepEqual(anchors(source, rows), texts(rows));
    assert.equal(rows[0].speaker, '');
    assert.equal(rows[1].ref, '小夏#CN_1');
    const full = parseScript(prose + '「别开。」', narrated, [{ name: '沈砚' }]);
    assert.deepEqual(texts(full), [prose, '别开。']);
    assert.ok(full[0].narration);
});

test('formatted names and pre-quote native cues keep the speaker and spoken anchor', () => {
    const source = '**雪儿：** <sigh> “出发！”\n**小雪：**继续。\nAlex said: "Fine."\n他看着小雪说：“等等。”';
    const rows = parseScript(source, local, [...labels, { name: 'Alex' }]);
    assert.deepEqual(texts(rows), ['<sigh>出发！', 'Fine.', '等等。']);
    assert.deepEqual(anchors(source, rows), ['出发！', 'Fine.', '等等。']);
    assert.deepEqual(rows.map(row => row.speaker), ['小雪', 'Alex', '']);
});

test('local mode handles voice bubbles, protected markers, skip rules and selected spans', () => {
    const source = '略过[提示]雪儿：[语音:开心:小雪]\n<vic>(tts:id=小雪#2)[轻笑]你[换气]好</vic>';
    const rows = parseScript(source, { ...local, skipRanges: [...skipRanges, { end: '略过' }] }, labels);
    assert.deepEqual(texts(rows), ['小雪', '[轻笑]你[换气]好']);
    assert.deepEqual(anchors(source, rows), texts(rows));
    assert.equal(rows[0].emotion, '开心');
    assert.equal(rows[0].speaker, '小雪');
    assert.equal(rows[1].ref, '小雪#2');
    const selected = parseScript('雪儿：「你好！」乙：「再见！」', { ...local, ...read({ start: '「', end: '」' }) }, labels);
    assert.deepEqual(texts(selected), ['你好！', '再见！']);
    assert.deepEqual(selected.map(row => row.speaker), ['小雪', '']);
    const within = parseScript('<a>雪儿：「你好！」</a>', { ...local, ...read({ start: '<a>', end: '</a>' }) }, labels);
    assert.equal(within[0].speaker, '小雪');
});
