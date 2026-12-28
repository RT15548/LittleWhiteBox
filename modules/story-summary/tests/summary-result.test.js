import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareSummaryResult } from '../generate/summary-result.js';
import { parseEventRange } from '../vector/retrieval/temporal-turn-carrier.js';
import { formatModelArcProgress } from '../generate/arc-progress.js';

const event = (fields = {}) => ({ title: '归还钥匙', summary: '小红归还了钥匙。 (#21-22)', ...fields });
const context = { existingEvents: [{ id: 'evt-12' }, { id: 'evt-7' }], startFloor: 21, endFloor: 25 };
const prepare = (batch, source = context) => prepareSummaryResult(batch, source);

test('code assigns sequential IDs and resolves existing and batch references without mutating inputs', () => {
    const batch = { events: [
        event({ id: 'evt-7', causedBy: ['evt-7', 'new-3'], _addedAt: -10 }),
        event({ id: 'evt-7', causedBy: ['new-1'] }),
        event({ id: { invalid: true }, causedBy: ['evt-12', 'evt-12'] }),
        event(),
    ] };
    const before = structuredClone(batch);
    const result = prepare(batch);
    assert.deepEqual(result.events.map(item => item.id), ['evt-13', 'evt-14', 'evt-15', 'evt-16']);
    assert.deepEqual(result.events.map(item => item.causedBy), [['evt-7', 'evt-15'], ['evt-13'], ['evt-12'], []]);
    assert.equal(Object.hasOwn(result.events[0], '_addedAt'), false);
    assert.deepEqual(batch, before);
    assert.deepEqual(context.existingEvents, [{ id: 'evt-12' }, { id: 'evt-7' }]);
    assert.equal(prepare({ events: [event()] }, { ...context, existingEvents: [] }).events[0].id, 'evt-1');
    const lastAvailable = { ...context, existingEvents: [{ id: `evt-${Number.MAX_SAFE_INTEGER - 1}` }] };
    assert.equal(prepare({ events: [event()] }, lastAvailable).events[0].id, `evt-${Number.MAX_SAFE_INTEGER}`);
    assert.throws(() => prepare({ events: [event(), event()] }, lastAvailable), RangeError);
});

test('batch permanent IDs and local positions bind the same causes before persistence', () => {
    const batch = { events: [
        event({ causedBy: ['evt-15'] }),
        event({ causedBy: ['evt-13', 'new-1', 'evt-7'] }),
        event({ causedBy: ['evt-12'] }),
        event({ causedBy: ['evt-13', 'evt-14', 'new-2'] }),
    ] };
    const before = structuredClone(batch);
    const result = prepare(batch);
    const localReferences = { events: [
        event({ causedBy: ['new-3'] }),
        event({ causedBy: ['new-1', 'evt-7'] }),
        event({ causedBy: ['evt-12'] }),
        event({ causedBy: ['new-1', 'new-2'] }),
    ] };
    assert.deepEqual(result, prepare(localReferences));
    assert.deepEqual(result.events.map(item => item.causedBy), [['evt-15'], ['evt-13', 'evt-7'], ['evt-12'], ['evt-13', 'evt-14']]);
    assert.deepEqual(batch, before);
    assert.deepEqual(context.existingEvents, [{ id: 'evt-12' }, { id: 'evt-7' }]);
});

// Bad individual links must not lose the event or its real causes. Cost: lost
// narrative links or a second paid request for an otherwise usable batch.
test('dangling, malformed and self references are skipped individually', () => {
    for (const ref of ['evt-99', 'evt-15', 'evt-8', 'evt-13', 'evt-013', 'new-0', 'new-3', 'new-1', 'new-1.5', 'evt-7x', 7, '', null, { id: 'evt-12' }]) {
        const batch = { events: [event({ id: 'evt-99', causedBy: ['evt-7', ref, 'new-2'] }), event()] };
        const before = structuredClone(batch);
        assert.deepEqual(prepare(batch).events[0].causedBy, ['evt-7', 'evt-14']);
        assert.deepEqual(batch, before);
    }
});

