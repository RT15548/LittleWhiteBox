import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { outputFiles } from './artifacts.mjs';
import { publishBuild } from './publish.mjs';
import { generated } from './targets.mjs';

const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

export function cleanRevision(root) {
    const sha = git(root, 'rev-parse', 'HEAD');
    if (git(root, 'status', '--porcelain', '--untracked-files=all')) {
        throw new Error('本地还有未提交的改动，已停止接收。请保留改动，按当前源码重新确认要验证的版本。');
    }
    return sha;
}

function inventory(stage, files) {
    return files.map(file => [file, createHash('sha256').update(fs.readFileSync(path.join(stage, file))).digest('hex')]);
}

export function exportCandidate(root, stage, files) {
    const destination = path.join(root, 'output/cloud-package');
    const receipt = { sha: git(root, 'rev-parse', 'HEAD'), files: inventory(stage, files) };
    fs.mkdirSync(destination);
    fs.writeFileSync(path.join(destination, 'receipt.json'), JSON.stringify(receipt));
    fs.renameSync(stage, path.join(destination, 'files'));
}

// Both CI and the local receiver install the same complete set. Never use
// downloaded path strings as installation targets.
export function installCandidate(root, directory, sha) {
    const stage = path.join(directory, 'files');
    const receipt = JSON.parse(fs.readFileSync(path.join(directory, 'receipt.json'), 'utf8'));
    if (receipt.sha !== sha) throw new Error('云端产物与请求的提交不一致。');
    if (!fs.lstatSync(stage).isDirectory()) throw new Error('缺少产物目录。');
    const files = outputFiles(stage);
    if (JSON.stringify(receipt.files) !== JSON.stringify(inventory(stage, files))) {
        throw new Error('下载的产物不完整或内容发生变化。');
    }
    for (const relative of Object.values(generated)) {
        let parent = root;
        for (const part of relative.split('/').slice(0, -1)) {
            parent = path.join(parent, part);
            if (fs.lstatSync(parent, { throwIfNoEntry: false })?.isSymbolicLink()) {
                throw new Error(`产物安装目录是链接：${parent}`);
            }
        }
    }
    const recovery = path.join(directory, 'previous');
    if (cleanRevision(root) !== sha) throw new Error('本地版本已变化，原有产物保持不变。');
    publishBuild(root, stage, recovery);
    return recovery;
}
