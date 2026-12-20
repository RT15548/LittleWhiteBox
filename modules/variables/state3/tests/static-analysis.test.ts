import test from 'node:test';
import assert from 'node:assert/strict';
import { readBundle } from '../offline/files.js';
import { compileDefinition } from '../definition/compile.js';
import { inspectDefinition } from '../definition/inspection.js';
import { operators } from '../definition/format.js';
import { trySettlement } from '../engine/settle.js';
import { checkRules, verify } from '../verification/runner.js';
import type { Bundle, Expression, Json, JsonObject } from '../types.js';

const lit = (literal: Json): Expression => ({ literal });
const op = (op: string, ...args: Expression[]): Expression => ({ op, args });
const obj = (properties: Record<string, unknown>, required = Object.keys(properties)) =>
    ({ type: 'object', additionalProperties: false, properties, required });
const integer = { type: 'integer' };
const hp = { get: ['health'] }, amount = { param: ['amount'] };
const write = (key: string, value: Expression) => ({ path: [key], value });
function card(value: Expression): Bundle {
    return { functions: {}, definition: {
        format: 1, name: 'check', updates: ['after'], schema: obj({ health: integer, out: integer }),
        initial: { health: 20, out: 0 }, views: {}, access: [], functions: {}, rules: [], constraints: [],
        actions: [{ id: 'change', title: 'change', description: 'change', parameters: obj({}), conversions: [],
            requires: lit(true), effects: [write('health', value)] }],
    } };
}
const issues = (b: Bundle) => inspectDefinition(b).warnings;
const input = (params: JsonObject = {}) => [{ action: 'change', params }];
const run = (b: Bundle, params?: JsonObject) => trySettlement(compileDefinition(b), input(params), { stage: 'after' });

// 21A-1: a legal entrance must stay quiet; omitting the conditional seed must
// identify its first consumer without prompting the author to change eligibility.
test('admission, member transfer and the first cap retain the same successful conditions', async t => {
    const original = await readBundle('modules/variables/state3/skill/references/examples/party');
    const member = { param: ['member'] }, amulet = { param: ['member', 'amulet'] };
    const exact = op('eq', { param: ['member', 'health'] }, lit(60));
    const equip = op('if', amulet, lit({ amulet: true, health: 100 }), member);
    const trial = async (compiled: ReturnType<typeof compileDefinition>, on: boolean, health?: number) => {
        const data = { amulet: on, ...(health === undefined ? {} : { health }) };
        const result = await trySettlement(compiled, [{ action: 'join', params: { id: 'B', member: data } }], { stage: 'after' });
        if (!result.ok) {return result.diagnostics[0].code;}
        return ((result.state as JsonObject).party as Record<string, JsonObject>).B.health;
    };
    const base = compileDefinition(original);
    assert.equal(await trial(base, false), 60);
    assert.equal(await trial(base, false, 0), 0);
    for (const condition of [op('or', amulet, exact), op('if', amulet, lit(true), exact)]) {
        const b = structuredClone(original), a = b.definition.actions[0];
        delete b.definition.locals!.life.init;
        a.requires = condition;
        for (const version of ['correct', 'omitted', 'repaired']) {
            await t.test(condition.op + '/' + version, async () => {
                const omitted = version === 'omitted';
                a.effects[0].value = omitted ? member : equip;
                const { compiled, warnings } = inspectDefinition(b);
                for (const health of [undefined, 0, 35, 60]) {
                    assert.equal(await trial(compiled, false, health), health === 60 ? 60 : 'action-precondition');
                    assert.equal(await trial(compiled, true, health), omitted ? health ?? 'expression-type' : 100);
                }
                if (!omitted) {assert.deepEqual(warnings, []); return;}
                assert.equal(warnings.length, 1);
                const [issue] = warnings;
                assert.deepEqual([issue.action, issue.binding, issue.rule, issue.phase, issue.operator, issue.operand, issue.finding],
                    ['join', ['party', { scope: 'team' }], 'cap', undefined, 'min', 0, 'risk']);
                assert.deepEqual(issue.conditions, [{ origin: ['actions', '0', 'requires', 'args', '0'], truth: true }]);
                const cause = issue.evidence![0];
                assert.deepEqual(cause.parameter, ['member', 'health']);
                assert.ok(cause.types.includes('missing'));
                assert.deepEqual(cause.sources, [['actions', '0', 'effects', '0', 'value']]);
            });
        }
        // A fallback to unknown would also silence the repaired card. The
        // transferred health must still be exactly 60 on the unprotected arm.
        b.definition.initial.party = {};
        const cap = b.definition.locals!.life.rules![2], originalCap = cap.value;
        for (const n of [59, 60]) {
            cap.value = op('if', op('and', { during: 'join' }, op('not', { get: ['amulet'] })),
                op('divide', lit(60), op('subtract', hp, lit(n))), originalCap);
            const { compiled, warnings } = inspectDefinition(b);
            assert.equal(await trial(compiled, true), 100);
            assert.equal(await trial(compiled, false, 60), n === 59 ? 60 : 'division-zero');
            assert.deepEqual(warnings.map(i => [i.rule, i.code, i.conditions]), n === 59 ? [] : [['cap', 'division-zero', [
                { origin: ['actions', '0', 'requires', 'args', '0'], truth: false },
                { origin: ['actions', '0', 'requires', 'args', condition.op === 'or' ? '1' : '2'], truth: true },
            ]]]);
        }
    }
});

// 21A-2: reporting the rejected arm as an action error makes the author
// change a valid effect. Replacing the flag must expose that same error.
test('validation admits whole conversion routes and a later overwrite breaks only its own guard', async () => {
    const flag = { param: ['flag'] }, mode = { param: ['mode'] };
    const bad = op('add', lit(1), lit(true));
    const b = card(op('if', op('eq', flag, lit(false)), bad, lit(1))), a = b.definition.actions[0];
    a.parameters = obj({ flag: { type: 'boolean' }, mode: { enum: ['play', 'pause'] } });
    for (const overwrite of [false, true]) {
        a.conversions = [write('mode', op('if', flag, lit('play'), lit('rest')))];
        if (overwrite) {a.conversions.push(write('flag', lit(false)));}
        const { warnings } = inspectDefinition(b);
        assert.deepEqual(warnings.map(i => [i.code, i.finding, i.origin.slice(2)]), [
            ['assignment-constraint', 'risk', ['conversions', '0', 'value']],
            ...(overwrite ? [['operand-types', 'error', ['effects', '0', 'value', 'args', '1']]] : []),
        ]);
        assert.deepEqual(warnings[0].conditions, [{ origin: ['actions', '0', 'conversions', '0', 'value', 'args', '0'], truth: false }]);
        assert.equal(warnings[0].constraint?.actual, 'rest');
        for (const value of [true, false]) {
            const trial = await run(b, { flag: value });
            assert.deepEqual(trial.ok ? trial.state : trial.diagnostics[0].code, !value ? 'action-parameters' :
                overwrite ? 'expression-type' : { health: 1, out: 0 });
        }
    }
    a.effects = [write('out', op('if', op('eq', mode, lit('rest')), bad, lit(1)))];
    a.conversions = [write('mode', lit('rest')), write('mode', lit('play'))];
    assert.deepEqual(issues(b), []);
    assert.ok((await run(b, { flag: true })).ok);
    a.conversions.push(write('mdoe', lit('pause')));
    assert.deepEqual(issues(b).map(i => [i.finding, i.constraint?.keyword, i.path]), [['error', 'additionalProperties', ['mdoe']]]);
    assert.equal((await run(b, { flag: true })).diagnostics[0].code, 'action-parameters');
});

