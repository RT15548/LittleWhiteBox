import { extensionFolderPath } from '../../../core/constants.js';
import { encodeWav } from './recordings/export.js';

const rate = 24000;
// CC0 recordings are shipped beside this module. Only this table can choose
// the filename. No token, request to a third party or remote fallback.
const recording = (file, updated, author, soundId) => ({
    file, updated, credit: { author, url: 'https://freesound.org/people/' + author + '/sounds/' + soundId + '/', license: 'CC0 1.0' },
});
const samples = {
    knock: recording('knock', 'ccd362cab349', 'Ligidium', 193834),
    open: recording('open', 'a3af6aefffa5', 'adharca', 275471),
    close: recording('close', '9a45c73cd149', 'LampEight', 402465),
};
export const fearRecordings = [
    { id: 'fear:female', name: '恐惧呼吸 · 女声', ...recording('fear-female', '89b3a4a65761', 'nickrave', 112557) },
    { id: 'fear:male', name: '恐惧呼吸 · 男声', ...recording('fear-male', '12e7df1ffde2', 'casiba842', 554307) },
];

async function loadRecording(item, signal) {
    signal?.throwIfAborted();
    const url = extensionFolderPath + '/modules/tts/studio/sounds/' + item.file + '.wav?v=' + item.updated;
    const res = await fetch(url, { signal, mode: 'same-origin', credentials: 'same-origin', redirect: 'error' });
    if (!res.ok) throw new Error('内置录音加载失败，请检查安装包 · ' + item.file);
    const bytes = await res.arrayBuffer();
    signal?.throwIfAborted();
    if (bytes.byteLength <= 44 || new DataView(bytes).getUint32(8) !== 0x57415645) {
        throw new Error('内置录音格式不正确 · ' + item.file);
    }
    return new Blob([bytes], { type: 'audio/wav' });
}

const sounds = [
    ['rain', '纯雨声', 'loop', 'rain', 14],
    ['wind', '阵风', 'loop', 'wind', 16],
    ['knock', '木门 · 敲两下', 'once', 'door knock'],
    ['open', '木门 · 开门', 'once', 'door open'],
    ['close', '木门 · 关门落锁', 'once', 'door close'],
    ['thunder', '雷声', 'once', 'thunder', 4.6],
];
export const builtinSounds = sounds.map(([key, name, kind, keyword]) => ({ id: 'builtin:' + key, name, kind, keyword, ...samples[key] }));

// Match a whole sound, never a substring of "train", "window" or "doorbell".
export function builtinFor(keyword, kind) {
    if (typeof keyword !== 'string') return;
    const q = keyword.normalize('NFKC').toLowerCase().replace(/[_-]+/g, ' ').trim();
    if (/\b(?:car|vehicle|elevator|sliding|garage|chimes?|bells?|instruments?|music|voices?|speech|song|talking)\b|车门|电梯|滑门|风铃|门铃|音乐|人声/.test(q)) return;
    const pick = key => builtinSounds.find(s => s.id === 'builtin:' + key && (!kind || kind === s.kind));
    if (/\bdoors?\b|门/.test(q)) {
        if (/\bknock(?:s|ed|ing)?\b|敲|叩|拍门/.test(q)) return pick('knock');
        if (/\b(?:clos(?:e[ds]?|ing)|shut(?:s|ting)?|slam(?:s|med|ming)?|thud)\b|关|合上|摔门/.test(q)) return pick('close');
        if (/\b(?:open(?:s|ed|ing)?|creak(?:s|y|ing)?|squeak(?:s|y|ing)?)\b|开|推门|吱呀/.test(q)) return pick('open');
        return;
    }
    if (/^(?:(?:two|double|heavy|loud|wooden) )*knock(?:s|ing)?$/.test(q)) return pick('knock');
    if (kind !== 'loop' && /\bthunder(?:clap|bolt)?\b|^雷$|雷声|打雷|雷鸣/.test(q)) return pick('thunder');
    if (/\b(?:rain(?:y|ing|fall|drops?|storm)?|drizzle|downpour)\b|^雨$|下雨|雨声|暴雨|大雨|小雨|雨点/.test(q)) return pick('rain');
    if (/\bwind(?:s|y|storm)?\b|^风$|风声|大风|阵风|刮风|狂风/.test(q)) return pick('wind');
}

function noise(seed) {
    return () => {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return seed / 2147483648;
    };
}

