import { FREE_DEFAULT_VOICE, FREE_VOICES } from './voices.js';
import { hasVoiceCredentials, inferResourceIdBySpeaker } from './catalog.js';
import { SEED3_FORMATS, SEED3_MAX_TEXT, SEED3_MODEL, seed3Language } from './seed3.js';
import { copyRequest, MediaApiError, requireFields } from '../../../../shared/media-api.js';
import { sha256 } from '../../../../libs/js-sha256.mjs';

import { TTS_AUDIO_MIMES } from './audio-format.js';
export const TTS_OPTION_FIELDS = Object.freeze([
    'speaker', 'resourceId', 'model', 'uid', 'format', 'sampleRate', 'speed', 'speechRate', 'loudnessRate',
    'emotion', 'emotionScale', 'contextTexts', 'language', 'explicitLanguage', 'disableMarkdownFilter',
    'disableEmojiFilter', 'enableLanguageDetector', 'maxLengthToFilterParenthesis', 'postProcessPitch', 'cacheConfig', 'signal', 'onProgress',
]);

export function speedToSpeechRate(speed) {
    const number = Number.isFinite(speed) ? speed : 1;
    const normalized = number >= 0.5 && number <= 2 ? number : Math.min(2, Math.max(0.5, 1 + number / 100));
    return Math.round((normalized - 1) * 100);
}

/** The configured authentication synthesis defaults used by both playback and public calls. */
export function buildSynthesizeParams({ text, speaker, resourceId, language, explicitLanguage }, config) {
    if (resourceId === SEED3_MODEL) {
        const languageCode = seed3Language(language ?? explicitLanguage ?? config.volc.explicitLanguage);
        if (!languageCode) {
            throw new MediaApiError('invalid_request', { field: language !== undefined ? 'language' : 'explicitLanguage' });
        }
        return {
            providerMode: 'auth', resourceId, speaker, text, format: 'mp3',
            cacheAccount: sha256(config.volc.seed3ApiKey || ''),
            speed: 1 + speedToSpeechRate(config.volc.speechRate) / 100,
            explicitLanguage: languageCode,
            postProcessPitch: Number.isInteger(config.volc.postProcessPitch) && Math.abs(config.volc.postProcessPitch) <= 12
                ? config.volc.postProcessPitch : undefined,
            enableMarkdownFilter: config.volc.disableMarkdownFilter !== false,
        };
    }
    const params = {
        providerMode: 'auth', appId: config.volc.appId, accessKey: config.volc.accessKey,
        resourceId, speaker, text, format: 'mp3', sampleRate: 24000,
        speechRate: speedToSpeechRate(config.volc.speechRate), loudnessRate: 0,
        emotionScale: config.volc.emotionScale, explicitLanguage: config.volc.explicitLanguage,
        disableMarkdownFilter: config.volc.disableMarkdownFilter, disableEmojiFilter: config.volc.disableEmojiFilter,
        enableLanguageDetector: config.volc.enableLanguageDetector,
        maxLengthToFilterParenthesis: config.volc.maxLengthToFilterParenthesis,
        postProcessPitch: config.volc.postProcessPitch,
    };
    if (resourceId === 'seed-tts-1.0' && config.volc.useTts11 !== false) params.model = 'seed-tts-1.1';
    if (config.volc.serverCacheEnabled) params.cacheConfig = { text_type: 1, use_cache: true };
    return params;
}

const SEED3_OPTION_FIELDS = ['speaker', 'resourceId', 'model', 'format', 'sampleRate', 'speed', 'speechRate',
    'emotion', 'contextTexts', 'language', 'explicitLanguage', 'disableMarkdownFilter', 'postProcessPitch'];
const SEED3_SAMPLE_RATES = [8000, 16000, 22050, 24000, 32000, 44100, 48000];

export function describeTtsError(error) {
    if (error?.code === 'not_configured' && error.field === 'enableCorsProxy') {
        return '请在酒馆 config.yaml 开启 enableCorsProxy，然后重启酒馆。';
    }
    if (error?.code === 'invalid_request' && error.field === 'explicitLanguage') {
        return '请检查「高级设置 → 指定语种」的语种代码，留空可自动识别。';
    }
    return error?.message || '合成失败';
}

