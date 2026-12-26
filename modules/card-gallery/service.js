import { assertCharacterWriteTarget } from '../../shared/common/character-write.js';
import { openLibrary } from './database.js';
import { createLibrary } from './library.js';
import { createStore } from './storage.js';
import { request } from './sprites.js';
import { assignItem, binding, CONFLICT, FIELD, findItem, fingerprint, GalleryImageError, isGallery, keys, label, linkFor, MISSING, newBook, NO_CARD, prepare, publication, requirements, same, validateBook } from './model.js';
import { outputImage } from './artwork.js';
import { download, pack } from './archive.js';
import { characterEntries } from './charx.js';
import { publicationSource } from './publication.js';

const server = createStore(request);
export const store = { ...server };
let channel;
export function connectLibrary(account) {
    const db = openLibrary(account);
    Object.assign(store, createLibrary(db, server, error => toastr.warning('已保存在本机，保存到酒馆失败：' + error.message, '', { escapeHtml: true })));
    if (typeof BroadcastChannel === 'function') {
        channel = new BroadcastChannel(db.name);
        channel.onmessage = () => updates.dispatchEvent(new CustomEvent('changed', { detail: { external: true } }));
    }
    return () => {
        channel?.close();
        channel = undefined;
        db.close().catch(error => console.warn('[CardGallery]', error));
    };
}
export const updates = new EventTarget();
export function changed() {
    updates.dispatchEvent(new Event('changed'));
    channel?.postMessage(null);
}
const warn = error => toastr.warning('图库已保存，旧文件清理未完成。' + error.message, '', { escapeHtml: true });
export const active = books => books.filter(book => !book.local?.pending);

export function current() {
    const ctx = SillyTavern.getContext();
    return ctx.groupId ? undefined : ctx.characters[ctx.characterId];
}

export function target(card = current()) {
    if (!card?.avatar) throw new Error(NO_CARD);
    return { avatar: card.avatar, name: card.name, link: structuredClone(binding(card)) };
}

export function assertTarget(owner) {
    const card = current();
    if (card?.avatar !== owner.avatar || !same(binding(card), owner.link)) throw new Error(CONFLICT);
}

export function linkedBook(books, link) {
    return active(books).find(book => book.id === link?.id);
}

export async function checkBook(book, link, deep = false, signal, progress, places) {
    if (!book) return { ready: !link, installed: false, missing: Array.isArray(link?.keys) ? link.keys : [], outdated: false };
    const required = requirements(book, link);
    const missing = new Set(required.missing);
    for (const item of await store.missing(book, signal, places)) missing.add(item.key);
    if (deep) {
        let done = 0;
        for (const item of book.items) {
            signal?.throwIfAborted();
            if (!missing.has(item.key)) {
                try { await store.read(book, item, signal); }
                catch (error) {
                    signal?.throwIfAborted();
                    if (!(error instanceof GalleryImageError)) throw error;
                    console.warn(error);
                    missing.add(item.key);
                }
            }
            progress?.(++done, book.items.length);
        }
    }
    const { outdated } = required;
    return { installed: true, ready: !outdated && !missing.size, version: book.version, outdated, missing: [...missing] };
}

async function writeLink(owner, book, signal) {
    const { saveGalleryBinding } = await import('../card-workspace/host.js');
    assertTarget(owner);
    const next = linkFor(book);
    assertBinding(owner, book);
    await saveGalleryBinding(owner.avatar, FIELD, owner.link, next, signal);
    owner.link = next;
}

export function matchesDraft(owner, book) {
    return !!owner && (same(book.local.pending.expected, owner.link) || same(owner.link, linkFor(book)));
}

function assertBinding(owner, book) {
    const pending = book.local?.pending;
    if (pending?.avatar && (pending.avatar !== owner?.avatar || !matchesDraft(owner, book))) throw new Error(CONFLICT);
}

export async function bind(owner, book, signal) {
    if (owner.link?.id === book.id && book.version < owner.link.version) throw new Error(MISSING);
    await store.assertCurrent(book.id, [book], signal);
    if ((await store.missing(book, signal)).length) throw new Error(MISSING);
    await writeLink(owner, book, signal);
    changed();
}

function options(owner, progress, signal) {
    return { progress, signal, warn, bind: (draft, abort) => writeLink(owner, draft, abort) };
}

export async function resume(owner, draft, progress, signal, repair) {
    assertBinding(owner, draft);
    try { return await store.resume(draft, { ...options(owner, progress, signal), repair }); }
    finally { changed(); }
}

async function lookupCard(avatar, signal) {
    try {
        const card = await (await request('/api/characters/get', { avatar_url: avatar }, signal)).json();
        if (card.avatar !== avatar || !card.data) throw new Error(CONFLICT);
        return card;
    } catch (error) {
        if (error.status !== 404) throw error;
    }
}

