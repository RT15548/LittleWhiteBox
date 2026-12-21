import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

export function useLocalSamples(t) {
    const seen = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const path = /^scripts\/extensions\/third-party\/LittleWhiteBox\/modules\/tts\/studio\/sounds\/(knock|open|close|fear-female|fear-male)\.wav\?v=([a-f0-9]{12})$/;
        const match = path.exec(url);
        assert.ok(match, 'only bundled same-origin assets are allowed');
        assert.equal(init.mode, 'same-origin');
        assert.equal(init.redirect, 'error');
        const data = await readFile(new URL('../studio/sounds/' + match[1] + '.wav', import.meta.url));
        assert.equal(createHash('sha256').update(data).digest('hex').slice(0, 12), match[2]);
        seen.push(match[1]);
        return new Response(data, { headers: { 'Content-Type': 'audio/wav' } });
    });
    return seen;
}