test('all distinct direct causes survive binding and deduplication', () => {
    for (const refs of [
        ['evt-7', 'evt-12', 'new-2'],
        ['evt-7', 'evt-12', 'evt-14'],
        ['evt-7', 'evt-12', 'evt-14', 'new-2', 'evt-7'],
    ]) {
        const batch = { events: [event({ causedBy: refs }), event()] };
        const before = structuredClone(batch);
        assert.deepEqual(prepare(batch).events[0].causedBy, ['evt-7', 'evt-12', 'evt-14']);
        assert.deepEqual(batch, before);
    }
    const batch = { events: [event({ causedBy: ['evt-7', 'evt-12', 'new-2', 'new-3'] }), event(), event()] };
    const before = structuredClone(batch);
    assert.deepEqual(prepare(batch).events[0].causedBy, ['evt-7', 'evt-12', 'evt-14', 'evt-15']);
    assert.deepEqual(batch, before);
});

test('generated floor markers must map exactly to the supplied source, never clamped or reversed', () => {
    for (const marker of ['(#21)', '(#21-25)', '(#25-25)']) {
        const result = prepare({ events: [event({ summary: `正文 ${marker}` })] });
        const range = parseEventRange(result.events[0].summary);
        assert.equal(range.start, marker === '(#25-25)' ? 24 : 20);
        assert.equal(range.end, marker === '(#21)' ? 20 : 24);
    }
    for (const summary of ['无标注', '(#21-22)', '正文 (#0)', '正文 (#20-22)', '正文 (#21-26)',
        '正文 (#23-21)', '正文 (#999-1000)', '正文 (#21) (#22)', '正文 (#21.5-22)']) {
        assert.throws(() => prepare({ events: [event({ summary })] }), /events\[0\]\.summary/, summary);
    }
});

// A floor range with an unambiguous separator must still retrieve the same
// dialogue. Cost: wrong history attached to a memory, or a wasted retry.
test('equivalent source notation is canonicalized without changing prose', () => {
    for (const marker of ['（#21-22）', '（＃２１－２２）', '( #21 - 22 )', '(#21–22)', '(#21—22)',
        '(#21−22)', '(#21-#22)', '（ ＃２１ － ＃２２ ）', '(#21至#22)', '（＃２１ 到 ２２）', '(#21~#22)', '(#21～22)']) {
        const result = prepare({ events: [event({ summary: `正文，保留全角标点，${marker}` })] });
        assert.equal(result.events[0].summary, '正文，保留全角标点，(#21-22)');
    }
    const prose = '角色说“字幕（压得凸起）”，从房间（21）到房间(22)，等至次日';
    const result = prepare({ events: [event({ summary: `${prose} （#21）` })] });
    assert.equal(result.events[0].summary, `${prose} (#21)`);
});

test('missing source markers remain invalid because their floor cannot be inferred', () => {
    for (const summary of ['没有来源的事件', '正文（21-22）']) {
        assert.throws(() => prepare({ events: [event({ summary })] }), { code: 'source_missing', path: 'events[0].summary' });
    }
});

test('a unique explicit source is moved to the suffix without dropping narrative text', () => {
    for (const [summary, expected] of [
        ['（#21-22）两人离开。', '两人离开。 (#21-22)'],
        ['两人（#21-22）离开。', '两人离开。 (#21-22)'],
        ['两人离开（#21-22）。', '两人离开。 (#21-22)'],
        ['两人离开。 (#21、22)', '两人离开。 (#21-22)'],
    ]) {
        const batch = { events: [event({ summary })] };
        const before = structuredClone(batch);
        const result = prepare(batch);
        assert.equal(result.events[0].summary, expected);
        assert.deepEqual(parseEventRange(result.events[0].summary), { start: 20, end: 21 });
        assert.deepEqual(batch, before);
    }
});

test('malformed or multiple explicit sources cannot hide behind a valid suffix', () => {
    for (const summary of ['正文 (#abc) (#21)', '正文 (#21.5) （#22）', '正文 (#21) （#22）']) {
        assert.throws(() => prepare({ events: [event({ summary })] }), { code: 'source_ambiguous' });
    }
    assert.throws(() => prepare({ events: [event({ summary: '正文（＃２６）' })] }), { code: 'source_range' });
    assert.throws(() => prepare({ events: [event({ summary: '正文（#²¹）' })] }), { code: 'source_format' });
    assert.throws(() => prepare({ events: [event({ summary: '（#21）' })] }), { code: 'source_body_empty' });
});

