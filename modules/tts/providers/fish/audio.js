import { MediaApiError } from '../../../../shared/media-api.js';

// MP3 can start with ID3v2 metadata followed by an MPEG Layer III frame.
function startsWithMp3(bytes) {
    let offset = 0;
    if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
        const size = bytes.subarray(6, 10);
        if (size.length !== 4 || size.some(byte => byte >= 128)) return false;
        const footer = bytes[3] === 4 && (bytes[5] & 0x10) ? 10 : 0;
        offset = 10 + size.reduce((total, byte) => total * 128 + byte, 0) + footer;
    }
    if (offset + 4 > bytes.length) return false;
    const [sync, flags, encoding] = bytes.subarray(offset, offset + 3);
    return sync === 0xff && (flags & 0xe6) === 0xe2 && (flags & 0x18) !== 0x08 &&
        (encoding & 0xf0) !== 0xf0 && (encoding & 0x0c) !== 0x0c;
}

function startsWithWave(buffer) {
    if (buffer.byteLength < 12) return false;
    const view = new DataView(buffer);
    return view.getUint32(0) === 0x52494646 && view.getUint32(8) === 0x57415645; // RIFF ... WAVE
}

const invalidAudio = () => new MediaApiError('invalid_result');

export async function verifyAudio(audio, format) {
    const buffer = await audio.arrayBuffer();
    if (!(format === 'wav' ? startsWithWave(buffer) : startsWithMp3(new Uint8Array(buffer)))) throw invalidAudio();
    const decoder = new OfflineAudioContext(1, 1, 8000);
    try { await decoder.decodeAudioData(buffer); }
    catch (error) {
        if (error?.name === 'EncodingError') throw invalidAudio();
        throw error;
    }
}
