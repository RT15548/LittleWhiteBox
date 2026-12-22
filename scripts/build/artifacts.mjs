import fs from 'node:fs';
import path from 'node:path';
import { generated } from './targets.mjs';

export function buildFiles(directory) {
    return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
        const file = path.join(directory, entry.name);
        if (entry.isDirectory()) return buildFiles(file);
        if (!entry.isFile()) throw new Error(`Unsupported build entry: ${file}`);
        return [file];
    });
}

export function outputFiles(stage) {
    const files = buildFiles(stage).map(file => path.relative(stage, file).split(path.sep).join('/')).sort();
    const outside = files.filter(file => !file.startsWith('dist/'));
    const expected = Object.values(generated).sort();
    if (JSON.stringify(outside) !== JSON.stringify(expected)) {
        throw new Error(`Unexpected generated files: ${outside.filter(file => !expected.includes(file))}; missing: ${expected.filter(file => !outside.includes(file))}`);
    }
    for (const file of ['dist/manifest.json', 'dist/host/plugin.js', 'dist/server/runtime.json']) {
        if (!files.includes(file)) throw new Error(`Missing build output: ${file}`);
    }
    return files;
}

export function compareBuild(root, stage) {
    for (const source of buildFiles(stage)) {
        const relative = path.relative(stage, source), installed = path.join(root, relative);
        if (!fs.existsSync(installed) || !fs.readFileSync(source).equals(fs.readFileSync(installed))) {
            throw Object.assign(new Error(`Stale build output: ${relative}`), { code: 'BUILD_ARTIFACT_STALE' });
        }
    }
    const expected = new Set(buildFiles(path.join(stage, 'dist')).map(file => path.relative(path.join(stage, 'dist'), file)));
    for (const file of buildFiles(path.join(root, 'dist'))) {
        if (!expected.has(path.relative(path.join(root, 'dist'), file))) {
            throw Object.assign(new Error(`Obsolete build output: ${file}`), { code: 'BUILD_ARTIFACT_OBSOLETE' });
        }
    }
}
