import { MediaApiError } from '../../../../shared/media-api.js';
import { PCM_RATE } from './protocol.js';

export const invalidAudio = () => new MediaApiError('invalid_result');
const RIFF = 0x52494646;
const WAVE = 0x57415645, FMT = 0x666d7420, DATA = 0x64617461;
const viewOf = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
export const isRiff = bytes => bytes.length >= 4 && viewOf(bytes).getUint32(0) === RIFF;

// The studio gateway returns PCM in a WAV container, sometimes followed by C2PA metadata.
// Only the data chunk is playable; keep the original file for caching and downloads.
export function wavSamples(bytes) {
    const view = viewOf(bytes);
    if (bytes.length < 44 || !isRiff(bytes) || view.getUint32(8) !== WAVE ||
        view.getUint32(4, true) + 8 !== bytes.length) throw invalidAudio();
    let validFormat = false;
    let samples;
    for (let start = 12; start < bytes.length;) {
        if (start + 8 > bytes.length) throw invalidAudio();
        const tag = view.getUint32(start);
        const size = view.getUint32(start + 4, true);
        const offset = start + 8;
        start = offset + size + (size % 2);
        if (start > bytes.length) throw invalidAudio();
        if (tag === FMT) {
            validFormat = size >= 16 && view.getUint16(offset, true) === 1 && view.getUint16(offset + 2, true) === 1 &&
                view.getUint32(offset + 4, true) === PCM_RATE && view.getUint16(offset + 14, true) === 16;
        } else if (tag === DATA) samples = bytes.subarray(offset, offset + size);
    }
    if (!validFormat || !samples?.length || samples.length % 2) throw invalidAudio();
    return samples;
}

export function makeWav({ chunks, byteLength, wav }) {
    if (wav) return new Blob([wav], { type: 'audio/wav' });
    const header = new ArrayBuffer(44);
    const view = new DataView(header);
    for (const [offset, value] of [[0, RIFF], [8, WAVE], [12, FMT], [36, DATA]]) view.setUint32(offset, value);
    for (const [offset, value] of [[4, byteLength + 36], [16, 16], [24, PCM_RATE], [28, PCM_RATE * 2], [40, byteLength]]) {
        view.setUint32(offset, value, true);
    }
    for (const [offset, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) view.setUint16(offset, value, true);
    return new Blob([header, ...chunks], { type: 'audio/wav' });
}
