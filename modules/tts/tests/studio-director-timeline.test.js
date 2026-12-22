import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { eventTime, lineEvents, loopBuffer, previousLoops, trackFor } from '../studio/sound-timeline.js';
import { soundLibrary } from '../studio/sound-library.js';
import { encodeWav } from '../studio/recordings/export.js';
import { splitParagraph } from '../studio/segments.js';
import { parseDialogue, projectDialogue } from '../studio/agent/dialogue.js';

test('anchors refer to the spoken lyric and fire within the current take, even after editing its duration', () => {
    for (let n = 1; n <= 80; n++) {
        const text = '[panting]别出声，[break][emphasis]外面有人。';
        const duration = n / 5;
        const event = { kind: 'once', anchor: '外面', offsetMs: n * 8 };
        const time = eventTime(event, text, duration);
        assert.ok(Math.abs(time - (duration * 4 / 9 + n * .008)) < 1e-9);
        assert.ok(eventTime({ ...event, offsetMs: 600000 }, text, duration) < duration);
        assert.deepEqual(lineEvents({ text, sounds: [event, { cue: 'breath' }] }, duration).map(e => e.ordinal), [1, 0]);
    }
});

test('jump reconstruction keeps independent loops without replaying a short effect or an expired assignment', () => {
    const events = [{ speaker: '兰', cue: 'panting' }, { speaker: '明', cue: 'breath' }, { cue: 'search' },
        { kind: 'once', cue: 'search' }, { speaker: '明', cue: 'stop' }, { speaker: '兰', durationMs: 900, cue: 'breath' }];
    for (let i = 0; i < 6 ** 4; i++) {
        const seq = Array.from({ length: 4 }, (_, k) => events[Math.floor(i / (6 ** k)) % 6]);
        const plan = previousLoops(seq.map(e => ({ sounds: [e] })), seq.length);
        for (const who of ['兰', '明', undefined]) {
            const expected = seq.findLast(e => e.speaker === who && e.kind !== 'once');
            const track = who ? 'role:' + who : 'scene';
            assert.equal(plan.get(track)?.cue, expected?.durationMs || expected?.cue === 'stop' ? undefined : expected?.cue);
        }
        assert.equal(plan.has('effect'), false);
    }
});

test('long speech consumes a lead-in and an anchored effect exactly once', () => {
    const event = { kind: 'once', anchor: '敲门' };
    for (const len of [801, 1200, 2000, 3210]) {
        const rows = splitParagraph({ text: '啊'.repeat(len) + '敲门了。', leadCue: 'oho', sounds: [event] });
        assert.equal(rows.filter(r => r.leadCue).length, 1);
        assert.deepEqual(rows.flatMap(r => r.sounds || []), [event]);
        assert.equal(rows.at(-1).sounds[0], event);
    }
});

test('a first appearance can request a personal loop and reuse it on a later line in the same chat', async () => {
    const segments = [{ line: 1, type: '话语', speaker: '青年甲', voiceHint: '青年音', text: '先走吧。', sounds: [{ cue: 'breath' }] }];
    const [row] = parseDialogue(JSON.stringify({ segments }), projectDialogue('成人亲密场景。只剩青年甲的呼吸声，他说：“先走吧。”').lines,
        { settings: { ambienceEnabled: true, autoGenerate: true, intimateAmbience: true } });
    const [event] = row.sounds;
    assert.equal(event.voiceHint, '青年音');
    assert.equal(event.vocalScene, 'intimate');
    assert.equal(trackFor(event), 'role:青年甲');
    const characters = [];
    let calls = 0;
    const api = soundLibrary({ prefs: () => ({ generate: true, intimateAmbience: true }), characters: () => characters,
        resolve: async v => {
            if (v.voiceHint) characters.push({ id: 'temporary-cast-1', name: v.speaker });
            return { provider: 'fish', voiceId: 'test' };
        },
        request: async line => {
            assert.equal(line.fishOverride, 'drama-3');
            return { synthesize: () => { calls++; return new Blob(['a']); } };
        },
    });
    const signal = new AbortController().signal;
    const a = await api.locate(event, signal);
    const b = await api.locate(event, signal);
    assert.equal(a.id, b.id);
    assert.equal(calls, 1);
    await api.remove(a.id);
});

test('crossfade consumes only the extra head and WAV preserves the device sample rate', async () => {
    const ctx = { createBuffer(numberOfChannels, length, sampleRate) {
        const samples = new Float32Array(length).fill(.1);
        return { sampleRate, length, numberOfChannels, getChannelData: () => samples };
    } };
    for (const rate of [24000, 44100, 48000]) {
        const src = ctx.createBuffer(1, rate, rate);
        const encoded = await encodeWav(src);
        const header = new DataView(await encoded.slice(0, 44).arrayBuffer());
        assert.equal(header.getUint32(24, true), rate);
        assert.equal(header.getUint32(28, true), encoded.size - 44);
        for (const seconds of [15, 24, 35]) {
            const { buffer, start } = loopBuffer(ctx, src, seconds);
            assert.equal(buffer.length - Math.round(rate * start), rate * seconds);
            assert.ok(buffer.getChannelData(0).every(s => Math.abs(s - .1) < 1e-6));
        }
    }
});