// Validation must filter copies together, even inside an object. Otherwise
// a rule using the source and a rule using the result disagree.
test('a copied value and its source agree until a later conversion replaces one of them', async () => {
    const source = { param: ['source'] }, copy = { param: ['record', 'mode'] };
    const bad = op('add', lit(1), lit(true));
    const b = card(hp), a = b.definition.actions[0];
    a.parameters = obj({ source: { enum: ['play', 'rest'] }, record: obj({ mode: { const: 'play' } }) });
    a.conversions = [write('record', lit({})), { path: ['record', 'mode'], value: source }];
    for (const ref of [source, copy]) {
        a.effects = [write('health', op('if', op('eq', ref, lit('rest')), bad, lit(1)))];
        assert.deepEqual(issues(b).map(i => [i.finding, i.origin, i.path]),
            [['risk', ['actions', '0', 'conversions', '1', 'value'], ['record', 'mode']]]);
        assert.ok((await run(b, { source: 'play' })).ok);
        assert.equal((await run(b, { source: 'rest' })).diagnostics[0].code, 'action-parameters');
    }
    a.conversions.push(write('source', lit('rest')));
    a.effects = [write('health', op('if', op('eq', source, copy), lit(1), bad))];
    assert.deepEqual(issues(b).map(i => i.code), ['operand-types']);
    assert.equal((await run(b, { source: 'play' })).diagnostics[0].code, 'expression-type');
});

// An opaque input must not erase a known later write, and a legal omission
// must not become a spelling error or a fabricated number.
test('a converted object exposes only supplied or validated children', async () => {
    const mode = { param: ['record', 'mode'] }, n = { param: ['record', 'n'] };
    const bad = op('add', lit(1), lit(false));
    const b = card(op('if', op('eq', mode, lit('pause')), bad, lit(1))), a = b.definition.actions[0];
    a.parameters = obj({ record: obj({ mode: { enum: ['play', 'pause'] }, n: integer }, ['mode']) });
    b.functions.load = '() => ({})';
    b.definition.functions.load = { description: 'load', reads: [] };
    for (const value of ['play', 'pause', 'rest']) {
        a.conversions = [write('record', { call: 'load', args: [] }), { path: ['record', 'mode'], value: lit(value) }];
        assert.deepEqual(issues(b).map(i => [i.code, i.origin[2]]), value === 'play' ? [] :
            value === 'pause' ? [['operand-types', 'effects']] : [['assignment-constraint', 'conversions']]);
        const trial = await run(b);
        assert.equal(trial.ok ? 'ok' : trial.diagnostics[0].code, value === 'play' ? 'ok' :
            value === 'pause' ? 'expression-type' : 'action-parameters');
    }
    a.conversions = [write('record', lit({ mode: 'play' }))];
    const plus = op('add', n, lit(1));
    a.effects = [write('health', op('if', n, plus, lit(1)))];
    assert.deepEqual(issues(b), []);
    assert.ok((await run(b)).ok);
    a.effects = [write('health', plus)];
    assert.deepEqual(issues(b).map(i => [i.code, i.finding]), [['operand-types', 'error']]);
    assert.equal((await run(b)).diagnostics[0].code, 'expression-type');
});

// Nested eager consumers and short circuits must keep the branch which
// produced each operand. Otherwise a skipped division looks executable.
test('nested operands retain successful paths and a zero guard only protects later reads', async () => {
    const flag = { param: ['flag'] }, bad = op('add', lit(1), lit(false));
    const b = card(op('if', flag, lit(1), bad)), a = b.definition.actions[0];
    a.parameters = obj({ flag: { type: 'boolean' }, amount: { enum: [0, 1] } });
    a.requires = op('eq', op('add', op('if', flag, lit(1), lit(0)), lit(3)), lit(4));
    assert.deepEqual(issues(b), []);
    assert.ok((await run(b, { flag: true, amount: 0 })).ok);
    assert.equal((await run(b, { flag: false, amount: 0 })).diagnostics[0].code, 'action-precondition');
    const positive = op('gt', op('divide', lit(1), amount), lit(0));
    a.effects = [write('health', lit(1))];
    for (const guardFirst of [true, false]) {
        a.requires = guardFirst ? op('and', amount, positive) : op('and', positive, amount);
        assert.deepEqual(issues(b).map(i => [i.code, i.finding]), guardFirst ? [] : [['division-zero', 'risk']]);
        assert.equal((await run(b, { flag: false, amount: 0 })).diagnostics[0].code,
            guardFirst ? 'action-precondition' : 'division-zero');
        assert.ok((await run(b, { flag: false, amount: 1 })).ok);
    }
});

// 21A-3: a repaired length must be known, not just forgotten. Mistaking
// an overwrite for an append hides a division failure or blames a valid card.
test('both length reads and parent copies follow the current array and its writer', async () => {
    const b = card(hp), d = b.definition, a = d.actions[0];
    const list = { type: 'array', items: integer, minItems: 1, maxItems: 1 };
    d.schema = obj({ health: integer, out: integer, slot: list, copy: list });
    d.initial.slot = [5]; d.initial.copy = [5];
    const slot = { get: ['slot'] };
    for (const overwrite of [false, true]) {
        a.effects = [write('slot', lit(overwrite ? [2] : []))];
        const repair = { id: 'repair', description: 'repair', timing: 'action' as const, when: { during: 'change' },
            effects: [{ path: ['slot', '0'], value: lit(9) }] };
        for (const len of [{ get: ['slot', 'length'] }, op('length', slot)]) {
            for (const offset of [0, 1]) {
                const use = { id: 'use', description: 'use', timing: 'action' as const, when: { during: 'change' },
                    effects: [write('copy', slot), write('out', op('divide', lit(10), op('subtract', len, lit(offset))))] };
                d.triggers = [repair, use];
                const result = await run(b);
                if (!offset) {
                    assert.deepEqual(issues(b), []);
                    assert.deepEqual(result.ok && result.state, { health: 20, out: 10, slot: [9], copy: [9] });
                } else {
                    assert.equal(result.diagnostics[0].code, 'division-zero');
                    assert.deepEqual(issues(b).map(i => [i.code, i.rule, i.evidence?.[0].sources]), [['division-zero', 'use', [
                        [overwrite ? 'actions' : 'triggers', '0', 'effects', '0', 'value'],
                    ]]]);
                }
            }
        }
    }
});

// A calculation declared before its appending dependency must see the
// resulting length through either spelling, or a failed opening goes unseen.
test('computed array appends feed both length projections in dependency order', async () => {
    const b = card(hp), d = b.definition;
    d.actions = [];
    d.initial.slot = [];
    d.schema = obj({ health: integer, out: integer, slot: { type: 'array', maxItems: 1, items: integer } });
    for (const size of [{ get: ['slot', 'length'] }, op('length', { get: ['slot'] })]) {
        for (const offset of [0, 1]) {
            const ratio = op('divide', lit(10), op('subtract', size, lit(offset)));
            d.rules = [
                { id: 'read', description: 'read', kind: 'derive', path: ['out'], value: ratio },
                { id: 'item', description: 'item', kind: 'derive', path: ['slot', '0'], value: lit(9) },
            ];
            const result = await trySettlement(compileDefinition(b), [], { stage: 'after' });
            assert.deepEqual(result.ok ? result.state : result.diagnostics[0].code,
                offset ? 'division-zero' : { health: 20, out: 10, slot: [9] });
            assert.deepEqual(issues(b).map(i => [i.code, i.rule]), offset ? [['division-zero', 'read']] : []);
        }
    }
});

// A sibling append cannot authorize a gap. Reject the group before it can
// supply a fabricated element to the next group, in either order.
test('write positions are checked on the shared input to a group', async () => {
    const b = card(hp), d = b.definition;
    d.initial.slot = []; d.schema = obj({ health: integer, out: integer, slot: { type: 'array', items: integer } });
    d.actions[0].effects = [write('slot', lit([]))];
    for (const keys of [['0', '1'], ['1', '0']]) {
        d.triggers = [{ id: 'append', timing: 'action', description: 'append', when: { during: 'change' },
            effects: keys.map(key => ({ path: ['slot', key], value: lit(0) })) },
        { id: 'use', timing: 'action', description: 'use', when: { during: 'change' },
            effects: [write('out', op('divide', lit(1), { get: ['slot', '1'] }))] }];
        assert.equal((await run(b)).diagnostics[0].code, 'array-index');
        assert.deepEqual(issues(b).map(i => [i.code, i.path]), [['array-index', ['slot', '1']]]);
    }
});

