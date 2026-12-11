import { CONNECTIONS } from '../../tts-relay-contract.js';
import { isOfficial, OFFICIAL_URL, resolveApiBase, SPEECH_APIS } from './protocol.js';
export { OFFICIAL_URL, resolveApiBase, SPEECH_APIS };

export const SETTINGS_KEY = 'gemini';
export const MODELS = ['gemini-3.8-flash-tts', 'gemini-3.8-flash-lite-tts'];
export const DEFAULT_MODEL = MODELS[0];

export function normalizeSettings(settings) {
    let changed = false;
    for (const [key, value] of Object.entries({ baseUrl: '', connection: CONNECTIONS.direct, speechApi: SPEECH_APIS.auto, apiKey: '', model: DEFAULT_MODEL, favorites: [], defaultVoice: '', speed: 1 })) {
        if (settings[key] !== undefined) continue;
        settings[key] = value;
        changed = true;
    }
    return changed;
}

export function playbackPreferences(config) {
    const { favorites = [], defaultVoice = '', speed = 1 } = config?.[SETTINGS_KEY] ?? {};
    return { favorites, defaultSpeaker: favorites.some(voice => voice.value === defaultVoice) ? defaultVoice : '', speed };
}

export function readTtsVoices(config) {
    const { favorites, defaultSpeaker } = playbackPreferences(config);
    return {
        voices: favorites.map(({ value, name }) => ({ id: value, name, source: 'auth', available: isConfigured(config?.[SETTINGS_KEY]) })),
        defaultVoice: defaultSpeaker,
    };
}

export function isConfigured(settings) {
    if (!settings?.model) return false;
    try {
        const base = resolveApiBase(settings.baseUrl);
        return Boolean(settings.apiKey || !isOfficial(base));
    } catch { return false; }
}

export function resolveSpeaker(speaker, config) {
    const { favorites, defaultSpeaker } = playbackPreferences(config);
    return favorites.find(voice => voice.name === speaker || voice.value === speaker)?.value || defaultSpeaker;
}
