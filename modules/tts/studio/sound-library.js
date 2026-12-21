import Dexie from '../../../libs/dexie.mjs';
import { createIdentifier } from '../../../shared/common/identifier.js';
import { digest } from './script.js';
import { builtinFor, builtinSounds, fearRecording, renderBuiltin, renderFear } from './builtin-sounds.js';
import { assetVoice, permitted } from './agent/sound-policy.js';
import { cues, performLoop, soundPrompt } from './sound-presets.js';
import { fetchPreview, pickSound, searchSounds, soundKey } from './freesound.js';

const db = new Dexie('xb-tts-sound-library');
db.version(1).stores({ catalog: 'id', clips: '' });
export const soundSources = new Map([['local', async file => file], ['freesound', fetchPreview]]);
export function registerSoundSource(id, load) {
    if (soundSources.has(id) || typeof load !== 'function') throw new Error('音效来源不可用');
    soundSources.set(id, load);
    return () => soundSources.delete(id);
}
export async function storeSound(meta, input, signal) {
    const blob = await soundSources.get(meta.source || 'local')(input, signal);
    signal?.throwIfAborted();
    if (!(blob instanceof Blob) || !blob.size || blob.size > 32 * 1024 * 1024) throw new Error('请使用 32 MB 以内的音频');
    const entry = { ...meta, name: meta.name.slice(0, 80), size: blob.size, id: meta.id || createIdentifier(), updated: Date.now() };
    await db.transaction('rw', db.catalog, db.clips, async () => {
        await db.catalog.put(entry);
        await db.clips.put(blob, entry.id);
    });
    return entry;
}

export function searchTerms(query) {
    const alternatives = [
        [/knock/, 'door knock'], [/creak/, 'door creak'], [/door.*clos|clos.*door|door.*shut/, 'door close'],
        [/rain/, 'rain'], [/footstep/, 'footsteps'], [/door/, 'door open'], [/wind/, 'wind'],
    ];
    const simpler = alternatives.find(([pattern]) => pattern.test(query))?.[1] || query.split(/ +/).slice(-2).join(' ');
    return [...new Set([query, simpler])];
}

