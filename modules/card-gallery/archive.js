import { strFromU8, strToU8, Inflate, Zip, ZipPassThrough } from '../../libs/fflate.mjs';
import { dimensions, INVALID, MAX_BYTES, portable, totalBytes, verifyBytes, zipPath } from './model.js';
import { ART, CARD, ICON, INVALID_CHARX, readCharacterEntries } from './charx.js';
import { crc } from './checksum.js';

const FORMAT = 'littlewhitebox.card-gallery/1';
const MANIFEST = 'manifest.json';
const MAX_MANIFEST = 8 * 1024 * 1024;
const TOO_LARGE = '资源包超过 512 MB，请先压缩图片。';
const CHUNK = 16 * 1024;
export class GalleryArchiveError extends Error {}

export async function writeZip(items, read, progress, signal, headers, pathFor) {
    if (totalBytes(items) > MAX_BYTES) throw new Error(TOO_LARGE);
    const chunks = [];
    let size = 0;
    const zip = new Zip((error, bytes) => {
        if (error) throw error;
        size += bytes.length;
        if (size > MAX_BYTES) throw new Error(TOO_LARGE);
        chunks.push(new Blob([bytes]));
    });
    const add = (name, bytes) => {
        const entry = new ZipPassThrough(name);
        zip.add(entry);
        entry.push(bytes, true);
    };
    const prefix = headers?.has(CARD) ? ART : '';
    for (const [path, bytes] of headers ?? []) add(path, bytes);
    let written = 0;
    const total = totalBytes(items);
    for (const [index, item] of items.entries()) {
        signal?.throwIfAborted();
        const bytes = await read(item, index);
        signal?.throwIfAborted();
        verifyBytes(item, bytes);
        const path = zipPath(item);
        add(pathFor ? pathFor(item) : headers ? prefix + path : path.slice('images/'.length), bytes);
        written += item.size;
        progress?.(index + 1, items.length, { phase: 'export', name: item.name, bytes: written, totalBytes: total });
    }
    zip.end();
    return new Blob(chunks, { type: 'application/zip' });
}

export function pack(book, read, progress, signal, character) {
    const manifest = strToU8(JSON.stringify({ format: FORMAT, book: portable(book) }));
    if (manifest.length > MAX_MANIFEST) throw new Error(INVALID);
    const headers = new Map(character);
    headers.set(MANIFEST, manifest);
    return writeZip(book.items, read, progress, signal, headers);
}

// Locate entries from the ZIP directory: an image can contain the exact
// same byte patterns as a streaming ZIP header or end-of-entry marker.
async function directoryOf(file, signal) {
    const footer = new DataView(await file.slice(-22).arrayBuffer());
    if (footer.byteLength !== 22 || footer.getUint32(0, true) !== 0x06054b50) throw new Error(INVALID);
    const count = footer.getUint16(10, true), length = footer.getUint32(12, true), start = footer.getUint32(16, true);
    if (length + start + 22 !== file.size || length > 2 * MAX_MANIFEST) throw new Error(INVALID);
    const directory = new DataView(await file.slice(start, start + length).arrayBuffer());
    const entries = new Map();
    let offset = 0;
    for (let index = 0; index < count; index++) {
        signal?.throwIfAborted();
        const u16 = pos => directory.getUint16(offset + pos, true);
        const u32 = pos => directory.getUint32(offset + pos, true);
        if (u32(0) !== 0x02014b50) throw new Error(INVALID);
        const nameLength = u16(28);
        const name = strFromU8(new Uint8Array(directory.buffer, offset + 46, nameLength));
        if (entries.has(name)) throw new Error(INVALID);
        entries.set(name, { name, nameLength, start, flags: u16(8), method: u16(10), checksum: u32(16),
            compressed: u32(20), size: u32(24), header: u32(42) });
        offset += 46 + u16(28) + u16(30) + u16(32);
    }
    if (offset !== length) throw new Error(INVALID);
    return entries;
}

async function readEntry(file, entry, signal) {
    signal?.throwIfAborted();
    const { name, nameLength, start, flags, method, compressed, size, header, checksum } = entry;
    if ((flags & 1) || !size || !compressed || ![0, 8].includes(method)) throw new Error(INVALID);
    const local = new DataView(await file.slice(header, header + 30 + nameLength).arrayBuffer());
    if (local.getUint32(0, true) !== 0x04034b50 || local.getUint16(8, true) !== method
        || local.getUint16(26, true) !== nameLength || strFromU8(new Uint8Array(local.buffer, 30)) !== name) throw new Error(INVALID);
    const from = header + local.byteLength + local.getUint16(28, true);
    if (from + compressed > start || (!method && size !== compressed)) throw new Error(INVALID);
    const data = file.slice(from, from + compressed);
    const content = method ? await inflate(data, size, signal) : data;
    // The manifest already covers each gallery image by digest.
    if ([CARD, ICON].includes(name) && crc(new Uint8Array(await content.arrayBuffer())) !== checksum) throw new Error(INVALID);
    return content;
}

