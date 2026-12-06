import { createIdentifier } from '../../../shared/common/identifier.js';
import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import Dexie from '../../../libs/dexie.mjs';
import { unzipSync, strFromU8 } from '../../../libs/fflate.mjs';
import { createWorkspaceRepository } from '../shared/workspace-repository.js';
import { buildWorkspacePreconditions, captureWorkspacePath } from '../shared/workspace-preconditions.js';
import { normalizeLocalSources, upsertLocalSourceFile, findLocalFileByPath } from '../shared/local-workspace-kernel.js';
import { createWorkspaceStore } from '../app-src/workspace/workspace-store.js';
import { createLocalSourcesToolRuntime } from '../shared/local-sources-tool-runtime.js';
import { createLocalSourcesManager } from '../app-src/workspace/local-sources.js';
import { createWorkspaceScriptFiles } from '../app-src/workspace/script-files.js';
import { createHostToolRequestController } from '../app-src/runtime/host-tool-requests.js';
import { closeAssistantWorkspace } from '../app-src/workspace/workspace-lifecycle.js';
import { loadWorkspaceHostTools } from './helpers/workspace-host.js';
import { observeBackgroundTask } from '../../../shared/common/async-errors.js';
import { rebaseCardName } from '../../card-workspace/rename.js';


// Acceptance contracts: UI writes cannot lose authored work; disjoint edits
// commute; overlapping edits/trees fail atomically; failed/conflicting saves
// preserve drafts; only committed/read paths advance the model's evidence.
// A failed/late save must not freeze unrelated work; canceling a model wait
// must not discard the user's save or dispatch a canceled write later.
// Conflict recovery must not send unrelated documents to the model (privacy /
// token cost); own pending/ack-lost writes must not create false conflicts;
// close must drain host writes, and a transient UI failure must be retryable.
// Repeated failed/lost receipts must retain the uncertain write and latest draft
// without false conflicts or changing originals (lost work / blocked saving).
// Every download must contain visible drafts, including deleted-file drafts,
// without saving/discarding them (an apparently successful backup could lose work).
const executeToolCall = await loadWorkspaceHostTools();
const fileA = 'local/story/a.md', fileB = 'local/story/b.md';
const initial = upsertLocalSourceFile(upsertLocalSourceFile([], fileA, 'A0').nextSources, fileB, 'B0').nextSources;
const content = (sources, path = fileA) => findLocalFileByPath(sources, path)?.file.content;

async function setup(t) {
    t.mock.method(console, 'info', () => {});
    const name = `workspace-contract-${createIdentifier()}`;
    const a = new Dexie(name), b = new Dexie(name);
    for (const database of [a, b]) database.version(1).stores({ workspace: 'id', workspaceImageBlobs: 'id' });
    await a.open(); await b.open();
    await a.table('workspace').put({ id: 'main', localSources: initial });
    t.after(async () => { b.close(); await a.delete(); });
    return { a, b, ra: createWorkspaceRepository(a), rb: createWorkspaceRepository(b) };
}

async function commit(repository, name, args, base = initial) {
    return repository.commitWorkspaceMutation({ name, args, preconditions: buildWorkspacePreconditions(name, args, base),
        execute: async localSources => {
            let nextSources = null;
            const result = await executeToolCall(name, args, { localSources, onLocalSourcesUpdated: sources => { nextSources = sources; } });
            return { result, nextSources };
        },
    });
}

test('old-window UI saves cannot overwrite new content; two connections retain disjoint edits', async t => {
    const { ra, rb } = await setup(t);
    const oldState = await rb.readWorkspace();
    const ui = createWorkspaceStore({ state: oldState, repository: rb });
    assert.equal((await commit(ra, 'Write', { path: fileA, content: 'A1' })).committed, true);
    oldState.viewerMode = 'diff'; oldState.workspaceWidth = 600;
    assert.equal((await ui.persistWorkspaceUiState()).ok, true);
    assert.equal(content((await ra.readWorkspace()).localSources), 'A1');
    assert.equal((await commit(rb, 'Write', { path: fileB, content: 'B1' })).committed, true);
    const saved = await ra.readWorkspace();
    assert.equal(content(saved.localSources), 'A1'); assert.equal(content(saved.localSources, fileB), 'B1');
    assert.equal(saved.workspaceWidth, 600);
});

test('simultaneous writes to one path have exactly one winner', async t => {
    const { ra, rb } = await setup(t);
    const results = await Promise.all([commit(ra, 'Write', { path: fileA, content: 'left' }), commit(rb, 'Write', { path: fileA, content: 'right' })]);
    assert.equal(results.filter(result => result.committed).length, 1);
    const conflict = results.find(result => !result.committed);
    assert.equal(conflict.result.error, 'workspace_conflict');
    assert.ok(conflict.result.conflictPaths.includes(fileA));
});

test('creating different files beneath the same new parent does not conflict', async t => {
    const { ra, rb } = await setup(t);
    for (const [repo, path] of [[ra, 'local/new/x.md'], [rb, 'local/new/y.md']]) {
        assert.equal((await commit(repo, 'Write', { path, content: path })).committed, true);
    }
    const saved = (await ra.readWorkspace()).localSources;
    assert.equal(content(saved, 'local/new/x.md'), 'local/new/x.md');
    assert.equal(content(saved, 'local/new/y.md'), 'local/new/y.md');
});

test('directory delete/move/clear cannot erase a newly created child; file moves protect destination', async t => {
    const { ra, rb } = await setup(t);
    await commit(ra, 'Write', { path: 'local/story/new.md', content: 'new' });
    for (const [name, args] of [['Delete', { path: 'local/story/' }], ['Move', { fromPath: 'local/story/', toPath: 'local/archive/' }], ['Delete', { path: 'local/' }]]) {
        assert.equal((await commit(rb, name, args)).result.error, 'workspace_conflict');
    }
    await commit(ra, 'Write', { path: 'local/target.md', content: 'destination' }, (await ra.readWorkspace()).localSources);
    assert.equal((await commit(rb, 'Move', { fromPath: fileA, toPath: 'local/target.md', overwrite: true })).result.error, 'workspace_conflict');
    assert.equal(content((await ra.readWorkspace()).localSources, 'local/story/new.md'), 'new');
});

test('batch and patch conflicts or storage failures never partially commit', async t => {
    const { a, ra, rb } = await setup(t);
    await commit(ra, 'Write', { path: fileB, content: 'B1' });
    const batch = await commit(rb, 'BatchWriteFiles', { files: [{ path: fileA, content: 'changed' }, { path: fileB, content: 'changed' }] });
    assert.equal(batch.result.error, 'workspace_conflict');
    const patch = await commit(rb, 'apply_patch', { files: [
        { path: fileA, edits: [{ oldString: 'A0', newString: 'A2' }] },
        { path: fileB, edits: [{ oldString: 'B0', newString: 'B2' }] },
    ] });
    assert.equal(patch.result.error, 'workspace_conflict');
    const before = await ra.readWorkspace();
    const failed = t.mock.method(a.table('workspace'), 'put', async () => { throw new Error('disk full'); });
    await assert.rejects(commit(ra, 'BatchWriteFiles', { files: [{ path: fileA, content: 'lost?' }, { path: fileB, content: 'lost?' }] }, before.localSources), /disk full/);
    failed.mock.restore();
    assert.deepEqual(await ra.readWorkspace(), before);
    const controller = new AbortController(); controller.abort();
    await assert.rejects(ra.commitWorkspaceMutation({ name: 'Write', args: { path: fileA }, preconditions: [], signal: controller.signal }), /tool_aborted/);
});

