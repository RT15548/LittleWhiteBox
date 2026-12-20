import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDefinition, compileDefinition } from '../definition/compile.js';
import { createWriter } from '../engine/effects.js';
import { settle } from '../engine/settle.js';
import type { Action, Bundle, Definition, Json, Path } from '../types.js';
import { accepted, fixture } from './fixture.js';

const lit = (literal: Json) => ({ literal });
const bundle = (extra: Partial<Definition>): Bundle => ({ definition: {
    format: 1, name: 'Write semantics', updates: ['after'], schema: { type: 'object' },
    initial: {}, rules: [], access: [], constraints: [], views: {}, functions: {}, actions: [], ...extra,
}, functions: {} });
const action = (id: string, effects: Action['effects'], properties: Record<string, unknown> = {}): Action => ({
    id, title: id, description: id, parameters: { type: 'object', properties, required: Object.keys(properties) },
    requires: lit(true), conversions: [], effects,
});

test('V08 authorizes every affected position of a splice, even when values are equal', async () => {
    for (const list of [[1, 2, 3], [1, 2, 2]]) {
        const card = bundle({ initial: { list }, updates: ['before', 'after'], access: [
            { path: ['list'], direct: true, stages: ['before', 'after'], description: 'List' },
            { path: ['list', '1'], direct: true, stages: ['before'], description: 'Position one' },
        ] });
        const host = fixture();
        accepted(await host.service.enable(card));
        const saved = host.saved();
        const removal = [{ op: 'remove', path: ['list', '0'] }];
        for (const run of [host.service.preview, host.service.apply]) {
            const result = await run(removal, { stage: 'after' });
            assert.equal(result.ok, false);
            assert.deepEqual(result.diagnostics[0].path, ['list', '1']);
            assert.equal(result.diagnostics[0].blame, 'input');
        }
        assert.deepEqual(host.saved(), saved);
        assert.deepEqual(accepted(await host.service.apply(removal)).state, { list: list.slice(1) });
    }
});

test('a grouped append cannot legalize another index, ordered inputs can', async () => {
    for (const reverse of [false, true]) {
        const effects = [0, 1].map(i => ({ path: ['a', String(i)], value: lit(i + 1) }));
        if (reverse) {effects.reverse();}
        for (const source of ['action', 'trigger', 'ordered']) {
            const card = bundle({ initial: { a: [], run: false }, access: [{ path: ['a'], direct: true, description: 'items' }],
                actions: [action('fill', source === 'action' ? effects : [{ path: ['run'], value: lit(true) }])],
                triggers: source === 'trigger' ? [{ id: 'fillTrigger', description: 'fill', when: { get: ['run'] }, effects }] : [] });
            const ops = source === 'ordered' ? effects.map(({ path, value }) => ({ op: 'set', path, value: value.literal })) : [{ action: 'fill', params: {} }];
            const h = fixture(); accepted(await h.service.enable(card));
            const before = h.saved(), counts = h.counts();
            const result = await h.service.apply(ops, { stage: 'after' });
            if (source === 'ordered' && !reverse) {assert.deepEqual(accepted(result).state, { a: [1, 2], run: false });}
            else {
                assert.equal(result.diagnostics[0]?.code, 'array-index');
                assert.deepEqual(result.diagnostics[0].path, ['a', '1']);
                assert.deepEqual(h.saved(), before); assert.deepEqual(h.counts(), counts);
            }
            card.definition.initial.a = [0];
            assert.deepEqual(accepted(await settle(compileDefinition(card), card.definition.initial, ops)).state,
                { a: [1, 2], run: source === 'trigger' });
        }
    }
});

test('V08 checks each actual write before a later write can restore the old value', () => {
    const compiled = compileDefinition(bundle({ initial: { x: 1 }, access: [] }));
    const state = { x: 1 };
    const writer = createWriter(compiled, state, []);
    assert.throws(() => writer.direct([{ op: 'set', path: ['x'], value: 2 }, { op: 'set', path: ['x'], value: 1 }], { kind: 'input' }),
        { code: 'direct-not-allowed' });
});

