import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { publishRelease } from './publish-release.mjs';

const repository = 'fixture/build';
const releaseRepository = 'fixture/release';

function fixture(t) {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lwb-publish-test-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const root = path.join(directory, 'checkout');
    const remote = path.join(directory, 'public.git');
    fs.mkdirSync(root);
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
    const publicGit = (...args) => git('-C', remote, ...args);
    git('init', '--quiet', '-b', 'main');
    git('config', 'user.name', 'Fixture');
    git('config', 'user.email', 'fixture@example.invalid');
    git('config', '--local', 'lwb.buildRepository', repository);
    git('config', '--local', 'lwb.releaseRepository', releaseRepository);
    fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({ version: '3.4.3' }));
    git('add', '.');
    git('commit', '--quiet', '--no-gpg-sign', '-m', 'previous');
    const base = git('rev-parse', 'HEAD');
    git('init', '--bare', '--quiet', '-b', 'main', remote);
    git('remote', 'add', 'upstream', remote);
    git('push', '--quiet', 'upstream', 'main');
    fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify({ version: '3.4.4' }));
    git('add', '.');
    git('commit', '--quiet', '--no-gpg-sign', '-m', 'source');
    const source = git('rev-parse', 'HEAD');
    fs.writeFileSync(path.join(root, 'bundle.js'), 'verified output');
    git('add', '.');
    git('commit', '--quiet', '--no-gpg-sign', '-m', 'delivery');
    const delivery = git('rev-parse', 'HEAD');
    const notes = '本轮手写说明\n\n保留维护者输入的正文。';
    const candidate = git('commit-tree', 'HEAD^{tree}', '-p', base,
        '-m', 'Release 3.4.4', '-m', notes, '-m', 'Development-tip: ' + delivery);
    const branch = 'codex/release-fixture';
    git('branch', branch, candidate);
    const hooks = path.join(directory, 'hooks');
    fs.mkdirSync(hooks);
    const hook = path.join(hooks, 'pre-push');
    fs.copyFileSync(new URL('./release-hooks/pre-push', import.meta.url), hook);
    fs.chmodSync(hook, 0o755);
    git('config', 'core.hooksPath', hooks);
    const state = {
        run: { status: 'completed', conclusion: 'success', event: 'push', head_branch: 'main',
            path: '.github/workflows/check.yml', repository: { full_name: repository },
            head_sha: source, run_attempt: 1, html_url: 'https://example.invalid/run/42' },
        receipt: { source, delivery }, pushes: [], releases: [], releaseUrl: '',
        publicUrl: `https://github.com/${releaseRepository}.git`, failCreate: false, download: '',
    };
    const execute = (name, args, options) => {
        if (name === 'git') {
            if (args[0] === 'remote' && args[1] === 'get-url') return state.publicUrl;
            if (args[0] === 'push') state.pushes.push(args);
            return execFileSync(name, args, options);
        }
        if (name === 'gh' && args[0] === 'api') {
            if (args.includes(`repos/${repository}/actions/runs/42`)) return JSON.stringify(state.run);
            if (args.includes(`repos/${releaseRepository}/releases`)) return state.releaseUrl;
        }
        if (name === 'gh' && args[0] === 'run' && args[1] === 'download') {
            state.download = args[args.indexOf('--dir') + 1];
            fs.writeFileSync(path.join(state.download, 'delivery.json'), JSON.stringify(state.receipt));
            return '';
        }
        if (name === 'gh' && args[0] === 'release' && args[1] === 'create') {
            state.releases.push({ args, notes: options.input });
            if (state.failCreate) throw new Error('fixture connection failure');
            state.releaseUrl = 'https://example.invalid/release/3.4.4';
            return state.releaseUrl;
        }
        throw new Error('Unexpected command: ' + name + ' ' + args.join(' '));
    };
    const publish = (dryRun = false) => publishRelease({ root, branch, runId: '42', dryRun }, execute);
    return { root, git, publicGit, base, source, delivery, notes, candidate, branch, state, publish };
}

// Contracts: only the accepted tree reaches main/tag; raw development pushes
// stay blocked. A wrong destination or unchecked tree distributes bad code.
// Installing the optional hook without a destination must preserve normal Git pushes.
test('a fork without release configuration can push its own main', t => {
    const f = fixture(t);
    f.git('config', '--local', '--unset', 'lwb.releaseRepository');
    f.git('push', '--quiet', 'upstream', f.source + ':refs/heads/main');
    assert.equal(f.publicGit('rev-parse', 'main'), f.source);
});