function editorWindow(t, repository, sources = initial, { beforeReceipt, timeout = 1000, render } = {}) {
    const previous = globalThis.window;
    globalThis.window = { setTimeout, location: { search: '' }, matchMedia: () => ({ matches: false }) };
    t.after(() => { globalThis.window = previous; });
    const state = { localSources: normalizeLocalSources(sources), workspaceDrafts: {}, runtime: {}, isWorkspaceOpen: true, selectedFilePath: fileA, viewerMode: 'current' };
    let cache = state.localSources;
    const runtime = createLocalSourcesToolRuntime({ repository, getLocalSources: () => cache, setLocalSources: value => { cache = value; }, normalizeLocalSourcesSnapshot: normalizeLocalSources, executeToolCall });
    const pending = new Map();
    const active = new Map();
    const controller = createHostToolRequestController({ state, pendingToolCalls: pending, createRequestId: () => createIdentifier(), REQUEST_TIMEOUT_MS: timeout,
        flushBeforeToolCall: options => manager.flushPendingWorkspaceChanges(options),
        post: (type, payload) => {
            if (type === 'xb-assistant:tool-abort') { active.get(payload.requestId)?.abort(); return; }
            if (type !== 'xb-assistant:tool-call') return;
            let observations = [];
            let conflictSnapshot;
            const abort = new AbortController();
            active.set(payload.requestId, abort);
            void runtime.execute(payload.name, payload.arguments, { workspaceMeta: payload.workspaceMeta,
                signal: abort.signal,
                onWorkspaceObserved: value => { observations = value; },
                onWorkspaceConflict: value => { conflictSnapshot = value; },
                onLocalSourcesUpdated: value => { observeBackgroundTask(manager.applyExternalLocalSources(value), { source: import.meta.url, operation: "onLocalSourcesUpdated" }); },
            }).then(async result => {
                if (await beforeReceipt?.(payload, result) === false) return;
                pending.get(payload.requestId)?.resolve(result, observations, conflictSnapshot);
            }, error => pending.get(payload.requestId)?.reject(error)).finally(() => active.delete(payload.requestId));
        },
    });
    const manager = createLocalSourcesManager({ state, createRequestId: () => createIdentifier(), persistWorkspaceUiState: async () => ({ ok: true }), confirm: async () => true, callHostTool: controller.callHostTool,
        render: () => render?.(state), renderWorkspaceOnly: () => render?.(state) });
    return { state, manager, controller, runtime, pending };
}

// A script transforms the actual editor text. A newer edit to an output must
// survive an attempted multi-file write, without leaving the other outputs behind.
test('workspace script reads the editor, retries a conflicting batch and saves Chinese paths atomically', async t => {
    const { ra, rb } = await setup(t);
    const { state, controller, manager } = editorWindow(t, rb);
    const run = state.activeRun = { id: 'script', toolRequestIds: new Set(), workspaceBaseline: initial };
    const api = createWorkspaceScriptFiles({ run, signal: new AbortController().signal,
        readWorkspace: rb.readWorkspace, flush: manager.flushPendingWorkspaceChanges, callHostTool: controller.callHostTool });
    manager.updateLocalFileContent(fileA, '用户草稿');
    assert.equal(await api.read(fileA), '用户草稿');
    const svg = 'local/cards/写卡.png/图.svg';
    const files = [{ path: svg, content: '<svg/>\r\n' }, { path: fileA, content: '完成' }];
    await commit(ra, 'Write', { path: fileA, content: '用户再次保存' }, (await ra.readWorkspace()).localSources);
    await assert.rejects(api.write(files), error => error.code === 'workspace_conflict' && error.details.paths.includes(fileA));
    assert.deepEqual(await api.list('local/cards/'), []);
    assert.equal(await api.read(fileA), '用户再次保存');
    assert.deepEqual(await api.write(files), [svg, fileA]);
    assert.deepEqual(await api.list('local/cards/写卡.png/'), [svg]);
    assert.equal(await api.read(svg), files[0].content);
    assert.equal(content((await ra.readWorkspace()).localSources), '完成');
});

// Reading one file must not block a move or discard an unrelated empty folder (lost workspace structure).
test('reading a file preserves unrelated empty folders through a move and delete', async t => {
    const { ra, rb } = await setup(t);
    const empty = 'local/empty/', keep = 'local/keep/', renamed = 'local/renamed/';
    for (const path of [empty, keep]) await commit(ra, 'CreateDirectory', { path }, (await ra.readWorkspace()).localSources);
    const saved = (await ra.readWorkspace()).localSources;
    const { state, controller, manager } = editorWindow(t, rb, saved);
    const run = state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: saved };
    const script = createWorkspaceScriptFiles({ run, readWorkspace: rb.readWorkspace, flush: manager.flushPendingWorkspaceChanges, callHostTool: controller.callHostTool });
    assert.equal(await script.read(fileA), 'A0');
    await commit(ra, 'BatchWriteFiles', { files: [{ path: fileA, content: 'A1' }, { path: fileB, content: 'B1' }] }, saved);
    assert.equal(await script.read(fileA), 'A1');
    await assert.rejects(script.write([{ path: fileB, content: 'stale' }]), { code: 'workspace_conflict' });
    assert.equal((await controller.callHostTool('Move', { fromPath: empty, toPath: renamed }, { runId: run.id })).ok, true);
    assert.equal((await controller.callHostTool('Delete', { path: renamed }, { runId: run.id })).ok, true);
    const final = (await rb.readWorkspace()).localSources;
    assert.equal(captureWorkspacePath(final, 'local/keep').kind, 'directory');
    assert.equal(captureWorkspacePath(final, 'local/renamed').kind, 'absent');
    assert.equal(content(final), 'A1');
    assert.equal(content(final, fileB), 'B1');
});

// Losing a script receipt blocks the author's next edit; accepting a stale one can erase another window's work.
test('script reads and writes carry across tools; a later unseen change is still protected', async t => {
    const { ra, rb } = await setup(t);
    const { state, controller, manager } = editorWindow(t, rb);
    state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: initial };
    const run = { runId: 'run' }, path = 'local/new/test.md';
    const script = () => createWorkspaceScriptFiles({ run: state.activeRun, readWorkspace: rb.readWorkspace,
        flush: manager.flushPendingWorkspaceChanges, callHostTool: controller.callHostTool });
    const write = (path, content) => script().write([{ path, content }]);
    const patch = edit => controller.callHostTool('apply_patch', { files: [{ path, edits: [edit] }] }, run);
    await write(path, 'header\nv1');
    assert.deepEqual(await write(path, 'header\nstock\nv2'), [path]);
    const row2 = { startLine: 2, endLine: 2, newString: 'stock updated' };
    assert.equal((await patch(row2)).ok, true);
    assert.equal((await patch({ startLine: 1, endLine: 1, newString: 'title' })).ok, true);
    assert.equal((await patch({ oldString: 'v2', newString: 'v3' })).ok, true);
    assert.equal(content((await ra.readWorkspace()).localSources, path), 'title\nstock updated\nv3');
    await write(fileB, 'destination');
    assert.equal((await controller.callHostTool('Move', { fromPath: path, toPath: fileB, overwrite: true }, run)).ok, true);
    assert.equal(content((await ra.readWorkspace()).localSources, fileB), 'title\nstock updated\nv3');
    await write(fileB, 'latest');
    await commit(ra, 'Write', { path: fileB, content: 'external' }, (await ra.readWorkspace()).localSources);
    assert.equal(await script().read(fileB), 'external');
    assert.deepEqual(await write(fileB, 'reviewed'), [fileB]);
    await commit(ra, 'Write', { path: fileB, content: 'new change' }, (await ra.readWorkspace()).localSources);
    const refused = await controller.callHostTool('Delete', { path: fileB }, run);
    assert.equal(refused.error, 'workspace_conflict');
    assert.ok(refused.message);
    await assert.rejects(write(fileB, 'stale'), { code: 'workspace_conflict' });
    assert.equal(content((await ra.readWorkspace()).localSources, fileB), 'new change');
    assert.equal(await script().read(fileB), 'new change');
    assert.equal((await controller.callHostTool('Delete', { path: fileB }, run)).ok, true);
    assert.equal(content((await ra.readWorkspace()).localSources, fileB), undefined);
    await assert.rejects(script().write({ path, content: 'bad' }), error => error instanceof TypeError && /array/i.test(error.message));
});

