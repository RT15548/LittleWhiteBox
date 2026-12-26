import { sha256 } from '../../libs/js-sha256.mjs';
import { INVALID_IMAGE, prepare } from './model.js';

// Remove only known metadata blocks. Pixel data, animation, colour profiles
// and PNG chunk CRCs stay byte-for-byte intact.
export function inspectArtwork(bytes, mime, strip = false) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const text = (i, n) => String.fromCharCode(...bytes.subarray(i, i + n));
    const ranges = [];
    let animated = false, transparent = false;
    if (mime === 'image/png') {
        transparent = [4, 6].includes(bytes[25]);
        for (let i = 8; i + 12 <= bytes.length;) {
            const end = i + 12 + view.getUint32(i);
            const type = text(i + 4, 4);
            if (type === 'acTL') animated = true;
            if (type === 'tRNS') transparent = true;
            if (['iTXt', 'tEXt', 'zTXt', 'eXIf'].includes(type)) ranges.push([i, end]);
            i = end;
        }
    } else if (mime === 'image/webp') {
        for (let i = 12; i + 8 <= bytes.length;) {
            const length = view.getUint32(i + 4, true);
            const end = i + 8 + length + length % 2;
            const type = text(i, 4);
            if (type === 'VP8X') {
                animated = !!(bytes[i + 8] & 2);
                transparent = !!(bytes[i + 8] & 16);
            }
            if (type === 'VP8L') transparent = !!(bytes[i + 12] & 16);
            if (['EXIF', 'XMP '].includes(type)) ranges.push([i, end]);
            i = end;
        }
    } else if (mime === 'image/jpeg') {
        for (let i = 2; i + 4 <= bytes.length && bytes[i] === 255;) {
            const marker = bytes[i + 1];
            if (marker === 218 || marker === 217) break;
            const end = i + 2 + view.getUint16(i + 2);
            if ([225, 237, 254].includes(marker)) ranges.push([i, end]);
            i = end;
        }
    } else if (mime === 'image/gif') {
        let frames = 0;
        const table = flags => flags & 128 ? 6 << (flags & 7) : 0;
        for (let i = 13 + table(bytes[10]); i < bytes.length;) {
            const start = i;
            let comment = false;
            if (bytes[i] === 44) {
                frames++;
                i += 11 + table(bytes[i + 9]);
            } else if (bytes[i] === 33) {
                if (bytes[i + 1] === 249 && (bytes[i + 3] & 1)) transparent = true;
                comment = bytes[i + 1] === 254 || text(i + 3, 11) === 'XMP DataXMP';
                i += 2;
            } else break;
            while (bytes[i]) i += 1 + bytes[i];
            i++;
            if (comment) ranges.push([start, i]);
        }
        animated = frames > 1;
    }
    const info = { animated, transparent, metadata: !!ranges.length };
    if (!strip || !ranges.length) return { info, bytes };
    const result = new Uint8Array(bytes.length);
    let from = 0, offset = 0;
    for (const [start, end] of ranges) {
        if (end > bytes.length) throw new Error(INVALID_IMAGE);
        result.set(bytes.subarray(from, start), offset);
        offset += start - from;
        from = end;
    }
    result.set(bytes.subarray(from), offset);
    const data = result.subarray(0, offset + bytes.length - from);
    if (mime === 'image/webp') {
        new DataView(data.buffer).setUint32(4, data.length - 8, true);
        if (text(12, 4) === 'VP8X') data[20] &= ~12;
    }
    return { info, bytes: data };
}

export async function outputImage(item, bytes, { optimize, strip }) {
    const clean = inspectArtwork(bytes, item.mime, strip).bytes;
    if (optimize && clean.length > 256 * 1024) {
        const image = await prepare(new Blob([clean], { type: item.mime }), { mode: 'auto' });
        if (image.bytes.length < clean.length) return image;
    }
    return { bytes: clean, metadata: { size: clean.length, digest: sha256(clean) } };
}
