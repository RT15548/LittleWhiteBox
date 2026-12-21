import test from 'node:test';
import assert from 'node:assert/strict';
import type { Bundle, Expression, Json } from '../types.js';
import { compileDefinition } from '../definition/compile.js';
import { trySettlement } from '../engine/settle.js';
import { checkRules, verify } from '../verification/runner.js';
import { inspectDefinition } from '../definition/inspection.js';
import { equipmentExample } from '../definition/example.js';
import { accepted, fixture } from './fixture.js';

const literal = (literal: Json): Expression => ({ literal });
const op = (op: string, ...args: Expression[]): Expression => ({ op, args });
const score = { get: ['score'] };
const prior = { before: ['score'] };
const plus = (base: Expression) => op('add', base, literal(10));
const object = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const number = { type: 'integer' };
function reward(field = 'health', comparison = 'eq'): Bundle {
    return { functions: {}, definition: {
        format: 1, name: 'reward', updates: ['after'], schema: object({ hero: object({ health: number }), score: number }),
        initial: { hero: { health: 40 }, score: 0 }, views: {}, access: [], functions: {}, rules: [], constraints: [],
        actions: [{ id: 'assess', title: 'assess', description: 'assess', parameters: object({ hp: number }), conversions: [],
            requires: literal(true), effects: [{ path: ['hero', 'health'], value: { param: ['hp'] } }] }],
        triggers: [{ id: 'reward', description: 'reward', timing: 'action',
            when: op(comparison, { get: ['hero', field] }, literal(40)), effects: [{ path: ['score'], value: literal(10) }] }],
    } };
}

const step = (hp: number, ...success: Expression[]) => ({
    stage: 'after', input: [{ action: 'assess', params: { hp } }], expect: { success },
});
const cases = (start: number, awards: number[]) => [39, 40, 41].map((hp, i) => ({
    name: String(hp), state: { hero: { health: 40 }, score: start },
    steps: [step(hp, op('eq', score, awards[i] ? plus(prior) : prior))],
}));

test('P01: equal final scores distinguish a skipped read from a typo; independent expectations catch both directions', async () => {
    for (const [cmp, awards] of [['eq', [0, 10, 0]], ['ne', [10, 0, 10]]] as const) {
        const request = { cases: cases(0, [...awards]) };
        for (const field of ['health', 'heath']) {
            const card = reward(field, cmp);
            const compiled = compileDefinition(card);
            const report = await verify(card, request);
            assert.equal(report.ok, field === 'health');
            const basic = await checkRules(card);
            assert.ok(basic.ok);
            assert.deepEqual(report.warnings, basic.warnings ?? []);
            assert.equal(report.warnings.length, field === 'health' ? 0 : 1);
            if (field === 'heath') {
                const [issue] = report.warnings;
                assert.equal(issue.rule, 'reward');
                assert.deepEqual(issue.origin, ['triggers', '0', 'when', 'args', '0', 'get']);
                assert.deepEqual(issue.candidates, ['health']);
                assert.ok(report.cases.every(c => c.steps[0].evidence?.samples.some(s =>
                    s.first.kind === 'read' && (s.first.value as { missing?: boolean })?.missing)));
            }
            for (const [i, scenario] of request.cases.entries()) {
                const old = await trySettlement(compiled, scenario.steps[0].input, { stage: 'after', state: scenario.state });
                assert.ok(old.ok);
                const actual = report.cases[i].steps[0];
                assert.equal(actual.result?.ok, true);
                assert.deepEqual(actual.result?.changes, old.changes);
                assert.equal(actual.status, i === 1 && field === 'heath' ? 'mismatch' : 'pass');
            }
        }
    }
    const skipped = reward('heath'), trigger = skipped.definition.triggers![0];
    trigger.when = op('and', literal(false), trigger.when);
    const report = await verify(skipped, { cases: cases(0, [0, 10, 0]) });
    assert.ok(report.cases.every(c => !c.steps[0].evidence?.samples.some(s => s.first.from === 'get')));
    assert.ok(report.coverage.some(site => site.at.join('.') === 'triggers.0.when.args.1' && !site.hits));
});