test('after a script reads and commits changed text, patches can edit its current rows without another Read', async t => {
    const { ra, rb } = await setup(t);
    const original = '清单\n苹果\n价格: 10';
    await commit(ra, 'Write', { path: fileA, content: original });
    const base = (await rb.readWorkspace()).localSources;
    const { state, controller, manager } = editorWindow(t, rb, base);
    state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: base };
    const run = { runId: 'run' };
    const script = createWorkspaceScriptFiles({ run: state.activeRun, readWorkspace: rb.readWorkspace, flush: manager.flushPendingWorkspaceChanges, callHostTool: controller.callHostTool });
    const patch = (row, newString) => controller.callHostTool('apply_patch', { files: [{ path: fileA, edits: [{ startLine: row, endLine: row, newString }] }] }, run);
    const edited = original.replace('价格', '库存: 5\n价格');
    await commit(ra, 'Write', { path: fileA, content: edited }, base);
    assert.deepEqual(await script.write([{ path: fileA, content: await script.read(fileA) + '\n备注' }]), [fileA]);
    assert.equal((await patch(3, '库存: 6')).ok, true);
    assert.equal((await patch(4, '价格: 20')).ok, true);
    assert.equal(content((await ra.readWorkspace()).localSources), '清单\n苹果\n库存: 6\n价格: 20\n备注');
});

test('a script can recreate a missing tree, but a competing recreation wins without partial writes', async t => {
    const { ra, rb } = await setup(t);
    const { state, controller, manager } = editorWindow(t, rb);
    state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: initial };
    const script = createWorkspaceScriptFiles({ run: state.activeRun, readWorkspace: rb.readWorkspace, flush: manager.flushPendingWorkspaceChanges, callHostTool: controller.callHostTool });
    const save = (path, value) => script.write([{ path, content: value }]);
    await assert.rejects(script.read('local/story/'), /directory: local\/story/);
    await commit(ra, 'Delete', { path: 'local/story/' });
    await assert.rejects(script.read(fileA), /local_file_not_found/);
    await save(fileA, '重建');
    await save(fileA, '再次写入');
    await assert.rejects(script.read(fileB), /local_file_not_found/);
    await commit(ra, 'Write', { path: fileB, content: '用户重建' }, (await ra.readWorkspace()).localSources);
    await assert.rejects(script.write([{ path: fileA, content: '不应保存' }, { path: fileB, content: '不应覆盖' }]), { code: 'workspace_conflict' });
    const saved = (await rb.readWorkspace()).localSources;
    assert.equal(content(saved), '再次写入'); assert.equal(content(saved, fileB), '用户重建');
});

test('a stale numbered patch returns the current lines and permits a targeted correction without another Read', async t => {
    const { ra, rb } = await setup(t);
    const { state, controller } = editorWindow(t, rb);
    state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: normalizeLocalSources(initial) };
    const patch = oldString => controller.callHostTool('apply_patch', { files: [{ path: fileA, edits: [{ oldString, newString: 'A2' }] }] }, { runId: 'run' });
    await commit(ra, 'Write', { path: fileA, content: 'A1' });
    const rejection = await patch('1\tA0');
    assert.equal(rejection.error, 'workspace_conflict');
    assert.equal(content((await ra.readWorkspace()).localSources), 'A1');
    assert.equal(rejection.issue.candidates[0].content, '1\tA1');
    assert.equal((await patch(rejection.issue.candidates[0].content)).ok, true);
    assert.equal(content((await ra.readWorkspace()).localSources), 'A2');
});

test('after a concurrent insertion an exact price edit succeeds but a queued old line number cannot replace stock', async t => {
    const { ra, rb } = await setup(t);
    const original = 'Header\nOne\nTwo\nThree\nPrice: 10';
    await commit(ra, 'Write', { path: fileA, content: original });
    const base = (await ra.readWorkspace()).localSources;
    const { state, controller } = editorWindow(t, rb, base);
    state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: base };
    await commit(ra, 'Write', { path: fileA, content: 'Updated\nOne\nTwo\nThree\nStock: 8\nPrice: 10' }, base);
    const patch = edit => controller.callHostTool('apply_patch', { files: [{ path: fileA, edits: [edit] }] }, { runId: 'run' });
    assert.equal((await patch({ oldString: '1\tHeader', newString: 'Title' })).error, 'workspace_conflict');
    assert.equal((await patch({ oldString: 'Price: 10', newString: 'Price: 20' })).ok, true);
    assert.equal((await patch({ startLine: 5, endLine: 5, newString: 'Price: 20' })).error, 'workspace_conflict');
    assert.equal(content((await ra.readWorkspace()).localSources), 'Updated\nOne\nTwo\nThree\nStock: 8\nPrice: 20');
});

test('a partial Read authorizes its shown price, not a moved price or the stock at its old line', async t => {
    const { ra, rb } = await setup(t);
    await commit(ra, 'Write', { path: fileA, content: '清单\n苹果\n价格: 10\n香蕉\n价格: 12' });
    const base = (await ra.readWorkspace()).localSources;
    const { state, controller } = editorWindow(t, rb, base);
    state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: base };
    const run = { runId: 'run' };
    const patch = edit => controller.callHostTool('apply_patch', { files: [{ path: fileA, edits: [edit] }] }, run);
    const current = '清单\n苹果\n库存: 5\n价格: 11\n香蕉\n价格: 10';
    await commit(ra, 'Write', { path: fileA, content: current }, base);
    await controller.callHostTool('Read', { scope: 'local', filePath: fileA, limit: 1 }, run);
    assert.equal((await patch({ startLine: 3, endLine: 3, newString: '价格: 20' })).error, 'workspace_conflict');
    const wrongTarget = await patch({ oldString: '价格: 10', newString: '价格: 20' });
    assert.equal(wrongTarget.error, 'workspace_conflict');
    assert.match(wrongTarget.issue.candidates[0].content, /价格: 11/);
    await controller.callHostTool('Read', { scope: 'local', filePath: fileA, offset: 6, limit: 1 }, run);
    assert.equal((await patch({ oldString: '价格: 10', newString: '价格: 20' })).error, 'workspace_conflict');
    assert.equal(content((await ra.readWorkspace()).localSources), current);
    await controller.callHostTool('Read', { scope: 'local', filePath: fileA, offset: 4, limit: 1 }, run);
    assert.equal((await patch({ startLine: 4, endLine: 4, newString: '价格: 20' })).ok, true);
    assert.equal((await patch({ startLine: 2, endLine: 2, newString: '红苹果' })).ok, true);
    assert.equal(content((await ra.readWorkspace()).localSources), current.replace('价格: 11', '价格: 20').replace('苹果', '红苹果'));
});

test('a whole-file rewrite can follow a complete paginated Read of the changed file', async t => {
    const { ra, rb } = await setup(t);
    const { state, controller } = editorWindow(t, rb);
    state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: initial };
    const run = { runId: 'run' };
    await commit(ra, 'Write', { path: fileA, content: '苹果\n香蕉' });
    const read = offset => controller.callHostTool('Read', { scope: 'local', filePath: fileA, offset, limit: 1 }, run);
    const rewrite = () => controller.callHostTool('Write', { filePath: fileA, content: '已整理' }, run);
    await read(1);
    assert.equal((await rewrite()).error, 'workspace_conflict');
    await read(2);
    assert.equal((await rewrite()).ok, true);
    assert.equal(content((await ra.readWorkspace()).localSources), '已整理');
});