// Each impact excites a short burst of filtered noise and irregularly spaced
// resonances. Frequency, decay in seconds and relative gain define a mode.
function strike(samples, rand, time, gain, modes, decay, cutoff) {
    const start = Math.round(time * rate);
    const limit = Math.min(samples.length - start, Math.ceil(decay * rate * 6));
    let low = 0, level = gain;
    const fall = Math.exp(-1 / (rate * decay));
    for (let i = 0; i < limit; i++) {
        low += cutoff * (rand() - low);
        samples[start + i] += low * level * Math.min(i / 12, 1);
        level *= fall;
    }
    for (const [hz, length, strength] of modes) {
        const stop = Math.min(samples.length - start, Math.ceil(length * rate * 6));
        const speed = 2 * Math.PI * hz / rate;
        const damp = Math.exp(-1 / (rate * length));
        let amp = gain * strength;
        for (let i = 0; i < stop; i++) {
            samples[start + i] += amp * Math.sin(i * speed) * Math.min(i / 30, 1);
            amp *= damp;
        }
    }
}

function weather(samples, rain, channel) {
    // Both ears share the distant wash. Nearby drops are independent, with
    // different pitches and arrival times so the field survives a mono mix.
    const shared = noise(10847), side = noise(2145 + channel);
    let bottom = 0, low = 0, mid = 0, high = 0, gust = 0, target = 0;
    for (let i = 0; i < samples.length; i++) {
        if (i % 8400 === 0) target = shared();
        gust += (target - gust) * .00012;
        const n = shared() * .68 + side() * .74;
        bottom += .009 * (n - bottom);
        low += .056 * (n - low);
        mid += .23 * (n - mid);
        high += .72 * (n - high);
        samples[i] = rain ? (low + .42 * mid + .22 * high - 1.64 * bottom) * (1 + .13 * gust)
            : (low + (.04 + .03 * gust) * mid - 1.04 * bottom) * (1 + .65 * gust);
    }
    if (!rain) return;
    for (let time = 0; time < samples.length / rate; time += .021 + .019 * side()) {
        const pitch = 1450 + side() * 900;
        const amount = .33 + .25 * side();
        strike(samples, side, time, amount, [[pitch, .003, .39], [2.27 * pitch, .0017, .2]], .008, .62);
    }
}

// Old drafts only carry the actor identity. Preserve a stable choice for
// roles without a voice description, with an explicit per-line override.
export function fearRecording(variant, hint = '') {
    const male = variant === 'male' || (variant !== 'female' && /男声|男音|少年音|大叔音|男性|男孩|男子/.test(hint));
    return fearRecordings[male ? 1 : 0];
}

export async function renderFear(id, signal) {
    const item = fearRecordings.find(r => id === r.id || id.startsWith(r.id + ':')) || fearRecordings[0];
    return loadRecording(item, signal);
}

export async function renderBuiltin(item, signal) {
    signal?.throwIfAborted();
    const spec = sounds.find(([key]) => 'builtin:' + key === item?.id);
    if (!spec) throw new Error('未知的内置音效');
    const [key, , kind, , duration] = spec;
    if (samples[key]) return loadRecording(samples[key], signal);
    const loop = kind === 'loop';
    const length = Math.round(rate * duration);
    const channels = [];
    for (let ch = 0; ch < (loop ? 2 : 1); ch++) {
        const samples = new Float32Array(length);
        channels.push(samples);
        const rand = noise(7119);
        if (loop) weather(samples, key === 'rain', ch);
        else if (key === 'thunder') {
            strike(samples, rand, .008, .35, [], .09, .38);
            for (const [at, gain] of [[.02, 1], [.13, 1.28], [.51, .81], [.88, .68], [1.43, .46], [2.19, .23]]) {
                strike(samples, rand, at, gain, [], .49, .033);
            }
        }
        if (!loop) for (let i = 0; i < 720; i++) samples[length - 1 - i] *= i / 720;
        if (loop && !ch) await new Promise(resolve => setTimeout(resolve, 0));
        signal?.throwIfAborted();
    }
    return wave(channels, signal, loop ? .09 : null);
}

function wave(channels, signal, target) {
    const length = channels[0].length;
    let sum = 0, peak = 0;
    for (const samples of channels) {
        for (let i = 0; i < length; i++) {
            peak = Math.max(peak, Math.abs(samples[i]));
            sum += samples[i] ** 2;
        }
    }
    const rms = Math.sqrt(sum / (length * channels.length));
    const gain = target ? Math.min(.7 / peak, target / rms) : .7 / peak;
    return encodeWav({ sampleRate: rate, numberOfChannels: channels.length, length, getChannelData: i => channels[i] }, signal, gain);
}
