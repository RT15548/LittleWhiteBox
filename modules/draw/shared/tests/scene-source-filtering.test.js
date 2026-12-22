import assert from 'node:assert/strict';
import test from 'node:test';
import { createSceneSource, hashSceneSource } from '../scene-source.js';
import { locateSelectionInSource } from '../selection-locate.js';
import { insertScenePlacementsPreservingSlots } from '../scene-placement.js';

function insertAtSelection(original, selectionText, marker, filterRules) {
    const { cleanSource, insertOffset } = locateSelectionInSource(original, { selectionText }, filterRules);
    return insertScenePlacementsPreservingSlots(original, [{
        placement: { mode: 'source', offset: insertOffset, sourceHash: hashSceneSource(cleanSource), sourceLength: cleanSource.length },
        content: marker,
    }], { block: true });
}

// 引语有多句、换行或内层引用时，只能在整段结束后插图，后接的“她说”也要保留（正文被截断）。
test('scene points do not cut an entire spoken turn or its attribution', () => {
    for (const [open, close] of ['“”', '「」', '『』', '«»', '＂＂', '""', '‘’']) {
        const turn = open + '停下！你听……\n有人喊「回来！」快走。' + close;
        const lead = '门开了。';
        const attributed = turn + '她小声说。';
        const source = lead + attributed + turn + '\n下一段。';
        const offsets = createSceneSource(source).points.map(p => p.offset);
        assert.deepEqual(offsets, [lead.length, lead.length + attributed.length, source.indexOf('\n下一段'), source.length]);
    }
});

// 划到跨行对白的前半段时，图片要等到对白结束后再出现；中间有受保护内容时放弃落图（正文错位）。
test('selected lines inside a quotation cannot receive a slot before the closing mark', () => {
    const source = '她说：「先别走。\n再等等！」\n雨停了。';
    assert.equal(insertAtSelection(source, '先别走。', '[image:q]'),
        source.replace('」\n', '」\n[image:q]\n'));
    const hidden = source.replace('再等等', '<think>私密</think>再等等');
    assert.equal(locateSelectionInSource(hidden, { selectionText: '先别走。' }, [{ start: '<think>', end: '</think>' }]), null);
    const misleading = source.replace('再等等', '<think>」</think>再等等');
    assert.equal(locateSelectionInSource(misleading, { selectionText: '先别走。' }, [{ start: '<think>', end: '</think>' }]), null);
});

test('a selected paragraph inserts into the raw floor after hidden reasoning and Markdown emphasis', () => {
    const hidden = '<think>这里有一段足以超过选段长度的思考，模型写了很多。</think>';
    const original = `${hidden}\n天亮了。\n她慢慢推开那扇**木门**。\n屋里很暗。`;
    const placed = insertAtSelection(original, '她慢慢推开那扇木门。', '[image:selected-slot]', [{ start: '<think>', end: '</think>' }]);
    assert.equal(placed, original.replace('。\n屋里', '。\n[image:selected-slot]\n屋里'));
    assert.equal(locateSelectionInSource(original, { selectionText: '不存在的选段' }), null);
});

test('selection spanning narration and nested quotes inserts after the visible selection and preserves literal greater-than', () => {
    const source = '黑发女孩抬起头。\n> 她**轻声**说。\n> > 雨停了。\n他看了看窗外。';
    assert.equal(insertAtSelection(source, '黑发女孩抬起头。\n她轻声说。\n雨停了。', '[image:q]'),
        source.replace('雨停了。\n', '雨停了。\n[image:q]\n'));
    assert.equal(locateSelectionInSource('数值 A > B 才成立。', { selectionText: '数值 A B 才成立。' }), null);
});

// Filtering regression: a tag mentioned inside a hidden block was paired with a
// later closing tag, removing the intervening story from planning.
test('a tag mention inside a hidden block cannot swallow the story or shift its placement offsets', () => {
    const story = ['她推开门。', '雨已经停了。'];
    const original = `<plan>稍后生成 <state> 标签。</plan>\n${story.join('\n')}\n<state>hp=1</state>`;
    const result = createSceneSource(original, { filterRules: [
        { start: '<state>', end: '</state>' },
        { start: '<plan>', end: '</plan>' },
    ] });
    assert.equal(result.content, story.join('\n'));
    assert.equal(result.points.length, 2);
    result.points.forEach((point, index) => assert.ok(original.slice(0, point.offset).endsWith(story[index])));
});

// 规则的 keep 标记：缺省/false 沿用旧行为（片段整段删除），true 则保留给 AI 阅读，
// 但片段内部不生成插图点。

test('rules without keep, or with keep false, delete the span exactly as before', () => {
    const original = '她笑了。<think>内心。独白。</think>\n门开了。';
    const expected = '她笑了。\n门开了。';
    for (const rule of [{ start: '<think>', end: '</think>' }, { start: '<think>', end: '</think>', keep: false }]) {
        const result = createSceneSource(original, { filterRules: [rule] });
        assert.equal(result.content, expected);
        assert.equal(result.numberedContent, '她笑了。【插图点 1】\n门开了。【插图点 2】');
    }
});