for (const edit of [{ oldString: 'A1', newString: 'fixed' }, { startLine: 1, endLine: 1, newString: 'fixed' }]) {
    test('a failed patch cannot authorize a later overwrite: ' + Object.keys(edit)[0], async t => {
        const { ra, rb } = await setup(t);
        const { state, controller } = editorWindow(t, rb);
        const run = state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: normalizeLocalSources(initial) };
        const args = { files: [{ path: fileA, edits: [edit] }] };
        const attempt = () => controller.callHostTool('apply_patch', args, { runId: run.id });
        const external = async (path, value) => commit(ra, 'Write', { path, content: value }, (await ra.readWorkspace()).localSources);
        await external(fileA, 'private A2');
        const result = await attempt();
        assert.equal(result.phase, 'failed');
        assert.equal(result.issue.path, fileA);
        assert.doesNotMatch(JSON.stringify(result), /B0/);
        if (edit.startLine) assert.match(result.issue.candidates[0].content, /private A2/);
        await external(fileB, 'other private file');
        assert.equal((await attempt()).error, 'workspace_conflict');
        assert.equal(content(run.workspaceBaseline), 'A0');
        await external(fileA, 'A1');
        assert.equal((await attempt()).error, 'workspace_conflict');
        assert.equal(content((await ra.readWorkspace()).localSources), 'A1');
        await controller.callHostTool('Read', { scope: 'local', filePath: fileA }, { runId: run.id });
        assert.equal((await attempt()).ok, true);
        assert.equal(content((await ra.readWorkspace()).localSources), 'fixed');
        assert.equal(content(run.workspaceBaseline, fileB), 'B0');
    });
}

test('editor conflict retains latest typing across navigation and repeats conflict after a third edit', async t => {
    const { ra, rb } = await setup(t);
    const { state, manager } = editorWindow(t, rb);
    await commit(ra, 'Write', { path: fileA, content: 'other window' });
    manager.updateLocalFileContent(fileA, 'my draft');
    assert.equal(await manager.flushPendingWorkspaceChanges(), false);
    assert.equal(state.workspaceDrafts[fileA].status, 'conflict');
    manager.updateLocalFileContent(fileA, 'my latest draft');
    manager.selectWorkspaceFile(fileB); manager.selectWorkspaceFile(fileA);
    assert.equal(state.workspaceDrafts[fileA].content, 'my latest draft');
    assert.equal(await manager.flushPendingWorkspaceChanges(), false);
    await commit(ra, 'Write', { path: fileA, content: 'third version' }, (await ra.readWorkspace()).localSources);
    assert.equal(await manager.resolveEditorConflict(fileA, 'mine'), false);
    assert.equal(content((await ra.readWorkspace()).localSources), 'third version');
    assert.equal(await manager.resolveEditorConflict(fileA, 'mine'), true);
    assert.equal(content((await ra.readWorkspace()).localSources), 'my latest draft');
    assert.equal(await manager.flushPendingWorkspaceChanges(), true);
});

test('remote deletion keeps an accessible draft until explicit discard', async t => {
    const { ra, rb } = await setup(t);
    const { state, manager } = editorWindow(t, rb);
    await commit(ra, 'Delete', { path: fileA });
    manager.updateLocalFileContent(fileA, 'still here');
    assert.equal(await manager.flushPendingWorkspaceChanges(), false);
    assert.equal(manager.selectWorkspaceFile(fileA), true);
    manager.ensureWorkspaceSelection();
    assert.equal(state.selectedFilePath, fileA);
    assert.equal(state.workspaceDrafts[fileA].content, 'still here');
    assert.equal(content((await ra.readWorkspace()).localSources), undefined);
    await manager.resolveEditorConflict(fileA, 'saved');
    assert.equal(state.workspaceDrafts[fileA], undefined);
    assert.equal(content((await ra.readWorkspace()).localSources), undefined);
});

// Card lifecycle is an explicit directory move/delete. Pending editor text
// follows that move; deleting the card clears its pending writes (lost work / resurrection).
test('host directory changes relocate unsent editor drafts and delete them without resurrection', async t => {
    const { ra, rb } = await setup(t);
    const { state, manager } = editorWindow(t, rb);
    manager.updateLocalFileContent(fileA, 'typing during card rename');
    await commit(ra, 'Move', { fromPath: 'local/story/', toPath: 'local/renamed/' });
    await manager.applyExternalDirectoryChange({ fromPath: 'local/story/', toPath: 'local/renamed/', localSources: (await ra.readWorkspace()).localSources });
    assert.equal(state.selectedFilePath, 'local/renamed/a.md');
    assert.equal(content((await ra.readWorkspace()).localSources, 'local/renamed/a.md'), 'typing during card rename');
    assert.equal(content((await ra.readWorkspace()).localSources, fileA), undefined);
    manager.updateLocalFileContent('local/renamed/a.md', 'typing during delete');
    await commit(ra, 'Delete', { path: 'local/renamed/' }, (await ra.readWorkspace()).localSources);
    await manager.applyExternalDirectoryChange({ fromPath: 'local/renamed/', toPath: null, localSources: (await ra.readWorkspace()).localSources });
    assert.equal(await manager.flushPendingWorkspaceChanges(), true);
    assert.deepEqual(state.workspaceDrafts, {});
    assert.equal(content((await ra.readWorkspace()).localSources, 'local/renamed/a.md'), undefined);
});

// Rename must not resolve an editor conflict or adopt unseen content as a new
// write baseline (cost: silently overwriting another authored version).
test('directory rename retains conflicted drafts until an explicit choice', async t => {
    const { ra, rb } = await setup(t);
    const { state, manager } = editorWindow(t, rb);
    await commit(ra, 'Write', { path: fileA, content: 'committed by assistant' });
    manager.updateLocalFileContent(fileA, 'editor draft');
    assert.equal(await manager.flushPendingWorkspaceChanges(), false);
    await commit(ra, 'Move', { fromPath: 'local/story/', toPath: 'local/renamed/' }, (await ra.readWorkspace()).localSources);
    await manager.applyExternalDirectoryChange({ fromPath: 'local/story/', toPath: 'local/renamed/', localSources: (await ra.readWorkspace()).localSources });
    const path = 'local/renamed/a.md';
    assert.equal(content((await ra.readWorkspace()).localSources, path), 'committed by assistant');
    assert.equal(state.workspaceDrafts[path].content, 'editor draft');
    assert.equal(state.workspaceDrafts[path].status, 'conflict');
    assert.equal(await manager.resolveEditorConflict(path, 'mine'), true);
    assert.equal(content((await ra.readWorkspace()).localSources, path), 'editor draft');
});

test('directory rename checks the original baseline of a still-queued editor write', async t => {
    const { ra, rb } = await setup(t);
    const { state, manager } = editorWindow(t, rb);
    await commit(ra, 'Write', { path: fileA, content: 'unseen content' });
    await commit(ra, 'Move', { fromPath: 'local/story/', toPath: 'local/renamed/' }, (await ra.readWorkspace()).localSources);
    manager.updateLocalFileContent(fileA, 'queued draft');
    await manager.applyExternalDirectoryChange({ fromPath: 'local/story/', toPath: 'local/renamed/', localSources: (await ra.readWorkspace()).localSources });
    const path = 'local/renamed/a.md';
    assert.equal(content((await ra.readWorkspace()).localSources, path), 'unseen content');
    assert.equal(state.workspaceDrafts[path].status, 'conflict');
    assert.equal(await manager.resolveEditorConflict(path, 'saved'), true);
    assert.equal(content(state.localSources, path), 'unseen content');
});

test('typing in another file while rename waits for a receipt stays attached', async t => {
    const { ra, rb } = await setup(t);
    const started = Promise.withResolvers(), release = Promise.withResolvers();
    const { manager } = editorWindow(t, rb, initial, { beforeReceipt: async payload => {
        if (payload.arguments.path === fileA) { started.resolve(); await release.promise; }
    } });
    manager.updateLocalFileContent(fileA, 'first draft');
    const saving = manager.flushPendingWorkspaceChanges();
    await started.promise;
    await commit(ra, 'Move', { fromPath: 'local/story/', toPath: 'local/renamed/' }, (await ra.readWorkspace()).localSources);
    const moving = manager.applyExternalDirectoryChange({ fromPath: 'local/story/', toPath: 'local/renamed/', localSources: (await ra.readWorkspace()).localSources });
    manager.updateLocalFileContent(fileB, 'second draft during receipt');
    release.resolve();
    await Promise.all([saving, moving]);
    const files = (await ra.readWorkspace()).localSources;
    assert.equal(content(files, 'local/renamed/a.md'), 'first draft');
    assert.equal(content(files, 'local/renamed/b.md'), 'second draft during receipt');
});

