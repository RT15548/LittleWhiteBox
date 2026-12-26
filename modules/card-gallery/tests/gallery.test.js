import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { crc32, deflateSync } from 'node:zlib';
import { parseHTML } from 'linkedom';
import { strToU8, unzipSync, zipSync } from '../../../libs/fflate.mjs';
import { sha256 } from '../../../libs/js-sha256.mjs';
import { assertRepair, assignItem, FIELD, fileName, fingerprint, linkFor, newBook, portable, publication, references, stem, validateBook } from '../model.js';
import { createLibrary } from '../library.js';
import { openLibrary } from '../database.js';
import { inspectArtwork, outputImage } from '../artwork.js';
import { referencesIn } from '../release-review.js';
import { createStore } from '../storage.js';
import { imageUrl, INDEX, spriteUrl } from '../sprites.js';
import { active, discardDraft, installBook, resumeRenamed, store as galleryStore, target } from '../service.js';
import { runGallery } from '../assistant.js';
import db from '../../assistant/shared/session-db.js';
import { writeWorkspaceImages } from '../../assistant/shared/workspace-images.js';
import { ASSET_FIELD, assetCommands, blobForSavedAsset, compileAssetTask, summarizeAssetBlob } from '../../card-workspace/asset-task.js';
import { pack, unpack } from '../archive.js';
import { characterEntries, splitPortrait } from '../charx.js';
import { CheckCharacterError, installWork } from '../import-work.js';
import { publicationSource } from '../publication.js';
import { embeddedWorld } from '../embedded-world.js';
import { connectImports } from '../native-import.js';
import { createRuntime } from '../runtime.js';

function pixel(red, extra = [], texts = []) {
    const chunk = (type, data) => {
        const payload = Buffer.concat([Buffer.from(type), data]);
        const entry = Buffer.alloc(payload.length + 8);
        entry.writeUInt32BE(data.length);
        payload.copy(entry, 4);
        entry.writeUInt32BE(crc32(payload), payload.length + 4);
        return entry;
    };
    return new Uint8Array(Buffer.concat([
        Buffer.from('89504e470d0a1a0a', 'hex'),
        chunk('IHDR', Buffer.from('00000001000000010802000000', 'hex')),
        ...extra.map(data => chunk('lwBg', data)),
        chunk('IDAT', deflateSync(Buffer.from([0, red, 40, 230]))),
        ...texts.map(data => chunk('tEXt', Buffer.from(data))),
        chunk('IEND', Buffer.alloc(0)),
    ]));
}
const png = pixel(0);
const dimensions = () => ({ width: 1, height: 1 });
const metadata = bytes => ({ ...dimensions(), size: bytes.length, mime: 'image/png', digest: sha256(bytes) });
const images = (...entries) => new Map(entries.map(bytes => [sha256(bytes), bytes]));
function fixture(name = '开心立绘.png') {
    const book = newBook('同名作品');
    assignItem(book, { group: '角色立绘', name: stem(name) }, metadata(png));
    return book;
}

// Model the host's multipart names, raw path listing, and replace-by-stem behavior.
function account() {
    const files = new Map(), uploads = [];
    const request = async (url, body, signal) => {
        signal?.throwIfAborted();
        if (url.startsWith('/api/sprites/get?')) {
            const folder = new URL(url, 'https://test.invalid').searchParams.get('name');
            return Response.json([...files.keys()].filter(path => path.startsWith('/characters/' + folder + '/'))
                .map(path => ({ path: decodeURIComponent(path) + '?t=123' })));
        }
        if (!body) return files.has(url) ? new Response(files.get(url)) : new Response(null, { status: 404 });
        const upload = body instanceof FormData;
        const { name, spriteName, avatar } = upload ? Object.fromEntries(body) : body;
        if (url === '/api/sprites/upload-zip') {
            const entries = unzipSync(new Uint8Array(await avatar.arrayBuffer()));
            for (const [file, bytes] of Object.entries(entries)) files.set(spriteUrl(name, file), bytes);
            uploads.push(name);
            return Response.json({ ok: true, count: Object.keys(entries).length });
        }
        assert.equal(url, '/api/sprites/' + (upload ? 'upload' : 'delete'));
        assert.ok(!name.includes('/'));
        const base = spriteUrl(name, spriteName);
        for (const path of files.keys()) if (path.slice(0, path.lastIndexOf('.')) === base) files.delete(path);
        if (upload) {
            const path = base + avatar.name.slice(avatar.name.lastIndexOf('.'));
            files.set(path, new Uint8Array(await avatar.arrayBuffer()));
            if (name !== INDEX) uploads.push(path);
        }
        return Response.json({ ok: true });
    };
    return { open: () => createStore(request), request, files, uploads };
}

// G1: Renaming or replacing one picture must retain its reference and not
// capture the same filename in a second group (wrong art after publication).
test('G1: stable readable references, group isolation and collisions', () => {
    const book = fixture(), first = book.items[0];
    const other = assignItem(book, { group: '回忆', name: first.name }, metadata(png));
    assert.notEqual(other.key, first.key);
    const before = references(first.key);
    first.name = '新立绘';
    const replacement = assignItem(book, { replace: first.key }, { ...metadata(png), mime: 'image/webp' });
    assert.equal(replacement.id, first.id);
    assert.equal(fileName(replacement), '新立绘.webp');
    assert.deepEqual(references(replacement.key), before);
    other.key = first.key;
    assert.throws(() => validateBook(book));
    // Literal escape delimiters must not select a different picture in CSS.
    assert.notEqual(references('开心 立绘').css, references('开心_20_立绘').css);
});

