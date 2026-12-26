import { createIdentifier } from '../../shared/common/identifier.js';
import { inspectArtwork } from './artwork.js';
import { CONFLICT, fingerprint, GalleryImageError, portable, same, totalBytes, validateBook, verifyBytes } from './model.js';
import { imageKey, revisions } from './database.js';
import { imageUrl } from './sprites.js';

const history = book => book.local?.history ?? [];
const contents = book => [...book.items, ...history(book)];
const head = rows => rows.find(row => !row.local.pending);
const revision = book => book?.local?.revision;
const findDigest = (items, item) => items?.find(row => row.digest === item.digest);
const signature = ({ id, digest, key, name, group }) => ({ id, digest, key, name, group });
const stamp = book => book.items.map(signature);
const byteSource = async source => {
    const data = typeof source === 'function' ? await source() : source;
    return data instanceof Blob ? new Uint8Array(await data.arrayBuffer()) : data;
};

export function createLibrary(db, server, notify) {
    const settings = async () => await db.get('preferences', 'storage') ?? {};
    const local = (book, item) => db.get('images', imageKey(book.id, item));
    const remote = (book, item) => findDigest(book.local?.server?.items, item) ?? (item.file ? item : undefined);
    const here = async id => new Set((await db.keys('images', id)).map(key => key.slice(id.length + 1)));
    const replace = async (id, old, next) => {
        const retained = new Set(next.flatMap(contents).map(item => item.digest));
        await db.commit(id, old, next, { drop: old.flatMap(contents).filter(item => !retained.has(item.digest)) });
    };
    async function list(id, signal, options) {
        const own = await db.list(id);
        signal?.throwIfAborted();
        if (id && own.length) return own;
        const ids = new Set(own.map(book => book.id));
        return own.concat((await server.list(id, signal, options)).filter(book => !ids.has(book.id)));
    }
    async function assertCurrent(id, expected, signal) {
        if (!same(revisions(await list(id, signal)), revisions(expected))) throw new Error(CONFLICT);
    }
    async function blob(book, item, signal) {
        const data = await local(book, item);
        signal?.throwIfAborted();
        if (data) return data;
        const file = remote(book, item);
        if (!file) throw new GalleryImageError('找不到图片：' + item.name);
        return new Blob([await server.read(book, file, signal)], { type: item.mime });
    }
    async function read(book, item, signal) {
        const bytes = new Uint8Array(await (await blob(book, item, signal)).arrayBuffer());
        verifyBytes(item, bytes);
        return bytes;
    }
    async function locations(book, signal) {
        const device = await here(book.id);
        const files = book.local.server?.items ?? book.items.filter(item => item.file);
        const missing = new Set((await server.missing({ id: book.id, items: files }, signal)).map(item => item.file));
        const tavern = new Set(files.filter(item => !missing.has(item.file)).map(item => item.digest));
        return { device, tavern };
    }
    async function missing(book, signal, places) {
        const { device, tavern } = places ?? await locations(book, signal);
        return book.items.filter(item => !device.has(item.digest) && !tavern.has(item.digest));
    }

    async function resume(draft, options = {}) {
        if (!draft.local.device) return server.resume(draft, options);
        const { signal, repair, progress, bind, beforeCommit } = options;
        const { pending } = draft.local;
        const rows = await db.list(draft.id);
        const parents = rows.filter(row => revision(row) !== revision(draft));
        if (!pending || rows.length === parents.length || !same(revisions(parents), draft.local.parents)) throw new Error(CONFLICT);
        const present = await here(draft.id);
        const facts = new Map();
        const items = draft.items;
        const total = totalBytes(items);
        const original = head(parents);
        const previous = new Map(original?.items.map(item => [item.digest, item]));
        let bytes = 0;
        // An old version can be server-only. Secure it before replacing its
        // server cover; history itself is never included in an upload.
        for (const item of history(draft)) {
            if (present.has(item.digest)) continue;
            const file = remote(draft, item);
            if (!file) throw new GalleryImageError('历史原图缺失：' + item.name);
            const data = await server.read(draft, file, signal);
            await db.commit(draft.id, rows, null, { image: { item, info: inspectArtwork(data, item.mime).info,
                blob: new Blob([data], { type: item.mime }) } });
            present.add(item.digest);
        }
        for (const [index, item] of items.entries()) {
            signal?.throwIfAborted();
            const detail = { phase: 'install', name: item.name, bytes, totalBytes: total };
            progress?.(index, items.length, detail);
            const source = repair?.get(item.digest);
            const file = remote(draft, item);
            // An interrupted draft owns only completed, verified blobs. Never
            // re-decode an installed entry when the same archive is reselected.
            const old = previous.get(item.digest);
            if (pending.install && source && old && present.has(item.digest)) {
                try { await read(draft, item, signal); }
                catch (error) {
                    if (!(error instanceof GalleryImageError)) throw error;
                    present.delete(item.digest);
                }
            }
            if (!present.has(item.digest) && (source || !file)) {
                if (!source) throw new Error('缺少「' + item.name + '」，请重新选择原文件继续。');
                const data = await byteSource(source);
                verifyBytes(item, data);
                signal?.throwIfAborted();
                const { info } = inspectArtwork(data, item.mime);
                facts.set(item.digest, info);
                await db.commit(draft.id, rows, null, { image: { item, info, blob: new Blob([data], { type: item.mime }) } });
                present.add(item.digest);
            } else if (!facts.has(item.digest) && present.has(item.digest) && old?.metadata === undefined) {
                facts.set(item.digest, await db.get('facts', imageKey(draft.id, item)));
            }
            if (old) {
                if (old.width !== item.width || old.height !== item.height || old.size !== item.size || old.mime !== item.mime) {
                    throw new GalleryImageError('同一图片的信息不一致：' + item.name);
                }
                facts.set(item.digest, facts.get(item.digest) ?? { animated: old.animated, transparent: old.transparent, metadata: old.metadata });
                previous.delete(item.digest);
            }
            bytes += item.size;
            progress?.(index + 1, items.length, { ...detail, bytes });
        }
        signal?.throwIfAborted();
        await assertCurrent(draft.id, rows, signal);
        const needServer = draft.items.filter(item => !present.has(item.digest)).map(item => remote(draft, item));
        if (needServer.length && (await server.missing({ id: draft.id, items: needServer }, signal)).length) {
            throw new GalleryImageError('酒馆副本缺失，请重新导入原文件。');
        }
        if (pending.avatar) await bind(draft, signal);
        // Claim the draft atomically before sending an irreversible native
        // import. A second tab cannot reuse this revision, even after reload.
        if (beforeCommit) await beforeCommit(async () => {
            if (pending.creating) return false;
            const claimed = structuredClone(draft);
            claimed.local.revision = createIdentifier();
            claimed.local.pending.creating = true;
            await db.commit(draft.id, rows, [...parents, claimed]);
            rows.splice(0, rows.length, ...parents, claimed);
            return true;
        });
        const next = structuredClone(draft);
        for (const item of next.items) Object.assign(item, facts.get(item.digest));
        delete next.local.pending;
        next.local.revision = createIdentifier();
        next.local.parents = [];
        await replace(next.id, rows, [next]);
        try {
            if (!options.skipSync && (await settings()).auto) return await sync(next, progress, signal);
        } catch (error) { notify(error, next); }
        return next;
    }

    async function save(previous, next, images = new Map(), options = {}) {
        const { signal, published, pending = {}, resolve } = options;
        const parents = resolve ?? (previous ? [previous] : []);
        await assertCurrent(next.id, parents, signal);
        const original = await db.list(next.id);
        if (!original.length && parents.some(row => row.local.device)) throw new Error(CONFLICT);
        if (original.length && !same(revisions(original), revisions(parents))) throw new Error(CONFLICT);
        if (resolve && !original.length) return server.save(previous, next, images, options);
        const draft = portable(validateBook(next));
        const prior = previous?.local;
        const now = Date.now();
        const items = new Map(previous?.items.map(item => [item.id, item]));
        const versions = history(previous ?? {}).filter(old => draft.items.some(item => item.id === old.id));
        for (const [i, item] of draft.items.entries()) {
            const old = items.get(item.id);
            const input = next.items[i];
            item.created = old?.created ?? now;
            item.modified = old && same(signature(old), signature(item)) ? old.modified ?? now : now;
            if (old?.digest === item.digest) {
                for (const field of ['animated', 'transparent', 'metadata']) item[field] = old[field];
            }
            item.source = input.source ?? (published && pending.install ? '资源包' : old?.source);
            if (old && item.digest !== old.digest && !pending.install) {
                const snapshot = { ...old, archived: now };
                delete snapshot.file;
                versions.push(snapshot);
            }
        }
        draft.local = { device: true, revision: createIdentifier(), parents: revisions(parents), pending,
            history: versions, installed: pending.install || prior?.installed,
            server: options.server ?? (prior?.device ? prior.server : previous && { revision: revision(previous), items: previous.items }),
            published: published ? fingerprint(draft) : prior?.published,
            release: published ? stamp(draft) : prior?.release,
            output: options.output ?? (published ? 'original' : prior?.output) };
        await db.commit(next.id, original, [...parents, draft]);
        return resume(draft, { ...options, repair: images });
    }

    async function discard(book, signal) {
        const rows = await db.list(book.id);
        if (!rows.length) return server.discard(book, signal);
        if (!rows.some(row => revision(row) === revision(book)) || (!book.local.pending && rows.length > 1)) throw new Error(CONFLICT);
        // A server-only parent is cached here for the duration of a draft.
        // On rollback expose the live server version again, not a stale copy.
        const remaining = rows.filter(row => revision(row) !== revision(book));
        if (remaining.length === 1 && !remaining[0].local.device) {
            await db.commit(book.id, rows, [], { drop: contents(book) });
        } else await replace(book.id, rows, remaining);
    }

    async function sync(book, progress, signal) {
        await assertCurrent(book.id, [book], signal);
        const rows = await server.list(book.id, signal);
        const previous = head(rows);
        const interrupted = rows.find(row => row.local.pending?.sync === fingerprint(book));
        if (rows.length !== Number(!!previous) + Number(!!interrupted)) throw new Error('酒馆有其他待处理版本，请先到「存储与清理」核对未完成的上传。');
        if (!book.local.device) return book; // Already server-owned.
        const identical = previous && fingerprint(previous) === fingerprint(book);
        if (!identical && revision(previous) !== book.local.server?.revision) throw new Error('另一台设备修改了酒馆图库。请先导出本机版本，核对后再保存。');
        const sources = new Map(book.items.map(item => [item.digest, () => read(book, item, signal)]));
        const config = { signal, progress, batch: true, pending: { sync: fingerprint(book) },
            published: book.local.published === fingerprint(book) };
        const saved = interrupted ? await server.resume(interrupted, { ...config, repair: sources })
            : await server.save(previous, portable(book), sources, config);
        const next = structuredClone(book);
        next.local.revision = createIdentifier();
        next.local.server = { revision: revision(saved), items: saved.items };
        await db.commit(book.id, [book], [next]);
        if ((await settings()).release) await release(next, progress, signal);
        return next;
    }

    async function release(book, progress, signal) {
        if (!book.local.device) return;
        const rows = await server.list(book.id, signal);
        if (rows.length !== 1 || revision(rows[0]) !== book.local.server?.revision) throw new Error('请先将当前版本保存到酒馆。');
        const retained = new Set(history(book).map(item => item.digest));
        const device = await here(book.id);
        const drop = [];
        for (const item of book.items) {
            if (!device.has(item.digest) || retained.has(item.digest)) continue;
            const file = remote(book, item);
            if (!file) throw new Error('请先将当前版本保存到酒馆。');
            await server.read(book, file, signal);
            drop.push(item);
            progress?.(drop.length, book.items.length, { phase: 'verify', name: item.name });
        }
        signal?.throwIfAborted();
        await server.assertCurrent(book.id, rows, signal);
        await db.commit(book.id, [book], null, { drop });
    }

    async function clearHistory(book, item) {
        const next = structuredClone(book);
        next.local.history = history(book).filter(row => item && row.id !== item.id);
        next.local.revision = createIdentifier();
        await replace(book.id, [book], [next]);
    }

    async function interruptedUploads(signal) {
        return (await server.list(undefined, signal)).filter(row => row.local.pending?.sync);
    }

    async function discardUpload(draft, signal) {
        if (!draft.local.pending?.sync) throw new Error(CONFLICT);
        await server.discard(draft, signal);
    }

    async function pull(book, progress, signal) {
        const rows = await server.list(book.id, signal);
        if (rows.length !== 1 || !head(rows)) throw new Error('酒馆没有可用的完整版本。');
        const saved = rows[0];
        const images = new Map(saved.items.map(item => [item.digest, () => server.read(saved, item, signal)]));
        return save(book, saved, images, { progress, signal, skipSync: true, published: true, pending: { install: true },
            server: { revision: revision(saved), items: saved.items } });
    }

    async function uninstall(book, signal) {
        const rows = await db.list(book.id);
        if (!rows.length) return server.discard(book, signal);
        await assertCurrent(book.id, [book], signal);
        const remoteRows = await server.list(book.id, signal);
        if (remoteRows.length) {
            if (remoteRows.length !== 1 || revision(remoteRows[0]) !== book.local.server?.revision) throw new Error(CONFLICT);
            await server.discard(remoteRows[0], signal);
        }
        await discard(book, signal);
    }

    return { interruptedUploads, discardUpload, pull, uninstall, list, assertCurrent, read, blob, missing, save, discard, resume, sync, release, clearHistory, locations, db,
        settings, configure: value => db.put('preferences', 'storage', value),
        async url(book, item) {
            const data = await local(book, item);
            const file = remote(book, item);
            return data ? URL.createObjectURL(data) : file && imageUrl(book, file);
        },
    };
}
