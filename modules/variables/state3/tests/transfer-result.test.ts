import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { compileDefinition } from '../definition/compile.js';
import { settle } from '../engine/settle.js';
import { verify } from '../verification/runner.js';
import { showResult } from '../ui/result.js';
import type { Bundle, Expression, Json } from '../types.js';

const literal = (value: Json): Expression => ({ literal: value });
const op = (op: string, ...args: Expression[]): Expression => ({ op, args });
const testBalance = { get: ['accounts', '甲.一', 'balance'] };
const transfer = (amount: number, audit = false) => [{ action: 'transfer', params: { from: '甲.一', to: '乙', amount, audit } }];

function bank(): Bundle {
    const from = { of: 'from', path: ['balance'] }, to = { of: 'to', path: ['balance'] };
    return { functions: {}, definition: {
        format: 1, name: 'Bank', updates: ['after'], initial: { accounts: { '甲.一': { balance: 4 }, 乙: { balance: 0 } }, audit: false },
        schema: { type: 'object', properties: { accounts: { type: 'object', additionalProperties: {
            type: 'object', properties: { balance: { type: 'number', title: '余额' } },
        } } } },
        scopes: { account: { each: ['accounts'] } }, rules: [], access: [], views: {}, functions: {},
        constraints: [{ id: 'funds', description: '余额不足', test: op('and', op('gte', testBalance, literal(0)),
            op('or', op('not', { get: ['audit'] }), { get: { of: { in: 'account', key: literal('未开户') }, path: ['balance'] } })) }],
        actions: [{ id: 'transfer', title: '转账', description: 'Transfer the amount', conversions: [], requires: literal(true),
            parameters: { type: 'object', required: ['from', 'to', 'amount', 'audit'], additionalProperties: false,
                properties: { from: { target: ['account'] }, to: { target: ['account'] }, amount: { type: 'number' }, audit: { type: 'boolean' } } },
            effects: [{ path: from, value: op('subtract', { get: from }, { param: ['amount'] }) },
                { path: to, value: op('add', { get: to }, { param: ['amount'] }) }, { path: ['audit'], value: { param: ['audit'] } }],
        }],
    } };
}

function view(t: TestContext) {
    const { document } = parseHTML('<html><body><main></main></body></html>');
    const previous = globalThis.document;
    globalThis.document = document;
    t.after(() => { globalThis.document = previous; });
    return document.querySelector('main')!;
}

// Failure metadata must not inspect state that the rule itself never read.
test('a transfer with insufficient funds retains its constraint and actual evidence', async t => {
    const compiled = compileDefinition(bank()), start = structuredClone(compiled.definition.initial);
    const rejected = await settle(compiled, start, transfer(5, true));
    assert.equal(rejected.ok, false);
    const [issue] = rejected.diagnostics;
    assert.equal(issue.code, 'constraint');
    assert.equal(issue.rule, 'funds');
    assert.deepEqual(issue.fields, [{ path: ['accounts', '甲.一', 'balance'], value: -1 }]);
    assert.deepEqual(start, compiled.definition.initial);
    const root = view(t);
    showResult(root, rejected, compiled.definition);
    assert.ok(root.textContent?.includes(compiled.definition.constraints[0].description));
    assert.ok(!root.textContent?.includes('未开户'));

    const active = await settle(compiled, start, transfer(1, true));
    assert.equal(active.ok, false);
    assert.equal(active.diagnostics[0].code, 'target-missing-member');
    assert.deepEqual(active.diagnostics[0].path, ['accounts', '未开户']);
});

test('a failed constraint preserves both the current and batch-start values of a single address', async () => {
    const bundle = bank();
    bundle.definition.constraints[0].test = op('gte', testBalance, { before: testBalance.get });
    const compiled = compileDefinition(bundle);
    const result = await settle(compiled, compiled.definition.initial, transfer(1));
    assert.equal(result.ok, false);
    assert.equal(result.diagnostics[0].code, 'constraint');
    assert.deepEqual(result.diagnostics[0].fields, [
        { path: testBalance.get, value: 3 }, { path: testBalance.get, before: true, value: 4 },
    ]);
});

// Shared schema titles cannot replace the distinct addresses of changed fields.
test('the transfer result associates each balance with the correct owner', async t => {
    const compiled = compileDefinition(bank());
    const result = await settle(compiled, compiled.definition.initial, transfer(1));
    assert.equal(result.ok, true);
    const root = view(t);
    showResult(root, result, compiled.definition);
    const rows = [...root.querySelectorAll('.lwb-state3-change')];
    assert.equal(rows.length, 2);
    for (const [owner, before, after] of [['甲.一', 4, 3], ['乙', 0, 1]] as const) {
        const row = rows.find(item => item.querySelector('strong')?.textContent?.includes(owner));
        assert.ok(row, owner);
        assert.ok(row.querySelector('strong')?.textContent?.includes('余额'));
        assert.deepEqual(row.querySelector('div')?.textContent?.match(/\d+/g)?.map(Number), [before, after]);
    }
});

test('P03: unchanged totals must not hide no payment, payment to the wrong account, or payment twice', async () => {
    const card = bank(), state = { accounts: { '甲.一': { balance: 9 }, 乙: { balance: 2 }, 丙: { balance: 4 } }, audit: false };
    const accounts = Object.keys(state.accounts).map(name => ['accounts', name, 'balance']);
    const [from, to] = accounts;
    const payment = (amount: number, target = '乙') => ({
        stage: 'after', input: [{ action: 'transfer', params: { ...transfer(amount)[0].params, to: target } }],
    });
    const expect = { success: [
        op('eq', { get: from }, op('subtract', { before: from }, literal(3))),
        op('eq', { get: to }, op('add', { before: to }, literal(3))),
        op('eq', { get: accounts[2] }, { before: accounts[2] }),
        op('eq', op('add', ...accounts.map(get => ({ get }))), op('add', ...accounts.map(before => ({ before })))),
    ] };
    const report = await verify(card, { cases: [payment(0), payment(3, '丙'), payment(3)].map((batch, i) => ({
        name: String(i), state, steps: [{ ...batch, expect }, { ...batch, expect: {
            success: accounts.map(path => op('eq', { get: path }, { before: path })),
        } }],
    })) });
    assert.deepEqual(report.cases.map(c => c.steps.map(s => s.status)), [
        ['mismatch', 'incomplete'], ['mismatch', 'incomplete'], ['pass', 'mismatch'],
    ]);
    assert.ok(report.cases.every(c => c.steps[0].checks?.at(-1)?.status === 'pass'));
    const binding = report.cases[1].steps[0].evidence!.samples.find(s => s.first.kind === 'action');
    assert.deepEqual(binding?.first.targets, { from: ['accounts', '甲.一'], to: ['accounts', '丙'] });
});