async function workFile(task) {
    const book = fixture(), link = linkFor(book);
    book.local = { published: fingerprint(book) };
    book.items[0].name = '开心新版';
    book.items[0].file = 'private-file.png';
    const data = { name: '小晴', first_mes: references('开心立绘').html, extensions: { [FIELD]: link, world: '设定', custom: { keep: true } },
        character_book: { name: '设定', entries: [{ content: '角色设定' }] } };
    if (task) data.extensions['xiaobaix-tasks'] = { tasks: [task] };
    const source = pixel(35, [], ['chara\0unused', 'ccv3\0' + Buffer.from(JSON.stringify({ data, chat: 'private' })).toString('base64')]);
    const next = publication(book);
    const entries = await characterEntries(splitPortrait(source), next, { link });
    return { file: await pack(next, () => png, undefined, undefined, entries), next, data };
}

// G13: A single CharX must carry the saved card, portrait and latest gallery
// across accounts, without leaking account files or duplicating image bytes.
test('G13: CharX publication keeps the card and art together across accounts', async t => {
    const id = 'Art', blob = new Blob([pixel(12)], { type: 'image/png' });
    const task = await compileAssetTask({ id, root: 'card/' }, undefined, {
        id, commands: assetCommands(id), x: { [ASSET_FIELD]: [await summarizeAssetBlob('portrait', blob)] },
    }, async () => ({ blob }));
    const { file, next, data } = await workFile(task);
    const entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
    const card = JSON.parse(new TextDecoder().decode(entries['card.json']));
    assert.equal(card.spec, 'chara_card_v3');
    assert.equal(card.chat, undefined);
    assert.equal(card.data.first_mes, data.first_mes);
    assert.deepEqual(card.data.character_book, data.character_book);
    assert.deepEqual(card.data.extensions.custom, data.extensions.custom);
    assert.deepEqual(card.data.extensions[FIELD], linkFor(next));
    assert.equal(next.version, 2);
    assert.deepEqual(entries['assets/icon/images/main.png'], pixel(35));
    const path = 'assets/x_lwb_gallery/images/角色立绘/开心新版.png';
    assert.deepEqual(entries[path], png);
    assert.equal(card.data.assets.find(entry => entry.name === '开心立绘').uri, 'embeded://' + path);
    const incoming = await unpack(file, dimensions);
    assert.deepEqual(incoming.book, next);
    const player = account(), existing = { avatar: '小晴.png', name: '小晴' };
    let imported;
    const ctx = { characters: [existing], characterId: 0, getRequestHeaders: () => ({}),
        async getCharacters() { this.characters = [existing, structuredClone(imported)]; },
        async selectCharacterById(id) { this.characterId = id; } };
    globalThis.SillyTavern = { getContext: () => ctx };
    t.after(() => { delete globalThis.SillyTavern; });
    for (const [name, method] of Object.entries(player.open())) t.mock.method(galleryStore, name, method);
    const upload = t.mock.method(globalThis, 'fetch', async (url, { body }) => {
        if (url === '/api/settings/get') return Response.json({ world_names: [] });
        if (url === '/api/characters/get') {
            assert.deepEqual(JSON.parse(body), { avatar_url: '小晴1.png' });
            return Response.json(imported);
        }
        assert.equal(url, '/api/characters/import');
        assert.equal(body.has('preserved_name'), false);
        assert.equal(body.get('file_type'), 'charx');
        const slim = unzipSync(new Uint8Array(await body.get('avatar').arrayBuffer()));
        assert.deepEqual(Object.keys(slim).sort(), ['assets/icon/images/main.png', 'card.json']);
        const payload = JSON.parse(new TextDecoder().decode(slim['card.json']));
        imported = { avatar: '小晴1.png', data: payload.data };
        assert.deepEqual(payload.data.assets, [card.data.assets[0]]);
        assert.deepEqual(payload.data.extensions, card.data.extensions);
        const [saved] = await player.open().list(next.id);
        assert.ok(saved.local.pending);
        assert.deepEqual(portable(saved), next);
        assert.deepEqual(await player.open().read(saved, saved.items[0]), png);
        return Response.json({ file_name: '小晴1' });
    });
    const controller = new AbortController();
    const config = { signal: controller.signal, generating: () => false, creating() {} };
    await assert.rejects(installWork(undefined, incoming, { ...config, progress: () => controller.abort() }), { name: 'AbortError' });
    const writes = () => upload.mock.calls.map(call => call.arguments[0]).filter(url => url !== '/api/settings/get');
    assert.deepEqual(writes(), []);
    await installWork(undefined, incoming, { ...config, signal: new AbortController().signal });
    assert.deepEqual(writes(), ['/api/characters/import', '/api/characters/get']);
    assert.equal(active(await player.open().list(next.id)).length, 1);
    assert.equal(player.uploads.length, 1);
    assert.equal(ctx.characters[ctx.characterId].avatar, '小晴1.png');
    assert.deepEqual(existing, { avatar: '小晴.png', name: '小晴' });
    // Reload the uploaded card, not the author's original. Its HTML and API
    // should follow the replacement while the portable task keeps its pixels.
    const { document, MutationObserver } = parseHTML('<html><body>' + imported.data.first_mes + '</body></html>');
    Object.assign(globalThis, { document, MutationObserver, location: { origin: 'https://gallery.test' } });
    t.after(() => { delete globalThis.document; delete globalThis.MutationObserver; delete globalThis.location; });
    const runtime = createRuntime(() => assert.fail());
    try {
        const key = '开心立绘';
        const url = await runtime.api.url(key);
        assert.ok(url);
        assert.equal(document.querySelector('img').getAttribute('src'), url);
        const [installed] = await player.open().list(next.id), updated = structuredClone(installed);
        assignItem(updated, { replace: key }, metadata(pixel(77)));
        await player.open().save(installed, updated, images(pixel(77)));
        await ctx.getCharacters();
        const replacement = await runtime.api.get(key);
        assert.deepEqual(new Uint8Array(await replacement.arrayBuffer()), pixel(77));
        assert.notEqual(await runtime.api.url(key), url);
        assert.equal(document.querySelector('img').getAttribute('src'), await runtime.api.url(key));
        const [savedTask] = ctx.characters[ctx.characterId].data.extensions['xiaobaix-tasks'].tasks;
        const portableImage = await blobForSavedAsset(savedTask.x[ASSET_FIELD][0]);
        assert.deepEqual(new Uint8Array(await portableImage.arrayBuffer()), pixel(12));
    } finally { runtime.dispose(); }
});

