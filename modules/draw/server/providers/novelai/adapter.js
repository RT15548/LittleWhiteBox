'use strict';

const { webcrypto } = require('node:crypto');
const references = require('../../../providers/novelai/character-reference-contract.cjs');
const { readReferenceFile } = require('./reference-files.cjs');
const {
    generateImageBuffer,
    generateV5ImageBuffer,
} = require('./client.js');

function createUpstreamError(result) {
    const error = new Error(result.error || `NovelAI upstream returned HTTP ${result.status || 502}`);
    error.code = 'upstream_error';
    error.status = result.status;
    return error;
}

async function execute({ owner, context, item, signal }) {
    const deadline = item.timeout === undefined ? undefined : performance.now() + item.timeout;
    const { key, insecure, retryDelayMs } = context;
    const { transport, url, characterReferenceFile } = item.request;
    let { payload } = item.request;
    if (characterReferenceFile) {
        const bytes = await readReferenceFile(owner, characterReferenceFile, signal);
        const { createIdentifier } = await import('../../../../../shared/common/identifier.js');
        payload = references.withCharacterReference(payload, bytes, createIdentifier(webcrypto));
    }
    const result = transport === 'msgpack-stream'
        ? await generateV5ImageBuffer({ url, key, payload, insecure, signal, retryDelayMs, deadline })
        : await generateImageBuffer({ url, key, payload, insecure, signal, retryDelayMs });
    if (!result.ok) throw createUpstreamError(result);
    return {
        buffer: result.buffer,
        mime: result.mime,
    };
}

function normalize(context, items, { parseTimeout, parseUrl }) {
    const key = String(context?.key || '').trim();
    if (!key) return { error: 'NovelAI API key is required' };
    const normalized = [];
    for (let index = 0; index < items.length; index++) {
        const source = items[index];
        const request = source?.request;
        if (!source || typeof source !== 'object' || !request || typeof request !== 'object' || Array.isArray(request)) {
            return { error: `items[${index}].request is required` };
        }
        if (request.transport !== 'legacy-image' && request.transport !== 'msgpack-stream') return { error: `items[${index}].request.transport is invalid` };
        const url = parseUrl(request.url);
        if (!url) return { error: `items[${index}].request.url must be a complete HTTP(S) URL` };
        if (!request.payload || typeof request.payload !== 'object' || Array.isArray(request.payload)) return { error: `items[${index}].request.payload is required` };
        const timeout = parseTimeout(source.timeout);
        if (timeout === null) return { error: `items[${index}].timeout must be a positive number` };
        const characterReferenceFile = request.characterReferenceFile;
        if (characterReferenceFile !== undefined && !references.isCharacterReferenceFile(characterReferenceFile)) {
            return { error: `items[${index}].request.characterReferenceFile is invalid` };
        }
        normalized.push({ kind: request.transport, request: { transport: request.transport, url, payload: request.payload,
            ...(characterReferenceFile ? { characterReferenceFile } : {}) }, timeout });
    }
    return { context: { key, insecure: context?.insecure === true,
        retryDelayMs: parseTimeout(context?.retryDelayMs) }, items: normalized };
}

module.exports = {
    execute,
    normalize,
};
