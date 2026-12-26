import test from 'node:test';
import assert from 'node:assert/strict';
import type { Expression, Json } from '../types.js';
import { shop, literal, field } from './shop.js';
import { verify } from '../verification/runner.js';

const eq = (key: string, value: Expression) => ({ op: 'eq', args: [field(key), value] });
const filter = { action: 'filter', params: { age: 4 } };
const input = (action: string) => ({ action, params: {} });
const step = (input: Json[], ...success: Expression[]) => ({ stage: 'after', input, expect: { success } });
const unchanged = [{ check: eq('open', { before: ['open'] }), exceptActions: ['close'] }];
const cases = [
    { name: 'change filter', steps: [step([filter], eq('minimum', literal(40)))] },
    { name: 'receive', steps: [step([input('receive')], eq('pending', literal(2)))] },
];
const explore = { stage: 'after', actions: ['filter', 'receive'], limit: 1 };

// Separate routes can both pass while an unrelated edit closes the shop.
// Detect the loss, retain the exact submission, and retest the whole turn.
test('single successes expose an order-dependent rejection; a protected flag catches the silent change', async () => {
    const card = shop(), edit = card.definition.actions[0];
    edit.effects.push({ path: ['open'], value: literal(false) });
    const independent = await verify(card, { cases });
    assert.ok(independent.ok && !independent.exploration);
    const report = await verify(card, { cases, explore, details: true });
    const row = report.exploration!.trials[0];
    assert.deepEqual(report.coverage, independent.coverage);
    assert.deepEqual(report.exploration!.samples?.filter, filter);
    assert.deepEqual([row.a.phase, row.b.phase, row.ab.phase, row.ba.phase], ['success', 'success', 'rejected', 'success']);
    assert.deepEqual(row.review, ['combined-rejection', 'order-acceptance']);
    assert.equal(row.ab.diagnostic?.operation, 1);
    assert.equal(report.exploration!.uncovered.count, 1);
    const protectedRoute = await verify(card, { cases, invariants: unchanged });
    assert.equal(protectedRoute.cases[0].steps[0].checks?.find(c => c.invariant === 0)?.status, 'mismatch');
    const probes = { cases: cases.slice(1), invariants: unchanged, explore: { ...explore, samples: { filter: filter.params } } };
    const detected = await verify(card, probes);
    assert.equal(detected.cases[0].status, 'pass');
    assert.equal(detected.status, 'mismatch');
    assert.deepEqual(detected.exploration!.trials[0].a.violations, [0]);
    const turn = { cases: [{ name: 'reply and change preferences', steps: [
        step([input('reply'), filter, input('advance'), input('receive')], eq('minimum', literal(40)), eq('day', literal(1)), eq('pending', literal(2))),
    ] }], invariants: unchanged, explore };
    assert.equal((await verify(card, turn)).cases[0].status, 'mismatch');
    edit.effects.pop();
    assert.ok((await verify(card, probes)).ok);
    const fixed = await verify(card, turn);
    assert.ok(fixed.ok);
    assert.equal(fixed.exploration?.uncovered.count, 0);
    assert.deepEqual(fixed.exploration?.trials[0].review, []);
});

// A legitimate order constraint is evidence for the author, not a failed promise.
// Overstating coverage or mixing generated states into the route conceals defects.
test('intended refusals and different end states stay visible within the requested budget', async () => {
    const card = shop();
    const run = (actions: string[]) => verify(card, { cases, invariants: unchanged, explore: { ...explore, actions } });
    const legal = await run(['close', 'receive']);
    assert.ok(legal.ok);
    assert.equal(legal.exploration!.trials[0].ab.phase, 'rejected');
    const order = await run(['advance', 'reply', 'receive']);
    assert.ok(order.ok);
    const sample = order.exploration!;
    assert.equal(sample.trials.length, 1);
    assert.deepEqual(sample.trials[0].differentPaths, [['pending']]);
    assert.ok(sample.limited);
    assert.equal(sample.untried.count, 2);
    assert.equal(sample.samples, undefined);
    assert.equal((await verify(card, { cases, explore: { ...explore, limit: 33 } })).status, 'incomplete');
});

