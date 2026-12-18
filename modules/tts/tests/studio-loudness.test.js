import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectLoudness, loudnessGain } from '../studio/loudness.js';

const rate = 48000;
const buffer = (...channels) => ({
    sampleRate: rate, numberOfChannels: channels.length, length: channels[0].length,
    getChannelData: channel => channels[channel],
});
const tone = (peak, hz = 997, frames = rate) =>
    Float32Array.from({ length: frames }, (_, i) => peak * Math.sin(2 * Math.PI * hz * i / rate));
const near = (value, expected, tolerance = 0.01) =>
    assert.ok(Math.abs(value - expected) < tolerance, value + ' vs ' + expected);

test('997 Hz calibration and K weighting distinguish equal-RMS voices with different spectra', () => {
    const { peak, lufs } = inspectLoudness(buffer(tone(0.1)));
    near(peak, 0.1);
    near(lufs, -23.01);
    assert.ok(inspectLoudness(buffer(tone(0.1, 50))).lufs < lufs - 4);
    assert.ok(inspectLoudness(buffer(tone(0.1, 4000))).lufs > lufs + 3);
});

test('a fixed gain matches quiet and loud takes without modifying source samples', () => {
    for (const amplitude of [0.055, 0.2, 0.7]) {
        const data = tone(amplitude);
        const original = data.slice();
        const gain = loudnessGain(buffer(data));
        assert.deepEqual(data, original);
        near(inspectLoudness(buffer(data.map(sample => sample * gain))).lufs, -20);
    }
});

test('channel energy is measured independently, matching mono duplicated into a stereo mix', () => {
    const voice = tone(0.1);
    const mono = inspectLoudness(buffer(voice));
    const stereo = inspectLoudness(buffer(voice, voice));
    near(stereo.lufs - mono.lufs, 3.01);
    near(stereo.gain, mono.gain);
    near(loudnessGain(buffer(voice, voice.map(v => -v))), mono.gain);
});

test('absolute and relative gates exclude silence and low background from speech loudness', () => {
    const speech = tone(0.1);
    const background = tone(0.002, 997, rate * 5);
    assert.equal(inspectLoudness(buffer(tone(0.00001))).lufs, -Infinity);
    assert.ok(Number.isFinite(inspectLoudness(buffer(background)).lufs));
    background.set(speech);
    const silence = new Float32Array(background.length);
    silence.set(speech);
    const padded = inspectLoudness(buffer(silence)).lufs;
    near(padded, inspectLoudness(buffer(speech)).lufs, 0.8);
    near(padded, inspectLoudness(buffer(background)).lufs);
});

test('quiet noise and clicks are not boosted, short words are measured, boost is bounded', () => {
    for (const clip of [tone(0), tone(0.003), tone(0.08, 997, 1000)]) {
        assert.equal(loudnessGain(buffer(clip)), 1);
    }
    near(inspectLoudness(buffer(tone(0.1, 997, 6000))).lufs, -23.01);
    near(20 * Math.log10(loudnessGain(buffer(tone(0.03)))), 9);
});

test('sample peak cap includes both channels and partial trailing windows', () => {
    const left = tone(0.06, 997, rate + 1);
    const right = left.slice();
    right[rate] = -1.1;
    const { peak, gain } = inspectLoudness(buffer(left, right));
    near(peak, 1.1);
    near(20 * Math.log10(peak * gain), -1.5);
});

test('invalid buffers or an unsupported sample rate leave original levels unchanged', () => {
    const data = tone(0.5);
    assert.equal(loudnessGain(null), 1);
    assert.equal(loudnessGain(buffer(new Float32Array(0))), 1);
    assert.equal(loudnessGain({ ...buffer(data), sampleRate: 24000 }), 1);
    assert.equal(loudnessGain(buffer(data, data, data)), 1);
    data[75] = NaN;
    assert.equal(loudnessGain(buffer(data)), 1);
});
