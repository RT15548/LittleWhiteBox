import { revise, revisionTask } from '../model/revision.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { parseHTML } from 'linkedom';
import { compileDefinition } from '../definition/compile.js';
import { inspectDefinition } from '../definition/inspection.js';
import { digest } from '../definition/digest.js';
import { modelSource } from '../definition/stages.js';
import { diagnostic, reject } from '../engine/diagnostics.js';
import { settle } from '../engine/settle.js';
import { buildUpdateTask } from '../model/prompts.js';
import { createUpdateRetries } from '../model/retry.js';
import { diagnosticFacts } from '../engine/diagnostic-facts.js';
import { checkOperands, needsModel, SUBMIT_TOOL } from '../model/tools.js';
import type { createState3Updater } from '../model/updater.js';
import { COPY } from '../ui/copy.js';
import { showDiagnostics } from '../ui/result.js';
import { TOOL_CALL_LIMIT, activeTools } from '../extensions/definition.js';
import { correctionTask } from '../../updater/correction.js';
import { handoffReceipt } from '../../updater/handoff.js';
import { mergeAbortSignals } from '../../../../shared/common/abort-utils.js';
import type { AgentChatInput } from '../../../agent-core/public-api.js';
import type { Action, Bundle, Expression, JsonObject } from '../types.js';
import { accepted, fixture } from './fixture.js';