test('P02: empty collections and every fixed candidate use declared structure; unknown and temporary sources stay legal', async () => {
    const card = reward(), d = card.definition, member = object({ health: number });
    d.initial = { party: {} }; d.actions = []; delete d.triggers;
    d.scopes = { person: { each: ['party'], use: { constraints: [
        { id: 'check', description: 'check', test: op('ne', { get: ['heath'] }, literal(0)) },
    ] } } };
    const dictionary = { type: 'object', additionalProperties: member };
    d.schema = object({ party: dictionary });
    const report = await verify(card, { cases: [{ name: 'empty', steps: [{ stage: 'after', input: [], expect: { success: [literal(true)] } }] }] });
    assert.ok(report.ok); assert.equal(report.warnings.length, 1);
    assert.ok(report.coverage.some(site => site.empty > 0 && !site.hits));
    d.schema = object({ party: object({ A: member, B: member }) });
    assert.equal(inspectDefinition(card).warnings.length, 1);
    for (const allowed of [
        { ...object({ heath: number }), required: [] }, { type: 'object' }, { allOf: [object({ heath: number })] },
        { type: 'object', additionalProperties: false, patternProperties: { '^he': number } },
    ]) {
        d.schema = object({ party: object({ A: member, B: allowed }) });
        assert.deepEqual(inspectDefinition(card).warnings, []);
    }
    d.schema = { ...object({ party: { type: 'object', additionalProperties: { $ref: '#/definitions/member' } } }),
        definitions: { member: object({ heath: number }) } };
    assert.deepEqual(inspectDefinition(card).warnings, []);
    const temporary = reward('heath');
    temporary.definition.actions[0].effects.push({ path: ['hero', 'heath'], value: literal(40) });
    temporary.definition.triggers![0].effects.push({ path: ['hero'], value: literal({ health: 40 }) });
    const scratch = await verify(temporary, { cases: [{ name: 'scratch', steps: [step(40, op('eq', score, literal(10)))] }] });
    assert.ok(scratch.ok); assert.deepEqual(scratch.warnings, []);
    d.initial = { a: { health: '40' }, b: { health: 40 } };
    d.scopes = { a: { at: ['a'], use: 'entry' }, b: { at: ['b'], use: 'entry' } };
    d.locals = { entry: { constraints: [{ id: 'limit', description: 'limit', test: op('eq', { get: ['health'] }, literal(40)) }] } };
    const text = object({ health: { type: 'string' } });
    d.schema = object({ a: text, b: member });
    assert.deepEqual(inspectDefinition(card).warnings, []);
    d.initial.b = { health: '40' }; d.schema = object({ a: text, b: text });
    // Comparison is legal even if the two domains never intersect.
    assert.deepEqual(inspectDefinition(card).warnings, []);
});

test('P03: an assignment only passes at zero; use the same delta for a nonzero world', async () => {
    const request = { cases: [0, 7].flatMap(start => cases(start, [0, 10, 0])) };
    const card = reward();
    const wrong = await verify(card, request);
    assert.deepEqual(wrong.cases.map(c => c.status), ['pass', 'pass', 'pass', 'pass', 'mismatch', 'pass']);
    assert.deepEqual(wrong.cases[4].steps[0].checks![0].actual, { value: false, operands: [10, 17],
        reads: [{ from: 'get', path: ['score'], value: 10 }, { from: 'before', path: ['score'], value: 7 }] });
    card.definition.triggers![0].effects[0].value = plus(score);
    const loop = await verify(card, { cases: [request.cases[4]] });
    assert.equal(loop.status, 'mismatch');
    assert.equal(loop.cases[0].steps[0].result?.diagnostics?.[0].code, 'trigger-limit');
    card.definition.actions[0].effects.push({ path: ['score'], value: op('if', op('eq', { param: ['hp'] }, literal(40)), plus(score), score) });
    delete card.definition.triggers;
    const fixed = await verify(card, request);
    assert.ok(fixed.ok); assert.notEqual(fixed.version, wrong.version);
    assert.ok(!fixed.coverage.some(site => site.at.includes('triggers')));
});

