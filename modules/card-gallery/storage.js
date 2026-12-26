import { createIdentifier } from '../../shared/common/identifier.js';
import { CONFLICT, fingerprint, FORMATS, GalleryImageError, INVALID, same, uuid, totalBytes, validateBook, verifyBytes } from './model.js';
import { decodeCover, encodeCover } from './cover.js';
import { folder, INDEX, newFilename, ownedImage, spriteFiles } from './sprites.js';

const revision = book => book.local.revision;
const filename = book => book.id + '_' + revision(book) + '.png';
const revisions = books => books.map(revision).sort();
const uniqueFiles = books => new Set(books.flatMap(book => book.items.map(item => item.file)));

export function createStore(request) {
    const files = spriteFiles(request);

    // The only shared directory contains immutable covers, never a shared
    // read/modify/write catalogue. Opening a chat fetches just its own covers.
    async function list(id, signal, { includeRetired = false, retry = true, onDamaged } = {}) {
        const names = await files.names(INDEX, signal);
        const entries = [];
        const damaged = new Set();
        for (const name of names.sort()) {
            const [work, rev] = name.slice(0, -4).split('_');
            if ((id && id !== work) || !uuid.test(work) || !uuid.test(rev) || name !== work + '_' + rev + '.png') continue;
            const bytes = await files.read(INDEX, name, signal);
            if (!bytes) {
                // A concurrent writer may have retired this cover between requests.
                if (retry) return list(id, signal, { includeRetired, retry: false, onDamaged });
                throw new Error(CONFLICT);
            }
            try {
                const book = decodeCover(bytes);
                if (book.id !== work || book.local?.revision !== rev || !Array.isArray(book.local.parents)
                    || book.local.parents.some(value => !uuid.test(value))
                    || book.items.some(item => !ownedImage(item.file) || !item.file.endsWith('.' + FORMATS[item.mime]))) throw new Error(INVALID);
                entries.push(book);
            } catch (error) {
                // Only a read-only library overview can skip a damaged work.
                if (id || !onDamaged) throw error;
                damaged.add(work);
                onDamaged(work, error);
            }
        }
        if (includeRetired) return entries;
        // A draft cannot hide its parents until the card write is confirmed.
        const retired = new Set(entries.flatMap(book => book.local.pending ? [] : book.local.parents.map(parent => book.id + parent)));
        return entries.filter(book => !damaged.has(book.id) && !retired.has(book.id + revision(book)));
    }

    async function read(book, item, signal) {
        const bytes = await files.read(folder(book.id), item.file, signal);
        if (!bytes) throw new GalleryImageError('找不到图片：' + item.key);
        verifyBytes(item, bytes);
        return bytes;
    }

    async function missing(book, signal) {
        if (!book.items.length) return [];
        const names = new Set(await files.names(folder(book.id), signal));
        return book.items.filter(item => !names.has(item.file));
    }

    async function assertCurrent(id, expected, signal) {
        if (!same(revisions(await list(id, signal)), revisions(expected))) throw new Error(CONFLICT);
    }

    // Deleting a revision never claims a whole directory. Files shared with
    // another edit (including an interrupted edit) remain owned by that edit.
    async function retire(old, retained, signal) {
        if (!old.length) return;
        const id = old[0].id;
        const all = await list(id, signal, { includeRetired: true });
        const byRevision = new Map(all.map(row => [revision(row), row]));
        if ([...retained, ...old].some(row => !byRevision.has(revision(row)))) throw new Error(CONFLICT);
        const retired = new Map();
        const collect = book => {
            if (retired.has(revision(book))) return;
            retired.set(revision(book), book);
            if (book.local.pending) return;
            for (const parent of book.local.parents) if (byRevision.has(parent)) collect(byRevision.get(parent));
        };
        for (const book of old) collect(book);
        const survivors = all.filter(row => !retired.has(revision(row)));
        if (!same(revisions(survivors), revisions(retained))) throw new Error(CONFLICT);
        const keep = uniqueFiles(retained);
        // Keep the last ownership record until its files have been cleaned up.
        for (const file of uniqueFiles([...retired.values()])) {
            if (!keep.has(file)) await files.remove(folder(id), file, signal);
        }
        for (const book of [...retired.values()].reverse()) await files.remove(INDEX, filename(book), signal);
    }

    async function discard(book, signal) {
        const all = await list(book.id, signal);
        if (!all.some(row => revision(row) === revision(book))) throw new Error(CONFLICT);
        if (!book.local.pending && all.length > 1) throw new Error(CONFLICT);
        await retire([book], all.filter(row => revision(row) !== revision(book)), signal);
    }

    async function finish(draft, parents, { bind, signal, warn, beforeCommit } = {}) {
        const expected = [...parents, draft];
        const check = () => assertCurrent(draft.id, expected, signal);
        await check();
        if (draft.local.pending.avatar) {
            if (!bind) throw new Error(CONFLICT);
            await bind(draft, signal);
            await check();
        }
        // The draft owns all new files. Keep the previous cover active until
        // the caller has confirmed creation of the character using them.
        if (beforeCommit) {
            await beforeCommit();
            await check();
        }
        signal?.throwIfAborted();
        const next = structuredClone(draft);
        delete next.local.pending;
        next.local.revision = createIdentifier();
        next.local.parents = revisions(expected);
        await files.write(INDEX, filename(next), encodeCover(next), signal);
        // Two devices may both pass the preceding check. Distinct filenames
        // preserve both heads; an ambiguous result must never trigger cleanup.
        await assertCurrent(next.id, [next], signal);
        try { await retire(expected, [next], signal); }
        catch (error) {
            signal?.throwIfAborted();
            if (!warn) throw error;
            warn(error);
        }
        return next;
    }

    async function resume(draft, options = {}) {
        const { signal, progress, repair } = options;
        const records = await list(draft.id, signal);
        const parents = records.filter(book => revision(book) !== revision(draft));
        if (!draft.local.pending || parents.length === records.length || !same(revisions(parents), draft.local.parents)) throw new Error(CONFLICT);
        let done = 0;
        for (const item of draft.items) {
            const bytes = await files.read(folder(draft.id), item.file, signal);
            if (!bytes || !validImage(item, bytes)) {
                const image = repair?.get(item.digest);
                if (!image || parents.some(book => book.items.some(row => row.file === item.file))) {
                    throw new Error('图片「' + item.name + '」未传完。请重新导入原资源包，或放弃本次修改后重试。');
                }
                const input = typeof image === 'function' ? await image() : image;
                const data = input instanceof Blob ? new Uint8Array(await input.arrayBuffer()) : input;
                verifyBytes(item, data);
                await files.write(folder(draft.id), item.file, data, signal);
            }
            progress?.(++done, draft.items.length);
        }
        return finish(draft, parents, options);
    }

    async function save(previous, next, images = new Map(), options = {}) {
        const { signal, progress, pending = {}, published = false, resolve } = options;
        const parents = resolve ?? (previous ? [previous] : []);
        const draft = structuredClone(validateBook(next));
        if (parents.some(book => book.id !== draft.id)) throw new Error(CONFLICT);
        await assertCurrent(draft.id, parents, signal);
        const uploads = new Map();
        const reusable = new Map();
        for (const item of previous?.items ?? []) reusable.set(item.digest, item);
        const selected = new Map();
        for (const item of draft.items) {
            signal?.throwIfAborted();
            if (selected.has(item.digest)) {
                item.file = selected.get(item.digest);
                continue;
            }
            const old = reusable.get(item.digest);
            if (old && images.has(item.digest)) {
                // A repeated import also repairs corrupt or missing bytes.
                const bytes = await files.read(folder(draft.id), old.file, signal);
                if (!bytes || !validImage(item, bytes)) reusable.delete(item.digest);
            }
            item.file = reusable.get(item.digest)?.file;
            if (!item.file) {
                if (!images.has(item.digest)) throw new Error(INVALID);
                item.file = newFilename(item);
                uploads.set(item, images.get(item.digest));
            }
            selected.set(item.digest, item.file);
        }
        const release = published ? fingerprint(draft) : previous?.local?.published;
        if (!resolve && previous && fingerprint(previous) === fingerprint(draft) && uploads.size === 0
            && release === previous.local?.published
            && !pending.avatar) {
            // The same published gallery can accompany several different cards.
            if (options.beforeCommit) {
                await assertCurrent(draft.id, parents, signal);
                await options.beforeCommit();
            }
            return previous;
        }
        const existing = draft.items.filter(item => reusable.has(item.digest));
        if ((await missing({ id: draft.id, items: existing }, signal)).length) {
            throw new Error('图库中有图片缺失，请补齐后再保存。');
        }
        draft.local = { revision: createIdentifier(), parents: revisions(parents), ...(release && { published: release }), pending };
        // Reserve filenames so a failed upload can be located and discarded
        // even after reload. Only a confirmed cover becomes visible to readers.
        await files.write(INDEX, filename(draft), encodeCover(draft), signal);
        if (options.batch) {
            const items = [...uploads.keys()];
            const total = totalBytes(items);
            let done = 0, bytes = 0;
            for (let i = 0; i < items.length;) {
                const part = [items[i++]];
                let size = part[0].size;
                while (i < items.length && part.length < 24 && size + items[i].size <= 12 * 1024 * 1024) {
                    size += items[i].size;
                    part.push(items[i++]);
                }
                progress?.(done, items.length, { phase: 'sync', bytes, totalBytes: total, name: part[0].name });
                await files.batch(folder(draft.id), part, item => uploads.get(item)(), signal);
                for (const item of part) {
                    await read(draft, item, signal);
                    bytes += item.size;
                    progress?.(++done, items.length, { phase: 'sync', bytes, totalBytes: total, name: item.name });
                }
            }
            return finish(draft, parents, options);
        }
        let done = 0;
        for (const [item, input] of uploads) {
            signal?.throwIfAborted();
            const data = typeof input === 'function' ? await input() : input;
            const bytes = data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
            verifyBytes(item, bytes);
            await files.write(folder(draft.id), item.file, bytes, signal);
            progress?.(++done, uploads.size);
        }
        return finish(draft, parents, options);
    }

    return { list, read, missing, save, discard, resume, assertCurrent };
}

function validImage(item, bytes) {
    try { verifyBytes(item, bytes); return true; }
    catch (error) {
        console.warn('[CardGallery] Replacing damaged artwork', error);
        return false;
    }
}