const updaterSource = ts.transpileModule(readFileSync(new URL('../model/updater.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText.replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');

function card(fixed: boolean): Bundle {
    const action: Action = {
        id: 'setScore', title: 'Set score', description: 'Set a member score', conversions: [], requires: { literal: true },
        parameters: { type: 'object', properties: { who: { target: ['members'] } }, required: ['who'] },
        effects: [{ path: { of: 'who', path: ['score'] }, value: fixed
            ? { get: { of: { in: 'members', key: { literal: 'missing' } }, path: ['score'] } } : { literal: 2 } }],
    };
    return { functions: {}, definition: {
        format: 1, name: 'Scores', initial: { group: { A: { score: 1 } } }, updates: ['after'], schema: { type: 'object' },
        scopes: { members: { each: ['group'] } }, actions: [action], rules: [], constraints: [], functions: {}, access: [], views: {},
    } };
}

async function update(bundle: Bundle, submissions: JsonObject[]) {
    const host = fixture();
    accepted(await host.service.enable(bundle));
    const chat = [{ mes: 'opening' }, { mes: 'Set a score.' }];
    const opening = host.saved();
    host.load({ ...opening, records: [...opening.records, { entries: [] }] });
    const original = host.saved(), counts = host.counts(), requests: AgentChatInput[] = [];
    const factory = runInNewContext(updaterSource + '\ncreateState3Updater', {
        AbortController, structuredClone, setTimeout, correctionTask, handoffReceipt, createUpdateRetries, diagnosticFacts, diagnostic, reject, digest, modelSource,
        checkOperands, revise, revisionTask, needsModel, SUBMIT_TOOL, TOOL_CALL_LIMIT, activeTools, buildUpdateTask, mergeAbortSignals,
        getContext: () => ({ chat }), latestUserIndex: () => -1, beforeFloorOutcome: () => undefined,
        passageText: (text: string) => text, exposeVariableReads: () => () => {}, variableModel: async () => ({ modelId: 'm', label: 'main' }),
        captureContext: async () => ({ messages: [{ role: 'assistant', content: chat[1].mes }] }),
        window: { xiaobaixAgent: { openSession: async () => ({
            chat: async (task: AgentChatInput) => {
                assert.deepEqual(host.saved(), original);
                assert.deepEqual(host.counts(), counts);
                const params = submissions[requests.length];
                requests.push(task);
                return { completion: 'complete', toolCalls: [{ name: SUBMIT_TOOL,
                    arguments: JSON.stringify({ state: [{ action: 'setScore', params }] }) }] };
            }, dispose() {},
        }) } },
    }) as typeof createState3Updater;
    const updater = factory({ service: host.service as never, adapter: host.adapter as never, available() {} });
    return { result: await updater.update({ index: 1, stage: 'after' }), requests, original, counts, saved: host.saved(), after: host.counts() };
}

// The next model request needs the refusal for this particular input. A generic
// predicate failure can waste the remaining requests repeating the same choice.
test('the correction receives the predicate denial and a different target can succeed', async () => {
    const bundle = card(false);
    bundle.definition.initial.group = { A: { score: 1 }, B: { score: 1 } };
    bundle.definition.functions.eligible = { reads: [], description: 'Eligibility' };
    bundle.functions.eligible = '([who], {deny}) => who === "B" || deny("inactive", "Member is inactive")';
    const eligible = { call: 'eligible', args: [{ param: ['who'] }] };
    bundle.definition.actions[0].requires = { op: 'if', args: [eligible, { literal: true }, { literal: false }] };
    const model = await update(bundle, [{ who: 'A' }, { who: 'B' }]);
    assert.equal(model.requests.length, 2);
    const report = JSON.parse(String(model.requests[1].messages.at(-1)?.content).split('\n\n').at(-1)!);
    const condition = report.errors[0].items[0].diagnostics[0].condition;
    assert.equal(condition.denial.code, 'inactive');
    assert.ok(condition.denial.message);
    assert.deepEqual(accepted(model.result).state, { group: { A: { score: 1 }, B: { score: 2 } } });
});

// Identical failure code and address. Only the submitted target can be corrected by a second model request.
test('V12: an absent input target can be corrected, an absent authored reference stops immediately', async t => {
    const model = await update(card(false), [{ who: 'missing' }, { who: 'A' }]);
    assert.equal(model.requests.length, 2);
    const report = JSON.parse(String(model.requests[1].messages.at(-1)?.content).split('\n\n').at(-1)!);
    const feedback = report.errors[0].items[0].diagnostics[0];
    assert.equal(feedback.code, 'target-missing-member');
    assert.deepEqual(feedback.path, ['group', 'missing']);
    assert.deepEqual(feedback.member, ['group', 'missing']);
    assert.equal(feedback.action, 'setScore');
    assert.equal(feedback.source, 'action');
    assert.equal(feedback.stage, 'after');
    assert.equal(feedback.origin, undefined);
    assert.deepEqual(accepted(model.result).state, { group: { A: { score: 2 } } });
    assert.equal(model.after.saves, model.counts.saves + 1);
    assert.equal(model.saved.records[1].entries.length, 1);

    const authored = await update(card(true), [{ who: 'A' }]);
    assert.equal(authored.requests.length, 1);
    assert.deepEqual(authored.after, authored.counts);
    assert.deepEqual(authored.saved, authored.original);
    assert.equal(authored.result.ok, false);
    const [issue] = authored.result.diagnostics;
    assert.equal(issue.code, feedback.code);
    assert.deepEqual(issue.path, feedback.path);
    assert.equal(issue.blame, 'definition');
    assert.deepEqual(Array.isArray(issue.origin) && issue.origin.slice(0, 3), ['actions', '0', 'effects']);
    assert.equal(issue.source, 'action');
    assert.equal(issue.stage, 'after');
    assert.equal(issue.operation, 0);

    const { document } = parseHTML('<html><body><main></main></body></html>');
    const previous = globalThis.document;
    globalThis.document = document;
    t.after(() => {globalThis.document = previous;});
    const panel = document.querySelector('main')!;
    showDiagnostics(panel, [issue], card(true).definition);
    assert.ok(panel.textContent?.includes('group → missing'));
    assert.ok(panel.textContent?.includes(COPY.stageNames.after));
    assert.ok(panel.textContent?.includes(COPY.diagnosticDefinitionHelp));
    assert.ok(!panel.textContent?.includes(COPY.diagnosticTargetHelp));
    assert.equal(panel.querySelector('pre'), null);
    panel.replaceChildren();
    showDiagnostics(panel, [{ ...feedback, blame: 'input' }], card(false).definition);
    assert.ok(panel.textContent?.includes(COPY.diagnosticTargetHelp));
    panel.replaceChildren();
    showDiagnostics(panel, [issue], card(true).definition, true);
    assert.deepEqual(JSON.parse(panel.querySelector('pre')!.textContent!).origin, issue.origin);
});

test('V12: conversion into an action target and inactive effect arguments keep their true sources', async () => {
    const viaInput = card(false), action = viaInput.definition.actions[0];
    action.parameters = { type: 'object', properties: { who: { target: ['members'] }, raw: { type: 'string' } }, required: ['raw', 'who'] };
    action.conversions = [{ path: ['who'], value: { param: ['raw'] } }];
    const corrected = await update(viaInput, [{ raw: 'missing' }, { raw: 'A' }]);
    assert.equal(corrected.requests.length, 2);
    assert.equal(corrected.result.ok, true);
    const fixed = card(true), effect = fixed.definition.actions[0].effects[0];
    assert.ok(effect.value);
    effect.value = { op: 'if', args: [{ literal: false }, { param: ['who'] }, effect.value] };
    const failed = await update(fixed, [{ who: 'A' }]);
    assert.equal(failed.requests.length, 1);
    assert.equal(failed.result.diagnostics[0].blame, 'definition');
    assert.deepEqual(failed.saved, failed.original);
});

test('V12: conversion validation follows the original input used by the executed branch', async () => {
    for (const fixed of [false, true]) {
        const bundle = card(false), action = bundle.definition.actions[0];
        action.parameters = { type: 'object', properties: {
            who: { target: ['members'] }, raw: { type: 'number' }, score: { type: 'number', minimum: 1 },
        }, required: ['who', 'score'], additionalProperties: false };
        action.conversions = [{ path: ['score'], value: { op: 'if', args: [
            { literal: fixed }, { literal: 0 }, { op: 'add', args: [{ param: ['raw'] }, { literal: 0 }] },
        ] } }];
        const run = await update(bundle, [{ who: 'A', raw: 0 }, { who: 'A', raw: 2 }]);
        if (fixed) {
            assert.equal(run.result.ok, false);
            assert.equal(run.result.diagnostics[0].code, 'action-parameters');
            assert.equal(run.result.diagnostics[0].blame, 'definition');
            assert.equal(run.requests.length, 1);
            assert.deepEqual(run.after, run.counts);
            assert.deepEqual(run.saved, run.original);
        } else {
            assert.equal(run.requests.length, 2);
            const report = JSON.parse(String(run.requests[1].messages.at(-1)?.content).split('\n\n').at(-1)!);
            const issue = report.errors[0].items[0].diagnostics[0];
            assert.equal(issue.code, 'action-parameters');
            assert.deepEqual(issue.parameters.map((parameter: { path: string[] }) => parameter.path), [['score']]);
            assert.deepEqual(issue.parameterInputs, [['raw']]);
            assert.equal(accepted(run.result).saved, true);
            assert.equal(run.after.saves, run.counts.saves + 1);
        }
    }
});

test('V12: self conversion may read the original input, a constant overwrite ends its ownership', async () => {
    for (const fixed of [false, true]) {
        const bundle = card(false), action = bundle.definition.actions[0];
        if (fixed) {action.conversions.push({ path: ['who'], value: { literal: 'missing' } });}
        action.conversions.push({ path: ['who'], value: { op: 'if', args: [
            { op: 'eq', args: [{ param: ['who'] }, { literal: 'default' }] }, { literal: 'A' }, { param: ['who'] },
        ] } });
        const run = await update(bundle, [{ who: 'missing' }, { who: 'default' }]);
        assert.equal(run.requests.length, fixed ? 1 : 2);
        assert.equal(run.after.saves - run.counts.saves, fixed ? 0 : 1);
        assert.equal(run.result.ok, !fixed);
    }
});

test('V12: retry duplicate creation only when the active key is editable', async () => {
    for (const fixed of [false, true]) {
        const bundle = card(false), action = bundle.definition.actions[0];
        bundle.definition.scopes!.members.use = {};
        action.parameters = { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] };
        action.effects = [{ create: { in: 'members', key: { op: 'if', args: [
            { literal: fixed }, { literal: 'A' }, { param: ['name'] },
        ] } }, value: { literal: { score: 1 } } }];
        const run = await update(bundle, [{ name: 'A' }, { name: 'B' }]);
        assert.equal(run.requests.length, fixed ? 1 : 2);
        assert.equal(run.after.saves - run.counts.saves, fixed ? 0 : 1);
        assert.equal(run.result.ok, !fixed);
        if (fixed) {assert.equal(run.result.diagnostics[0].code, 'target-exists');}
    }
});

test('V12: final schema follows the actual value through derived fields, triggers and overwrites', async () => {
    for (const mode of ['action', 'derived', 'trigger', 'overwrite']) {
        for (const fixed of [false, true]) {
            const bundle = card(false), def = bundle.definition, action = def.actions[0];
            def.schema = { type: 'object', properties: { group: { type: 'object', additionalProperties: {
                type: 'object', properties: { score: { type: 'number' } },
            } } } };
            def.initial.raw = 1;
            action.parameters = { type: 'object', properties: { who: { target: ['members'] }, raw: {} }, required: ['who', 'raw'] };
            const score = ['group', 'A', 'score'];
            const raw = { param: ['raw'] }, broken = { literal: 'oops' };
            const value = fixed ? broken : raw;
            if (mode === 'action') {action.effects[0].value = value;}
            else if (mode === 'overwrite') {
                action.effects[0].value = fixed ? raw : broken;
                def.triggers = [{ id: 'finish', description: 'finish', when: { op: 'ne', args: [{ get: score }, { literal: 1 }] },
                    effects: [{ path: score, value: fixed ? broken : { get: ['raw'] } }] }];
                action.effects.push({ path: ['raw'], value: raw });
            } else {
                action.effects = [{ path: ['raw'], value }];
                if (mode === 'derived') {def.rules = [{ kind: 'derive', id: 'copy', description: 'copy', path: score, value: { get: ['raw'] } }];}
                else {def.triggers = [{ id: 'copy', description: 'copy', when: { literal: true }, effects: [{ path: score, value: { get: ['raw'] } }] }];}
            }
            const run = await update(bundle, [{ who: 'A', raw: 'oops' }, { who: 'A', raw: 3 }]);
            assert.equal(run.requests.length, fixed ? 1 : 2, mode);
            assert.equal(run.after.saves - run.counts.saves, fixed ? 0 : 1, mode);
            if (fixed) {
                assert.equal(run.result.diagnostics[0].code, 'state-schema');
                assert.equal(run.result.diagnostics[0].blame, 'definition');
                assert.deepEqual(run.saved, run.original);
            } else {assert.deepEqual(accepted(run.result).state, { group: { A: { score: 3 } }, raw: mode === 'action' ? 1 : 3 });}
        }
    }
});

test('V12: equal ownership handoff reaches a constraint through two readers without repeating the calculation', async () => {
    for (const fixed of [true, false]) {
        const bundle = card(false), def = bundle.definition, action = def.actions[0];
        Object.assign(def.initial, { stored: 1, raw: 1, mid: 1, total: 1 });
        action.parameters = { type: 'object', properties: { raw: { type: 'number' } }, required: ['raw'] };
        action.effects = [{ path: ['stored'], value: fixed ? { param: ['raw'] } : { literal: -1 } }, { path: ['raw'], value: { param: ['raw'] } }];
        def.rules = [ { kind: 'derive', id: 'total', description: 'total', path: ['total'], value: { get: ['mid'] } },
            { kind: 'derive', id: 'mid', description: 'mid', path: ['mid'], value: { get: ['stored'] } } ];
        def.triggers = [{ timing: 'action', id: 'last', description: 'last', when: { during: action.id },
            effects: [{ path: ['stored'], value: fixed ? { literal: -1 } : { get: ['raw'] } }] }];
        def.constraints = [{ id: 'positive', description: 'positive', test: { op: 'gte', args: [{ get: ['total'] }, { literal: 0 }] } }];
        for (const full of [false, true]) {
            let extra = 0;
            const result = await settle(compileDefinition(bundle), def.initial, [{ action: action.id, params: { raw: -1 } }], {
                full, observe(point, _state, _writes, count) {if (point === 'trigger') {extra += count;}} });
            assert.equal(result.diagnostics[0]?.blame, fixed ? 'definition' : 'input');
            if (!full) {assert.equal(extra, 0);}
        }
        const run = await update(bundle, [{ raw: -1 }, { raw: 5 }]);
        assert.equal(run.requests.length, fixed ? 1 : 2);
        assert.equal(run.after.saves - run.counts.saves, fixed ? 0 : 1);
    }
});

test('V12: only the failed conversion operand can justify a retry, including after a prior conversion', async () => {
    for (const fixed of [false, true]) {
        const bundle = card(false), action = bundle.definition.actions[0];
        action.parameters = { type: 'object', properties: { raw: {}, amount: { type: 'number' } }, required: ['raw', 'amount'] };
        action.conversions = [{ path: ['amount'], value: { param: ['raw'] } }, { path: ['amount'], value: { op: 'add', args: [
            { param: ['amount'] }, { literal: fixed ? 'bad' : 1 },
        ] } }];
        action.effects = [{ path: ['group', 'A', 'score'], value: { param: ['amount'] } }];
        const run = await update(bundle, [{ raw: fixed ? 2 : 'bad' }, { raw: 3 }]);
        assert.equal(run.requests.length, fixed ? 1 : 2);
        if (fixed) {assert.deepEqual(run.saved, run.original);}
        else {assert.deepEqual(accepted(run.result).state, { group: { A: { score: 4 } } });}
    }
});

test('V12: parameter ownership follows creation, correction and action-scoped derived reads', async () => {
    for (const route of ['init', 'correct', 'trigger', 'payload']) {
        for (const fixed of [true, false]) {
            const bundle = card(false), def = bundle.definition, action = def.actions[0];
            const score = ['group', 'A', 'score'], raw = { param: ['raw'] }, during = { during: action.id };
            const bad = route === 'payload' ? { score: 5, extra: true } : -1;
            const good = route === 'payload' ? { score: 5 } : 5;
            action.parameters = { type: 'object', properties: { raw: { type: route === 'payload' ? 'object' : 'number' } }, required: ['raw'] };
            action.conversions = [{ path: ['raw'], value: fixed ? { literal: bad } : raw }];
            def.schema = { type: 'object', properties: { group: { type: 'object', additionalProperties: {
                type: 'object', properties: { score: { type: 'number', minimum: 0 } }, additionalProperties: false,
            } } } };
            if (route === 'init' || route === 'payload') {
                def.scopes!.members.use = route === 'init' ? { init: [{ path: ['score'], value: raw }] } : {};
                action.effects = [{ create: { in: 'members', key: { literal: 'B' } }, value: route === 'init' ? { literal: {} } : raw }];
            } else {
                def.initial.tick = 0;
                action.effects = [{ path: ['tick'], value: { literal: 1 } }];
                if (route === 'correct') {
                    def.rules = [{ kind: 'correct', id: 'set', description: 'set', path: score,
                        value: { op: 'if', args: [during, raw, { get: score }] } }];
                } else {
                    def.initial.temp = 0;
                    def.rules = [{ kind: 'derive', id: 'temp', description: 'temp', path: ['temp'],
                        value: { op: 'if', args: [during, raw, { literal: 0 }] } }];
                    def.triggers = [{ timing: 'action', id: 'copy', description: 'copy', when: during,
                        effects: [{ path: score, value: { get: ['temp'] } }] }];
                }
            }
            const run = await update(bundle, [{ raw: bad }, { raw: good }]);
            assert.equal(run.requests.length, fixed ? 1 : 2, route);
            assert.equal(run.after.saves - run.counts.saves, fixed ? 0 : 1, route);
            if (fixed) {assert.deepEqual(run.saved, run.original);}
            else {
                const result = accepted(run.result).state as JsonObject;
                assert.deepEqual(result.group, route === 'init' || route === 'payload' ? { A: { score: 1 }, B: { score: 5 } } : { A: { score: 5 } });
                if (route === 'trigger') {assert.equal(result.temp, 0);}
            }
        }
    }
});

test('V12: a local rule failure keeps its member and the fields actually read', async () => {
    const bundle = card(false);
    const noMember: Expression = { get: { of: { in: 'members', key: { literal: 'missing' } }, path: ['score'] } };
    bundle.definition.scopes = { members: { each: ['group'], use: { constraints: [{ id: 'check', description: 'Check the score',
        test: { op: 'and', args: [{ op: 'gt', args: [{ get: ['score'] }, { before: ['score'] }] }, noMember] },
    }] } } };
    const compiled = compileDefinition(bundle);
    const result = await settle(compiled, compiled.definition.initial, [], { stage: 'after' });
    assert.equal(result.ok, false);
    const [issue] = result.diagnostics;
    assert.equal(issue.code, 'constraint');
    assert.equal(issue.source, 'constraint');
    assert.deepEqual(issue.member, ['group', 'A']);
    assert.ok(Array.isArray(issue.origin));
    assert.deepEqual(issue.origin.slice(-2), ['constraints', '0']);
    assert.deepEqual(issue.fields, [
        { path: ['group', 'A', 'score'], value: 1 },
        { path: ['group', 'A', 'score'], before: true, value: 1 },
    ]);
    const active = await settle(compiled, compiled.definition.initial, [{ action: 'setScore', params: { who: 'A' } }], { stage: 'after' });
    const [fault] = active.diagnostics;
    assert.equal(fault.code, 'target-missing-member');
    assert.equal(fault.blame, 'definition');
    assert.deepEqual(fault.member, ['group', 'A']);
    assert.deepEqual(fault.path, ['group', 'missing']);
});

// A batch error must identify the input that produced the failing leaf. Misattribution
// can discard a fixable submission or pay for corrections of an authored constant.
test('copied inputs keep the original operand through a sibling conversion and later replacement', async () => {
    const bundle = card(false), d = bundle.definition, action = d.actions[0];
    d.initial.pending = { score: 1, level: 0 };
    d.initial.record = { score: 1, level: 0 };
    d.schema = { type: 'object', properties: { record: { type: 'object', properties: { score: { type: 'number', minimum: 0 } } } } };
    action.parameters = { type: 'object', properties: { raw: { type: 'object' } }, required: ['raw'] };
    action.conversions = [{ path: ['raw', 'level'], value: { literal: 1 } }];
    action.effects = [{ path: ['pending'], value: { op: 'if', args: [
        { during: action.id }, { param: ['raw'] }, { literal: {} },
    ] } }];
    d.actions.push({ ...action, id: 'copy', conversions: [], parameters: { type: 'object' },
        effects: [{ path: ['record'], value: { get: ['pending'] } }] });
    const submit = (score: number) => ({ action: action.id, params: { raw: { score } } });
    const ops = [submit(-1), submit(-1), { action: 'copy', params: {} }, submit(2)];
    const compiled = compileDefinition(bundle);
    for (const full of [true, false]) {
        const result = await settle(compiled, d.initial, ops, { stage: 'after', full });
        assert.equal(result.ok, false);
        assert.deepEqual(result.diagnostics[0].inputs, [{ operation: 1, path: ['params', 'raw', 'score'] }]);
        const good = await settle(compiled, d.initial, [ops[0], submit(4), ...ops.slice(2)], { stage: 'after', full });
        assert.deepEqual(accepted(good).state, { ...d.initial, record: { score: 4, level: 1 }, pending: { score: 2, level: 1 } });
    }
});

// 21A: only the resource declaring a field can determine whether retrying it can help.
// Confusing it with a namesake can lose a valid correction or spend the entire retry budget.
test('input and destination keep their own declaration across a reference', async t => {
    const box = (field: object) => ({ type: 'object', properties: { n: field }, required: ['n'] });
    const root = (field: object) => ({ type: 'object', properties: { box: field }, required: ['box'] });
    const choices = (canFix: boolean) => ({ type: 'integer', enum: canFix ? [7, 8] : [8] });
    const bound = (canFix: boolean) => ({ type: 'integer', maximum: canFix ? 7 : 5 });
    const submit = (n: number) => ({ box: { n } });
    for (const input of [true, false]) {
        for (const sibling of [true, false]) {
            for (const canFix of [true, false]) {
                await t.test([input ? 'input' : 'destination', sibling ? 'sibling' : 'inner', canFix ? 'correct' : 'stop'].join(' '), async () => {
                    const bundle = card(false), d = bundle.definition, action = d.actions[0];
                    const field = input ? choices : bound;
                    const declaration = box({ $ref: '#/$defs/limit' });
                    const inner = { ...(sibling ? { type: 'object' } : declaration),
                        $id: 'https://example.test/inner', $defs: { limit: field(sibling ? !canFix : canFix) } };
                    const schema = { ...root({ ...(sibling ? declaration : {}), $ref: '#/$defs/inner' }),
                        $defs: { inner, limit: field(sibling ? canFix : !canFix) } };
                    d.schema = input ? root(box(bound(true))) : schema;
                    d.initial = submit(5);
                    d.scopes = {};
                    action.parameters = input ? schema : root(box(choices(true)));
                    action.effects = [{ path: ['box', 'n'], value: { param: ['box', 'n'] } }];
                    const compiled = compileDefinition(bundle);
                    const trial = (n: number) => settle(compiled, d.initial, [{ action: action.id, params: submit(n) }], { stage: 'after' });
                    const issue = (await trial(8)).diagnostics[0];
                    assert.equal((await trial(7)).ok, canFix);
                    assert.equal(issue.code, 'state-schema');
                    assert.equal(issue.blame, canFix ? 'input' : 'definition');
                    assert.deepEqual(issue.parameterInputs, canFix ? [['box', 'n']] : undefined);
                    for (const inspect of [false, true]) {
                        if (inspect) {inspectDefinition(bundle);}
                        const run = await update(bundle, [submit(8), submit(7)]);
                        assert.equal(run.requests.length, canFix ? 2 : 1);
                        assert.equal(run.after.saves - run.counts.saves, canFix ? 1 : 0);
                        if (canFix) {
                            const feedback = JSON.parse(String(run.requests[1].messages.at(-1)?.content).split('\n\n').at(-1)!);
                            assert.deepEqual(feedback.errors[0].diagnostics[0].inputs, [{ operation: 0, path: ['params', 'box', 'n'] }]);
                            assert.deepEqual(accepted(run.result).state, submit(7));
                            assert.deepEqual(run.saved.state, submit(7));
                            assert.equal(run.saved.records[1].entries.length, 1);
                        } else {assert.deepEqual(run.saved, run.original);}
                    }
                });
            }
        }
    }
});

// 21A: only simultaneous, still-effective restrictions may stop a correction.
// Confusing an alternative, a replaced value or a second live copy wastes requests or loses a valid save.
test('schema repair follows the failing branch and the surviving copies of the same input', async t => {
    const integer = { type: 'integer' }, upper = { ...integer, maximum: 6 };
    const low = { type: 'object', properties: { x: { $ref: '#/$defs/upper' } } };
    const other = { type: 'object', properties: { y: { const: 9 } } };
    const q = { param: ['q'] };
    const common = { type: 'object', $defs: { upper, other }, properties: { x: integer, y: integer, z: { const: 1 } } };
    for (const mode of ['alternative', 'independent', 'shared', 'replaced', 'conditional', 'inactive']) {
        await t.test(mode, async () => {
            const bundle = card(false), d = bundle.definition, action = d.actions[0];
            d.initial = { x: 6, y: 9, z: 1 };
            d.scopes = {};
            action.parameters = { type: 'object', properties: { q: { enum: [7, 6] }, extra: integer }, required: ['q'] };
            action.effects = [{ path: ['x'], value: q },
                { path: ['z'], value: mode === 'independent' ? { literal: 0 } : { param: ['extra'] } }];
            if (mode === 'alternative' || mode === 'independent') {
                d.schema = { ...common, anyOf: [low, { $ref: '#/$defs/other' }] };
                action.effects.push({ path: ['y'], value: { literal: 0 } });
            } else {
                d.schema = { type: 'object', properties: { x: upper, y: { ...integer, minimum: 7 } } };
                action.effects.push({ path: ['y'], value: q });
                if (mode !== 'shared') {
                    const when = mode === 'conditional' ? { op: 'eq' as const, args: [{ get: ['x'] }, { literal: 6 }] }
                        : { literal: mode === 'replaced' };
                    d.triggers = [{ id: 'repair', description: 'repair', timing: 'batch', when,
                        effects: [{ path: ['y'], value: { literal: 9 } }] }];
                }
            }
            const canFix = ['alternative', 'replaced', 'conditional'].includes(mode);
            const run = await update(bundle, [{ q: 7, extra: 1 }, { q: 6, extra: 1 }]);
            assert.equal(run.requests.length, canFix ? 2 : 1);
            assert.equal(run.after.saves - run.counts.saves, canFix ? 1 : 0);
            if (canFix) {
                const feedback = JSON.parse(String(run.requests[1].messages.at(-1)?.content).split('\n\n').at(-1)!);
                assert.deepEqual(feedback.errors[0].diagnostics[0].inputs, [{ operation: 0, path: ['params', 'q'] }]);
                assert.deepEqual(accepted(run.result).state, { x: 6, y: mode === 'alternative' ? 0 : 9, z: 1 });
            } else {
                assert.equal(run.result.diagnostics[0].blame, 'definition');
                assert.deepEqual(run.saved, run.original);
            }
        });
    }
});

// S01: a same-named outer bound must not discard an input correction or charge for a second save.
test('nested resources leave the updater a valid correction for the inner maximum', async () => {
    const bundle = card(false), d = bundle.definition, action = d.actions[0];
    const limits = (maximum: number) => ({ limit: { anyOf: [{ type: 'integer', maximum }] } });
    d.schema = { type: 'object', $defs: limits(5), properties: {
        box: { $id: 'https://example.test/inner', type: 'object', $defs: limits(7),
            properties: { n: { $ref: '#/$defs/limit/anyOf/0' } } },
    } };
    d.initial = { box: { n: 5 } }; d.scopes = {};
    action.parameters = { type: 'object', properties: { q: { type: 'integer', enum: [7, 8] } }, required: ['q'] };
    action.effects = [{ path: ['box', 'n'], value: { param: ['q'] } }];
    assert.deepEqual(inspectDefinition(bundle).warnings.map(i => [i.finding, i.constraint]), [
        ['risk', { keyword: 'maximum', params: { limit: 7 }, actual: 8 }],
    ]);
    const run = await update(bundle, [{ q: 8 }, { q: 7 }]);
    assert.equal(run.requests.length, 2);
    const feedback = JSON.parse(String(run.requests[1].messages.at(-1)?.content).split('\n\n').at(-1)!);
    assert.deepEqual(feedback.errors[0].diagnostics[0].inputs, [{ operation: 0, path: ['params', 'q'] }]);
    assert.equal(run.after.saves - run.counts.saves, 1);
    assert.deepEqual(accepted(run.result).state, { box: { n: 7 } });
});

test('all blocking constraints decide together, including admissible values from the same raw input', async () => {
    for (const mode of ['mixed', 'disjoint', 'finite', 'possible', 'schema-fixed', 'schema-possible']) {
        for (const reverse of [false, true]) {
            const bundle = card(false), d = bundle.definition, action = d.actions[0];
            Object.assign(d.initial, { x: 3, y: 1 });
            action.parameters = { type: 'object', properties: { raw: { type: 'integer', enum: [1, 2] } }, required: ['raw'] };
            action.effects = [{ path: ['x'], value: { param: ['raw'] } },
                { path: ['y'], value: mode === 'mixed' ? { literal: 3 } : { param: ['raw'] } }];
            d.constraints = [
                { id: 'low', description: 'low', test: { op: 'gte', args: [{ get: ['x'] }, { literal: mode === 'finite' ? 3 : 2 }] } },
                { id: 'high', description: 'high', test: { op: 'gte', args: [{ literal: mode === 'disjoint' ? 1 : 2 }, { get: ['y'] }] } },
            ];
            if (mode.startsWith('schema-')) {
                d.constraints = [];
                d.schema = { type: 'object', properties: { x: { type: 'integer', minimum: mode === 'schema-fixed' ? 3 : 2 } } };
            }
            if (reverse) {d.constraints.reverse();}
            const run = await update(bundle, [{ raw: 1 }, { raw: 2 }]);
            const possible = mode === 'possible' || mode === 'schema-possible';
            assert.equal(run.requests.length, possible ? 2 : 1, mode);
            assert.equal(run.after.saves - run.counts.saves, possible ? 1 : 0, mode);
            if (!possible) {assert.deepEqual(run.saved, run.original);}
            if (mode === 'mixed') {assert.deepEqual(run.result.diagnostics.map(d => d.rule).sort(), ['high', 'low']);}
            if (possible) {
                const report = JSON.parse(String(run.requests[1].messages.at(-1)?.content).split('\n\n').at(-1)!);
                assert.deepEqual(report.errors[0].diagnostics[0].inputs, [{ operation: 0, path: ['params', 'raw'] }]);
            }
        }
    }
});

test('a missing member stops at the script that removed it, while a wrong input can be corrected', async () => {
    const bundle = card(false), d = bundle.definition;
    Object.assign(d.initial, { current: 'A', group: { A: { score: 1 }, B: { score: 2 } } });
    d.actions[0].parameters = { type: 'object', properties: { who: { type: 'string' } }, required: ['who'] };
    d.actions[0].effects = [{ path: ['current'], value: { param: ['who'] } }];
    const score = { get: { of: { in: 'members', key: { get: ['current'] } }, path: ['score'] } };
    d.constraints = [{ id: 'chosen', description: 'Check selected score', test: { op: 'gt', args: [score, { literal: 0 }] } }];
    d.extensions = { scripts: { calculate: { title: 'Roster', description: 'Update roster', enabled: true } } };
    bundle.scripts = { calculate: `() => [{op:'set', path:['group'], value:{}}]` };
    const removed = await update(bundle, [{ who: 'B' }, { who: 'A' }]);
    assert.equal(removed.requests.length, 1);
    assert.equal(removed.result.diagnostics[0]?.code, 'extension-calculation');
    assert.deepEqual(removed.saved, removed.original);

    bundle.scripts.calculate = `() => [{op:'set', path:['group', 'B', 'score'], value:3}]`;
    const wrong = await update(bundle, [{ who: 'missing' }, { who: 'A' }]);
    assert.equal(wrong.requests.length, 2);
    assert.deepEqual(accepted(wrong.result).state, { current: 'A', group: { A: { score: 1 }, B: { score: 3 } } });
});

test('equivalent current and starting counts send only the observed lengths for correction', async () => {
    const bundle = card(false), d = bundle.definition;
    d.initial = { cart: Array.from({ length: 100 }, (_, id) => ({ id })), capacity: 100 };
    d.scopes = {};
    d.actions[0].parameters = { type: 'object', properties: { capacity: { type: 'number' } }, required: ['capacity'] };
    d.actions[0].effects = [{ path: ['capacity'], value: { param: ['capacity'] } }];
    for (const source of ['get', 'before'] as const) {
        for (const count of [{ [source]: ['cart', 'length'] }, { op: 'length', args: [{ [source]: ['cart'] }] }]) {
            d.constraints = [{ id: 'capacity', description: 'Capacity', test: { op: 'lte', args: [count, { get: ['capacity'] }] } }];
            const run = await update(bundle, [{ capacity: 1 }, { capacity: 100 }]);
            assert.equal(run.requests.length, 2);
            const report = JSON.parse(String(run.requests[1].messages.at(-1)?.content).split('\n\n').at(-1)!);
            assert.deepEqual(report.errors[0].diagnostics[0].fields, [
                { path: ['cart', 'length'], ...(source === 'before' ? { before: true } : {}), value: 100 },
                { path: ['capacity'], value: 1 },
            ]);
            accepted(run.result);
        }
    }
});

test('correction feedback reports the purchase count used to select a price, without copying the purchase history', async () => {
    const bundle = card(false), d = bundle.definition, action = d.actions[0];
    const purchases = Array.from({ length: 100 }, (_, id) => ({ id, name: 'apple' }));
    Object.assign(d.initial, { purchases, prices: Array(101).fill(10), coins: 20 });
    d.scopes = { tiers: { items: ['prices'] } };
    action.parameters = { type: 'object', properties: { coins: { type: 'number' } }, required: ['coins'] };
    action.effects = [{ path: ['coins'], value: { param: ['coins'] } }];
    const price = { get: { of: { in: 'tiers', key: { get: ['purchases', 'length'] } }, path: [] } };
    d.constraints = [{ id: 'funds', description: 'Keep enough for one apple', test: { op: 'gte', args: [{ get: ['coins'] }, price] } }];
    const run = await update(bundle, [{ coins: 5 }, { coins: 10 }]);
    assert.equal(run.requests.length, 2);
    const report = JSON.parse(String(run.requests[1].messages.at(-1)?.content).split('\n\n').at(-1)!);
    assert.deepEqual(report.errors[0].diagnostics[0].fields, [
        { path: ['coins'], value: 5 },
        { path: ['purchases', 'length'], value: 100 },
        { path: ['prices', '100'], value: 10 },
    ]);
    assert.deepEqual(accepted(run.result).state, { ...d.initial, coins: 10 });
});

// Wrong observation/operand means either paying for an impossible edit or losing a valid turn.
test('a writable slot cannot buy length, and only the failing divisor can repair a rule', async () => {
    for (const route of ['slot', 'list', 'numerator', 'denominator']) {
        const bundle = card(false), d = bundle.definition, action = d.actions[0];
        const length = route === 'slot' || route === 'list', whole = route === 'list';
        const correctable = whole || route === 'denominator';
        Object.assign(d.initial, { slots: [1], value: 2, active: false, n: 1 });
        action.parameters = { type: 'object', properties: { raw: { type: whole ? 'array' : 'number' } }, required: ['raw'] };
        action.effects = [{ path: length ? whole ? ['slots'] : ['slots', '0'] : ['value'], value: { param: ['raw'] } },
            { path: ['active'], value: { literal: true } }];
        const value = { get: ['value'] }, zero = { literal: 0 };
        d.rules = [{ id: 'n', kind: 'derive', description: 'n', path: ['n'], value: length
            ? { op: 'length', args: [{ get: ['slots'] }] }
            : { op: 'if', args: [{ get: ['active'] }, { op: 'divide', args: correctable ? [{ literal: 1 }, value] : [value, zero] }, zero] } }];
        if (length) {d.constraints = [{ id: 'check', description: 'check', test: { op: 'or', args: [
            { op: 'not', args: [{ get: ['active'] }] }, { op: 'gte', args: [{ get: ['n'] }, { literal: 2 }] },
        ] } }];}
        const run = await update(bundle, [{ raw: whole ? [1] : 0 }, { raw: whole ? [1, 2] : 2 }]);
        assert.equal(run.requests.length, correctable ? 2 : 1, route);
        assert.equal(run.after.saves - run.counts.saves, correctable ? 1 : 0);
        if (!correctable) {assert.deepEqual(run.saved, run.original);}
    }
});