// Check loaded rows first. Lazy accounts can hold hundreds of large cards;
// fetch only rows lacking the requested metadata and release each small group.
export async function inspectCards(cards, signal, inspect, needsDetails, progress) {
    const pending = [];
    for (const card of cards) {
        if (card.shallow && needsDetails(card)) pending.push(card.avatar);
        else inspect(card);
    }
    const limit = 4;
    for (let i = 0; i < pending.length; i += limit) {
        progress?.(i, pending.length, { checkingCards: true });
        const group = await Promise.all(pending.slice(i, i + limit).map(avatar => lookupCard(avatar, signal)));
        for (const card of group) {
            if (!card) throw new Error(CONFLICT);
            inspect(card);
        }
    }
}

// Only an explicit choice in the recovery sheet may retarget an upload.
// Retain the original revision on disk until the new binding is confirmed.
export async function resumeRenamed(owner, draft, progress, signal) {
    assertTarget(owner);
    const { avatar } = draft.local.pending;
    // A reused filename cannot block finishing a link already saved under
    // the new name. Never infer a move from two unlinked cards.
    if (await lookupCard(avatar, signal)) {
        const next = linkFor(draft);
        if (!same(owner.link, next) || !same(binding(await lookupCard(owner.avatar, signal)), next)) {
            throw new Error('原角色仍在，请切换到「' + avatar + '」继续关联。');
        }
    }
    const moved = structuredClone(draft);
    moved.local.pending.avatar = owner.avatar;
    return resume(owner, moved, progress, signal);
}

async function checkDraftUsers(draft, signal, progress) {
    // An unlinked replacement at the old filename looks exactly like the
    // original before its first bind. Check other cards on disk in both cases.
    const cards = await (await request('/api/characters/all', {}, signal)).json();
    const next = linkFor(draft);
    await inspectCards(cards, signal, card => {
        if (!card?.data) throw new Error(CONFLICT);
        const link = binding(card);
        if (link?.id === next.id && link.version === next.version && same(link.keys, next.keys)) {
            throw new Error('「' + card.avatar + '」已关联这份修改，请打开该角色，在图库的「待处理」中继续关联。');
        }
        if (card.avatar === draft.local.pending.avatar && !same(link, draft.local.pending.expected)) throw new Error(CONFLICT);
    }, () => true, progress);
}

export async function discardDraft(draft, signal, progress) {
    const { avatar, expected } = draft.local.pending;
    if (avatar) {
        const card = await lookupCard(avatar, signal);
        if (card && !same(binding(card), expected)) {
            throw new Error('角色卡关联已经变化，请先核对角色卡，或选择继续关联。');
        }
        await checkDraftUsers(draft, signal, progress);
    }
    await store.discard(draft, signal);
    changed();
}

export async function resolveEdits(owner, chosen, records, progress, signal) {
    const pending = chosen.local.pending ?? {};
    assertBinding(owner, chosen);
    const updateBinding = owner?.link?.id === chosen.id && !same(owner.link.keys, keys(chosen));
    if (updateBinding && chosen.version < owner.link.version) throw new Error(MISSING);
    if (pending.avatar || updateBinding) assertTarget(owner);
    const check = await checkBook(chosen, null, true, signal, progress);
    if (!check.ready) throw new Error(MISSING);
    const link = pending.avatar || updateBinding
        ? { avatar: owner.avatar, expected: owner.link } : {};
    try {
        return await store.save(chosen, chosen, new Map(), {
            ...options(owner, progress, signal), resolve: records, pending: link,
        });
    } finally { changed(); }
}

export async function installBook(previous, book, images, progress, signal, beforeCommit) {
    try {
        const drafts = await store.list(book.id, signal);
        if (linkedBook(drafts, book)?.local.revision !== previous?.local.revision) throw new Error(CONFLICT);
        const interrupted = drafts.find(entry => entry.local.pending?.install && fingerprint(entry) === fingerprint(book));
        const options = { progress, signal, warn, beforeCommit };
        if (interrupted) return await store.resume(interrupted, { ...options, repair: images });
        return await store.save(previous, book, images, { ...options, published: true, pending: { install: true } });
    } finally { changed(); }
}

export async function copyBook(source, progress, signal) {
    const copy = { ...newBook(source.title + '（副本）'), groups: source.groups, items: source.items };
    try { return await store.save(undefined, copy, copySources(source, signal), { progress, signal, warn }); }
    finally { changed(); }
}

function copySources(book, signal) {
    return new Map(book.items.map(item => [item.digest, () => store.read(book, item, signal)]));
}

