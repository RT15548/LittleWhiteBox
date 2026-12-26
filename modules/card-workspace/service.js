import { currentCard, linkedBooks, readCharacter, readBook, readTarget, refreshVariableFiles, saveFile, saveCardBatch } from './host.js';
import { readFiles, storeFiles, observePaths, observeCardReload, storeItemReceipt } from './workspace.js';
import { cardFiles, locateFile, rootFor, projectNotes } from './files.js';
import { isCheckPath, isPrivateFile } from './project-paths.js';
import { readProjectNotes } from './work-files.js';
import { COPY } from './copy.js';
import { ITEM_KINDS, resolveItemTarget, parseItemDocument } from './item-document.js';
import { cardFileDirectory } from './display.js';
import { cardLifecycle } from './lifecycle.js';
import { CardSaveConflict, equalText } from './comparison.js';
import { resumeVariableFiles, variableFileGroup, variableGroupChanged } from '../variables/state3/definition/card-files.js';
import { CARD_EXTENSION } from '../variables/state3/definition/format.js';
import { flattenLocalSourceFiles, isLocalSourceFileModified, normalizeLocalSourceFile } from '../assistant/shared/local-workspace-kernel.js';
import { workspaceRepository } from '../assistant/shared/workspace-repository.js';
import { createCardAssetActions } from './asset-actions.js';
import { CARD_SAVE_RECOVERY, SET_CARD_AVATAR_ACTION } from './assistant-contract.js';
import { setCardAvatar } from './avatar.js';

function openResult(selected, root, files, reused, warnings = []) {
    const directory = cardFileDirectory(files, { onAssetIssue: issue => warnings.push({ path: issue.taskPath, message: issue.error }) });
    return { root, avatar: selected.avatar, name: selected.name, files: directory, reused, ...(warnings.length ? { warnings } : {}) };
}

export async function handleAssistantCardAssets(args, options = {}) {
    const { avatar } = currentCard();
    const run = createCardAssetActions({ repository: workspaceRepository, readCharacter });
    return cardLifecycle.run([avatar], () => {
        if (currentCard().avatar !== avatar) throw new Error(COPY.changedCard);
        return run(args, avatar, options);
    });
}

export async function runCardFiles(args, options = {}) {
    if (args.action === SET_CARD_AVATAR_ACTION) {
        const { avatar, sourcePath } = args;
        if (typeof avatar !== 'string' || !avatar) throw new Error(COPY.avatarTarget);
        return cardLifecycle.run([avatar], () => setCardAvatar(avatar, sourcePath, options.signal));
    }
    if (args.action === 'open') {
        const selected = currentCard();
        return cardLifecycle.run([selected.avatar], pending => openFiles(selected, options.signal, pending.get(selected.avatar)));
    }
    if (!['save', 'refresh'].includes(args.action)) throw new Error(COPY.unsupported);
    const paths = selectedPaths(args.paths), avatars = paths.map(path => locateFile(path)?.avatar).filter(Boolean);
    return cardLifecycle.run(avatars, pending => args.action === 'save'
        ? saveFiles(paths, options, pending, args.overwritePaths) : refreshFiles(paths, options.signal, pending));
}

async function openFiles(selected, signal, pendingChecks) {
    const avatar = selected.avatar, root = rootFor(avatar);
    const { observed, deleted } = await observeCardReload(root);
    const present = observed.find(item => item.scope === 'tree').expected.files ?? [];
    if (present.length || deleted.length) {
        return reuseFiles(selected, root, signal, observed, present, deleted, pendingChecks);
    }
    const { name, files, warnings } = await readCardWorkspaceFiles(avatar, signal, pendingChecks);
    await storeOpenedFiles(files, { observed, scopeRoot: root, signal });
    return openResult({ avatar, name: name ?? selected.name }, root, files, false, warnings);
}

const available = (path, unavailable) => !unavailable.some(key => key.endsWith('/') ? path.startsWith(key) : path === key);

