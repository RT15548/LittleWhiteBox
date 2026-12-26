import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { state3JsApiNamespace, withExtensionJsApiManifest } from '../../variables/state3/skill/public-api.js';
import { analyzeJavaScriptApiRequest as analyzeRequest, runJavaScriptApi as runRequest } from '../runtime-src/jsapi-runtime.js';
import { withAuthoringJsApiManifest } from '../shared/authoring-jsapi.js';
import { createWorkspaceScriptFiles } from '../app-src/workspace/script-files.js';
import { upsertLocalSourceFile } from '../shared/local-workspace-kernel.js';
import { CARD_SKILL } from '../../card-workspace/assistant-contract.js';
import { DESIGN_FILE, rootFor } from '../../card-workspace/files.js';
import { STATE3_SKILL, cardWorkspaceRequest } from '../../variables/state3/skill/contract.js';
import { STATE2_SKILL } from '../../variables/state2/skill/contract.js';
import { equipmentExample } from '../../variables/state3/definition/example.js';
import { projectVariableFiles } from '../../variables/state3/definition/card-files.js';
import { compileDefinition } from '../../variables/state3/definition/compile.js';
import { settle } from '../../variables/state3/engine/settle.js';
import { runFunctionInVm } from '../../variables/state3/engine/functions.js';
import { getAt } from '../../variables/state3/engine/data.js';
import { accepted, fixture } from '../../variables/state3/tests/fixture.js';
import type { Bundle, Expression, Json, Write } from '../../variables/state3/types.js';
import type * as Authoring from '../../variables/state3/definition/authoring.js';

interface JsRequest { code: string; purpose?: string; manifest: ReturnType<typeof withExtensionJsApiManifest>; st?: object; signal?: AbortSignal }
const analyze = analyzeRequest as unknown as (input: JsRequest) => { requestKind: string };
const run = runRequest as unknown as (input: JsRequest) => Promise<{ ok: boolean; requestKind: string; output: unknown; execution: { errorCode: string } }>;

async function loadDraftChecker(): Promise<Pick<typeof Authoring, 'checkDraft' | 'verifyDraft'>> {
    const authoring = fileURLToPath(new URL('../../variables/state3/definition/authoring.ts', import.meta.url));
    const pure = new Set(['./digest.js', './format.js', './card-files.js', './compile.js', '../engine/settle.js', '../engine/diagnostics.js']);
    const output = await build({
        stdin: { contents: 'export {checkDraft,verifyDraft} from ' + JSON.stringify(authoring) + ';', resolveDir: path.dirname(authoring) },
        bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent',
        plugins: [{ name: 'draft-host-boundary', setup(builder) {
            builder.onResolve({ filter: /.*/ }, args => {
                if (args.importer !== authoring) {return undefined;}
                return pure.has(args.path) || args.path === '../verification/runner.js'
                    ? { path: pathToFileURL(path.resolve(path.dirname(authoring), args.path.replace(/\.js$/, '.ts'))).href, external: true }
                    : { path: args.path, namespace: 'host-stub' };
            });
            builder.onLoad({ filter: /.*/, namespace: 'host-stub' }, () => ({ contents:
                'export const runCardFiles=undefined,currentCard=undefined,readCharacter=undefined,replaceVariableBundle=undefined,readFiles=undefined,workspaceRepository=undefined,upsertLocalSourceFile=undefined,removeLocalSourcePath=undefined,buildWorkspacePreconditions=undefined,INTERNAL_WORKSPACE_TOOL_NAMES=undefined;' }));
        } }],
    });
    // eslint-disable-next-line no-unsanitized/method -- Execute compiled local production code, never model input.
    return import('data:text/javascript;base64,' + Buffer.from(output.outputFiles[0].text).toString('base64'));
}