export async function edit(owner, previous, change, { progress, signal, fork = false, retry } = {}) {
    assertTarget(owner);
    if (owner.link && (!isGallery(owner.link) || previous?.id !== owner.link.id)) throw new Error(MISSING);
    if (!previous && (await store.list(undefined, signal)).some(row => row.local.pending?.avatar === owner.avatar)) {
        throw new Error('这张卡有未完成的保存，请重新载入图库，选择「继续处理」。');
    }
    const book = previous ? structuredClone(previous) : newBook(owner.name);
    const images = fork ? copySources(previous, signal) : new Map();
    if (fork) {
        book.id = newBook(owner.name).id;
        book.title = owner.name;
        book.version = 1;
        delete book.local;
    }
    const result = await change(book, images);
    signal?.throwIfAborted();
    validateBook(book);
    assertTarget(owner);
    const requiresBinding = fork || !previous || !same(keys(previous), keys(book));
    if (requiresBinding) assertCharacterWriteTarget(owner.avatar);
    if (requiresBinding && owner.link && previous.version < owner.link.version) throw new Error('请先导入这张卡所需的新版资源包。');
    if (requiresBinding && owner.link?.keys?.some(key => !previous.items.some(item => item.key === key))) {
        throw new Error('当前资源包缺少卡片引用，请先导入完整资源包，或在「更多」中确认同步角色卡引用。');
    }
    const pending = requiresBinding ? { avatar: owner.avatar, expected: owner.link } : {};
    if (retry) pending.retry = { token: retry, keys: result.map(item => item.key) };
    try {
        const saved = await store.save(fork ? undefined : previous, book, images, { ...options(owner, progress, signal), pending });
        return { book: saved, result };
    } finally { changed(); }
}

export async function addImage(book, images, spec, blob, options) {
    const { bytes, metadata } = await prepare(blob, options);
    const item = assignItem(book, spec, metadata);
    if (spec.source) item.source = spec.source;
    images.set(item.digest, new Blob([bytes], { type: item.mime }));
    return item;
}

export async function modify(book, images, key, action, args, signal) {
    const item = findItem(book, key);
    if (action === 'remove') {
        book.items.splice(book.items.indexOf(item), 1);
    } else if (action === 'rename') {
        if (args.name !== undefined) item.name = label(args.name);
        if (args.newKey !== undefined) item.key = label(args.newKey);
    } else if (action === 'move') {
        item.group = args.group === '' ? '' : label(args.group);
        if (item.group && !book.groups.includes(item.group)) book.groups.push(item.group);
    } else if (action === 'compress') {
        const blob = new Blob([await store.read(book, item, signal)], { type: item.mime });
        return addImage(book, images, { replace: key }, blob, { ...args, mode: 'webp' });
    } else throw new Error('请选择图片操作。');
    return item;
}

async function exportCharacter(owner, book, signal) {
    const { createOrEditCharacter } = await import('../../../../../../script.js');
    const { worldInfoCache } = await import('../../../../../world-info.js');
    const { withCardForPublication } = await import('../card-workspace/host.js');
    const source = await withCardForPublication(owner.avatar, signal, stored => {
        assertTarget(owner);
        return publicationSource(stored, signal, createOrEditCharacter, worldInfoCache);
    });
    assertTarget(owner);
    return characterEntries(source, book, owner);
}

export async function exportBook(book, progress, signal, owner, format = 'zip', settings = {}) {
    if (!['zip', 'charx'].includes(format)) throw new Error('请选择 CharX 或 ZIP。');
    const complete = format === 'charx';
    if (complete && !owner) throw new Error(NO_CARD);
    if (owner) {
        assertTarget(owner);
        const status = await checkBook(book, owner.link, false, signal);
        if (!status.ready) throw new Error('请先补齐所需图片并核对资源包版本。');
    }
    await store.assertCurrent(book.id, [book], signal);
    const next = publication(book);
    const output = settings.optimize || settings.strip ? JSON.stringify([!!settings.optimize, !!settings.strip]) : 'original';
    if (book.local.published && next.version === book.version && output !== (book.local.output ?? 'original')) next.version++;
    const copies = new Map();
    if (output !== 'original') {
        for (const [index, item] of next.items.entries()) {
            signal?.throwIfAborted();
            const original = book.items[index];
            if (!copies.has(original.digest)) {
                const bytes = await store.read(book, original, signal);
                const image = await outputImage(item, bytes, settings);
                copies.set(original.digest, { metadata: image.metadata, blob: new Blob([image.bytes]) });
            }
            Object.assign(item, copies.get(original.digest).metadata);
            progress?.(index + 1, next.items.length, { phase: 'prepare', name: item.name });
        }
    }
    const character = complete ? await exportCharacter(owner, next, signal) : undefined;
    const blob = await pack(next, async (_, index) => {
        const item = book.items[index];
        const copy = copies.get(item.digest);
        return copy ? new Uint8Array(await copy.blob.arrayBuffer()) : store.read(book, item, signal);
    }, progress, signal, character);
    signal?.throwIfAborted();
    if (owner) assertTarget(owner);
    if (next.version !== book.version || !book.local.published) {
        await store.save(book, { ...book, version: next.version }, new Map(), { signal, published: true, output, warn });
        changed();
    } else await store.assertCurrent(book.id, [book], signal);
    signal?.throwIfAborted();
    if (owner) assertTarget(owner);
    const title = (complete ? owner.name : book.title).replace(/[\\/:*?"<>|]/g, '-');
    const name = title + (complete ? '-v' : '-图片资源包-v') + next.version + '.' + format;
    download(blob, name);
    return { name, size: blob.size, format };
}
