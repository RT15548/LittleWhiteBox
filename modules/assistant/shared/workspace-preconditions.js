import { parseApplyPatch } from '../../agent-core/tools/patch-input.js';
import { parseNumberedQuote } from '../../agent-core/tools/numbered-lines.js';
import { splitSourceLines } from '../../agent-core/runtime/text-preview.js';
import {
    collectSourceDirectoryPaths,
    findLocalFileByPath,
    flattenLocalSourceFiles,
    insertWorkspaceImageFile,
    normalizeLocalSourceFile,
    normalizeLocalSourcePath,
    normalizeLocalSources,
    removeLocalSourcePath,
    upsertLocalSourceDirectory,
    upsertLocalSourceFile,
} from './local-workspace-kernel.js';

export const WORKSPACE_CONFLICT = 'workspace_conflict';

function canonicalPath(path) {
    return normalizeLocalSourcePath(path).replace(/\/+$/, '');
}

// Scopes describe the operation, not a cached whole-workspace version.
export function workspaceMutationScopes(name, args = {}) {
    const scopes = new Map();
    function add(rawPath, scope = 'entry') {
        const path = canonicalPath(rawPath);
        if (path !== 'local' && !path.startsWith('local/')) throw new Error('local_path_required');
        const rank = { parent: 0, entry: 1, tree: 2 };
        if (!scopes.has(path) || rank[scope] > rank[scopes.get(path)]) scopes.set(path, scope);
        const parts = path.split('/');
        for (let i = 1; i < parts.length; i++) {
            const parent = parts.slice(0, i).join('/');
            if (!scopes.has(parent)) scopes.set(parent, 'parent');
        }
    }
    switch (name) {
        case 'Write': add(args.path ?? args.filePath); break;
        case 'BatchWriteFiles':
            if (!Array.isArray(args.files) || !args.files.length) throw new Error('workspace_batch_files_required');
            args.files.forEach(file => add(file.path));
            break;
        case 'CreateDirectory': add(args.path); break;
        case 'Delete': add(args.path, 'tree'); break;
        case 'Move': add(args.fromPath, 'tree'); add(args.toPath, 'tree'); break;
        case 'apply_patch':
            parseApplyPatch(args).operations.forEach(operation => {
                add(operation.path);
                if (operation.moveTo) add(operation.moveTo);
            });
            break;
        default: throw new Error('workspace_mutation_required');
    }
    return Array.from(scopes, ([path, scope]) => ({ path, scope }))
        .sort((a, b) => a.path.localeCompare(b.path));
}

// Repository snapshots and run baselines already contain workspace records.
// A single-path observation needs neither a normalized copy nor a full directory listing.
function snapshotFileSlot(sources, path) {
    for (const source of sources) {
        const index = source.files.findIndex(file => file.path === path);
        if (index >= 0) return { source, index };
    }
}

export function captureWorkspacePath(sources = [], path, scope = 'entry') {
    const slot = snapshotFileSlot(sources, path);
    if (slot) return { kind: 'file', file: normalizeLocalSourceFile(slot.source.files[slot.index]) };
    const prefix = `${path}/`;
    const directory = path === 'local' || sources.some(source => source.rootPath === prefix
        || (path.startsWith(source.rootPath) && (source.directories.includes(path.slice(source.rootPath.length))
            || source.files.some(file => file.path.startsWith(prefix)))));
    if (!directory) return { kind: 'absent' };
    if (scope !== 'tree') return { kind: 'directory' };
    const directories = new Set();
    normalizeLocalSources(sources).forEach(source => {
        const root = canonicalPath(source.rootPath);
        if (root === path || root.startsWith(prefix)) directories.add(root);
        collectSourceDirectoryPaths(source).forEach(relative => {
            const child = canonicalPath(`${source.rootPath}${relative}`);
            if (child === path || child.startsWith(prefix)) directories.add(child);
        });
    });
    return {
        kind: 'directory',
        directories: Array.from(directories).sort(),
        files: flattenLocalSourceFiles(sources).filter(item => item.path.startsWith(prefix))
            .map(normalizeLocalSourceFile).sort((a, b) => a.path.localeCompare(b.path)),
    };
}

export function buildWorkspacePreconditions(name, args, sources, readLines) {
    return workspaceMutationScopes(name, args).map(({ path, scope }) => ({
        path, scope, expected: captureWorkspacePath(sources, path, scope),
        ...((name === 'apply_patch' || name === 'Write') && scope === 'entry' && readLines?.has(path)
            && { rows: [...readLines.get(path).lines], totalLines: readLines.get(path).totalLines }),
    }));
}