test('explicit source lists become a bounded runtime envelope without changing model input or prose', () => {
    for (const marker of ['(#21、#23、#25)', '(#25, #21, #23)', '(#23，#25，#21)', '(#21、#25、#21)',
        '（＃２１，＃２３，＃２５）', '(#21、23、25)']) {
        const batch = { events: [event({ summary: `正文 ${marker}` })] };
        const before = structuredClone(batch);
        const result = prepare(batch);
        assert.equal(result.events[0].summary, '正文 (#21-25)');
        assert.deepEqual(parseEventRange(result.events[0].summary), { start: 20, end: 24 });
        assert.deepEqual(batch, before);
    }
    assert.equal(prepare({ events: [event({ summary: '正文 (#23、#23)' })] }).events[0].summary, '正文 (#23)');
});

test('source-list normalization rejects every out-of-batch member and ambiguous marker', () => {
    for (const marker of ['(#21、#26、#25)', '(#21、#0、#25)', '(#20、#25)',
        '(#21、#9007199254740992)', '(#21、#23.5)', '(#21、#-23)', '(#21、#23附近)',
        '(#21、)', '(#21-23、#25)', '(#25至#21)', '(#21到#26)', '(#21~23至25)',
        '(#21) (#23、#25)', '(#21、#23) (#25)', '(#21、#23) (#24、#25)']) {
        const batch = { events: [event(), event({ summary: `正文 ${marker}` })] };
        const before = structuredClone(batch);
        assert.throws(() => prepare(batch), /events\[1\]\.summary/, marker);
        assert.deepEqual(batch, before);
    }
    assert.throws(() => prepare({ events: [event({ summary: '(#21、#25)' })] }), { code: 'source_body_empty' });
});

// Never advance the saved range past a broken event, fact or arc. Cost: hidden
// dialogue with no usable memory. Null optional collections carry no updates.
test('events must be explicit and core updates must have records', () => {
    const empty = {
        events: [], arcUpdates: [], factUpdates: [], keywords: [], newCharacters: [], characterAliasUpdates: [],
    };
    assert.deepEqual(prepare({ events: [] }), empty);
    assert.throws(() => prepare({}), { path: 'events' });
    assert.throws(() => prepare({ events: null }), { path: 'events' });
    for (const field of Object.keys(empty)) {
        if (field !== 'events') assert.deepEqual(prepare({ events: [], [field]: null }), empty);
    }
    for (const field of ['events', 'arcUpdates', 'factUpdates']) {
        for (const value of [{}, '[]']) assert.throws(() => prepare({ events: [], [field]: value }), { path: field });
        assert.throws(() => prepare({ events: [], [field]: [null] }), { path: `${field}[0]` });
    }
    for (const summary of [undefined, '', null, {}]) {
        assert.throws(() => prepare({ events: [event(), event({ summary })] }), { path: 'events[1].summary' });
    }
});

// A single name or cause means one item. Bad hints must not invent a person,
// overwrite global labels or force a second paid request for usable events.
test('single names and causes bind like lists, malformed optional fields are ignored', () => {
    const single = { events: [
        event({ participants: ' 小红 ', causedBy: ' evt-7 ' }),
        event({ participants: '小蓝', causedBy: 'new-1' }),
    ], newCharacters: ' 小蓝 ' };
    assert.deepEqual(prepare(single), prepare({ events: [
        event({ participants: ['小红'], causedBy: ['evt-7'] }),
        event({ participants: ['小蓝'], causedBy: ['new-1'] }),
    ], newCharacters: ['小蓝'] }));
    const baseline = prepare({ events: [event()] });
    for (const invalid of [false, 7, ' ', '[]', '{}', { name: '小蓝' }]) {
        assert.deepEqual(prepare({ events: [event({ participants: invalid, causedBy: invalid })],
            newCharacters: invalid, keywords: invalid, characterAliasUpdates: invalid }), baseline);
    }
    assert.deepEqual(prepare({ events: [], newCharacters: '["小红","小蓝"]' }).newCharacters, ['小红', '小蓝']);
    assert.deepEqual(prepare({ events: [event()], keywords: { text: '钥匙', weight: '核心' } }), baseline);
});