// G14: A mismatched gallery or missing asset must fail before installation;
// otherwise an unrelated card could replace a player's working images.
test('G14: reject a CharX with mismatched card, reference, or portrait', async () => {
    const { file, next, data } = await workFile();
    const entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
    const damaged = Buffer.from(await file.arrayBuffer());
    const field = damaged.indexOf('custom');
    assert.ok(field >= 0);
    damaged[field] ^= 1; // Still legal JSON, but a changed extension name loses data.
    await assert.rejects(unpack(new Blob([damaged]), dimensions));
    for (const change of [
        card => { card.data.extensions[FIELD].id = newBook('另一部作品').id; },
        card => { card.data.extensions[FIELD].keys = []; },
        card => { card.data.assets[1].uri = card.data.assets[0].uri; },
    ]) {
        const card = JSON.parse(new TextDecoder().decode(entries['card.json']));
        change(card);
        await assert.rejects(unpack(new Blob([zipSync({ ...entries, 'card.json': strToU8(JSON.stringify(card)) })]), dimensions));
    }
    delete entries['assets/icon/images/main.png'];
    await assert.rejects(unpack(new Blob([zipSync(entries)]), dimensions));
    await assert.rejects(characterEntries({ card: { data }, portrait: new Blob([png]) }, next, { link: linkFor(next) }));
});

// G2: Different pixels, names and bytes survive a 100-image publication.
// A corrupt entry must be rejected before any installed pack is touched.
test('G2: publish and install 100 different PNGs across accounts', async () => {
    const book = fixture(), originals = [png];
    for (let n = 1; n < 100; n++) {
        // A valid ancillary PNG chunk can span read boundaries and contain
        // ZIP signatures. These bytes belong to the image, not the archive.
        originals.push(pixel(n, n === 1 ? [Buffer.alloc(300000), Buffer.from('504b0304504b0708', 'hex')] : []));
        assignItem(book, { name: '场景 ' + n }, metadata(originals[n]));
    }
    const file = await pack(book, (_, i) => originals[i]);
    const entries = unzipSync(new Uint8Array(await file.arrayBuffer()));
    assert.deepEqual(entries['images/角色立绘/开心立绘.png'], png);
    const parsed = await unpack(file, dimensions);
    assert.deepEqual(parsed.book, portable(book));
    assert.equal(parsed.images.size, 100);
    const repacked = await unpack(new Blob([zipSync(entries)]), dimensions);
    assert.deepEqual(new Uint8Array(await repacked.images.get(sha256(originals[1])).arrayBuffer()), originals[1]);
    const player = account();
    await player.open().save(undefined, parsed.book, parsed.images, { published: true });
    const [saved] = await player.open().list();
    assert.equal(player.uploads.length, 100);
    assert.deepEqual(portable(saved), portable(book));
    for (const [i, item] of saved.items.entries()) assert.deepEqual(await player.open().read(saved, item), originals[i]);
    entries['images/角色立绘/开心立绘.png'] = strToU8('damaged');
    await assert.rejects(unpack(new Blob([zipSync(entries)]), dimensions));
    delete entries['images/角色立绘/开心立绘.png'];
    await assert.rejects(unpack(new Blob([zipSync(entries)]), dimensions));
});

// G3: Repairing missing art or uninstalling a same-title gallery cannot
// accidentally remove files from a different work.
test('G3: independent works, repair, stale writes and uninstall', async () => {
    const user = account(), store = user.open();
    const [a, b] = await Promise.all([store.save(undefined, fixture(), images(png)), user.open().save(undefined, fixture(), images(png))]);
    assert.equal((await store.list()).length, 2);
    await store.save(a, a, images(png));
    assert.equal(user.uploads.length, 2);
    user.files.delete(imageUrl(a, a.items[0]));
    assert.deepEqual(await store.missing(a), a.items);
    const repaired = await store.save(a, a, images(png));
    assert.deepEqual(await store.read(repaired, repaired.items[0]), png);
    await assert.rejects(store.save(a, a, images(png)));
    await store.discard(repaired);
    assert.deepEqual(await user.open().read(b, b.items[0]), png);
    await store.discard(b);
    assert.equal(user.files.size, 0);
});

// G4: A failed card write cannot hide a working pack or destroy a deleted
// picture. Reload must offer the completed upload without a second upload.
test('G4: delayed binding keeps the previous revision until confirmed', async () => {
    const user = account(), store = user.open(), next = pixel(42);
    const before = await store.save(undefined, fixture(), images(png));
    const after = fixture('微笑.png');
    after.id = before.id;
    assignItem(after, { replace: '微笑' }, metadata(next));
    await assert.rejects(store.save(before, after, images(next), {
        pending: { avatar: 'a.png' },
        bind: async () => { throw new Error('offline'); },
    }));
    const records = await user.open().list(before.id);
    assert.deepEqual(active(records), [before]);
    assert.deepEqual(await store.read(before, before.items[0]), png);
    const draft = records.find(record => record.local.pending);
    let confirmed = false;
    const saved = await user.open().resume(draft, { bind: async () => { confirmed = true; } });
    assert.ok(confirmed);
    assert.deepEqual(await store.read(saved, saved.items[0]), next);
    assert.equal(user.files.has(imageUrl(before, before.items[0])), false);
    assert.equal(user.uploads.length, 2);
});

