import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { createRuntime } from '../runtime.js';
import { assignItem, FIELD, newBook, references } from '../model.js';
import { edit, store, target } from '../service.js';
import { newFilename } from '../sprites.js';

// G6: The public API and HTML bindings must agree after replacement and
// clearing a pack, and a delayed lookup must not show a different card's art.
test('G6: current-card lookup, live replacement, missing images and late reads', async t => {
    const key = '开心立绘', book = newBook('艾琳');
    const item = assignItem(book, { name: key, group: '立绘' }, {
        mime: 'image/png', digest: 'a'.repeat(64), size: 10, width: 1, height: 1,
    });
    item.file = newFilename(item);
    const ctx = { characterId: 0, characters: [{ avatar: 'a.png', data: { extensions: {
        [FIELD]: { id: book.id, version: 1, keys: [key] },
    } } }, { avatar: 'b.png' }] };
    const { document, MutationObserver } = parseHTML('<html><body>' + references(key).html + '</body></html>');
    for (const [name, value] of Object.entries({ document, MutationObserver, location: { origin: 'https://gallery.test' },
        SillyTavern: { getContext: () => ctx } })) {
        const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
        Object.defineProperty(globalThis, name, { value, configurable: true });
        t.after(() => {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor);
            else delete globalThis[name];
        });
    }
    let installed = true;
    t.mock.method(store, 'list', async () => installed ? [book] : []);
    t.mock.method(store, 'missing', async () => []);
    const runtime = createRuntime(() => assert.fail());
    const gallery = runtime.api;
    try {
        runtime.reset();
        const url = await gallery.url('开心立绘');
        assert.ok(url);
        assert.equal(document.querySelector('img').getAttribute('src'), url);
        assert.equal((await gallery.list({ group: '立绘' }))[0].key, key);
        item.digest = 'b'.repeat(64);
        item.file = newFilename(item);
        runtime.reset();
        assert.notEqual(await gallery.url(key), url);
        assert.equal(document.querySelector('img').getAttribute('src'), await gallery.url(key));
        installed = false;
        runtime.reset();
        assert.deepEqual((await gallery.getStatus()).missing, [key]);
        assert.equal(await gallery.has(key), false);
        assert.ok(!document.querySelector('img').hasAttribute('src'));
        installed = true;
        runtime.reset();
        const stale = gallery.url(key);
        ctx.characterId = 1;
        runtime.reset();
        await assert.rejects(stale);
        assert.equal(await gallery.url(key), undefined);
    } finally { runtime.dispose(); }
});

// G7: Replacing a picture must never rewrite the card. Changing characters
// during preparation must not install the batch under the next character.
test('G7: replacement writes only to the account; stale targets are rejected', async t => {
    const book = newBook('艾琳');
    const info = { mime: 'image/png', digest: 'a'.repeat(64), size: 10, width: 1, height: 1 };
    const { key } = assignItem(book, { name: '开心立绘' }, info);
    const ctx = { characterId: 0, characters: [{ name: book.title, avatar: 'a.png', data: { extensions: {
        [FIELD]: { id: book.id, version: 1, keys: [key] },
    } } }, { avatar: 'b.png' }] };
    const before = structuredClone(ctx.characters);
    globalThis.SillyTavern = { getContext: () => ctx };
    t.after(() => { delete globalThis.SillyTavern; });
    const writes = t.mock.method(store, 'save', async (_previous, next, _images, options) => {
        assert.equal(options.pending.avatar, undefined);
        return next;
    });
    const owner = target();
    const replacement = draft => assignItem(draft, { replace: key }, { ...info, digest: 'b'.repeat(64) });
    const saved = await edit(owner, book, replacement);
    assert.notEqual(saved.book.items[0].digest, book.items[0].digest);
    assert.deepEqual(ctx.characters, before);
    await assert.rejects(edit(owner, saved.book, draft => {
        ctx.characterId = 1;
        return replacement(draft);
    }));
    assert.equal(writes.mock.callCount(), 1);
});