// Moving multiple drafts must attach all of them before waiting for receipts:
// typing in a later file must never be replaced by its earlier snapshot (lost text).
test('typing at the new path while another migrated draft saves retains the latest text', async t => {
    const { ra, rb } = await setup(t);
    const started = Promise.withResolvers(), release = Promise.withResolvers();
    const nextA = 'local/renamed/a.md', nextB = 'local/renamed/b.md';
    const { state, manager } = editorWindow(t, rb, initial, { beforeReceipt: async payload => {
        if (payload.arguments.path === nextA) { started.resolve(); await release.promise; }
    } });
    await commit(ra, 'Move', { fromPath: 'local/story/', toPath: 'local/renamed/' });
    const moved = (await ra.readWorkspace()).localSources;
    manager.updateLocalFileContent(fileA, 'first draft');
    manager.updateLocalFileContent(fileB, 'earlier second draft');
    const moving = manager.applyExternalDirectoryChange({ fromPath: 'local/story/', toPath: 'local/renamed/', localSources: moved });
    await started.promise;
    try {
        assert.equal(manager.updateLocalFileContent(nextB, 'latest second draft'), true);
        assert.equal(state.workspaceDrafts[nextB].content, 'latest second draft');
    } finally { release.resolve(); }
    await moving;
    await manager.flushPendingWorkspaceChanges();
    const saved = (await ra.readWorkspace()).localSources;
    assert.equal(content(saved, nextB), 'latest second draft');
    assert.equal(content(saved, nextA), 'first draft');
    assert.deepEqual(state.workspaceDrafts, {});
});

// Equal text must still rebind the editor before waiting for the renamed
// write's receipt; further input through the visible editor must persist.
test('renaming with equal content updates the editor binding before the save receipt', async t => {
    const { ra, rb } = await setup(t);
    const oldStarted = Promise.withResolvers(), oldRelease = Promise.withResolvers();
    const newStarted = Promise.withResolvers(), newRelease = Promise.withResolvers();
    const nextPath = 'local/renamed/a.md';
    let boundPath = fileA;
    const { manager } = editorWindow(t, rb, initial, {
        render: state => { boundPath = state.selectedFilePath; },
        beforeReceipt: async payload => {
            if (payload.arguments.path === fileA) { oldStarted.resolve(); await oldRelease.promise; }
            if (payload.arguments.path === nextPath) { newStarted.resolve(); await newRelease.promise; }
        },
    });
    manager.updateLocalFileContent(fileA, 'draft before rename');
    const saving = manager.flushPendingWorkspaceChanges();
    await oldStarted.promise;
    await commit(ra, 'Move', { fromPath: 'local/story/', toPath: 'local/renamed/' }, (await ra.readWorkspace()).localSources);
    const moving = manager.applyExternalDirectoryChange({ fromPath: 'local/story/', toPath: 'local/renamed/', localSources: (await ra.readWorkspace()).localSources });
    oldRelease.resolve();
    await newStarted.promise;
    try {
        assert.equal(boundPath, nextPath);
        assert.equal(manager.updateLocalFileContent(boundPath, 'latest input through the visible editor'), true);
    } finally { newRelease.resolve(); }
    await Promise.all([saving, moving]);
    assert.equal(content((await ra.readWorkspace()).localSources, nextPath), 'latest input through the visible editor');
});

test('renaming a card keeps a queued metadata edit while advancing its saved name', async t => {
    const { a, ra, rb } = await setup(t);
    const fromPath = 'local/cards/A.png/', toPath = 'local/cards/B.png/', path = fromPath + 'card.json', nextPath = toPath + 'card.json';
    const original = JSON.stringify({ name: 'A', creator: 'original' });
    const sources = upsertLocalSourceFile([], path, original, { originalContent: original }).nextSources;
    await a.table('workspace').put({ id: 'main', localSources: sources });
    const { state, manager } = editorWindow(t, rb, sources);
    await commit(ra, 'Move', { fromPath, toPath }, sources);
    const moved = (await ra.readWorkspace()).localSources;
    const rebased = rebaseCardName(findLocalFileByPath(moved, nextPath).file, 'B');
    await ra.commitWorkspaceMutation({ name: 'Write', args: { path: nextPath },
        preconditions: buildWorkspacePreconditions('Write', { path: nextPath }, moved),
        execute: async current => ({ result: { ok: true }, nextSources: upsertLocalSourceFile(current, nextPath, rebased.content, { originalContent: rebased.originalContent }).nextSources }) });
    manager.updateLocalFileContent(path, JSON.stringify({ name: 'A', creator: 'draft' }));
    await manager.applyExternalDirectoryChange({ fromPath, toPath, localSources: (await ra.readWorkspace()).localSources });
    assert.deepEqual(JSON.parse(content((await ra.readWorkspace()).localSources, nextPath)), { name: 'B', creator: 'draft' });
    assert.deepEqual(state.workspaceDrafts, {});
});

test('failed editor save is not success; explicit retry saves the latest draft', async t => {
    const { b, rb } = await setup(t);
    const { state, manager } = editorWindow(t, rb);
    const failed = t.mock.method(b.table('workspace'), 'put', async () => { throw new Error('disk full'); });
    manager.updateLocalFileContent(fileA, 'draft1');
    assert.equal(await manager.flushPendingWorkspaceChanges(), false);
    assert.equal(state.workspaceDrafts[fileA].status, 'error');
    manager.updateLocalFileContent(fileA, 'draft2');
    failed.mock.restore();
    assert.equal(await manager.resolveEditorConflict(fileA, 'retry'), true);
    assert.equal(content((await rb.readWorkspace()).localSources), 'draft2');
});

test('model evidence advances only on its observed paths, not unrelated UI refreshes', async t => {
    const { ra, rb } = await setup(t);
    const { state, controller } = editorWindow(t, rb);
    state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: normalizeLocalSources(initial) };
    await commit(ra, 'Write', { path: fileA, content: 'A1' });
    state.localSources = (await ra.readWorkspace()).localSources;
    assert.equal((await controller.callHostTool('Write', { path: fileA, content: 'unsafe' }, { runId: 'run' })).error, 'workspace_conflict');
    assert.equal((await controller.callHostTool('Write', { path: fileB, content: 'B1' }, { runId: 'run' })).ok, true);
    assert.equal(content(state.activeRun.workspaceBaseline), 'A0');
    assert.equal(content(state.activeRun.workspaceBaseline, fileB), 'B1');
    assert.deepEqual(captureWorkspacePath(state.activeRun.workspaceBaseline, fileB), captureWorkspacePath((await rb.readWorkspace()).localSources, fileB));
    const read = await controller.callHostTool('Read', { filePath: fileA, scope: 'local' }, { runId: 'run' });
    assert.notEqual(read.ok, false);
    assert.equal(content(state.activeRun.workspaceBaseline), 'A1');
    assert.equal((await controller.callHostTool('Write', { path: fileA, content: 'observed update' }, { runId: 'run' })).ok, true);
    await controller.callHostTool('Write', { path: fileA, content: 'UI update' });
    assert.equal(content(state.activeRun.workspaceBaseline), 'observed update');
});

test('a missing-path read lets the same run recreate a file deleted elsewhere', async t => {
    const { ra, rb } = await setup(t);
    const { state, controller } = editorWindow(t, rb);
    state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: normalizeLocalSources(initial) };
    await commit(ra, 'Delete', { path: 'local/story' });
    assert.equal((await controller.callHostTool('Write', { path: fileA, content: 'blind rebuild' }, { runId: 'run' })).error, 'workspace_conflict');
    assert.equal((await controller.callHostTool('Read', { filePath: fileA, scope: 'local' }, { runId: 'run' })).ok, false);
    assert.equal((await controller.callHostTool('Write', { path: fileA, content: 'rebuilt' }, { runId: 'run' })).ok, true);
    assert.equal(content((await ra.readWorkspace()).localSources), 'rebuilt');
    assert.equal(content((await ra.readWorkspace()).localSources, fileB), undefined);
});

