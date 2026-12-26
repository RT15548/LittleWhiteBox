import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { installedHostRoot } from '../../../scripts/host/official.mjs';
import { pack } from '../archive.js';
import { newBook } from '../model.js';
import { connectImports } from '../native-import.js';

const source = pathToFileURL(path.join(installedHostRoot(), 'public/scripts/dragdrop.js'));
// eslint-disable-next-line no-unsanitized/method -- the test runner selects the verified SillyTavern checkout.
const { DragAndDropHandler } = await import(source.href);

// G17: The actual host must filter only character drops, never attachments.
// A changed callback contract could silently import broken cards or lose files.
test('G17: host character and attachment drops stay independent', async t => {
    const targets = new Map();
    globalThis.document = { body: {} };
    globalThis.$ = () => ({
        addClass() {}, removeClass() {},
        on(type, selector, callback) {
            if (type === 'drop') targets.set(callback ? selector : 'body', callback ?? selector);
        },
    });
    const skipped = Promise.withResolvers();
    const warn = t.mock.fn(() => skipped.resolve());
    globalThis.toastr = { warning: warn };
    t.after(() => {
        delete globalThis.toastr;
        delete globalThis.$;
        delete globalThis.document;
    });
    const batches = [], attachments = [];
    const handoff = new Promise(resolve => {
        const character = new DragAndDropHandler('body', files => {
            batches.push(files);
            resolve();
        });
        new DragAndDropHandler('#form_sheld', files => attachments.push(files));
        t.after(connectImports(null, character, () => false));
    });
    const broken = await pack(newBook('缺头像'), undefined, undefined, undefined,
        new Map([['card.json', new TextEncoder().encode('{}')]]));
    const work = new File([broken], '作品.charx'), ordinary = new File(['{}'], '普通.json');
    const event = { preventDefault() {}, stopPropagation() {}, originalEvent: { dataTransfer: { files: [work, ordinary] } } };
    targets.get('#form_sheld')(event);
    assert.deepEqual(attachments, [[work, ordinary]]);
    targets.get('body')(event);
    await Promise.all([handoff, skipped.promise]);
    assert.deepEqual(batches, [[ordinary]]);
    assert.equal(warn.mock.callCount(), 1);
});
