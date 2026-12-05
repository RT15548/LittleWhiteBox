// 图片元数据：把 PNG 里的文本块搬到 JPEG 里。
// NovelAI 出图是 PNG，提示词、种子、尺寸这些参数写在 tEXt 块里（Software / Comment / Description …）。
// 转成 JPEG 时这些块会整个丢掉，所以这里按 NovelAI 自己的 JPEG/WebP 导出规则写回去：
//   EXIF UserComment —— 原样放 Comment 那串 JSON（读图工具靠它还原提示词与种子）
//   EXIF 其余字段   —— DocumentName / ImageDescription / Model / Software，对应 Title / Description / Source / Software
//   XMP             —— dc:description 放提示词，lwb:Text 放完整文本（UTF-8，中文不乱码）
//   COM             —— 同一串 JSON，直接扫字节也能拿到
// 只处理文本块（tEXt 与未压缩的 iTXt），压缩块和像素数据一概不碰；不依赖 DOM，便于单测。

const PNG_SIGNATURE = Object.freeze([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const TEXT_CHUNK_TYPES = new Set(['tEXt', 'iTXt']);
// APP1 / COM 的长度字段是 2 字节，且包含长度字段自身，所以负载上限是 65533。
const MAX_SEGMENT_LENGTH = 65533;
const EXIF_HEADER = Object.freeze([0x45, 0x78, 0x69, 0x66, 0x00, 0x00]);
const TAG_DOCUMENT_NAME = 0x010d;
const TAG_IMAGE_DESCRIPTION = 0x010e;
const TAG_MODEL = 0x0110;
const TAG_SOFTWARE = 0x0131;
const TAG_DATE_TIME = 0x0132;
const TAG_ARTIST = 0x013b;
const TAG_COPYRIGHT = 0x8298;
const TAG_USER_COMMENT = 0x9286;
const TYPE_ASCII = 2;
const TYPE_UNDEFINED = 7;
// EXIF UserComment 的 8 字节字符集标记；读图端按它决定 UTF-16 还是 UTF-8。
const COMMENT_MARKER_ASCII = Object.freeze([0x41, 0x53, 0x43, 0x49, 0x49, 0x00, 0x00, 0x00]);
const COMMENT_MARKER_UNICODE = Object.freeze([0x55, 0x4e, 0x49, 0x43, 0x4f, 0x44, 0x45, 0x00]);

const utf8 = new TextDecoder();
const utf8Strict = new TextDecoder('utf-8', { fatal: true });
const utf16be = new TextDecoder('utf-16be');
const latin1 = new TextDecoder('latin1');
const encoder = new TextEncoder();
const XMP_HEADER = encoder.encode('http://ns.adobe.com/xap/1.0/\0');

function splitImageValue(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return { header: '', body: '' };
    const match = raw.match(/^data:([^,]*);base64,/i);
    const body = (match ? raw.slice(match[0].length) : raw).replace(/\s+/g, '');
    return { header: match ? match[0] : '', body };
}

function bytesFromBase64(body) {
    const binary = atob(body);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
}

function base64FromBytes(bytes) {
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    }
    return btoa(binary);
}

function concatBytes(...parts) {
    const total = parts.reduce((sum, part) => sum + part.length, 0);
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const part of parts) {
        merged.set(part, offset);
        offset += part.length;
    }
    return merged;
}

function startsWith(bytes, prefix) {
    if (bytes.length < prefix.length) return false;
    return prefix.every((value, index) => bytes[index] === value);
}

function isPng(bytes) {
    return bytes.length >= PNG_SIGNATURE.length && PNG_SIGNATURE.every((value, index) => bytes[index] === value);
}

function isJpeg(bytes) {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8;
}

function asciiBytes(text) {
    const body = encoder.encode(String(text));
    return concatBytes(body, Uint8Array.of(0));
}