// Deleting the first member must shift the survivor, not initialize it
// again. A dynamic before read uses the new selector on the old snapshot.
test('a splice moves the member and preserves the separate before snapshot', async () => {
    const b = card(hp), d = b.definition, a = d.actions[0];
    d.initial.team = [{ n: 3 }, { n: 7 }]; d.initial.pick = 1;
    d.schema = obj({ health: integer, out: integer, pick: integer, team: { type: 'array', items: obj({ n: integer }) } });
    d.scopes = { people: { items: ['team'], use: { init: [write('n', lit(9))] } } };
    a.parameters = obj({ who: { target: ['people'], enum: [0] } });
    const length = op('length', { get: ['team'] });
    a.requires = op('and', op('eq', length, lit(2)), op('eq', { get: ['team', '1', 'n'] }, lit(7)),
        op('eq', { before: ['team', '0', 'n'] }, lit(3)));
    a.effects = [{ remove: { of: 'who' } }, write('pick', lit(0))];
    const selected = { of: { in: 'people', key: { get: ['pick'] } }, path: ['n'] };
    for (const [read, actual] of [[length, 1], [{ get: selected }, 7], [{ before: selected }, 3]] as const) {
        for (const offset of [0, 1]) {
            const divisor = op('subtract', read, lit(actual - offset));
            d.triggers = [{ id: 'check', timing: 'action', description: 'check', when: { during: 'change' },
                effects: [write('out', op('divide', lit(1), divisor))] }];
            const result = await run(b, { who: 0 });
            assert.deepEqual(result.ok ? result.state : result.diagnostics[0].code, offset ?
                { health: 20, out: 1, pick: 0, team: [{ n: 7 }] } : 'division-zero');
            assert.deepEqual(issues(b).map(i => [i.code, i.rule]), offset ? [] : [['division-zero', 'check']], JSON.stringify(read));
        }
    }
});

// Even an unread tuple entry must move. Looking up the declaration at the
// new index instead hides a failure that precedes the final length check.
test('splicing a tuple moves its lazy projection as well as its length', async () => {
    const b = card(hp), d = b.definition, a = d.actions[0];
    d.initial.team = [{ n: 3 }, { n: 7 }];
    d.schema = obj({ health: integer, out: integer, team: { type: 'array', minItems: 2, maxItems: 2,
        items: [obj({ n: { enum: [3, 7] } }), obj({ n: { const: 7 } })] } });
    d.scopes = { people: { items: ['team'], use: {} } };
    a.parameters = obj({ who: { target: ['people'], enum: [0] } });
    a.effects = [{ remove: { of: 'who' } }];
    for (const offset of [6, 7]) {
        const divisor = op('subtract', { get: ['team', '0', 'n'] }, lit(offset));
        d.triggers = [{ id: 'read', timing: 'action', description: 'read', when: { during: 'change' },
            effects: [write('out', op('divide', lit(1), divisor))] }];
        const trial = await run(b, { who: 0 });
        assert.equal(trial.diagnostics[0].code, offset === 7 ? 'division-zero' : 'state-schema');
        assert.deepEqual(issues(b).map(i => i.code), [
            ...offset === 7 ? ['division-zero'] : [], 'assignment-constraint',
        ]);
    }
});

// A root reader must depend on the same initialized and capped member as
// the local reader. Re-using a key after removal must not resurrect its 0.
test('a root calculation sees the new owner of a reused key after initialization and correction', async () => {
    const b = card(hp), d = b.definition, join = d.actions[0];
    d.initial.team = { B: { n: 0, cap: 6 } };
    d.schema = obj({ health: integer, out: integer, team: { type: 'object', additionalProperties: obj({ n: integer, cap: integer }) } });
    d.scopes = { people: { each: ['team'], use: { init: [write('n', { get: ['cap'] })], rules: [
        { id: 'cap', description: 'cap', kind: 'derive', path: ['cap'], value: lit(6) },
        { id: 'limit', description: 'limit', kind: 'correct', path: ['n'], value: op('min', { get: ['n'] }, { get: ['cap'] }) },
    ] } } };
    d.actions.push({ ...join, id: 'leave', parameters: obj({ who: { target: ['people'] } }), effects: [{ remove: { of: 'who' } }] });
    const member = { get: ['team', 'B', 'n'] };
    for (const n of [undefined, 9, 0]) {
        join.effects = [{ create: { in: 'people', key: lit('B') }, value: lit(n === undefined ? {} : { n }) }];
        for (const offset of [0, 6]) {
            const ratio = op('divide', lit(6), op('subtract', member, lit(offset)));
            d.rules = [{ id: 'ratio', description: 'ratio', kind: 'derive', path: ['out'],
                value: op('if', { during: 'change' }, ratio, lit(0)) }];
            const fail = (n === 0 ? 0 : 6) === offset;
            const trial = await trySettlement(compileDefinition(b),
                [{ action: 'leave', params: { who: 'B' } }, ...input()], { stage: 'after' });
            assert.deepEqual(trial.ok ? trial.state : trial.diagnostics[0].code, fail ? 'division-zero' :
                { health: 20, out: 0, team: { B: { n: n === 0 ? 0 : 6, cap: 6 } } });
            assert.deepEqual(issues(b).map(i => [i.code, i.rule]), fail ? [['division-zero', 'ratio']] : []);
        }
    }
});

// S04: a sibling creation must never supply an invalid or absent seed for another member.
test('each new member has its own initialization, correction and source in either order', async () => {
    const example = await readBundle('modules/variables/state3/skill/references/examples/party');
    for (const mode of ['valid', 'boolean', 'missing']) {
        const b = structuredClone(example), a = b.definition.actions[0];
        a.parameters = obj({});
        if (mode === 'missing') {delete b.definition.locals!.life.init;}
        const create = (id: string, member: Json) => ({ create: { in: 'team', key: lit(id) }, value: lit(member) });
        const bad = create('B', mode === 'boolean' ? { amulet: false, health: false } : { amulet: false });
        const other = create('C', { amulet: true, health: 25 });
        for (const effects of [[bad, other], [other, bad]]) {
            a.effects = effects;
            const result = await trySettlement(compileDefinition(b), [{ action: a.id, params: {} }], { stage: 'after' });
            if (mode === 'valid') {
                assert.ok(result.ok);
                const { B, C } = (result.state as JsonObject).party as Record<string, JsonObject>;
                assert.deepEqual([B.health, C.health], [60, 25]);
                assert.deepEqual(issues(b), []);
            } else {
                assert.deepEqual(result.diagnostics[0].member, ['party', 'B']);
                assert.deepEqual(issues(b).map(i => [i.rule, i.binding, i.evidence?.[0].sources]),
                    [['cap', ['party', 'B'], [['actions', '0', 'effects', String(effects.indexOf(bad)), 'value']]]]);
            }
        }
    }
});

// S04: every action consumer reads the stabilized state, never an arbitrary opening value.
test('pre-action facts reach conversions, conditions and effects before the action window', async () => {
    for (const at of ['conversions', 'requires', 'effects']) {
        for (const factor of [0, 2]) {
            const b = card(lit(1)), d = b.definition, a = d.actions[0], multiplier = { get: ['out'] };
            d.initial.out = 2 - factor;
            d.rules = [{ id: 'scale', kind: 'derive', description: 'scale', path: ['out'],
                value: op('if', { during: 'change' }, lit(2 - factor), lit(factor)) }];
            const value = factor === 0 ? op('divide', lit(10), multiplier)
                : op('if', op('eq', multiplier, lit(0)), op('add', lit(1), lit(true)), lit(10));
            if (at === 'conversions') {a.parameters = obj({ amount: integer }); a.conversions = [write('amount', value)];}
            if (at === 'requires') {a.requires = op('eq', value, lit(10));}
            if (at === 'effects') {a.effects = [write('health', value)];}
            assert.deepEqual(issues(b).map(i => [i.code, i.origin[2]]), factor ? [] : [['division-zero', at]]);
            const result = await run(b);
            if (factor) {assert.ok(result.ok);} else {assert.equal(result.diagnostics[0].code, 'division-zero');}
        }
    }
});

// S02: a draft author leaving the function name empty must not break an unrelated verification.
test('an empty function name has a definition location and leaves the idle route runnable', async () => {
    const b = card({ call: '', args: [] });
    const result = await checkRules(b);
    assert.deepEqual(result.warnings?.map(i => [i.code, i.origin]), [
        ['function-missing', ['actions', '0', 'effects', '0', 'value', 'call']],
    ]);
    const report = await verify(b, { cases: [{ name: 'idle', steps: [{ stage: 'after', input: [],
        expect: { success: [op('eq', hp, lit(20))] } }] }] });
    assert.equal(report.status, 'pass');
    assert.deepEqual(report.warnings, result.warnings);
});

