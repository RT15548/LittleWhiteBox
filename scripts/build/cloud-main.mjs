import { execFileSync } from 'node:child_process';
import { cleanRevision } from './cloud-package.mjs';
import { generated } from './targets.mjs';

export const mainRef = 'refs/heads/main';
const outputs = ['dist', ...Object.values(generated)];
const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

export function localMain(root) {
    if (git(root, 'symbolic-ref', 'HEAD') !== mainRef) throw new Error('请在本地 main 上操作。');
    return cleanRevision(root);
}

export function configuredRepository(root, role) {
    const repository = git(root, 'config', '--local', '--get', 'lwb.' + role + 'Repository');
    if (!/^[\w-]+\/[\w.-]+$/.test(repository)) throw new Error('仓库配置无效。');
    return repository;
}

export function checkOrigin(root, repository = configuredRepository(root, 'build')) {
    const prefix = 'github.com/' + repository;
    const urls = [`https://${prefix}`, `git@github.com:${repository}`, `ssh://git@${prefix}`];
    for (const direction of [[], ['--push']]) {
        const remote = git(root, 'remote', 'get-url', ...direction, '--all', 'origin');
        if (!urls.includes(remote.replace(/\.git$/, ''))) throw new Error('origin 必须只指向配置的构建仓库。');
    }
}

// Use an unchanged tree, not the user's index. A concurrent commit must win.
export function attachSignature(root, source, descriptor) {
    if (localMain(root) !== source) throw new Error('本地版本已变化，停止提交签名。');
    const signed = git(root, 'commit-tree', source + '^{tree}', '-p', source, '-m', 'Sign the local server runtime',
        '-m', 'Runtime-signature: ' + JSON.stringify(descriptor));
    git(root, 'update-ref', mainRef, signed, source);
    return signed;
}

// Called only after the same package passed all checks on the source commit.
export function commitOutputs(root, source) {
    if (git(root, 'rev-parse', 'HEAD') !== source) throw new Error('云端源码版本已变化。');
    if (git(root, 'diff', '--cached', '--name-only')) throw new Error('云端暂存区已有其他改动。');
    git(root, 'add', '-A', '--', ...outputs);
    const tree = git(root, 'write-tree');
    if (tree === git(root, 'rev-parse', 'HEAD^{tree}')) return source;
    return git(root, 'commit-tree', tree, '-p', source, '-m', 'Install verified plugin build');
}

// Never pull arbitrary later changes into the running installation.
export function acceptDelivery(root, source, receipt, remote) {
    if (receipt.source !== source || receipt.delivery !== remote || localMain(root) !== source) {
        throw new Error('本地或远程 main 已变化，保留当前安装。');
    }
    if (source === remote) return;
    const excluded = outputs.map(file => ':!' + file);
    if (git(root, 'show', '-s', '--format=%P', remote) !== source ||
        git(root, 'diff', '--no-renames', '--name-only', source, remote, '--', '.', ...excluded)) {
        throw new Error('回传提交包含其他改动，保留当前安装。');
    }
    git(root, 'merge', '--ff-only', remote);
}
