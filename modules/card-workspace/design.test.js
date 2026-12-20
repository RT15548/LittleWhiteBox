import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readDesign, writeDesign, checksDirectory, workDocument } from './design.js';
import { readProjectNotes, saveWorkFile } from './work-files.js';
import { assertUnchanged } from './comparison.js';
import { accountServer as server } from './account-server.fixture.js';
import { createCardLifecycle } from './lifecycle.js';

test('design documents round-trip using accepted filenames and empty saves delete them', async t => {
    const files = server(t);
    const content = '# 解铃会\n- 已确认：两位机构女性员工 😀\n';
    assert.equal(await readDesign('解铃会.png'), null);
    await writeDesign('解铃会.png', content);
    await writeDesign('other.png', 'keep');
    assert.equal(await readDesign('解铃会.png'), content);

    await writeDesign('解铃会.png', '');
    assert.equal(await readDesign('解铃会.png'), null);
    assert.equal(await readDesign('other.png'), 'keep');
    assert.equal(files.size, 1);

    await writeDesign('other.png', '  \n');
    assert.equal(await readDesign('other.png'), null);
});

// Saving private trials for one card must not replace a design, leak to a
// different card, or discard the remaining notes on deletion (lost work).
test('account documents stay separate across cards and clearing the last check', async t => {
    const files = server(t), avatar = '解铃会.png', check = 'checks/入会.json';
    await writeDesign(avatar, '设计');
    const save = (relative, content, originalContent) => saveWorkFile({ avatar, relative }, { content, originalContent }, undefined, assertUnchanged);
    const read = async name => (await readProjectNotes(name, '')).work;
    await save('work.md', '待验收');
    await save(check, '{"cases":[]}');
    assert.deepEqual([...await read(avatar)], [['work.md', '待验收'], [check, '{"cases":[]}']]);
    assert.equal((await read('另一张卡.png')).size, 0);
    await save(check, '', '{"cases":[]}');
    assert.deepEqual([...await read(avatar)], [['work.md', '待验收']]);
    await save('work.md', '', '待验收');
    assert.equal(files.size, 1);
    assert.equal(await readDesign(avatar), '设计');
});

// Lost work: an older upload must not undo a different device's successful
// save. Also cover two different topics, not just a note and a topic.
test('overlapping account edits to independent documents survive in either order', async t => {
    const avatar = '卡.png', a = 'checks/甲.json', b = 'checks/乙.json';
    let block;
    server(t, async (url, options) => {
        if (url === '/api/files/upload' && block && JSON.parse(options.body).data === btoa('paused')) {
            block.started.resolve();
            await block.release.promise;
        }
    });
    const save = (relative, content, originalContent) => saveWorkFile({ avatar, relative }, { content, originalContent }, undefined, assertUnchanged);
    for (const path of ['work.md', a, b]) await save(path, 'initial');
    let prior = 'initial';
    for (const path of ['work.md', a]) {
        block = { started: Promise.withResolvers(), release: Promise.withResolvers() };
        const slow = save(path, 'paused', 'initial');
        await block.started.promise;
        try { await save(b, path, prior); } finally { block.release.resolve(); }
        await slow;
        const { work } = await readProjectNotes(avatar, '');
        assert.equal(work.get(b), path);
        assert.equal(work.get(path), 'paused');
        prior = path;
    }
});

// Privacy and lost work: split old notes safely, migrate every account file
// with the card, and leave nothing under the old name or after deletion.
test('an interrupted format-1 split is retryable and all documents follow the card', async t => {
    let fail = false;
    const files = server(t, async (url, options) => {
        if (fail && url === '/api/files/upload' && JSON.parse(options.body).name.includes('CardCheck_')) throw new Error('offline');
    });
    const avatar = 'old.png', check = 'checks/test.json', legacy = { 'work.md': 'old', [check]: 'case' };
    await checksDirectory.save(avatar, JSON.stringify({ format: 1, files: legacy }));
    const update = () => saveWorkFile({ avatar, relative: 'work.md' }, { content: 'new', originalContent: 'old' }, undefined, assertUnchanged);
    fail = true;
    await assert.rejects(update(), /offline/);
    assert.deepEqual(Object.fromEntries((await readProjectNotes(avatar, '')).work), legacy);
    fail = false;
    await update();
    assert.equal(await workDocument.read(avatar), 'new');
    const lifecycle = createCardLifecycle({ changeDirectory: async () => {} });
    await lifecycle.rename(avatar, 'new.png');
    assert.equal((await readProjectNotes(avatar, '')).work.size, 0);
    assert.deepEqual(Object.fromEntries((await readProjectNotes('new.png', '')).work), { ...legacy, 'work.md': 'new' });
    await lifecycle.delete('new.png');
    assert.equal(files.size, 0);
});