// S03: the same precondition protects direct reads, a transferred object and action-local
// calculations. Dropping it must expose the previously unreachable failure in each case.
test('preconditions survive whole-object transfers and action-window computations', async () => {
    const enabled = { param: ['enabled'] };
    const b = card(op('if', enabled, lit(7), op('add', lit(1), lit(true))));
    const d = b.definition, a = d.actions[0];
    a.parameters = obj({ enabled: { type: 'boolean' } });
    for (const guard of [enabled, op('eq', enabled, lit(true))]) {
        a.requires = guard;
        assert.deepEqual(issues(b), []);
        assert.ok((await run(b, { enabled: true })).ok);
        assert.ok(!(await run(b, { enabled: false })).ok);
    }
    a.requires = lit(true);
    assert.deepEqual(issues(b).map(i => i.code), ['operand-types']);
    const member = { param: ['member'] };
    d.initial.hero = { health: 10 };
    d.schema = obj({ health: integer, out: integer, hero: obj({ health: integer }) });
    a.parameters = obj({ member: obj({ health: integer }, []) });
    a.effects = [write('hero', member)];
    assert.deepEqual(issues(b).map(i => [i.finding, i.path]), [['risk', ['hero', 'health']]]);
    assert.equal((await run(b, { member: {} })).diagnostics[0].code, 'state-schema');
    a.requires = op('eq', { param: ['member', 'health'] }, lit(20));
    assert.deepEqual(issues(b), []);
    assert.ok((await run(b, { member: { health: 20 } })).ok);
    a.parameters = obj({ amount: integer }, []);
    a.effects = [write('health', lit(7))];
    d.rules = [{ id: 'scale', kind: 'derive', path: ['out'], description: 'scale',
        value: op('if', { during: 'change' }, op('add', amount, lit(1)), lit(0)) }];
    a.requires = op('eq', amount, lit(1));
    assert.deepEqual(issues(b), []);
    assert.ok((await run(b, { amount: 1 })).ok);
    a.requires = lit(true);
    assert.deepEqual(issues(b).map(i => [i.finding, i.rule]), [['risk', 'scale']]);
    assert.ok(!(await run(b)).ok);
});

// S01/S03: an optional parent must neither hide a typo that awards points nor make a guarded read unsafe.
test('presence guards protect only the bound parent; a closed child still rejects typos', async () => {
    const member = { param: ['member'] }, health = { param: ['member', 'health'] };
    const b = card(hp), a = b.definition.actions[0];
    for (const required of [['member'], []]) {
        a.parameters = obj({ member: obj({ health: integer }) }, required);
        for (const key of ['health', 'heath']) {
            const read = { param: ['member', key] };
            a.effects = [write('out', op('if', op('and', member, op('ne', read, lit(40))), lit(10), lit(0)))];
            const result = await run(b, { member: { health: 40 } });
            assert.equal(result.ok && (result.state as JsonObject).out, key === 'health' ? 0 : 10);
            assert.deepEqual(issues(b).map(i => [i.code, i.path]), key === 'health' ? [] : [['unresolved-field', read.param]]);
        }
    }
    a.effects = [write('out', op('if', member, op('add', health, lit(1)), lit(0)))];
    assert.deepEqual(issues(b), []);
    assert.ok((await run(b)).ok);
    a.parameters = obj({ member: obj({ health: integer }, []) }, []);
    assert.deepEqual(issues(b).map(i => i.finding), ['risk']);
    assert.equal((await run(b, { member: {} })).diagnostics[0].code, 'expression-type');
});

// S01: recursive node pairs must terminate without skipping the rest of the structure or blocking verification.
test('nullable recursive assignments terminate and keep independent leaf conflicts', async () => {
    const b = card(hp), d = b.definition, a = d.actions[0];
    const tree = { $ref: '#/$defs/node' };
    const defs = (value: unknown) => ({ node: obj({ next: { anyOf: [tree, { type: 'null' }] }, value }) });
    d.initial.tree = { value: 1, next: null };
    d.schema = { ...obj({ health: integer, out: integer, tree }), $defs: defs(integer) };
    a.parameters = { ...obj({ node: tree }), $defs: defs(integer) };
    a.effects = [write('tree', { param: ['node'] })];
    const params = { node: { value: 2, next: { value: 3, next: null } } };
    const report = await verify(b, { cases: [{ name: 'node', steps: [{ stage: 'after', input: input(params),
        expect: { success: [op('eq', { get: ['tree'] }, lit(params.node))] } }] }] });
    assert.equal(report.status, 'pass');
    assert.deepEqual(report.warnings, []);
    a.parameters = { ...obj({ node: tree }), $defs: defs({ type: 'string' }) };
    assert.deepEqual(issues(b).map(i => [i.finding, i.path]), [['conflict', ['tree', 'value']]]);
});

// S01/S03: a discriminant must constrain its own siblings on both reads and writes.
test('tagged alternatives retain their fields independently of candidate order', async () => {
    const b = card(hp), d = b.definition, a = d.actions[0];
    const branches = [obj({ kind: { const: 'number' }, value: integer }), obj({ kind: { const: 'text' }, value: { type: 'string' } })];
    const good = { kind: 'number', value: 4 };
    d.initial.payload = good;
    for (const oneOf of [branches, [...branches].reverse()]) {
        d.schema = obj({ health: integer, out: integer, payload: { oneOf } });
        a.parameters = obj({ payload: { oneOf } });
        const numeric = op('eq', { param: ['payload', 'kind'] }, lit('number'));
        a.effects = [write('out', op('if', numeric, op('add', { param: ['payload', 'value'] }, lit(1)), lit(0))),
            write('payload', { param: ['payload'] })];
        assert.deepEqual(issues(b), []);
        for (const payload of [good, { kind: 'text', value: 'ok' }]) {assert.ok((await run(b, { payload })).ok);}
        a.effects = [write('payload', lit({ ...good, value: 'bad' }))];
        assert.deepEqual(issues(b).map(i => [i.finding, i.path]), [['conflict', ['payload', 'value']]]);
        assert.equal((await run(b, { payload: good })).diagnostics[0].code, 'state-schema');
    }
});

// S04: unrelated bindings cannot repair each other. Same-address siblings are rejected by the real engine.
test('swapping two member effects cannot hide a conflict or change the blamed binding', async () => {
    const b = card(hp), d = b.definition, a = d.actions[0];
    d.initial.party = { A: { health: 20 }, B: { health: 30 } };
    d.schema = obj({ health: integer, out: integer, party: { type: 'object', additionalProperties: obj({ health: integer }) } });
    d.scopes = { member: { each: ['party'] } };
    a.parameters = obj({ from: { target: ['member'] }, to: { target: ['member'] } });
    const edit = (of: string, value: Json) => ({ path: { of, path: ['health'] }, value: lit(value) });
    for (const first of [20, '20']) {
        const edits = [edit('from', first), edit('to', 30)];
        for (const effects of [edits, [...edits].reverse()]) {
            a.effects = effects;
            const result = await run(b, { from: 'A', to: 'B' });
            assert.equal(result.ok, first === 20);
            assert.equal((await run(b, { from: 'A', to: 'A' })).diagnostics[0].code, 'effect-conflict');
            assert.deepEqual(issues(b).map(i => [i.finding, i.origin[3]]),
                first === 20 ? [] : [['conflict', String(effects.indexOf(edits[0]))]]);
        }
    }
});