// G21: A lost response followed by a rename must not strand an upload or
// delete the artwork used by the renamed card, even with lazy-loaded cards.
test('G21: recovery distinguishes missing, renamed and unreachable cards', async t => {
    const user = account(), store = user.open(), book = fixture();
    const pending = { avatar: '原名.png' };
    await assert.rejects(store.save(undefined, book, images(png), {
        pending, bind: async () => { throw new Error('offline'); },
    }));
    const [draft] = await store.list(book.id);
    const card = { avatar: '新名.png', data: { extensions: { [FIELD]: linkFor(book) } } };
    const ctx = { characters: [card], characterId: 0, getRequestHeaders: () => ({}) };
    globalThis.SillyTavern = { getContext: () => ctx };
    t.after(() => { delete globalThis.SillyTavern; });
    let status = 500, renamed = true;
    t.mock.method(globalThis, 'fetch', async (url, { body }) => {
        if (url === '/api/characters/all') return Response.json([
            ...(status === 200 ? [{ avatar: pending.avatar, data: {} }] : []),
            ...(renamed ? [{ avatar: card.avatar, shallow: true }] : []),
        ]);
        assert.equal(url, '/api/characters/get');
        const avatar = JSON.parse(body).avatar_url;
        if (avatar === card.avatar) return Response.json(card);
        return status === 200 ? Response.json({ avatar, data: {} }) : new Response(null, { status });
    });
    t.mock.method(galleryStore, 'discard', store.discard);
    const resume = t.mock.method(galleryStore, 'resume', async book => book.local.pending.avatar);
    await assert.rejects(discardDraft(draft));
    await assert.rejects(resumeRenamed(target(), draft));
    status = 200;
    await assert.rejects(discardDraft(draft));
    assert.deepEqual(await store.read(draft, draft.items[0]), png);
    const other = { avatar: '另一张.png', data: {} };
    ctx.characters[0] = other;
    await assert.rejects(resumeRenamed(target(), draft));
    assert.equal(resume.mock.callCount(), 0);
    ctx.characters[0] = card;
    assert.equal(await resumeRenamed(target(), draft), card.avatar);
    status = 404;
    await assert.rejects(discardDraft(draft));
    assert.deepEqual(await store.read(draft, draft.items[0]), png);
    assert.equal(await resumeRenamed(target(), draft), card.avatar);
    assert.equal(draft.local.pending.avatar, pending.avatar);
    renamed = false;
    await discardDraft(draft);
    assert.equal(user.files.size, 0);
});

// G8: Editing an old local pack cannot pretend to be a newer release.
// Downloading an unchanged release must keep its version.
test('G8: only a changed publication advances the release version', async () => {
    const store = account().open();
    const before = await store.save(undefined, { ...fixture(), version: 5 }, images(png), { published: true });
    const next = structuredClone(before);
    next.items[0].name = '新名称';
    const saved = await store.save(before, next);
    assert.equal(saved.version, 5);
    assert.equal(saved.local.published, fingerprint(before));
    assert.equal(publication(saved).version, 6);
    assert.equal(publication(before).version, 5);
    assert.equal(publication(saved).items[0].file, undefined);
    assert.equal(publication(saved).local, undefined);
});

// G9: Concurrent saves based on one revision must preserve both sets of
// artwork until the author chooses, including across independent clients.
test('G9: two writers leave independent recoverable edits', async () => {
    const user = account();
    const old = await user.open().save(undefined, fixture(), images(png));
    const gate = Promise.withResolvers();
    let waiting = 0;
    const client = () => createStore(async (url, body, signal) => {
        if (body instanceof FormData && body.get('name') === INDEX && waiting < 2) {
            if (++waiting === 2) gate.resolve();
            await gate.promise;
        }
        return user.request(url, body, signal);
    });
    const a = client(), b = client();
    const left = structuredClone(old), right = structuredClone(old);
    assignItem(left, { replace: '开心立绘' }, metadata(pixel(1)));
    assignItem(right, { replace: '开心立绘' }, metadata(pixel(2)));
    const results = await Promise.allSettled([
        a.save(old, left, images(pixel(1))), b.save(old, right, images(pixel(2))),
    ]);
    assert.ok(results.some(result => result.status === 'rejected'));
    const rows = await user.open().list(old.id);
    const changes = rows.filter(row => row.local.revision !== old.local.revision);
    assert.equal(changes.length, 2);
    assert.deepEqual(new Set(changes.map(row => row.items[0].digest)), new Set([left.items[0].digest, right.items[0].digest]));
    for (const row of changes) await a.read(row, row.items[0]);
    const chosen = await b.save(changes[0], changes[0], new Map(), { resolve: rows });
    assert.deepEqual(await a.list(old.id), [chosen]);
    await a.read(chosen, chosen.items[0]);
});

// G10: Stop after one upload, reopen and repair only the missing bytes.
// Re-sending already committed images wastes bandwidth and risks lost updates.
test('G10: cancelling an installation and reselecting the same ZIP', async () => {
    const user = account(), book = fixture(), other = pixel(90);
    assignItem(book, { name: '生气' }, metadata(other));
    const input = new Map([...images(png, other)].map(([digest, bytes]) => [digest, new Blob([bytes])]));
    const controller = new AbortController();
    await assert.rejects(user.open().save(undefined, book, input, {
        signal: controller.signal, published: true, pending: { install: true },
        progress: () => controller.abort(),
    }), { name: 'AbortError' });
    const [draft] = await user.open().list();
    assert.equal(user.uploads.length, 1);
    const saved = await user.open().resume(draft, { repair: input });
    assert.equal(user.uploads.length, 2);
    assert.deepEqual(portable(saved), portable(book));
});

