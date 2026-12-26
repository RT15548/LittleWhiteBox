import { referencesIn, summary } from './release-review.js';
import { task } from './tasks.js';
import { sha256 } from '../../libs/js-sha256.mjs';
import { workspaceRepository } from '../assistant/shared/workspace-repository.js';
import { findLocalSourceFileByPath } from '../assistant/shared/local-workspace-kernel.js';
import { readWorkspaceImage, readWorkspaceImageById, workspaceImageObservations, writeWorkspaceImages } from '../assistant/shared/workspace-images.js';
import { addImage, assertTarget, checkBook, current, edit, exportBook, linkedBook, modify, resume, store, target } from './service.js';
import { assignItem, CONFLICT, fileName, findItem, MISSING, prepare, publicItem, references, stem, verifyBytes } from './model.js';

async function sourceBatch(args) {
    const { localSources } = await workspaceRepository.readWorkspace();
    const batch = (args.images ?? [args]).map(entry => {
        const file = findLocalSourceFileByPath(entry.sourcePath, localSources);
        if (file?.kind !== 'image') throw new Error('请选择工作区里已有的图片。');
        return { entry, file };
    });
    const token = sha256(JSON.stringify([args.avatar, args.action, args.mode, args.quality, args.maxEdge,
        batch.map(({ entry, file }) => [file.blobId, entry.sourcePath, entry.name, entry.key, entry.group ?? args.group])]));
    return { batch, token };
}

export async function runGallery(args, options = {}) {
    if (['list', 'read', 'reference'].includes(args.action)) return execute(args, options);
    const job = task('小白助手 · 角色卡图库', options.signal);
    try {
        job.progress(0, 0, { phase: 'read' });
        const result = await execute(args, { ...options, signal: job.signal, progress(...params) {
            job.progress(...params);
            options.progress?.(...params);
        } });
        job.finish();
        return result;
    } catch (error) {
        job.finish(error);
        throw error;
    }
}

async function execute(args, { signal, onWorkspaceObserved, progress } = {}) {
    const { action, key } = args;
    const owner = target();
    const avatar = owner.avatar;
    if (args.avatar !== undefined && args.avatar !== avatar) throw new Error(CONFLICT);
    const books = owner.link ? await store.list(owner.link.id, signal)
        : (await store.list(undefined, signal)).filter(row => row.local.pending?.avatar === avatar);
    const book = linkedBook(books, owner.link);
    assertTarget(owner);
    signal?.throwIfAborted();
    const result = { ok: true, avatar };
    const unfinished = books.length > 1 || books.some(row => row.local.pending);
    if (unfinished) {
        result.pending = true;
        result.message = books.some(row => row.local.pending?.retry)
            ? '有未完成的图片。可按原参数重新提交同一批素材，或到角色卡图库继续处理。'
            : '请先打开角色卡图库，处理未完成的修改。已保存的图片可以继续使用。';
    }
    if (action === 'list') return { ...result, title: owner.name, version: book?.version, items: book?.items.map(publicItem) ?? [] };
    if (action === 'check') {
        const status = await checkBook(book, owner.link, true, signal, progress);
        assertTarget(owner);
        if (book) {
            const { large, duplicates, metadata } = summary(book);
            const refs = referencesIn(book, current()?.data);
            result.review = { large, duplicates, metadata, missingReferences: refs.missing, dynamicReferences: refs.dynamic };
        }
        return { ...result, ...status, ready: status.ready && !unfinished };
    }
    if (!book && action !== 'add') throw new Error(MISSING);
    if (action === 'reference') return { ...result, ...references(findItem(book, key).key) };
    if (action === 'read') {
        const item = findItem(book, key);
        const blob = new Blob([await store.read(book, item, signal)], { type: item.mime });
        assertTarget(owner);
        const path = 'local/images/' + item.digest.slice(0, 12) + '/' + fileName(item);
        let images;
        try { images = await writeWorkspaceImages([{ path, blob }], { signal }); }
        catch (error) {
            if (error.message !== 'local_destination_exists') throw error;
            const existing = await readWorkspaceImage(path);
            verifyBytes(item, new Uint8Array(await existing.blob.arrayBuffer()));
            images = [existing.file];
        }
        onWorkspaceObserved?.(workspaceImageObservations(images));
        return { ...result, images };
    }
    if (args.avatar !== avatar) throw new Error(CONFLICT);
    const sources = ['add', 'replace'].includes(action) ? await sourceBatch(args) : null;
    signal?.throwIfAborted();
    const retry = sources && books.find(row => row.local.pending?.retry?.token === sources.token);
    if (retry) {
        assertTarget(owner);
        const items = retry.local.pending.retry.keys.map(name => findItem(retry, name));
        const repair = new Map(items.map((item, i) => [item.digest, async () => {
            const blob = await readWorkspaceImageById(sources.batch[i].file.blobId);
            return (await prepare(blob, args)).bytes;
        }]));
        const saved = await resume(owner, retry, progress, signal, repair);
        return { ok: true, avatar, version: saved.version, items: items.map(publicItem) };
    }
    if (unfinished) throw new Error(result.message);
    if (action === 'export') return { ...result, ...await exportBook(book, progress, signal, owner, args.format, args) };
    if (action === 'remove' || (action === 'rename' && args.newKey !== undefined && args.newKey !== key)) {
        const item = findItem(book, key);
        const question = action === 'remove' ? '删除「' + item.name + '」？' : '将引用名「' + key + '」改为「' + args.newKey + '」？';
        if (!window.confirm(question + '使用原引用的页面将无法显示这张图片。')) {
            return { ok: false, skipped: true, error: 'cancelled', message: '已取消，保留原图片和引用。' };
        }
    }
    const saved = await edit(owner, book, async (draft, images) => {
        if (action === 'compress' && args.keys) {
            const items = [];
            for (const name of new Set(args.keys)) {
                signal.throwIfAborted();
                items.push(await modify(draft, images, name, action, args, signal));
                progress(items.length, args.keys.length, { phase: 'prepare', name });
            }
            return items;
        }
        if (action !== 'add' && action !== 'replace') return [await modify(draft, images, key, action, args, signal)];
        const changes = [];
        const { batch } = sources;
        const prepared = new Map();
        let original = 0, savedBytes = 0;
        for (const { entry, file } of batch) {
            signal?.throwIfAborted();
            const cached = prepared.get(file.blobId);
            if (action === 'replace') findItem(draft, entry.key);
            const spec = action === 'replace' ? { replace: entry.key }
                : { name: stem(entry.name ?? file.name), key: entry.key, group: entry.group ?? args.group };
            if (cached) {
                const item = assignItem(draft, spec, cached.metadata);
                item.source = cached.source;
                changes.push(item);
                original += cached.original;
            } else {
                const blob = await readWorkspaceImageById(file.blobId);
                signal?.throwIfAborted();
                const item = await addImage(draft, images, { ...spec, source: '助手工作区' }, blob, args);
                const { digest, mime, size, width, height, source } = item;
                prepared.set(file.blobId, { metadata: { digest, mime, size, width, height }, source, original: blob.size });
                changes.push(item);
                original += blob.size;
            }
            savedBytes += changes.at(-1).size;
            progress?.(changes.length, batch.length, { original, savedBytes });
        }
        return changes;
    }, { signal, progress, retry: sources?.token });
    return { ...result, version: saved.book.version, items: saved.result.map(publicItem) };
}
