import { defaultVoiceNotice, playbackPreferences } from './voices.js';
export { normalizeDoubaoSettings as normalizeSettings } from './config.js';
export { buildCacheKey } from './cache-key.js';
export { prepareSegments, enqueueMessage } from './message.js';
export { synthesize } from './synthesis.js';
export { describeTtsError as describeError } from './request.js';
export { clearFreeQueueForMessage as clearMessage, clearAllFreeQueues as clearQueues } from './trial-playback.js';

export const settingsKey = 'volc';
export { playbackPreferences };
export const changeVoiceNotice = (config, speaker) => defaultVoiceNotice(config.volc, speaker);
export const voicePatch = defaultSpeaker => ({ volc: { defaultSpeaker } });
export { speedPatch } from './config.js';
export const setLiveSpeed = (player, rate) => player.setPlaybackRate(rate);

export { normalizeEmotion } from './emotion.js';
