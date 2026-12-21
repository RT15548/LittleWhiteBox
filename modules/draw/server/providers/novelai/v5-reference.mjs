import { parentPort, workerData } from 'node:worker_threads';
import contract from '../../../providers/novelai/character-reference-contract.cjs';
import layout from '../../../providers/novelai/character-reference-layout.cjs';
import { decodePortrait, encodePortraitPng } from '../image-decoder.mjs';

// Sample at pixel centers, bilinearly blending over an opaque black canvas.
function resizePortrait(image, { width, height, x, y, w, h }) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    const src = image.data;
    for (let row = 0; row < h; row++) {
        const sy = Math.max(0, (row + 0.5) * image.height / h - 0.5);
        const top = Math.floor(sy);
        const bottom = Math.min(top + 1, image.height - 1);
        const dy = sy - top;
        let out = ((y + row) * width + x) * 4;
        for (let col = 0; col < w; col++, out += 4) {
            const sx = Math.max(0, (col + 0.5) * image.width / w - 0.5);
            const left = Math.floor(sx);
            const right = Math.min(left + 1, image.width - 1);
            const dx = sx - left;
            const a = (top * image.width + left) * 4;
            const b = (top * image.width + right) * 4;
            const c = (bottom * image.width + left) * 4;
            const d = (bottom * image.width + right) * 4;
            const wa = (1 - dx) * (1 - dy) * src[a + 3] / 255;
            const wb = dx * (1 - dy) * src[b + 3] / 255;
            const wc = (1 - dx) * dy * src[c + 3] / 255;
            const wd = dx * dy * src[d + 3] / 255;
            for (let channel = 0; channel < 3; channel++) {
                data[out + channel] = src[a + channel] * wa + src[b + channel] * wb
                    + src[c + channel] * wc + src[d + channel] * wd;
            }
        }
    }
    return { data, width, height };
}

async function prepareV5Reference() {
    const bytes = Buffer.from(workerData, 'base64');
    if (!contract.isCharacterReferencePng(bytes)) throw new Error(contract.READ_ERROR);
    const image = await decodePortrait(bytes);
    const target = layout.v5ReferenceLayout(image);
    if (image.width === target.width && image.height === target.height) return bytes;
    return encodePortraitPng(resizePortrait(image, target));
}

prepareV5Reference().then(png => parentPort.postMessage(png, png.byteLength === png.buffer.byteLength ? [png.buffer] : []))
    .catch(error => parentPort.postMessage({ error }));
