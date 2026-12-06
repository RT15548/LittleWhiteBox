import assert from 'node:assert/strict';
import test from 'node:test';
import { readTextPreview, splitSourceLines } from '../runtime/text-preview.js';

// Read must return the actual last lines, including over stream chunk boundaries;
// wrong source evidence can make the assistant edit the wrong place.
test('streaming Read keeps the actual tail for CR, LF and split CRLF', async () => {
    const encode = new TextEncoder();
    const chunks = ['x\r'.repeat(60000), 'one\r', '\ntwo\r', 'three\nfour'];
    const response = new Response(new ReadableStream({ start(controller) {
        for (const chunk of chunks) controller.enqueue(encode.encode(chunk));
        controller.close();
    } }));
    const result = await readTextPreview(response, { lineLimit: 4, extraLines: 0, charLimit: 51200, lineChars: 2000, tail: true, assertCurrent() {} });
    assert.deepEqual(splitSourceLines(result.text), ['one', 'two', 'three', 'four']);
    assert.equal(result.hasMoreBefore, true);
});