async function readCardWorkspaceFiles(avatar, signal, pendingChecks) {
    const card = await readCharacter(avatar, signal), books = [], bookNames = linkedBooks(card);
    for (const name of bookNames) {
        const book = await readBook(name, signal);
        if (book) books.push([name, book]);
    }
    const { design, work, warnings, unavailable } = await readProjectNotes(avatar, rootFor(avatar), signal, pendingChecks);
    const files = cardFiles(avatar, card.data, books, design, work).filter(file => available(file.path, unavailable));
    return { name: card.data.name, bookNames, files, warnings, unavailable };
}

// A button reload previews one exact replacement. The ordinary tool open still
// reuses workspace drafts. The preview never writes to the card or workspace.
export async function prepareCardReload(signal) {
    const selected = currentCard(), root = rootFor(selected.avatar);
    return cardLifecycle.run([selected.avatar], async pending => {
        const { observed, deleted } = await observeCardReload(root);
        const tree = observed.find(item => item.scope === 'tree').expected;
        const present = tree.files ?? [];
        const { name, files, bookNames, warnings, unavailable } = await readCardWorkspaceFiles(selected.avatar, signal, pending.get(selected.avatar));
        signal?.throwIfAborted();
        const incoming = new Map(files.map(file => [file.path, file]));
        const managed = present.filter(file => file.kind !== 'image' && locateFile(file.path) && available(file.path, unavailable));
        const replacedDrafts = managed.filter(file => (file.originalContent === null || isLocalSourceFileModified(file))
            && incoming.get(file.path)?.content !== file.content);
        const presentPaths = new Set(present.map(file => file.path));
        const deletedPaths = new Set(deleted);
        // A matching saved bundle also proves membership for variable files
        // deleted before individual removals were recorded.
        const definition = files.find(file => file.originalGroupHash);
        const sameBundle = definition && present.some(file => file.path === definition.path && file.originalGroupHash === definition.originalGroupHash);
        const restored = files.filter(file => !presentPaths.has(file.path) && (deletedPaths.has(file.path)
            || (sameBundle && locateFile(file.path)?.kind === 'variables')));
        const booksRoot = root + 'world_book/';
        const linked = new Set(bookNames.map(book => booksRoot + encodeURIComponent(book)));
        const obsoleteBooks = (tree.directories || []).filter(path => path.startsWith(booksRoot)
            && !path.slice(booksRoot.length).includes('/') && !linked.has(path));
        const removePaths = [...managed.map(file => file.path), ...deleted].filter(path => !incoming.has(path) && available(path, unavailable));
        return { selected: { avatar: selected.avatar, name: name ?? selected.name }, root, observed, files, warnings, removePaths,
            obsoleteBooks, loaded: present.length > 0 || deleted.length > 0, drafts: cardFileDirectory([...replacedDrafts, ...restored]) };
    });
}

export async function applyCardReload(plan, signal) {
    const { selected, root, observed, files, removePaths, obsoleteBooks, warnings } = plan;
    return cardLifecycle.run([selected.avatar], async () => {
        if (currentCard().avatar !== selected.avatar) throw new Error(COPY.changedCard);
        const localSources = await storeOpenedFiles(files, { observed, scopeRoot: root, removePaths, obsoleteBooks, partial: true, signal });
        const present = flattenLocalSourceFiles(localSources).filter(file => file.path.startsWith(root));
        return openResult(selected, root, present, false, warnings);
    });
}

async function storeOpenedFiles(files, options) {
    try { return await storeFiles(files, options); } catch (error) {
        if (error.message === 'workspace_conflict') throw new Error(COPY.designWorkspaceChanged);
        throw error;
    }
}