// G11: A failed directory scan can look like an empty directory on the
// host. Cleanup must leave confirmed art intact even then.
test('G11: loss of the index listing during cleanup preserves the confirmed work', async () => {
    const user = account();
    const before = await user.open().save(undefined, fixture(), images(png));
    const edited = structuredClone(before);
    assignItem(edited, { replace: '开心立绘' }, metadata(pixel(12)));
    let uploads = 0, scans = 0, warning;
    const store = createStore(async (url, body, signal) => {
        if (body instanceof FormData && body.get('name') === INDEX) uploads++;
        if (uploads === 2 && url.endsWith('name=' + INDEX) && ++scans >= 2) return Response.json([]);
        return user.request(url, body, signal);
    });
    const saved = await store.save(before, edited, images(pixel(12)), { warn: error => { warning = error; } });
    assert.ok(warning);
    assert.deepEqual(await user.open().list(), [saved]);
    assert.deepEqual(await user.open().read(saved, saved.items[0]), pixel(12));
    await user.open().discard(saved);
    assert.equal(user.files.size, 0);
});

// G12: Retrying an interrupted assistant batch must reuse the original
// workspace files, upload only missing bytes and preserve the old references.
test('G12: assistant retries a batch after reopening the workspace', async t => {
    const user = account(), book = fixture(), avatar = 'author.png';
    assignItem(book, { name: '生气' }, metadata(png));
    const saved = await user.open().save(undefined, book, images(png));
    const keys = saved.items.map(item => item.key);
    const card = { avatar, name: book.title, data: { extensions: { [FIELD]: { id: book.id, version: 1, keys } } } };
    globalThis.SillyTavern = { getContext: () => ({ characters: [card], characterId: 0 }) };
    globalThis.Image = class {
        naturalWidth = 1;
        naturalHeight = 1;
        async decode() {}
    };
    t.after(async () => {
        delete globalThis.SillyTavern;
        delete globalThis.Image;
        await db.delete();
    });
    for (const [name, method] of Object.entries(user.open())) t.mock.method(galleryStore, name, method);
    const batch = keys.map((key, i) => ({ key, sourcePath: 'local/actor-' + i + '.png' }));
    await writeWorkspaceImages(batch.map(({ sourcePath }, i) => ({ path: sourcePath, blob: new Blob([pixel(i + 1)], { type: 'image/png' }) })));
    const args = { avatar, action: 'replace', images: batch, mode: 'original' };
    const controller = new AbortController();
    await assert.rejects(runGallery(args, { signal: controller.signal, progress(done, _total, sizes) {
        if (!sizes && done === 1) controller.abort();
    } }), { name: 'AbortError' });
    const status = await runGallery({ action: 'check' });
    assert.equal(status.pending, true);
    assert.equal(status.ready, false);
    assert.equal(user.uploads.length, 2);
    db.close();
    await db.open();
    const result = await runGallery(args);
    assert.deepEqual(result.items.map(item => item.key), keys);
    assert.equal(user.uploads.length, 3);
    const [after] = await user.open().list();
    for (const [i, item] of after.items.entries()) assert.deepEqual(await user.open().read(after, item), pixel(i + 1));
    assert.equal((await runGallery({ action: 'check' })).ready, true);
});

// G15: Ordinary cards, third-party archives and failed probes must reach
// SillyTavern once, without gallery requests, warnings or reading PNG/JSON.
test('G15: native imports are transparent outside gallery CharX', async t => {
    const input = new EventTarget(), received = [];
    const original = files => received.push(files);
    const drop = { onDropCallback: original };
    const requests = t.mock.method(globalThis, 'fetch', () => assert.fail('unexpected request'));
    const notice = t.mock.fn();
    globalThis.toastr = { info: notice, warning: notice, error: notice };
    const disconnect = connectImports(input, drop, () => false);
    t.after(() => { disconnect(); delete globalThis.toastr; });
    input.addEventListener('change', () => received.push(input.files));
    const ordinary = ['卡.PNG', '卡.json', '卡.yaml', '卡.byaf'].map(name => new File([png], name));
    const reads = ordinary.map(file => t.mock.method(file, 'slice'));
    input.files = ordinary;
    input.dispatchEvent(new Event('change'));
    drop.onDropCallback(ordinary);
    assert.equal(received[0], ordinary);
    assert.equal(received[1], ordinary);
    const external = new File([zipSync({ 'card.json': strToU8('{}'), 'manifest.json': strToU8('{"format":"other"}') })], '作品.charx');
    const unknown = new File(['not a zip'], '未知.CHARX');
    const mixed = [ordinary[0], external, unknown, ordinary[1]];
    await drop.onDropCallback(mixed);
    assert.equal(received.length, 3);
    assert.equal(received[2].length, mixed.length);
    for (const [i, file] of mixed.entries()) assert.equal(received[2][i], file);
    for (const read of reads) assert.equal(read.mock.callCount(), 0);
    assert.equal(notice.mock.callCount(), 0);
    assert.equal(requests.mock.callCount(), 0);
    disconnect();
    assert.equal(drop.onDropCallback, original);
    input.files = mixed;
    input.dispatchEvent(new Event('change'));
    assert.equal(received[3], mixed);
});

