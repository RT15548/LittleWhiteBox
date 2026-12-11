import assert from 'node:assert/strict';
import { test } from 'node:test';
import { observeSourceSave } from '../data/source-save-receipt.js';

// A false acknowledgement could authorize deletion of paid vectors.
test('only the matching character or group save with a positive server receipt may authorize a move', async t => {
    let reply;
    const original = t.mock.method(globalThis, 'fetch', () => Promise.resolve(new Response(reply)));
    const expected = { storySummary: { sourceOperations: [{ id: 'move' }] }, stateAtoms: [], l0Index: {} };
    const chatMetadata = { extensions: { LittleWhiteBox: expected } };
    for (const groupId of [null, 'group']) {
        const ctx = { groupId, chatId: 'scoped', hostChatId: 'file', chatMetadata,
            characters: [{ name: 'C', chat: 'file', avatar: 'one.png' }], characterId: 0 };
        const endpoint = groupId ? '/api/chats/group/save' : '/api/chats/save';
        const body = { ...(groupId ? { id: 'file' } : { ch_name: 'C', file_name: 'file' }),
            chat: [{ chat_metadata: chatMetadata, user_name: 'unused' }], ...(!groupId && { avatar_url: 'one.png' }), force: false };
        for (const [request, response, allowed] of [
            [body, '{"ok":true}', true], [body, '{}', false], [body, 'invalid json', false],
            [{ ...body, ...(groupId ? { id: 'other' } : { avatar_url: 'other.png' }) }, '{"ok":true}', false],
            [{ ...body, chat: [{ chat_metadata: {}, user_name: 'unused' }] }, '{"ok":true}', false],
            [new Uint8Array(8), '{"ok":true}', false],
        ]) {
            reply = response;
            const receipt = observeSourceSave(ctx, structuredClone(expected));
            try {
                assert.equal(observeSourceSave(ctx, expected), null);
                const hostResponse = await fetch(endpoint, { method: 'POST', body: request instanceof Uint8Array ? request : JSON.stringify(request) });
                assert.equal(await receipt.accepted() === true, allowed);
                assert.equal(await hostResponse.text(), reply);
            } finally { receipt.close(); }
            assert.equal(globalThis.fetch, original);
        }
    }
});