test('P01/P02: a supplied temporary key resolves the read but must be removed before validation', async () => {
    for (const array of [false, true]) {
        const card = reward(), d = card.definition, member = object({ health: number });
        const collection = array ? { type: 'array', items: member } : { type: 'object', additionalProperties: member };
        d.initial = { party: array ? [] : {} }; d.schema = object({ party: collection }); delete d.triggers;
        d.scopes = { person: { ...(array ? { items: ['party'] } : { each: ['party'] }), use: {
            constraints: [{ id: 'check', description: 'check', test: op('ne', { get: ['heath'] }, literal(0)) }],
        } } };
        const base = d.actions[0], create = { in: 'person', ...(array ? {} : { key: literal('A') }) };
        const inspect = (effects: typeof base.effects, parameters = object({})) => {
            d.actions = [{ ...base, parameters, effects }];
            return inspectDefinition(card).warnings.map(w => w.code);
        };
        const warning = ['unresolved-field'];
        assert.deepEqual(inspect([{ remove: { of: 'who' } }], object({ who: { target: ['person'] } })), warning);
        assert.deepEqual(inspect([{ create, value: literal({ health: 40 }) }]), warning);
        assert.deepEqual(inspect([{ create, value: literal({ health: 40, heath: 1 }) }]), ['assignment-constraint']);
        const result = await trySettlement(compileDefinition(card), [{ action: base.id, params: {} }], { stage: 'after' });
        assert.equal(result.diagnostics[0].code, 'state-schema');
        assert.deepEqual(inspect([{ create, value: { param: ['new'] } }], object({ new: member })), warning);
        assert.deepEqual(inspect([{ create, value: { param: ['new'] } }], object({ new: { type: 'object' } })), []);
    }
    const card = reward('heath'), effects = card.definition.actions[0].effects;
    effects[0] = { path: ['hero'], value: literal({ health: 40 }) };
    assert.equal(inspectDefinition(card).warnings.length, 1);
    effects[0].value = literal({ health: 40, heath: 1 });
    assert.deepEqual(inspectDefinition(card).warnings.map(i => [i.constraint?.keyword, i.path]), [['additionalProperties', ['hero', 'heath']]]);
    card.definition.triggers![0].when = op('eq', { before: ['hero', 'heath'] }, literal(40));
    assert.deepEqual(inspectDefinition(card).warnings.map(i => i.code), ['assignment-constraint', 'unresolved-field']);
    effects[0].value = literal({ health: 40, heath: 40 });
    card.definition.triggers![0].when = op('eq', { get: ['hero', 'heath'] }, literal(40));
    card.definition.triggers![0].effects.push({ path: ['hero'], value: literal({ health: 40 }) });
    const repaired = await verify(card, { cases: [{ name: 'scratch', steps: [step(40, op('eq', score, literal(10)))] }] });
    assert.equal(repaired.status, 'pass');
    assert.deepEqual(repaired.warnings, []);
});

// A later writer cannot rescue an earlier misspelling (silent missed rewards).
test('calculate can supply a temporary batch field, never a prior action read', () => {
    const card = reward('heath'), d = card.definition;
    d.extensions = { scripts: { calculate: { title:'test', description:'test', enabled:true } } };
    card.scripts = { calculate: '() => []' };
    d.actions[0].requires = d.triggers![0].when;
    const warnings = () => new Set(inspectDefinition(card).warnings.map(issue => (issue.origin as string[])[0]));
    assert.deepEqual(warnings(), new Set(['triggers', 'actions']));
    d.triggers![0].timing = 'batch';
    card.scripts.calculate = '() => [{op:"set",path:["hero","heath"],value:40}]';
    d.triggers![0].effects = [{path:['hero'], value:literal({health:40})}];
    assert.deepEqual(warnings(), new Set(['actions']));
});

function partyReward() {
    const card = reward(), d = card.definition, member = object({ n: number, double: number });
    d.initial.people = [];
    d.schema = object({ hero: object({ health: number }), score: number, people: { type: 'array', items: member } });
    d.scopes = { person: { items: ['people'], use: { rules: [{ id: 'double', kind: 'derive', description: 'double',
        path: ['double'], value: op('multiply', { get: ['n'] }, literal(2)) }] } } };
    return card;
}

