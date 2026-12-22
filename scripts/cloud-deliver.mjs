import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { checkOrigin, commitOutputs, mainRef } from './build/cloud-main.mjs';

const root = process.cwd();
const { GITHUB_EVENT_NAME, GITHUB_REPOSITORY, GITHUB_REF, GITHUB_SHA: source } = process.env;
if (GITHUB_EVENT_NAME !== 'push' || process.env.LWB_BUILD !== 'true' || !GITHUB_REPOSITORY || GITHUB_REF !== mainRef) {
    throw new Error('只允许启用构建的 main 推送任务回填产物。');
}
checkOrigin(root, GITHUB_REPOSITORY);
const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'inherit' });
git('config', '--local', 'user.name', 'github-actions[bot]');
git('config', '--local', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
const delivery = commitOutputs(root, source);
git('push', 'origin', delivery + ':' + mainRef);
writeFileSync('output/cloud-package/delivery.json', JSON.stringify({ source, delivery }));