export function soundLibrary({ characters, resolve, request, prefs }) {
    function allowed(event, meta) {
        if (event.authored || event.manual || event.kind === 'stop') return true;
        // Recheck old scripts too, before looking up or generating any audio.
        const cue = assetVoice(meta) || assetVoice(event) || assetVoice({ name: event.keyword });
        if (!cue && !event.vocalScene) return true;
        return prefs().intimateAmbience === true && permitted(cue, event.vocalScene);
    }
    const read = async (id, signal) => {
        const local = builtinSounds.find(item => item.id === id);
        if (local) return renderBuiltin(local, signal);
        if (id.startsWith('fear:')) return renderFear(id, signal);
        return db.clips.get(id);
    };
    const available = meta => !meta.roleId || characters().some(c => c.id === meta.roleId);
    async function library() {
        const roles = new Map(characters().map(c => [c.id, c.name]));
        return (await db.catalog.toArray()).filter(a => !a.roleId || roles.has(a.roleId))
            .map(a => a.roleId ? { ...a, speaker: roles.get(a.roleId) } : a)
            .sort((a, b) => (b.updated || 0) - (a.updated || 0));
    }
    async function generate(scene, signal, force = false) {
        const { speaker, roleId, cue } = scene;
        if (!Object.hasOwn(cues, cue) || !speaker || !roleId || !available(scene)) throw new Error('请选择当前卡可用的角色和动作');
        const voice = await resolve({ speaker, roleId, provider: 'fish', explicit: true }, signal);
        signal.throwIfAborted();
        if (!voice.voiceId || voice.provider !== 'fish') throw new Error('请先绑定 Fish 音色');
        const text = scene.prompt?.trim() || soundPrompt(cue, prefs().templates);
        const model = scene.model || prefs().loopModel || 'drama-3';
        const id = digest(['loop-2', model, voice.voiceId, roleId, cue, text]);
        const saved = await db.catalog.get(id);
        if (saved && !force) return saved;
        signal.throwIfAborted();
        const blob = await performLoop(request, voice, text, signal, force, model);
        return storeSound({ name: speaker + ' · ' + cues[cue], id, roleId, speaker, cue, model, prompt: text, voiceId: voice.voiceId }, blob, signal);
    }
    async function search(event, signal) {
        const keyword = event.keyword?.trim().toLowerCase();
        const local = builtinFor(keyword, event.kind);
        if (local) return { ...local, source: 'builtin' };
        if (!keyword || !/^[a-z][a-z '-]{1,63}$/.test(keyword)) throw new Error('在线音效搜索需要简短英文关键词');
        const id = digest(['freesound-2', event.kind, keyword]);
        const saved = await db.catalog.get(id);
        if (saved) return saved;
        if (!prefs().autoSearch || !soundKey()) throw new Error('内置音效未匹配「' + keyword + '」，可在本句编辑中指定音效');
        let item;
        for (const term of searchTerms(keyword)) {
            const candidates = await searchSounds(term, soundKey(), signal, event.kind);
            item = pickSound(candidates, event.kind, keyword);
            if (item) break;
        }
        if (!item) throw new Error('Freesound 无匹配音效 · ' + keyword);
        return storeSound({ ...item, id, keyword, kind: event.kind }, item, signal);
    }
    async function locate(event, signal) {
        const builtin = event.assetId && builtinSounds.find(b => b.id === event.assetId);
        if (builtin) return { ...builtin, source: 'builtin' };
        let meta = event.assetId && await db.catalog.get(event.assetId);
        if (!allowed(event, meta)) return null;
        if (!meta && event.cue === 'fear' && event.speaker) {
            const actor = characters().find(c => event.roleId ? c.id === event.roleId : c.name === event.speaker);
            const sample = fearRecording(event.fearVariant, actor?.voiceHint || event.voiceHint || event.speaker);
            const identity = digest([event.roleId || event.speaker]);
            // A small, stable phase separation keeps a shared performance from
            // doubling up in exact unison when two characters are on screen.
            const phase = [1.8, 0, 3.2][parseInt(identity.slice(0, 2), 16) % 3];
            return { ...sample, id: sample.id + ':' + identity, source: 'builtin', phase,
                name: event.speaker + ' · ' + sample.name, cue: 'fear', roleId: event.roleId, speaker: event.speaker };
        }
        if (meta?.source === 'freesound' && !event.authored && !event.manual) {
            // Re-evaluate an automatic preview saved by older versions, while
            // preserving explicit choices and the original library entry.
            const local = builtinFor(meta.keyword || meta.name, event.kind);
            if (local) return { ...local, source: 'builtin' };
            if (!pickSound([meta], event.kind, meta.keyword)) return null;
        }
        if (!meta && event.cue === 'search') meta = await search(event, signal);
        if (!meta && Object.hasOwn(cues, event.cue)) {
            if (prefs().generate && !event.roleId && event.voiceHint && !characters().some(c => c.name === event.speaker)) {
                await resolve({ speaker: event.speaker, voiceHint: event.voiceHint, language: event.language,
                    provider: 'fish', explicit: true }, signal);
                signal.throwIfAborted();
            }
            const actor = event.roleId ? characters().find(c => c.id === event.roleId) :
                characters().filter(c => c.name === event.speaker);
            const role = Array.isArray(actor) ? actor.length === 1 && actor[0] : actor;
            if (!role) throw new Error('请先绑定当前角色的 Fish 音色 · ' + event.speaker);
            meta = (await library()).find(a => a.cue === event.cue && a.roleId === role.id);
            if (!meta && prefs().generate) meta = await generate({ ...event, roleId: role.id, speaker: role.name }, signal);
            if (!meta) throw new Error(role.name + '缺少「' + cues[event.cue] + '」，请在音效库生成或开启按需生成');
        }
        signal.throwIfAborted();
        if (!meta || !available(meta)) throw new Error('当前角色卡没有对应音效');
        return meta;
    }
    return {
        available, allowed, library, generate, locate, read,
        remove: id => db.transaction('rw', db.catalog, db.clips, () => Promise.all([db.catalog.delete(id), db.clips.delete(id)])),
        async context() {
            if (!prefs().enabled) return { ambienceEnabled: false };
            const intimateAmbience = prefs().intimateAmbience === true;
            const assets = (await library()).filter(a => (intimateAmbience || !assetVoice(a)) &&
                (a.source !== 'freesound' || (!builtinFor(a.keyword || a.name, a.kind) && pickSound([a], a.kind, a.keyword))))
                .slice(0, 64).map(({ id, name, speaker, cue, roleId }) => ({ id, name, speaker, cue, roleId }));
            return { ambienceEnabled: true, ambienceAssets: assets, autoSearch: true,
                builtinSounds: builtinSounds.map(({ keyword, kind }) => ({ keyword, kind })),
                remoteSounds: !!(prefs().autoSearch && soundKey()), autoGenerate: !!prefs().generate, intimateAmbience };
        },
    };
}
