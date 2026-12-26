import { INVALID, validateBook } from './model.js';
import { crc } from './checksum.js';

// A complete, ordinary 1px PNG with one private, uncompressed UTF-8 iTXt
// entry. Both host versions enumerate only images in the Sprites directory.
const pixel = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='), c => c.charCodeAt(0));
const offset = pixel.length - 12;
const encoder = new TextEncoder();
const keyword = encoder.encode('iTXtLWB.CardGallery.1\0\0\0\0\0');

export function encodeCover(book) {
    const body = encoder.encode(JSON.stringify(book));
    const length = keyword.length + body.length;
    const bytes = new Uint8Array(pixel.length + length + 8);
    const view = new DataView(bytes.buffer);
    bytes.set(pixel.subarray(0, offset));
    view.setUint32(offset, length - 4);
    bytes.set(keyword, offset + 4);
    bytes.set(body, offset + 4 + keyword.length);
    view.setUint32(offset + 4 + length, crc(bytes.subarray(offset + 4, offset + 4 + length)));
    bytes.set(pixel.subarray(offset), offset + length + 8);
    return bytes;
}

export function decodeCover(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const end = bytes.length - 16;
    if (end <= offset + 4 + keyword.length || view.getUint32(offset) !== end - offset - 8
        || !keyword.every((byte, i) => bytes[offset + 4 + i] === byte)
        || view.getUint32(end) !== crc(bytes.subarray(offset + 4, end))) throw new Error(INVALID);
    return validateBook(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(offset + 4 + keyword.length, end))));
}