// S01/S05: dictionary entries and sibling leaves of a single write can fail independently.
test('whole-object checks preserve dynamic keys and deduplicate only the consumed leaf', async () => {
    const b = card(hp), d = b.definition, a = d.actions[0];
    d.initial.stock = { potion: 3 }; d.initial.hero = { hp: 20, mp: 5 };
    d.schema = obj({ health: integer, out: integer, stock: { type: 'object', additionalProperties: integer },
        hero: obj({ hp: integer, mp: integer }) });
    a.effects = [write('stock', lit({ potion: '7' }))];
    assert.deepEqual(issues(b).map(i => [i.finding, i.path]), [['conflict', ['stock', 'potion']]]);
    assert.equal((await run(b)).diagnostics[0].code, 'state-schema');
    a.effects = [write('stock', lit({ potion: 7 }))];
    assert.deepEqual(issues(b), []);
    d.triggers = [{ id: 'use', description: 'use', timing: 'action', when: { during: 'change' },
        effects: [write('out', op('add', { get: ['hero', 'hp'] }, lit(1)))] }];
    for (const hp of ['7', 7]) {
        a.effects = [write('hero', lit({ hp, mp: '5' }))];
        assert.deepEqual(issues(b).map(i => [i.code, i.path]), [
            ...typeof hp === 'string' ? [['operand-types', undefined]] : [], ['assignment-type', ['hero', 'mp']],
        ]);
        assert.equal((await run(b)).diagnostics[0].code, typeof hp === 'string' ? 'expression-type' : 'state-schema');
    }
});

// S02: an eager dead branch or a changed operator contract would invalidate working cards.
test('all operators retain truthiness, structural equality, direct lengths and numeric contracts', async () => {
    const invalid = op('add', lit(1), lit(true));
    const cases: [Expression, number | boolean][] = [
        [op('add', hp, lit(1)), 21], [op('subtract', hp, lit(3)), 17],
        [op('multiply', hp, lit(2)), 40], [op('divide', hp, lit(4)), 5],
        [op('min', hp, lit(3)), 3], [op('max', hp, lit(3)), 20],
        [op('eq', lit('40'), lit(40)), false], [op('ne', lit('40'), lit(40)), true],
        [op('lt', hp, lit(20)), false], [op('lte', hp, lit(20)), true],
        [op('gt', hp, lit(19)), true], [op('gte', hp, lit(21)), false],
        [op('and', lit(1), lit(2)), true], [op('and', lit(false), invalid), false],
        [op('or', lit('yes'), invalid), true], [op('not', lit(0)), true],
        [op('if', lit(1), lit(9), invalid), 9],
        [op('length', {get:['items']}), 2], [op('length', {before:['items']}), 2],
        [{get:['items','length']}, 2], [op('includes', lit('A7'), lit(7)), true],
        [op('includes', lit([{id:1}]), lit({id:1})), true],
    ];
    assert.deepEqual(new Set(cases.flatMap(([e]) => e.op ?? [])), new Set(operators));
    const b = card(hp), d = b.definition;
    d.initial.items = [1,2];
    d.schema = obj({health:integer, out:integer, items:{type:'array',items:integer}});
    d.actions[0].effects = [write('out',op('if',op('and',...cases.map(([e, expected]) =>
        op('eq', e, lit(expected)))),lit(1),lit(0)))];
    assert.deepEqual(issues(b), []);
    const result = await run(b);
    assert.equal(result.ok && (result.state as JsonObject).out, 1);
    d.actions[0].requires = lit(1);
    d.actions[0].effects = [write('out', invalid)];
    assert.deepEqual(issues(b), []);
    assert.equal((await run(b)).ok, false);
});

// S03: only a reachable binding can justify changing a shared rule.
test('a target tag narrows its own read and write without mixing sibling targets', async () => {
    const who = {of:'who', path:['points']}, tag = {param:['who','scope']};
    const b = card(op('add', {get:who}, lit(1))), d = b.definition, a = d.actions[0];
    d.initial.left = {points:2}; d.initial.right = {points:'B'};
    d.scopes = {left:{at:['left']}, right:{at:['right']}};
    d.schema = obj({health:integer,out:integer,left:obj({points:integer}),right:obj({points:{type:'string'}})});
    a.parameters = obj({who:{target:['left','right']}});
    a.effects.push({path:who, value:lit(7)});
    a.requires = op('eq',tag,lit('left'));
    assert.deepEqual(issues(b), []);
    assert.equal((await run(b,{who:{scope:'left'}})).ok, true);
    a.requires = op('eq',tag,lit('right'));
    assert.deepEqual(issues(b).map(i=>[i.code,i.finding]), [['operand-types','error'],['assignment-type','conflict']]);
    assert.equal((await run(b,{who:{scope:'right'}})).diagnostics[0].code, 'expression-type');
    const flag = { param: ['flag'] };
    a.parameters = obj({ flag: { type: 'boolean' }, who: { target: ['left', 'right'] } });
    a.conversions = [write('who', op('if', flag, lit({ scope: 'left' }), lit({ scope: 'right' })))];
    a.requires = flag;
    assert.deepEqual(issues(b), []);
    assert.ok((await run(b, { flag: true })).ok);
    assert.equal((await run(b, { flag: false })).diagnostics[0].code, 'action-precondition');
    a.requires = op('not', flag);
    assert.deepEqual(issues(b).map(i => i.code), ['operand-types', 'assignment-type']);
    assert.equal((await run(b, { flag: false })).diagnostics[0].code, 'expression-type');
});

// S02: replacing one numeric operand by a comparison silently defeats draft checks.
test('A4: diagnose the nested comparison at its consumer without blocking an independent route', async () => {
    const valid = card(op('add', hp, lit(1)));
    assert.deepEqual(issues(valid), []);
    const success = await run(valid);
    assert.deepEqual(success.ok && success.state, { health: 21, out: 0 });
    const broken = card(op('add', hp, op('eq', hp, lit(20))));
    const trial = await run(broken);
    assert.equal(trial.diagnostics[0].code, 'expression-type');
    const check = await checkRules(broken);
    assert.ok(check.ok);
    const [issue] = check.warnings ?? [];
    assert.equal(issue?.finding, 'error');
    assert.equal(issue.operand, 1);
    assert.deepEqual(issue.origin, ['actions', '0', 'effects', '0', 'value']);
    assert.equal(issue.rule, 'change');
    assert.equal(issue.operator, 'add');
    const report = await verify(broken, { cases: [{ name: 'idle', steps: [{ stage: 'after', input: [],
        expect: { success: [op('eq', hp, lit(20))] } }] }] });
    assert.equal(report.status, 'pass');
    assert.deepEqual(report.warnings, check.warnings);
});

// S01: structural evidence must respect both reference and sibling constraints.
test('member reference keeps declared fields, typo evidence and parameter validation distinct', async () => {
    const b = card({ param: ['member', 'health'] }), a = b.definition.actions[0];
    const member = { health: 23, amulet: false };
    for (const extra of [{}, { type: 'object', properties: { amulet: { const: false } } }]) {
        a.parameters = { ...obj({member: { $ref: '#/$defs/person', ...extra }}),
            $defs: {person: obj({ health: integer, amulet: {type:'boolean'} })} };
        assert.deepEqual(issues(b), []);
        const result = await run(b, {member});
        assert.deepEqual(result.ok && result.state, { health: 23, out: 0 });
    }
    const bad = await run(b, {member:{...member, amulet:true}});
    assert.equal(bad.diagnostics[0].parameters?.[0].keyword, 'const');
    a.effects = [write('health', { param:['member','heath'] })];
    assert.deepEqual(issues(b).map(i => [i.code, i.path]), [['unresolved-field', ['member','heath']]]);
});

// S02/S03: avoid warning on dead code, or losing a failure in an untested route.
test('arithmetic respects guards, absent vs null, unknown siblings and conversions', () => {
    const sum = op('add', lit(1), amount);
    const b = card(sum), action = b.definition.actions[0];
    action.parameters = obj({amount:integer}, []);
    const findings = (value: Expression) => {
        action.effects = [write('health', value)];
        return issues(b).map(i => i.finding);
    };
    assert.deepEqual(findings(sum), ['risk']);
    assert.deepEqual(findings(op('if', amount, sum, lit(0))), []);
    assert.deepEqual(findings(op('if', op('ne', amount, lit(null)), sum, lit(0))), ['risk']);
    action.parameters = obj({amount: integer});
    const bad = op('divide', lit(1), lit(0));
    const choice = op('if', op('eq', amount, lit(8)), bad, sum);
    assert.deepEqual(findings(choice), ['error']);
    action.requires = op('ne', amount, lit(8));
    assert.deepEqual(findings(choice), []);
    assert.deepEqual(findings(op('if', lit(false), bad, sum)), []);
    b.functions.f = '() => 3';
    b.definition.functions.f = {description:'opaque', reads:[]};
    assert.deepEqual(findings(op('add', {call:'f',args:[]}, lit(true))), ['error']);
    action.conversions = [write('amount', op('length', amount))];
    assert.deepEqual(findings(sum), []);
    action.conversions = [write('amount', lit('twenty'))];
    assert.deepEqual(findings(sum), ['error']);
});