// One probe must expose the real order conflict even with an unrelated action
// listed first. A missed window would certify a turn that rejects the new order.
test('only the named action starts a during dependency through calculations and action triggers', async () => {
    for (const source of ['rule', 'when', 'effect']) {
        const card = shop(), d = card.definition;
        const during = { during: 'filter' };
        d.triggers = [
            { id: 'pause', description: 'pause', timing: 'action', when: field('editing'),
                effects: [{ path: ['open'], value: literal(false) }] },
            { id: 'outside', description: 'outside', timing: 'batch', when: { during: 'advance' },
                effects: [{ path: ['minimum'], value: literal(0) }] },
        ];
        if (source === 'rule') {
            d.rules.push({ id: 'edit', description: 'edit', kind: 'derive', path: ['editing'], value: during });
        } else {
            d.triggers.unshift({ id: 'edit', description: 'edit', timing: 'action', when: source === 'when' ? during : literal(true),
                effects: [{ path: ['editing'], value: source === 'effect' ? during : literal(true) }] });
        }
        const report = await verify(card, { cases, explore: { ...explore, actions: ['advance', 'filter', 'receive'] } });
        const row = report.exploration!.trials[0];
        assert.deepEqual(row.actions, ['filter', 'receive']);
        assert.deepEqual([row.ab.phase, row.ba.phase], ['rejected', 'success']);
        assert.ok(row.review.includes('combined-rejection'));
    }
});

// Reusing a card-only annotation as a model operand would falsely certify an
// impossible submission. Genuine notes and raw conversion inputs must survive.
test('exploration validates model operands before accepting a route as a sample', async () => {
    const card = shop();
    const route = (item: Json) => [{ name: 'filter', steps: [step([item], eq('minimum', literal(40)))] }];
    const mixed = route({ ...filter, path: ['minimum'] });
    assert.ok((await verify(card, { cases: mixed })).ok);
    const rejected = await verify(card, { cases: mixed, explore });
    const issue = rejected.cases[0].steps[0].result?.diagnostics?.[0];
    assert.equal(issue?.code, 'model-submission');
    assert.equal(issue?.reason, 'conflicting-operands');
    assert.deepEqual(rejected.exploration?.missingSamples, ['filter']);
    assert.equal(rejected.exploration?.trials.length, 0);
    const noted = { ...filter, reason: 'raise minimum' };
    const valid = await verify(card, { cases: route(noted), explore, details: true });
    assert.ok(valid.ok);
    assert.deepEqual(valid.exploration?.samples?.filter, noted);
});

// Missing parameters, wrong stages and preparation from a different submission
// cannot certify a batch. Trial data must stay isolated from the host.
test('exploration reports missing evidence instead of borrowing inputs from another stage or batch', async () => {
    const card = shop();
    card.definition.updates = ['before', 'after'];
    for (const item of card.definition.actions) {item.stages = ['after'];}
    card.definition.actions[0].stages = ['before', 'after'];
    card.definition.actions[2].stages = ['before'];
    const other = [{ name: 'before', steps: [{ ...cases[0].steps[0], stage: 'before' }] }];
    const missing = await verify(card, { cases: other, explore });
    assert.equal(missing.status, 'incomplete');
    assert.deepEqual(missing.exploration?.missingSamples, ['filter']);
    assert.equal((await verify(card, { cases, explore: { ...explore, actions: ['close', 'receive'] } })).diagnostics[0].code, 'action-other-stage');
    card.definition.extensions = { scripts: { prepare: { enabled: true, title: 'Eligibility', description: 'Eligibility' } } };
    card.scripts = { prepare: 'throw new Error("host")' };
    card.definition.actions[1].requires = { prepared: ['eligible'] };
    const prepared = { eligible: true };
    const routes = [cases[0], { name: 'prepared', steps: [{ ...cases[1].steps[0], prepared }] }];
    const gap = await verify(card, { cases: routes, explore });
    assert.equal(gap.cases[1].status, 'pass');
    assert.equal(gap.status, 'incomplete');
    assert.equal(gap.exploration?.trials[0].b.diagnostic?.code, 'prepared-missing');
    assert.ok((await verify(card, { cases: routes, explore: { ...explore, prepared } })).ok);
});
