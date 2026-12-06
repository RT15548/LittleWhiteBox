import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { diagnostic, reject } from '../engine/diagnostics.js';
import { checkOpenings, initialize, settle } from '../engine/settle.js';
import { compileDefinition } from '../definition/compile.js';
import { projectVariableFiles, variableBundleFromFiles } from '../definition/card-files.js';
import { equipmentExample } from '../definition/example.js';
import { state3JsApiNamespace } from '../skill/public-api.js';
import type { Result } from '../types.js';

const source = ts.transpileModule(readFileSync(new URL('../definition/authoring.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText.replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');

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
    const checkDraft = runInNewContext(source + '\ncheckDraft', { diagnostic, reject, checkOpenings, initialize, settle, compileDefinition, variableBundleFromFiles });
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
