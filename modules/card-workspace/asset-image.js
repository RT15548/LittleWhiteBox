import { COPY } from './copy.js';

export const CARD_IMAGE_DEFAULTS = Object.freeze({ quality: 0.9, minBytes: 256 * 1024 });
export const CARD_IMAGE_MODES = Object.freeze(['auto', 'webp', 'original']);

// APNG uses the PNG MIME type; its animation control chunk precedes image data.
async function animatedPng(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (bytes.length < 8 || ![137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value)) {
        throw new Error(COPY.assetDecode);
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let offset = 8; offset + 12 <= bytes.length;) {
        const length = view.getUint32(offset), end = offset + 12 + length;
        if (end > bytes.length) throw new Error(COPY.assetDecode);
        const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
        if (type === 'acTL') return true;
        if (type === 'IDAT' || type === 'IEND') return false;
        offset = end;
    }
    throw new Error(COPY.assetDecode);
}

export async function prepareCardImage(blob, options = {}) {
    const { mode = 'auto', quality = CARD_IMAGE_DEFAULTS.quality, maxEdge } = options;
    if (!CARD_IMAGE_MODES.includes(mode) || !Number.isFinite(quality) || quality < 0 || quality > 1
        || (mode === 'original' && (options.quality !== undefined || maxEdge !== undefined))
        || (maxEdge !== undefined && (!Number.isSafeInteger(maxEdge) || maxEdge < 1))) throw new Error(COPY.assetOptions);
    const original = reason => ({ blob, converted: false, reason, originalSize: blob.size });
    if (mode === 'original') return original('original');
    const automatic = mode === 'auto' && options.quality === undefined && maxEdge === undefined;
    if (blob.type === 'image/gif') return original('animated');
    if (blob.type === 'image/webp') {
        if (automatic) return original('webp');
        // Animated WebP always has the animation bit in the VP8X feature flags.
        const header = new Uint8Array(await blob.slice(0, 21).arrayBuffer());
        if (String.fromCharCode(...header.subarray(12, 16)) === 'VP8X' && (header[20] & 2)) return original('animated');
    }
    if (automatic && blob.size < CARD_IMAGE_DEFAULTS.minBytes) return original('small');
    if (blob.type === 'image/png' && await animatedPng(blob)) return original('animated');
    function unavailable() {
        if (automatic) return original('unsupported');
        throw new Error(COPY.assetUnsupported);
    }
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return unavailable();
    const bitmap = await createImageBitmap(blob).catch(cause => { throw new Error(COPY.assetDecode, { cause }); });
    try {
        const scale = maxEdge ? Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height)) : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        const context = canvas.getContext('2d');
        if (!context) throw new Error(COPY.assetDecode);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const converted = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', quality));
        if (!converted?.size || converted.type !== 'image/webp') return unavailable();
        if (mode === 'auto' && options.quality === undefined && scale === 1 && converted.size >= blob.size) return original('not-smaller');
        return { blob: converted, converted: true, originalSize: blob.size };
    } finally { bitmap.close(); }
}
