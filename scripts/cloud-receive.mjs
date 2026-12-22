import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { acceptDelivery, attachSignature, checkOrigin, configuredRepository, localMain, mainRef } from './build/cloud-main.mjs';
import { runtimeGenerators } from './build/targets.mjs';

const root = path.resolve(import.meta.dirname, '..');
const repository = configuredRepository(root, 'build');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
const gh = (...args) => execFileSync('gh', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

async function waitForBuild(sha) {
    const query = new URLSearchParams({ branch: 'main', head_sha: sha, event: 'push', per_page: '1' });
    const endpoint = `repos/${repository}/actions/workflows/check.yml/runs?${query}`;
    const until = Date.now() + 60 * 60 * 1000;
    for (let attempt = 0; Date.now() < until; attempt++) {
        if (attempt) await wait(attempt < 4 ? 5000 : 30000);
        const [run] = JSON.parse(gh('api', '--hostname', 'github.com', endpoint)).workflow_runs;
        if (!run) {
            if (attempt >= 4) throw new Error('远程 main 没有当前提交的构建记录。');
            continue;
        }
        if (run.head_sha !== sha || run.head_branch !== 'main' || run.event !== 'push'
            || run.path !== '.github/workflows/check.yml' || run.repository.full_name.toLowerCase() !== repository.toLowerCase()) {
            throw new Error('云端任务与本次开发提交不匹配。');
        }
        if (run.status === 'completed') return run;
        if (attempt === 0) console.log(`等待云端验证：${run.html_url}`);
    }
    throw new Error('等待超时。可稍后再次运行 npm run cloud:receive。');
}

function temporaryDirectory() {
    fs.mkdirSync(path.join(root, 'output'), { recursive: true });
    return fs.mkdtempSync(path.join(root, 'output/cloud-receive-'));
}

function needsSignature(run) {
    const name = `signature-required-${run.head_sha}-${run.run_attempt}`;
    const result = gh('api', '--hostname', 'github.com', `repos/${repository}/actions/runs/${run.id}/artifacts?name=${name}`);
    return JSON.parse(result).artifacts.some(item => item.name === name);
}

function signLocalRuntime(sha) {
    if (localMain(root) !== sha) throw new Error('本地版本已变化，停止签名。');
    const stage = temporaryDirectory();
    try {
        const env = { ...process.env, LWB_BUILD_STAGE: stage, LWB_BUILD_CHECK: '0', LWB_CANDIDATE_SIGNATURE: '' };
        for (const script of runtimeGenerators) {
            execFileSync(process.execPath, ['--import', 'tsx', script], { cwd: root, env, stdio: 'inherit' });
        }
        const descriptor = JSON.parse(fs.readFileSync(path.join(stage, 'dist/server/runtime.json'), 'utf8'));
        return attachSignature(root, sha, descriptor);
    } finally {
        fs.rmSync(stage, { recursive: true, force: true });
    }
}

function push(sha) {
    checkOrigin(root);
    if (localMain(root) !== sha) throw new Error('本地版本已变化，停止推送。');
    git('push', 'origin', sha + ':' + mainRef);
}

async function receive() {
    const shouldPush = process.argv[2] === '--push';
    if (process.argv.length !== (shouldPush ? 3 : 2)) throw new Error('请使用 npm run cloud:push 或 npm run cloud:receive。');
    checkOrigin(root);
    let sha = localMain(root);
    if (shouldPush) push(sha);
    let run = await waitForBuild(sha);
    if (shouldPush && run.conclusion === 'failure' && needsSignature(run)) {
        sha = signLocalRuntime(sha);
        push(sha);
        run = await waitForBuild(sha);
    }
    if (run.conclusion !== 'success') throw new Error(`云端验证未通过（${run.conclusion}）：${run.html_url}`);
    const directory = temporaryDirectory();
    try {
        const name = `littlewhitebox-${sha}-${run.run_attempt}`;
        gh('run', 'download', String(run.id), '--repo', `github.com/${repository}`, '--name', name, '--dir', directory);
        const receipt = JSON.parse(fs.readFileSync(path.join(directory, 'delivery.json'), 'utf8'));
        checkOrigin(root);
        git('fetch', '--no-tags', 'origin', mainRef);
        acceptDelivery(root, sha, receipt, git('rev-parse', 'FETCH_HEAD'));
        console.log(`远程 main 和本地已更新到 ${receipt.delivery}，刷新酒馆即可使用。`);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
}

try {
    await receive();
} catch (error) {
    console.error(error.message);
    process.exitCode = 1;
}
