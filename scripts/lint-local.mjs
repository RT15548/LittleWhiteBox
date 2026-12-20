import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import config, { lintProject, lintSources } from '../eslint.config.mjs';
import { gitChanges } from './workspace-files.mjs';

const root = path.resolve(import.meta.dirname, '..');

export function selectLintFiles(scopes) {
    if (!scopes.length) {
        const changed = new Set(gitChanges(root).map(file => path.resolve(root, file)));
        return new Set(lintSources.filter(file => changed.has(file)));
    }
    const selected = new Set();
    for (const scope of scopes) {
        const target = path.resolve(root, scope);
        const matches = lintSources.filter(file => file === target || file.startsWith(target + path.sep));
        if (!matches.length) throw new Error(`此范围没有可检查的源码：${scope}`);
        for (const file of matches) selected.add(file);
    }
    return selected;
}

export function localESLint(selected) {
    return new ESLint({
        cwd: root,
        globInputPaths: false,
        overrideConfigFile: true,
        overrideConfig: [...config, lintProject(selected)],
    });
}

export async function lintFailures(eslint, selected) {
    if (!selected.size) return [];
    const results = await eslint.lintFiles([...selected]);
    return results.filter(result => result.errorCount || result.warningCount);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const args = process.argv.slice(2);
    const scopes = args.filter(arg => arg !== '--list');
    const selected = selectLintFiles(scopes);
    console.log(`ESLint：${scopes.length ? '指定范围' : '未提交改动'}，${selected.size} 个源码文件`);
    if (args.includes('--list')) {
        for (const file of selected) console.log(path.relative(root, file));
    } else if (selected.size) {
        const eslint = localESLint(selected);
        const failures = await lintFailures(eslint, selected);
        if (failures.length) {
            const formatter = await eslint.loadFormatter();
            console.error(formatter.format(failures));
            process.exitCode = 1;
        }
    }
}