// G16: Native files must finish before our uploads, even when gallery files
// are corrupt or declined. A failed gallery must not lose a sibling card.
test('G16: mixed picker and drop batches isolate gallery work', async t => {
    const { file, next } = await workFile();
    const work = new File([file], '改过文件名.CHARX');
    const entries = unzipSync(new Uint8Array(await work.arrayBuffer()));
    const manifest = JSON.parse(new TextDecoder().decode(entries['manifest.json']));
    const invalid = ['id', 'version'].map(field => {
        const book = { ...manifest.book, [field]: null };
        return new File([zipSync({ ...entries, 'manifest.json': strToU8(JSON.stringify({ ...manifest, book })) })], field + '.charx');
    });
    entries['assets/x_lwb_gallery/images/角色立绘/开心新版.png'] = pixel(77);
    const broken = new File([zipSync(entries)], '损坏.charx');
    const json = new File(['{}'], '普通.json'), image = new File([png], '普通.png');
    const external = new File([zipSync({ 'card.json': strToU8('{}') })], '第三方.charx');
    const nativeDrop = t.mock.fn();
    const player = account(), input = new EventTarget(), drop = { onDropCallback: nativeDrop };
    for (const [name, method] of Object.entries(player.open())) t.mock.method(galleryStore, name, method);
    const warn = t.mock.fn(), decline = t.mock.fn(() => false), tags = t.mock.fn();
    const decoded = t.mock.fn(), finished = Promise.withResolvers();
    const skipped = { avatar: '跳过导入.png', data: { extensions: { world: '设定（2）' } } };
    const lazy = { shallow: true, avatar: skipped.avatar, data: { extensions: { fav: false } } };
    const saved = [], opened = [];
    let refreshes = 0;
    const ctx = { characters: [lazy], getRequestHeaders: () => ({}),
        async getCharacters() { refreshes++; this.characters = [...structuredClone(saved), lazy]; },
        async selectCharacterById(id) { this.characterId = id; opened.push(this.characters[id].avatar); } };
    globalThis.SillyTavern = { getContext: () => ctx };
    const cards = [];
    t.mock.method(globalThis, 'fetch', async (url, { body }) => {
        if (url === '/api/settings/get') return Response.json({ world_names: ['设定'] });
        if (url === '/api/characters/get') return Response.json([skipped, ...saved].find(card => card.avatar === JSON.parse(body).avatar_url));
        assert.equal(url, '/api/characters/import');
        cards.push(unzipSync(new Uint8Array(await body.get('avatar').arrayBuffer())));
        const name = '新卡' + cards.length;
        const { data } = JSON.parse(new TextDecoder().decode(cards.at(-1)['card.json']));
        saved.push({ avatar: name + '.png', data });
        return Response.json({ file_name: name });
    });
    globalThis.window = { confirm: decline };
    globalThis.toastr = { info: t.mock.fn(), warning: warn, success: () => finished.resolve() };
    globalThis.Image = class {
        naturalWidth = 1;
        naturalHeight = 1;
        decode = decoded;
    };
    globalThis.DataTransfer = class {
        files = [];
        items = { add: value => this.files.push(value) };
    };
    const handoff = Promise.withResolvers(), release = Promise.withResolvers();
    const disconnect = connectImports(input, drop, () => false, {
        importTags: tags,
        notifyPicker(picker) { handoff.resolve(picker.files); return release.promise; },
    });
    t.after(() => {
        disconnect();
        delete globalThis.DataTransfer;
        delete globalThis.Image;
        delete globalThis.toastr;
        delete globalThis.window;
        delete globalThis.SillyTavern;
    });
    input.files = [broken, image, ...invalid, work, external, json];
    input.dispatchEvent(new Event('change'));
    assert.deepEqual(await handoff.promise, [image, external, json]);
    assert.equal(decoded.mock.callCount(), 0);
    assert.equal(player.uploads.length, 0);
    release.resolve();
    await finished.promise;
    assert.equal(warn.mock.callCount(), 3);
    assert.equal(cards.length, 1);
    assert.deepEqual(Object.keys(cards[0]).sort(), ['assets/icon/images/main.png', 'card.json']);
    const [installed] = await player.open().list(next.id);
    assert.deepEqual(portable(installed), next);
    // Only the last successful work can start scripts or open a lorebook
    // dialog. Neither the installed book nor a sibling may share its name.
    await drop.onDropCallback([work, work, broken]);
    assert.equal(cards.length, 3);
    assert.equal(tags.mock.callCount(), 3);
    assert.equal(refreshes, 2);
    assert.deepEqual(opened, ['新卡1.png', '新卡3.png']);
    // Overlapping drops must reserve independently of the timing of the
    // host refresh. Include a lazy 1.14 row with an uninstalled namesake.
    await Promise.all([drop.onDropCallback([work]), drop.onDropCallback([work])]);
    const names = saved.map(card => card.data.extensions.world);
    assert.equal(cards.length, 5);
    assert.equal(new Set(['设定', skipped.data.extensions.world, ...names]).size, 7);
    assert.deepEqual(saved.map(card => card.data.character_book.name), names);
    assert.equal(player.uploads.length, 1);
    assert.equal(decline.mock.callCount(), 0);
    const changed = structuredClone(installed);
    changed.items[0].name = '保留我的修改';
    const mine = await player.open().save(installed, changed);
    await drop.onDropCallback([json, work]);
    assert.equal(decline.mock.callCount(), 1);
    assert.deepEqual(await player.open().list(next.id), [mine]);
    assert.equal(cards.length, 5);
    assert.equal(nativeDrop.mock.callCount(), 1);
    assert.deepEqual(nativeDrop.mock.calls[0].arguments[0], [json]);
    assert.equal(warn.mock.callCount(), 4);
});

