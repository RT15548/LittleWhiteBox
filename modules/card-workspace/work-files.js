import { checkDocument, checksDirectory, designDocument, workDocument } from './design.js';
import { CHECKS_DIR, DESIGN_FILE, WORK_FILE, isCheckPath, isWorkPath } from './project-paths.js';
import { COPY } from './copy.js';
import { equalText } from './comparison.js';

class InvalidCheckIndex extends Error {
    constructor(cause) {
        super(COPY.invalidWork, { cause });
    }
}

async function readDirectory(avatar, signal) {
    const text = await checksDirectory.read(avatar, signal);
    if (text === null) return { paths: [] };
    let data;
    try { data = JSON.parse(text); }
    catch (cause) { throw new InvalidCheckIndex(cause); }
    if (data?.format === 2 && Array.isArray(data.paths) && data.paths.every(isCheckPath)) {
        return { paths: data.paths };
    }
    // Pre-release format 1 stored work.md and all checks together. Project it
    // on read; retire it only on the first successful split, never on preview.
    if (data?.format === 1 && data.files && typeof data.files === 'object' && !Array.isArray(data.files)
        && Object.entries(data.files).every(([name, value]) => isWorkPath(name) && typeof value === 'string')) {
        return { paths: Object.keys(data.files).filter(isCheckPath), legacy: new Map(Object.entries(data.files)) };
    }
    throw new InvalidCheckIndex();
}

const saveDirectory = (avatar, paths, signal) => checksDirectory.save(avatar,
    paths.length ? JSON.stringify({ format: 2, paths: paths.sort() }) : '', signal);

const documentFor = path => path === WORK_FILE ? workDocument : checkDocument(path);

async function splitLegacy(avatar, directory, signal) {
    for (const path of directory.paths) {
        const document = checkDocument(path);
        const content = directory.legacy.get(path);
        const prior = await document.read(avatar, signal);
        if (prior !== null && prior !== content) throw new Error(COPY.designDraftConflict);
        if (prior === null) await document.save(avatar, content, signal);
    }
    // The standalone note is authoritative once written, even if publishing
    // the directory failed and the author edited the note before retrying.
    if (directory.legacy.has(WORK_FILE) && await workDocument.read(avatar, signal) === null) {
        await workDocument.save(avatar, directory.legacy.get(WORK_FILE), signal);
    }
    await saveDirectory(avatar, directory.paths, signal);
}

// Keep an unreadable index and its children together under the original
// avatar. The host cannot enumerate unlisted files. Retry just this group.
export async function accountDocuments(avatar, checksOnly, blocked) {
    const owned = checksOnly ? [] : [designDocument, workDocument];
    if (blocked) return { owned, pending: blocked };
    try {
        const { paths } = await readDirectory(avatar);
        return { owned: [...owned, ...paths.map(checkDocument), checksDirectory] };
    } catch (error) {
        if (!(error instanceof InvalidCheckIndex)) throw error;
        return { owned, pending: error };
    }
}

export async function readWorkFile(avatar, relative, signal) {
    if (relative === WORK_FILE) {
        const notes = await workDocument.read(avatar, signal);
        if (notes !== null) return notes;
        return (await readDirectory(avatar, signal)).legacy?.get(relative) ?? '';
    }
    const { legacy } = await readDirectory(avatar, signal);
    return legacy ? legacy.get(relative) ?? null : checkDocument(relative).read(avatar, signal);
}

// The directory changes only for membership changes. An existing topic save
// does not rewrite it or any other topic. Remove a name only after deletion.
async function setListed(avatar, relative, listed, signal) {
    const { paths } = await readDirectory(avatar, signal);
    if (paths.includes(relative) === listed) return;
    await saveDirectory(avatar, listed ? [...paths, relative] : paths.filter(path => path !== relative), signal);
}