test('V3 assistant surface preserves read/effect classification and excludes private methods', async () => {
    let writes = 0;
    const api = state3JsApiNamespace({ inspect: () => ({ ok: true }), apply: () => { writes++; return { ok: true }; }, secret: () => 'private' });
    assert.equal(api.secret, undefined);
    const manifest = withExtensionJsApiManifest({ allowedPaths: ['ctx.chat'], callablePaths: [], apiSemantics: {}, namespaces: {} });
    for (const name of ['inspect', 'preview', 'previewRequest', 'tryDefinition', 'checkDraft', 'verifyDraft', 'settings',
        'listFailures', 'getFailure', 'replayFailure', 'verifyFailure']) {
        assert.equal(analyze({ code: 'return await st.state3.' + name + '();', manifest }).requestKind, 'read');
    }
    for (const name of ['apply', 'undo', 'enable', 'importRules', 'openDraft', 'saveCardDraft']) {
        assert.equal(analyze({ code: 'return await st.state3.' + name + '();', manifest }).requestKind, 'effect');
    }
    const result = await run({ code: 'return await st.state3.apply([]);', purpose: 'Commit', manifest, st: { state3: api } });
    assert.equal(result.ok, true); assert.equal(writes, 1);
    const denied = await run({ code: 'return st.state3.secret();', purpose: 'Inspect', manifest, st: { state3: api } });
    assert.equal(denied.ok, false); assert.equal(denied.execution.errorCode, 'jsapi_execution_failed');
});

// Missing the author's decisions can make the draft and its checks agree on the same omission.
test('V3 keeps the definition selected and points to this card’s design when available; V2 keeps its task', () => {
    const root = rootFor('验收 卡.png'), card = { root, name: 'Example',
        files: ['card.json', 'tasks/init.md', 'variables/definition.json'].map(path => ({ path: root + path })) };
    const open = (version: string) => cardWorkspaceRequest(card, { variables: true, version });
    assert.equal(open('3.0').designPath, undefined);
    assert.equal(open('3.0').workPath, undefined);
    assert.equal(open('3.0').checksPath, undefined);
    card.files.push({ path: root + DESIGN_FILE }, { path: root + 'work.md' }, { path: root + 'checks/财务.json' });
    const v3 = open('3.0'), v2 = open('2.0');
    assert.equal(v3.skillId, STATE3_SKILL.id);
    assert.equal(v3.selectedFilePath, root + 'variables/definition.json');
    assert.equal(v3.designPath, root + DESIGN_FILE);
    assert.equal(v3.workPath, root + 'work.md');
    assert.equal(v3.checksPath, root + 'checks/');
    assert.equal(cardWorkspaceRequest(card).workPath, v3.workPath);
    assert.equal(v2.skillId, STATE2_SKILL.id);
    assert.equal(v2.designPath, undefined);
    assert.equal(v2.selectedFilePath, root + 'tasks/init.md');
    assert.equal(cardWorkspaceRequest(card, { variables: false }).skillId, CARD_SKILL.id);
});

test('P06: stopping the assistant also stops the underlying draft execution', async () => {
    const { verifyDraft } = await loadDraftChecker(), bundle = equipmentExample(), root = 'local/card-files/example/';
    const controller = new AbortController();
    bundle.definition.rules = [];
    bundle.definition.initial = { hero: { health: 80, maxHealth: 100, baseHealth: 60, condition: 'ok', amulet: true } };
    bundle.definition.triggers = [{ id: 'repeat', description: 'repeat', when: { literal: true },
        effects: [{ path: ['hero', 'baseHealth'], value: { op: 'add', args: [{ get: ['hero', 'baseHealth'] }, { literal: 1 }] } }] }];
    const draft = { root, name: 'Example', avatar: 'example.png', files: projectVariableFiles(root, bundle) };
    let pending: ReturnType<typeof verifyDraft> | undefined;
    const namespace = state3JsApiNamespace({
        openDraft: async () => draft,
        verifyDraft(...args: Parameters<typeof verifyDraft>) {
            pending = verifyDraft(...args);
            setTimeout(() => controller.abort(), 0);
            return pending;
        },
    }, controller.signal);
    const request = { cases: [{ name: 'loop', state: bundle.definition.initial, steps: [
        { stage: 'after', input: [], expect: { success: [{ literal: true }] } },
    ] }] };
    const result = await run({ code: 'return await st.state3.verifyDraft(await st.state3.openDraft(), ' + JSON.stringify(request) + ');',
        purpose: 'Cancel', signal: controller.signal, manifest: withExtensionJsApiManifest(), st: { state3: namespace } });
    assert.ok(pending);
    const report = await pending;
    assert.equal(result.ok, false);
    assert.equal(report.diagnostics[0]?.code, 'cancelled');
    assert.equal(report.cases[0].steps[0].result?.diagnostics?.[0].code, 'cancelled');
    assert.equal(report.status, 'incomplete');
});