test('P03/P05: unrelated recalculation cannot evict the reward decision or affect the verdict', async () => {
    const card = partyReward();
    const trial = cases(7, [0, 10, 0])[1];
    for (const size of [1, 100, 1000]) {
        const state = { ...trial.state, people: Array.from({ length: size }, (_, n) => ({ n, double: 0 })) };
        for (const details of [false, true]) {
            const report = await verify(card, { cases: [{ ...trial, state }], details });
            assert.equal(report.status, 'mismatch');
            const { count, samples, omitted } = report.cases[0].steps[0].evidence!;
            assert.equal(samples.reduce((sum, group) => sum + group.count, omitted), count);
            assert.ok(samples.length <= (details ? 256 : 32));
            const rewardEvents = samples.filter(item => (item.first.at as string[])?.[0] === 'triggers');
            for (const kind of ['read', 'evaluate', 'write']) {
                assert.ok(rewardEvents.some(item => item.first.kind === kind), kind);
            }
        }
    }
});

test('P03: missing reads, incomplete inputs and malformed expectations never pass; inactive branches stay lazy', async () => {
    const card = reward(), miss = { get: ['absent'] };
    const run = (...success: unknown[]) => verify(card, { cases: [{ name: 'check', steps: [
        { stage: 'after', input: [], expect: { success } },
    ] }] });
    for (const assertion of [op('eq', miss, miss), op('ne', miss, literal(0)), score]) {
        assert.equal((await run(assertion)).status, 'incomplete');
    }
    assert.ok((await run(op('or', literal(true), miss), { path: ['absent'], exists: false }, { path: ['score'], exists: true })).ok);
    for (const request of [{ cases: [] }, { cases: [{ name: 'case', steps: [] }] },
        { cases: [{ ...cases(0, [])[0], opening: 0 }] }, { cases: cases(0, []), extra: true }]) {
        assert.equal((await verify(card, request)).status, 'incomplete');
    }
    assert.equal((await run(op('eq', score))).diagnostics[0].code, 'expression-arity');
    assert.equal((await run()).status, 'incomplete');
    const invalid = await verify(card, { cases: [{ ...cases(0, [])[0], state: { score: 0 } }] });
    assert.equal(invalid.cases[0].diagnostics?.[0].code, 'verification-state');
    assert.equal(invalid.cases[0].steps[0].skipped, 'state');
    card.scripts = { prepare: '() => ({ready:true})' };
    card.definition.extensions = { scripts: { prepare: { enabled: true, title: 'ready', description: 'ready' } } };
    card.definition.actions[0].requires = { prepared: ['ready'] };
    const trial = cases(0, [])[0], action = trial.steps[0];
    const missing = await verify(card, { cases: [trial] });
    assert.equal(missing.status, 'incomplete');
    assert.equal(missing.cases[0].steps[0].result?.diagnostics?.[0].code, 'prepared-missing');
    assert.ok((await verify(card, { cases: [{ ...trial, steps: [{ ...action, prepared: { ready: true } }] }] })).ok);
});

test('P04: an expected refusal consumes no money; equal diagnostic codes do not hide the wrong reason', async () => {
    const card = reward(), d = card.definition;
    const balance = { get: ['balance'] }, stock = { get: ['stock'] };
    d.initial = { balance: 8, stock: 1 }; d.schema = object({ balance: number, stock: number }); delete d.triggers;
    const action = d.actions[0];
    Object.assign(action, { id: 'buy', parameters: object({}), requires: op('and',
        op('gte', balance, literal(5)), op('gte', stock, literal(1))),
    effects: [{ path: ['balance'], value: op('subtract', balance, literal(5)) }] });
    const buy = { action: 'buy', params: {} };
    const refusal = { stage: 'after', input: [buy, buy], expect: { reject: [{ code: 'action-precondition', action: 'buy',
        operation: 1, condition: { left: { path: ['balance'] }, operator: 'gte', right: { value: 5 } } }] } };
    const valid = { stage: 'after', input: [buy], expect: { success: [op('eq', balance, literal(3))] } };
    const single = { ...refusal, input: [buy], expect: { reject: [{ ...refusal.expect.reject[0], operation: 0 }] } };
    const report = await verify(card, { cases: [
        { name: 'stock', state: { balance: 8, stock: 0 }, steps: [single, valid] },
        { name: 'rollback', steps: [refusal, valid, single] },
    ] });
    assert.equal(report.cases[0].status, 'mismatch');
    assert.equal(report.cases[0].steps[1].skipped, 'previous-step');
    assert.equal(report.cases[1].status, 'pass');
    assert.equal(report.cases[1].steps[0].result?.ok, false);
});

