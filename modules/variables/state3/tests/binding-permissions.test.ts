import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDefinition, compileDefinition } from '../definition/compile.js';
import { initialize, settle } from '../engine/settle.js';
import type { Action, Bundle, Definition, Field, Json, Rule } from '../types.js';
import { accepted } from './fixture.js';

const lit = (literal: Json) => ({ literal });
const bundle = (extra: Partial<Definition>): Bundle => ({ definition: {
    format: 1, name: 'scoped permissions', updates: ['after'], schema: { type: 'object' },
    initial: {}, rules: [], access: [], constraints: [], views: {}, functions: {}, actions: [], ...extra,
}, functions: {} });
const action = (id: string, effects: Action['effects']): Action => ({
    id, title: id, description: id, parameters: { type: 'object', properties: {}, additionalProperties: false },
    conversions: [], requires: lit(true), effects,
});
const derive = (id: string, path: string[], value: Rule['value'] = lit(2)): Rule => ({ id, description: id, path, value, kind: 'derive' });
const call = (id: string) => ({ action: id, params: {} });
const selection = (name: string, key: Json): Field => ({ of: { in: name, key: lit(key) }, path: ['n'] });

// A collection selector must not silently ignore a key and edit a fixed player.
test('fixed objects reject keyed references in both reads and writes', async () => {
    const base: Partial<Definition> = { initial: { hero: { n: 1 } }, scopes: { player: { at: ['hero'] } } };
    const field = selection('player', 'B');
    for (const effects of [[{ path: field, value: lit(0) }], [{ path: ['hero', 'n'], value: { get: field } }]]) {
        const issue = checkDefinition(bundle({ ...base, actions: [action('edit', effects)] })).diagnostics[0];
        assert.equal(issue.code, 'scope-target');
        assert.equal(issue.scope, 'player');
    }
    const edit = action('edit', [{ path: { of: 'who', path: ['n'] }, value: lit(3) }]);
    edit.parameters = { type: 'object', properties: { who: { target: ['player'] } }, required: ['who'] };
    const compiled = compileDefinition(bundle({ ...base, actions: [edit] }));
    const initial = accepted(await initialize(compiled));
    const correct = accepted(await settle(compiled, initial.state, [{ action: 'edit', params: { who: { scope: 'player' } } }]));
    assert.deepEqual(correct.state, { hero: { n: 3 } });
    const wrong = await settle(compiled, initial.state, [{ action: 'edit', params: { who: { scope: 'player', key: 'B' } } }]);
    assert.equal(wrong.diagnostics[0].code, 'action-parameters');
});

// Resolve declared source addresses without requiring a roster member to exist during compilation.
test('check selector-key references and record their read address without binding a member', async () => {
    const base: Partial<Definition> = { initial: { current: 'A', team: { A: { n: 1 } }, output: 0 }, scopes: { team: { each: ['team'] } } };
    const field = (of: string): Field => ({ of: { in: 'team', key: { get: { of, path: ['current'] } } }, path: ['n'] });
    const bad = bundle({ ...base, actions: [action('edit', [{ path: field('misspelled'), value: lit(0) }])] });
    assert.equal(checkDefinition(bad).diagnostics[0].code, 'scope-missing');
    const badKey = bundle({ ...base, actions: [action('edit', [{ path: selection('team', 0), value: lit(0) }])] });
    assert.equal(checkDefinition(badKey).diagnostics[0].code, 'scope-target');

    const edit = action('edit', [{ path: field('root'), value: lit(4) }]);
    const inactive = derive('out', ['output'], { op: 'if', args: [lit(false), { get: selection('team', 'absent') }, lit(7)] });
    const compiled = compileDefinition(bundle({ ...base, actions: [edit], rules: [inactive] }));
    assert.deepEqual(compiled.actions.get('edit')?.reads, [['current']]);
    const initial = accepted(await initialize(compiled));
    const changed = accepted(await settle(compiled, initial.state, [call('edit')]));
    assert.deepEqual(changed.state, { current: 'A', team: { A: { n: 4 } }, output: 7 });
});