// A missing child cannot authorize overwriting its unread parent file (lost concurrent edits).
test('reading a missing child leaves an unseen parent file protected against write and delete', async t => {
    const { ra, rb } = await setup(t);
    const { state, controller } = editorWindow(t, rb);
    state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: normalizeLocalSources(initial) };
    await commit(ra, 'Write', { path: fileA, content: 'unseen concurrent edit' });
    const read = await controller.callHostTool('Read', { filePath: `${fileA}/missing.md`, scope: 'local' }, { runId: 'run' });
    assert.equal(read.ok, false);
    assert.equal(content(state.activeRun.workspaceBaseline), 'A0');
    for (const name of ['Write', 'Delete']) {
        const result = await controller.callHostTool(name, { path: fileA, content: 'overwrite' }, { runId: 'run' });
        assert.equal(result.error, 'workspace_conflict');
        assert.equal(content((await ra.readWorkspace()).localSources), 'unseen concurrent edit');
    }
});

test('typing while a save is in flight drains the latest draft before close can proceed', async t => {
    const { rb } = await setup(t);
    let entered, release;
    const started = new Promise(resolve => { entered = resolve; });
    const blocked = new Promise(resolve => { release = resolve; });
    const originalCommit = rb.commitWorkspaceMutation;
    let first = true;
    t.mock.method(rb, 'commitWorkspaceMutation', async operation => {
        if (first) { first = false; entered(); await blocked; }
        return originalCommit(operation);
    });
    const { state, manager } = editorWindow(t, rb);
    manager.updateLocalFileContent(fileA, 'first draft');
    const flushed = manager.flushPendingWorkspaceChanges();
    await started;
    manager.updateLocalFileContent(fileA, 'latest draft');
    assert.equal(manager.hasPendingWorkspaceChanges(), true);
    release();
    assert.equal(await flushed, true);
    assert.equal(content((await rb.readWorkspace()).localSources), 'latest draft');
    assert.equal(state.workspaceDrafts[fileA], undefined);
});

test('a remotely deleted file is recreated only after explicit user choice', async t => {
    const { ra, rb } = await setup(t);
    const { state, manager } = editorWindow(t, rb);
    await commit(ra, 'Delete', { path: fileA });
    manager.updateLocalFileContent(fileA, 'recreated draft');
    assert.equal(await manager.flushPendingWorkspaceChanges(), false);
    assert.equal(content((await ra.readWorkspace()).localSources), undefined);
    assert.equal(state.workspaceDrafts[fileA].content, 'recreated draft');
    assert.equal(await manager.resolveEditorConflict(fileA, 'mine'), true);
    assert.equal(content((await ra.readWorkspace()).localSources), 'recreated draft');
});

test('successful batch and patch apply against latest storage without losing unrelated files', async t => {
    const { ra, rb } = await setup(t);
    await commit(ra, 'Write', { path: 'local/unrelated.md', content: 'keep' });
    const batch = await commit(rb, 'BatchWriteFiles', { files: [{ path: fileA, content: 'A2' }, { path: fileB, content: 'B2' }] });
    assert.equal(batch.committed, true);
    const patch = await commit(rb, 'apply_patch', { files: [
        { path: fileA, edits: [{ oldString: 'A2', newString: 'A3' }] },
        { path: fileB, edits: [{ startLine: 1, endLine: 1, newString: 'B3' }] },
    ] }, batch.localSources);
    assert.equal(patch.committed, true);
    assert.equal(content(patch.localSources), 'A3');
    assert.equal(content(patch.localSources, fileB), 'B3');
    assert.equal(content(patch.localSources, 'local/unrelated.md'), 'keep');
});

test('mixed structured patches commit together and leave storage unchanged if a later edit fails', async t => {
    const { ra, rb } = await setup(t);
    const added = 'local/story/new.md';
    const plainSource = 'local/story/plain.md', plainTarget = 'local/archive/plain.md';
    const editedSource = 'local/story/draft.md', editedTarget = 'local/archive/revised.md';
    await commit(ra, 'BatchWriteFiles', { files: [
        { path: plainSource, content: 'keep' },
        { path: editedSource, content: 'draft' },
    ] });
    const before = await ra.readWorkspace();
    const patch = oldString => ({ files: [
        { path: added, content: 'new' },
        { path: fileA, edits: [{ insertAtLine: 1, newString: 'header' }] },
        { path: fileB, delete: true },
        { path: plainSource, moveTo: plainTarget },
        { path: editedSource, moveTo: editedTarget, edits: [{ oldString, newString: 'revised' }] },
    ] });

    const failed = await commit(rb, 'apply_patch', patch('not in the draft'), before.localSources);
    assert.equal(failed.committed, false);
    assert.equal(failed.result.ok, false);
    assert.deepEqual(await ra.readWorkspace(), before);

    assert.equal((await commit(rb, 'apply_patch', patch('draft'), before.localSources)).committed, true);
    const saved = (await ra.readWorkspace()).localSources;
    assert.equal(content(saved, added), 'new');
    assert.equal(content(saved, fileA), 'header\nA0');
    assert.equal(content(saved, fileB), undefined);
    assert.equal(content(saved, plainSource), undefined);
    assert.equal(content(saved, plainTarget), 'keep');
    assert.equal(content(saved, editedSource), undefined);
    assert.equal(content(saved, editedTarget), 'revised');
});

for (const failure of ['conflict', 'error']) {
    test(`${failure} in one draft does not block reads or model/UI writes to other files`, async t => {
        const { b, ra, rb } = await setup(t);
        const { state, manager, controller } = editorWindow(t, rb);
        state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: normalizeLocalSources(initial) };
        if (failure === 'conflict') await commit(ra, 'Write', { path: fileA, content: 'other version' });
        const failed = failure === 'error'
            ? t.mock.method(b.table('workspace'), 'put', async () => { throw new Error('disk full'); }) : null;
        manager.updateLocalFileContent(fileA, 'keep draft');
        assert.equal(await manager.flushPendingWorkspaceChanges(), false);
        failed?.mock.restore();
        assert.equal(state.workspaceDrafts[fileA].status, failure);
        assert.notEqual((await controller.callHostTool('Read', { filePath: fileA, scope: 'local' }, { runId: 'run' })).ok, false);
        assert.equal((await controller.callHostTool('Write', { path: fileB, content: 'B1' }, { runId: 'run' })).ok, true);
        assert.equal(await manager.deleteLocalPath(fileB), true);
        assert.equal(content((await rb.readWorkspace()).localSources, fileB), undefined);
        await assert.rejects(controller.callHostTool('Delete', { path: 'local/story/' }, { runId: 'run' }), /workspace_unsaved_changes/);
        assert.equal(state.workspaceDrafts[fileA].content, 'keep draft');
        assert.equal((await controller.callHostTool('CreateDirectory', { path: 'local/other/' }, { runId: 'run' })).ok, true);
    });
}

test('late save receipt does not block other files; canceling a related model wait leaves the latest draft saving', async t => {
    const { rb } = await setup(t);
    let entered, release;
    const started = new Promise(resolve => { entered = resolve; });
    const delayed = new Promise(resolve => { release = resolve; });
    let first = true;
    const { state, manager, controller } = editorWindow(t, rb, initial, {
        beforeReceipt: async payload => {
            if (first && payload.arguments.path === fileA) { first = false; entered(); await delayed; }
        },
    });
    t.after(release);
    manager.updateLocalFileContent(fileA, 'saved but receipt pending');
    const saving = manager.flushPendingWorkspaceChanges({ toolName: 'Write', args: { path: fileA } });
    await started;
    manager.updateLocalFileContent(fileA, 'latest typing');
    state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: normalizeLocalSources(initial) };
    assert.notEqual((await controller.callHostTool('Read', { filePath: fileB, scope: 'local' }, { runId: 'run' })).ok, false);
    assert.equal((await controller.callHostTool('Write', { path: fileB, content: 'B1' }, { runId: 'run' })).ok, true);
    const abort = new AbortController();
    const waiting = controller.callHostTool('Delete', { path: fileA }, { runId: 'run', signal: abort.signal });
    abort.abort();
    await assert.rejects(waiting, /tool_aborted/);
    assert.equal(state.activeRun.toolRequestIds.size, 0);
    assert.equal(state.workspaceDrafts[fileA].content, 'latest typing');
    release();
    assert.equal(await saving, true);
    assert.equal(content((await rb.readWorkspace()).localSources), 'latest typing');
    assert.equal(content((await rb.readWorkspace()).localSources, fileB), 'B1');
    assert.equal(state.workspaceDrafts[fileA], undefined);
});