// G18: A failed, ambiguous or mismatched character creation must leave the
// original gallery usable. Finishing just the pictures must never create a duplicate.
test('G18: keep the previous gallery until character readback succeeds', async t => {
    const { file, next } = await workFile();
    const incoming = await unpack(file, dimensions);
    const player = account(), old = structuredClone(next), original = pixel(16);
    old.version--;
    assignItem(old, { replace: old.items[0].key }, metadata(original));
    const saved = await player.open().save(undefined, old, images(original));
    for (const [name, method] of Object.entries(player.open())) t.mock.method(galleryStore, name, method);
    globalThis.SillyTavern = { getContext: () => ({ characters: [], getRequestHeaders: () => ({}) }) };
    t.after(() => { delete globalThis.SillyTavern; });
    const config = { signal: new AbortController().signal, generating: () => false, creating() {} };
    let failure, attempts = 0;
    t.mock.method(globalThis, 'fetch', async url => {
        if (url === '/api/settings/get') return Response.json({ world_names: [] });
        if (url === '/api/characters/get') return Response.json({ avatar: '新卡.png', data: { extensions: { [FIELD]: linkFor(old) } } });
        attempts++;
        if (failure === 'offline') throw new TypeError();
        return Response.json(failure === 'refused' ? { error: true } : { file_name: '新卡' });
    });
    for (failure of ['refused', 'offline', 'mismatch']) {
        await assert.rejects(installWork(saved, incoming, config), error => (error instanceof CheckCharacterError) === (failure !== 'refused'));
        const rows = await player.open().list(next.id);
        assert.deepEqual(active(rows), [saved]);
        assert.deepEqual(await player.open().read(saved, saved.items[0]), original);
        assert.equal(rows.length, 2);
    }
    await installBook(saved, next, incoming.images);
    assert.equal(attempts, 3);
    assert.equal(player.uploads.length, 2);
    const [after] = await player.open().list(next.id);
    assert.deepEqual(portable(after), next);
    assert.deepEqual(await player.open().read(after, after.items[0]), png);
});

// G19: Reject an incompatible repair before it can displace working artwork.
test('G19: repairs require the right work, minimum version and all references', () => {
    const book = fixture(), link = linkFor(book);
    assert.throws(() => assertRepair(fixture(), link));
    assert.throws(() => assertRepair(book, { ...link, version: 2 }));
    book.version = 2;
    assertRepair(book, link);
    book.items[0].key = '替换了引用';
    assert.throws(() => assertRepair(book, link));
});

// G20: A worldbook edit can live outside the card until a native save. Never
// publish an obsolete book or overwrite another client's card from a stale form.
test('G20: publication requires a confirmed save and the current worldbook', async t => {
    const avatar = '小晴.png', world = '设定';
    const entry = { uid: 3, key: ['晴'], content: '更新后的设定', constant: false, keysecondary: ['雨'],
        selective: true, order: 4, position: 0, probability: 70, useProbability: true, extensions: { custom: '保留' } };
    let live = entry;
    const snapshot = content => {
        const data = { name: '小晴', alternate_greetings: ['一\r\n二'], extensions: { world, fav: true },
            character_book: embeddedWorld(world, { 3: { ...entry, content } }) };
        return { avatar, data, json_data: JSON.stringify({ data }) };
    };
    let stored = snapshot('旧设定');
    const listeners = new Set();
    const ctx = { characters: [stored], characterId: 0, getRequestHeaders: () => ({}),
        eventTypes: { CHARACTER_EDITED: 'edited' },
        eventSource: { on: (_, fn) => listeners.add(fn), removeListener: (_, fn) => listeners.delete(fn) } };
    globalThis.SillyTavern = { getContext: () => ctx };
    const elements = { avatar_url: { value: avatar }, world: { value: world }, json_data: { value: stored.json_data },
        first_mes: { value: '' }, tags: { value: '天气,  晴天, ' } };
    globalThis.document = { getElementById: () => ({ elements, getAttribute: () => 'editcharacter' }) };
    t.after(() => { delete globalThis.SillyTavern; delete globalThis.document; });
    t.mock.method(globalThis, 'fetch', async url => {
        if (url === '/api/worldinfo/get') return Response.json({ entries: { 3: live } });
        assert.equal(url, '/api/characters/export');
        const data = structuredClone(stored.data);
        data.extensions.fav = false;
        return new Response(pixel(35, [], ['ccv3\0' + Buffer.from(JSON.stringify({ data })).toString('base64')]));
    });
    const save = content => () => {
        stored = snapshot(content);
        stored.data.tags = ['天气', '晴天'];
        stored.json_data = JSON.stringify({ data: stored.data });
        const character = ctx.characters[0] = structuredClone(stored);
        character.data.extensions['xiaobaix-tasks'] = { tasks: [] };
        for (const listener of listeners) listener({ detail: { character } });
    };
    const cache = new Map();
    const publish = write => publicationSource(structuredClone(stored), undefined, write, cache);
    const unsafeSave = t.mock.fn();
    stored.avatar = elements.avatar_url.value = '小晴.png2.png';
    await assert.rejects(publish(unsafeSave));
    assert.equal(unsafeSave.mock.callCount(), 0);
    stored.avatar = elements.avatar_url.value = avatar;
    await assert.rejects(publish(() => {}));
    await assert.rejects(publish(save('旧设定')));
    // The cache and disk agree but the host returned an older embedded copy.
    for (const change of [{ constant: true }, { keysecondary: ['雪'] }, { order: 0 }, { probability: 0 },
        { useProbability: false }, { selectiveLogic: 2 }, { position: 4 }, { triggers: ['normal'] },
        { extensions: { custom: '更新' } }]) {
        live = { ...entry, ...change };
        await assert.rejects(publish(save(entry.content)));
    }
    live = entry;
    cache.set(world, { entries: { 3: { ...entry, content: '正在编辑' } } });
    await assert.rejects(publish(save(entry.content)));
    cache.set(world, { entries: { 3: entry } });
    ctx.characters[0].data.alternate_greetings[0] = '一\n二';
    const source = await publish(save(entry.content));
    assert.equal(source.card.data.extensions['xiaobaix-tasks'], undefined);
    assert.equal(source.card.data.character_book.entries[0].content, entry.content);
    // A successful HTTP status and edit event can both describe the old PNG.
    elements.first_mes.value = '未写入的新开场白';
    await assert.rejects(publish(save(entry.content)));
    elements.first_mes.value = '';
    ctx.characters[0].data.alternate_greetings.push('新开场白');
    await assert.rejects(publish(save(entry.content)));
    assert.equal(listeners.size, 0);
    const write = t.mock.fn();
    elements.json_data.value = JSON.stringify({ data: { extensions: { 'xiaobaix-tasks': { tasks: [{ id: 'old' }] } } } });
    await assert.rejects(publish(write));
    elements.json_data.value = stored.json_data;
    stored = snapshot('另一台设备的设定');
    await assert.rejects(publish(write));
    assert.equal(write.mock.callCount(), 0);
});

