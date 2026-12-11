import { errorResult, onlyKeys, readTtsCatalog, requestPublicTts, streamTtsResult } from '../../tts-relay-server.js';
import { catalogRequest, FISH_ERRORS, FISH_OPERATIONS, isSpeechContent, parseCatalog, resolveApiBase, speechRequest, validModel } from './protocol.js';

function validFilters(filters) {
    const keys = ['query', 'language', 'gender', 'sort'];
    return onlyKeys(filters, keys) && keys.every(key => typeof filters[key] === 'string' && filters[key].length <= 256);
}

function validSpeech(input) {
    const { apiKey, body } = input;
    return typeof apiKey === 'string' && /^[\x21-\x7e]+$/.test(apiKey) &&
        onlyKeys(body, ['text', 'format', 'reference_id', 'language', 'prosody']) &&
        typeof body.text === 'string' && Boolean(body.text.trim()) && ['mp3', 'wav'].includes(body.format) &&
        ['reference_id', 'language'].every(key => !Object.hasOwn(body, key) || typeof body[key] === 'string') &&
        (!Object.hasOwn(body, 'prosody') || (onlyKeys(body.prosody, ['speed']) &&
            Number.isFinite(body.prosody.speed) && body.prosody.speed >= 0.5 && body.prosody.speed <= 2));
}

export async function runFishService(operation, input, { signal }) {
    const search = operation === FISH_OPERATIONS.search;
    if (!search && operation !== FISH_OPERATIONS.speak) return errorResult(404, 'service_operation_unavailable');
    if (!onlyKeys(input, search ? ['baseUrl', 'filters'] : ['baseUrl', 'apiKey', 'model', 'body']) ||
        typeof input.baseUrl !== 'string' || !(search ? validFilters(input.filters) : validSpeech(input))) {
        return errorResult(400, FISH_ERRORS.invalidRequest);
    }
    let base;
    try { base = resolveApiBase(input.baseUrl, true); }
    catch { return errorResult(400, FISH_ERRORS.invalidAddress); }
    if (!search && !validModel(base, input.model)) return errorResult(400, FISH_ERRORS.invalidRequest);
    const request = search ? { url: catalogRequest(base, input.filters) } : speechRequest(base, input);
    let upstream;
    try {
        upstream = await requestPublicTts(request, signal, search ? 30_000 : 300_000);
    } catch (error) {
        signal.throwIfAborted();
        if (error.code === 'destination_not_public') return errorResult(400, FISH_ERRORS.invalidAddress);
        if (error.code === 'upstream_http') return errorResult(error.status, FISH_ERRORS.upstream);
        if (error.code === 'invalid_payload') return errorResult(502, search ? FISH_ERRORS.invalidCatalog : FISH_ERRORS.invalidAudio);
        return errorResult(502, FISH_ERRORS.network);
    }
    if (search) {
        try { return { json: { voices: parseCatalog(await readTtsCatalog(upstream)) } }; }
        catch {
            signal.throwIfAborted();
            return errorResult(502, FISH_ERRORS.invalidCatalog);
        }
    }
    const contentType = upstream.headers['content-type'];
    if (!isSpeechContent(contentType, input.body.format)) {
        upstream.destroy();
        return errorResult(502, FISH_ERRORS.invalidAudio);
    }
    return streamTtsResult(upstream, contentType);
}