test('P03: missing preparation cannot certify a reward or a refusal; only executed consumers need data', async () => {
    const card = reward(), action = card.definition.actions[0];
    const meta = { enabled: true, title: 'prepare', description: 'check' };
    card.definition.extensions = { scripts: { prepare: meta } };
    card.scripts = { prepare: 'return {flags:{blocked:true}};' };
    action.requires = op('ne', { prepared: ['flags', 'blocked'] }, literal(true));
    const award = step(40, op('eq', score, literal(10)));
    const refusal = { ...award, expect: { reject: [{ code: 'action-precondition' }] } };
    const run = (...steps: unknown[]) => verify(card, { cases: [{ name: 'reward', steps }] });
    const missing = await run({ ...award, prepared: { flags: {} } }, award);
    assert.equal(missing.cases[0].steps[0].status, 'incomplete');
    const requirement = missing.coverage.find(site => site.at.at(-1) === 'requires')!;
    assert.equal(requirement.byPhase.incomplete?.yes, 1);
    assert.equal(requirement.byPhase.success, undefined);
    assert.equal(missing.status, 'incomplete');
    assert.equal(missing.cases[0].steps[0].result?.ok, true);
    assert.deepEqual(missing.cases[0].steps[0].checks?.[0].issue?.path, ['flags', 'blocked']);
    assert.equal(missing.cases[0].steps[1].skipped, 'previous-step');
    for (const blocked of [0, false, null, '']) {
        assert.ok((await run({ ...award, prepared: { flags: { blocked } } })).ok);
    }
    assert.ok((await run({ ...refusal, prepared: { flags: { blocked: true } } })).ok);
    action.requires = op('not', action.requires);
    assert.equal((await run({ ...refusal, prepared: {} })).status, 'incomplete');
    action.requires = op('or', literal(true), action.requires);
    assert.ok((await run(award)).ok);
    card.definition.extensions.scripts!.calculate = meta;
    card.scripts.calculate = 'input => input.prepared?.flags?.blocked ? [{op:"set",path:["score"],value:0}] : []';
    assert.equal((await run(award)).status, 'incomplete');
    assert.equal((await run({ ...award, prepared: { flags: { blocked: true } } })).status, 'mismatch');
    assert.ok((await run({ ...award, prepared: null })).ok);
    action.requires = literal(false);
    assert.ok((await run(refusal)).ok);
});

test('R08: a verification cannot inject a host result that a real settlement cannot receive', async () => {
    const card = reward(), meta = { enabled: true, title: 'test', description: 'test' };
    const scripts = { calculate: 'input => input.prepared === null ? [] : [{op:"set",path:["score"],value:10}]' };
    const valid = step(39, op('eq', score, literal(0)));
    const fake = step(39, op('eq', score, literal(10)));
    for (const disabled of [false, true]) {
        card.definition.extensions = { scripts: { calculate: meta, ...(disabled ? { prepare: { ...meta, enabled: false } } : {}) } };
        card.scripts = disabled ? { ...scripts, prepare: 'return {ready:true};' } : scripts;
        const host = fixture();
        accepted(await host.service.enable(card));
        const actual = accepted(await host.service.apply(valid.input, { stage: 'after' }));
        const request = { details: true, cases: [
            ...[{}, false, 0, '', { ready: true }].map(prepared => ({ name: 'injected', steps: [{ ...fake, prepared }, valid] })),
            { name: 'real', steps: [valid, { ...valid, prepared: null }] },
        ] };
        const r = await verify(card, request);
        for (const c of r.cases.slice(0, -1)) {
            assert.equal(c.steps[0].status, 'incomplete');
            assert.equal(c.status, 'incomplete');
            assert.equal(c.steps[0].checks?.[0].issue?.code, 'verification-prepared-unavailable');
            assert.equal(c.steps[0].result, undefined);
            assert.equal(c.steps[1].skipped, 'previous-step');
        }
        assert.equal(r.cases.at(-1)?.status, 'pass');
        for (const s of r.cases.at(-1)!.steps) {
            assert.ok(s.result?.ok);
            assert.deepEqual(s.result.state, actual.state);
        }
    }
});

