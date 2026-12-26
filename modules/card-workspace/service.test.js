import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import db from '../assistant/shared/session-db.js';
import * as workspace from './workspace.js';
import * as files from './files.js';
import { isCheckPath, isPrivateFile, WORK_FILE } from './project-paths.js';
import * as documents from './item-document.js';
import { assertUnchanged, CardSaveConflict, equalText } from './comparison.js';
import { COPY } from './copy.js';
import { CARD_SAVE_RECOVERY, SET_CARD_AVATAR_ACTION } from './assistant-contract.js';
import { cardFileDirectory } from './display.js';
import { ASSET_FIELD } from './asset-task.js';
import { createCardLifecycle } from './lifecycle.js';
import { workspaceRepository } from '../assistant/shared/workspace-repository.js';
import { applyWorkspaceObservations, buildWorkspacePreconditions, findWorkspaceConflicts } from '../assistant/shared/workspace-preconditions.js';
import { createLocalSourceRecord, findLocalDirectoryByPath, flattenLocalSourceFiles, isLocalSourceFileModified, moveLocalSourceFile, moveLocalSourcePath, normalizeLocalSourceFile, removeLocalSourcePath, upsertLocalSourceFile } from '../assistant/shared/local-workspace-kernel.js';
import { CARD_EXTENSION, FUNCTION_DIRECTORY } from '../variables/state3/definition/format.js';
import { variableFileGroup, variableGroupChanged, resumeVariableFiles, variableBundleFromFiles, decodeBundle } from '../variables/state3/definition/card-files.js';
import { variableCardHost } from '../variables/state3/definition/card-host.js';
import { equipmentExample } from '../variables/state3/definition/example.js';
import { verify } from '../variables/state3/verification/runner.js';
import { readProjectNotes, readWorkFile, saveWorkFile } from './work-files.js';
import { checksDirectory, workDocument, checkDocument } from './design.js';
import { accountServer } from './account-server.fixture.js';