// Optional labels must not block storage or invent identities. Cost: duplicate
// requests, unreadable event titles or a spurious participant in the archive.
test('event defaults use the prose and only valid names and roles', () => {
    const batch = { events: [
        { summary: '（#21至#22）小红归还了钥匙。', participants: [' 小红 ', null, ' ', { name: '小蓝' }], memoryRole: '纪念日', timeLabel: 2 },
        event({ title: '  ', participants: null, causedBy: null, memoryRole: ' 具体经历 ', timeLabel: {} }),
    ], newCharacters: [' 小红 ', '', false, { name: '小蓝' }] };
    const before = structuredClone(batch);
    const { events, newCharacters } = prepare(batch);
    assert.deepEqual(events[0], { id: 'evt-13', title: '小红归还了钥匙', summary: '小红归还了钥匙。 (#21-22)',
        participants: ['小红'], memoryRole: '', timeLabel: '2', causedBy: [] });
    assert.deepEqual(events[1], { ...event(), id: 'evt-14', title: events[0].title, participants: [], memoryRole: '具体经历', causedBy: [] });
    assert.deepEqual(newCharacters, ['小红']);
    assert.deepEqual(batch, before);
});

test('arc updates require the character and trajectory but omit unusable scores and moments', () => {
    const arc = { name: '小红', trajectory: '开始建立信任', progress: 70, newMoment: '归还了钥匙' };
    for (const fields of [{ trajectory: undefined }, { trajectory: '' }, { name: '' }]) {
        const batch = { events: [event()], arcUpdates: [{ ...arc, ...fields }] };
        const before = structuredClone(batch);
        assert.throws(() => prepare(batch), { code: 'invalid_summary_field', path: `arcUpdates[0].${Object.keys(fields)[0]}` });
        assert.deepEqual(batch, before);
    }
    for (const progress of [undefined, null, NaN, Infinity, -Infinity, true, [], {}, '', ' ', '%', '75%%', '75/90', 'abc75', '75abc', '0x10']) {
        const batch = { events: [], arcUpdates: [{ ...arc, progress, newMoment: {} }] };
        assert.deepEqual(prepare(batch).arcUpdates, [{ name: arc.name, trajectory: arc.trajectory }]);
    }
});

test('model arc scores accept percentages, truncate decimals and clamp before ratio storage', () => {
    const arc = { name: '小红', trajectory: '开始建立信任', newMoment: '归还了钥匙' };
    for (const [progress, expected] of [
        [0, 0], [1, 0.01], [0.75, 0], [75, 0.75], [75.99, 0.75], [100, 1], [150, 1], [-1, 0], [-0.9, 0],
        ['75', 0.75], ['75%', 0.75], [' 75.99 % ', 0.75], ['150%', 1], ['-2.8%', 0], ['.9%', 0], ['+29.9', 0.29],
        ['75％', 0.75], ['75 分', 0.75], ['75/100', 0.75], [' 75 / 100 ', 0.75],
    ]) {
        const batch = { events: [event()], arcUpdates: [{ ...arc, progress }] };
        const before = structuredClone(batch);
        assert.deepEqual(prepare(batch).arcUpdates, [{ ...arc, progress: expected }]);
        assert.deepEqual(batch, before);
    }
    // Every stored hundredth re-enters the model as the same integer, including .29/.57.
    for (let score = 0; score <= 100; score++) {
        const ratio = prepare({ events: [], arcUpdates: [{ ...arc, progress: score }] }).arcUpdates[0].progress;
        assert.equal(formatModelArcProgress(ratio), score);
    }
});

// Missing and invalid labels have different effects on a saved relationship.
// Confusing them can attach an old attitude to the opposite description.
test('only an explicit invalid relationship trend requests clearing the label', () => {
    for (const p of ['对小蓝的看法', '对小蓝的态度']) {
        const fact = { s: '小红', p, o: '愿意共同承担责任', isState: true };
        assert.deepEqual(prepare({ events: [], factUpdates: [fact] }).factUpdates, [fact]);
        for (const trend of [null, '', '  ', '亲近', '投契', '未知倾向', 0, false, {}]) {
            const batch = { events: [event()], factUpdates: [{ ...fact, trend }] };
            const before = structuredClone(batch);
            assert.deepEqual(prepare(batch).factUpdates, [{ ...fact, trend: null }]);
            assert.deepEqual(batch, before);
        }
        assert.deepEqual(prepare({ events: [], factUpdates: [{ ...fact, trend: ' 亲密 ' }] }).factUpdates, [{ ...fact, trend: '亲密' }]);
    }
    const other = { s: '小红', p: '与小蓝的关系', o: '同事', isState: true };
    assert.deepEqual(prepare({ events: [], factUpdates: [{ ...other, trend: '亲近' }] }).factUpdates, [other]);
});