test('fixed local actions create literal and parameter items under the same implicit self', async () => {
    const create = { in: 'items', under: 'self' };
    const apple = { name: 'apple' };
    const card = bundle({ initial: { player: { bag: [] } }, scopes: { player: { at: ['player'], use: {
        scopes: { items: { items: ['bag'], use: {} } },
        actions: [
            action('giveApple', [{ create, value: lit(apple) }]),
            action('giveItem', [{ create, value: { param: ['item'] } }], { item: { type: 'object' } }),
        ],
    } } } });
    const result = await settle(compileDefinition(card), card.definition.initial, [
        { action: 'giveApple', params: {} }, { action: 'giveItem', params: { item: apple } },
    ]);
    assert.deepEqual(accepted(result).state, { player: { bag: [apple, apple] } });
});

for (const kind of ['each', 'items'] as const) {
    test(`V06 disallows implicit ${kind} children and accepts explicit nested creation and removal`, async () => {
        const children = kind === 'each' ? { child: {} } : [{}];
        const define: Partial<Definition> = { initial: { parents: {} }, scopes: { parents: { each: ['parents'], use: { scopes: {
            children: { ...(kind === 'each' ? { each: ['children'] } : { items: ['children'] }), use: { init: [{ path: ['seed'], value: lit(7) }] } },
        } } } } };
        const fixed = action('fixed', [{ create: { in: 'parents', key: lit('P') }, value: lit({ children }) }]);
        const issue = checkDefinition(bundle({ ...define, actions: [fixed] })).diagnostics[0];
        assert.equal(issue?.code, 'scope-structure');
        assert.equal(issue?.scope, 'children');
        assert.deepEqual(issue?.origin, ['actions', '0', 'effects', '0', 'value']);

        const outer = action('outer', [{ create: { in: 'parents', key: lit('P') }, value: { param: ['payload'] } }], { payload: { type: 'object' } });
        const inner = action('inner', [{ create: { in: 'children', under: 'owner', ...(kind === 'each' ? { key: lit('child') } : {}) }, value: lit({}) }],
            { owner: { target: ['parents'] } });
        const remove = action('remove', [{ remove: { of: 'owner' } }], { owner: { target: ['parents'] } });
        const compiled = compileDefinition(bundle({ ...define, actions: [outer, inner, remove] }));
        const start = { parents: {} };
        const attempt = await settle(compiled, start, [{ action: 'outer', params: { payload: { children } } }]);
        assert.equal(attempt.diagnostics[0].code, 'scope-structure');
        assert.equal(attempt.diagnostics[0].blame, 'input');
        assert.deepEqual(attempt.diagnostics[0].path, ['parents', 'P', 'children', kind === 'each' ? 'child' : '0']);
        assert.deepEqual(start, { parents: {} });
        const created = accepted(await settle(compiled, start, [
            { action: 'outer', params: { payload: {} } }, { action: 'inner', params: { owner: 'P' } },
        ]));
        assert.deepEqual(created.state, { parents: { P: { children: kind === 'each' ? { child: { seed: 7 } } : [{ seed: 7 }] } } });
        assert.deepEqual(accepted(await settle(compiled, created.state, [{ action: 'remove', params: { owner: 'P' } }])).state, start);
    });
}

test('a container alias cannot admit a managed ancestor, and fixed aliases do not restrict unrelated keys', async () => {
    for (const list of [false, true]) {
        const key = list ? '0' : 'A';
        const open = action('open', [{ create: { in: 'stores', ...(list ? {} : { key: lit(key) }) }, value: lit({}) },
            { path: ['coins'], value: lit(0) }]);
        open.requires = { op: 'gte', args: [{ get: ['coins'] }, lit(10)] };
        const stock = action('stock', [{ create: { in: 'goods', key: lit('apple') }, value: lit({}) }]);
        const card = bundle({ initial: { stores: list ? [] : {}, coins: 10 }, scopes: {
            stores: list ? { items: ['stores'], use: {} } : { each: ['stores'], use: {} },
            goods: { each: ['stores', key], use: { init: [{ path: ['stamp'], value: lit(1) }] } },
        }, actions: [open, stock] });
        const h = fixture(); accepted(await h.service.enable(card));
        const before = h.saved(), counts = h.counts(), input = [{ action: 'stock', params: {} }];
        for (const run of [h.service.preview, h.service.apply]) {
            const failed = await run(input, { stage: 'after' });
            assert.equal(failed.diagnostics[0]?.code, 'scope-structure');
            assert.deepEqual(failed.diagnostics[0].path, ['stores', key]);
            assert.deepEqual(failed.diagnostics[0].creation, ['stores', key, 'apple']);
        }
        assert.deepEqual(h.saved(), before); assert.deepEqual(h.counts(), counts);
        const paid = accepted(await h.service.apply([{ action: 'open', params: {} }, ...input]));
        const stocked = { apple: { stamp: 1 } };
        assert.deepEqual(paid.state, { stores: list ? [stocked] : { A: stocked }, coins: 0 });
        if (!list) {
            const other = action('other', [{ create: { in: 'stores', key: lit('B') }, value: lit({ tag: {} }) }]);
            card.definition.actions.push(other);
            assert.deepEqual(accepted(await settle(compileDefinition(card), before.state, [{ action: 'other', params: {} }])).state,
                { stores: { B: { tag: {} } }, coins: 10 });
        }
    }
});