// S04: legal temporary writes and an invalid consumption can have the same producers.
test('A2/A3 and B1–B3: writes, repairs and consumption follow the same order as actual settlement', async () => {
    const b = card(amount), d = b.definition;
    d.actions[0].parameters = obj({ amount: {type:'string'} });
    assert.deepEqual(issues(b).map(i => i.finding), ['conflict']);
    d.actions[0].parameters = obj({});
    d.actions[0].effects = [write('health', lit('7'))];
    const repair = {id:'fix', description:'fix', timing:'action' as const, when:op('eq', hp, lit('7')), effects:[write('health',lit(7))]};
    const use = {id:'use', description:'use', timing:'action' as const, when:{during:'change'}, effects:[write('out',op('add',hp,lit(1)))]};
    assert.deepEqual(issues(b).map(i => i.finding), ['conflict']);
    assert.equal((await run(b)).diagnostics[0].code, 'state-schema');
    d.triggers = [repair,use];
    assert.deepEqual(issues(b), []);
    const ok = await run(b);
    assert.deepEqual(ok.ok && ok.state, { health:7, out:8 });
    for (d.triggers of [[use,repair],[{...repair,timing:'batch' as const},use]]) {
        assert.deepEqual(issues(b).map(i => [i.rule, i.finding]), [['use','error']]);
        assert.equal((await run(b)).diagnostics[0].code, 'expression-type');
    }
});

// 21A-4: at the next admission the previous window has closed, not the
// batch. Separating paired writes or using the final schema hides a real
// failure or asks the author to repair an unreachable branch.
test('an action exit carries its coupled writes until a repair actually runs', async () => {
    const b = card(lit(0)), d = b.definition, a = d.actions[0];
    const mode = { get: ['status', 'mode'] }, armed = { get: ['status', 'armed'] };
    const rest = op('eq', mode, lit('rest')), bad = op('add', lit(1), lit(true));
    const play = { path: ['status', 'mode'], value: lit('play') };
    d.schema = obj({ health: integer, out: integer, status: obj({
        mode: { const: 'play' }, armed: { type: 'boolean' }, enabled: { const: true },
    }) });
    d.initial.status = { mode: 'play', armed: true, enabled: true };
    const check = op('if', op('and', rest, armed), bad, lit(1));
    const safe = op('if', op('and', { get: ['status', 'enabled'] },
        op('eq', { before: ['status', 'mode'] }, lit('play'))), lit(2), bad);
    const next = { ...a, id: 'next', effects: [write('out', check), write('health', safe), play] };
    const trial = [...input(), { action: 'next', params: {} }];
    for (const timing of ['batch', 'action'] as const) {
        d.triggers = [{ id: 'fix', description: 'fix', timing, when: rest, effects: [play] }];
        for (const active of [false, true]) {
            a.effects = [{ path: ['status', 'mode'], value: lit('rest') }, { path: ['status', 'armed'], value: lit(active) }];
            for (d.actions of [[a, next], [next, a]]) {
                const fails = timing === 'batch' && active;
                const result = await trySettlement(compileDefinition(b), trial, { stage: 'after' });
                assert.equal(result.ok ? 'ok' : result.diagnostics[0].code, fails ? 'expression-type' : 'ok');
                assert.deepEqual(issues(b).map(i => [i.rule, i.code, i.origin.slice(2)]),
                    fails ? [['next', 'operand-types', ['effects', '0', 'value', 'args', '1']]] : []);
            }
        }
    }
});

// A later trigger can invalidate earlier reads. After this boundary the
// provisional zero must not cause a false error, or mask independent zeros.
test('trigger feedback expires only affected values and their dependants after the first round', async () => {
    const b = card(lit(0)), d = b.definition, a = d.actions[0];
    d.initial.health = 1; d.initial.phase = 1; d.initial.factor = 2; d.initial.stable = 1;
    d.schema = obj({ health: integer, out: integer, phase: integer, factor: integer, stable: integer });
    const phase = { get: ['phase'] }, factor = { get: ['factor'] }, stable = { get: ['stable'] };
    const divide = (by: Expression) => op('divide', lit(10), by);
    d.rules = [{ id: 'factor', description: 'factor', kind: 'derive', path: ['factor'], value: op('multiply', hp, lit(2)) }];
    const fix = { id: 'fix', description: 'fix', timing: 'action' as const,
        when: op('eq', phase, lit(1)), effects: [write('health', lit(1))] };
    const advance = { ...fix, id: 'advance', when: op('eq', phase, lit(0)), effects: [write('phase', lit(1))] };
    a.effects.push(write('phase', lit(0)), write('stable', lit(2)));
    const use = { id: 'use', description: 'use', timing: 'batch' as const, when: lit(true), effects: [write('out', divide(factor))] };
    for (const [by, fails] of [[factor, false], [op('subtract', stable, lit(2)), true]] as const) {
        use.effects = [write('out', divide(by))];
        d.triggers = [fix, advance, use];
        assert.equal((await checkRules(b)).ok, true);
        const trial = await run(b);
        assert.equal(trial.ok ? (trial.state as JsonObject).out : trial.diagnostics[0].code, fails ? 'division-zero' : 5);
        assert.deepEqual(issues(b).map(i => [i.rule, i.code]), fails ? [['use', 'division-zero']] : []);
    }
    // Same input, but here the consumer runs before the second round.
    d.triggers = [fix, advance, { ...use, timing: 'action', effects: [write('out', divide(factor))] }];
    assert.equal((await run(b)).diagnostics[0].code, 'division-zero');
    assert.deepEqual(issues(b).map(i => [i.rule, i.code]), [['use', 'division-zero']]);
    // The local incompatibility remains evidence; it does not prove that a
    // subsequent action ever reads the provisional zero.
    d.triggers = [fix, advance];
    d.schema = obj({ health: { const: 1 }, out: integer, phase: integer, factor: integer, stable: integer });
    d.actions.push({ ...a, id: 'next', effects: [write('out',
        op('if', op('eq', hp, lit(0)), op('add', lit(1), lit(false)), lit(5)))] });
    assert.deepEqual(issues(b).map(i => [i.code, i.finding]), [['assignment-constraint', 'conflict']]);
    assert.equal((await trySettlement(compileDefinition(b), [...input(), { action: 'next', params: {} }])).ok, true);
    d.actions = [a];
    // Limit this reader to the batch with an action. An idle batch has no
    // trigger feedback and an unconstrained health could legitimately be 0.
    d.initial.armed = false;
    d.schema = obj({ health: integer, out: integer, phase: integer, factor: integer, stable: integer, armed: { const: false } });
    a.effects.push(write('armed', lit(true)));
    d.triggers = [fix, advance, { ...use, when: { get: ['armed'] }, effects: [
        write('out', op('if', op('eq', factor, lit(0)), op('add', lit(1), lit(false)), lit(5))),
        write('armed', lit(false)),
    ] }];
    assert.equal((await run(b)).ok, true);
    assert.deepEqual(issues(b), []);
});

// A stage boundary and a validated precondition can both cut off a bad
// input. An earlier action-level trigger, however, is a real writer.
test('only admitted exits in the same stage reach conversion, requires and effect reads', async () => {
    const b = card(lit(1)), d = b.definition, a = d.actions[0];
    d.updates = ['before', 'after'];
    d.initial.health = 2;
    d.schema = obj({ health: { const: 2 }, out: integer });
    a.stages = ['after'];
    a.effects = [write('out', lit(1))];
    const ratio = op('divide', lit(10), hp);
    d.triggers = [
        { id: 'zero', description: 'zero', timing: 'action', when: { during: 'change' }, effects: [write('health', lit(0))] },
        { id: 'reset', description: 'reset', timing: 'batch', when: lit(true), effects: [write('health', lit(2))] },
    ];
    for (const at of ['conversions', 'requires', 'effects']) {
        const next = { ...a, id: 'next', parameters: obj({ amount: integer }),
            conversions: [write('amount', at === 'conversions' ? ratio : lit(5))],
            requires: at === 'requires' ? op('eq', ratio, lit(5)) : lit(true),
            effects: [write('out', at === 'effects' ? ratio : amount)] };
        d.actions = [a, next];
        next.stages = ['before'];
        assert.deepEqual(issues(b), []);
        next.stages = ['after'];
        const { compiled, warnings } = inspectDefinition(b);
        assert.deepEqual(warnings.map(i => [i.origin[2], i.code, i.evidence?.[0].sources]),
            [[at, 'division-zero', [['triggers', '0', 'effects', '0', 'value']]]]);
        const nextInput = { action: 'next', params: {} };
        assert.equal((await trySettlement(compiled, [nextInput], { stage: 'after' })).ok, true);
        const trial = await trySettlement(compiled, [...input(), nextInput], { stage: 'after' });
        assert.equal(trial.diagnostics[0].code, 'division-zero');
        if (at === 'effects') {
            next.requires = op('ne', hp, lit(0));
            assert.deepEqual(issues(b), []);
        }
    }
});