// Reading a path establishes its entry and its directory chain. A failed
// lookup below a file reveals nothing about that parent file's contents.
export function workspacePathRead(sources, path) {
    const entries = buildWorkspacePreconditions('Write', { path }, sources);
    return {
        target: entries.find(item => item.scope === 'entry').expected,
        observations: entries.filter(item => item.scope === 'entry' || item.expected.kind !== 'file')
            .map(item => ({ ...item, scope: 'entry' })),
    };
}

export function findWorkspaceConflicts(name, args, preconditions, currentSources) {
    if (!Array.isArray(preconditions)) throw new Error('workspace_preconditions_required');
    return workspaceMutationScopes(name, args).filter(({ path, scope }) => {
        const condition = preconditions.find(item => item.path === path && item.scope === scope);
        if (!condition?.expected) throw new Error('workspace_preconditions_required');
        const current = captureWorkspacePath(currentSources, path, scope);
        // Another operation may create a shared parent for a different file.
        if (scope === 'parent' && condition.expected.kind === 'absent' && current.kind === 'directory') return false;
        if (condition.rows?.length && current.kind === 'file' && current.file.kind !== 'image') {
            const lines = splitSourceLines(current.file.content);
            if (condition.rows.some(([n, text]) => lines[n - 1] !== text)) return true;
            // Paginating the entire file supplies the same text as a single full Read.
            if (name === 'Write' && lines.length === condition.totalLines && condition.rows.length === lines.length) return false;
        }
        return JSON.stringify(condition.expected) !== JSON.stringify(current);
    }).map(item => item.path);
}

// A plain quote may move with an unchanged prefix or suffix. An identical string
// elsewhere in the changed middle is not evidence of where the original edit belongs.
export function verifiedPatchPaths(args, conflicts, preconditions, sources) {
    const operations = parseApplyPatch(args).operations;
    const unique = (text, part) => text.includes(part) && text.indexOf(part) === text.lastIndexOf(part);
    return conflicts.filter(path => {
        const touched = operations.filter(op => canonicalPath(op.path) === path || (op.moveTo && canonicalPath(op.moveTo) === path));
        const [op] = touched;
        if (touched.length !== 1 || op.type !== 'update' || op.moveTo) return false;
        const condition = preconditions.find(p => p.path === path && p.scope === 'entry');
        const before = condition?.expected.file;
        const now = findLocalFileByPath(sources, path)?.file;
        if (!now || before?.kind === 'image' || now.kind === 'image') return false;
        const seen = new Map(condition.rows);
        const lines = splitSourceLines(now.content), oldLines = before ? splitSourceLines(before.content) : [];
        const current = lines.join('\n'), previous = oldLines.join('\n');
        const sameRow = n => n >= 1 && n <= lines.length && lines[n - 1] === (seen.has(n) ? seen.get(n) : oldLines[n - 1]);
        let prefix = 0, suffix = 0;
        while (prefix < oldLines.length && oldLines[prefix] === lines[prefix]) prefix++;
        while (suffix < Math.min(oldLines.length, lines.length) - prefix && oldLines.at(-1 - suffix) === lines.at(-1 - suffix)) suffix++;
        return op.edits.every(({ oldString, startLine, endLine, insertAtLine }) => {
            if (insertAtLine !== undefined) {
                return insertAtLine <= lines.length + 1 && (insertAtLine === 1 || sameRow(insertAtLine - 1))
                    && (insertAtLine <= lines.length ? sameRow(insertAtLine) : lines.length === oldLines.length);
            }
            if (typeof oldString !== 'string') {
                if (startLine > endLine || endLine > lines.length) return false;
                for (let n = startLine; n <= endLine; n++) if (!sameRow(n)) return false;
                return true;
            }
            const literal = splitSourceLines(oldString).join('\n'), quote = parseNumberedQuote(literal);
            if (quote) return quote.content.every((line, i) => lines[quote.first - 1 + i] === line);
            if (!unique(current, literal)) return false;
            const at = current.indexOf(literal);
            const first = current.slice(0, at).split('\n').length, last = first + literal.split('\n').length - 1;
            // Seeing the same literal under a different item must not retarget an
            // already queued edit. A newly read numbered quote can name that item.
            if (!previous.includes(literal) && lines.slice(first - 1, last).every((line, i) => seen.get(first + i) === line)) return true;
            return unique(previous, literal) && (last <= prefix || first > lines.length - suffix);
        });
    });
}