test('publishing reuses build acceptance and pushes the inspected object with its notes', t => {
    const f = fixture(t);
    const raw = spawnSync('git', ['push', 'upstream', f.source + ':refs/heads/main'], { cwd: f.root });
    assert.notEqual(raw.status, 0);
    assert.equal(f.publicGit('rev-parse', 'main'), f.base);
    const result = f.publish();
    assert.equal(result.candidate, f.candidate);
    assert.equal(f.publicGit('rev-parse', 'main'), f.candidate);
    assert.equal(f.publicGit('rev-parse', 'refs/tags/v3.4.4'), f.candidate);
    assert.equal(f.state.pushes.length, 1);
    assert.ok(f.state.pushes[0].includes('--atomic'));
    assert.equal(f.state.releases[0].notes, f.notes);
    assert.equal(fs.existsSync(f.state.download), false);
});

// Failed, incomplete or unrelated checks/receipts must never release files.
test('incomplete, unrelated or mismatched acceptance stops before public writes', t => {
    const f = fixture(t);
    const accepted = f.state.run;
    for (const change of [
        { status: 'in_progress' }, { conclusion: 'failure' }, { event: 'pull_request' },
        { head_branch: 'other' }, { path: '.github/workflows/other.yml' },
        { repository: { full_name: 'other/project' } },
    ]) {
        f.state.run = { ...accepted, ...change };
        assert.throws(() => f.publish());
    }
    f.state.run = accepted;
    for (const receipt of [{ source: f.base, delivery: f.delivery }, { source: f.source, delivery: f.source }]) {
        f.state.receipt = receipt;
        assert.throws(() => f.publish());
        assert.equal(fs.existsSync(f.state.download), false);
    }
    assert.equal(f.state.pushes.length, 0);
    assert.equal(f.state.releases.length, 0);
});

test('a modified candidate or unexpected public destination cannot publish', t => {
    const f = fixture(t);
    const changed = f.git('commit-tree', f.base + '^{tree}', '-p', f.base,
        '-m', 'fixture', '-m', f.notes, '-m', 'Development-tip: ' + f.delivery);
    f.git('branch', '-f', f.branch, changed);
    assert.throws(() => f.publish());
    f.git('branch', '-f', f.branch, f.candidate);
    f.git('config', '--local', 'lwb.releaseRepository', repository);
    assert.throws(() => f.publish());
    f.git('config', '--local', 'lwb.releaseRepository', releaseRepository);
    f.state.publicUrl = 'https://github.com/other/project.git';
    assert.throws(() => f.publish());
    assert.equal(f.state.pushes.length, 0);
    assert.equal(f.state.releases.length, 0);
});

// Never overwrite a concurrent public update or an existing version tag.
test('a changed public main or a conflicting tag stops without overwriting either', t => {
    const f = fixture(t);
    const other = f.publicGit('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
        'commit-tree', f.base + '^{tree}', '-p', f.base, '-m', 'other public update');
    f.publicGit('update-ref', 'refs/heads/main', other, f.base);
    assert.throws(() => f.publish());
    assert.equal(f.publicGit('rev-parse', 'main'), other);
    f.publicGit('update-ref', 'refs/heads/main', f.base, other);
    f.publicGit('update-ref', 'refs/tags/v3.4.4', f.base);
    assert.throws(() => f.publish());
    assert.equal(f.publicGit('rev-parse', 'refs/tags/v3.4.4'), f.base);
    assert.equal(f.state.pushes.length, 0);
    assert.equal(f.state.releases.length, 0);
});

// An interrupted Release creation can resume; existing edited notes survive.
test('retry after Release failure reuses main and tag and preserves an existing Release', t => {
    const f = fixture(t);
    f.state.failCreate = true;
    assert.throws(() => f.publish());
    assert.equal(f.publicGit('rev-parse', 'main'), f.candidate);
    assert.equal(f.publicGit('rev-parse', 'refs/tags/v3.4.4'), f.candidate);
    f.state.failCreate = false;
    const released = f.publish();
    assert.equal(f.state.pushes.length, 1);
    const attempts = f.state.releases.length;
    assert.equal(f.publish().releaseUrl, released.releaseUrl);
    assert.equal(f.state.releases.length, attempts);
});

test('dry-run verifies the real candidate and receipt without changing public main, tags or Releases', t => {
    const f = fixture(t);
    assert.equal(f.publish(true).candidate, f.candidate);
    assert.equal(f.publicGit('rev-parse', 'main'), f.base);
    assert.equal(f.publicGit('tag', '--list'), '');
    assert.equal(f.state.pushes.length, 0);
    assert.equal(f.state.releases.length, 0);
});
