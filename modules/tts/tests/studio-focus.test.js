import assert from 'node:assert/strict';
import test from 'node:test';
import { extractDialogue, newConnection } from '../studio/agent/runtime.js';
import { focusPoints } from '../studio/agent/focus.js';
import { projectDialogue } from '../studio/agent/dialogue.js';
import { visibleRows } from '../studio/timeline.js';

const settings = { apiPresets: [{ ...newConnection(), baseUrl: 'https://fixture.invalid', model: 'fixture' }] };
const speech = (id, speaker) => ({ id, type: '话语', speaker });
function mockAgent(t, answer) {
    const requests = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const input = JSON.parse(JSON.parse(init.body).messages.at(-1).content);
        requests.push(input);
        const content = JSON.stringify({ segments: answer(input, requests.length) });
        return Response.json({ choices: [{ message: { content }, finish_reason: 'stop' }] });
    });
    return requests;
}

// 引语与破折号发言必须各占独立位置，冒号本身不产生必答项（错位、多付费）。
test('mark only speech candidates across long prose, script, chat and mixed quotation styles', () => {
    for (const [source, expected] of [
        ['风吹过老桥，街头空无一人。'.repeat(250) + '她说：「回家吧。」', ['回家吧。']],
        ['兰心想：‘别走。’嘴上却说：『好。』夏也答：«好。»', ['别走。', '好。', '好。']],
        ['兰：你来吗？\n夏：我来。\n——那就好。', ['那就好。']],
        ['兰：你来吗？夏：我来。兰：「那就好。」夏：走吧。', ['那就好。']],
        ['"Hello!" 她问：还有人吗？\n＂はい！＂\n“他只说了「等等」。”', ['Hello!', 'はい！', '他只说了「等等」。']],
        ['时间：凌晨三点\n- 地点：废弃医院\n任务: 找人。\n她终于明白了一件事：自己被骗了。', []],
        ['她问：「时间：几点？」\n——我们12:30见。', ['时间：几点？', '我们12:30见。']],
        ['<think>“好。”</think>她说：“好。”\n<details>“好。”</details>', ['好。']],
    ]) {
        const { lines } = projectDialogue(source);
        const points = focusPoints(lines);
        assert.deepEqual(points.map(p => source.slice(p.start, p.end)), expected);
        assert.ok(points.every((p, i) => !i || points[i - 1].end <= p.start));
    }
});

// 原文由插件回取，切换收听范围不再买第二份台本（改词、错播、重复计费）。
test('one plan serves both listening modes and preserves distinct identical replies', async t => {
    const source = '风停了。兰心想：「别走。」嘴上却说：『好。』夏答：«好。»\n别回头！';
    const requests = mockAgent(t, () => [
        { ...speech(3, '夏'), text: '捏造内容' }, { ...speech(1, '兰'), type: '心理' },
        speech(2, '兰'), { text: '别回头！', speaker: '夏', type: '话语' },
    ]);
    const script = await extractDialogue({ source, settings });
    const dialogue = visibleRows(script, { mode: 'agent' });
    assert.deepEqual(dialogue.map(r => [r.speaker, r.text]), [['兰', '好。'], ['夏', '好。'], ['夏', '别回头！']]);
    assert.equal(dialogue[0].start, source.indexOf('好。'));
    assert.equal(dialogue[1].start, source.lastIndexOf('好。'));
    const full = visibleRows(script, { mode: 'agent', includeNarration: true, agent: { includeThoughts: true } });
    assert.deepEqual(full.map(r => r.text), ['风停了。兰心想：', '别走。', '嘴上却说：', '好。', '夏答：', '好。', '别回头！']);
    assert.equal(requests.length, 1);
});

// 标题、书名和普通叙述误入候选后，必须完整保留，不能切走前缀或变成角色的发言（漏读、串音）。
test('a heading and a quoted title stay in the narrator’s text', async t => {
    const source = '第一章：夜行\n她拿起了「夜行」。';
    const requests = mockAgent(t, () => [{ id: 1, type: '旁白' }]);
    const rows = await extractDialogue({ source, settings });
    assert.equal(requests.length, 1);
    assert.ok(rows.every(row => row.narration));
    assert.deepEqual(rows.map(row => row.text), source.split('\n'));
});

