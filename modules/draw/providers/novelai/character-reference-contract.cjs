'use strict';

const FILE_PATTERN = /^lwb-novel-character-ref-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.png$/;
const MAX_BYTES = 10 * 1024 * 1024;
const READ_ERROR = '角色参考图读取失败，请更换图片';
function referenceConversionError(cause) {
    return Object.assign(new Error('角色参考图转换失败，请更换图片后重试', { cause }), { code: 'character_reference_unreadable' });
}
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const PNG_END = [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130];

function isCharacterReferenceFile(name) {
    return typeof name === 'string' && FILE_PATTERN.test(name);
}

function isCharacterReferencePng(bytes) {
    return bytes instanceof Uint8Array && bytes.length <= MAX_BYTES && bytes.length > 24
        && PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)
        && PNG_END.every((byte, index) => bytes[bytes.length - PNG_END.length + index] === byte);
}

function withCharacterReference(payload, data, cacheKey) {
    const parameters = { ...payload.parameters };
    // Only one reference type may reach NovelAI. Selection occurs per image.
    if (parameters.reference_image_multiple_cached) throw new Error('NovelAI reference modes are mutually exclusive');
    parameters.director_reference_images_cached = [{ cache_secret_key: cacheKey, data }];
    parameters.director_reference_descriptions = [{ caption: { base_caption: 'character', char_captions: [] }, legacy_uc: false }];
    parameters.director_reference_information_extracted = [1];
    parameters.director_reference_strength_values = [1];
    parameters.director_reference_secondary_strength_values = [0];
    return { ...payload, parameters };
}

function splitMultipartCharacterReference(payload) {
    const references = payload.parameters?.director_reference_images_cached;
    if (!references?.length) return { payload, parts: [] };
    const parts = [];
    const cached = references.map((reference, index) => {
        if (!reference.data) return reference;
        const name = `director_ref_${index}`;
        parts.push({ name, base64: reference.data });
        return { ...reference, data: name };
    });
    return { payload: { ...payload, parameters: { ...payload.parameters, director_reference_images_cached: cached } }, parts };
}

module.exports = { isCharacterReferenceFile, isCharacterReferencePng, MAX_BYTES, READ_ERROR, withCharacterReference, splitMultipartCharacterReference, referenceConversionError };