// Read rules and account files against the same observed workspace, then
// publish the clean changes in one transaction. Other card drafts stay put.
async function reuseFiles(selected, root, signal, observed, existing, deleted, pendingChecks) {
    const [card, { design, work, warnings, unavailable }] = await Promise.all([
        readCharacter(selected.avatar, signal), readProjectNotes(selected.avatar, root, signal, pendingChecks),
    ]);
    const { updates, removePaths, conflict } = resumeVariableFiles(root, existing, deleted, card.data.extensions?.[CARD_EXTENSION]);
    if (conflict) warnings.push({ path: conflict, message: COPY.rulesDraftConflict });
    const incoming = new Map(projectNotes(root, design, work).map(file => [file.path, file.content]));
    const local = new Map(existing.filter(file => isPrivateFile(locateFile(file.path))).map(file => [file.path, file]));
    for (const path of new Set([...incoming.keys(), ...local.keys()])) {
        if (!available(path, unavailable)) continue;
        const file = local.get(path), content = incoming.get(path) ?? '';
        if (file?.originalRelativePath) {
            const original = root + file.originalRelativePath;
            if (incoming.has(path) || (available(original, unavailable) && !equalText(incoming.get(original), file.originalContent))) {
                warnings.push({ path, message: COPY.checkMoveConflict });
            }
        } else if (file && !equalText(file.content, file.originalContent) && !equalText(file.content, content)) {
            if (!equalText(content, file.originalContent ?? '')) warnings.push({ path, message: COPY.designDraftConflict });
        } else if (!incoming.has(path)) {
            removePaths.push(path);
        } else if (!deleted.includes(path) && (!file || file.originalContent !== content)) {
            updates.push({ path, content });
        }
    }
    if (updates.length || removePaths.length) await storeOpenedFiles(updates, {
        observed, scopeRoot: root, removePaths, partial: true, signal,
    });
    const present = (await readFiles()).filter(file => file.path.startsWith(root));
    return openResult(selected, root, present, true, warnings);
}

function selectedPaths(paths) {
    if (!Array.isArray(paths) || !paths.length) throw new Error(COPY.noFiles);
    return [...new Set(paths)];
}

function assertAvailable(target, pending) {
    if (isCheckPath(target.relative) && pending.has(target.avatar)) throw pending.get(target.avatar);
}

async function refreshFiles(paths, signal, pending) {
    const requested = selectedPaths(paths), observed = await observePaths(requested), files = [], roots = new Set();
    const current = await readFiles();
    for (const path of requested) {
        let target = locateFile(path);
        if (!target) throw new Error(COPY.unsupported);
        assertAvailable(target, pending);
        const file = current.find(item => item.path === path);
        if (ITEM_KINDS[target.kind]) {
            if (!file) throw new Error(COPY.missing);
            target = { ...target, id: parseItemDocument(target.kind, file.originalContent ?? file.content).id };
        } else if (file?.originalRelativePath) {
            // Refresh the saved text, keeping the new workspace name pending.
            target = { ...target, relative: file.originalRelativePath };
        }
        if (target.kind === 'variables') {
            if (roots.has(target.root)) continue;
            roots.add(target.root);
            await refreshVariableFiles(target, signal);
            continue;
        }
        const content = await readTarget(target, signal);
        if (content === null) throw new Error(`${isCheckPath(target.relative) ? COPY.checkOriginalMissing : COPY.missing}: ${path}`);
        files.push({ path, content });
    }
    if (files.length) await storeFiles(files, { observed });
    return { paths: requested, refreshed: true };
}

function assertUniqueItem(target, files) {
    if (!ITEM_KINDS[target.kind]) return;
    const peers = files.filter(file => {
        const candidate = locateFile(file.path);
        if (candidate?.root !== target.root || candidate.kind !== target.kind || candidate.book !== target.book) return false;
        try { return parseItemDocument(target.kind, file.originalContent ?? file.content).id === target.id; } catch { return false; }
    });
    if (peers.length > 1) throw new Error(COPY.duplicateIdentity);
}