// Exiting the window must retire the action parameter all the way down
// the dependency chain. A trigger itself has no parameter in either phase.
test('the trigger sees the window calculation, and its batch reader sees the exit calculation', async () => {
    const b = card(lit(1)), d = b.definition;
    d.initial.scale = 2; d.initial.factor = 4;
    d.schema = obj({ health: integer, scale: integer, factor: integer, out: integer });
    d.actions[0].parameters = obj({ amount: { const: 3 } });
    const scale = { get: ['scale'] }, factor = { get: ['factor'] };
    d.rules = [
        { id: 'factor', description: 'factor', kind: 'derive', path: ['factor'], value: op('multiply', scale, lit(2)) },
        { id: 'scale', description: 'scale', kind: 'derive', path: ['scale'], value: op('if', { during: 'change' }, amount, lit(2)) },
    ];
    const check = (value: number) => op('if', op('or', amount, op('ne', factor, lit(value))), op('add', lit(1), lit(true)), factor);
    for (const expected of [4, 6]) {
        d.triggers = [
            { id: 'inside', description: 'inside', timing: 'action', when: { during: 'change' }, effects: [write('out', check(6))] },
            { id: 'outside', description: 'outside', timing: 'batch', when: op('eq', { get: ['out'] }, lit(6)),
                effects: [write('health', check(expected))] },
        ];
        const result = await run(b, { amount: 3 });
        assert.deepEqual(issues(b).map(i => [i.rule, i.code]), expected === 4 ? [] : [['outside', 'operand-types']]);
        assert.deepEqual(result.ok ? result.state : result.diagnostics[0].code, expected === 4 ?
            { health: 4, scale: 2, factor: 4, out: 6 } : 'expression-type');
    }
});

test('S04: correction review switches to a new branch, without repeating the initial write', async () => {
    const b = card(lit(120)), limit = { param: ['limit'] };
    b.definition.actions[0].parameters = obj({limit:{type:'integer',minimum:100}}, []);
    const min = op('min', hp, limit);
    const check = (fallback: Expression) => {
        b.definition.rules = [{id:'cap',description:'cap',path:['health'],kind:'correct',
            value:op('if',{during:'change'},op('if',op('gt',hp,lit(100)),lit(100),fallback),hp)}];
        return issues(b);
    };
    assert.deepEqual(check(min).map(i=>[i.rule, i.phase, i.finding, i.operand]), [['cap','correction-review','risk',1]]);
    assert.equal((await run(b)).diagnostics[0].code, 'expression-type');
    assert.equal((await run(b,{limit:110})).ok, true);
    assert.deepEqual(check(op('if',limit,min,hp)), []);
    assert.equal((await run(b)).ok, true);
    b.definition.rules[0].value = op('if',{during:'change'},min,hp);
    assert.deepEqual(issues(b).map(i => [i.rule,i.phase,i.operand]), [['cap',undefined,1]]);
});

// S01: concrete violations must not silently pass as type-compatible. A repair
// before final validation is legal; a rejected conversion cannot wait for one.
test('known excluded values, extra keys and empty lists are checked at their validation boundary', async () => {
    const cases: [string, unknown, Json, Json, string[]][] = [
        ['const', { const: 'play' }, 'play', 'rest', []],
        ['enum', { enum: ['play', 'pause'] }, 'play', 'rest', []],
        ['additionalProperties', obj({ hp: integer }), { hp: 7 }, { hp: 7, extra: true }, ['extra']],
        ['minItems', { type: 'array', minItems: 1, items: integer }, [1], [], []],
    ];
    for (const [keyword, schema, good, bad, suffix] of cases) {
        const b = card(hp), d = b.definition, a = d.actions[0];
        d.initial.slot = good;
        d.schema = obj({ health: integer, out: integer, slot: schema });
        a.effects = [write('slot', lit(good))];
        assert.deepEqual(issues(b), []);
        assert.ok((await run(b)).ok);
        a.effects = [write('slot', lit(bad))];
        assert.deepEqual(issues(b).map(i => [i.finding, i.constraint?.keyword, i.path]),
            [['conflict', keyword, ['slot', ...suffix]]]);
        assert.equal((await run(b)).diagnostics[0].code, 'state-schema');
        d.triggers = [{ id: 'repair', timing: 'action', description: 'repair', when: { during: 'change' },
            effects: [write('slot', lit(good))] }];
        assert.deepEqual(issues(b), []);
        assert.ok((await run(b)).ok);
    }
    const b = card(hp), a = b.definition.actions[0];
    a.parameters = obj({ mode: { enum: ['play', 'pause'] } });
    a.conversions = [write('mode', lit('sleep'))];
    assert.deepEqual(issues(b).map(i => [i.finding, i.constraint?.keyword, i.origin]),
        [['error', 'enum', ['actions', '0', 'conversions', '0', 'value']]]);
    assert.equal((await run(b)).diagnostics[0].parameters?.[0].keyword, 'enum');
    a.conversions = [write('mode', lit('play'))];
    assert.deepEqual(issues(b), []);
    assert.ok((await run(b)).ok);
    a.conversions = [];
    a.parameters = obj({ mode: { enum: ['play', 'sleep'] } });
    b.definition.initial.slot = 'play';
    b.definition.schema = obj({ health: integer, out: integer, slot: { enum: ['play', 'pause'] } });
    a.effects = [write('slot', { param: ['mode'] })];
    assert.deepEqual(issues(b).map(i => [i.finding, i.constraint?.keyword]), [['risk', 'enum']]);
    assert.ok((await run(b, { mode: 'play' })).ok);
    assert.ok(!(await run(b, { mode: 'sleep' })).ok);
});

// S01: an optional container and an absent required member have different contracts.
test('nested object and array writes check supplied structure without inventing an optional parent', () => {
    const b = card(amount), d = b.definition, a = d.actions[0];
    const shape = (value: unknown) => obj({child:obj({key:value}), list:{type:'array',items:obj({key:value})}}, ['list']);
    d.schema = obj({health:integer, out:integer, payload:shape(integer)});
    d.initial.payload = {list:[]};
    a.effects = [write('payload', amount)];
    a.parameters = obj({amount:shape(integer)});
    assert.deepEqual(issues(b), []);
    a.parameters = obj({amount:shape({type:'string'})});
    assert.deepEqual(issues(b).map(i => i.path), [['payload','child','key'],['payload','list',{scope:'items',index:true},'key']]);
});

// S05: a failed expression may feed another computation in every shared member.
test('independent defects remain visible without counting a downstream failure or each party member', () => {
    const b = card(op('divide',hp,lit(0))), d = b.definition;
    d.initial.people = {A:{},B:{}};
    d.schema = obj({health:integer,out:integer,people:{type:'object',additionalProperties:obj({x:integer,y:integer})}});
    d.scopes = {person:{each:['people'],use:'local'}};
    d.locals = {local:{rules:[
        {id:'first',kind:'derive',description:'first',path:['x'],value:op('add',lit(1),lit(false))},
        {id:'next',kind:'derive',description:'next',path:['y'],value:op('multiply',{get:['x']},lit(2))},
    ]}};
    assert.deepEqual(issues(b).map(i=>i.rule).sort(), ['change','first']);
    d.actions[0].effects = [write('health',lit(3))];
    const [problem] = issues(b);
    assert.deepEqual(problem.origin,['locals','local','rules','0','value']);
    assert.deepEqual(problem.binding,['people',{scope:'person'}]);
});

