import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Ajv from 'ajv';
import { compileDefinition, checkDefinition } from '../definition/compile.js';
import { initialize, settle } from '../engine/settle.js';
import { getAt } from '../engine/data.js';
import { getInputSchema } from '../model/tools.js';
import { buildUpdateView } from '../model/views.js';
import { accepted, fixture } from './fixture.js';
import type { Action, Bundle, Definition, Expression, JsonObject, Local, Rule } from '../types.js';

const party = (): Bundle => ({ definition: JSON.parse(readFileSync(new URL('../skill/references/examples/party/variables/definition.json', import.meta.url), 'utf8')), functions: {} });
const join = (id: string, member: JsonObject = { amulet: true }) => ({ action: 'join', params: { id, member } });
const use = (action: string, key = '林.秋') => ({ action, params: { who: { scope: 'team', key } } });
const story: JsonObject[] = JSON.parse(readFileSync(new URL('../skill/references/examples/party/story.json', import.meta.url), 'utf8'));
const literal = (value: number | string | boolean) => ({ literal: value });
const get = (...path: string[]) => ({ get: path });
const op = (op: string, ...args: Expression[]) => ({ op, args });
const rule = (id: string, key: string, value: Expression, kind: Rule['kind'] = 'derive'): Rule =>
    ({ id, description: id, path: [key], value, kind });
const action = (id: string, properties: JsonObject, effects: Action['effects']): Action => ({
    id, title: id, description: id, parameters: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
    conversions: [], requires: literal(true), effects,
});
function card(initial: JsonObject, extra: Partial<Definition>) {
    return compileDefinition({ definition: { format: 1, name: 'test', updates: ['after'], schema: { type: 'object' }, initial,
        rules: [], access: [], constraints: [], views: {}, functions: {}, actions: [], ...extra }, functions: {} });
}

// 新成员同批可操作，试算、失败、重载和撤销不能留下半批或重复初始化（丢进度）。
test('scoped creation and actions use a single reversible settlement with exact diagnostics', async () => {
    const host = fixture(), bundle = party(), start = accepted(await host.service.enable(bundle)).state;
    const before = host.saved(), preview = accepted(await host.service.preview(story, { stage: 'after' }));
    assert.deepEqual(host.saved(), before);
    const bad = await host.service.apply([...story.slice(0, 3), use('unequip')]);
    assert.equal(bad.ok, false);
    const condition = bad.diagnostics[0].condition;
    assert.ok(condition?.kind === 'value');
    assert.deepEqual(condition.operand.path, ['party', '林.秋', 'amulet']);
    assert.equal(condition.operand.value, false);
    for (const extra of [join('甲'), use('equip', '不存在'), join('乙', { amulet: false, health: '123456789012345678' }),
        { op: 'set', path: ['party'], value: {} }, { op: 'set', path: ['party', '甲', 'maxHealth'], value: 75 },
        { action: 'equip', params: { who: { scope: 'enemy', key: '甲' } } }]) {
        assert.equal((await host.service.apply([...story, extra])).ok, false);
        assert.deepEqual(host.saved(), before);
    }
    const result = accepted(await host.service.apply(story, { stage: 'after' }));
    assert.deepEqual(result.state, preview.state);
    assert.deepEqual(result.provenance.filter(c => c.path.at(-1) === 'health').map(c => c.after), [100, 80, 60]);
    assert.deepEqual(getAt(result.state, ['party', '林.秋']), { health: 60, baseHealth: 60, amulet: true, maxHealth: 100, condition: '受伤' });
    for (const path of [['party', '甲'], ['hero']]) {assert.deepEqual(getAt(result.state, path), getAt(start, path));}
    const reopened = fixture(); reopened.load(host.saved());
    assert.deepEqual(accepted(await reopened.service.undo()).state, start);
});

// 只有缺失且真正新建时才取初值；已有进度、合法零值和初始化环不能被静默覆盖（数据损坏）。
test('creation is explicit; seeds participate only when needed, including recreation at one address', async () => {
    const bundle = party();
    bundle.definition.actions.push(action('exit', { member: { target: ['team'] } }, [{ remove: { of: 'member' } }]));
    const c = compileDefinition(bundle), start = accepted(await initialize(c)).state;
    const zero = accepted(await settle(c, start, [join('乙', { amulet: false, health: 0 })])).state;
    assert.equal(getAt(zero, ['party', '乙', 'health']), 0);
    const rebuilt = accepted(await settle(c, zero, [{ action: 'exit', params: { member: '乙' } }, join('乙')])).state;
    assert.equal(getAt(rebuilt, ['party', '乙', 'health']), 100);
    const existing = { hero: { amulet: true }, party: {} };
    assert.equal((await settle(c, existing, [], { initialize: true, existing })).ok, false);
    const local = { init: [{ path: ['a'], value: get('b') }], rules: [rule('b', 'b', get('a'))] };
    for (const person of [{ a: 0 }, {}] as JsonObject[]) {
        const value = await initialize(card({ person }, { scopes: { person: { at: ['person'], use: local } } }));
        if ('a' in person) {assert.equal(getAt(accepted(value).state, ['person', 'b']), 0);}
        else {assert.equal(value.diagnostics[0].code, 'dependency-cycle');}
    }
});

