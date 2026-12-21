import test from 'node:test';
import assert from 'node:assert/strict';
import { accepted, fixture } from './fixture.js';
import { getAt } from '../engine/data.js';
import type { Action, Bundle, Definition, Expression, Json, JsonObject, Rule } from '../types.js';

const get = (...path: string[]) => ({ get: path });
const literal = (value: Json) => ({ literal: value });
const op = (op: string, ...args: Expression[]) => ({ op, args });
const rule = (id: string, value: Expression, kind: Rule['kind'] = 'derive'): Rule =>
    ({ id, description: id, kind, value, path: [id] });
function card(initial: JsonObject, spec: Partial<Definition>): Bundle {
    return { definition: { format: 1, name: 'context', initial, updates: ['after'], schema: { type: 'object' },
        actions: [], rules: [], constraints: [], access: [], views: {}, functions: {}, ...spec }, functions: {} };
}
function action(id: string, properties: JsonObject, effects: Action['effects']): Action {
    return { id, title: id, description: id, parameters: { type: 'object', properties, required: Object.keys(properties), additionalProperties: false },
        requires: literal(true), conversions: [], effects };
}

for (const local of [false, true]) {
    test(`potion parameters reach ${local ? 'member' : 'player'} corrections, triggers see the derived flag and batch end clears it`, async () => {
        const host = fixture();
        const who = local ? ['team', 'A'] : [];
        const poisoned = { param: ['poisoned'] };
        const cap = rule('hp', op('min', get('hp'), op('if', poisoned, literal(50), literal(100))), 'correct');
        const drink = action('drink', { poisoned: { type: 'boolean' } }, [{ path: ['hp'], value: literal(90) }]);
        if (local) {drink.parameters = { type: 'object', required: ['poisoned', 'self'], additionalProperties: false,
            properties: { poisoned: { type: 'boolean' }, self: { target: ['team'] } } };}
        const initial: JsonObject = local ? { team: { A: { hp: 80 } } } : { hp: 80 };
        const transient = rule('active', op('if', poisoned, literal(true), literal(false)));
        const bundle = card({ ...initial, active: false, observed: false }, {
            ...(local ? { scopes: { team: { each: ['team'], use: { rules: [cap], actions: [drink] } } }, rules: [transient] }
                : { rules: [cap, transient], actions: [drink] }),
            triggers: [{ id: 'observe', timing: 'action', description: 'observe',
                when: op('and', get('active'), op('not', poisoned)), effects: [{ path: ['observed'], value: literal(true) }] }],
        });
        const start = accepted(await host.service.enable(bundle)).state;
        const use = (poisoned: boolean) => ({ action: 'drink', params: { poisoned, ...(local ? { self: 'A' } : {}) } });
        const result = accepted(await host.service.apply([use(false), use(true)]));
        assert.equal(getAt(result.state, [...who, 'hp']), 50);
        assert.equal(getAt(result.state, ['observed']), true);
        assert.equal(getAt(result.state, ['active']), false);
        const restored = fixture(); restored.load(host.saved());
        assert.deepEqual(accepted(await restored.service.undo()).state, start);
    });
}

test('a new dependency cycle rejects the selecting action even when both sides already have the same value', async () => {
    const host = fixture();
    const select = action('choose', { key: { type: 'string' } }, [{ path: ['choice'], value: { param: ['key'] } }]);
    const current = { of: { in: 'team', key: get('key') }, path: ['n'] };
    const bundle = card({ choice: 'A', key: 'A', team: { A: { n: 2 }, B: { n: 2 } }, score: 2 }, {
        scopes: { team: { each: ['team'] } }, actions: [select],
        rules: [rule('score', op('if', get('choice'), { get: current }, literal(0))),
            { ...rule('copy', get('score')), path: ['team', 'B', 'n'] }, rule('key', get('choice'))],
    });
    accepted(await host.service.enable(bundle));
    const saved = host.saved();
    const choose = (key: string) => ({ action: 'choose', params: { key } });
    const result = await host.service.apply([choose('B')]);
    assert.equal(result.ok, false);
    assert.equal(result.diagnostics[0].code, 'dependency-cycle');
    assert.deepEqual(new Set(result.diagnostics[0].rules as string[]), new Set(['score', 'copy']));
    assert.deepEqual(host.saved(), saved);
    assert.equal(getAt(accepted(await host.service.apply([choose('')])).state, ['score']), 0);
});
