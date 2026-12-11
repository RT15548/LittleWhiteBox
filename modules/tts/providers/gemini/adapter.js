import { COPY, PCM_RATE } from './api.js';
import { isConfigured, resolveApiBase, resolveSpeaker, SETTINGS_KEY } from './config.js';
import { resolveSpeechApi, SPEECH_APIS } from './protocol.js';
import { describeError, synthesize } from './synthesis.js';
import { replaceMessageVoiceMarkers } from '../../tts-message-markup.js';

export { normalizeSettings, playbackPreferences } from './config.js';
export { buildCacheKey, describeError, normalizeEmotion, synthesize } from './synthesis.js';

export const settingsKey = SETTINGS_KEY;
export const voicePatch = defaultVoice => ({ [settingsKey]: { defaultVoice } });
export const speedPatch = speed => ({ [settingsKey]: { speed } });

export function previewPcmSampleRate(config) {
    const settings = config[settingsKey];
    if (isConfigured(settings) &&
        resolveSpeechApi(resolveApiBase(settings.baseUrl), settings.speechApi) === SPEECH_APIS.interactions) return PCM_RATE;
}

export function prepareSegments(segments, config) {
    if (!isConfigured(config[settingsKey])) return { playable: [], missing: [COPY.configure] };
    const playable = segments.map(segment => ({
        ...segment,
        text: replaceMessageVoiceMarkers(segment.text, spoken => spoken),
        voiceId: resolveSpeaker(segment.speaker, config),
    })).filter(segment => segment.voiceId);
    return { playable, missing: playable.length === segments.length ? [] : [COPY.chooseVoice] };
}

export function enqueueMessage({ segments, messageId, batchId, config, player, cache, signal, updateState, updateQueueState }) {
    if (signal.aborted) return;
    updateState({ totalSegments: segments.length, currentSegment: 0, status: 'sending', error: '', cached: false });
    for (const [index, segment] of segments.entries()) {
        const { text, voiceId, emotion, context } = segment;
        player.enqueue({
            id: `msg-${messageId}-batch-${batchId}-seg-${index}`, messageId, segmentIndex: index, batchId, text,
            streamFactory() {
                const controller = new AbortController();
                const requestSignal = AbortSignal.any([signal, controller.signal]);
                return {
                    pcmSampleRate: PCM_RATE,
                    abort: () => controller.abort(),
                    async start(append, end) {
                        requestSignal.throwIfAborted();
                        updateQueueState({ status: 'sending', text, textLength: text.length, updatedAt: Date.now() });
                        await synthesize(text, {
                            speaker: voiceId, emotion, contextTexts: context ? [context] : [], signal: requestSignal,
                            onProgress: ({ state }) => {
                                if (state === 'cached') updateQueueState({ status: 'cached', cached: true });
                            },
                        }, config, cache, 'message', append);
                        if (!requestSignal.aborted) end();
                    },
                    onError(error) {
                        if (signal.aborted) return;
                        player.queue = player.queue.filter(item => item.messageId !== messageId || item.batchId !== batchId);
                        updateState({ status: 'error', error: describeError(error) });
                    },
                };
            },
        });
    }
}
