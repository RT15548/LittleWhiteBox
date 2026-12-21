import { getTtsProvider, TTS_PROVIDER_OPTIONS } from '../providers/registry.js';
import { getVoiceSource } from '../providers/doubao/voices.js';
import { normalizeEmotion } from '../providers/doubao/emotion.js';
import { isSeed3CloneVoice, SEED3_CLONE_FEE_NOTICE } from '../providers/doubao/catalog.js';
import { MODELS as fishModels } from '../providers/fish/protocol.js';
import { MODELS as geminiModels } from '../providers/gemini/config.js';
import { digest, lyric, stripCues } from './script.js';
import { legacyCues, resolveFishModel, scopedFish } from './fish-cues.js';

export const engines = TTS_PROVIDER_OPTIONS.filter(p => p.load);
export const models = { fish: fishModels, gemini: geminiModels };
export const settingsKey = id => id === 'doubao' ? 'volc' : id;
export const modelFor = (id, config) => config[settingsKey(id)]?.model || models[id]?.[0] || '';
export const labelOf = id => getTtsProvider(id)?.label || id;
export const selectedEngine = config => getTtsProvider(config.studio?.provider)?.id || 'fish';
const transient = { tryLoadLocalCache: () => null, storeLocalCache() {} };
const feeNotices = new Set();

// Compile stage directions only at the provider boundary. The stored script remains editable.
export function compile(row, voice, config) {
    const { provider, voiceId, resourceId } = voice;
    const configured = modelFor(provider, config);
    const selected = provider === 'fish' ? resolveFishModel(row, configured) : configured;
    let text = row.text.trim();
    if (!lyric(text) && !(row.ambient && provider === 'fish' && ['drama-3', 's3-pro-free'].includes(selected) && text)) throw new Error('请填写台词');
    const options = { speaker: voiceId || '', emotion: row.emotion || '' };
    // A Japanese voice can intentionally read Chinese. The voice's catalog
    // language does not override the language of the actual speech.
    const language = row.spokenLanguage ?? (row.language || voice.language);
    if (provider === 'doubao') {
        text = lyric(text);
        options.emotion = normalizeEmotion(row.emotion);
        if (getVoiceSource(voiceId) !== 'free') {
            if (resourceId) options.resourceId = resourceId;
            if (row.context) options.contextTexts = [row.context];
            if (language) options.language = language;
        }
    } else {
        if (language) options.language = language;
        if (row.context) options.contextTexts = [row.context];
        if (provider === 'fish' && !scopedFish(selected)) {
            // An existing script can outlive a model change. Scope tags are
            // only meaningful on Drama 3 and S3, never read their markup.
            text = text.replace(/<\/?whisper\s*>/gi, '');
            if (selected === 's1') {
                const cue = options.emotion.toLowerCase();
                text = (legacyCues.includes(cue) ? '(' + cue + ')' : '') + stripCues(text);
                options.emotion = '';
                delete options.contextTexts;
            }
        }
        if (provider === 'gemini') {
            // Leave native events such as <sigh> in the transcript. Move square-bracket cues to Style.
            const cues = [];
            text = stripCues(text, cue => cues.push(cue)).trim();
            if (cues.length) options.contextTexts = [...options.contextTexts || [], ...cues];
        }
    }
    const settings = provider === 'fish' ? { ...config.fish, model: selected } : config[settingsKey(provider)];
    const params = Object.entries(settings || {}).filter(([name]) => !['favorites', 'defaultVoice', 'mySpeakers', 'defaultSpeaker'].includes(name));
    const model = selected || resourceId || getVoiceSource(voiceId);
    const requestKey = digest([provider, text, model, options, params.sort()]);
    return { provider, model, requestKey, text, options };
}

export async function makeRequest(row, voice, config, getCache) {
    const selected = getTtsProvider(voice.provider);
    if (!selected) throw new Error('无法识别语音引擎 ' + voice.provider);
    const adapter = await selected.load();
    const key = adapter.settingsKey;
    const settings = structuredClone(config[key] || {});
    adapter.normalizeSettings(settings);
    const snapshot = { [key]: settings, cache: config.cache };
    const compiled = compile(row, voice, snapshot);
    if (voice.provider === 'fish') settings.model = compiled.model;
    const { options, text } = compiled;
    return {
        ...compiled,
        async synthesize(signal, fresh = false) {
            signal.throwIfAborted();
            if (voice.provider === 'doubao' && isSeed3CloneVoice(voice.voiceId, voice.resourceId)) {
                const notice = digest([settings.seed3ApiKey, voice.voiceId]);
                if (!feeNotices.has(notice)) {
                    if (!confirm(SEED3_CLONE_FEE_NOTICE + ' 是否继续使用此音色？')) throw new Error('已取消复刻音色合成');
                    feeNotices.add(notice);
                }
            }
            if (fresh) settings.serverCacheEnabled = false;
            try {
                return await adapter.synthesize(text, { ...options, signal }, snapshot,
                    fresh ? transient : getCache(adapter), voice.provider === 'doubao' ? 'public' : 'message');
            } catch (error) {
                signal.throwIfAborted();
                const reason = adapter.describeError?.(error) || error.message;
                throw new Error(selected.label + ' · ' + reason, { cause: error });
            }
        },
    };
}