// 赠送的两个目标读取同一份动作前状态，后续动作读取上一笔结果（复制物品或扣错人）。
test('transfers, local actions and per-member rewards respect target and action boundaries', async () => {
    const target = { target: ['team'] }, from = { of: 'from', path: ['n'] }, to = { of: 'to', path: ['n'] };
    const give = action('give', { from: target, to: target }, [
        { path: from, value: op('subtract', { get: from }, literal(2)) },
        { path: to, value: op('add', { get: to }, literal(2)) },
    ]);
    give.requires = op('gte', { get: from }, literal(2));
    const local: Local = {
        triggers: [{ id: 'award', timing: 'action', description: 'award', when: op('and', op('gte', get('n'), literal(2)), op('not', get('paid'))),
            effects: [{ path: ['paid'], value: literal(true) }, { path: ['p'], value: op('add', get('p'), literal(1)) }] }],
        actions: [action('spend', { self: target }, [{ path: ['p'], value: op('subtract', get('p'), literal(1)) }])],
        constraints: [{ id: 'balance', test: op('gte', get('p'), literal(0)), description: 'balance' }],
    };
    const c = card({ team: { A: { n: 4, p: 0 }, B: { n: 0, p: 0 } } }, { actions: [give], scopes: { team: { each: ['team'], use: local } } });
    const initial = accepted(await initialize(c)).state;
    const send = (from: string, to: string) => ({ action: 'give', params: { from, to } });
    const spend = { action: 'spend', params: { self: 'B' } };
    const done = accepted(await settle(c, initial, [send('A', 'B'), spend, send('B', 'A')]));
    assert.deepEqual(done.state, { team: { A: { n: 4, p: 1, paid: true }, B: { n: 0, p: 0, paid: true } } });
    assert.equal((await settle(c, initial, [send('A', 'A')])).diagnostics[0].code, 'effect-conflict');
    assert.equal((await settle(c, initial, [send('A', 'B'), send('B', 'A'), send('B', 'A')])).diagnostics[0].code, 'action-precondition');
    assert.deepEqual((await settle(c, initial, [spend])).diagnostics[0].target, ['team', 'B']);
    const schema = new Ajv({ strict: false }).compile(getInputSchema(c));
    assert.ok(schema([spend]));
    assert.equal(schema([{ ...spend, params: { self: ['team', 'B'] } }]), false);
    assert.equal(buildUpdateView(c, initial).actions.length, 2);
});

// 店铺和商品必须绑定在同一上级，商品规则读取所属店铺与全局（串店或错误定价）。
test('nested selectors resolve parent by scope and recompute only the selected product', async () => {
    const goods: Local = { rules: [rule('price', 'price', op('multiply', get('base'), { get: { of: 'parent', path: ['factor'] } },
        { get: { of: 'root', path: ['rate'] } }))] };
    const price = action('reprice', { item: { target: ['goods'], under: 'shop' }, shop: { target: ['shops'] } },
        [{ path: { of: 'item', path: ['base'] }, value: literal(9) }]);
    const shop = (factor: number) => ({ factor, stock: { goods: { tea: { base: 5 } } } });
    const c = card({ rate: 2, shops: { A: shop(1), B: shop(3) } }, { actions: [price], scopes: {
        shops: { each: ['shops'], use: { scopes: { goods: { each: ['stock', 'goods'], use: goods } } } },
    } });
    const start = accepted(await initialize(c)).state;
    const done = accepted(await settle(c, start, [{ action: 'reprice', params: { shop: 'B', item: 'tea' } }]));
    assert.deepEqual(['A', 'B'].map(id => getAt(done.state, ['shops', id, 'stock', 'goods', 'tea', 'price'])), [10, 54]);
});