test('a kept block stays readable but its inner sentence and line-break points are suppressed', () => {
    const original = '开场。\n<div>他说。她笑。\n再说。</div>\n后面。';
    const result = createSceneSource(original, { filterRules: [{ start: '<div>', end: '</div>', keep: true }] });
    assert.equal(result.content, original);
    // 片段内部（含句末与换行）没有点；片段后面的换行之后和文末照常有点。
    assert.equal(result.numberedContent, '开场。【插图点 1】\n<div>他说。她笑。\n再说。</div>\n【插图点 2】后面。【插图点 3】');
    assert.deepEqual(result.points.map((point) => point.number), [1, 2, 3]);
    // 插图偏移始终落在原文里：开场句末、片段后的换行之后、文末。
    assert.deepEqual(result.points.map((point) => point.offset), [
        '开场。'.length,
        original.indexOf('后面'),
        original.length,
    ]);
});

test('a point before a kept span is allowed, and a kept span ending the text gets no end point', () => {
    const original = '前文。<div>里面。</div>';
    const result = createSceneSource(original, { filterRules: [{ start: '<div>', end: '</div>', keep: true }] });
    assert.equal(result.content, original);
    assert.equal(result.numberedContent, '前文。【插图点 1】<div>里面。</div>');
    assert.deepEqual(result.points.map((point) => point.offset), [original.indexOf('<div>')]);
});

test('a message made only of a kept span has no insertion points', () => {
    const original = '<div>只有一段。还有一段。</div>';
    const result = createSceneSource(original, { filterRules: [{ start: '<div>', end: '</div>', keep: true }] });
    assert.equal(result.content, original);
    assert.deepEqual(result.points, []);
    assert.equal(result.numberedContent, original);
});

test('keep does not change span detection: a kept block still shields start tags inside it', () => {
    const story = ['她推开门。', '雨已经停了。'];
    const plan = '<plan>稍后生成 <state> 标签。</plan>';
    const original = `${plan}\n${story.join('\n')}\n<state>hp=1</state>`;
    const result = createSceneSource(original, { filterRules: [
        { start: '<state>', end: '</state>' },
        { start: '<plan>', end: '</plan>', keep: true },
    ] });
    // <plan> 里的 <state> 没有触发；末尾真正的 <state> 块仍被删除。
    assert.equal(result.content, `${plan}\n${story.join('\n')}`);
    assert.equal(result.numberedContent, `${plan}\n【插图点 1】她推开门。【插图点 2】\n雨已经停了。【插图点 3】`);
    assert.deepEqual(result.points.map((point) => point.offset), [
        original.indexOf('她推开门'),
        original.indexOf('她推开门') + story[0].length,
        original.indexOf('雨已经停了') + story[1].length,
    ]);
});

test('one-sided rules with keep: tail cut and head cut keep their text without inner points', () => {
    const tailOriginal = '正文。\n<!--note 一。二。';
    const tail = createSceneSource(tailOriginal, { filterRules: [{ start: '<!--note', end: '', keep: true }] });
    assert.equal(tail.content, tailOriginal);
    assert.equal(tail.numberedContent, '正文。【插图点 1】\n<!--note 一。二。');
    assert.deepEqual(tail.points.map((point) => point.offset), [3]);

    const headOriginal = '元数据一。二。-->\n正文。';
    const head = createSceneSource(headOriginal, { filterRules: [{ start: '', end: '-->', keep: true }] });
    assert.equal(head.content, headOriginal);
    assert.equal(head.numberedContent, '元数据一。二。-->\n【插图点 1】正文。【插图点 2】');
    assert.deepEqual(head.points.map((point) => point.offset), [headOriginal.indexOf('正文'), headOriginal.length]);

    // 不带 keep 时两种单边规则仍是删除。
    assert.equal(createSceneSource(tailOriginal, { filterRules: [{ start: '<!--note', end: '' }] }).content, '正文。');
    assert.equal(createSceneSource(headOriginal, { filterRules: [{ start: '', end: '-->' }] }).content, '正文。');
});

test('one-sided rules still run after block rules and can see kept text', () => {
    const original = '甲。<a>乙。x-cut 丙。</a>丁。';
    const result = createSceneSource(original, { filterRules: [
        { start: 'x-cut', end: '' },
        { start: '<a>', end: '</a>', keep: true },
    ] });
    // 先配对 <a>…</a>（保留），再在剩余文本里按单边规则从 x-cut 截断；被截断的片段末尾不出点。
    assert.equal(result.content, '甲。<a>乙。');
    assert.equal(result.numberedContent, '甲。【插图点 1】<a>乙。');
    assert.deepEqual(result.points.map((point) => point.offset), [original.indexOf('<a>')]);
});

test('kept and deleted rules can be mixed and numbering stays consecutive', () => {
    const original = '甲。<think>x。</think>\n<div>乙。丙。</div>\n丁。';
    const result = createSceneSource(original, { filterRules: [
        { start: '<think>', end: '</think>' },
        { start: '<div>', end: '</div>', keep: true },
    ] });
    assert.equal(result.content, '甲。\n<div>乙。丙。</div>\n丁。');
    assert.equal(result.numberedContent, '甲。【插图点 1】\n<div>乙。丙。</div>\n【插图点 2】丁。【插图点 3】');
    assert.deepEqual(result.points.map((point) => point.number), [1, 2, 3]);
    assert.equal(original.slice(0, result.points[0].offset), '甲。');
    assert.ok(original.slice(0, result.points[1].offset).endsWith('</div>\n'));
    assert.equal(result.points[2].offset, original.length);
});