async function saveFiles(paths, { signal, onWorkspaceObserved }, pending, overwritePaths = []) {
    if (!Array.isArray(overwritePaths) || overwritePaths.some(path => !paths.includes(path))) throw new Error(COPY.overwriteSelection);
    const overwrite = new Set(overwritePaths);
    const files = await readFiles(), groups = new Map(), results = [];
    const observations = [];
    const recordSave = onWorkspaceObserved && ((submitted, stored) => observations.push({
        path: stored.path, scope: 'entry', expected: { kind: 'file', file: normalizeLocalSourceFile(stored) },
        submitted: { path: submitted.path, content: submitted.content },
    }));
    for (const path of selectedPaths(paths)) {
        const file = files.find(item => item.path === path);
        let target = locateFile(path);
        if (!file || !target) { results.push({ path, saved: false, error: !file ? COPY.missing : COPY.unsupported }); continue; }
        try {
            target = resolveItemTarget(target, file);
            assertAvailable(target, pending);
            assertUniqueItem(target, files);
        } catch (error) {
            results.push({ path, saved: false, error: error.message }); continue;
        }
        if (target.kind === 'variables') {
            const key = `${target.root}variables`;
            if (!groups.has(key)) groups.set(key, variableFileGroup(target.root, files, locateFile));
            continue;
        }
        const key = ['card', 'field', 'greeting', 'regex', 'tasks'].includes(target.kind) ? `${target.root}#card-batch` : path;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ target, file, overwrite: overwrite.has(path) });
    }
    const fail = (entries, error) => {
        results.push(...entries.map(item => ({ path: item.file.path, saved: false, error: error.message,
            ...(error.unconfirmed ? { unconfirmed: true } : {}),
            ...(error instanceof CardSaveConflict ? { conflict: error.reason } : {}) })));
    };
    async function record(entries, result) {
        const [first] = entries;
        try {
            if (ITEM_KINDS[first.target.kind]) {
                const receipt = await storeItemReceipt(first.file, result.content, first.target.kind, recordSave);
                results.push({ ...receipt, saved: true, unchanged: result.unchanged === true,
                    ...(result.missingActivationConfig ? { missingActivationConfig: true } : {}) });
                return;
            }
            const receipts = entries.map((item, index) => ({ path: item.file.path, content: result.contents?.[index] ?? result.content,
                ...(item.file.originalRelativePath ? { fromPath: item.target.root + item.file.originalRelativePath } : {}),
                ...(result.originalGroupHash && item.target.settings ? { originalGroupHash: result.originalGroupHash } : {}) }));
            const latest = flattenLocalSourceFiles(await storeFiles(receipts, { baselineOnly: true,
                ...(first.target.kind === 'variables' ? { savedGroupScope: first.target.root + 'variables/' } : {}) }));
            const groupChanged = first.target.kind === 'variables' && variableGroupChanged(first.target.root, entries, latest);
            receipts.forEach((item, index) => {
                const submitted = entries[index].file, stored = latest.find(file => file.path === item.path);
                const sameDraft = stored?.content === submitted.content;
                if (sameDraft) recordSave?.(submitted, stored);
                results.push({ path: item.path, ...(item.fromPath ? { fromPath: item.fromPath } : {}), saved: true, unchanged: result.unchanged === true,
                    ...(result.missingActivationConfig ? { missingActivationConfig: true } : {}),
                    hasUnsavedEdits: groupChanged || !sameDraft });
            });
        } catch (error) { fail(entries, error); }
    }
    for (const entries of groups.values()) {
        try {
            signal?.throwIfAborted();
            const [first, ...companions] = entries;
            if (first.target.kind === 'variables' && entries.some(item => overwrite.has(item.file.path))) throw new Error(COPY.overwriteVariableFile);
            if (companions.length && first.target.kind !== 'variables') {
                const { outcomes } = await saveCardBatch(entries, signal);
                for (const outcome of outcomes) {
                    if (outcome.error) fail([outcome], outcome.error);
                    else await record([outcome], outcome);
                }
            } else {
                const result = await saveFile(first.target, first.file, signal, companions, first.overwrite);
                await record(entries, result);
            }
        } catch (error) { fail(entries, error); }
    }
    if (observations.length) onWorkspaceObserved(observations);
    return { ok: results.every(item => item.saved), results,
        ...(results.some(item => item.conflict) ? { note: CARD_SAVE_RECOVERY } : {}) };
}
