import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { configuredRepository, mainRef } from './build/cloud-main.mjs';

const usage = '用法：npm run release:publish -- codex/release-候选 --run 验收编号 [--dry-run]';

export function publishRelease({ root, branch, runId, dryRun = false }, execute = execFileSync) {
    if (!/^codex\/release-[\w-]+$/.test(branch) || !/^\d+$/.test(runId)) throw new Error(usage);
    const verificationRepository = configuredRepository(root, 'build');
    const publicRepository = configuredRepository(root, 'release');
    if (verificationRepository.toLowerCase() === publicRepository.toLowerCase()) {
        throw new Error('候选转交需要不同的构建仓库与发布仓库。');
    }
    const command = (name, args, options = {}) => execute(name, args, {
        cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'inherit'], ...options,
    }).trim();
    const git = (...args) => command('git', args);
    const gh = (...args) => command('gh', args);
    const api = (...args) => gh('api', '--hostname', 'github.com', ...args);
    const branchRef = 'refs/heads/' + branch;
    const candidate = git('rev-parse', '--verify', branchRef + '^{commit}');
    const tip = git('show', '-s', '--format=%(trailers:key=Development-tip,valueonly)', candidate);
    if (!/^[0-9a-f]{40}$/.test(tip) || git('rev-parse', candidate + '^{tree}') !== git('rev-parse', tip + '^{tree}')) {
        throw new Error('候选文件与测试线交付不一致，停止发布。');
    }
    const { version } = JSON.parse(git('show', candidate + ':manifest.json'));
    const body = git('show', '-s', '--format=%b', candidate);
    const trailer = 'Development-tip: ' + tip;
    const notes = body.endsWith(trailer) ? body.slice(0, -trailer.length).trim() : '';
    if (!/^\d+\.\d+\.\d+$/.test(version) || !notes) throw new Error('候选缺少正式版本号或更新说明。');

    const run = JSON.parse(api(`repos/${verificationRepository}/actions/runs/${runId}`));
    if (run.status !== 'completed' || run.conclusion !== 'success' || run.event !== 'push'
        || run.head_branch !== 'main' || run.path !== '.github/workflows/check.yml'
        || run.repository.full_name.toLowerCase() !== verificationRepository.toLowerCase()) {
        throw new Error('指定的 main 验收未成功，停止发布。');
    }
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lwb-release-'));
    try {
        gh('run', 'download', String(runId), '--repo', 'github.com/' + verificationRepository,
            '--name', `littlewhitebox-${run.head_sha}-${run.run_attempt}`, '--dir', directory);
        const receipt = JSON.parse(fs.readFileSync(path.join(directory, 'delivery.json'), 'utf8'));
        if (receipt.source !== run.head_sha || receipt.delivery !== tip) {
            throw new Error('验收回执与候选的测试线交付不一致，停止发布。');
        }
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }

    const prefix = 'github.com/' + publicRepository;
    const urls = [`https://${prefix}`, `git@github.com:${publicRepository}`, `ssh://git@${prefix}`];
    for (const direction of [[], ['--push']]) {
        const remote = git('remote', 'get-url', ...direction, '--all', 'upstream');
        if (!urls.includes(remote.replace(/\.git$/, ''))) throw new Error('upstream 必须只指向配置的发布仓库。');
    }
    git('fetch', '--no-tags', 'upstream', mainRef);
    const current = git('rev-parse', 'FETCH_HEAD');
    if (current !== candidate && current !== git('rev-parse', candidate + '^1')) {
        throw new Error('发布仓库 main 已变化，请重新准备正式候选。');
    }
    const tag = 'v' + version;
    const tagRef = 'refs/tags/' + tag;
    const tags = new Map(git('ls-remote', '--tags', 'upstream', tagRef, tagRef + '^{}')
        .split('\n').filter(Boolean).map(line => line.split('\t').reverse()));
    const tagged = tags.get(tagRef + '^{}') || tags.get(tagRef);
    if (tagged && tagged !== candidate) throw new Error('正式标签已指向其他提交，停止发布。');
    const releaseUrl = api('--paginate', `repos/${publicRepository}/releases`,
        '--jq', `.[] | select(.tag_name == "${tag}") | .html_url`);
    if (releaseUrl && !tagged) throw new Error('已有 Release 的标签缺失，请先核对该版本。');
    if (dryRun) return { candidate, version, runUrl: run.html_url, releaseUrl, dryRun };

    // Push the inspected object, even if another process moves the candidate branch.
    if (git('rev-parse', branchRef) !== candidate) throw new Error('本地候选已变化，停止发布。');
    const refs = [];
    if (current !== candidate) refs.push(candidate + ':' + mainRef);
    if (!tagged) refs.push(candidate + ':' + tagRef);
    if (refs.length) git('push', '--atomic', 'upstream', ...refs);
    const url = releaseUrl || command('gh', ['release', 'create', tag, '--repo', 'github.com/' + publicRepository,
        '--verify-tag', '--title', '小白X ' + version, '--notes-file', '-'], { input: notes });
    return { candidate, version, runUrl: run.html_url, releaseUrl: url, dryRun };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const args = process.argv.slice(2);
        const dryRun = args.at(-1) === '--dry-run';
        if (dryRun) args.pop();
        if (args.length !== 3 || args[1] !== '--run') throw new Error(usage);
        const result = publishRelease({ root: path.resolve(import.meta.dirname, '..'), branch: args[0], runId: args[2], dryRun });
        console.log(dryRun ? '验收与候选核对通过；只读预演，未推送或发布。' : `已发布小白X ${result.version}：${result.releaseUrl}`);
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