const root = files.rootFor('fixture.png'), path = root + files.DESIGN_FILE;
async function edit(content, target = path) {
    const args = { path: target, content };
    await workspaceRepository.commitWorkspaceMutation({ name: 'Write', args,
        preconditions: buildWorkspacePreconditions('Write', args, (await workspaceRepository.readWorkspace()).localSources),
        execute: async sources => ({ result: { ok: true }, nextSources: upsertLocalSourceFile(sources, target, content).nextSources }) });
}
function harness(readDesign, saveFile, data = {}, host = {}) {
    const source = readFileSync(new URL('./service.js', import.meta.url), 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');
    return runInNewContext(source + '\nObject.assign(runCardFiles, { prepareCardReload, applyCardReload })', { ...workspace, ...files, ...documents, CardSaveConflict, equalText, COPY, Set, CARD_SAVE_RECOVERY, SET_CARD_AVATAR_ACTION,
        saveFile, flattenLocalSourceFiles, isLocalSourceFileModified, normalizeLocalSourceFile, isCheckPath, variableFileGroup, variableGroupChanged,
        saveCardBatch: async entries => ({ outcomes: await Promise.all(entries.map(async item => {
            try { return { ...item, ...await saveFile(item.target, item.file, undefined, [], item.overwrite) }; }
            catch (error) { return { ...item, error }; }
        })) }),
        readTarget: (target, signal) => readWorkFile(target.avatar, target.relative, signal),
        currentCard: () => ({ avatar: 'fixture.png', name: 'fixture' }),
        readCharacter: async () => ({ data }), linkedBooks: () => [], isPrivateFile, resumeVariableFiles, CARD_EXTENSION,
        readProjectNotes: async () => ({ design: await readDesign(), work: host.work ?? new Map(), warnings: [], unavailable: [] }),
        cardFileDirectory, cardLifecycle: createCardLifecycle(), ...host });
}

// False verification: a new trial must run against the current saved bundle
// on a clean resume, while edits and deletions keep the complete draft.
test('resume reads the saved equipment rule and trial together, preserving a diverged package', async () => {
    await db.delete(); await db.open();
    try {
        const bundle = equipmentExample(), check = 'checks/装备.json', work = new Map();
        const data = { extensions: { [CARD_EXTENSION]: bundle } };
        const run = harness(async () => '', null, data, { work });
        await run({ action: 'open' });
        const before = variableBundleFromFiles(root, await workspace.readFiles());
        bundle.definition.rules.find(rule => rule.id === 'base-health').value = { literal: 70 };
        work.set(WORK_FILE, '70');
        work.set(check, JSON.stringify({ cases: [{ name: '卸下', steps: [{
            stage: 'after', input: [{ action: 'unequip', params: {} }],
            expect: { success: [{ op: 'eq', args: [{ get: ['hero', 'maxHealth'] }, { literal: 70 }] }] },
        }] }] }));
        db.close(); await db.open();
        assert.equal((await run({ action: 'open' })).warnings, undefined);
        const current = await workspace.readFiles(), get = path => current.find(file => file.path === root + path).content;
        assert.equal(get(WORK_FILE), '70');
        const trial = JSON.parse(get(check));
        assert.equal((await verify(before, trial)).status, 'mismatch');
        const report = await verify(variableBundleFromFiles(root, current), trial);
        assert.equal(report.status, 'pass');
        assert.equal(report.version, (await verify(bundle, trial)).version);
        const fn = root + FUNCTION_DIRECTORY + 'test.js', definition = root + 'variables/definition.json';
        bundle.functions.test = 'first';
        await run({ action: 'open' });
        assert.equal((await workspace.readFiles()).find(file => file.path === fn).content, 'first');
        await edit('{', definition);
        bundle.functions.test = 'later';
        const kept = await run({ action: 'open' });
        assert.equal(kept.warnings[0].path, definition);
        const draft = await workspace.readFiles();
        assert.equal(draft.find(file => file.path === definition).content, '{');
        assert.equal(draft.find(file => file.path === fn).content, 'first');
        await run.applyCardReload(await run.prepareCardReload());
        delete bundle.functions.test;
        await run({ action: 'open' });
        assert.ok(!(await workspace.readFiles()).some(file => file.path === fn));
    } finally { await db.delete(); }
});

const savePrivate = (target, file, signal) => saveWorkFile(target, file, signal, assertUnchanged);

// Lost drafts / blocked authoring: unreachable notes are not empty documents.
// A preview or reload must preserve both the draft and an unsaved deletion.
test('unavailable private files do not prevent rule access or erase local work on reload', async t => {
    await db.delete(); await db.open();
    try {
        accountServer(t);
        const avatar = 'fixture.png', data = { extensions: { [CARD_EXTENSION]: equipmentExample() } };
        const run = harness(null, savePrivate, data, { readProjectNotes });
        const notes = root + WORK_FILE, check = root + 'checks/验收.json', removed = root + 'checks/旧.json';
        const request = { action: 'open' };
        const failure = t.mock.method(workDocument, 'read', async () => { throw new Error('HTTP 503'); });
        const initial = await run(request);
        assert.equal(initial.warnings[0].path, notes);
        assert.ok(initial.files.some(file => file.path === root + 'variables/definition.json'));
        assert.ok(!initial.files.some(file => file.path === notes));
        failure.mock.restore();
        await run(request);
        for (const path of [notes, check, removed]) await edit('saved', path);
        assert.equal((await run({ action: 'save', paths: [notes, check, removed] })).ok, true);
        await edit('draft', check);
        await workspaceRepository.commitWorkspaceMutation({ name: 'Delete', args: { path: removed }, preconditions: await workspace.observeTree(removed),
            execute: async sources => ({ result: { ok: true }, nextSources: removeLocalSourcePath(sources, removed).nextSources }) });
        const original = await checksDirectory.read(avatar);
        await checksDirectory.save(avatar, '{');
        await workDocument.save(avatar, 'other');
        assert.equal((await run(request)).warnings[0].path, root + 'checks/');
        const plan = await run.prepareCardReload();
        assert.equal(plan.drafts.length, 0);
        assert.equal((await run.applyCardReload(plan)).warnings[0].path, root + 'checks/');
        const current = await workspace.readFiles();
        assert.equal(current.find(file => file.path === check).content, 'draft');
        assert.equal(current.find(file => file.path === notes).content, 'other');
        assert.ok((await workspaceRepository.readWorkspace()).deletedCardFiles.includes(removed));
        assert.equal((await run({ action: 'save', paths: [check] })).ok, false);
        assert.equal(await checksDirectory.read(avatar), '{');
        await checksDirectory.save(avatar, original);
        assert.equal((await run(request)).warnings, undefined);
        assert.equal((await workspace.readFiles()).some(file => file.path === removed), false);
        const abort = new AbortController();
        t.mock.method(workDocument, 'read', async () => { abort.abort(); throw abort.signal.reason; });
        await assert.rejects(run(request, { signal: abort.signal }), { name: 'AbortError' });
    } finally { await db.delete(); }
});

// Lost notes / blocked authoring: a damaged check index must leave work.md
// writable, and defer only the checks through a card rename and restart.
test('a damaged trial index isolates only trials until their migration can resume', async t => {
    await db.delete(); await db.open();
    try {
        let failCopy = false;
        accountServer(t, async (url, options) => {
            if (failCopy && url === '/api/files/upload' && JSON.parse(options.body).name.includes('CardCheck_')) throw new Error('offline');
        });
        const avatar = 'fixture.png', next = 'renamed.png', relative = 'checks/交易.json';
        const data = { name: 'fixture', extensions: { [CARD_EXTENSION]: equipmentExample() } };
        const open = { action: 'open' }, notes = root + WORK_FILE, check = root + relative;
        const run = harness(null, savePrivate, data, { readProjectNotes });
        await run(open);
        await edit('first', notes);
        await edit('original', check);
        assert.ok((await run({ action: 'save', paths: [notes, check] })).ok);
        const index = await checksDirectory.read(avatar);
        await checksDirectory.save(avatar, '{');
        await edit('local trial', check);
        await edit('second', notes);
        const saved = await run({ action: 'save', paths: [notes, check] });
        assert.equal(saved.results[0].saved, true);
        assert.equal(saved.results[1].saved, false);
        await run({ action: 'refresh', paths: [notes] });
        assert.equal(await workDocument.read(avatar), 'second');
        const lifecycle = () => createCardLifecycle({ readName: async () => 'renamed', failed: () => {} });
        await lifecycle().rename(avatar, next);
        db.close(); await db.open();
        const nextRoot = files.rootFor(next), current = nextRoot + relative, work = nextRoot + WORK_FILE;
        const resume = harness(null, savePrivate, data, { readProjectNotes, currentCard: () => ({ avatar: next }), cardLifecycle: lifecycle() });
        const opened = await resume(open);
        assert.ok(opened.files.some(file => file.path === nextRoot + 'variables/definition.json'));
        assert.ok(opened.warnings.some(warning => warning.path === nextRoot + 'checks/'));
        await resume.applyCardReload(await resume.prepareCardReload());
        assert.equal((await workspace.readFiles()).find(file => file.path === current).content, 'local trial');
        assert.equal(await workDocument.read(next), 'second');
        await edit('third', work);
        const write = await resume({ action: 'save', paths: [current, work] });
        assert.equal(write.results[0].saved, false);
        assert.equal(write.results[1].saved, true);
        await assert.rejects(resume({ action: 'refresh', paths: [current] }));
        assert.equal(await checksDirectory.read(avatar), '{');
        assert.equal(await checkDocument(relative).read(avatar), 'original');
        await checksDirectory.save(avatar, index);
        failCopy = true;
        const retry = await resume(open);
        assert.ok(retry.files.some(file => file.path === nextRoot + 'variables/definition.json'));
        assert.equal(await checkDocument(relative).read(avatar), 'original');
        failCopy = false;
        assert.equal((await resume(open)).warnings, undefined);
        assert.equal(await checkDocument(relative).read(next), 'original');
        assert.equal(await checkDocument(relative).read(avatar), null);
        assert.equal(await workDocument.read(next), 'third');
        assert.equal((await workspace.readFiles()).find(file => file.path === current).content, 'local trial');
    } finally { await db.delete(); }
});

async function moveDraft(fromPath, toPath, patch = false) {
    const name = patch ? 'apply_patch' : 'Move';
    const args = patch ? { files: [{ path: fromPath, moveTo: toPath }] } : { fromPath, toPath };
    const move = patch ? moveLocalSourceFile : moveLocalSourcePath;
    const change = await workspaceRepository.commitWorkspaceMutation({ name, args,
        preconditions: buildWorkspacePreconditions(name, args, (await workspaceRepository.readWorkspace()).localSources),
        execute: async sources => ({ result: { ok: true }, nextSources: move(sources, fromPath, toPath, { moveOriginal: files.cardMoveOriginal }).nextSources }) });
    assert.equal(change.committed, true);
}

// Lost rules: moving a complete package to a blank card must allow both
// immediate writeback and resuming the new draft before writeback.
test('moved rules belong to the destination card before and after reopening', async () => {
    for (const reopen of [true, false]) {
        await db.delete(); await db.open();
        try {
            const bundle = equipmentExample(), source = files.rootFor('source.png');
            bundle.definition.extensions = { scripts: { prepare: { title: 'Prepare', description: 'Prepare', enabled: false } } };
            bundle.scripts = { prepare: 'return { ready: true };' };
            const sourceData = { extensions: { [CARD_EXTENSION]: bundle } };
            const card = { name: 'fixture', avatar: 'fixture.png', data: { extensions: {} } };
            const host = variableCardHost({
                readCharacter: async () => card, assertCard: avatar => assert.equal(avatar, card.avatar),
                request: async (_, body) => { card.data = body.data; }, publishCharacter: () => {},
            });
            const run = harness(async () => '', host.save, card.data, { readCharacter: async () => card });
            await workspace.storeFiles(files.cardFiles('source.png', sourceData, []));
            await run({ action: 'open' });
            await moveDraft(source + 'variables', root + 'variables');
            if (reopen) {
                db.close(); await db.open();
                assert.equal((await run({ action: 'open' })).warnings, undefined);
            }
            assert.deepEqual(variableBundleFromFiles(root, await workspace.readFiles()), bundle);
            const saved = await run({ action: 'save', paths: [root + 'variables/definition.json'] });
            assert.equal(saved.ok, true, JSON.stringify(saved.results));
            assert.deepEqual(decodeBundle(card.data.extensions[CARD_EXTENSION]), bundle);
            db.close(); await db.open();
            assert.equal((await run({ action: 'open' })).warnings, undefined);
            assert.deepEqual(variableBundleFromFiles(root, await workspace.readFiles()), bundle);
        } finally { await db.delete(); }
    }
});

// Lost scenarios: a rename must survive restart, never consume an unrelated
// equal-content file, and retire the old name only after a confirmed save.
test('checks keep their identity through Move, patch, conflict, save and reopening', async t => {
    await db.delete(); await db.open();
    try {
        accountServer(t);
        const run = harness(null, savePrivate, {}, { readProjectNotes });
        const [old, middle, next, twin] = ['交易', '转账', '付款', '另一笔'].map(name => root + 'checks/' + name + '.json');
        await run({ action: 'open' });
        for (const path of [old, twin]) await edit('case', path);
        assert.ok((await run({ action: 'save', paths: [old, twin] })).ok);
        await moveDraft(old, middle);
        await moveDraft(middle, next, true);
        await edit('discard on refresh', next);
        const original = checkDocument(files.locateFile(old).relative);
        await original.save('fixture.png', '');
        await assert.rejects(run({ action: 'refresh', paths: [next] }));
        assert.equal((await workspace.readFiles()).find(file => file.path === next).content, 'discard on refresh');
        await original.save('fixture.png', 'case');
        await run({ action: 'refresh', paths: [next] });
        assert.equal((await workspace.readFiles()).find(file => file.path === next).content, 'case');
        db.close(); await db.open();
        await run({ action: 'open' });
        const draft = async () => (await workspace.readFiles()).find(file => file.path === next);
        assert.ok(isLocalSourceFileModified(await draft()));
        const other = files.locateFile(next);
        await savePrivate(other, { content: 'occupied' });
        const save = () => run({ action: 'save', paths: [next] });
        assert.equal((await save()).ok, false);
        await run({ action: 'open' });
        assert.equal((await draft()).content, 'case');
        assert.equal((await readProjectNotes(other.avatar, root)).work.get(files.locateFile(old).relative), 'case');
        await savePrivate(other, { originalContent: 'occupied', content: '' });
        await edit('changed', next);
        assert.equal((await save()).results[0].fromPath, old);
        db.close(); await db.open();
        assert.equal((await run({ action: 'open' })).warnings, undefined);
        assert.equal((await draft()).originalContent, 'changed');
        assert.equal(isLocalSourceFileModified(await draft()), false);
        assert.deepEqual((await workspaceRepository.readWorkspace()).deletedCardFiles ?? [], []);
        const { work } = await readProjectNotes(other.avatar, root);
        assert.deepEqual(Object.fromEntries(work), { [other.relative]: 'changed', [files.locateFile(twin).relative]: 'case' });
    } finally { await db.delete(); }
});

// Lost work: a second rename during upload must follow the first save, not
// restore the intermediate account copy or overwrite the editor's newer text.
test('an in-flight save follows a second rename and preserves newer edits', async t => {
    await db.delete(); await db.open();
    try {
        accountServer(t);
        const [first, middle, last] = ['old', 'submitted', 'last'].map(name => root + 'checks/' + name + '.json');
        const run = harness(null, async (target, file, signal) => {
            if (file.path === middle) {
                await moveDraft(middle, last);
                await edit('newer', last);
            }
            return savePrivate(target, file, signal);
        }, {}, { readProjectNotes });
        const save = async path => (await run({ action: 'save', paths: [path] })).results[0];
        await run({ action: 'open' });
        await edit('initial', first);
        assert.equal((await save(first)).saved, true);
        await moveDraft(first, middle);
        await edit('sent', middle);
        assert.equal((await save(middle)).hasUnsavedEdits, true);
        db.close(); await db.open();
        const resumed = await run({ action: 'open' });
        assert.equal(resumed.warnings, undefined);
        assert.equal(resumed.files.some(file => file.path === middle), false);
        const draft = (await workspace.readFiles()).find(file => file.path === last);
        assert.equal(draft.content, 'newer');
        assert.equal(draft.originalContent, 'sent');
        assert.equal((await save(last)).fromPath, middle);
        assert.deepEqual([...(await readProjectNotes('fixture.png', root)).work], [['checks/last.json', 'newer']]);
    } finally { await db.delete(); }
});

// Lost draft / wrong-file writes: a batch keeps both versions on conflict.
// Choosing a draft writes only that item, without refreshing or replaying siblings.
test('a partial save reports each conflict and overwrites only the chosen draft', async () => {
    const rule = (id, body, disabled = false) => documents.serializeItemDocument('regex', { id, scriptName: id, replaceString: body, disabled });
    for (const missing of [true, false]) {
        await db.delete(); await db.open();
        try {
            const first = root + 'regex/first.md', second = root + 'regex/second.md', third = root + 'regex/third.md';
            const originals = { first: rule('first', 'old'), second: rule('second', 'old'), third: rule('third', 'old') };
            const saved = { ...originals }, writes = [];
            await workspace.storeFiles([{ path: first, content: originals.first }, { path: third, content: originals.third },
                ...(missing ? [] : [{ path: second, content: originals.second }])]);
            await edit(rule('first', 'completed'), first);
            const desired = rule('second', 'draft');
            await edit(desired, second);
            if (!missing) saved.second = rule('second', 'old', true);
            await edit(rule('third', 'other draft'), third);
            saved.third = rule('third', 'changed outside');
            const run = harness(null, async (target, file, _signal, _companions, overwrite) => {
                if (overwrite || assertUnchanged(file, saved[target.id], target.kind)) {
                    writes.push(target.id); saved[target.id] = file.content;
                }
                return { content: saved[target.id] };
            });
            const receipt = await run({ action: 'save', paths: [first, second, third] });
            const [done, failed] = receipt.results;
            assert.equal(done.saved, true);
            assert.equal(failed.path, second);
            assert.equal(failed.saved, false);
            assert.equal(failed.conflict, missing ? 'missing_original' : 'saved_changed');
            assert.equal(receipt.note, CARD_SAVE_RECOVERY);
            assert.deepEqual(writes, ['first']);
            const get = async path => (await workspace.readFiles()).find(file => file.path === path);
            assert.equal((await get(second)).content, desired);
            assert.equal(saved.second, rule('second', 'old', !missing));
            await assert.rejects(run({ action: 'save', paths: [second], overwritePaths: [third] }));
            const recovered = await run({ action: 'save', paths: [second, third], overwritePaths: [second] });
            assert.equal(recovered.results[0].saved, true);
            assert.equal(recovered.results[1].conflict, 'saved_changed');
            assert.equal(saved.second, desired);
            assert.equal((await get(second)).originalContent, desired);
            assert.equal(saved.third, rule('third', 'changed outside'));
            assert.equal((await get(third)).content, rule('third', 'other draft'));
            assert.deepEqual(writes, ['first', 'second']);
        } finally { await db.delete(); }
    }
});

// A file-level choice must not authorize replacing an entire variable bundle.
test('file overwrite permission does not expand to a variable group or block other card fields', async () => {
    await db.delete(); await db.open();
    try {
        const field = root + 'description.md', fn = root + 'variables/functions/one.js';
        await workspace.storeFiles([{ path: field, content: 'description' }, { path: fn, content: 'return 1;' },
            { path: root + 'variables/definition.json', content: '{}' }]);
        const writes = [];
        const run = harness(null, async (target, file) => {
            writes.push(target.kind);
            return { content: file.content };
        });
        const receipt = await run({ action: 'save', paths: [fn, field], overwritePaths: [fn] });
        assert.equal(receipt.ok, false);
        assert.equal(receipt.results.find(item => item.path === field).saved, true);
        assert.equal(receipt.results.find(item => item.path === fn).saved, false);
        assert.deepEqual(writes, ['field']);
    } finally { await db.delete(); }
});

// Lost work: a deletion survives cancel/reopen, while a newly published
// sibling or a deletion already saved on the card must not be called a draft.
test('reload distinguishes a local deletion from a server addition and keeps unrelated reference folders', async () => {
    await db.delete(); await db.open();
    try {
        const bundle = { definition: {}, functions: { heal: 'old' } };
        const data = { name: 'fixture', extensions: { [CARD_EXTENSION]: bundle } };
        let books = ['Old', 'WithNotes'];
        const run = harness(async () => '', null, data, { linkedBooks: () => books,
            readBook: async () => ({ entries: { 1: { comment: 'entry', content: 'entry' } } }) });
        await run({ action: 'open' });
        const fn = root + FUNCTION_DIRECTORY + 'heal.js', desc = root + 'description.md';
        const remove = async path => {
            const args = { path };
            await workspaceRepository.commitWorkspaceMutation({ name: 'Delete', args, preconditions: await workspace.observeTree(path),
                execute: async sources => ({ result: { ok: true }, nextSources: removeLocalSourcePath(sources, args.path).nextSources }) });
        };
        await remove(fn); await remove(path); await edit('draft', desc);
        await edit('private note', root + 'world_book/WithNotes/notes.txt');
        bundle.functions.newOnServer = 'new'; books = ['New'];
        db.close(); await db.open();
        await run({ action: 'open' });
        assert.equal((await workspace.readFiles()).some(file => file.path === path), false);
        for (let attempt = 0; attempt < 2; attempt++) {
            const plan = await run.prepareCardReload();
            assert.deepEqual(Array.from(plan.drafts, f => f.path).sort(), [fn, path, desc].sort());
            assert.equal((await workspace.readFiles()).some(f => f.path === fn), false);
            if (attempt) await run.applyCardReload(plan);
        }
        const latest = await workspaceRepository.readWorkspace();
        assert.equal(findLocalDirectoryByPath(latest.localSources, root + 'world_book/Old/'), null);
        assert.ok(findLocalDirectoryByPath(latest.localSources, root + 'world_book/WithNotes/'));
        assert.equal(flattenLocalSourceFiles(latest.localSources).find(f => f.path === fn).content, 'old');
        assert.deepEqual(latest.deletedCardFiles ?? [], []);

        await remove(fn); delete bundle.functions.heal;
        const agreed = await run.prepareCardReload();
        assert.equal(agreed.drafts.length, 0);
        await run.applyCardReload(agreed);
        bundle.functions.heal = 'added again';
        assert.equal((await run.prepareCardReload()).drafts.length, 0);
    } finally { await db.delete(); }
});

// Cost: lost work or the model using a stale card. A preview never writes;
// only confirmed reload replaces card files in place and keeps other files.
test('manual reload replaces just the card projection, and identifies drafts it will discard', async () => {
    await db.delete(); await db.open();
    try {
        let data = { name: 'Old name', description: 'old', alternate_greetings: ['old opening'] };
        let book = { entries: { 1: { comment: 'old entry', content: 'old' } } };
        const run = harness(async () => '', null, {}, {
            readCharacter: async () => ({ data }), linkedBooks: () => ['Lore'],
            async readBook() { if (!book) throw new Error('book unavailable'); return book; },
        });
        const initial = await run({ action: 'open' });
        const oldEntry = initial.files.find(file => file.kind === 'world').path;
        const description = root + 'description.md', opening = root + 'message/1.md', newDraft = root + 'world_book/Lore/draft.md';
        const reference = root + 'reference.md', other = files.rootFor('other.png') + 'description.md';
        await edit('draft description', description);
        await edit(documents.serializeItemDocument('world', { comment: 'draft', content: 'draft' }), newDraft);
        await edit('reference material', reference);
        await workspace.storeFiles([{ path: other, content: 'other card' }]);
        data = { name: 'New name', description: 'latest' };
        const before = await workspace.readFiles();
        book = null;
        await assert.rejects(run.prepareCardReload(), /book unavailable/);
        assert.deepEqual(await workspace.readFiles(), before);
        book = { entries: { 2: { comment: 'new entry', content: 'latest lore' } } };
        const preview = await run.prepareCardReload();
        assert.equal(preview.loaded, true);
        assert.equal(preview.selected.name, 'New name');
        assert.deepEqual(Array.from(preview.drafts, file => file.path).sort(), [description, newDraft].sort());
        assert.deepEqual(await workspace.readFiles(), before);
        assert.equal((await run({ action: 'open' })).reused, true);
        assert.deepEqual(await workspace.readFiles(), before);
        const result = await run.applyCardReload(preview);
        assert.equal(result.root, initial.root);
        const current = new Map((await workspace.readFiles()).map(file => [file.path, file]));
        assert.equal(current.get(description).content, 'latest');
        assert.equal(current.get(description).originalContent, 'latest');
        assert.equal(current.get(reference).content, 'reference material');
        assert.equal(current.get(other).content, 'other card');
        for (const removed of [opening, oldEntry, newDraft]) assert.equal(current.has(removed), false);
        const world = result.files.filter(file => file.kind === 'world');
        assert.equal(world.length, 1);
        assert.match(current.get(world[0].path).content, /latest lore/);
    } finally { await db.delete(); }
});

test('first open and reopening a damaged card identify its file and key without exporting the bad payload', async () => {
    await db.delete(); await db.open();
    try {
        const damaged = { key: 'banner', mime: 'image/png', size: 1, base64: 'private-payload' };
        const run = harness(async () => '', null, { description: 'valid', extensions: { 'xiaobaix-tasks': { tasks: [
            { id: 'fixture', name: 'images', commands: '', x: { [ASSET_FIELD]: [damaged] } },
        ] } } });
        for (const reused of [false, true]) {
            const result = await run({ action: 'open' });
            assert.equal(result.reused, reused);
            assert.equal(result.warnings[0].path, root + 'tasks/images.md');
            assert.ok(result.warnings[0].message.includes('banner'));
            const local = await workspace.readFiles();
            assert.equal(local.find(file => file.path.endsWith('/description.md')).content, 'valid');
            assert.ok(!JSON.stringify(local).includes(damaged.base64));
        }
    } finally { await db.delete(); }
});

// A committed tool save permits the next edit without Read; an unseen human draft stays protected.
for (const timing of ['none', 'before', 'during', 'after']) test('same-run CardFiles receipt; editor change: ' + timing, async () => {
    await db.delete(); await db.open();
    try {
        const regex = root + 'regex/rule.md', renamed = root + 'regex/updated.md';
        const document = (name, body) => documents.serializeItemDocument('regex', { id: '1', scriptName: name, replaceString: body });
        await workspace.storeFiles([{ path, content: 'A' }, { path: regex, content: document('rule', 'A') }]);
        await edit('B');
        let baseline = (await workspaceRepository.readWorkspace()).localSources;
        if (timing === 'before') await edit('D');
        const run = harness(null, async (target, file) => {
            if (timing === 'during' && file.path === path) await edit('D');
            return { content: target.kind === 'regex' ? document('updated', 'A') : file.content };
        });
        const result = await run({ action: 'save', paths: [path, regex, root + 'missing.md'] }, {
            onWorkspaceObserved: changes => { baseline = applyWorkspaceObservations(baseline, changes); },
        });
        assert.deepEqual(Array.from(result.results, r => r.saved).sort(), [false, true, true]);
        if (timing === 'after') await edit('D');
        const actual = (await workspaceRepository.readWorkspace()).localSources;
        function conflicts(target) {
            const args = { files: [{ path: target, edits: [{ oldString: 'B', newString: 'C' }] }] };
            return findWorkspaceConflicts('apply_patch', args, buildWorkspacePreconditions('apply_patch', args, baseline), actual);
        }
        assert.deepEqual(conflicts(path), timing === 'none' ? [] : [path]);
        assert.deepEqual(conflicts(renamed), []);
        assert.deepEqual(conflicts(regex), []);
        assert.equal((await workspace.readFiles()).find(f => f.path === path).content, timing === 'none' ? 'B' : 'D');
    } finally { await db.delete(); }
});

test('batched saves advance only known drafts, respecting occupied names and earlier renames', () => {
    const dir = root + 'regex/';
    const file = (name, content) => normalizeLocalSourceFile({ path: dir + name, content, originalContent: null });
    const a = file('a.md', 'A'), b = file('b.md', 'B'), c = file('c.md', 'C');
    const base = [createLocalSourceRecord({ sourceId: 'cards', rootPath: 'local/cards/',
        files: [a, b, c], directories: [dir.slice('local/cards/'.length) + 'occupied.md'] })];
    const receipt = (old, saved) => ({ path: saved.path, scope: 'entry', submitted: old, expected: { kind: 'file', file: saved } });
    const renamed = file('free.md', 'saved B'), reused = file('b.md', 'saved A');
    const updated = { ...c, originalContent: c.content, originalGroupHash: 'saved' };
    const result = applyWorkspaceObservations(base, [
        receipt(a, file('occupied.md', 'blocked by directory')), receipt(a, file('b.md', 'blocked by file')),
        receipt(b, renamed), receipt(a, reused), receipt({ ...renamed, content: 'unseen' }, file('free.md', 'unseen')),
        receipt(c, updated),
    ]);
    const byPath = files => Object.fromEntries(files.map(f => [f.path, f]));
    assert.deepEqual(byPath(result[0].files), byPath([renamed, reused, updated]));
    assert.deepEqual(byPath(base[0].files), byPath([a, b, c]));
});

// Acceptance contracts (cost: invisible draft overwrite or stale design decisions):
// - Opening updates a clean design, preserves a draft, and reports remote conflicts.
// - A create/edit during a remote read is never adopted as permission to overwrite.
test('reopening a card resumes account work and checks without losing local or conflicting work', async () => {
    await db.delete(); await db.open();
    try {
        const check = 'checks/退款.json', work = root + WORK_FILE;
        const remote = new Map([[WORK_FILE, 'before'], [check, 'first']]);
        const run = harness(async () => 'design', null, {}, { work: remote });
        const get = async path => (await workspace.readFiles()).find(file => file.path === path);
        const opened = await run({ action: 'open' });
        assert.ok(opened.files.some(f => f.path === root + check && f.kind === 'work'));
        await edit('my change', work);
        db.close(); await db.open();
        remote.set(WORK_FILE, 'other change');
        remote.set(check, 'updated');
        const result = await run({ action: 'open' });
        assert.deepEqual(Array.from(result.warnings, w => w.path), [work]);
        assert.equal((await get(work)).content, 'my change');
        assert.equal((await get(work)).originalContent, 'before');
        assert.equal((await get(root + check)).content, 'updated');
        remote.delete(check);
        remote.set(WORK_FILE, 'my change');
        await run({ action: 'open' });
        assert.equal(await get(root + check), undefined);
        assert.equal((await get(work)).originalContent, 'my change');
        remote.set(check, 'new');
        await run({ action: 'open' });
        assert.equal((await get(root + check)).content, 'new');
    } finally { await db.delete(); }
});

test('reopening refreshes clean designs and preserves dirty drafts and their baselines', async () => {
    await db.delete(); await db.open();
    try {
        let remote = 'v1', reads = 0;
        const run = harness(async () => { reads++; return remote; });
        await run({ action: 'open' });
        remote = 'v2';
        await run({ action: 'open' });
        assert.equal((await workspace.readFiles()).find(file => file.path === path).content, 'v2');
        await edit('draft');
        await run({ action: 'open' });
        remote = 'v3';
        const reopened = await run({ action: 'open' });
        assert.equal(reopened.warnings[0].message, COPY.designDraftConflict);
        assert.ok(reopened.files.some(file => file.path === root + 'description.md'));
        const draft = (await workspace.readFiles()).find(file => file.path === path);
        assert.equal(draft.content, 'draft');
        assert.equal(draft.originalContent, 'v2');
        assert.equal(reads, 4);
        remote = null;
        assert.equal((await run({ action: 'open' })).warnings[0].message, COPY.designDraftConflict);
        await workspace.storeFiles([{ path, content: 'v2' }]);
        await run({ action: 'open' });
        assert.equal((await workspace.readFiles()).find(file => file.path === path).content, '');
    } finally { await db.delete(); }
});

test('initial import and existing-folder design reads never overwrite concurrent editor work', async () => {
    for (const existing of [false, true]) {
        await db.delete(); await db.open();
        try {
            if (existing) await workspace.storeFiles([{ path: root + 'description.md', content: 'kept' }]);
            const started = Promise.withResolvers(), release = Promise.withResolvers();
            const run = harness(async () => { started.resolve(); await release.promise; return 'server'; });
            const opening = run({ action: 'open' });
            await started.promise;
            await edit('created during read');
            release.resolve();
            await assert.rejects(opening, { message: COPY.designWorkspaceChanged });
            db.close(); await db.open();
            const draft = (await workspace.readFiles()).find(file => file.path === path);
            assert.equal(draft.content, 'created during read');
            assert.equal(draft.originalContent, null);
        } finally { await db.delete(); }
    }
});
