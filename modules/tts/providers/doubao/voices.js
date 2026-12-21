import { hasVoiceCredentials, inferResourceIdBySpeaker, isSeed3CloneVoice, SEED3_CLONE_FEE_NOTICE } from './catalog.js';
import { SEED3_MODEL } from './seed3.js';
import { normalizeSpeed } from './speed.js';

export const FREE_VOICES = [
    { key: 'female_1',    name: '晓晓',   tag: '温暖百变', gender: 'female' },
    { key: 'female_2',    name: '晓伊',   tag: '清冷知性', gender: 'female' },
    { key: 'female_3',    name: '小北',   tag: '东北甜妹', gender: 'female' },
    { key: 'female_4',    name: '小妮',   tag: '陕西姑娘', gender: 'female' },
    { key: 'hk_female_1', name: '曉佳',   tag: '粤语女声', gender: 'female' },
    { key: 'hk_female_2', name: '曉曼',   tag: '粤语温柔', gender: 'female' },
    { key: 'hk_male_1',   name: '雲龍',   tag: '粤语男声', gender: 'male' },
    { key: 'tw_female_1', name: '曉臻',   tag: '台灣女聲', gender: 'female' },
    { key: 'tw_female_2', name: '曉雨',   tag: '台灣温柔', gender: 'female' },
    { key: 'tw_male_1',   name: '雲哲',   tag: '台灣男聲', gender: 'male' },
    { key: 'male_1',      name: '云希',   tag: '少年温暖', gender: 'male' },
    { key: 'male_2',      name: '云健',   tag: '阳刚有力', gender: 'male' },
    { key: 'male_3',      name: '云扬',   tag: '专业播报', gender: 'male' },
    { key: 'male_4',      name: '云夏',   tag: '少年活力', gender: 'male' },
    { key: 'en_female_1', name: 'Jenny',  tag: '美式甜美', gender: 'female' },
    { key: 'en_female_2', name: 'Aria',   tag: '美式知性', gender: 'female' },
    { key: 'en_female_3', name: 'Sonia',  tag: '英式优雅', gender: 'female' },
    { key: 'en_male_1',   name: 'Guy',    tag: '美式磁性', gender: 'male' },
    { key: 'en_male_2',   name: 'Ryan',   tag: '英式绅士', gender: 'male' },
    { key: 'ja_female_1', name: '七海',   tag: '日式温柔', gender: 'female' },
    { key: 'ja_male_1',   name: '圭太',   tag: '日式少年', gender: 'male' },
];

export const FREE_DEFAULT_VOICE = 'female_1';

const trialIds = new Set(FREE_VOICES.map(voice => voice.key));
export const getVoiceSource = id => !id || trialIds.has(id) ? 'free' : 'auth';

export function playbackPreferences(config) {
    const volc = config?.volc;
    return { favorites: volc?.mySpeakers || [], defaultSpeaker: volc?.defaultSpeaker || FREE_DEFAULT_VOICE, speed: normalizeSpeed(volc?.speechRate) };
}

export function defaultVoiceNotice(settings, id) {
    const voice = settings.mySpeakers?.find(item => item.value === id);
    return id !== settings.defaultSpeaker && isSeed3CloneVoice(id, inferResourceIdBySpeaker(id, voice?.resourceId)) ? SEED3_CLONE_FEE_NOTICE : '';
}

// Dialogue aliases resolve only inside this backend's favorites.
export function resolveSpeaker(name, favorites, fallback) {
    const favorite = name && (favorites.find(item => item.name === name) || favorites.find(item => item.value === name));
    if (favorite) return { ...favorite, source: favorite.source || getVoiceSource(favorite.value) };
    if (name && (trialIds.has(name) || inferResourceIdBySpeaker(name) === SEED3_MODEL)) {
        return { value: name, source: getVoiceSource(name) };
    }
    const current = favorites.find(item => item.value === fallback);
    return { value: fallback, source: current?.source || getVoiceSource(fallback), resourceId: current?.resourceId };
}

/** Public speech configuration contains only selectable voices, never provider credentials. */
export function readTtsVoices(config) {
    const voices = FREE_VOICES.map(voice => ({
        id: voice.key, name: `${voice.name} · ${voice.tag}`, source: 'free', available: true,
    }));
    const volc = config?.volc;
    const available = (speaker, resourceId) => hasVoiceCredentials(volc, inferResourceIdBySpeaker(speaker, resourceId));
    for (const voice of volc?.mySpeakers ?? []) {
        if (!voice.value || voices.some(item => item.id === voice.value)) continue;
        voices.push({ id: voice.value, name: voice.name || voice.value, source: 'auth', available: available(voice.value, voice.resourceId) });
    }
    const defaultVoice = volc?.defaultSpeaker || FREE_DEFAULT_VOICE;
    if (!voices.some(voice => voice.id === defaultVoice)) {
        voices.push({ id: defaultVoice, name: defaultVoice, source: 'auth', available: available(defaultVoice) });
    }
    return { voices, defaultVoice };
}