test('a duplicate creation key is attributable only to editable input', async () => {
    for (const keyKind of ['fixed', 'converted', 'editable'] as const) {
        const add = action('add', [{ create: { in: 'members', key: keyKind === 'fixed' ? lit('A') : { param: ['key'] } }, value: lit({}) }],
            { key: { type: 'string' } });
        if (keyKind === 'converted') {add.conversions.push({ path: ['key'], value: lit('A') });}
        const compiled = compileDefinition(bundle({ initial: { members: { A: {} } }, scopes: { members: { each: ['members'], use: {} } }, actions: [add] }));
        const result = await settle(compiled, compiled.definition.initial, [{ action: 'add', params: { key: 'A' } }]);
        assert.equal(result.diagnostics[0].code, 'target-exists');
        assert.equal(result.diagnostics[0].blame, keyKind === 'editable' ? 'input' : 'definition');
    }
});

test('effect conflicts distinguish independently selectable targets from repeated and converted targets', async () => {
    for (const mode of ['same', 'converted', 'independent'] as const) {
        const write = action('write', [
            { path: { of: 'a', path: ['x'] }, value: lit(2) }, { path: { of: mode === 'same' ? 'a' : 'b', path: ['x'] }, value: lit(3) },
        ], { a: { target: ['members'] }, ...(mode === 'same' ? {} : { b: { target: ['members'] } }) });
        if (mode === 'converted') {write.conversions = ['a', 'b'].map(name => ({ path: [name], value: lit('A') }));}
        const compiled = compileDefinition(bundle({ initial: { members: { A: { x: 1 }, B: { x: 1 } } }, scopes: { members: { each: ['members'], use: {} } }, actions: [write] }));
        const result = await settle(compiled, compiled.definition.initial, [{ action: 'write', params: { a: 'A', ...(mode === 'same' ? {} : { b: 'A' }) } }]);
        assert.equal(result.diagnostics[0].code, 'effect-conflict');
        assert.equal(result.diagnostics[0].blame, mode === 'independent' ? 'input' : 'definition');
    }
});

test('fixed root effects report a definition conflict before applying either effect', async () => {
    const write = action('write', [{ path: ['x'], value: lit(2) }, { path: ['x'], value: lit(3) }]);
    const compiled = compileDefinition(bundle({ initial: { x: 1 }, actions: [write] }));
    const start = { x: 1 };
    const result = await settle(compiled, start, [{ action: 'write', params: {} }]);
    assert.equal(result.diagnostics[0].code, 'effect-conflict');
    assert.equal(result.diagnostics[0].blame, 'definition');
    assert.deepEqual(start, { x: 1 });
});

test('write tracking records structural positions even for equal replacements', () => {
    const compiled = compileDefinition(bundle({ initial: { list: [{}, {}, {}] }, access: [{ path: ['list'], direct: true, description: 'List' }] }));
    const displaced: Path[] = [];
    const writer = createWriter(compiled, { list: [{}, {}, {}] }, [], undefined, displaced);
    const result = writer.direct([{ op: 'set', path: ['list', '0'], value: {} }, { op: 'remove', path: ['list', '1'] }], { kind: 'input' });
    assert.deepEqual(result.removed, []);
    assert.deepEqual(displaced, [['list', '0'], ['list', '1'], ['list', '2']]);
});
