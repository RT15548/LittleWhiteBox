import { digest, lyric } from './script.js';
import { loudnessGain } from './loudness.js';
import { encodeWav } from './recordings/export.js';
import { splitParagraph } from './segments.js';

const rate = 48000;

// Parallel damped combs followed by two short all-pass diffusers. Slightly
// different left and right delays let a dry, centered voice stay intelligible.
function reverberate(samples, channel, amount) {
    const wet = new Float32Array(samples.length);
    for (const delay of [1429, 1601, 1789, 1999]) {
        const ring = new Float32Array(delay + 37 * channel);
        let low = 0, cursor = 0;
        for (let i = 0; i < samples.length; i++) {
            const tap = ring[cursor];
            low += (tap - low) * 0.55;
            wet[i] += tap * 0.25;
            ring[cursor] = samples[i] + low * 0.72;
            if (++cursor === ring.length) cursor = 0;
        }
    }
    for (const delay of [257, 541]) {
        const ring = new Float32Array(delay + 13 * channel);
        let cursor = 0;
        for (let i = 0; i < samples.length; i++) {
            const out = ring[cursor] - wet[i] * 0.5;
            ring[cursor] = wet[i] + out * 0.5;
            wet[i] = out;
            if (++cursor === ring.length) cursor = 0;
        }
    }
    for (let i = 0; i < samples.length; i++) samples[i] += wet[i] * amount;
}

// Render once for both playback and export. All parts start on frame zero,
// retain their natural lengths, and remain available separately in the library.
export function mixPerformance(buffers, reverb) {
    const length = Math.max(...buffers.map(b => b.length)) + (reverb ? rate : 0);
    const channels = [new Float32Array(length), new Float32Array(length)];
    buffers.forEach((buffer, i) => {
        if (![1, 2].includes(buffer.numberOfChannels) || buffer.sampleRate !== rate) throw new Error('不支持此录音的声道或采样率');
        const pan = buffers.length === 1 ? 0 : (i / (buffers.length - 1) - 0.5) * 0.5;
        const gain = buffers.length === 1 ? 1 : loudnessGain(buffer) / Math.sqrt(buffers.length);
        channels.forEach((dest, channel) => {
            const src = buffer.getChannelData(channel % buffer.numberOfChannels);
            const scale = gain * Math.sqrt(1 + (channel ? pan : -pan));
            for (let j = 0; j < src.length; j++) dest[j] += src[j] * scale;
        });
    });
    let peak = 0;
    channels.forEach((samples, channel) => {
        if (reverb) reverberate(samples, channel, reverb / 100);
        for (const x of samples) peak = Math.max(peak, Math.abs(x));
    });
    if (peak > 0.92) for (const data of channels) {
        for (let i = 0; i < length; i++) data[i] *= 0.92 / peak;
    }
    return { sampleRate: rate, length, numberOfChannels: 2, getChannelData: i => channels[i] };
}

// A paid response survives later failures in the same take, including a
// local decode/mix failure. Repeated identical parts still own separate rolls.
async function trackRequest(line, voice, request, signal, clips, track) {
    const chunks = splitParagraph(line);
    const parts = [];
    for (const chunk of chunks) {
        signal.throwIfAborted();
        const api = await request(chunk, voice);
        const key = [track, parts.length, api.requestKey].join('/');
        parts.push({
            ...api,
            async synthesize(abort, fresh) {
                if (clips.has(key)) return clips.get(key);
                const blob = await api.synthesize(abort, fresh);
                abort.throwIfAborted();
                if (blob?.size) clips.set(key, blob);
                return blob;
            },
        });
    }
    if (parts.length === 1) return parts[0];
    return {
        ...parts[0], requestKey: digest(parts.map(p => p.requestKey)),
        async synthesize(abort, fresh) {
            const decoder = new OfflineAudioContext(2, 1, rate);
            const buffers = [];
            for (const part of parts) {
                abort.throwIfAborted();
                const audio = await part.synthesize(abort, fresh);
                buffers.push(await decoder.decodeAudioData(await audio.arrayBuffer()));
            }
            const length = buffers.reduce((n, b) => n + b.length, 0);
            const result = decoder.createBuffer(2, length, rate);
            let start = 0;
            for (const buffer of buffers) {
                for (let ch = 0; ch < 2; ch++) result.copyToChannel(buffer.getChannelData(ch % buffer.numberOfChannels), ch, start);
                start += buffer.length;
            }
            return encodeWav(result, abort);
        },
    };
}

