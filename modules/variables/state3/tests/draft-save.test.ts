import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { diagnostic, reject } from '../engine/diagnostics.js';
import { trySettlement } from '../engine/settle.js';
import { checkRules } from '../verification/runner.js';
import { compileDefinition } from '../definition/compile.js';
import { projectVariableFiles, variableBundleFromFiles } from '../definition/card-files.js';
import { equipmentExample } from '../definition/example.js';
import { state3JsApiNamespace } from '../skill/public-api.js';
import type { Result } from '../types.js';

const source = ts.transpileModule(readFileSync(new URL('../definition/authoring.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText.replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');

const checkDraft = runInNewContext(source + '\ncheckDraft', { diagnostic, reject, checkRules, trySettlement, compileDefinition, variableBundleFromFiles });

test('checkOnly parses dormant functions without invoking them and locates errors in the original file', async () => {
    const root = 'local/cards/fixture.png/';
    const bundle = equipmentExample();
    bundle.definition.functions.dispatch = { reads: [], description: 'Only used after departure' };
    const check = async (source: string): Promise<Result> => {
        bundle.functions.dispatch = source;
        return checkDraft({ root, files: projectVariableFiles(root, bundle) }, [], { checkOnly: true });
    };
    const original = '() => { throw new Error("inactive"); } // do not invoke';
    assert.equal((await check(original)).ok, true);
    for (const [source, line, column] of [
        ['()=>1;', 1, 6],
        ['() => {\r\n  = 1;\r\n}', 2, 3],
        ['() => {', 1, 8],
    ] as const) {
        const result = await check(source);
        assert.equal(result.ok, false);
        const issue = result.diagnostics[0];
        assert.equal(issue.code, 'function-syntax');
        assert.equal(issue.functionId, 'dispatch');
        assert.equal(issue.path, 'variables/functions/dispatch.js');
        assert.equal(issue.line, line);
        assert.equal(issue.column, column);
        assert.match(issue.message!, /Unexpected token/);
    }
    assert.equal((await check('function dispatch() { return 1; }')).ok, true);
    assert.equal((await check(original)).ok, true);
});

test('ordinary rule files must contain one synchronous function, not just a valid JS expression', async () => {
    const root = 'local/cards/fixture.png/';
    const bundle = equipmentExample();
    bundle.definition.functions.dispatch = { reads: [], description: 'Dormant dispatch' };
    const check = async (text: string): Promise<Result> => {
        bundle.functions.dispatch = `// 规则\r\n  ${text}`;
        return checkDraft({ root, files: projectVariableFiles(root, bundle) }, [], { checkOnly: true });
    };
    for (const text of ['true', '({ready:true})', 'async () => true', 'async function ok() {}',
        'function* gen() {}', 'async function* gen() {}', 'class Invalid {}', '(() => () => 1)()',
        '(() => true, () => false)', '() => 1); (() => 2']) {
        const result = await check(text);
        assert.equal(result.ok, false, text);
        const issue = result.diagnostics[0];
        assert.equal(issue.code, 'function-shape', text);
        assert.equal(issue.path, 'variables/functions/dispatch.js');
        assert.equal(issue.functionId, 'dispatch');
        assert.equal(issue.line, 2);
        if (!text.startsWith('(')) {assert.equal(issue.column, 3);}
    }
    for (const text of ['(function () { return true; })', 'function named() { return true; }',
        '([n]) => n', '(() => { function* inner() {} return true; }) // valid']) {
        assert.equal((await check(text)).ok, true, text);
    }
});

test('checkOnly and trials compile even dormant functions with QuickJS before initializing the opening', async () => {
    const root = 'local/cards/fixture.png/';
    const bundle = equipmentExample();
    bundle.definition.functions.dispatch = { reads: [], description: 'Dormant dispatch' };
    const draft = () => ({ root, files: projectVariableFiles(root, bundle) });
    for (const [text, line, column] of [
        ['() => { using item = null; return true; }', 1, 15],
        ['() => {\r\n  using item = null; return true;\r\n}', 2, 9],
        ['() => { /*明天🌦*/ using item = null; }', 1, 24],
    ] as const) {
        bundle.functions.dispatch = text;
        for (const options of [{ checkOnly: true }, {}, { state: bundle.definition.initial }]) {
            const result: Result = await checkDraft(draft(), [], options);
            assert.equal(result.ok, false, text);
            const issue = result.diagnostics[0];
            assert.equal(issue.code, 'function-syntax');
            assert.equal(issue.engine, 'QuickJS');
            assert.equal(issue.functionId, 'dispatch');
            assert.equal(issue.path, 'variables/functions/dispatch.js');
            assert.equal(issue.line, line);
            assert.equal(issue.column, column);
            assert.ok(issue.message);
            assert.equal(issue.opening, undefined);
        }
    }
    bundle.functions.dispatch = '() => { throw new Error("never called"); }';
    assert.ok((await checkDraft(draft(), [], { checkOnly: true })).ok);
    bundle.functions.dispatch = '() => { using item = null; return true; }';
    assert.equal((await checkDraft(draft(), [], { checkOnly: true })).ok, false);
});

test('draft checks and trials report the undeclared root that would block a live publication', async () => {
    const root = 'local/cards/fixture.png/';
    const bundle = equipmentExample(), definition = bundle.definition;
    const draft = () => ({ root, files: projectVariableFiles(root, bundle) });
    const power = { path: ['power'], value: { literal: 10 } };
    definition.initial = { coins: 5 };
    definition.schema = {};
    definition.rules = [{ ...power, id: 'power', kind: 'derive', description: 'Power' }];
    definition.actions = [];
    definition.triggers = [];
    definition.constraints = [];
    definition.access = [{ path: ['power'], direct: true, description: 'Power' }];
    const unowned = (result: Result) => {
        assert.equal(result.ok, false);
        assert.equal(result.diagnostics[0].code, 'unowned-root');
        assert.deepEqual(result.diagnostics[0].path, ['power']);
    };
    unowned(await checkDraft(draft(), [], { checkOnly: true }));
    definition.rules = [];
    definition.actions = [{ id: 'train', title: 'Train', description: 'Train', parameters: { type: 'object' },
        conversions: [], requires: { literal: true }, effects: [power] }];
    const train = [{ action: 'train', params: {} }];
    unowned(await checkDraft(draft(), train));
    unowned(await checkDraft(draft(), [{ op: 'set', path: ['power'], value: 10 }], { state: { coins: 5 } }));
    definition.initial.power = 0;
    assert.equal((await checkDraft(draft(), train, { state: { coins: 5 } })).ok, true);
});

// C2: the exact desired draft may already be saved elsewhere; a genuinely
// different edit must remain untouched (unnecessary rejection / lost author work).
test('C2: identical concurrent draft saves succeed, divergent edits remain protected', async () => {
    const path = 'local/cards/fixture.png/variables/definition.json';
    let content = 'same final content', writes = 0;
    const { saveDraft } = runInNewContext(source + '\n({saveDraft})', {
        currentCard: () => ({ avatar: 'fixture.png' }),
        workspaceRepository: { readWorkspace: async () => ({ localSources: [] }), commitWorkspaceMutation: async () => { writes++; return { committed: true }; } },
        readFiles: async () => [{ path, content }], runCardFiles: async () => ({ root: 'local/cards/fixture.png/' }),
        buildWorkspacePreconditions: () => [], INTERNAL_WORKSPACE_TOOL_NAMES: { BATCH_WRITE_FILES: 'BatchWriteFiles' },
        reject: (code: string) => { throw new Error(code); },
    });
    const draft = { root: 'local/cards/fixture.png/', avatar: 'fixture.png', files: [{ path, content: 'before' }] }, updates = [{ path, content }];
    await saveDraft(draft, updates); assert.equal(writes, 1);
    content = 'someone else edited this';
    await assert.rejects(saveDraft(draft, updates), { message: 'draft-conflict' }); assert.equal(writes, 1);
});

// 试算错参必须定位到选项；省略状态和接续已有状态必须能区分，否则规则验收会得出假结论。
test('draft trials diagnose misspelled options and keep explicit continuation state', async () => {
    const api = state3JsApiNamespace({ checkDraft });
    const root = 'local/cards/fixture.png/';
    const draft = { root, files: projectVariableFiles(root, equipmentExample()) };
    const trial = async (...options: unknown[]) => (await api.checkDraft(draft, [], ...options)) as Result;
    const first = await trial();
    assert.ok(first.ok);
    const state = structuredClone(first.state) as { hero: { health: number } };
    state.hero.health = 36;
    const next = await trial({ state });
    assert.ok(next.ok); assert.equal((next.state as typeof state).hero.health, 36);
    for (const field of ['baseState', 'staet', 'other']) {
        const failed = await trial({ state, [field]: 'private-data' });
        assert.equal(failed.ok, false);
        assert.equal(failed.diagnostics[0].field, field);
        assert.ok((failed.diagnostics[0].allowed as string[]).includes('state'));
        assert.equal(JSON.stringify(failed).includes('private-data'), false);
    }
});