test('project and non-workspace tools are independent of a failed workspace database', async t => {
    const readWorkspace = t.mock.fn(async () => { throw new Error('workspace unavailable'); });
    const execute = t.mock.fn(async () => ({ ok: true }));
    const runtime = createLocalSourcesToolRuntime({ repository: { readWorkspace }, getLocalSources: () => initial,
        normalizeLocalSourcesSnapshot: normalizeLocalSources, executeToolCall: execute });
    for (const name of ['Read', 'Glob', 'Grep', 'GetSettings']) {
        assert.equal((await runtime.execute(name, { scope: 'project' })).ok, true);
    }
    assert.equal(readWorkspace.mock.callCount(), 0);
    await assert.rejects(runtime.execute('Read', { filePath: fileA, scope: 'local' }), /workspace unavailable/);
});

test('the existing tool deadline covers a save wait and never dispatches an expired mutation', async t => {
    let release;
    const waiting = new Promise(resolve => { release = resolve; });
    const post = t.mock.fn();
    const pending = new Map();
    const controller = createHostToolRequestController({ state: {}, pendingToolCalls: pending,
        createRequestId: () => 'waiting', REQUEST_TIMEOUT_MS: 10, post, flushBeforeToolCall: () => waiting });
    await assert.rejects(controller.callHostTool('Write', { path: fileA, content: 'expired' }, { runId: 'run' }), /tool_timeout/);
    assert.equal(pending.size, 0);
    release(true);
    await Promise.resolve();
    assert.equal(post.mock.callCount(), 0);
});

test('conflict recovery travels outside the model tool result, even with a large unrelated document', async t => {
    const { ra, rb } = await setup(t);
    const unrelated = 'private document '.repeat(32768);
    await commit(ra, 'Write', { path: 'local/unrelated.md', content: unrelated });
    await commit(ra, 'Write', { path: fileA, content: 'changed' });
    const { controller } = editorWindow(t, rb);
    let snapshot;
    const result = await controller.callHostTool('Write', { path: fileA, content: 'stale' }, {
        onWorkspaceConflict: value => { snapshot = value; },
    });
    assert.equal(result.error, 'workspace_conflict');
    assert.deepEqual(result.conflictPaths, [fileA]);
    assert.equal(content(snapshot, 'local/unrelated.md'), unrelated);
    assert.equal(JSON.stringify(result).includes(unrelated), false);
    assert.equal(Object.hasOwn(result, 'currentSnapshot'), false);
});

test('starting a run during own autosave captures the draft without waiting or self-conflicting', async t => {
    const { rb } = await setup(t);
    const { state, manager, controller } = editorWindow(t, rb);
    manager.updateLocalFileContent(fileA, 'user draft');
    state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: manager.captureRunWorkspaceBaseline() };
    assert.equal(content(state.activeRun.workspaceBaseline), 'user draft');
    assert.equal((await controller.callHostTool('Write', { path: fileA, content: 'model revision' }, { runId: 'run' })).ok, true);
    assert.equal(content((await rb.readWorkspace()).localSources), 'model revision');
    assert.equal(state.workspaceDrafts[fileA], undefined);
});

test('a captured pending draft baseline still rejects later unobserved edits', async t => {
    const { rb } = await setup(t);
    const { state, manager, controller } = editorWindow(t, rb);
    manager.updateLocalFileContent(fileA, 'draft at run start');
    state.activeRun = { id: 'run', toolRequestIds: new Set(), workspaceBaseline: manager.captureRunWorkspaceBaseline() };
    await manager.flushPendingWorkspaceChanges();
    manager.updateLocalFileContent(fileA, 'later user edit');
    await manager.flushPendingWorkspaceChanges();
    assert.equal((await controller.callHostTool('Write', { path: fileA, content: 'stale model revision' }, { runId: 'run' })).error, 'workspace_conflict');
    assert.equal(content((await rb.readWorkspace()).localSources), 'later user edit');
});

for (const externalChange of [false, true]) {
    test(`lost save receipt retry ${externalChange ? 'protects subsequent external changes' : 'saves latest typing without a false conflict'}`, async t => {
        const { ra, rb } = await setup(t);
        let drop = true;
        const { state, manager, runtime } = editorWindow(t, rb, initial, { timeout: 150,
            beforeReceipt: () => { if (drop) { drop = false; return false; } },
        });
        manager.updateLocalFileContent(fileA, 'committed without receipt');
        assert.equal(await manager.flushPendingWorkspaceChanges(), false);
        assert.equal(state.workspaceDrafts[fileA].status, 'error');
        assert.equal(content((await rb.readWorkspace()).localSources), 'committed without receipt');
        // Recovery does not depend on the bounded host operation cache.
        runtime.clearLocalSources();
        if (externalChange) await commit(ra, 'Write', { path: fileA, content: 'other saved content' }, (await ra.readWorkspace()).localSources);
        manager.updateLocalFileContent(fileA, 'latest local draft');
        assert.equal(await manager.resolveEditorConflict(fileA, 'retry'), !externalChange);
        if (externalChange) {
            assert.equal(state.workspaceDrafts[fileA].status, 'conflict');
            assert.equal(state.workspaceDrafts[fileA].content, 'latest local draft');
            assert.equal(content((await rb.readWorkspace()).localSources), 'other saved content');
        } else {
            assert.equal(state.workspaceDrafts[fileA], undefined);
            assert.equal(content((await rb.readWorkspace()).localSources), 'latest local draft');
        }
    });
}

test('retry after a lost receipt cannot recreate a subsequently deleted file', async t => {
    const { ra, rb } = await setup(t);
    let drop = true;
    const { state, manager } = editorWindow(t, rb, initial, { timeout: 150,
        beforeReceipt: () => { if (drop) { drop = false; return false; } },
    });
    manager.updateLocalFileContent(fileA, 'committed without receipt');
    await manager.flushPendingWorkspaceChanges();
    await commit(ra, 'Delete', { path: fileA }, (await ra.readWorkspace()).localSources);
    assert.equal(await manager.resolveEditorConflict(fileA, 'retry'), false);
    assert.equal(state.workspaceDrafts[fileA].status, 'conflict');
    assert.equal(content((await rb.readWorkspace()).localSources), undefined);
});

test('lost receipt followed by repeated storage failures still retries the latest draft', async t => {
    const { rb } = await setup(t);
    let drop = true;
    const { state, manager } = editorWindow(t, rb, initial, { timeout: 150,
        beforeReceipt: () => { if (drop) { drop = false; return false; } },
    });
    manager.updateLocalFileContent(fileA, 'saved without receipt');
    assert.equal(await manager.flushPendingWorkspaceChanges(), false);
    const failed = t.mock.method(rb, 'commitWorkspaceMutation', async () => { throw new Error('temporary storage failure'); });
    for (const draft of ['retry draft', 'latest draft']) {
        manager.updateLocalFileContent(fileA, draft);
        assert.equal(await manager.resolveEditorConflict(fileA, 'retry'), false);
        assert.equal(state.workspaceDrafts[fileA].status, 'error');
        assert.equal(state.workspaceDrafts[fileA].content, draft);
    }
    failed.mock.restore();
    assert.equal(await manager.resolveEditorConflict(fileA, 'retry'), true);
    assert.equal(content((await rb.readWorkspace()).localSources), 'latest draft');
    assert.equal(state.workspaceDrafts[fileA], undefined);
});