// 删除数组一项后重选当前下标；移位不得重领初值或沿用旧绑定（错改、进度丢失）。
test('array removal invalidates old positions without reseeding survivors', async () => {
    const selected = { i: { target: ['list'] } };
    const remove = action('remove', selected, [{ remove: { of: 'i' } }]);
    const mark = action('mark', selected, [{ path: { of: 'i', path: ['seen'] }, value: literal(true) }]);
    const append = action('append', {}, [{ create: { in: 'list' }, value: { literal: {} } }]);
    const c = card({ list: [{ n: 1 }, { n: 2 }] }, { actions: [remove, mark, append], scopes: {
        list: { items: ['list'], use: { init: [{ path: ['n'], value: literal(3) }], rules: [rule('double', 'd', op('multiply', get('n'), literal(2)))] } },
    } });
    const start = accepted(await initialize(c)).state;
    const done = accepted(await settle(c, start, [{ action: 'remove', params: { i: 0 } }, { action: 'mark', params: { i: 0 } }, { action: 'append', params: {} }]));
    assert.deepEqual(done.state, { list: [{ n: 2, d: 4, seen: true }, { n: 3, d: 6 }] });
    assert.equal((await settle(c, start, [{ op: 'remove', path: ['list', '0'] }])).ok, false);
});

// 普通操作合并，动作各自稳定；读取全队总和要等成员修正完成（永久误扣生命）。
test('global changes propagate through local caps into aggregates at authored boundaries', async () => {
    const toggle = (on: boolean) => action(String(on), {}, [{ path: ['aura'], value: literal(on) }]);
    const c = card({ aura: true, party: { A: { hp: 80 }, B: { hp: 80 } }, total: 0 }, {
        access: [{ path: ['aura'], direct: true, description: 'aura' }], actions: [toggle(true), toggle(false)],
        rules: [rule('sum', 'total', op('add', get('party', 'A', 'hp'), get('party', 'B', 'hp')))],
        scopes: { people: { each: ['party'], use: { rules: [
            rule('hp', 'hp', op('min', get('hp'), op('if', { get: { of: 'root', path: ['aura'] } }, literal(100), literal(60))), 'correct'),
        ] } } },
    });
    const start = accepted(await initialize(c)).state;
    for (const direct of [true, false]) {
        const result = accepted(await settle(c, start, [false, true].map(value => direct ?
            { op: 'set', path: ['aura'], value } : { action: String(value), params: {} })));
        assert.equal(getAt(result.state, ['total']), direct ? 160 : 120);
    }
});

// 动态选择参与计算，与动作参数转换一致；争写必须报出双方（读到旧对象、覆盖进度）。
test('state selection tracks key and selected value, including converted parameters and inactive branches', async () => {
    const selected = { in: 'team', key: get('current') };
    const deduct = action('deduct', { who: { target: ['team'] } }, [{ path: { of: 'who', path: ['n'] }, value: literal(0) }]);
    deduct.conversions = [{ path: ['who'], value: get('current') }];
    const c = card({ current: '', team: { A: { n: 2 }, B: { n: 4 } }, value: 0 }, {
        actions: [deduct], scopes: { team: { each: ['team'] } }, access: [{ path: ['current'], direct: true, description: 'current' }],
        rules: [rule('value', 'value', op('if', get('current'), { get: { of: selected, path: ['n'] } }, literal(-1)))],
    });
    const start = accepted(await initialize(c)).state;
    const choose = (value: string) => ({ op: 'set', path: ['current'], value });
    const result = accepted(await settle(c, start, [choose('A'), { action: 'deduct', params: {} }, choose('B')]));
    assert.deepEqual(result.state, { current: 'B', team: { A: { n: 0 }, B: { n: 4 } }, value: 4 });
    const bundle = party();
    bundle.definition.locals!.life.rules!.push(rule('bad', 'health', literal(10), 'correct'));
    assert.deepEqual(checkDefinition(bundle).diagnostics[0].rules, ['bad', 'cap']);
});

// 未访问的开场先合并装备、再给初值，已访问的按记录恢复（切换开场丢失进度）。
test('an unvisited opening seeds only new objects after applying its own overlay', async () => {
    const host = fixture(), bundle = party();
    bundle.definition.initial.hero = { amulet: true };
    bundle.definition.openings = [{}, { hero: { amulet: false } }];
    const start = accepted(await host.service.enable(bundle));
    assert.equal(getAt(start.state, ['hero', 'health']), 100);
    const saved = host.saved();
    host.load({ ...saved, records: [{ entries: [] }] });
    await host.service.restoreSelection(saved.records[0].entries);
    const capture = host.adapter.capture;
    host.adapter.capture = index => ({ ...capture(index), openingIndex: 1 });
    const second = accepted((await host.service.initializeOpening())!);
    assert.equal(getAt(second.state, ['hero', 'health']), 60);
    assert.equal(await host.service.initializeOpening(), undefined);
    const [current] = host.saved().records;
    const restored = accepted((await host.service.restoreSelection(current.entries, saved.records[0].entries))!);
    assert.deepEqual(restored.state, start.state);
});