test('documented authoring examples execute the production checker and leave chat state unchanged', async () => {
    const { checkDraft, verifyDraft } = await loadDraftChecker(), host = fixture(), bundle = equipmentExample();
    const avatar = '护符 测试.png', root = rootFor(avatar);
    const draft: Authoring.Draft = { root, avatar, name: 'Example', files: projectVariableFiles(root, bundle) };
    const unfinished = { ...draft, files: [{ path: root + 'variables/definition.json', content: '{"name":"draft"}' }] };
    const originalDraft = structuredClone(unfinished);
    const invalid = await checkDraft(unfinished, []);
    assert.equal(invalid.ok, false); assert.ok(invalid.diagnostics[0].errors);
    assert.deepEqual(unfinished, originalDraft);
    accepted(await host.service.enable(bundle)); const before = host.saved();
    // Reuse the documented request verbatim. A stale verdict after editing a
    // rule would let the assistant deliver a broken card as verified.
    let savedRequest: string | undefined;
    const namespace = state3JsApiNamespace({
        openDraft: async () => structuredClone(draft), checkDraft, inspect: () => host.service.inspect(),
        verifyDraft(snapshot: Authoring.Draft, request: unknown) {
            savedRequest ??= JSON.stringify(request);
            return verifyDraft(snapshot, request);
        },
        tryDefinition: (candidate: Bundle, input: unknown, options: { state: Json }) => settle(compileDefinition(candidate), options.state, input),
        preview: host.service.preview,
    });
    let readTrials = false;
    const workspace = createWorkspaceScriptFiles({
        readWorkspace: async () => {
            assert.ok(savedRequest);
            readTrials = true;
            return { localSources: upsertLocalSourceFile([], root + 'checks/equipment.json', savedRequest).nextSources };
        },
        flush: async () => true, run: undefined, signal: undefined, callHostTool: undefined,
    });
    const execute = (code: string) => run({ code, purpose: 'Trial documented example',
        manifest: withAuthoringJsApiManifest(withExtensionJsApiManifest()), st: { state3: namespace, workspace } });
    const markdown = (await Promise.all(['SKILL.md', 'references/api.md'].map(file =>
        readFile(new URL('../../variables/state3/skill/' + file, import.meta.url), 'utf8')))).join('\n');
    let replay: string | undefined;
    for (const [, language, code] of markdown.matchAll(/\x60\x60\x60(js|javascript)\r?\n([\s\S]*?)\x60\x60\x60/g)) {
        if (language === 'javascript') {
            const state = accepted(await host.service.inspect()).state, input = [7];
            assert.equal(await runFunctionInVm({ id: 'health_bonus', source: code, input, state, reads: [['hero', 'baseHealth']] }), Number(getAt(state, ['hero', 'baseHealth'])) + input[0]);
        } else {
            readTrials = false;
            const result = await execute(code);
            if (readTrials) {replay = code;}
            assert.equal(result.ok, true, JSON.stringify(result.execution));
            assert.equal((result.output as { ok: boolean }).ok, true);
        }
    }
    assert.ok(replay);
    const trial = async (candidate: Bundle) => {
        draft.files = projectVariableFiles(root, candidate);
        const result = await execute(replay);
        assert.ok(result.ok, JSON.stringify(result.execution));
        return result.output as { version: string; cases: { status: string; firstFailure: number }[] };
    };
    const broken = structuredClone(bundle);
    broken.definition.actions[0].effects[0].value = { literal: true };
    const good = await trial(bundle), failed = await trial(broken), fixed = await trial(bundle);
    assert.deepEqual([good, failed, fixed].map(r => r.cases[0].status), ['pass', 'mismatch', 'pass']);
    assert.equal(failed.cases[0].firstFailure, 0);
    assert.notEqual(failed.version, good.version);
    assert.equal(fixed.version, good.version);
    draft.warnings = [{ path: root + 'checks/', message: 'offline' }];
    readTrials = false;
    const unavailable = await execute(replay);
    assert.equal(unavailable.ok, true);
    assert.equal((unavailable.output as { ok: boolean }).ok, false);
    assert.equal(readTrials, false);
    draft.warnings = [{ path: root + 'work.md', message: 'offline' }];
    assert.equal((await trial(bundle)).cases[0].status, 'pass');
    assert.deepEqual(host.saved(), before);
});

