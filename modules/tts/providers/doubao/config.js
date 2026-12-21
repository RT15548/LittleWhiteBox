import { getVoiceSource } from './voices.js';
import { normalizeSpeed } from './speed.js';

export { normalizeSpeed };
export const speedPatch = speed => ({ volc: { speechRate: normalizeSpeed(speed) } });

export function normalizeDoubaoSettings(volc) {
    let migrated = Object.hasOwn(volc, 'defaultResourceId');
    delete volc.defaultResourceId;
    if (Array.isArray(volc.mySpeakers)) {
        const favorites = volc.mySpeakers.map(voice => ({ ...voice, source: voice.source || getVoiceSource(voice.value) }))
            .filter(voice => voice.source !== 'free' || getVoiceSource(voice.value) === 'free');
        migrated ||= favorites.length !== volc.mySpeakers.length || volc.mySpeakers.some(voice => !voice.source);
        volc.mySpeakers = favorites;
    }
    volc.disableMarkdownFilter = volc.disableMarkdownFilter !== false;
    volc.disableEmojiFilter = volc.disableEmojiFilter === true;
    volc.enableLanguageDetector = volc.enableLanguageDetector === true;
    volc.explicitLanguage = typeof volc.explicitLanguage === 'string' ? volc.explicitLanguage : '';
    volc.speechRate = normalizeSpeed(volc.speechRate);
    volc.maxLengthToFilterParenthesis = Number.isFinite(volc.maxLengthToFilterParenthesis) ? volc.maxLengthToFilterParenthesis : 100;
    volc.postProcessPitch = Number.isFinite(volc.postProcessPitch) ? volc.postProcessPitch : 0;
    volc.emotionScale = Math.min(5, Math.max(1, Number.isFinite(volc.emotionScale) ? volc.emotionScale : 5));
    volc.serverCacheEnabled = volc.serverCacheEnabled === true;
    volc.usageReturn = volc.usageReturn === true;
    return migrated;
}
