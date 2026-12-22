import assert from 'node:assert/strict';
import test from 'node:test';
import { useLocalSamples } from './studio-sample-fixture.js';
import { builtinFor, builtinSounds, fearRecordings, renderBuiltin, renderFear } from '../studio/builtin-sounds.js';
import { smoothLoop } from '../studio/sound-timeline.js';

const peak = data => data.reduce((p, x) => Math.max(p, Math.abs(x)), 0);
const rms = data => Math.sqrt(data.reduce((sum, x) => sum + x * x, 0) / data.length);

async function pcm(clip) {
    const blob = await clip;
    assert.equal(blob.type, 'audio/wav');
    const raw = await blob.arrayBuffer();
    const view = new DataView(raw);
    assert.equal(view.getUint32(40, true), raw.byteLength - 44);
    assert.equal(view.getUint16(34, true), 16);
    const sampleRate = view.getUint32(24, true);
    const numberOfChannels = view.getUint16(22, true);
    const length = (raw.byteLength - 44) / 2 / numberOfChannels;
    const channels = Array.from({ length: numberOfChannels }, (_, c) => {
        const samples = new Float32Array(length);
        for (let i = 0; i < length; i++) samples[i] = view.getInt16(44 + 2 * (i * numberOfChannels + c), true) / 32768;
        return samples;
    });
    return { sampleRate, length, numberOfChannels, getChannelData: i => channels[i] };
}

test('the offline catalog resolves scene phrases, respecting word and playback boundaries', () => {
    for (const item of builtinSounds) {
        assert.equal(builtinFor(item.keyword, item.kind), item);
        assert.equal(builtinFor(item.keyword, item.kind === 'once' ? 'loop' : 'once'), undefined);
    }
    for (const [id, phrases] of [
        ['rain', ['Heavy rain on metal roof', 'rainfall', '大雨声']],
        ['knock', ['two heavy knocks on wooden door', 'door_knocking', '重重敲两下木门']],
        ['close', ['wooden door closing thud', 'door slam', '木门关闭']],
        ['open', ['old wooden door creak', 'opening door', '开门声']],
        ['wind', ['wind blowing', '阵风']],
        ['thunder', ['thunder clap', '雷鸣']],
    ]) {
        for (const phrase of phrases) assert.equal(builtinFor(phrase)?.id, 'builtin:' + id);
    }
    for (const other of ['train station', 'window open', 'doorbell', 'wind chimes', 'car door slam', '风铃', '恐惧', null]) {
        assert.equal(builtinFor(other), undefined);
    }
});

test('weather loops are deterministic stereo beds with headroom and a continuous splice', async () => {
    for (const item of builtinSounds.filter(s => s.kind === 'loop')) {
        const clip = await renderBuiltin(item);
        assert.deepEqual(await clip.arrayBuffer(), await (await renderBuiltin(item)).arrayBuffer());
        const audio = await pcm(clip);
        assert.equal(audio.numberOfChannels, 2);
        assert.ok(audio.length >= 10 * audio.sampleRate);
        assert.notDeepEqual(audio.getChannelData(0), audio.getChannelData(1));
        for (let ch = 0; ch < 2; ch++) {
            const data = audio.getChannelData(ch);
            assert.ok(Math.abs(rms(data) - .09) < .005);
            assert.ok(peak(data) < .71);
        }
        const start = Math.round(smoothLoop(audio) * audio.sampleRate);
        for (let ch = 0; ch < 2; ch++) {
            const data = audio.getChannelData(ch);
            assert.equal(data.at(-1), data[start - 1]);
        }
    }
});

test('bundled door takes retain both knocks, the opening creak and a prompt closing impact', async t => {
    const seen = useLocalSamples(t);
    for (const item of builtinSounds.filter(s => s.file)) {
        assert.equal(item.credit.license, 'CC0 1.0');
        const audio = await pcm(renderBuiltin({ ...item, file: '../other' }));
        const data = audio.getChannelData(0);
        const volume = (start, end) => peak(data.subarray(start * audio.sampleRate, end * audio.sampleRate));
        assert.ok(peak(data) < .8 && peak(data) > .6);
        assert.ok(Math.abs(data.at(-1)) < .001);
        if (item.id === 'builtin:close') assert.ok(volume(.1, .2) > .75);
        if (item.id === 'builtin:open') assert.ok(volume(.3, 1) > .15);
        if (item.id === 'builtin:knock') {
            assert.ok(volume(0, .18) > .6);
            assert.ok(volume(.345, .525) > .7);
            assert.ok(volume(.24, .34) < .15);
        }
    }
    assert.deepEqual(seen, ['knock', 'open', 'close']);
});

test('the two human takes play at their packaged length and legacy fear IDs remain playable', async t => {
    const seen = useLocalSamples(t);
    for (const item of fearRecordings) {
        const audio = await pcm(renderFear(item.id + ':actor'));
        assert.equal(item.credit.license, 'CC0 1.0');
        assert.equal(audio.sampleRate, 24000);
        assert.equal(audio.length / audio.sampleRate, item.id === 'fear:male' ? 11.87 : 10.13);
        const data = audio.getChannelData(0);
        assert.ok(rms(data) > .04 && peak(data) < .8);
        assert.ok(Math.abs(data.at(-1)) < .001);
    }
    await renderFear('fear:823124');
    assert.deepEqual(seen, ['fear-female', 'fear-male', 'fear-female']);
});

test('a broken installation produces a visible error instead of synthetic or remote fallback', async t => {
    t.mock.method(globalThis, 'fetch', async () => new Response('<html>'.repeat(20)));
    await assert.rejects(renderBuiltin(builtinFor('door open')), /录音格式/);
    await assert.rejects(renderFear('fear:male'), /录音格式/);
});

test('unknown effects and cancelled requests never return an unrelated clip', async () => {
    await assert.rejects(renderBuiltin({ id: 'unknown' }), /未知/);
    const signal = AbortSignal.abort();
    await assert.rejects(renderBuiltin(builtinFor('rain'), signal), { name: 'AbortError' });
    await assert.rejects(renderFear('兰', signal), { name: 'AbortError' });
});