// Our own images use ZIP's store method (zero-copy Blob slices). For deflated
// entries, bound actual output as well as the size declared in the directory.
async function inflate(data, size, signal) {
    const parts = [];
    let written = 0;
    const stream = new Inflate(bytes => {
        written += bytes.length;
        if (written > size) throw new Error(INVALID);
        parts.push(new Blob([bytes]));
    });
    for (let offset = 0; offset < data.size; offset += CHUNK) {
        signal?.throwIfAborted();
        const end = Math.min(offset + CHUNK, data.size);
        stream.push(new Uint8Array(await data.slice(offset, end).arrayBuffer()), end === data.size);
    }
    if (written !== size) throw new Error(INVALID);
    return new Blob(parts);
}

export const isCharX = file => /\.charx$/i.test(file.name);

async function headerOf(file, signal) {
    const files = await directoryOf(file, signal);
    const entry = files.get(MANIFEST);
    if (!entry || entry.size > MAX_MANIFEST || entry.compressed > MAX_MANIFEST) throw new Error(INVALID);
    const bytes = new Uint8Array(await (await readEntry(file, entry, signal)).arrayBuffer());
    const manifest = JSON.parse(strFromU8(bytes));
    if (manifest?.format !== FORMAT) throw new Error(INVALID);
    // A readable format marker identifies our file even when its CRC, book
    // or card is damaged. Validate those only after separating native files.
    return { files, manifest, valid: crc(bytes) === entry.checksum };
}

export async function probeWork(file, signal) {
    if (!isCharX(file)) return;
    try {
        const header = await headerOf(file, signal);
        return (progress, abort = signal, staged = false) => unpack(file, dimensions, abort, progress, header, staged);
    } catch {
        // No identifiable gallery manifest: leave all diagnostics to the host.
        return undefined;
    }
}

export async function unpack(file, inspect = dimensions, signal, progress, header, staged = false) {
    let charx = isCharX(file);
    if (file.size > MAX_BYTES) throw new GalleryArchiveError(TOO_LARGE);
    try {
        const { files, manifest, valid } = header ?? await headerOf(file, signal);
        charx ||= files.has(CARD);
        if (!valid) throw new Error(INVALID);
        const total = [...files.values()].reduce((sum, record) => sum + record.size, 0);
        if (total > MAX_BYTES) throw new GalleryArchiveError(TOO_LARGE);
        const book = portable(manifest.book);
        if (files.size !== book.items.length + (charx ? 3 : 1)) throw new Error(INVALID);
        const read = name => readEntry(file, files.get(name), signal);
        const character = charx ? await readCharacterEntries(read, book, inspect) : undefined;
        const images = new Map();
        const metadata = new Map();
        const count = totalBytes(book.items);
        let checked = 0;
        for (const [i, item] of book.items.entries()) {
            signal?.throwIfAborted();
            const path = (charx ? ART : '') + zipPath(item);
            if (files.get(path)?.size !== item.size) throw new Error(INVALID);
            const signature = [item.mime, item.width, item.height, item.size].join('/');
            if (metadata.has(item.digest) && metadata.get(item.digest) !== signature) throw new Error(INVALID);
            metadata.set(item.digest, signature);
            const load = async () => {
                const entry = await read(path);
                const image = entry.slice(0, entry.size, item.mime);
                const size = await inspect(image);
                signal?.throwIfAborted();
                if (size.width !== item.width || size.height !== item.height) throw new GalleryArchiveError(INVALID);
                return image;
            };
            if (staged) images.set(item.digest, load);
            else {
                const image = await load();
                verifyBytes(item, new Uint8Array(await image.arrayBuffer()));
                images.set(item.digest, image);
            }
            checked += item.size;
            progress?.(i + 1, book.items.length, { phase: 'check', name: item.name, bytes: checked, totalBytes: count });
        }
        return { book, images, character };
    } catch (cause) {
        signal?.throwIfAborted();
        if (cause instanceof GalleryArchiveError) throw cause;
        throw new GalleryArchiveError(charx ? INVALID_CHARX : INVALID, { cause });
    }
}

export function download(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
