import { MediaApiError, requireFields } from '../../../../shared/media-api.js';
import { sha256 } from '../../../../libs/js-sha256.mjs';
import { CONNECTIONS, DEFAULT_MODEL, playbackPreferences, resolveSpeaker, SETTINGS_KEY } from './config.js';
import { FISH_COPY, requestSpeech } from './api.js';
import { verifyAudio } from './audio.js';
import { OFFICIAL_URL, resolveApiBase, validModel } from './protocol.js';

const fields = ['speaker', 'model', 'format', 'speed', 'language', 'emotion', 'contextTexts', 'signal', 'onProgress'];
export const normalizeEmotion = value => typeof value === 'string' ? value.replace(/[[\]\s]+/g, ' ').trim() : '';
export const describeError = error => error.code === 'invalid_result' && !(error instanceof DamagedRecordingError)
    ? FISH_COPY.invalidAudio : error.message;

class DamagedRecordingError extends MediaApiError {
    constructor() {
        super('invalid_result');
        this.message = FISH_COPY.damagedRecording;
    }
}

function prepareRequest(text, options, config, purpose) {
    requireFields(options, fields);
    const prefs = playbackPreferences(config);
    const { apiKey, baseUrl = '', connection = CONNECTIONS.direct, model: savedModel = DEFAULT_MODEL } = config?.[SETTINGS_KEY] ?? {};
    const { model = savedModel, format = 'mp3', speed = prefs.speed, speaker, language, emotion, contextTexts = [] } = options;
    if (typeof text !== 'string' || !text.trim()) throw new MediaApiError('invalid_request', { field: 'text' });
    if (!['mp3', 'wav'].includes(format)) throw new MediaApiError('invalid_request', { field: 'format' });
    if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) throw new MediaApiError('invalid_request', { field: 'speed' });
    for (const field of ['speaker', 'language', 'emotion']) {
        if (options[field] !== undefined && typeof options[field] !== 'string') throw new MediaApiError('invalid_request', { field });
    }
    if (!Array.isArray(contextTexts) || contextTexts.some(cue => typeof cue !== 'string')) {
        throw new MediaApiError('invalid_request', { field: 'contextTexts' });
    }
    if (!apiKey) {
        if (purpose === 'public') throw new MediaApiError('not_configured');
        throw Object.assign(new Error(FISH_COPY.keyRequired), { code: 'not_configured' });
    }

    const reference = purpose === 'manual' ? resolveSpeaker(speaker, config) : (speaker ?? prefs.defaultSpeaker).trim();
    const direction = [emotion, ...contextTexts].map(normalizeEmotion).filter(Boolean).map(cue => `[${cue}] `).join('');
    const body = { text: direction + text, format };
    if (reference) body.reference_id = reference;
    if (speed !== 1) body.prosody = { speed };
    if (language?.trim()) body.language = language.trim();
    let base;
    try { base = resolveApiBase(baseUrl, connection === CONNECTIONS.server); }
    catch { throw new Error(FISH_COPY.invalidAddress); }
    if (!validModel(base, model)) throw new MediaApiError('invalid_request', { field: 'model' });
    return { apiKey, model, body, baseUrl: base, connection };
}

export function buildCacheKey({ apiKey, model, body, baseUrl = OFFICIAL_URL }) {
    // Reference IDs can point to private voices. Do not share cached audio across accounts.
    const identity = [sha256(apiKey), model, body];
    // Preserve official Fish recordings after updating and when only the route changes.
    if (baseUrl !== OFFICIAL_URL) identity.push(baseUrl);
    return `tts:fish:${sha256(JSON.stringify(identity))}`;
}

// Entries written before this verifier have no format marker. Verify once on
// first use so healthy recordings keep their old cache keys and expiry dates.
async function validateRecording(entry, format, cache, signal) {
    if (entry.meta?.verifiedFormat === format) return;
    try { await verifyAudio(entry.blob, format); }
    catch (error) {
        signal?.throwIfAborted();
        if (!(error instanceof MediaApiError) || error.code !== 'invalid_result') throw error;
        await cache.updateLocalCacheEntry(entry, current => {
            if (current.meta?.verifiedFormat !== format) return null;
        });
        throw new DamagedRecordingError();
    }
    signal?.throwIfAborted();
    await cache.updateLocalCacheEntry(entry, current => ({
        ...current, meta: { ...current.meta, verifiedFormat: format },
    }));
}

export function prepareMessageRequest({ text, voiceId, emotion, context }, config) {
    return prepareRequest(text, { speaker: voiceId, emotion, contextTexts: context ? [context] : [] }, config, 'message');
}

export async function synthesize(text, options, config, cache, purpose = 'public', onChunk) {
    return synthesizeRequest(text, prepareRequest(text, options, config, purpose), options, cache, onChunk);
}

export async function synthesizeRequest(text, request, options, cache, onChunk, existing) {
    const { signal, onProgress } = options;
    signal?.throwIfAborted();
    const cached = existing ?? await cache.tryLoadLocalCache(request);
    signal?.throwIfAborted();
    if (cached?.entry?.blob) {
        await validateRecording(cached.entry, request.body.format, cache, signal);
        signal?.throwIfAborted();
        onProgress?.({ state: 'cached' });
        if (onChunk) {
            const bytes = new Uint8Array(await cached.entry.blob.arrayBuffer());
            signal?.throwIfAborted();
            onChunk(bytes);
        }
        return cached.entry.blob;
    }
    const audio = await requestSpeech(request, options, onChunk);
    signal?.throwIfAborted();
    const { body, model } = request;
    cache.storeLocalCache(buildCacheKey(request), audio, {
        text: text.slice(0, 200), textLength: text.length, speaker: body.reference_id || '', resourceId: model,
        verifiedFormat: body.format,
    });
    onProgress?.({ state: 'complete', receivedBytes: audio.size });
    return audio;
}