// G21: A stopped import must keep the old work usable and resume from
// verified originals after reload. Losing a draft or leaking artwork to a
// second account would force a repeat install or expose private assets.
test('G21: local import, reopen, resume and account isolation', async t => {
    const server = account();
    const first = openLibrary('player-a'), second = openLibrary('player-b');
    t.after(async () => { await first.close(); await second.close(); });
    const open = device => createLibrary(device, server.open(), assert.fail);
    const library = open(first);
    const book = fixture();
    const before = await library.save(undefined, book, images(png));
    const next = structuredClone(book);
    const changed = pixel(23), additional = pixel(16);
    assignItem(next, { replace: next.items[0].key }, metadata(changed));
    assignItem(next, { name: '窗外' }, metadata(additional));
    const file = await pack(next, (item, i) => [changed, additional][i]);
    const inspect = t.mock.fn(dimensions);
    const incoming = await unpack(file, inspect, undefined, undefined, undefined, true);
    const controller = new AbortController();
    await assert.rejects(library.save(before, next, incoming.images, {
        pending: { install: true }, published: true, signal: controller.signal,
        progress(done) { if (done === 1) controller.abort(); },
    }), { name: 'AbortError' });
    assert.equal(inspect.mock.callCount(), 1);
    await first.close();
    const reopened = open(first);
    const [old, draft] = await reopened.list(book.id);
    assert.deepEqual(await reopened.read(old, old.items[0]), png);
    assert.deepEqual(await open(second).list(book.id), []);
    const retry = await unpack(file, inspect, undefined, undefined, undefined, true);
    const saved = await reopened.resume(draft, { repair: retry.images });
    assert.equal(inspect.mock.callCount(), 2);
    assert.deepEqual(portable(saved), next);
    assert.deepEqual(await reopened.read(saved, saved.items[1]), additional);
    assert.equal(server.files.size, 0);
    const synced = await reopened.sync(saved);
    assert.equal(server.uploads.length, 1);
    const other = open(second);
    const [remote] = await other.list(book.id);
    assert.deepEqual(await other.read(remote, remote.items[0]), changed);
    const filename = spriteUrl('LWB_' + book.id, remote.items[0].file);
    server.files.set(filename, png);
    await assert.rejects(reopened.release(synced));
    assert.deepEqual(await reopened.read(synced, synced.items[0]), changed);
    server.files.set(filename, changed);
    await reopened.release(synced);
    assert.deepEqual(await first.keys('images', book.id), []);
    assert.deepEqual(await reopened.read(synced, synced.items[0]), changed);
});

// G22: Replacing artwork must keep the original recoverable on this
// device without leaking history, prompts or private filenames in exports.
test('G22: local history, metadata stripping, reference checks and cleanup', async t => {
    const device = openLibrary('author-history');
    t.after(() => device.close());
    const library = createLibrary(device, account().open(), assert.fail);
    const book = fixture(), item = book.items[0];
    const original = await library.save(undefined, book, images(png));
    const text = pixel(80, [], ['prompt\0private']);
    assignItem(book, { replace: item.key }, metadata(text));
    const saved = await library.save(original, book, images(text));
    const [old] = saved.local.history;
    assert.deepEqual(await library.read(saved, old), png);
    assert.deepEqual(portable(saved), book);
    const data = await outputImage(saved.items[0], text, { strip: true });
    assert.deepEqual(data.bytes, pixel(80));
    assert.equal(inspectArtwork(text, item.mime).info.metadata, true);
    assert.deepEqual(await library.read(saved, saved.items[0]), text);
    const usage = referencesIn(saved, { description: references(item.key).html,
        examples: [references('雨天').background, 'xiaobaixCardGallery.url(name)'] });
    assert.equal(usage.found.get(item.key), 1);
    assert.deepEqual(usage.missing, ['雨天']);
    assert.equal(usage.dynamic, true);
    await library.clearHistory(saved);
    const [latest] = await library.list(book.id);
    assert.equal(latest.local.history.length, 0);
    await assert.rejects(library.read(latest, old));
    assert.deepEqual(await library.read(latest, latest.items[0]), text);
});

// G23: A second tab or a retry after a lost response must not create a
// second character. The already installed pictures must remain recoverable.
test('G23: an interrupted character creation reserves the draft across reloads', async t => {
    const device = openLibrary('interrupted-character');
    t.after(() => device.close());
    const library = createLibrary(device, account().open(), assert.fail);
    const book = fixture();
    const sent = t.mock.fn();
    const beforeCommit = async claim => {
        if (!await claim()) throw new Error('already attempted');
        sent();
        throw new Error('lost response');
    };
    await assert.rejects(library.save(undefined, book, images(png), { pending: { install: true }, beforeCommit }));
    await device.close();
    const [draft] = await library.list(book.id);
    await assert.rejects(library.resume(draft, { beforeCommit }));
    assert.equal(sent.mock.callCount(), 1);
    const saved = await library.resume(draft);
    assert.deepEqual(await library.read(saved, saved.items[0]), png);
});