// A green score check can hide a missing health update. Exercise the shipped trial, not a copy of its assertions.
test('the assessment walkthrough distinguishes partial actions, stale conditions and lost rewards', async () => {
    const { verifyDraft } = await loadDraftChecker();
    const examples = new URL('../../variables/state3/skill/references/examples/', import.meta.url);
    const guide = await readFile(new URL('assessment.md', examples), 'utf8');
    const code = /\x60\x60\x60js\r?\n([\s\S]*?)\x60\x60\x60/.exec(guide)?.[1];
    assert.ok(code);
    const original = JSON.parse(await readFile(new URL('assessment/variables/definition.json', examples), 'utf8')) as Bundle['definition'];
    const avatar = '判定 测试.png', root = rootFor(avatar);
    const trial = async (effects: Write[]) => {
        const definition = structuredClone(original);
        definition.actions[0].effects = effects;
        const draft = { root, avatar, name: definition.name, files: projectVariableFiles(root, { definition, functions: {} }) };
        const state3 = state3JsApiNamespace({ openDraft: async () => draft, verifyDraft });
        const result = await run({ code, purpose: 'Verify assessment', manifest: withExtensionJsApiManifest(), st: { state3 } });
        assert.equal(result.ok, true, JSON.stringify(result.execution));
        return result.output as { ok: boolean; cases: { steps: { status: string; checks?: { status: string }[]; skipped?: string }[] }[] };
    };
    const [record, award] = original.actions[0].effects;
    const win = { op: 'eq', args: [{ param: ['hp'] }, { literal: 40 }] };
    const health = { get: ['hero', 'health'] }, score = { get: ['score'] };
    const conditional = (path: string[], ...args: Expression[]) => ({ path, value: { op: 'if', args } });
    const payIf = (condition: Expression) => conditional(['score'], condition, award.value!, score);
    const faults: [Write[], number, number][] = [
        [[award], 0, 0],
        [[conditional(['hero', 'health'], win, health, record.value!), award], 1, 0],
        [[record, payIf({ op: 'eq', args: [health, { literal: 40 }] })], 1, 1],
        [[record, conditional(['score'], win, { literal: 10 }, score)], 1, 1],
        [[record, payIf({ op: 'lt', args: [score, { literal: 10 }] })], 2, 1],
    ];
    for (const [effects, step, check] of faults) {
        const result = await trial(effects), steps = result.cases[0].steps;
        assert.equal(result.ok, false);
        assert.equal(steps[step].checks?.[check].status, 'mismatch');
        assert.equal(steps[step].checks?.[1 - check].status, 'pass');
        assert.equal(steps[step + 1].skipped, 'previous-step');
    }
    const fixed = await trial(original.actions[0].effects);
    assert.ok(fixed.ok);
    assert.deepEqual(fixed.cases[0].steps.map(step => step.status), ['pass', 'pass', 'pass', 'pass']);
});