// An explicit editor retry may follow a committed write whose receipt was lost.
// Accept only that exact normalized post-write file; keep all parent guards.
export function reconcileEditorWriteRetry(path, content, preconditions, currentSources) {
    const target = canonicalPath(path);
    const before = applyWorkspaceObservations([], preconditions);
    const current = captureWorkspacePath(currentSources, target);
    if (current.file?.kind === 'image' || findLocalFileByPath(before, target)?.file.kind === 'image') return preconditions;
    const after = upsertLocalSourceFile(before, target, content).nextSources;
    if (JSON.stringify(current) !== JSON.stringify(captureWorkspacePath(after, target))) return preconditions;
    return preconditions.map(item => item.path === target && item.scope === 'entry'
        ? { ...item, expected: current } : item);
}

// Index the private, normalized run snapshot once per batch. A save can
// replace a known file or rename it in its own directory; it creates no folders.
function indexSaveReceipts(sources) {
    const slots = new Map(), directories = new Set();
    for (const { rootPath, directories: relativeDirs, files } of sources) {
        directories.add(canonicalPath(rootPath));
        for (const relative of relativeDirs) directories.add(rootPath + relative);
        files.forEach((file, index) => slots.set(file.path, { files, index }));
    }
    return (submitted, file) => {
        const slot = slots.get(submitted.path);
        if (!slot || slot.files[slot.index].content !== submitted.content) return;
        if (file.path !== submitted.path) {
            if (slots.has(file.path) || directories.has(file.path)) return;
            slots.delete(submitted.path);
            slots.set(file.path, slot);
        }
        slot.files[slot.index] = file;
    };
}

// Change only paths actually read/committed, not unrelated files in a run's view.
export function observeRunWorkspace(run, observations) {
    if (!run || !observations.length) return;
    run.workspaceReadLines ??= new Map();
    run.workspaceBaseline = applyWorkspaceObservations(run.workspaceBaseline, observations, run.workspaceReadLines);
}

export function applyWorkspaceObservations(sources = [], observations = [], readLines) {
    let next = sources;
    let applySave;
    let structureChanged = false;
    for (const { path, scope, expected, submitted, rows, startLine, endLine, totalLines } of observations) {
        if (scope === 'parent') continue;
        if (scope === 'lines') {
            if (readLines) {
                const seen = readLines.get(path)?.lines ?? new Map();
                for (const n of seen.keys()) if (n > totalLines || (n >= startLine && n <= endLine)) seen.delete(n);
                for (const [n, text] of rows) seen.set(n, text);
                readLines.set(path, { lines: seen, totalLines });
            }
            continue;
        }
        readLines?.delete(path);
        if (scope === 'tree' && readLines) for (const key of readLines.keys()) if (key.startsWith(path + '/')) readLines.delete(key);
        if (submitted) {
            if (!applySave) {
                next = normalizeLocalSources(next);
                applySave = indexSaveReceipts(next);
            }
            applySave(submitted, expected.file);
            continue;
        }
        applySave = undefined;
        if (expected.kind === 'file') {
            const slot = snapshotFileSlot(next, path);
            if (slot) {
                const previous = slot.source.files[slot.index], file = expected.file;
                if (Object.keys(previous).length !== Object.keys(file).length
                    || Object.keys(file).some(key => previous[key] !== file[key])) {
                    const files = slot.source.files.slice();
                    files[slot.index] = file;
                    next = next.map(source => source === slot.source ? { ...source, files } : source);
                }
                continue;
            }
        }
        const existing = captureWorkspacePath(next, path);
        if (existing.kind === expected.kind && (expected.kind === 'absent' || scope !== 'tree')) continue;
        structureChanged = true;
        if (scope === 'tree' || expected.kind !== 'directory' || existing.kind === 'file') {
            if (existing.kind !== 'absent') next = removeLocalSourcePath(next, path).nextSources;
        }
        if (expected.kind === 'directory') {
            if (path !== 'local') next = upsertLocalSourceDirectory(next, `${path}/`).nextSources;
            for (const directory of expected.directories || []) {
                if (directory !== 'local') next = upsertLocalSourceDirectory(next, `${directory}/`).nextSources;
            }
        }
        const files = expected.kind === 'file' ? [expected.file] : expected.files || [];
        for (const file of files) {
            if (file.kind === 'image') {
                next = insertWorkspaceImageFile(next, file.path, file).nextSources;
            } else {
                next = upsertLocalSourceFile(next, file.path, file.content, { originalContent: file.originalContent }).nextSources;
            }
            next = next.map(source => ({ ...source, files: source.files.map(item => item.path === file.path ? file : item) }));
        }
    }
    return structureChanged ? normalizeLocalSources(next) : next;
}