// 不给冒号预判人名；保留整段原文让 Agent 自主发现对白，动作和状态栏不因补句消失（漏读、计费）。
test('only the quotation is required; colon speech can be volunteered without losing prose', async t => {
    const source = '地点：旧车站\n沈砚一把按住门把手：「别开。」\n林晚说：别开门。等钟响三下，再跑。\n沈砚：知道了。';
    const requests = mockAgent(t, () => [
        speech(1, '沈砚'),
        { type: '话语', speaker: '林晚', text: '别开门。等钟响三下，再跑。' },
        { type: '话语', speaker: '沈砚', text: '知道了。' },
    ]);
    const rows = await extractDialogue({ source, settings });
    assert.equal(requests.length, 1);
    assert.equal(requests[0].passage, source.replace('别开。', '【配1】别开。【/配1】'));
    assert.deepEqual(rows.map(r => r.text), [
        '地点：旧车站', '沈砚一把按住门把手：', '别开。', '林晚说：', '别开门。等钟响三下，再跑。', '知道了。',
    ]);
    const spoken = visibleRows(rows, { mode: 'agent' });
    assert.deepEqual(spoken.map(r => [r.speaker, source.slice(r.start, r.end)]), [
        ['沈砚', '别开。'], ['林晚', '别开门。等钟响三下，再跑。'], ['沈砚', '知道了。'],
    ]);
});

// 没有引语时仍须送达正文，空批注直接保留为旁白，不能触发收费补问（重复计费）。
test('colon-only prose needs no marks or completion', async t => {
    const source = '时间: 23:45\n好感度：85\n她想：或许还有别的路。';
    const requests = mockAgent(t, () => []);
    const rows = await extractDialogue({ source, settings });
    assert.deepEqual(requests.map(r => r.passage), [source]);
    assert.deepEqual(rows.map(r => r.text), source.split('\n'));
    assert.ok(rows.every(r => r.narration));
});

// 同一行补回第一处、第二处仍漏时，必须留住第二处原文位置（漏句、重复购买整楼）。
test('manual repair of a legacy line retains a second omitted quote', async t => {
    const source = '「好。」她回头。「再见。」';
    const requests = mockAgent(t, () => [speech(1, '兰')]);
    const rows = await extractDialogue({ source, settings, target: { start: 0, end: source.length } });
    assert.deepEqual(requests.map(r => r.missing.map(m => m.id)), [[1, 2], [2], [2]]);
    assert.equal(rows[0].text, '好。');
    assert.ok(rows.at(-1).invalid);
    assert.equal(source.slice(rows.at(-1).start, rows.at(-1).end), '再见。');
});

// 错号、重复和补充仍有缺失时，不允许抹掉缺口，也不无限重发（漏句、费用）。
test('a repeated or omitted ID stays pending until a bounded, targeted correction succeeds', async t => {
    const requests = mockAgent(t, (_, round) => round === 1
        ? [speech(1, '甲'), speech(2, '甲'), speech(2, '丙'), speech(99, '甲')]
        : [speech(2, '乙')]);
    const source = '远处的风声。' + '夜色渐深。'.repeat(600) + '「一。」「二。」「三。」';
    const rows = visibleRows(await extractDialogue({ source, settings }), { mode: 'agent' });
    assert.equal(requests.length, 3);
    assert.deepEqual(requests.slice(1).map(r => r.missing.map(m => m.id)), [[2, 3], [3]]);
    assert.ok(requests[0].passage.includes('远处的风声。'));
    assert.ok(requests.slice(1).every(r => !r.passage.includes('远处的风声。')));
    assert.deepEqual(rows.map(r => r.text), ['一。', '二。', '']);
    assert.equal(source.slice(rows[2].start, rows[2].end), '三。');
    assert.ok(rows[2].invalid);
});

// 额外发现的无引号对白也要补译文；修复只引用原文，不能改掉已成功的邻句（读错语言）。
test('unmarked dialogue with missing translation gets a repair mark', async t => {
    const source = '「走吧。」\n你等等我！';
    const requests = mockAgent(t, (_, round) => round === 1
        ? [speech(1, '甲'), { type: '话语', speaker: '乙', text: '你等等我！' }]
        : [{ ...speech(2, '乙'), translations: { en: 'Wait for me!' } }]);
    const rows = await extractDialogue({ source, settings, characters: [{ name: '乙', language: 'en' }] });
    assert.deepEqual(rows.map(r => r.text), ['走吧。', 'Wait for me!']);
    assert.deepEqual(requests[1].missing.map(m => m.id), [2]);
    assert.match(requests[1].passage, /【配2】你等等我！【\/配2】/);
});

