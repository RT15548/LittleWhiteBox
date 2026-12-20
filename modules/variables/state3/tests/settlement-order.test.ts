import test from 'node:test';
import assert from 'node:assert/strict';
import { compileDefinition } from '../definition/compile.js';
import { initialize, settle } from '../engine/settle.js';
import { getAt } from '../engine/data.js';
import type { Action, Definition, Expression, Json, JsonObject, Rule, Trigger } from '../types.js';

const literal = (value: Json): Expression => ({ literal: value });
const get = (...path: string[]): Expression => ({ get: path });
const op = (op: string, ...args: Expression[]): Expression => ({ op, args });
const effect = (path: string[], value: Json) => ({ path, value: literal(value) });
const set = (path: string[], value: Json) => ({ op: 'set', path, value });
const call = (action: string) => ({ action, params: {} });
const rule = (id: string, field: string, value: Expression, kind: Rule['kind'] = 'derive'): Rule =>
    ({ id, description: id, kind, path: [field], value });
const action = (id: string, effects: Action['effects']): Action => ({
    id, title: id, description: id, parameters: { type: 'object', properties: {}, additionalProperties: false },
    conversions: [], requires: literal(true), effects,
});
const trigger = (id: string, timing: Trigger['timing'], when: Expression, effects: Trigger['effects']): Trigger =>
    ({ id, timing, description: id, when, effects });

function card(initial: JsonObject, rules: Rule[], actions: Action[], triggers: Trigger[], direct: string[] = []) {
    const definition: Definition = {
        format: 1, name: 'Legacy settlement', updates: ['after'], schema: { type: 'object' }, initial, rules, actions, triggers,
        access: direct.map(key => ({ path: [key], direct: true, description: key })), constraints: [], views: {}, functions: {},
    };
    return compileDefinition({ definition, functions: {} });
}

async function play(compiled: ReturnType<typeof card>, input: JsonObject[]) {
    const opening = await initialize(compiled);
    assert.ok(opening.ok, JSON.stringify(opening.diagnostics));
    const result = await settle(compiled, opening.state, input, { stage: 'after' });
    assert.ok(result.ok, JSON.stringify(result.diagnostics));
    return result.state;
}

const healthRules = [
    rule('conditioned', 'conditioned', get('constitution')),
    rule('health-cap', 'maxHealth', get('conditioned')),
    rule('cap-health', 'health', op('min', get('health'), get('maxHealth')), 'correct'),
];
const permutations = healthRules.flatMap(first => healthRules.filter(second => second !== first)
    .map(second => [first, second, healthRules.find(third => third !== first && third !== second)!]));
const entries = ['first direct', 'direct after action', 'action', 'action trigger', 'batch trigger'] as const;

// A stale intermediate cap must not permanently discard health or its reward, regardless of which write queued the correction.
for (const rules of permutations) {
    for (const fields of [['health', 'constitution'], ['constitution', 'health']]) {
        for (const entry of entries) {
            test(`legacy full health and reward: ${entry}; rules ${rules.map(r => r.id).join(' / ')}; writes ${fields.join(' / ')}`, async () => {
                const upgrade = fields.map(field => effect([field], 100));
                const direct = fields.map(field => set([field], 100));
                const actions = [action('pulse', [effect(['started'], true)]), action('upgrade', upgrade)];
                const timing = entry === 'action trigger' ? 'action' : 'batch';
                const triggers = [trigger('full-health-reward', timing,
                    op('and', op('eq', get('health'), literal(100)), op('eq', get('health'), get('maxHealth')), op('not', get('reward'))),
                    [effect(['reward'], true)])];
                if (entry === 'action trigger' || entry === 'batch trigger') {
                    triggers.unshift(trigger('trigger-upgrade', timing, op('and', get('started'), op('not', get('upgraded'))),
                        [...upgrade, effect(['upgraded'], true)]));
                }
                const input: Record<typeof entry, JsonObject[]> = {
                    'first direct': direct,
                    'direct after action': [call('pulse'), ...direct],
                    action: [call('upgrade')],
                    'action trigger': [call('pulse')],
                    'batch trigger': [set(['started'], true)],
                };
                const compiled = card({ health: 50, constitution: 50, conditioned: 50, maxHealth: 50,
                    started: false, upgraded: false, reward: false }, rules, actions, triggers, [...fields, 'started']);
                const state = await play(compiled, input[entry]);
                assert.deepEqual([getAt(state, ['health']), getAt(state, ['maxHealth']), getAt(state, ['reward'])], [100, 100, true]);
            });
        }
    }
}

test('putting on winter clothes protects health when winter begins in the same action', async () => {
    const rules = [
        rule('exposure', 'health', op('if', get('winter'), op('min', get('health'), get('safeHealth')), get('health')), 'correct'),
        rule('cold-limit', 'safeHealth', op('if', get('insulated'), literal(100), literal(20))),
        rule('clothing-insulation', 'insulated', get('winterCoat')),
    ];
    const compiled = card({ health: 80, winter: false, winterCoat: false, insulated: false, safeHealth: 20 }, rules,
        [action('prepare-for-winter', [effect(['winter'], true), effect(['winterCoat'], true)])], []);
    const state = await play(compiled, [call('prepare-for-winter')]);
    assert.deepEqual([getAt(state, ['safeHealth']), getAt(state, ['health'])], [100, 80]);
});

test('appending the first ticket updates the array length field before the first-ticket reward', async () => {
    const rules = [rule('bag-length', 'ticketCount', get('tickets', 'length'))];
    const reward = trigger('first-ticket-reward', 'action', op('and', op('eq', get('ticketCount'), literal(1)), op('not', get('reward'))),
        [effect(['reward'], true)]);
    const compiled = card({ tickets: [], ticketCount: 0, reward: false }, rules,
        [action('receive-ticket', [effect(['tickets', '0'], 'admission')])], [reward]);
    const state = await play(compiled, [call('receive-ticket')]);
    assert.deepEqual([getAt(state, ['tickets']), getAt(state, ['ticketCount']), getAt(state, ['reward'])], [['admission'], 1, true]);
});
