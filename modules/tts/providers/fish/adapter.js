import { resolveSpeaker, SETTINGS_KEY } from './config.js';
import { FISH_COPY } from './api.js';
import { replaceMessageVoiceMarkers } from '../../tts-message-markup.js';

export { normalizeSettings, playbackPreferences } from './config.js';
export { buildCacheKey, describeError, normalizeEmotion, synthesize } from './synthesis.js';
export { enqueueMessage } from './message-playback.js';

export const settingsKey = SETTINGS_KEY;
export const voicePatch = defaultVoice => ({ [settingsKey]: { defaultVoice } });
export const speedPatch = speed => ({ [settingsKey]: { speed } });

export function prepareSegments(segments, config) {
    if (!config[settingsKey]?.apiKey) return { playable: [], missing: [FISH_COPY.keyRequired] };
    const playable = segments.map(segment => ({
        ...segment,
        // Fish interprets brackets as acting directions; keep the bubble's spoken words only.
        text: replaceMessageVoiceMarkers(segment.text, spoken => spoken),
        voiceId: resolveSpeaker(segment.speaker, config),
    }));
    return { playable, missing: [] };
}
