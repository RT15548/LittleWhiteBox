import assert from 'node:assert/strict';
import test from 'node:test';
import { extractSpeakText } from '../tts-text.js';
import { createPcmStreamAudio } from '../pcm-stream-audio.js';

// A whitelist with no matches must not send the unfiltered chat to a provider.
test('read-only filtering never falls back to the whole reply', () => {
    const text = 'private <read>dialogue</read> private';
    for (const readRanges of [[], [{ start: ' ', end: '' }], [{ start: '<other>', end: '</other>' }]]) {
        assert.equal(extractSpeakText(text, { readRangesEnabled: true, readRanges }), '');
    }
    const readRanges = [{ start: ' ', end: '' }, { start: '<read>', end: '</read>' }];
    assert.equal(extractSpeakText(text, { readRangesEnabled: true, readRanges }), 'dialogue');
    assert.equal(extractSpeakText(text, { readRangesEnabled: false, readRanges }), text);
});

// When the network stalls, the next two chunks must still play in order.
test('PCM chunks do not overlap after the player runs out of audio', async t => {
    let now = 0;
    const starts = [];
    const original = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
    globalThis.AudioContext = function () {
        return {
            state: 'running',
            get currentTime() { return now; },
            resume: async () => {},
            close: async () => {},
            createBuffer: (_channels, count, rate) => ({
                duration: count / rate, getChannelData: () => new Float32Array(count),
            }),
            createBufferSource: () => ({
                playbackRate: {}, connect() {}, disconnect() {}, stop() {},
                start: when => starts.push(when),
            }),
        };
    };
    t.after(() => {
        if (original) Object.defineProperty(globalThis, 'AudioContext', original);
        else delete globalThis.AudioContext;
    });
    const audio = createPcmStreamAudio(24000);
    t.after(() => audio.dispose());
    await audio.play();
    audio.append(new Uint8Array(4800));
    now = 1;
    audio.append(new Uint8Array(9600));
    assert.equal(audio.currentTime, 0.1);
    audio.append(new Uint8Array(4800));
    assert.deepEqual(starts, [0, 1, 1.2]);
});