test('fact, character, keyword and alias updates project only valid update data', () => {
    const alias = { to: '李玄清', from: ['道长'], evidence: '#37 道长报出本名李玄清' };
    const result = prepare({
        events: [], newCharacters: [' 李玄清 '], keywords: [{ text: '钥匙', weight: '核心' }],
        factUpdates: [
            { s: ' 小红 ', p: '当前位置', o: '家中', isState: true, id: 'untrusted' },
            { s: '小红', p: '当前状态', retracted: true },
            { s: '小红', p: '对李玄清的看法', o: '信任', isState: true, trend: '投缘' },
        ],
        characterAliasUpdates: [alias],
    });
    assert.deepEqual(result.factUpdates, [
        { s: '小红', p: '位置', o: '家中', isState: true },
        { s: '小红', p: '状态', retracted: true },
        { s: '小红', p: '对李玄清的看法', o: '信任', isState: true, trend: '投缘' },
    ]);
    assert.deepEqual(result.characterAliasUpdates, [alias]);
    assert.deepEqual(result.newCharacters, ['李玄清']);
    assert.deepEqual(result.keywords, [{ text: '钥匙', weight: '核心' }]);
    const mixed = prepare({ events: [], characterAliasUpdates: [
        null, { ...alias, from: [] }, { ...alias, evidence: ' ' }, { ...alias, evidence: {} },
        { ...alias, to: 1 }, { ...alias, from: ['', 4, {}, ' 道长 '] },
    ] });
    assert.deepEqual(mixed.characterAliasUpdates, [alias]);
    assert.deepEqual(prepare({ events: [], characterAliasUpdates: [{ ...alias, from: '道长' }] }).characterAliasUpdates, [alias]);
});

test('unknown keyword weights fall back, but a partial replacement must not erase the previous set', () => {
    const keywords = [{ text: '钥匙', weight: ' 核心 ' }, { text: '承诺', weight: '中等' }, { text: '信任' }];
    assert.deepEqual(prepare({ events: [], keywords }).keywords, [
        { text: '钥匙', weight: '核心' }, { text: '承诺', weight: '一般' }, { text: '信任', weight: '一般' },
    ]);
    for (const broken of [null, { text: ' ' }, { text: {} }]) {
        assert.deepEqual(prepare({ events: [], keywords: [...keywords, broken] }).keywords, []);
    }
});

// Existing classifications belong to the saved fact. Guessing a new one can
// evict durable facts, and treating text as a deletion can erase a record.
test('only explicit classifications create facts and only a boolean true withdraws one', () => {
    const fact = { s: '小红', p: '位置', o: '家' };
    for (const [input, expected] of [['false', false], ['true', true], [true, true], [false, false]]) {
        assert.deepEqual(prepare({ events: [], factUpdates: [{ ...fact, isState: input }] }).factUpdates,
            [{ ...fact, isState: expected }]);
    }
    const saved = { ...context, existingFacts: [{ ...fact, id: 'f-1', _isState: true }] };
    for (const isState of [undefined, null, 1, 'unknown', {}]) {
        const batch = { events: [], factUpdates: [{ ...fact, isState }] };
        assert.throws(() => prepare(batch), { path: 'factUpdates[0].isState' });
        assert.deepEqual(prepare(batch, saved).factUpdates, [{ ...fact, id: 'f-1' }]);
    }
    for (const fields of [{ s: {} }, { p: '' }, { o: undefined }, { o: ' ' },
        { retracted: 'true' }, { retracted: 'false' }, { retracted: 1 }, { retracted: null }]) {
        const batch = { events: [event()], factUpdates: [{ ...fact, isState: true, ...fields }] };
        assert.throws(() => prepare(batch, saved), { path: `factUpdates[0].${Object.keys(fields)[0]}` });
    }
    const withdrawal = { s: fact.s, p: fact.p, retracted: true };
    assert.deepEqual(prepare({ events: [], factUpdates: [withdrawal] }, saved).factUpdates, [{ ...withdrawal, id: 'f-1' }]);
});
