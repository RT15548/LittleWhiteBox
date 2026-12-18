// ITU-R BS.1770-5, Annex 1, Tables 1 and 2. The WAV renderer decodes
// everything at 48 kHz. These two K-weighting filters require that rate.
const rate = 48000;
const hop = rate / 10;
const absoluteGate = 10 ** ((-70 + 0.691) / 10);
const peakLimit = 10 ** (-1.5 / 20); // Sample peak, with headroom for conversion.
const targetMono = -20;
const maxBoost = 9;

function accumulate(samples, energies) {
    let peak = 0;
    let shelf1 = 0, shelf2 = 0, high1 = 0, high2 = 0;
    for (let i = 0; i < energies.length; i++) {
        const end = Math.min((i + 1) * hop, samples.length);
        let energy = 0;
        for (let frame = i * hop; frame < end; frame++) {
            const x = samples[frame];
            peak = Math.max(peak, Math.abs(x));
            const shelf = 1.53512485958697 * x + shelf1;
            shelf1 = -2.69169618940638 * x + 1.69065929318241 * shelf + shelf2;
            shelf2 = 1.19839281085285 * x - 0.73248077421585 * shelf;
            const weighted = shelf + high1;
            high1 = -2 * shelf + 1.99004745483398 * weighted + high2;
            high2 = shelf - 0.99007225036621 * weighted;
            energy += weighted * weighted;
        }
        energies[i] += energy;
    }
    return peak;
}

function gatedPower(energies, frames, threshold) {
    // Overlap 400 ms blocks by 75%. Use one shorter window for brief utterances.
    if (frames < 4 * hop) {
        const power = energies.reduce((sum, value) => sum + value, 0) / frames;
        return power > threshold ? power : 0;
    }
    let sum = 0, count = 0;
    const complete = Math.floor(frames / hop);
    for (let i = 3; i < complete; i++) {
        const power = (energies[i - 3] + energies[i - 2] + energies[i - 1] + energies[i]) / (4 * hop);
        if (power > threshold) {
            sum += power;
            count++;
        }
    }
    return count ? sum / count : 0;
}

// Measure on the original samples. One gain for the entire take preserves
// the actor's dynamics, pauses and stereo image without altering the recording.
export function inspectLoudness(buffer) {
    const { sampleRate, numberOfChannels, length } = buffer ?? {};
    const silent = { lufs: -Infinity, peak: 0, gain: 1 };
    if (sampleRate !== rate || ![1, 2].includes(numberOfChannels) || !Number.isSafeInteger(length)
        || length < 1 || typeof buffer.getChannelData !== 'function') return silent;
    const energies = new Float64Array(Math.ceil(length / hop));
    let peak = 0;
    for (let channel = 0; channel < numberOfChannels; channel++) {
        const data = buffer.getChannelData(channel);
        if (data?.length !== length) return silent;
        peak = Math.max(peak, accumulate(data, energies));
    }
    if (!Number.isFinite(peak) || !peak) return silent;
    const first = gatedPower(energies, length, absoluteGate);
    const power = gatedPower(energies, length, Math.max(absoluteGate, first / 10));
    const lufs = -0.691 + 10 * Math.log10(power);

    // The renderer duplicates mono tracks in a stereo mix. Keep equivalent
    // mono and dual-mono recordings at the same level in either layout.
    const perChannel = lufs - 10 * Math.log10(numberOfChannels);
    // Avoid lifting clicks and near-silence. Fade the boost in above -45 LUFS.
    const boost = length < hop ? 0 : Math.min(maxBoost, Math.max(0, perChannel + 45));
    const gain = Math.min(10 ** (Math.min(boost, targetMono - perChannel) / 20), peakLimit / peak);
    return { lufs, peak, gain };
}

export const loudnessGain = buffer => inspectLoudness(buffer).gain;
