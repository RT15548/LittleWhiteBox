import { imageSize } from 'image-size';
import { GifReader } from 'omggif';
import decodePng, { init as initPng } from '@jsquash/png/decode.js';
import encodePng from '@jsquash/png/encode.js';
import decodeJpeg, { init as initJpeg } from '@jsquash/jpeg/decode.js';
import encodeJpeg, { init as initJpegEncoder } from '@jsquash/jpeg/encode.js';
import decodeWebp, { init as initWebp } from '@jsquash/webp/decode.js';
import { loadDecoderAsset } from './image-decoder-assets.mjs';

// Bound the decoded allocation independently of the upstream response byte limit.
const MAX_PIXELS = 64 * 1024 * 1024;
const decoders = {
    'image/png': { init: initPng, decode: decodePng },
    'image/jpeg': { init: initJpeg, decode: decodeJpeg },
    'image/webp': { init: initWebp, decode: decodeWebp },
};
const initialized = new Map();
// The PNG WASM binding returns ImageData; Node has no DOM implementation.
globalThis.ImageData ??= class ImageData {
    constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};

async function initialize(name, init) {
    if (!initialized.has(name)) {
        initialized.set(name, Promise.resolve(loadDecoderAsset(name)).then(bytes => WebAssembly.compile(bytes)).then(wasm => init(wasm)));
    }
    await initialized.get(name);
}

function halfSize({ width, height, data }) {
    const w = Math.floor(width / 2);
    const h = Math.floor(height / 2);
    const pixels = new Uint8ClampedArray(w * h * 4);
    const stride = width * 4;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const src = y * 2 * stride + x * 8;
            const dest = (y * w + x) * 4;
            for (let c = 0; c < 4; c++) {
                const i = src + c;
                pixels[dest + c] = (data[i] + data[i + 4] + data[i + stride] + data[i + stride + 4]) / 4;
            }
        }
    }
    return new ImageData(pixels, w, h);
}

export async function decodePortrait(buffer, signal) {
    const { width, height } = imageSize(buffer);
    if (!width || !height || width * height > MAX_PIXELS) throw new Error('Invalid portrait dimensions');
    await initialize('image/png', initPng);
    signal?.throwIfAborted();
    return decodePng(buffer);
}

export async function encodePortraitPng(image) {
    await initialize('image/png', initPng);
    return Buffer.from(await encodePng(image));
}

export async function compressPortrait(buffer, budget, signal) {
    let image = await decodePortrait(buffer, signal);
    await initialize('jpeg-encoder', initJpegEncoder);
    while (Math.max(image.width, image.height) >= 256) {
        signal?.throwIfAborted();
        const jpeg = await encodeJpeg(image, { quality: 86 });
        if (jpeg.byteLength <= budget) return Buffer.from(jpeg).toString('base64');
        if (Math.min(image.width, image.height) < 2 || Math.max(image.width, image.height) < 512) break;
        image = halfSize(image);
    }
}

export async function isDecodableImage(buffer, mime) {
    let dimensions;
    try { dimensions = imageSize(buffer); }
    catch { return false; }
    const { width, height } = dimensions;
    if (!width || !height || width * height > MAX_PIXELS) return false;
    if (mime === 'image/gif') {
        try {
            const gif = new GifReader(buffer);
            if (!gif.numFrames() || buffer.at(-1) !== 0x3b) return false;
            const frame = gif.frameInfo(0);
            if (!frame.width || !frame.height || frame.x + frame.width > width || frame.y + frame.height > height) return false;
            gif.decodeAndBlitFrameRGBA(0, new Uint8Array(width * height * 4));
            return true;
        } catch { return false; }
    }
    const decoder = decoders[mime];
    if (!decoder) return false;
    await initialize(mime, decoder.init);
    try {
        const result = await decoder.decode(buffer);
        return result.width > 0 && result.height > 0 && result.data.byteLength === result.width * result.height * 4;
    } catch { return false; }
}