// The chosen take owns the effective binding. Keep credentials/config out
// of history; read the current connection only when requesting a new take.
export function adoptedLine(row, take) {
    if (!take?.provider) return row;
    if (row.parts?.length > 1 && take.stems?.length === row.parts.length) {
        return { ...row, voice: undefined, parts: row.parts.map((part, i) => adoptedLine(part, take.stems[i])) };
    }
    const { provider, voiceId, resourceId, language, speaker, model } = take;
    return { ...row, voice: { provider, voiceId, resourceId, language, speaker },
        ...(provider === 'fish' && model ? { fishOverride: model } : {}) };
}

export async function preparePerformance(row, prefs, resolve, request, signal, clips = new Map()) {
    const reverb = row.thought ? Math.max(0, Math.min(100, prefs?.thoughtReverb ?? 25)) : 0;
    const group = !row.voice && row.parts?.length > 1;
    const lines = group ? row.parts.map(part => ({ ...part, fishOverride: part.fishOverride ?? row.fishOverride })) : [{ ...row, parts: undefined }];
    const tracks = [];
    for (const line of lines) {
        const voice = line.voice || await resolve(line, signal);
        signal.throwIfAborted();
        const api = await trackRequest(line, voice, request, signal, clips, tracks.length);
        signal.throwIfAborted();
        tracks.push({ line, voice, api });
    }
    const first = tracks[0];
    if (!group && !reverb) return first;
    const summary = key => [...new Set(tracks.map(t => t.api[key]))].join(' + ');
    const voice = group ? { speaker: '合唱', voiceId: lines.map(p => p.speaker).join('、') } : first.voice;
    const api = {
        reverb, requestKey: digest(['ensemble-v1', tracks.map(t => t.api.requestKey), reverb]),
        provider: summary('provider'), model: summary('model'),
        async synthesize(abort, fresh) {
            if (typeof OfflineAudioContext !== 'function') throw new Error('此浏览器不支持合唱或混响所需的 Web Audio');
            const decoder = new OfflineAudioContext(2, 1, rate);
            const stems = [], decoded = [];
            // Respect single-concurrency speech endpoints and reuse each voice's
            // own cache. No partial ensemble is ever selected as the final take.
            for (const t of tracks) {
                abort.throwIfAborted();
                const blob = await t.api.synthesize(abort, fresh);
                abort.throwIfAborted();
                const buffer = await decoder.decodeAudioData(await blob.arrayBuffer());
                abort.throwIfAborted();
                decoded.push(buffer);
                stems.push({ speaker: t.voice.speaker || t.line.speaker, text: lyric(t.line.text),
                    model: t.api.model, provider: t.api.provider, voiceId: t.voice.voiceId, resourceId: t.voice.resourceId, language: t.voice.language, blob });
            }
            api.stems = stems;
            return encodeWav(mixPerformance(decoded, reverb), abort);
        },
    };
    return { voice, api };
}

// Use the retained dry stem for live changes, never feed wet output through
// the effect twice and never contact the voice provider for a mix adjustment.
export async function remaster(take, row, prefs, recordings, signal) {
    if (!row.thought || row.parts?.length) return take;
    const amount = Math.max(0, Math.min(100, prefs?.thoughtReverb ?? 25));
    if (amount === (take.reverb ?? (take.stems?.length ? 25 : 0))) return take;
    const dry = take.stems?.length ? take.stems[0].blob || await recordings.readStem(take.id, 0) : take.blob;
    signal.throwIfAborted();
    if (!amount) return { ...take, blob: dry };
    const decoder = new OfflineAudioContext(2, 1, rate);
    const original = await decoder.decodeAudioData(await dry.arrayBuffer());
    signal.throwIfAborted();
    return { ...take, blob: await encodeWav(mixPerformance([original], amount), signal) };
}
