import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import ignore from 'ignore';

export function gitChanges(root) {
    const read = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean);
    // --no-renames retains both sides of moves; deleted source still selects its owner.
    return [...new Set([
        ...read(['diff', '--name-only', '--no-renames', '-z']),
        ...read(['diff', '--cached', '--name-only', '--no-renames', '-z']),
        ...read(['ls-files', '--others', '--exclude-standard', '-z']),
    ])];
}

export function collectWorkspaceFiles(root, extensions, ignoredDirectories = new Set()) {
    const matcher = ignore().add('.git/').add(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'));
    const files = [];

    function walk(directory) {
        for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
            const fullPath = path.join(directory, entry.name);
            const relativePath = path.relative(root, fullPath).split(path.sep).join('/');
            if (matcher.ignores(entry.isDirectory() ? `${relativePath}/` : relativePath)) continue;
            if (entry.isDirectory()) {
                if (!ignoredDirectories.has(entry.name)) walk(fullPath);
            } else if (entry.isFile() && extensions.has(path.extname(entry.name))) {
                files.push(fullPath);
            }
        }
    }

    walk(root);
    return files;
}

// The source boundary is shared by lint, tests, type checking and page discovery.
export function collectSourceFiles(root, extensions) {
    const matcher = ignore().add(fs.readFileSync(path.join(root, '.sourceignore'), 'utf8'));
    return collectWorkspaceFiles(root, extensions)
        .filter(file => !matcher.ignores(path.relative(root, file).split(path.sep).join('/')))
        .sort();
}
