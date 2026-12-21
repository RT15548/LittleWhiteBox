import { lyric } from './script.js';

export const eventsFor = row => row?.sounds ?? (row?.ambience ? [row.ambience] : []);
export const trackFor = e => e.kind === 'once' ? 'effect' : e.roleId || e.speaker ? 'role:' + (e.roleId || e.speaker) : e.track || 'scene';

export function speaking(scene, row) {
    return !!scene && (row?.parts || [row]).some(p => p && (scene.roleId && p.roleId
        ? p.roleId === scene.roleId : !!scene.speaker && scene.speaker === p.speaker));
}

// No word timecodes are provided with a mixed take. Add any explicit delay
// to the estimate derived from the final translated lyric.
export function eventTime(event, text, duration) {
    const offset = Math.max(0, +event.offsetMs || 0) / 1000;
    if (!(duration > 0) || !Number.isFinite(duration)) return offset;
    const words = lyric(text);
    const match = event.anchor ? words.indexOf(event.anchor) : -1;
    return Math.min(Math.max(0, duration - .025), offset + (match > 0 ? duration * match / words.length : 0));
}

export function lineEvents(row, duration) {
    return eventsFor(row).map((event, i) => ({ ...event, ordinal: i, track: trackFor(event),
        kind: event.cue === 'stop' ? 'stop' : event.kind || 'loop',
        time: eventTime(event, row.text, duration),
    })).sort((a, b) => a.time - b.time);
}

// A jump reconstructs only persistent backgrounds. A knock, timed action or
// a superseded track must not be replayed as a result of opening a later line.
export function previousLoops(rows, until) {
    const map = new Map();
    for (let i = 0; i < until; i++) {
        for (const event of eventsFor(rows[i])) {
            if (event.kind === 'once') continue;
            const track = trackFor(event);
            if (event.kind === 'stop' || event.cue === 'stop' || event.durationMs > 0) map.delete(track);
            else map.set(track, { ...event, track, kind: 'loop' });
        }
    }
    return map;
}

// A field recording can begin with seconds of room noise. Trigger a single
// effect on the attack, with a short pre-roll to retain its leading edge.
export function prepareEffect(ctx, input) {
    const { sampleRate, length, numberOfChannels } = input;
    const block = Math.max(1, Math.floor(sampleRate / 100));
    const peaks = new Float32Array(Math.ceil(length / block));
    let peak = 0;
    for (let c = 0; c < numberOfChannels; c++) {
        const samples = input.getChannelData(c);
        for (let i = 0; i < peaks.length; i++) {
            const end = Math.min((i + 1) * block, length);
            for (let j = i * block; j < end; j++) peaks[i] = Math.max(peaks[i], Math.abs(samples[j]));
            peak = Math.max(peak, peaks[i]);
        }
    }
    if (peak < .001) throw new Error('单次音效几乎无声，请更换素材');
    const attack = peaks.findIndex(p => p >= peak * .1);
    const from = Math.max(0, (attack - 3) * block);
    const gain = Math.min(8, .76 / peak);
    const output = ctx.createBuffer(numberOfChannels, length - from, sampleRate);
    for (let c = 0; c < numberOfChannels; c++) {
        const samples = input.getChannelData(c);
        const out = output.getChannelData(c);
        for (let i = 0; i < out.length; i++) out[i] = samples[i + from] * gain * (from ? Math.min(1, i / block) : 1);
    }
    return output;
}

export function smoothLoop(buffer, seconds = .75) {
    const frames = Math.min(Math.round(buffer.sampleRate * seconds), Math.floor(buffer.length / 4));
    if (frames < 2) return 0;
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const samples = buffer.getChannelData(channel);
        for (let i = 0; i < frames; i++) {
            const j = samples.length - frames + i;
            samples[j] += (samples[i] - samples[j]) * (.5 - .5 * Math.cos(Math.PI * i / (frames - 1)));
        }
    }
    return frames / buffer.sampleRate;
}

// Render a reusable 15–35 second bed, including the head for WebAudio's
// loopStart. Only the first attack plays once. Repetitions join inside the fade.
export function loopBuffer(ctx, input, seconds = 24, crossfade = .75) {
    const fade = Math.max(.5, Math.min(1, crossfade));
    const sr = input.sampleRate;
    const length = Math.round(sr * Math.min(35, Math.max(15, seconds))) + Math.round(fade * sr);
    if (input.length < 4) throw new Error('音效过短');
    const overlap = Math.min(Math.round(fade * sr), Math.floor(input.length / 4));
    const stride = input.length - overlap;
    const output = ctx.createBuffer(input.numberOfChannels, length, sr);
    for (let channel = 0; channel < input.numberOfChannels; channel++) {
        const src = input.getChannelData(channel);
        const dest = output.getChannelData(channel);
        dest.set(src.subarray(0, length));
        for (let pos = stride; pos + overlap < length; pos += stride) {
            const n = Math.min(overlap, length - pos);
            for (let j = 0; j < n; j++) {
                const gain = .5 - .5 * Math.cos(Math.PI * j / Math.max(1, n - 1));
                dest[pos + j] += (src[j] - dest[pos + j]) * gain;
            }
            dest.set(src.subarray(n, Math.min(input.length, length - pos)), pos + n);
        }
    }
    return { buffer: output, start: smoothLoop(output, fade) };
}