// 历史插图、换行与嵌套引语不能切成多句，模型试图截断也必须纠正（漏读、错位）。
test('a previously illustrated turn has one mandatory mark and cannot be truncated', async t => {
    const source = '兰说：「别走。\n[image:slot-old]\n他说『等我！』快回来。」';
    const requests = mockAgent(t, (_, round) => [
        round === 1 ? { ...speech(1, '兰'), endBefore: '他说' } : speech(1, '兰'),
    ]);
    const rows = visibleRows(await extractDialogue({ source, settings }), { mode: 'agent' });
    assert.deepEqual(rows.map(r => r.text), ['别走。\n他说『等我！』快回来。']);
    assert.deepEqual(requests[1].missing.map(m => m.id), [1]);
    assert.ok(requests.every(r => !r.passage.includes('[image:')));
});

// 本地指定声音的跨行对白不能被 Agent 重新分配或带入请求（错播、泄露）。
test('a ranked native voice owns every line in its quotation', () => {
    const { native, lines } = projectDialogue('小夏#CN_1：«别走。\n等我！»\n兰说：「好。」');
    assert.deepEqual(native.map(r => [r.ref, r.text]), [['小夏#CN_1', '别走。\n等我！']]);
    assert.deepEqual(lines.map(l => l.text), ['兰说：「好。」']);
    const mixed = projectDialogue('小夏#CN_1：" 先走。 "兰说："等我！"');
    const points = focusPoints(mixed.lines);
    assert.deepEqual(points.map(p => p.line.text.slice(p.from, p.to)), ['等我！']);
});

// 普通叙述允许判回旁白，不能因为“小说”或“问”反复请求（多付费）。
test('narrative false positives are settled in a single request', async t => {
    const source = '她合上小说，走到窗边。\n她没有追问，只是站着。';
    const requests = mockAgent(t, () => [{ id: 1, type: '旁白' }]);
    const rows = await extractDialogue({ source, settings });
    assert.equal(requests.length, 1);
    assert.ok(!requests[0].passage.split('\n')[0].includes('【配'));
    assert.deepEqual(rows.map(row => row.text), source.split('\n'));
    assert.ok(rows.every(r => r.narration));
});

// 无引号对白和动作混排时，歧义只重问这一处；补译文仍沿用确认过的范围（错播、漏词）。
test('a dash-led turn can be narrowed by unique anchors and keeps them across translation repair', async t => {
    const source = '——她抬头，快走！她拉住我。她回头。';
    const corrections = [
        { endBefore: '她' },
        { startAt: '快走', endBefore: '她拉' },
        { translations: { en: 'Run!' } },
    ];
    const requests = mockAgent(t, (_, round) => [{ ...speech(1, '小夏'), ...corrections[round - 1] }]);
    const rows = await extractDialogue({ source, settings, characters: [{ name: '小夏', language: 'en' }] });
    assert.deepEqual(rows.map(r => [r.type, r.text]), [['旁白', '她抬头，'], ['话语', 'Run!'], ['旁白', '她拉住我。她回头。']]);
    assert.equal(rows[1].originalText, '快走！');
    assert.ok(requests[2].passage.includes('【配1】快走！【/配1】'));
});

// 手动缩小一处无引号发言时，编号里剩下的动作必须留在原处，不能带回相邻句（丢旁白、重复读）。
test('repair keeps the prose inside a target without absorbing its neighbours', async t => {
    const source = '夜深了。小夏：她抬头，快走！她拉住我。「好。」';
    const target = { start: source.indexOf('她抬头'), end: source.indexOf('「') };
    mockAgent(t, ({ missing }) => [{ ...speech(missing[0].id, '小夏'), startAt: '快走', endBefore: '她拉' }]);
    const rows = await extractDialogue({ source, settings, target });
    assert.deepEqual(rows.map(r => [r.type, r.text]), [['旁白', '她抬头，'], ['话语', '快走！'], ['旁白', '她拉住我。']]);
});

// 不播放心声时，缺少心声译文不能触发收费补问或拦住对白；重新打开后仍能找到该句（计费、漏句）。
test('disabled thoughts do not request translation repair or mask a spoken line', async t => {
    const requests = mockAgent(t, () => [{ ...speech(1, '兰'), type: '心理' }, speech(2, '雪')]);
    const issues = [];
    const rows = await extractDialogue({ source: '「别走。」「回来！」', settings: { ...settings, includeThoughts: false },
        characters: [{ name: '兰', language: 'en' }], onIssues: items => issues.push(...items) });
    assert.equal(requests.length, 1);
    assert.equal(issues.length, 0);
    assert.deepEqual(visibleRows(rows, { mode: 'agent' }).map(r => r.text), ['回来！']);
    assert.ok(visibleRows(rows, { mode: 'agent', agent: { includeThoughts: true } })[0].invalid);
});