async function readBeforeWrite({ avatar, relative }, document, content, signal) {
    const standalone = relative === WORK_FILE ? await document.read(avatar, signal) : null;
    if (standalone !== null && content) return standalone;
    // Only creation and clearing need to check for an embedded legacy note.
    // Clearing must retire that copy too, or it would reappear on reopen.
    let directory;
    try { directory = await readDirectory(avatar, signal); }
    catch (error) {
        if (relative !== WORK_FILE || !(error instanceof InvalidCheckIndex)) throw error;
        return standalone;
    }
    if (directory.legacy) await splitLegacy(avatar, directory, signal);
    else if (relative === WORK_FILE) return standalone;
    return document.read(avatar, signal);
}

export async function saveWorkFile(target, file, signal, needsWrite) {
    const { avatar, relative } = target;
    const document = documentFor(relative);
    const content = file.content.trim() ? file.content : '';
    const before = await readBeforeWrite(target, document, content, signal);
    const previous = isCheckPath(relative) && isCheckPath(file.originalRelativePath) ? file.originalRelativePath : null;
    if (previous) {
        const source = await checkDocument(previous).read(avatar, signal);
        if ((before !== null && !equalText(before, content)) ||
            (source === null ? !equalText(before ?? '', content) : !equalText(source, file.originalContent))) {
            throw new Error(COPY.checkMoveConflict);
        }
    } else if (!needsWrite({ ...file, content }, before ?? '', false, file.originalContent ?? '')) {
        if (isCheckPath(relative)) await setListed(avatar, relative, !!content, signal);
        return { content: before ?? '', unchanged: true };
    }
    if (isCheckPath(relative) && content) await setListed(avatar, relative, true, signal);
    if (!equalText(before ?? '', content)) await document.save(avatar, content, signal);
    if (!equalText(await document.read(avatar, signal) ?? '', content)) throw new Error(COPY.unconfirmed);
    if (isCheckPath(relative) && !content) await setListed(avatar, relative, false, signal);
    if (previous) {
        const source = checkDocument(previous), current = await source.read(avatar, signal);
        if (current !== null && !equalText(current, file.originalContent)) throw new Error(COPY.checkMoveConflict);
        if (current !== null) await source.save(avatar, '', signal);
        await setListed(avatar, previous, false, signal);
    }
    return { content };
}

// A failed read is not evidence of deletion. Mark precisely the paths that
// must be left alone on both ordinary open and confirmed reload.
export async function readProjectNotes(avatar, root, signal, pendingChecks) {
    const unavailable = [], warnings = [], work = new Map();
    async function load(relative, read) {
        try { return await read(); }
        catch (error) {
            signal?.throwIfAborted();
            if (error?.name === 'AbortError') throw error;
            const path = root + relative;
            unavailable.push(path);
            const name = COPY.fields[relative] || (relative === CHECKS_DIR + '/' ? COPY.folders[CHECKS_DIR] : relative);
            warnings.push({ path, message: COPY.notesUnavailable(name) });
        }
    }
    const [design, notes, directory] = await Promise.all([
        load(DESIGN_FILE, () => designDocument.read(avatar, signal)),
        load(WORK_FILE, () => workDocument.read(avatar, signal)),
        load(CHECKS_DIR + '/', () => {
            if (pendingChecks) throw pendingChecks;
            return readDirectory(avatar, signal);
        }),
    ]);
    if (!directory && notes === null) {
        // The unreadable file may still contain the pre-split work.md.
        unavailable.push(root + WORK_FILE);
    }
    const currentNote = notes ?? directory?.legacy?.get(WORK_FILE);
    if (currentNote != null) work.set(WORK_FILE, currentNote);
    if (directory?.legacy) {
        for (const path of directory.paths) work.set(path, directory.legacy.get(path));
    } else {
        const paths = directory?.paths ?? [];
        const contents = await Promise.all(paths.map(path => load(path, () => checkDocument(path).read(avatar, signal))));
        paths.forEach((path, index) => { if (contents[index] != null) work.set(path, contents[index]); });
    }
    signal?.throwIfAborted();
    return { design, work, warnings, unavailable };
}
