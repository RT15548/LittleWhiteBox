import assert from 'node:assert/strict';
import test from 'node:test';
import { convertImageToJpeg } from '../gallery-image-codec.js';
import { embedJpegMetadata, pngTextToPlainText, readJpegMetadata, readPngTextEntries } from '../image-metadata.js';

// 契约（出错代价：花钱生成的图丢掉提示词与种子 / 存下来的 JPEG 打不开 / 无元数据的图被塞进垃圾段）：
// - 只搬运 PNG 的文本块（tEXt、未压缩 iTXt）；压缩块、像素数据、非 PNG 一律跳过，不猜、不补。
// - 写进 JPEG 的三个落点（EXIF UserComment / XMP / COM）都能原样读回，中文不乱码。
// - 嵌入不改动原有字节：除 SOI 之后插入的段以外逐字节相同，读图程序仍按 JPEG 解析。
// - 没有可写的文本时原样返回输入；单段塞不下只丢掉那一段，不影响其余段与画面。

const encoder = new TextEncoder();
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// SOI + 空 APP0 + SOS + 扫描数据 + EOI：只要段结构合法，转不转码都不影响这里要验的东西。
const JPEG_BYTES = Uint8Array.from([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x04,
    0xff, 0xda, 0x00, 0x04, 0x11, 0x22, 0x33,
    0xff, 0xd9,
]);
const JPEG_DATA_URL = `data:image/jpeg;base64,${toBase64(JPEG_BYTES)}`;
const COMMENT = JSON.stringify({ prompt: '1girl, 苍玄界, 长发', seed: 123456789, steps: 28, width: 832, height: 1216 });

function toBase64(bytes) {
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    return btoa(binary);
}

function fromBase64(value) {
    const binary = atob(value.slice(value.indexOf(',') + 1));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
}

function asLatin1(bytes) {
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return text;
}

function chunk(type, data) {
    const out = new Uint8Array(8 + data.length + 4);
    new DataView(out.buffer).setUint32(0, data.length);
    out.set(encoder.encode(type), 4);
    out.set(data, 8);
    // CRC 留 0：解析端不校验，这里只关心块结构。
    return out;
}

function textChunkData(keyword, text, type) {
    const head = encoder.encode(`${keyword}\0`);
    // tEXt 正文按规范是 latin1，实际生成器都直接写 UTF-8（中文提示词就是这样），解析端两种都认。
    if (type === 'tEXt') return Uint8Array.from([...head, ...encoder.encode(text)]);
    // iTXt: 压缩标志 0 + 压缩方法 0 + 空语言 + 空译名 + UTF-8 正文
    return Uint8Array.from([...head, 0, 0, 0, 0, ...encoder.encode(text)]);
}

function pngBytes(entries) {
    const parts = [Uint8Array.from(PNG_SIGNATURE), chunk('IHDR', Uint8Array.of(0, 0, 0, 2, 0, 0, 0, 2, 8, 6, 0, 0, 0))];
    for (const entry of entries) parts.push(chunk(entry.type || 'tEXt', textChunkData(entry.keyword, entry.text, entry.type || 'tEXt')));
    parts.push(chunk('IDAT', Uint8Array.of(1, 2, 3)), chunk('IEND', new Uint8Array(0)));
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
        merged.set(part, offset);
        offset += part.length;
    }
    return merged;
}

function pngDataUrl(entries) {
    return `data:image/png;base64,${toBase64(pngBytes(entries))}`;
}

function segments(value) {
    const bytes = fromBase64(value);
    const found = [];
    let offset = 2;
    while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
        const marker = bytes[offset + 1];
        if (marker === 0xda || marker === 0xd9) break;
        const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
        found.push({ marker, payload: bytes.subarray(offset + 4, offset + 2 + length) });
        offset += 2 + length;
    }
    return { bytes, found };
}