// S05: two failed reads of one incompatible write need one repair. A sibling
// field of that same write has a different cause, even if its type is identical.
test('one invalid leaf keeps its first consumer and other uses without hiding its sibling', async () => {
    const b = card(hp), d = b.definition, a = d.actions[0];
    d.initial.stats = { hp: 3, mp: 4 };
    d.schema = obj({ health: integer, out: integer, stats: obj({ hp: integer, mp: integer }) });
    const read = (key: string) => ({ get: ['stats', key] });
    d.triggers = [{ id: 'use', description: 'use', timing: 'action', when: { during: 'change' }, effects: [
        write('health', op('add', read('hp'), lit(1))), write('out', op('multiply', read('hp'), lit(2))),
    ] }];
    const check = async (hp: Json, mp: Json) => {
        a.effects = [write('stats', lit({ hp, mp }))];
        const result = await checkRules(b);
        assert.ok(result.ok);
        const idle = await verify(b, { cases: [{ name: 'idle', steps: [{ stage: 'after', input: [],
            expect: { success: [op('eq', read('hp'), lit(3))] } }] }] });
        assert.equal(idle.status, 'pass');
        assert.deepEqual(idle.warnings, result.warnings ?? []);
        return result.warnings ?? [];
    };
    const both = await check('3', '4');
    assert.deepEqual(both.map(i => [i.code, i.path]), [['operand-types', undefined], ['assignment-type', ['stats', 'mp']]]);
    assert.deepEqual(both[0].origin, ['triggers', '0', 'effects', '0', 'value']);
    assert.deepEqual(both[0].evidence?.map(e => [e.origin, e.sources]), ['0', '1'].map(index => [
        ['triggers', '0', 'effects', index, 'value', 'args', '0'], [['actions', '0', 'effects', '0', 'value']],
    ]));
    assert.deepEqual(await check(3, '4'), [both[1]]);
    assert.deepEqual(await check('3', 4), [both[0]]);
    assert.deepEqual(await check(3, 4), []);
    // With a valid string declaration both numeric readers themselves need fixing.
    d.schema = obj({ health: integer, out: integer, stats: obj({ hp: { type: 'string' }, mp: integer }) });
    d.initial.stats = { hp: '3', mp: 4 };
    a.effects = [write('stats', lit({ hp: '3', mp: 4 }))];
    assert.deepEqual(issues(b).map(i => i.operator), ['add', 'multiply']);
});

test('only reads covering the write can replace its conflict; alternate bad values remain evidence', async () => {
    const b = card(lit('7')), d = b.definition;
    const flag = { get: ['flag'] };
    d.schema = obj({ health: integer, out: integer, flag: { type: 'boolean' } });
    d.initial.flag = true;
    const trigger = { id: 'use', description: 'use', timing: 'action' as const, when: { during: 'change' },
        effects: [write('out', op('add', hp, op('if', flag, lit(1), lit(2))))] };
    d.triggers = [trigger];
    assert.deepEqual(issues(b).map(i => [i.code, i.conditions]), [['operand-types', []]]);
    trigger.effects[0].value = op('if', flag, op('add', hp, lit(1)), lit(2));
    assert.deepEqual(issues(b).map(i => [i.code, i.conditions?.map(c => c.truth)]), [
        ['operand-types', [true]], ['assignment-type', undefined],
    ]);
    assert.equal((await run(b)).diagnostics[0].code, 'expression-type');
    d.initial.flag = false;
    assert.equal((await run(b)).diagnostics[0].code, 'state-schema');

    const bounded = card(amount);
    bounded.definition.schema = obj({ health: { type: 'integer', maximum: 5 }, out: integer });
    bounded.definition.initial.health = 5;
    bounded.definition.actions[0].parameters = obj({ amount: { enum: [7, 8] } });
    assert.deepEqual(issues(bounded).map(i => i.constraint), [
        { keyword: 'maximum', params: { limit: 5 }, actual: 7, otherActuals: [8] },
    ]);
});

test('a correction review is redundant only for the binding that failed the first read', () => {
    const b = card(hp), d = b.definition, a = d.actions[0];
    const stats = obj({ n: integer });
    d.schema = obj({ health: integer, out: integer, left: stats, right: stats });
    d.initial.left = { n: 10 }; d.initial.right = { n: 15 };
    d.scopes = { left: { at: ['left'], use: 'local' }, right: { at: ['right'], use: 'local' } };
    const n = { get: ['n'] }, limit = { param: ['limit'] };
    d.locals = { local: { rules: [{ id: 'cap', kind: 'correct', description: 'cap', path: ['n'],
        value: op('if', { during: 'change' }, op('if', op('gt', n, lit(100)), lit(100), op('min', n, limit)), n) }] } };
    a.parameters = obj({ limit: integer }, []);
    for (const first of ['left', 'right']) {
        const other = first === 'left' ? 'right' : 'left';
        a.effects = [{ path: [first, 'n'], value: lit(20) }, { path: [other, 'n'], value: lit(115) }];
        assert.deepEqual(issues(b).map(i => [i.binding, i.phase, i.bindings]), [
            [[first], undefined, undefined], [[other], 'correction-review', undefined],
        ]);
        a.effects[1].value = lit(20);
        assert.deepEqual(issues(b).map(i => [i.bindings, i.phase]), [[[['left'], ['right']], undefined]]);
    }
});

test('same conversion site keeps distinct rejected values and the condition for each', () => {
    const b = card(hp), a = b.definition.actions[0];
    a.parameters = obj({ flag: { type: 'boolean' }, mode: { enum: ['play', 'pause'] } });
    const check = (left: string, right: string) => {
        a.conversions = [write('mode', op('if', { param: ['flag'] }, lit(left), lit(right)))];
        return issues(b).map(i => [i.finding, i.constraint?.actual, i.conditions?.map(c => c.truth)]);
    };
    assert.deepEqual(check('stop', 'rest'), [['error', 'stop', [true]], ['error', 'rest', [false]]]);
    assert.deepEqual(check('play', 'rest'), [['risk', 'rest', [false]]]);
    assert.deepEqual(check('play', 'pause'), []);
});

test('independent eager operands survive a failed sibling without cascading into the parent', () => {
    const zero = op('divide', hp, lit(0)), bad = op('multiply', hp, lit(false));
    for (const pair of [[zero, bad], [bad, zero]]) {
        const b = card(op('add', ...pair));
        assert.deepEqual(issues(b).map(i => [i.operator, i.origin.slice(-2)]), pair.map((e, i) => [e.op, ['args', String(i)]]));
        assert.deepEqual(issues(card(op('if', lit(false), op('add', ...pair), hp))), []);
    }
    const comparison = issues(card(op('add', hp, op('eq', hp, lit(20)))));
    assert.deepEqual(comparison.map(i => [i.operator, i.conditions]), [['add', []]]);
});

// S06: a valid creation may omit a field that an existing member must have.
test('published examples stay quiet; removing the party seed breaks only the omitted-health path', async () => {
    for (const name of ['party', 'assessment', 'wugang', 'jieling']) {
        const b = await readBundle('modules/variables/state3/skill/references/examples/' + name);
        assert.deepEqual(issues(b), [], name);
        if (name !== 'party') {continue;}
        const join = async (values: JsonObject) => trySettlement(compileDefinition(b), [
            { action:'join', params:{id:'B',member:{amulet:false,...values}} },
        ], { stage:'after' });
        const invalid = structuredClone(b);
        const parameters = invalid.definition.actions[0].parameters as { properties: { member: { properties: Record<string, unknown> } } };
        parameters.properties.member.properties.health = { type: 'boolean' };
        const [wrongInput] = issues(invalid);
        assert.deepEqual(wrongInput.evidence?.[0].parameter, ['member', 'health']);
        assert.deepEqual(wrongInput.evidence?.[0].sources, [['actions', '0', 'effects', '0', 'value']]);
        delete b.definition.locals!.life.init;
        assert.deepEqual(issues(b).map(i => [i.rule, i.finding]), [['cap','risk']]);
        assert.equal((await join({})).diagnostics[0].code, 'expression-type');
        assert.equal((await join({health:0})).ok, true);
    }
});
