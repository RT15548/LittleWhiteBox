import { FREE_DEFAULT_VOICE, playbackPreferences, resolveSpeaker } from './voices.js';
import { buildCacheKey } from './cache-key.js';
import { normalizeSpeed } from './config.js';
import { synthesizeFreeV1 } from './api.js';
import { prepareTtsRequest } from './request.js';
import { synthesizeAuth, speedToV3SpeechRate } from './authenticated-playback.js';
import { SEED3_MODEL } from './seed3.js';
import { hasVoiceCredentials, inferResourceIdBySpeaker, missingVoiceCredentials } from './catalog.js';

export async function synthesize(text, options, config, cache, purpose = 'public') {
    let request;
    if (purpose === 'public') {
        request = prepareTtsRequest(config, text, options);
    } else {
        const { favorites, defaultSpeaker, speed } = playbackPreferences(config);
        const voice = purpose === 'preview'
            ? { value: options.speaker || (options.source === 'free' ? FREE_DEFAULT_VOICE : defaultSpeaker), ...options }
            : resolveSpeaker(options.speaker, favorites, defaultSpeaker);
        if (voice.source === 'free') {
            request = { providerMode: 'free', text, speaker: voice.value, emotion: options.emotion, speed };
        } else {
            const rid = inferResourceIdBySpeaker(voice.value, options.resourceId || voice.resourceId);
            if (!hasVoiceCredentials(config.volc, rid)) throw Object.assign(new Error(missingVoiceCredentials(rid)), { code: 'not_configured' });
            const input = { ...options };
            delete input.source;
            request = rid === SEED3_MODEL
                ? prepareTtsRequest(config, text, { ...input, speaker: voice.value, resourceId: rid })
                : { appId: config.volc.appId, accessKey: config.volc.accessKey, resourceId: rid,
                    text, speechRate: speedToV3SpeechRate(speed), ...(purpose === 'preview' ? { emotionScale: config.volc.emotionScale } : input), speaker: voice.value };
        }
    }
    const { signal, onProgress } = options;
    if (request.providerMode === 'free') return synthesizeFreeBlob(request.text, request.speaker, request.emotion, signal, request.speed, onProgress, cache);
    return synthesizeAuthBlob({ ...request, signal, onProgress }, config, cache);
}

export async function synthesizeFreeBlob(text, voiceKey, emotion, signal, speed, onProgress, { tryLoadLocalCache, storeLocalCache }) {
    const freeSpeed = normalizeSpeed(speed);

    const cacheParams = {
        providerMode: 'free',
        text,
        speaker: voiceKey,
        freeSpeed,
        emotion: emotion || '',
    };

    const cacheHit = await tryLoadLocalCache(cacheParams);
    signal?.throwIfAborted();
    if (cacheHit?.entry?.blob) {
        onProgress?.({ state: 'cached' });
        return cacheHit.entry.blob;
    }

    onProgress?.({ state: 'generating' });
    const { audioBase64 } = await synthesizeFreeV1({ text, voiceKey, speed: freeSpeed, emotion: emotion || null }, { signal });
    signal?.throwIfAborted();

    const byteString = atob(audioBase64);
    const bytes = new Uint8Array(byteString.length);
    for (let j = 0; j < byteString.length; j++) bytes[j] = byteString.charCodeAt(j);
    const blob = new Blob([bytes], { type: 'audio/mpeg' });
    onProgress?.({ state: 'complete', receivedBytes: blob.size });

    const cacheKey = buildCacheKey(cacheParams);
    storeLocalCache(cacheKey, blob, { text: text.slice(0, 200), textLength: text.length, speaker: voiceKey, resourceId: 'free' });

    return blob;
}

async function synthesizeAuthBlob(params, snapshot, { tryLoadLocalCache, storeLocalCache }) {
    const { signal, resourceId, text, speaker } = params;
    const cacheHit = await tryLoadLocalCache(params);
    signal?.throwIfAborted();
    if (cacheHit?.entry?.blob) {
        params.onProgress?.({ state: 'cached' });
        return cacheHit.entry.blob;
    }

    const result = await synthesizeAuth(params, snapshot);
    signal?.throwIfAborted();

    const cacheKey = buildCacheKey(params);
    storeLocalCache(cacheKey, result.audioBlob, { text: text.slice(0, 200), textLength: text.length, speaker, resourceId, usage: result.usage || null });

    return result.audioBlob;
}