test('PNG 文本块：tEXt 与未压缩 iTXt 都读得到，别的东西一概跳过', () => {
    const url = pngDataUrl([
        { keyword: 'Software', text: 'NovelAI' },
        { keyword: 'Comment', text: COMMENT },
        { keyword: 'Description', text: '苍玄界', type: 'iTXt' },
    ]);
    assert.deepEqual(readPngTextEntries(url), [
        { keyword: 'Software', text: 'NovelAI' },
        { keyword: 'Comment', text: COMMENT },
        { keyword: 'Description', text: '苍玄界' },
    ]);
    assert.equal(pngTextToPlainText([{ keyword: 'Software', text: 'NovelAI' }]), 'Software: NovelAI');
    assert.deepEqual(readPngTextEntries(JPEG_DATA_URL), [], 'JPEG 没有 PNG 文本块');
    assert.deepEqual(readPngTextEntries(''), []);
    assert.deepEqual(readPngTextEntries('data:image/png;base64,AAAAAAAAAAA='), [], '签名不对时不硬解');
    const truncated = `data:image/png;base64,${toBase64(pngBytes([{ keyword: 'Software', text: 'NovelAI' }]).subarray(0, 20))}`;
    assert.deepEqual(readPngTextEntries(truncated), [], '截断的块不抛错');
});

test('UserComment 放 Comment 那串 JSON，其余字段落到 IFD0 文本标签', () => {
    const entries = readPngTextEntries(pngDataUrl([
        { keyword: 'Title', text: 'NovelAI generated image' },
        { keyword: 'Software', text: 'NovelAI' },
        { keyword: 'Source', text: 'Stable Diffusion XL 4BDE2A6E' },
        { keyword: 'Comment', text: COMMENT },
    ]));
    const metadata = readJpegMetadata(embedJpegMetadata(JPEG_DATA_URL, entries));
    // 读图端按 NovelAI 官网规则解 UserComment：取出 JSON 直接还原提示词与种子。
    assert.equal(metadata.userComment, COMMENT);
    assert.equal(JSON.parse(metadata.userComment).seed, 123456789);
    assert.equal(metadata.title, 'NovelAI generated image');
    assert.equal(metadata.description, '1girl, 苍玄界, 长发');
    assert.equal(metadata.source, 'Stable Diffusion XL 4BDE2A6E');
    assert.equal(metadata.software, 'NovelAI');
    assert.match(metadata.dateTime, /^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/);
    // XMP 只放提示词与工具名，JSON 不在里面重复。
    assert.match(metadata.xmp, /<dc:description><rdf:Alt><rdf:li xml:lang="x-default">1girl, 苍玄界, 长发<\/rdf:li>/);
    assert.match(metadata.xmp, /<xmp:CreatorTool>NovelAI<\/xmp:CreatorTool>/);
    assert.equal(metadata.xmp.includes('lwb:'), false, '不再重复写 lwb:Text / lwb:Field');
    assert.equal(metadata.xmp.includes('seed'), false);
});

test('UserComment 的字符集标记按内容选：纯 ASCII 用 ASCII，含中文用 UNICODE', () => {
    const asciiOnly = JSON.stringify({ prompt: '1girl, long hair', seed: 7 });
    const withCjk = JSON.stringify({ prompt: '1girl, 苍玄界', seed: 8 });
    const exifPayload = comment => segments(embedJpegMetadata(JPEG_DATA_URL, [{ keyword: 'Comment', text: comment }])).found[0].payload;
    const hasMarker = (payload, marker) => asLatin1(payload).includes(marker);
    assert.equal(hasMarker(exifPayload(asciiOnly), 'ASCII\0\0\0'), true);
    assert.equal(hasMarker(exifPayload(asciiOnly), 'UNICODE\0'), false);
    assert.equal(hasMarker(exifPayload(withCjk), 'UNICODE\0'), true);
    for (const comment of [asciiOnly, withCjk]) {
        assert.equal(readJpegMetadata(embedJpegMetadata(JPEG_DATA_URL, [{ keyword: 'Comment', text: comment }])).userComment, comment);
    }
});

test('嵌入只插入新段，原有字节逐字节保留', () => {
    const entries = readPngTextEntries(pngDataUrl([{ keyword: 'Comment', text: COMMENT }]));
    const written = embedJpegMetadata(JPEG_DATA_URL, entries);
    const { bytes, found } = segments(written);
    assert.deepEqual(found.map(segment => segment.marker), [0xe1, 0xe1, 0xe0], 'EXIF、XMP 插在 SOI 之后，原 APP0 完整跟在后面');
    assert.equal(asLatin1(found[0].payload.subarray(0, 6)), 'Exif\0\0');
    assert.equal(asLatin1(found[1].payload.subarray(0, 29)), 'http://ns.adobe.com/xap/1.0/\0');
    const inserted = 2 + found.slice(0, 2).reduce((sum, segment) => sum + segment.payload.length + 4, 0);
    assert.deepEqual([...bytes.subarray(inserted)], [...JPEG_BYTES.subarray(2)], '原 JPEG 从第 3 个字节起原样跟在后面');
    assert.deepEqual([...bytes.subarray(0, 2)], [0xff, 0xd8]);
    assert.equal(written.startsWith('data:image/jpeg;base64,'), true);
});

