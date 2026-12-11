import { readTtsVoices } from './doubao/voices.js';
import { readTtsVoices as readFishVoices, SETTINGS_KEY as FISH_ID } from './fish/config.js';
import { readTtsVoices as readGeminiVoices, SETTINGS_KEY as GEMINI_ID } from './gemini/config.js';

const doubao = {
    id: 'doubao', label: '豆包', publicVoices: readTtsVoices,
    load: () => import('./doubao/adapter.js'),
    settings: { path: 'modules/tts/providers/doubao/settings.html' },
};
const fish = {
    id: FISH_ID, label: 'Fish Audio', publicVoices: readFishVoices,
    load: () => import('./fish/adapter.js'),
    settings: { load: () => import('./fish/settings-page.js') },
};
const gemini = {
    id: GEMINI_ID, label: 'Gemini', publicVoices: readGeminiVoices,
    load: () => import('./gemini/adapter.js'),
    settings: { load: () => import('./gemini/settings-page.js') },
};

export const TTS_OFF = 'disabled';
export const TTS_PROVIDER_OPTIONS = [{ id: TTS_OFF, label: '关闭' }, doubao, fish, gemini];
export const getTtsProvider = id => TTS_PROVIDER_OPTIONS.find(item => item.id === id && item.load);

export function ttsSettingsPath(provider) {
    return provider.settings.path ?? `modules/tts/settings/index.html?provider=${encodeURIComponent(provider.id)}`;
}

// Import boundary for the original checkbox and the host's saved toggle snapshot.
export function migrateTtsSelection(settings) {
    let changed = false;
    function convert(container, legacy, oldChoice) {
        const next = container.ttsProvider ?? (oldChoice ? doubao.id : TTS_OFF);
        const id = getTtsProvider(next)?.id ?? TTS_OFF;
        if (container.ttsProvider !== id) { container.ttsProvider = id; changed = true; }
        if (legacy && Object.hasOwn(legacy, 'tts')) { delete legacy.tts; changed = true; }
    }
    convert(settings, settings, settings.tts?.enabled);
    const snapshot = settings.prevModuleStatesV2;
    if (snapshot && (Object.hasOwn(snapshot, 'ttsProvider') || Object.hasOwn(snapshot.modules || {}, 'tts'))) {
        convert(snapshot, snapshot.modules, snapshot.modules?.tts);
    }
    return changed;
}

// The public API has always exposed trial voices before initialization, without loading credentials.
export const unconfiguredTtsVoices = () => doubao.publicVoices();