function escapeXml(text) {
    return String(text)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

function formatExifDate(date) {
    const pad = value => String(value).padStart(2, '0');
    return `${date.getFullYear()}:${pad(date.getMonth() + 1)}:${pad(date.getDate())} `
        + `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

// tEXt 的正文按规范是 ISO-8859-1，但生成器普遍直接塞 UTF-8（提示词里的中文就是），
// 所以先按 UTF-8 严格解，解不开才退回 latin1——两种写法都不乱码。
function decodeTextChunkBody(bytes) {
    try { return utf8Strict.decode(bytes); }
    catch (error) {
        if (error instanceof TypeError) return latin1.decode(bytes);
        throw error;
    }
}

function parseTextChunk(type, data) {
    const separator = data.indexOf(0);
    if (separator <= 0) return null;
    const keyword = latin1.decode(data.subarray(0, separator)).trim();
    if (!keyword) return null;
    if (type === 'tEXt') {
        const text = decodeTextChunkBody(data.subarray(separator + 1));
        return text ? { keyword, text } : null;
    }
    // iTXt: keyword\0 压缩标志(1) 压缩方法(1) 语言\0 译名\0 正文(UTF-8)。压缩过的正文解不开，跳过。
    if (data.length < separator + 3) return null;
    if (data[separator + 1] !== 0) return null;
    const language = data.indexOf(0, separator + 3);
    if (language < 0) return null;
    const translated = data.indexOf(0, language + 1);
    if (translated < 0) return null;
    const text = utf8.decode(data.subarray(translated + 1));
    return text ? { keyword, text } : null;
}

/**
 * 读出 PNG 的全部文本块。输入可以是 data URL 或裸 base64；不是 PNG 或没有文本块时返回空数组。
 * @param {string} value
 * @returns {Array<{ keyword: string, text: string }>}
 */
export function readPngTextEntries(value) {
    const { body } = splitImageValue(value);
    if (!body) return [];
    let bytes;
    try { bytes = bytesFromBase64(body); }
    catch (error) { if (error instanceof RangeError) return []; throw error; }
    if (!isPng(bytes)) return [];
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const entries = [];
    let offset = PNG_SIGNATURE.length;
    while (offset + 8 <= bytes.length) {
        const length = view.getUint32(offset);
        const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
        const dataStart = offset + 8;
        const dataEnd = dataStart + length;
        if (dataEnd + 4 > bytes.length) break;
        if (TEXT_CHUNK_TYPES.has(type)) {
            const entry = parseTextChunk(type, bytes.subarray(dataStart, dataEnd));
            if (entry) entries.push(entry);
        }
        if (type === 'IEND') break;
        offset = dataEnd + 4;
    }
    return entries;
}

/** 把文本块拼成给人看的一整段："Software: NovelAI" 这样的逐行文本。 */
export function pngTextToPlainText(entries = []) {
    return entries.map(entry => `${entry.keyword}: ${entry.text}`).join('\n');
}

function buildSegment(marker, payload) {
    if (payload.length > MAX_SEGMENT_LENGTH) return null;
    const segment = new Uint8Array(payload.length + 4);
    segment[0] = 0xff;
    segment[1] = marker;
    segment[2] = (payload.length + 2) >> 8;
    segment[3] = (payload.length + 2) & 0xff;
    segment.set(payload, 4);
    return segment;
}

function utf16beBytes(text) {
    const source = String(text);
    const bytes = new Uint8Array(source.length * 2);
    for (let index = 0; index < source.length; index += 1) {
        const code = source.charCodeAt(index);
        bytes[index * 2] = code >> 8;
        bytes[index * 2 + 1] = code & 0xff;
    }
    return bytes;
}

// EXIF 的 UserComment 自带 8 字节字符集标记：纯 ASCII 用 "ASCII\0\0\0"（后面按 UTF-8 读），
// 有非 ASCII 字符时用 "UNICODE\0"（后面是大端 UTF-16）——按这个标记解码的读图工具都不会乱码。
function userCommentBytes(text) {
    if (/^[\x20-\x7e\r\n\t]*$/.test(text)) {
        return concatBytes(Uint8Array.from(COMMENT_MARKER_ASCII), encoder.encode(text));
    }
    return concatBytes(Uint8Array.from(COMMENT_MARKER_UNICODE), utf16beBytes(text));
}

/**
 * 组装 EXIF 的 IFD0。textFields 是 {tag, value} 的 ASCII 文本字段，
 * userComment 单独走 UNDEFINED + 字符集标记。
 */
function buildExifSegment({ textFields = [], dateTime, userComment }) {
    const fields = textFields
        .filter(field => field.value)
        .map(field => ({ tag: field.tag, type: TYPE_ASCII, data: asciiBytes(field.value) }));
    if (dateTime) fields.push({ tag: TAG_DATE_TIME, type: TYPE_ASCII, data: asciiBytes(dateTime) });
    if (userComment) fields.push({ tag: TAG_USER_COMMENT, type: TYPE_UNDEFINED, data: userCommentBytes(userComment) });
    if (!fields.length) return null;
    fields.sort((left, right) => left.tag - right.tag);
    const ifdOffset = 8;
    let dataOffset = ifdOffset + 2 + fields.length * 12 + 4;
    const blocks = [];
    const records = fields.map((field) => {
        const record = new Uint8Array(12);
        const view = new DataView(record.buffer);
        view.setUint16(0, field.tag);
        view.setUint16(2, field.type);
        view.setUint32(4, field.data.length);
        if (field.data.length <= 4) {
            record.set(field.data, 8);
        } else {
            view.setUint32(8, dataOffset);
            blocks.push({ offset: dataOffset, data: field.data });
            dataOffset += field.data.length;
        }
        return record;
    });
    const tiff = new Uint8Array(dataOffset);
    const view = new DataView(tiff.buffer);
    view.setUint16(0, 0x4d4d); // "MM"：大端 TIFF
    view.setUint16(2, 0x002a);
    view.setUint32(4, ifdOffset);
    view.setUint16(ifdOffset, fields.length);
    records.forEach((record, index) => tiff.set(record, ifdOffset + 2 + index * 12));
    view.setUint32(ifdOffset + 2 + fields.length * 12, 0);
    for (const block of blocks) tiff.set(block.data, block.offset);
    return buildSegment(0xe1, concatBytes(Uint8Array.from(EXIF_HEADER), tiff));
}

function buildXmpSegment({ description, software, text, entries }) {
    const fields = entries
        .map(entry => `<lwb:Field lwb:keyword="${escapeXml(entry.keyword)}">${escapeXml(entry.text)}</lwb:Field>`)
        .join('');
    const packet = '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>\n'
        + '<x:xmpmeta xmlns:x="adobe:ns:meta/">\n'
        + '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">\n'
        + '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"'
        + ' xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:lwb="urn:littlewhitebox:image-metadata:1.0">\n'
        + (description ? `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(description)}</rdf:li></rdf:Alt></dc:description>\n` : '')
        + (software ? `<xmp:CreatorTool>${escapeXml(software)}</xmp:CreatorTool>\n` : '')
        + `<lwb:Text>${escapeXml(text)}</lwb:Text>\n`
        + (fields ? `${fields}\n` : '')
        + '</rdf:Description>\n</rdf:RDF>\n</x:xmpmeta>\n<?xpacket end="w"?>';
    return buildSegment(0xe1, concatBytes(XMP_HEADER, encoder.encode(packet)));
}

function readEntryValue(entries, keyword) {
    const found = entries.find(entry => entry.keyword.toLowerCase() === keyword.toLowerCase());
    return found ? found.text : '';
}

function promptFromComment(comment) {
    if (!comment) return '';
    try {
        const parsed = JSON.parse(comment);
        return typeof parsed?.prompt === 'string' ? parsed.prompt : '';
    } catch (error) {
        if (error instanceof SyntaxError) return '';
        throw error;
    }
}

/**
 * 把 PNG 文本块写进 JPEG。输入不是 JPEG 或没有可写的文本时原样返回。
 * @param {string} value JPEG 的 data URL 或裸 base64
 * @param {Array<{ keyword: string, text: string }>} entries
 * @returns {string}
 */
export function embedJpegMetadata(value, entries = []) {
    const list = (Array.isArray(entries) ? entries : [])
        .filter(entry => entry && typeof entry.keyword === 'string' && entry.keyword && typeof entry.text === 'string' && entry.text);
    if (!list.length) return value;
    const { header, body } = splitImageValue(value);
    if (!body) return value;
    let bytes;
    try { bytes = bytesFromBase64(body); }
    catch (error) { if (error instanceof RangeError) return value; throw error; }
    if (!isJpeg(bytes)) return value;

    const text = pngTextToPlainText(list);
    const comment = readEntryValue(list, 'Comment');
    const title = readEntryValue(list, 'Title');
    const software = readEntryValue(list, 'Software');
    const source = readEntryValue(list, 'Source');
    const description = readEntryValue(list, 'Description') || promptFromComment(comment) || title;
    const segments = [
        // UserComment 必须是 Comment 那串 JSON 本身：读图工具按 JSON 还原提示词与种子，
        // 换成给人看的说明文字就解析不出来了。其余信息落在 IFD0 的文本字段里。
        buildExifSegment({
            textFields: [
                { tag: TAG_DOCUMENT_NAME, value: title },
                { tag: TAG_IMAGE_DESCRIPTION, value: description },
                { tag: TAG_MODEL, value: source },
                { tag: TAG_SOFTWARE, value: software },
                { tag: TAG_ARTIST, value: readEntryValue(list, 'Artist') },
                { tag: TAG_COPYRIGHT, value: readEntryValue(list, 'Copyright') },
            ],
            dateTime: formatExifDate(new Date()),
            userComment: comment,
        }),
        buildXmpSegment({ description, software, text, entries: list }),
        buildSegment(0xfe, encoder.encode(comment || text)),
    ].filter(Boolean);
    if (!segments.length) return value;

    const merged = concatBytes(bytes.subarray(0, 2), ...segments, bytes.subarray(2));
    return `${header}${base64FromBytes(merged)}`;
}

function trimNul(text) {
    return text.replace(/\0+$/, '');
}

function textField(payload) {
    return trimNul(utf8.decode(payload));
}

function readExifFields(payload) {
    const fields = { documentName: '', imageDescription: '', model: '', software: '', artist: '', copyright: '', dateTime: '', userComment: '' };
    const tiff = payload.subarray(EXIF_HEADER.length);
    if (tiff.length < 8) return fields;
    const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
    const bigEndian = view.getUint16(0) === 0x4d4d;
    if (!bigEndian && view.getUint16(0) !== 0x4949) return fields;
    const ifdOffset = view.getUint32(4, !bigEndian);
    if (ifdOffset + 2 > tiff.length) return fields;
    const count = view.getUint16(ifdOffset, !bigEndian);
    for (let index = 0; index < count; index += 1) {
        const at = ifdOffset + 2 + index * 12;
        if (at + 12 > tiff.length) break;
        const tag = view.getUint16(at, !bigEndian);
        const size = view.getUint32(at + 4, !bigEndian);
        const inline = size <= 4;
        const start = inline ? at + 8 : view.getUint32(at + 8, !bigEndian);
        if (!inline && (start + size > tiff.length || start < 0)) continue;
        const data = tiff.subarray(start, inline ? at + 8 + size : start + size);
        if (tag === TAG_DOCUMENT_NAME) fields.documentName = textField(data);
        else if (tag === TAG_IMAGE_DESCRIPTION) fields.imageDescription = textField(data);
        else if (tag === TAG_MODEL) fields.model = textField(data);
        else if (tag === TAG_SOFTWARE) fields.software = textField(data);
        else if (tag === TAG_ARTIST) fields.artist = textField(data);
        else if (tag === TAG_COPYRIGHT) fields.copyright = textField(data);
        else if (tag === TAG_DATE_TIME) fields.dateTime = textField(data);
        else if (tag === TAG_USER_COMMENT) {
            fields.userComment = trimNul(startsWith(data, Uint8Array.from(COMMENT_MARKER_UNICODE))
                ? utf16be.decode(data.subarray(8))
                : utf8.decode(data.length > 8 ? data.subarray(8) : data));
        }
    }
    return fields;
}

/**
 * 读回自己写进去的元数据；不是 JPEG 或没有元数据时各字段为空串。
 * @param {string} value
 * @returns {{ userComment: string, xmp: string, comment: string, title: string, description: string,
 *   source: string, software: string, dateTime: string } | null}
 */
export function readJpegMetadata(value) {
    const { body } = splitImageValue(value);
    if (!body) return null;
    let bytes;
    try { bytes = bytesFromBase64(body); }
    catch (error) { if (error instanceof RangeError) return null; throw error; }
    if (!isJpeg(bytes)) return null;
    const result = {
        userComment: '', xmp: '', comment: '', title: '', description: '', source: '', software: '', dateTime: '',
    };
    let offset = 2;
    while (offset + 4 <= bytes.length && bytes[offset] === 0xff) {
        const marker = bytes[offset + 1];
        // SOS 之后是熵编码数据，FF 也可能出现在里面，到此为止。
        if (marker === 0xd9 || marker === 0xda) break;
        const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
        if (length < 2) break;
        const payload = bytes.subarray(offset + 4, offset + 2 + length);
        if (marker === 0xe1 && startsWith(payload, Uint8Array.from(EXIF_HEADER))) {
            const fields = readExifFields(payload);
            result.software ||= fields.software;
            result.dateTime ||= fields.dateTime;
            result.userComment ||= fields.userComment;
            result.title ||= fields.documentName;
            result.description ||= fields.imageDescription;
            result.source ||= fields.model;
        } else if (marker === 0xe1 && startsWith(payload, XMP_HEADER)) {
            result.xmp ||= utf8.decode(payload.subarray(XMP_HEADER.length));
        } else if (marker === 0xfe) {
            result.comment ||= utf8.decode(payload);
        }
        offset += 2 + length;
    }
    return result;
}
