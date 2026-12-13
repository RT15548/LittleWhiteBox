'use strict';

const { isCharacterReferenceFile, READ_ERROR } = require('../providers/novelai/character-reference-contract.cjs');

// Per image request, across all reference images, before base64 expansion.
const MAX_REFERENCE_BYTES = 4 * 1024 * 1024;
const MAX_REFERENCE_IMAGES = 14;
const MAX_CHARACTER_IMAGES = 4;
const MAX_STYLE_IMAGES = 4;
const STYLE_FILE_PATTERN = /^lwb-style-ref-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.png$/;
const STYLE_READ_ERROR = '画风参考图读取失败，请更换图片';
const isStyleReferenceFile = name => typeof name === 'string' && STYLE_FILE_PATTERN.test(name);
const isStoredReferenceFile = name => isCharacterReferenceFile(name) || isStyleReferenceFile(name);

function isCharacterReferenceSet({ file, extraFiles = [] }) {
    if (!Array.isArray(extraFiles) || extraFiles.length >= MAX_CHARACTER_IMAGES) return false;
    const files = [file, ...extraFiles];
    return files.every(isCharacterReferenceFile) && new Set(files).size === files.length;
}

function validateStyleFiles(files = []) {
    if (!Array.isArray(files) || files.length > MAX_STYLE_IMAGES || new Set(files).size !== files.length
        || Array.from(files).some(file => !isStyleReferenceFile(file))) throw new Error(STYLE_READ_ERROR);
    return files;
}

const MIME_EXTENSIONS = Object.freeze({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' });
const MIME_TYPES = Object.freeze(Object.keys(MIME_EXTENSIONS));

function base64Size(data) {
    if (typeof data !== 'string' || !data || data.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}(?![\s\S])/.test(data)) return -1;
    return data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
}

function hasDeclaredSignature(data, mimeType) {
    const header = atob(data.slice(0, 16));
    switch (mimeType) {
        case 'image/png': return header.startsWith('\x89PNG\r\n\x1a\n');
        case 'image/jpeg': return header.startsWith('\xff\xd8\xff');
        case 'image/webp': return header.startsWith('RIFF') && header.slice(8, 12) === 'WEBP';
        default: return false;
    }
}

function validateReferenceImages(value, field = 'referenceImages') {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > MAX_REFERENCE_IMAGES) throw new Error(`${field} must contain at most ${MAX_REFERENCE_IMAGES} images`);
    let total = 0;
    return Array.from(value, (reference, index) => {
        const { mimeType, data } = reference ?? {};
        if (!MIME_TYPES.includes(mimeType)) throw new Error(`${field}[${index}].mimeType must be PNG, JPEG or WebP`);
        const size = base64Size(data);
        if (size <= 0 || !hasDeclaredSignature(data, mimeType)) throw new Error(`${field}[${index}].data must contain base64 image bytes matching its MIME type`);
        total += size;
        if (total > MAX_REFERENCE_BYTES) throw new Error(`${field} exceeds the ${MAX_REFERENCE_BYTES} byte limit`);
        return { mimeType, data };
    });
}

const budgetError = () => Object.assign(new Error('参考图合计超过 4 MiB，请缩小或减少参考图后重试'), { code: 'character_reference_too_large' });

function validateStoredFiles({ characterReferenceFiles: portraits = [], styleReferenceFiles }, manual = []) {
    if (!Array.isArray(portraits) || Array.from(portraits).some(file => !isCharacterReferenceFile(file))) throw new Error(READ_ERROR);
    const files = [...portraits, ...validateStyleFiles(styleReferenceFiles)];
    if (files.length + manual.length > MAX_REFERENCE_IMAGES) throw new Error(`临时、角色和画风参考图合计最多 ${MAX_REFERENCE_IMAGES} 张`);
    if (files.length && manual.reduce((total, image) => total + base64Size(image.data), 0) >= MAX_REFERENCE_BYTES) throw budgetError();
    return files;
}

function hasStoredReferences(request) {
    return Boolean(request.characterReferenceFiles?.length || request.styleReferenceFiles?.length);
}

async function resolveStoredImages(request, load, compress, signal) {
    if (!hasStoredReferences(request)) return request;
    const { characterReferenceFiles, styleReferenceFiles, ...rest } = request;
    const images = validateReferenceImages(request.referenceImages);
    const files = validateStoredFiles({ characterReferenceFiles, styleReferenceFiles }, images);
    let remaining = MAX_REFERENCE_BYTES - images.reduce((total, image) => total + base64Size(image.data), 0);
    // Reserve space for later references without decoding every file at once.
    for (const [index, file] of files.entries()) {
        signal?.throwIfAborted();
        const style = isStyleReferenceFile(file);
        const unreadable = cause => Object.assign(new Error(style ? STYLE_READ_ERROR : READ_ERROR, { cause }),
            { code: style ? 'style_reference_unreadable' : 'character_reference_unreadable' });
        let png;
        try { png = await load(file, signal); }
        catch (cause) {
            signal?.throwIfAborted();
            throw unreadable(cause);
        }
        signal?.throwIfAborted();
        const budget = Math.floor(remaining / (files.length - index));
        let image = { mimeType: 'image/png', data: png };
        if (base64Size(png) > budget) {
            let jpeg;
            try { jpeg = await compress(png, budget, signal); }
            catch (cause) {
                signal?.throwIfAborted();
                throw unreadable(cause);
            }
            signal?.throwIfAborted();
            if (!jpeg || base64Size(jpeg) > budget) throw budgetError();
            image = { mimeType: 'image/jpeg', data: jpeg };
        }
        remaining -= base64Size(image.data);
        images.push(image);
    }
    return { ...rest, referenceImages: validateReferenceImages(images) };
}

module.exports = Object.freeze({ base64Size, validateReferenceImages, validateStoredFiles, resolveStoredImages, hasStoredReferences,
    MAX_CHARACTER_IMAGES, isCharacterReferenceSet,
    MAX_STYLE_IMAGES, validateStyleFiles, isStyleReferenceFile, isStoredReferenceFile, STYLE_READ_ERROR,
    MAX_REFERENCE_BYTES, MAX_REFERENCE_IMAGES, MIME_TYPES, MIME_EXTENSIONS });
