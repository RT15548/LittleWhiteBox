import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanRevision, exportCandidate, installCandidate } from './cloud-package.mjs';
import { acceptDelivery, attachSignature, checkOrigin, commitOutputs, localMain } from './cloud-main.mjs';
import { outputFiles } from './artifacts.mjs';
import { generated } from './targets.mjs';

function checkout(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lwb-receive-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const git = (...args) => execFileSync('git', args, { cwd: root });
    const write = (file, text) => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
    };
    git('init', '--quiet', '-b', 'main');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    write(path.join(root, '.gitignore'), '/output/\n');
    write(path.join(root, 'source.js'), 'source');
    write(path.join(root, 'dist/old.js'), 'old');
    write(path.join(root, generated.identity), 'old');
    git('add', '.');
    git('commit', '--quiet', '--no-gpg-sign', '-m', 'fixture');
    const sha = cleanRevision(root);
    const stage = path.join(root, 'output/stage');
    const directory = path.join(root, 'output/cloud-package');
    const targets = ['dist/manifest.json', 'dist/host/plugin.js', 'dist/server/runtime.json', ...Object.values(generated)];
    for (const file of targets) write(path.join(stage, file), 'new');
    exportCandidate(root, stage, outputFiles(stage));
    return { root, directory, sha, targets, write, git };
}

// 推送必须只去配置的构建仓库；错发会提前分发未验收的代码。
test('test pushes reject alternate destinations, extra push URLs and other branches', t => {
    const { git, root, sha } = checkout(t);
    const repository = 'fixture/build';
    git('remote', 'add', 'origin', 'https://github.com/' + repository + '.git');
    assert.throws(() => checkOrigin(root));
    git('config', '--local', 'lwb.buildRepository', repository);
    checkOrigin(root);
    assert.equal(localMain(root), sha);
    git('remote', 'set-url', '--add', '--push', 'origin', 'git@github.com:' + repository + '.git');
    git('remote', 'set-url', '--add', '--push', 'origin', 'https://github.com/other/project.git');
    assert.throws(() => checkOrigin(root));
    git('switch', '--quiet', '-c', 'other');
    assert.throws(() => localMain(root));
});

// 补签必须绑定本次源码且不改运行包；签名与执行包脱节会中断画图和配音。
test('runtime signature travels with the exact source without replacing installed files', t => {
    const { git, root, sha } = checkout(t);
    const descriptor = { abi: 1, runtimeId: 'fixture', signature: 'fixture' };
    const signed = attachSignature(root, sha, descriptor);
    assert.equal(localMain(root), signed);
    assert.equal(git('rev-parse', signed + '^{tree}').toString(), git('rev-parse', sha + '^{tree}').toString());
    assert.deepEqual(JSON.parse(git('log', '-1', '--format=%(trailers:key=Runtime-signature,valueonly)').toString()), descriptor);
    assert.throws(() => attachSignature(root, sha, descriptor));
});

// 只有验收对应的产物能更新本机；晚到的结果不能覆盖本地编辑或夹带其他源码。
test('only the matching outputs commit can advance a clean main', t => {
    const { root, directory, sha: source, write, git, targets } = checkout(t);
    const local = path.join(root, 'output/local');
    git('clone', '--quiet', '--no-local', root, local);
    installCandidate(root, directory, source);
    const delivery = commitOutputs(root, source);
    git('update-ref', 'refs/heads/main', delivery, source);
    assert.equal(commitOutputs(root, delivery), delivery);
    git('-C', local, 'fetch', '--quiet', 'origin', 'main');
    const receive = () => acceptDelivery(local, source, { source, delivery }, delivery);
    const draft = path.join(local, 'source.js');
    write(draft, 'editing');
    assert.throws(receive);
    assert.equal(fs.readFileSync(draft, 'utf8'), 'editing');
    write(draft, 'source');
    assert.throws(() => acceptDelivery(local, source, { source, delivery }, source));
    write(path.join(root, 'source.js'), 'other');
    git('add', 'source.js');
    assert.throws(() => commitOutputs(root, delivery));
    git('commit', '--quiet', '--no-gpg-sign', '-m', 'other');
    const other = cleanRevision(root);
    const mixed = git('commit-tree', other + '^{tree}', '-p', source, '-m', 'mixed').toString().trim();
    git('update-ref', 'refs/heads/main', mixed, other);
    git('-C', local, 'fetch', '--quiet', 'origin', 'main');
    assert.throws(() => acceptDelivery(local, source, { source, delivery: mixed }, mixed));
    assert.equal(localMain(local), source);
    receive();
    assert.equal(localMain(local), delivery);
    for (const file of targets) assert.equal(fs.readFileSync(path.join(local, file), 'utf8'), 'new');
    assert.equal(fs.existsSync(path.join(local, 'dist/old.js')), false);
});

// Contract: a clean checkout receives the entire matching build, with the old
// files recoverable. Mixing old chunks and a new entry breaks the installed app.
test('a verified package replaces dist and only generator-owned files', t => {
    const { root, directory, sha, targets } = checkout(t);
    const backup = installCandidate(root, directory, sha);
    for (const file of targets) assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), 'new');
    assert.equal(fs.existsSync(path.join(root, 'dist/old.js')), false);
    assert.equal(fs.readFileSync(path.join(backup, 'dist/old.js'), 'utf8'), 'old');
    assert.equal(fs.readFileSync(path.join(backup, generated.identity), 'utf8'), 'old');
    assert.equal(fs.readFileSync(path.join(root, 'source.js'), 'utf8'), 'source');
});

// Contract: interrupted downloads, wrong versions and concurrent edits must
// preserve both the running build and the user's work.
test('a stale, modified or out-of-scope package stops before installation', t => {
    const { root, directory, sha, write, git } = checkout(t);
    const receive = () => installCandidate(root, directory, sha);
    assert.throws(() => installCandidate(root, directory, 'wrong'));
    const entry = path.join(directory, 'files/dist/host/plugin.js');
    write(entry, 'corrupt');
    assert.throws(receive);
    write(entry, 'new');
    const extra = path.join(directory, 'files/source.js');
    write(extra, 'unexpected');
    assert.throws(receive);
    fs.unlinkSync(extra);
    const draft = path.join(root, 'draft.js');
    write(draft, 'draft');
    assert.throws(receive);
    git('add', 'draft.js');
    assert.throws(receive);
    git('commit', '--quiet', '--no-gpg-sign', '-m', 'next');
    assert.throws(receive);
    assert.equal(fs.readFileSync(draft, 'utf8'), 'draft');
    assert.equal(fs.readFileSync(path.join(root, 'dist/old.js'), 'utf8'), 'old');
    assert.equal(fs.readFileSync(path.join(root, generated.identity), 'utf8'), 'old');
    assert.equal(fs.readFileSync(path.join(root, 'source.js'), 'utf8'), 'source');
});
