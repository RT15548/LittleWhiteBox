import { Zip, ZipPassThrough } from '../../../../libs/fflate.mjs';
import { loudnessGain } from '../loudness.js';

const sampleRate = 48000;
const encoder = new TextEncoder();
const bytesPerChunk = 256 * 1024;
const pad = v => String(v).padStart(2, '0');

function safeName(value) {
    const name = Array.from(String(value ?? '')).slice(0, 56).join('')
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().replace(/^\.+|[.\s]+$/g, '');
    if (/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(name)) return '_' + name;
    return name || 'tts-' + Date.now();
}

function extension(blob, bytes) {
    const header = String.fromCharCode(...bytes.subarray(0, 12));
    if (header.startsWith('RIFF') && header.endsWith('WAVE')) return 'wav';
    if (header.startsWith('OggS')) return 'ogg';
    if (header.startsWith('fLaC')) return 'flac';
    if (header.startsWith('ID3') || (bytes[0] === 255 && (bytes[1] & 224) === 224)) {
        return bytes[0] === 255 && (bytes[1] & 246) === 240 ? 'aac' : 'mp3';
    }
    if (header.slice(4, 8) === 'ftyp') return 'm4a';
    const ext = {
        'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
        'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/flac': 'flac', 'audio/webm': 'webm',
        'audio/aac': 'aac', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a',
    }[blob.type.toLowerCase().split(';')[0]];
    if (!ext) throw new Error('无法识别录音格式，请重新合成');
    return ext;
}

function validate(records, format, batch) {
    if (!['single', 'zip', 'wav'].includes(format)) throw new Error('请选择音频格式');
    if (!records.length) throw new Error('没有可以下载的录音');
    if (records.some(r => !r?.blob?.size)) throw new Error('录音缺失，请先补全分段');
    if (format === 'single') {
        if (records.length !== 1) throw new Error('单段下载只能选择一条录音');
        return records;
    }
    if (batch && format === 'zip') return records;
    const sorted = [...records].sort((a, b) => a.index - b.index);
    const { sourceId, total } = sorted[0];
    if (!sourceId || !Number.isSafeInteger(total) || total < 1
        || sorted.some(r => r.sourceId !== sourceId || r.total !== total)) {
        throw new Error('录音不属于同一版回复，请核对后重试');
    }
    for (let i = 0; i < sorted.length; i++) {
        if (sorted[i].index !== i || i >= total) throw new Error('分段重复或缺少第 ' + (i + 1) + ' 段，请检查所选版本');
    }
    if (sorted.length !== total) throw new Error('缺少第 ' + (sorted.length + 1) + ' 段，共 ' + total + ' 段');
    return sorted;
}

function line(row, frames) {
    const centiseconds = Math.round(frames * 100 / sampleRate);
    const text = String(row.text || '').replace(/\s+/g, ' ').trim();
    return '[' + pad(Math.floor(centiseconds / 6000)) + ':' + pad(Math.floor(centiseconds / 100) % 60)
        + '.' + pad(centiseconds % 100) + ']' + text + '\n';
}

function wavHeader(frames, channels, rate = sampleRate) {
    const dataSize = frames * channels * 2;
    if (dataSize > 0xffffffff - 36) throw new Error('音频超过 WAV 上限，请改用 ZIP');
    const header = new Uint8Array(44);
    const view = new DataView(header.buffer);
    header.set(encoder.encode('RIFF'));
    view.setUint32(4, 36 + dataSize, true);
    header.set(encoder.encode('WAVEfmt '), 8);
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, channels, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * channels * 2, true);
    view.setUint16(32, channels * 2, true);
    view.setUint16(34, 16, true);
    header.set(encoder.encode('data'), 36);
    view.setUint32(40, dataSize, true);
    return header;
}

// Keep PCM in small Blob parts. Mono tracks are expanded only when the
// result includes a stereo track, without decoding any of the parts twice.
async function appendPcm(parts, buffer, signal, gain = 1) {
    const channels = buffer.numberOfChannels;
    if (channels !== 1 && channels !== 2) throw new Error('仅支持单声道和立体声');
    const data = Array.from({ length: channels }, (_, i) => buffer.getChannelData(i));
    for (let start = 0; start < buffer.length; start += 65536) {
        signal?.throwIfAborted();
        const end = Math.min(buffer.length, start + 65536);
        const pcm = new DataView(new ArrayBuffer((end - start) * channels * 2));
        let offset = 0;
        for (let frame = start; frame < end; frame++) {
            for (let ch = 0; ch < channels; ch++) {
                const value = Math.min(1, Math.max(-1, data[ch][frame] * gain));
                pcm.setInt16(offset, Math.round(value * (value < 0 ? 32768 : 32767)), true);
                offset += 2;
            }
        }
        parts.push({ channels, blob: new Blob([pcm]) });
        if (end < buffer.length) await new Promise(resolve => setTimeout(resolve, 0));
    }
}

async function finishWav(parts, frames, channels, signal, rate) {
    const output = [wavHeader(frames, channels, rate)];
    for (const part of parts) {
        signal?.throwIfAborted();
        if (part.channels === channels) output.push(part.blob);
        else {
            const mono = new Int16Array(await part.blob.arrayBuffer());
            const stereo = new Int16Array(mono.length * 2);
            for (let i = 0; i < mono.length; i++) stereo[i * 2] = stereo[i * 2 + 1] = mono[i];
            output.push(new Blob([stereo]));
        }
    }
    return new Blob(output, { type: 'audio/wav' });
}