test('没有文本块时不动原图，空输入与非 JPEG 也不猜', () => {
    assert.equal(embedJpegMetadata(JPEG_DATA_URL, []), JPEG_DATA_URL);
    assert.equal(embedJpegMetadata(JPEG_DATA_URL, [{ keyword: '', text: 'x' }]), JPEG_DATA_URL);
    assert.equal(embedJpegMetadata(JPEG_DATA_URL, [{ keyword: 'Comment', text: '' }]), JPEG_DATA_URL);
    const png = pngDataUrl([{ keyword: 'Comment', text: 'x' }]);
    assert.equal(embedJpegMetadata(png, [{ keyword: 'Comment', text: 'x' }]), png, '输入不是 JPEG 时原样返回');
    assert.equal(readJpegMetadata(png), null);
    assert.equal(readJpegMetadata(''), null);
});

test('认不出的文本块不写空元数据', () => {
    // Stable Diffusion 一类服务把参数写进 parameters，不是 NovelAI 的 Comment 结构，
    // 认不出来就一个字段都不写，原图不变。
    const entries = readPngTextEntries(pngDataUrl([
        { keyword: 'parameters', text: 'a girl, masterpiece\nNegative prompt: lowres\nSteps: 20, Sampler: Euler a, Seed: 1' },
    ]));
    assert.equal(entries.length, 1);
    assert.equal(embedJpegMetadata(JPEG_DATA_URL, entries), JPEG_DATA_URL);
});

test('塞不下就原样返回，不写半截元数据', () => {
    // JSON 里的提示词本身就超过单段上限，EXIF 与 XMP 都装不下：整段放弃，原图不变。
    const huge = JSON.stringify({ prompt: 'A'.repeat(70000), seed: 1 });
    assert.equal(embedJpegMetadata(JPEG_DATA_URL, [{ keyword: 'Comment', text: huge }]), JPEG_DATA_URL);
});

test('转 JPEG 时按开关带上元数据，关掉就只是纯画面', async t => {
    const state = { jpeg: `data:image/jpeg;base64,${toBase64(JPEG_BYTES)}`, blobs: [] };
    const globals = {
        createImageBitmap: async blob => {
            state.blobs.push(new Uint8Array(await blob.arrayBuffer()));
            return { width: 2, height: 2, close() {} };
        },
        document: { createElement() {
            return {
                width: 0, height: 0,
                getContext: () => ({ fillStyle: '', fillRect() {}, drawImage() {} }),
                toBlob(callback) { queueMicrotask(() => callback(new Blob(['jpeg'], { type: 'image/jpeg' }))); },
            };
        } },
        FileReader: class {
            readAsDataURL() {
                queueMicrotask(() => {
                    this.result = state.jpeg;
                    this.onload();
                });
            }
            abort() {}
        },
    };
    for (const [name, value] of Object.entries(globals)) {
        const previous = Object.getOwnPropertyDescriptor(globalThis, name);
        Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
        t.after(() => {
            if (previous) Object.defineProperty(globalThis, name, previous);
            else delete globalThis[name];
        });
    }
    const png = pngDataUrl([{ keyword: 'Software', text: 'NovelAI' }, { keyword: 'Comment', text: COMMENT }]);
    const plain = await convertImageToJpeg(png);
    assert.equal(plain, state.jpeg, '默认不写元数据，与过去行为一致');
    assert.equal(readJpegMetadata(plain).comment, '');
    const kept = await convertImageToJpeg(png, { keepMetadata: true });
    assert.equal(readJpegMetadata(kept).userComment.includes('"seed":123456789'), true);
    assert.equal(kept.startsWith('data:image/jpeg;base64,'), true);
});
