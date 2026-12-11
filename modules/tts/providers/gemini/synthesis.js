import { MediaApiError, requireFields } from '../../../../shared/media-api.js';
import { sha256 } from '../../../../libs/js-sha256.mjs';
import { COPY, requestSpeech } from './api.js';
import { isConfigured, playbackPreferences, resolveApiBase, SETTINGS_KEY } from './config.js';
import { resolveSpeechApi, SPEECH_APIS, speechBody } from './protocol.js';
import { makeWav, wavSamples } from './audio.js';

const fields = ['speaker', 'model', 'format', 'speed', 'language', 'emotion', 'contextTexts', 'signal', 'onProgress'];
export const normalizeEmotion = value => typeof value === 'string' ? value.trim() : '';
export const describeError = error => error.code === 'invalid_result' ? COPY.invalidAudio : error.message;

function prepareRequest(text, options, config, purpose) {
    requireFields(options, fields);
    const settings = config?.[SETTINGS_KEY];
    if (!isConfigured(settings)) {
        if (purpose === 'public') throw new MediaApiError('not_configured');
        throw new Error(COPY.configure);
    }
    if (typeof text !== 'string' || !text.trim()) throw new MediaApiError('invalid_request', { field: 'text' });
    const prefs = playbackPreferences(config);
    const { model = settings.model, speaker = prefs.defaultSpeaker, format = 'wav', emotion, language, speed = prefs.speed, contextTexts = [] } = options;
    for (const [key, value] of Object.entries({ model, speaker, emotion, language })) {
        if (value !== undefined && typeof value !== 'string') throw new MediaApiError('invalid_request', { field: key });
    }
    if (!model.trim()) throw new MediaApiError('invalid_request', { field: 'model' });
    if (!speaker.trim()) throw new Error(COPY.chooseVoice);
    if (format !== 'wav') throw new MediaApiError('invalid_request', { field: 'format' });
    if (!Number.isFinite(speed) || speed < 0.5 || speed > 2) throw new MediaApiError('invalid_request', { field: 'speed' });
    if (!Array.isArray(contextTexts) || contextTexts.some(cue => typeof cue !== 'string')) {
        throw new MediaApiError('invalid_request', { field: 'contextTexts' });
    }
    const style = [emotion, ...contextTexts, language?.trim() ? `Use the pronunciation for ${language.trim()}.` : '',
        speed === 1 ? '' : `Speak at ${speed}× normal pace.`].map(normalizeEmotion).filter(Boolean).join('\n');
    const { connection, apiKey = '' } = settings;
    const base = resolveApiBase(settings.baseUrl);
    return {
        base, apiKey, connection, api: resolveSpeechApi(base, settings.speechApi),
        speech: { model: model.trim(), voice: speaker.trim(), text, style },
    };
}

export function buildCacheKey({ base, apiKey, api, speech }) {
    // Keys made before the speech API became selectable used each address's default protocol; keep them.
    const keyParts = api === resolveSpeechApi(base, SPEECH_APIS.auto)
        ? [base, sha256(apiKey), speechBody(speech)]
        : [base, sha256(apiKey), api, speechBody(speech)];
    return `tts:gemini:${sha256(JSON.stringify(keyParts))}`;
}

export async function synthesize(text, options, config, cache, purpose = 'public', onChunk) {
    const request = prepareRequest(text, options, config, purpose);
    const { signal, onProgress } = options;
    signal?.throwIfAborted();
    const cached = await cache.tryLoadLocalCache(request);
    signal?.throwIfAborted();
    if (cached?.entry?.blob) {
        const audio = cached.entry.blob;
        onProgress?.({ state: 'cached' });
        if (onChunk) {
            const bytes = await audio.arrayBuffer();
            signal?.throwIfAborted();
            onChunk(wavSamples(new Uint8Array(bytes)));
        }
        return audio;
    }
    const audio = makeWav(await requestSpeech(request, options, onChunk));
    signal?.throwIfAborted();
    cache.storeLocalCache(buildCacheKey(request), audio, {
        text: text.slice(0, 200), textLength: text.length, speaker: request.speech.voice,
        resourceId: request.speech.model,
    });
    onProgress?.({ state: 'complete', receivedBytes: audio.size });
    return audio;
}