export async function encodeWav(buffer, signal, gain = 1) {
    const parts = [];
    await appendPcm(parts, buffer, signal, gain);
    return finishWav(parts, buffer.length, buffer.numberOfChannels, signal, buffer.sampleRate);
}

// Use the same decoder and gain for listening and WAV export. Keep the
// provider's compressed original in IndexedDB, never the temporary PCM.
export async function playbackBlob(blob, signal) {
    signal?.throwIfAborted();
    if (typeof OfflineAudioContext !== 'function') return blob;
    try {
        const decoder = new OfflineAudioContext(2, 1, sampleRate);
        const buffer = await decoder.decodeAudioData(await blob.arrayBuffer());
        signal?.throwIfAborted();
        const gain = loudnessGain(buffer);
        if (gain === 1) return blob;
        return await encodeWav(buffer, signal, gain);
    } catch {
        // Media elements may support a codec even if Web Audio cannot decode it.
        signal?.throwIfAborted();
        return blob;
    }
}

function zipWriter(signal) {
    const chunks = [];
    let error;
    const zip = new Zip((err, chunk) => {
        if (err) error = err;
        else chunks.push(new Blob([chunk]));
    });
    return {
        async add(filename, blob) {
            const file = new ZipPassThrough(filename);
            zip.add(file);
            for (let i = 0; i < blob.size; i += bytesPerChunk) {
                signal?.throwIfAborted();
                file.push(new Uint8Array(await blob.slice(i, i + bytesPerChunk).arrayBuffer()), i + bytesPerChunk >= blob.size);
                if (error) throw error;
            }
        },
        finish() {
            zip.end();
            if (error) throw error;
            return new Blob(chunks, { type: 'application/zip' });
        },
        close() { zip.terminate(); },
    };
}

const lyricsBlob = lines => new Blob(lines, { type: 'text/plain;charset=utf-8' });

export async function prepareAudio(records, { format, lyrics = false, filename, signal, batch = false, normalize = false, onProgress } = {}) {
    signal?.throwIfAborted();
    const rows = validate(records, format, batch);
    const name = safeName(String(filename || rows[0].label || '').replace(/\.(?:zip|mp3|wav|flac|ogg|m4a)$/i, ''));
    if (format === 'zip' && (rows.length * 2 >= 65535 || rows.reduce((n, r) => n + r.blob.size + 2048, 0) >= 0xffffffff)) {
        throw new Error('录音超过 ZIP 上限，请分批导出');
    }
    const decode = format === 'wav' || (format === 'zip' && !batch && lyrics && rows.length > 1);
    if (decode && typeof OfflineAudioContext !== 'function') throw new Error('当前浏览器不支持音频解码，可关闭歌词后下载原始分段');
    // decodeAudioData resamples each full source to this context's rate.
    // Timestamp and WAV length come from exactly the same sample count.
    const decoder = decode ? new OfflineAudioContext(2, 1, sampleRate) : null;
    const archive = format === 'zip' ? zipWriter(signal) : null;
    const files = [];
    const parts = [];
    const lrc = [];
    let frames = 0;
    let channels = 1;
    try {
        for (let i = 0; i < rows.length; i++) {
            signal?.throwIfAborted();
            const row = rows[i];
            if (lyrics && !batch) lrc.push(line(row, frames));
            if (decoder) {
                let buffer;
                try {
                    buffer = await decoder.decodeAudioData(await row.blob.arrayBuffer());
                    if (!buffer.length || buffer.sampleRate !== sampleRate) throw new Error('解码结果无效');
                } catch (cause) {
                    signal?.throwIfAborted();
                    throw new Error('第 ' + (i + 1) + ' 段音频解码失败，请重新生成或关闭歌词下载原始分段', { cause });
                }
                signal?.throwIfAborted();
                frames += buffer.length;
                if (format === 'wav') {
                    channels = Math.max(channels, buffer.numberOfChannels);
                    await appendPcm(parts, buffer, signal, normalize ? loudnessGain(buffer) : 1);
                }
            }
            if (format !== 'wav') {
                const ext = extension(row.blob, new Uint8Array(await row.blob.slice(0, 12).arrayBuffer()));
                if (archive) {
                    const track = String(i + 1).padStart(3, '0') + (batch ? '-' + safeName(row.speaker || row.label || 'TTS') : '');
                    await archive.add(track + '.' + ext, row.blob);
                    if (batch && lyrics) await archive.add(track + '.lrc', lyricsBlob([line(row, 0)]));
                } else files.push({ name: name + '.' + ext, blob: row.blob });
            }
            onProgress?.(i + 1, rows.length);
        }
        if (format === 'wav') files.push({ name: name + '.wav', blob: await finishWav(parts, frames, channels, signal) });
        if (lrc.length) {
            const subtitle = { name: name + '.lrc', blob: lyricsBlob(lrc) };
            if (archive) await archive.add(subtitle.name, subtitle.blob);
            else files.push(subtitle);
        }
        if (archive) files.push({ name: name + '.zip', blob: archive.finish() });
        signal?.throwIfAborted();
        return files;
    } finally {
        archive?.close();
    }
}

function download({ name, blob }) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = name;
    document.body.append(link);
    try {
        link.click();
    } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
}

export async function exportAudio(records, options) {
    const files = await prepareAudio(records, options);
    for (const file of files) {
        options?.signal?.throwIfAborted();
        download(file);
    }
    return files.map(file => file.name);
}