test('failure saving newer typing after a confirmed retry retains the newest draft', async t => {
    const { b, rb } = await setup(t);
    let drop = true;
    const { state, manager } = editorWindow(t, rb, initial, { timeout: 150,
        beforeReceipt: () => { if (drop) { drop = false; return false; } },
    });
    manager.updateLocalFileContent(fileA, 'saved without receipt');
    assert.equal(await manager.flushPendingWorkspaceChanges(), false);
    manager.updateLocalFileContent(fileA, 'newer typing');
    const failed = t.mock.method(b.table('workspace'), 'put', async () => { throw new Error('temporary storage failure'); });
    assert.equal(await manager.resolveEditorConflict(fileA, 'retry'), false);
    assert.equal(content((await rb.readWorkspace()).localSources), 'saved without receipt');
    assert.equal(state.workspaceDrafts[fileA].content, 'newer typing');
    assert.equal(state.workspaceDrafts[fileA].status, 'error');
    manager.updateLocalFileContent(fileA, 'newest typing');
    failed.mock.restore();
    assert.equal(await manager.resolveEditorConflict(fileA, 'retry'), true);
    assert.equal(content((await rb.readWorkspace()).localSources), 'newest typing');
    assert.equal(state.workspaceDrafts[fileA], undefined);
});

test('repeated lost receipts for an explicitly recreated file do not rewrite its original content', async t => {
    const { ra, rb } = await setup(t);
    let drops = 2;
    const { state, manager } = editorWindow(t, rb, initial, { timeout: 150,
        beforeReceipt: (_payload, result) => { if (result.ok && drops > 0) { drops--; return false; } },
    });
    await commit(ra, 'Delete', { path: fileA });
    manager.updateLocalFileContent(fileA, 'recreated draft');
    assert.equal(await manager.flushPendingWorkspaceChanges(), false);
    assert.equal(await manager.resolveEditorConflict(fileA, 'mine'), false);
    const recreated = await rb.readWorkspace();
    assert.equal(findLocalFileByPath(recreated.localSources, fileA).file.originalContent, null);
    manager.updateLocalFileContent(fileA, 'latest typing');
    assert.equal(await manager.resolveEditorConflict(fileA, 'retry'), false);
    assert.equal(state.workspaceDrafts[fileA].status, 'error');
    assert.equal(state.workspaceDrafts[fileA].content, 'latest typing');
    assert.deepEqual(await rb.readWorkspace(), recreated);
    assert.equal(await manager.resolveEditorConflict(fileA, 'retry'), true);
    assert.equal(content((await rb.readWorkspace()).localSources), 'latest typing');
});

for (const deleted of [false, true]) {
    test(`downloads include ${deleted ? 'deleted-file' : 'failed-save'} drafts without changing storage or draft state`, async t => {
        const { b, ra, rb } = await setup(t);
        const { state, manager } = editorWindow(t, rb);
        if (deleted) await commit(ra, 'Delete', { path: 'local/story/' });
        const failed = deleted ? null : t.mock.method(b.table('workspace'), 'put', async () => { throw new Error('disk full'); });
        manager.updateLocalFileContent(fileA, 'latest A draft');
        manager.updateLocalFileContent(fileB, 'latest B draft');
        assert.equal(await manager.flushPendingWorkspaceChanges(), false);
        failed?.mock.restore();
        const saved = await rb.readWorkspace(), drafts = structuredClone(state.workspaceDrafts);
        const blobs = [];
        t.mock.method(URL, 'createObjectURL', blob => { blobs.push(blob); return 'blob:workspace-test'; });
        t.mock.method(URL, 'revokeObjectURL', () => {});
        const previousDocument = globalThis.document;
        globalThis.document = { createElement: () => ({ click() {} }), body: { appendChild() {}, removeChild() {} } };
        t.after(() => { globalThis.document = previousDocument; });
        assert.equal(await manager.downloadAllLocalSources(), true);
        assert.equal(await manager.downloadLocalFile(fileA), true);
        if (!deleted) assert.equal(await manager.downloadLocalSource(initial[0].sourceId), true);
        const archive = unzipSync(new Uint8Array(await blobs[0].arrayBuffer()));
        assert.equal(strFromU8(archive[fileA]), 'latest A draft');
        assert.equal(strFromU8(archive[fileB]), 'latest B draft');
        assert.equal(await blobs[1].text(), 'latest A draft');
        if (!deleted) {
            const source = unzipSync(new Uint8Array(await blobs[2].arrayBuffer()));
            assert.equal(strFromU8(source['a.md']), 'latest A draft');
            assert.equal(strFromU8(source['b.md']), 'latest B draft');
        }
        assert.deepEqual(await rb.readWorkspace(), saved);
        assert.deepEqual(state.workspaceDrafts, drafts);
        assert.equal(manager.hasPendingWorkspaceChanges(), true);
    });
}

test('close waits for a canceled host mutation to leave the queue before removing the iframe', async t => {
    const { rb } = await setup(t);
    let enter, release;
    const started = new Promise(resolve => { enter = resolve; });
    const held = new Promise(resolve => { release = resolve; });
    t.after(release);
    const originalCommit = rb.commitWorkspaceMutation;
    t.mock.method(rb, 'commitWorkspaceMutation', async op => { enter(); await held; return originalCommit(op); });
    const { state, manager, controller, runtime, pending } = editorWindow(t, rb);
    const abort = new AbortController();
    state.activeRun = { id: 'run', controller: abort, toolRequestIds: new Set(), workspaceBaseline: initial };
    const request = controller.callHostTool('Write', { path: fileA, content: 'must not arrive after close' }, { runId: 'run', signal: abort.signal });
    const canceled = assert.rejects(request, /tool_aborted/);
    await started;
    let closed = false;
    const closing = closeAssistantWorkspace({ state, cancelRun: () => abort.abort(),
        flushEditorChanges: manager.flushPendingWorkspaceChanges, flushHostWrites: runtime.flush,
        workspaceStore: createWorkspaceStore({ state, repository: rb }), hasPendingChanges: manager.hasPendingWorkspaceChanges,
        close: () => { closed = true; }, render: () => {}, showToast: () => {}, describeError: String,
    });
    await canceled;
    assert.equal(pending.size, 0);
    assert.equal(closed, false);
    assert.equal(state.isClosingAssistant, true);
    release();
    assert.equal(await closing, true);
    assert.equal(closed, true);
    assert.equal(content((await rb.readWorkspace()).localSources), 'A0');
});

test('closing retries a failed UI-only save once using the latest UI state', async t => {
    const { b, rb } = await setup(t);
    const state = { viewerMode: 'diff' };
    const workspaceStore = createWorkspaceStore({ state, repository: rb });
    const failed = t.mock.method(b.table('workspace'), 'put', async () => { throw new Error('temporary failure'); });
    assert.equal((await workspaceStore.persistWorkspaceUiState()).ok, false);
    let closed = false;
    const close = () => closeAssistantWorkspace({ state, cancelRun: () => {}, flushEditorChanges: async () => true,
        flushHostWrites: async () => {}, workspaceStore, hasPendingChanges: () => false,
        close: () => { closed = true; }, render: () => {}, showToast: () => {}, describeError: String,
    });
    assert.equal(await close(), false);
    assert.equal(failed.mock.callCount(), 2);
    assert.equal(state.isClosingAssistant, false);
    assert.equal(closed, false);
    failed.mock.restore();
    state.viewerMode = 'current';
    assert.equal(await close(), true);
    assert.equal(closed, true);
    assert.equal((await rb.readWorkspace()).viewerMode, 'current');
    assert.deepEqual((await rb.readWorkspace()).localSources, initial);
});

test('missing host flush acknowledgement keeps the assistant open and retryable', async () => {
    const state = {};
    let closed = false;
    assert.equal(await closeAssistantWorkspace({ state, cancelRun: () => {}, flushEditorChanges: async () => true,
        flushHostWrites: async () => { throw new Error('host_request_timeout'); },
        workspaceStore: { flushWorkspace: async () => ({ ok: true }) }, hasPendingChanges: () => false,
        close: () => { closed = true; }, render: () => {}, showToast: () => {}, describeError: String,
    }), false);
    assert.equal(closed, false);
    assert.equal(state.isClosingAssistant, false);
});