test('R09: refusal operands distinguish current fields, batch-start fields and non-field inputs', async () => {
    const card = reward(), action = card.definition.actions[0];
    const inputs: [Expression, string[]][] = [
        [score, ['pass', 'mismatch']], [prior, ['mismatch', 'pass']],
        [{ param: ['hp'] }, ['mismatch', 'mismatch']], [literal(0), ['mismatch', 'mismatch']],
    ];
    for (const [operand, expected] of inputs) {
        action.requires = op('eq', operand, literal(50));
        const trials = [false, true].map(before => ({ name: String(before), steps: [{
            ...step(39), expect: { reject: [{ code: 'action-precondition', condition: { left: { before } } }] },
        }] }));
        const r = await verify(card, { cases: trials });
        assert.deepEqual(r.cases.map(c => c.status), expected);
    }
});

test('R10: opening, rejection and success are counted by execution, independently of expectation', async () => {
    const card = reward();
    card.definition.constraints = [{ id: 'healthy', description: 'healthy',
        test: op('gte', { get: ['hero', 'health'] }, literal(40)) }];
    const refusal = { ...step(39), expect: { reject: [{ code: 'constraint', rule: 'healthy' }] } };
    const run = (...steps: unknown[]) => verify(card, { cases: [{ name: 'one', steps }] });
    const first = await run(refusal);
    assert.ok(first.ok);
    const at = (report: typeof first) => report.coverage.find(site => site.at.join('.') === 'constraints.0.test')!;
    const counts = at(first);
    assert.deepEqual([counts.yes, counts.no], [1, 1]);
    assert.equal(counts.byPhase.opening?.yes, 1);
    assert.equal(counts.byPhase.rejected?.no, 1);
    assert.equal(counts.byPhase.success, undefined);
    const mixed = await run(refusal, step(41, literal(false)));
    assert.equal(mixed.status, 'mismatch');
    assert.equal(at(mixed).byPhase.success?.yes, 1);
    assert.equal(at(mixed).byPhase.rejected?.no, 1);
});

test('P04: parameters match all and only the requested causes, independently of diagnostic order', async () => {
    const card = reward(), action = card.definition.actions[0];
    const minimum = { path: ['hp'], keyword: 'minimum', params: { limit: 1 } };
    const missing = { path: ['to'], keyword: 'required' };
    async function run(lower: number, to: boolean, parameters: unknown[]) {
        action.parameters = object({ hp: { ...number, minimum: lower }, ...(to ? { to: { type: 'string' } } : {}) });
        const reason = { code: 'action-parameters', operation: 0, action: 'assess', parameters };
        return (await verify(card, { cases: [{ name: 'hp', steps: [{ ...step(0), expect: { reject: [reason] } }] }] })).status;
    }
    assert.equal(await run(1, false, [minimum]), 'pass');
    assert.equal(await run(5, false, [minimum]), 'mismatch');
    assert.equal(await run(0, true, [minimum]), 'mismatch');
    assert.equal(await run(1, true, [minimum]), 'mismatch');
    assert.equal(await run(1, true, [minimum, missing]), 'pass');
    assert.equal(await run(1, true, [missing, minimum]), 'pass');
    assert.equal(await run(1, true, [missing, missing]), 'mismatch');
});

test('P04: nested alternatives match selected evidence while game values must match exactly', async () => {
    const card = reward(), action = card.definition.actions[0];
    const compare = (path: string[], value: Json) => ({ operator: 'eq', left: { path }, right: { value } });
    const missing = compare(['score'], 5), hp = compare(['hero', 'health'], 5);
    const condition = { kind: 'any', conditions: [{ conditions: [hp, missing] }, compare(['hero'], { health: 5 })] };
    async function run(needed: Json) {
        action.requires = op('or', op('eq', { get: ['hero'] }, literal(needed)),
            op('or', op('eq', score, literal(5)), op('eq', { get: ['hero', 'health'] }, literal(5))));
        return (await verify(card, { cases: [{ name: 'any', steps: [
            { ...step(40), expect: { reject: [{ code: 'action-precondition', condition }] } },
        ] }] })).status;
    }
    assert.equal(await run({ health: 5 }), 'pass');
    assert.equal(await run({ health: 5, extra: true }), 'mismatch');
    action.requires = op('eq', { get: ['hero'] }, literal({ health: 5, extra: true }));
    const reject = [{ code: 'action-precondition', condition: compare(['hero'], { health: 5 }) }];
    assert.equal((await verify(card, { cases: [{ name: 'object', steps: [{ ...step(40), expect: { reject } }] }] })).status, 'mismatch');
});