function prepareSeed3Params(params, options) {
    requireFields(options, SEED3_OPTION_FIELDS);
    if (params.text.length > SEED3_MAX_TEXT) throw new MediaApiError('invalid_request', { field: 'text' });
    const { format, sampleRate, model, speed, speechRate, postProcessPitch, disableMarkdownFilter,
        emotion, contextTexts } = options;
    if (format !== undefined && !SEED3_FORMATS.includes(format)) throw new MediaApiError('unsupported_field', { field: 'format' });
    if (sampleRate !== undefined && !(format === 'ogg_opus' ? sampleRate === 48000 : SEED3_SAMPLE_RATES.includes(sampleRate))) {
        throw new MediaApiError('invalid_request', { field: 'sampleRate' });
    }
    if (speechRate !== undefined && (speechRate < -50 || speechRate > 100)) throw new MediaApiError('invalid_request', { field: 'speechRate' });
    if (postProcessPitch !== undefined && (!Number.isInteger(postProcessPitch) || Math.abs(postProcessPitch) > 12)) {
        throw new MediaApiError('invalid_request', { field: 'postProcessPitch' });
    }
    if (format !== undefined) params.format = format;
    if (sampleRate !== undefined) params.sampleRate = sampleRate;
    if (model !== undefined) params.model = model;
    if (speed !== undefined) params.speed = speed;
    if (speechRate !== undefined) params.speed = 1 + speechRate / 100;
    if (emotion !== undefined) params.emotion = emotion;
    if (contextTexts !== undefined) params.contextTexts = contextTexts;
    if (postProcessPitch !== undefined) params.postProcessPitch = postProcessPitch;
    if (disableMarkdownFilter !== undefined) params.enableMarkdownFilter = !disableMarkdownFilter;
    return params;
}

export function prepareTtsRequest(config, text, input = {}) {
    requireFields(input, TTS_OPTION_FIELDS);
    const options = copyRequest(input);
    if (typeof text !== 'string' || !text.trim()) throw new MediaApiError('invalid_request', { field: 'text' });
    for (const field of ['speaker', 'resourceId', 'model', 'uid', 'format', 'emotion', 'language', 'explicitLanguage']) {
        if (options[field] !== undefined && typeof options[field] !== 'string') throw new MediaApiError('invalid_request', { field });
    }
    for (const field of ['sampleRate', 'speed', 'speechRate', 'loudnessRate', 'emotionScale', 'maxLengthToFilterParenthesis', 'postProcessPitch']) {
        if (options[field] !== undefined && !Number.isFinite(options[field])) throw new MediaApiError('invalid_request', { field });
    }
    for (const field of ['disableMarkdownFilter', 'disableEmojiFilter', 'enableLanguageDetector']) {
        if (options[field] !== undefined && typeof options[field] !== 'boolean') throw new MediaApiError('invalid_request', { field });
    }
    if (options.speed !== undefined && (options.speed < 0.5 || options.speed > 2 || options.speechRate !== undefined)) throw new MediaApiError('invalid_request', { field: 'speed' });
    if (options.language !== undefined && options.explicitLanguage !== undefined) throw new MediaApiError('invalid_request', { field: 'language' });
    if (options.contextTexts !== undefined && (!Array.isArray(options.contextTexts) || options.contextTexts.some(value => typeof value !== 'string'))) throw new MediaApiError('invalid_request', { field: 'contextTexts' });
    if (options.format !== undefined && !Object.hasOwn(TTS_AUDIO_MIMES, options.format)) throw new MediaApiError('invalid_request', { field: 'format' });
    if (options.sampleRate !== undefined && options.sampleRate <= 0) throw new MediaApiError('invalid_request', { field: 'sampleRate' });
    if (options.cacheConfig !== undefined) {
        requireFields(options.cacheConfig, ['text_type', 'use_cache'], 'cacheConfig');
        if (options.cacheConfig.text_type !== undefined && !Number.isInteger(options.cacheConfig.text_type)) throw new MediaApiError('invalid_request', { field: 'cacheConfig.text_type' });
        if (options.cacheConfig.use_cache !== undefined && typeof options.cacheConfig.use_cache !== 'boolean') throw new MediaApiError('invalid_request', { field: 'cacheConfig.use_cache' });
    }
    if (options.resourceId !== undefined && !options.resourceId.trim()) throw new MediaApiError('invalid_request', { field: 'resourceId' });

    const voice = options.speaker ?? config.volc.defaultSpeaker ?? FREE_DEFAULT_VOICE;
    if (!voice) throw new MediaApiError('invalid_request', { field: 'speaker' });
    const configured = config.volc.mySpeakers?.find(item => item.value === voice || item.name === voice);
    const speaker = configured?.value || voice;
    const free = FREE_VOICES.some(item => item.key === speaker);
    if (free) {
        for (const field of Object.keys(options)) {
            if (!['speaker', 'emotion', 'speed'].includes(field)) throw new MediaApiError('unsupported_field', { field });
        }
        return { providerMode: 'free', text: text.trim(), speaker, emotion: options.emotion ?? '', speed: options.speed ?? config.volc.speechRate };
    }
    const resourceId = inferResourceIdBySpeaker(speaker, options.resourceId ?? configured?.resourceId);
    if (!hasVoiceCredentials(config.volc, resourceId)) throw new MediaApiError('not_configured');
    const params = buildSynthesizeParams({
        text: text.trim(), speaker, resourceId, language: options.language, explicitLanguage: options.explicitLanguage,
    }, config);
    if (resourceId === SEED3_MODEL) return prepareSeed3Params(params, options);
    for (const [key, value] of Object.entries(options)) {
        if (!['speaker', 'speed', 'language'].includes(key)) params[key] = value;
    }
    if (options.speed !== undefined) params.speechRate = speedToSpeechRate(options.speed);
    if (options.language !== undefined) params.explicitLanguage = options.language;
    return params;
}