// Alias names cannot hide writers to the same field, even with no current members.
test('known writer overlaps fail at definition check; disjoint fields do not conflict', () => {
    const left = derive('left', ['n']), right = derive('right', ['n']);
    const scopes = {
        first: { each: ['team'], use: { rules: [left] } },
        second: { each: ['team'], use: { rules: [right] } },
    };
    const base = { initial: { team: {} }, scopes };
    const issue = checkDefinition(bundle(base)).diagnostics[0];
    assert.equal(issue.code, 'rule-write-conflict');
    assert.deepEqual(new Set(issue.rules as string[]), new Set(['left', 'right']));
    const fixed = checkDefinition(bundle({ ...base, scopes: { first: scopes.first }, rules: [derive('fixed', ['team', 'A', 'n'])] })).diagnostics[0];
    assert.equal(fixed.code, 'rule-write-conflict');
    scopes.second.use.rules = [derive('right', ['m'])];
    assert.equal(checkDefinition(bundle(base)).ok, true);
});

// The exact selected address, not every possible member, determines whether a trigger hits a writer.
test('a trigger can update a selected writable member but cannot overwrite a derived member', async () => {
    const input = { op: 'set', path: ['active'], value: true };
    for (const current of ['A', 'B']) {
        const compiled = compileDefinition(bundle({
            initial: { active: false, current, team: { A: { n: 2 }, B: { n: 1 } } },
            scopes: { team: { each: ['team'] } }, access: [{ path: ['active'], direct: true, description: 'active' }],
            rules: [derive('fixed', ['team', 'A', 'n'])],
            triggers: [{ id: 'update', description: 'update', when: { get: ['active'] }, effects: [
                { path: { of: { in: 'team', key: { get: ['current'] } }, path: ['n'] }, value: lit(3) },
            ] }],
        }));
        const { state } = accepted(await initialize(compiled));
        const result = await settle(compiled, state, [input]);
        if (current === 'A') {assert.equal(result.diagnostics[0].code, 'derived-write');}
        else {assert.deepEqual(accepted(result).state, { active: true, current, team: { A: { n: 2 }, B: { n: 3 } } });}
    }
});

// Optional collection shells may be absent; members still require explicit structure operations.
for (const kind of ['each', 'items'] as const) {
    test(`optional ${kind} collection accepts an empty shell or its first explicit creation`, async () => {
        const path = ['hero', 'bag'], key = kind === 'each' ? 'ticket' : '0';
        const empty = kind === 'each' ? {} : [];
        const first = action('add-ticket', [{ create: { in: 'bag', ...(kind === 'each' ? { key: lit(key) } : {}) }, value: lit({}) }]);
        const forged = action('forge', [{ create: { in: 'bag', ...(kind === 'each' ? { key: lit(key) } : {}) }, value: lit({ n: 9 }) }]);
        const compiled = compileDefinition(bundle({ initial: { hero: {} }, actions: [first, forged],
            access: [{ path, direct: true, description: 'bag' }],
            scopes: { bag: { ...(kind === 'each' ? { each: path } : { items: path }), use: { rules: [derive('value', ['n'])] } } },
        }));
        const { state } = accepted(await initialize(compiled));
        const direct = { op: 'set', path, value: empty };
        const withShell = accepted(await settle(compiled, state, [direct], { stage: 'after' }));
        assert.deepEqual(withShell.state, { hero: { bag: empty } });
        const bag = kind === 'each' ? { [key]: { n: 2 } } : [{ n: 2 }];
        for (const start of [state, withShell.state]) {
            const created = accepted(await settle(compiled, start, [call('add-ticket')], { stage: 'after' }));
            assert.deepEqual(created.state, { hero: { bag } });
            assert.equal((await settle(compiled, created.state, [direct], { stage: 'after' })).diagnostics[0].code, 'scope-structure');
            assert.equal((await settle(compiled, start, [call('forge')])).diagnostics[0].code, 'derived-write');
        }
        const smuggled = await settle(compiled, state, [{ ...direct, value: bag }]);
        assert.equal(smuggled.diagnostics[0].code, 'scope-structure');
        assert.deepEqual(state, { hero: {} });
    });
}
