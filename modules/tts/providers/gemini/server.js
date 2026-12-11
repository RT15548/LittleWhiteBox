import { TTS_OPERATIONS } from '../../tts-relay-contract.js';
import { errorResult, onlyKeys, readTtsCatalog, requestPublicTts, streamTtsResult } from '../../tts-relay-server.js';
import { catalogRequest, checkSpeechContentType, GEMINI_ERRORS, modelsRequest, parseCatalog, parseModels, resolveApiBase, SPEECH_APIS, SPEECH_CONTENT_TYPES, speechRequest } from './protocol.js';

function validFilters(filters) {
    const keys = ['query', 'language', 'gender', 'pageToken'];
    return onlyKeys(filters, keys) && keys.every(key => typeof filters[key] === 'string');
}

function validSpeech(speech) {
    const required = ['model', 'voice', 'text'];
    return onlyKeys(speech, [...required, 'style']) &&
        required.every(key => typeof speech[key] === 'string' && speech[key].trim()) && typeof speech.style === 'string';
}

export async function runGeminiService(operation, input, { signal }) {
    const search = operation === TTS_OPERATIONS.search;
    const list = operation === TTS_OPERATIONS.models;
    const speak = operation === TTS_OPERATIONS.speak;
    if (!search && !list && !speak) return errorResult(404, 'service_operation_unavailable');
    const allowed = ['baseUrl', 'apiKey', list ? 'pageToken' : search ? 'filters' : 'speech', ...(speak ? ['speechApi'] : [])];
    // Clients send a resolved protocol; the relay never picks one on their behalf.
    if (!onlyKeys(input, allowed) ||
        typeof input.baseUrl !== 'string' || typeof input.apiKey !== 'string' || !/^[\x21-\x7e]*$/.test(input.apiKey) ||
        (speak && ![SPEECH_APIS.generateContent, SPEECH_APIS.interactions].includes(input.speechApi)) ||
        !(list ? typeof input.pageToken === 'string' : search ? validFilters(input.filters) : validSpeech(input.speech))) {
        return errorResult(400, GEMINI_ERRORS.invalidRequest);
    }
    let base;
    try { base = resolveApiBase(input.baseUrl); }
    catch { return errorResult(400, GEMINI_ERRORS.invalidAddress); }
    const { apiKey, filters, pageToken, speech, speechApi } = input;
    const request = list ? modelsRequest(base, apiKey, pageToken) : search ? catalogRequest(base, apiKey, filters) : speechRequest(base, apiKey, speech, speechApi);
    const invalidPayload = list ? GEMINI_ERRORS.invalidModels : search ? GEMINI_ERRORS.invalidCatalog : GEMINI_ERRORS.invalidAudio;
    let upstream;
    try {
        upstream = await requestPublicTts(request, signal, search || list ? 30_000 : 300_000);
    } catch (error) {
        signal.throwIfAborted();
        if (error.code === 'destination_not_public') return errorResult(400, GEMINI_ERRORS.invalidAddress);
        if (error.code === 'upstream_http') return errorResult(error.status, GEMINI_ERRORS.upstream);
        if (error.code === 'invalid_payload') return errorResult(502, invalidPayload);
        return errorResult(502, GEMINI_ERRORS.network);
    }
    if (search || list) {
        try { return { json: (list ? parseModels : parseCatalog)(await readTtsCatalog(upstream)) }; }
        catch {
            signal.throwIfAborted();
            return errorResult(502, invalidPayload);
        }
    }
    const received = checkSpeechContentType(upstream.headers['content-type'], speechApi);
    if (received !== 'ok') {
        upstream.destroy();
        return errorResult(502, received === 'mismatch' ? GEMINI_ERRORS.speechApiMismatch : invalidPayload);
    }
    return streamTtsResult(upstream, SPEECH_CONTENT_TYPES[speechApi]);
}
