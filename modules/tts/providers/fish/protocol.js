import { resolveTtsBase, TTS_OPERATIONS } from '../../tts-relay-contract.js';

export const OFFICIAL_URL = 'https://api.fish.audio';
export const FISH_SERVICE = 'tts/fish';
export const FISH_OPERATIONS = TTS_OPERATIONS;
// Fish's public API bills unknown IDs as s3-pro. Only custom endpoints may use other IDs.
export const MODELS = Object.freeze(['s3-pro-free', 's3-pro', 'drama-3', 's2.1-pro', 's2.1-pro-free', 's2-pro', 's1']);
export const validModel = (baseUrl, model) => typeof model === 'string' && /^[\x21-\x7e]+$/.test(model) &&
    (new URL(baseUrl).hostname.replace(/\.$/, '') !== new URL(OFFICIAL_URL).hostname || MODELS.includes(model));
export const FISH_ERRORS = Object.freeze({
    invalidRequest: 'fish_invalid_request',
    invalidAddress: 'fish_invalid_address',
    upstream: 'fish_upstream',
    network: 'fish_network',
    invalidAudio: 'fish_invalid_audio',
    invalidCatalog: 'fish_invalid_catalog',
});

export function resolveApiBase(value = '', viaServer = false) {
    return resolveTtsBase(value, OFFICIAL_URL, viaServer);
}

export function catalogRequest(baseUrl, { query, language, gender, sort }) {
    const params = new URLSearchParams({ page_size: '50', page_number: '1', sort_by: sort });
    if (query.trim()) params.set('title', query.trim());
    if (language) params.set('language', language);
    if (gender) params.set('tag', gender);
    return `${baseUrl}/model?${params}`;
}

export function speechRequest(baseUrl, { apiKey, model, body }) {
    return {
        url: `${baseUrl}/v1/tts`, method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', model },
        body: JSON.stringify(body),
    };
}

export function parseCatalog(payload) {
    if (!Array.isArray(payload?.items)) throw new TypeError('Invalid Fish catalog');
    return payload.items.filter(voice => typeof voice?._id === 'string' && voice._id).map(voice => ({
        value: voice._id,
        name: typeof voice.title === 'string' && voice.title.trim() ? voice.title : voice._id,
        tags: Array.isArray(voice.tags) ? voice.tags.filter(tag => typeof tag === 'string') : [],
    }));
}

export const MP3_MIME = 'audio/mpeg';
export const audioMime = format => format === 'wav' ? 'audio/wav' : MP3_MIME;
export function isSpeechContent(contentType, format) {
    const mime = contentType?.split(';', 1)[0].trim().toLowerCase();
    return mime === audioMime(format) || mime === 'application/octet-stream';
}
