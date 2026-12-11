import { CONNECTIONS } from '../../tts-relay-contract.js';
import { MODELS } from './protocol.js';
export { CONNECTIONS };

export const SETTINGS_KEY = 'fish';
export const DEFAULT_MODEL = MODELS[0];

export function normalizeSettings(settings) {
    const defaults = { baseUrl: '', connection: CONNECTIONS.direct, apiKey: '', model: DEFAULT_MODEL, favorites: [], defaultVoice: '', speed: 1 };
    let changed = false;
    for (const [key, value] of Object.entries(defaults)) {
        if (settings[key] !== undefined) continue;
        settings[key] = value;
        changed = true;
    }
    return changed;
}

export function playbackPreferences(config) {
    const { favorites = [], defaultVoice = '', speed = 1 } = config?.[SETTINGS_KEY] ?? {};
    return {
        favorites,
        defaultSpeaker: favorites.some(voice => voice.value === defaultVoice) ? defaultVoice : '',
        speed,
    };
}

export function readTtsVoices(config) {
    const { favorites, defaultSpeaker } = playbackPreferences(config);
    const available = Boolean(config?.[SETTINGS_KEY]?.apiKey);
    return { voices: favorites.map(({ value, name }) => ({ id: value, name, source: 'auth', available })), defaultVoice: defaultSpeaker };
}

export function resolveSpeaker(name, config) {
    const { favorites, defaultSpeaker } = playbackPreferences(config);
    return favorites.find(voice => voice.name === name || voice.value === name)?.value ?? defaultSpeaker;
}

export function favoritePatch(settings, voice) {
    if (settings.favorites.some(item => item.value === voice.value)) return {};
    return { favorites: [...settings.favorites, voice] };
}

export function removeFavoritePatch(settings, id) {
    return {
        favorites: settings.favorites.filter(item => item.value !== id),
        ...(settings.defaultVoice === id ? { defaultVoice: '' } : {}),
    };
}