test('P04/P05: before belongs to the batch, and evidence distinguishes unchanged writes and overwritten writes', async () => {
    const card = reward(), d = card.definition;
    delete d.triggers;
    d.actions[0].effects = [{ path: ['score'], value: plus(prior) }];
    const once = step(40, op('eq', score, plus(prior)));
    const double = { ...once, input: [...once.input, ...once.input] };
    const report = await verify(card, { cases: [{ name: 'together', steps: [double] }, { name: 'apart', steps: [once, once] }] });
    assert.ok(report.ok);
    const writes = report.cases[0].steps[0].evidence!.samples.filter(s => s.first.kind === 'write');
    assert.deepEqual(writes.map(s => [s.first.operation, s.first.changed]), [[0, true], [1, false]]);
    const starter = equipmentExample();
    const input = [{ op: 'set', path: ['hero', 'health'], value: 150 }];
    const old = await trySettlement(compileDefinition(starter), input, { stage: 'after' });
    const trial = await verify(starter, { details: true, cases: [{ name: 'cap', steps: [{ stage: 'after', input,
        expect: { success: [op('eq', { get: ['hero', 'health'] }, literal(100))] } }] }] });
    assert.ok(trial.ok);
    const result = trial.cases[0].steps[0];
    assert.deepEqual(result.result, old);
    assert.deepEqual(result.evidence!.samples.filter(s => s.first.kind === 'write' &&
        String(s.first.path) === 'hero,health').map(s => [s.first.after, s.count]), [[150, 1], [100, 1]]);
});

test('R11: queued cancellation reaches ordinary work between routes and between steps of one route', async () => {
    const card = partyReward(), trial = cases(0, [0, 10, 0])[0];
    const state = { ...trial.state, people: Array.from({ length: 1000 }, (_, n) => ({ n, double: 0 })) };
    const one = { ...trial, state };
    for (const routes of [Array(6).fill(one), [{ ...one, steps: Array(6).fill(one.steps[0]) }]]) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 0);
        const report = await verify(card, { cases: routes }, controller.signal);
        clearTimeout(timer);
        assert.equal(report.status, 'incomplete');
        assert.equal(report.diagnostics[0].code, 'cancelled');
        const steps = report.cases.flatMap(c => c.steps);
        assert.equal(steps[0].status, 'pass');
        assert.equal(steps.at(-1)?.skipped, 'interrupted');
    }
});

test('P05/P06: keep the first completed trial when a later trigger chain is cancelled; never publish or reuse evidence', async () => {
    const card = reward(), request = { cases: cases(0, [0, 10, 0]) };
    card.definition.triggers![0].effects[0].value = plus(score);
    const snapshot = structuredClone({ card, request });
    const controller = new AbortController();
    const pending = verify(card, request, controller.signal);
    // The engine explicitly yields to the event loop after 16 trigger rounds.
    const timer = setTimeout(() => controller.abort(), 0);
    const report = await pending;
    clearTimeout(timer);
    assert.equal(report.status, 'incomplete');
    assert.equal(report.diagnostics[0].code, 'cancelled');
    assert.deepEqual(report.cases.map(c => c.status), ['pass', 'incomplete', 'incomplete']);
    const sample = report.cases[1].steps[0].evidence?.samples.find(s => s.first.kind === 'write' && s.first.source === 'trigger');
    assert.ok(sample && sample.count > 1 && sample.last);
    assert.equal(sample.first.round, 0);
    assert.equal(sample.last.round, sample.count - 1);
    assert.ok(report.coverage.some(site => site.byPhase.incomplete?.hits));
    assert.deepEqual({ card, request }, snapshot);
    assert.deepEqual((await verify(card, request, controller.signal)).coverage, []);
});
