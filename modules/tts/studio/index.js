import { createTransport, busy } from './transport.js';
import { createSettings } from './settings.js';
import { createPlayerView } from './player.js';
import { makeRequest, modelFor, selectedEngine } from './engine.js';
import { parseScript, speechSource, sourceKey } from './script.js';
import { splitParagraph } from './segments.js';
import { notify } from './ui.js';
import { createAmbience } from './ambience.js';
import { createInline } from './inline.js';
import { getAvatar, getCharacters, learnNames, resolveVoice } from './voices/index.js';
import { extractDialogue } from './agent/index.js';
import { readingMode } from '../tts-config.js';
import * as recordings from './recordings/index.js';
import * as drafts from './drafts.js';

export function createStudio({ native, getConfig, getContext, saveConfig, ownership, base, panel, getCache, advanced, changed }) {
    const provider = () => selectedEngine(getConfig(), native);
    const characters = () => getCharacters(getConfig(), getContext());
    let view;
    const pending = new Map();
    const seen = new Set();
    const setAuto = enabled => save(c => ({ autoSpeak: !!enabled, studio: { ...c.studio, autoAfterReply: !!enabled } }));
    function afterReply(id) {
        if (!getConfig()?.autoSpeak) return;
        const current = snapshot(id);
        if (!current) return;
        const key = sourceKey(current);
        if (seen.has(key) || transport.state?.key === key) return;
        seen.add(key);
        if (seen.size > 150) seen.delete(seen.values().next().value);
        pending.set(id, key);
        return drain();
    }
    function drain() {
        if (!getConfig()?.autoSpeak || busy(transport.state)) return;
        for (const [id, key] of pending) {
            pending.delete(id);
            const current = snapshot(id);
            if (current && sourceKey(current) === key) return transport.start(id, { automatic: true });
        }
    }
    const latest = () => (getContext().chat || []).findLastIndex(m => m && !m.is_user && !m.is_system);
    function snapshot(messageId) {
        const { chatId, characterId, groupId, chat } = getContext();
        const message = chat?.[messageId];
        if (!getConfig() || message?.is_user || message?.is_system || typeof message?.mes !== 'string') return null;
        return { messageId, message, characterId, groupId, chatId, config: getConfig() };
    }
    async function save(patch) {
        const previous = getConfig();
        if (!await saveConfig(patch)) throw new Error('设置保存失败，请检查酒馆连接');
        transport.invalidate();
        const next = getConfig();
        if (!next.autoSpeak) pending.clear();
        if (['pacing', 'readingSpeed', 'readingDelay', 'followViewport'].some(k => previous.studio?.[k] !== next.studio?.[k])) {
            await transport.updatePacing();
        }
        if (previous.studio?.mode !== next.studio?.mode || previous.autoSpeak !== next.autoSpeak ||
            previous.showFloorButton !== next.showFloorButton || previous.showFloatingButton !== next.showFloatingButton) {
            changed(previous);
        }
        if (previous.studio?.inline !== next.studio?.inline || previous.showFloorButton !== next.showFloorButton || drafts.playbackKey('', previous) !== drafts.playbackKey('', next)) {
            view.history.refresh();
        }
        view.refresh();
        mark(transport.state);
        if (previous.studio?.voices !== next.studio?.voices) ambience.sync(transport.state);
        return true;
    }
    const preferences = patch => save(c => ({ studio: { ...c.studio, ...patch } }));
    const saveChild = (child, value) => preferences({ [child]: value });
    async function prepare({ message, config }, signal, retryLines) {
        const prefs = config.studio || {};
        if (readingMode(prefs) !== 'agent') return parseScript(message.mes, config, characters());
        try {
            return await extractDialogue({
                source: speechSource(message.mes), provider: provider(), model: modelFor(provider(), config),
                fishModel: modelFor('fish', config), fishAuto: prefs.fishAuto, settings: { ...prefs.agent, ...await ambience.context() }, retryLines,
                recentCast: characters().filter(c => c.temporary).map(c => ({ speaker: c.name, aliases: c.aliases, voiceHint: c.voiceHint })),
                learnNames: entries => learnNames({ getConfig, getContext, signal, save: next => saveChild('voices', next) }, entries),
                includeNarration: !!prefs.includeNarration, skipRanges: config.skipRanges, signal, characters: characters(),
            });
        } catch (error) {
            signal.throwIfAborted();
            if (retryLines || !prefs.fallback || error.name === 'AbortError') throw error;
            notify('智能拉取失败，改用本地规则 · ' + error.message, true);
            return parseScript(message.mes, { ...config, readRangesEnabled: false, studio: { ...prefs, mode: 'local' } }, characters());
        }
    }
    const resolve = (line, signal) => resolveVoice({
        speaker: line.speaker, voiceHint: line.voiceHint, language: line.language, ref: line.ref, roleId: line.roleId, getContext,
        provider: line.explicit ? line.provider : provider(), explicit: !!line.explicit, getConfig, config: getConfig(),
        save: next => saveChild('voices', next), notify, signal,
    });
    const request = (line, voice) => makeRequest(line, voice, getConfig(), getCache);
    const ambience = createAmbience({ preferences, getConfig, characters, request, resolve, notify, open: index => settings.open('sounds', { index }) });
    function mark(state) {
        if (state && !state.detached) inline.sync(state.messageId, state.rows, state.draftId, state);
    }
    const transport = createTransport({
        snapshot, prepare: async (...args) => (await prepare(...args)).flatMap(splitParagraph),
        ownership, recordings, drafts, notify, resolve, request, ambience,
        render(state, progress) {
            panel(state.messageId, {
                status: state.status === 'extracting' ? 'sending' : state.status,
                progress: state.progress, duration: state.duration, error: state.error || '',
                totalSegments: state.rows.length, currentSegment: state.rows.length ? state.index + 1 : 0,
            });
            view?.refresh(state, progress);
            if (!progress) {
                mark(state);
                if (state.status === 'ended' || state.status === 'error') queueMicrotask(() => { drain()?.catch(e => notify(e.message, true)); });
                if (state.status === 'idle' && !state.detached) pending.clear();
            }
        },
    });
    const source = () => speechSource(snapshot(transport.state?.messageId ?? latest())?.message.mes || '');
    const inline = createInline({ snapshot, getConfig, transport, edit: (...args) => view.edit(...args) });
    const avatar = (speaker, roleId, language) => getAvatar(getConfig(), { roleId, speaker, language }, getContext());
    const ctx = { setAuto, base, getConfig, getContext, avatar, inline, ambience, provider, native, characters, latest, snapshot, source, save, saveChild, preferences, transport, advanced };
    const settings = createSettings({ ...ctx, clearHistory: () => { view.history.clear(); inline.clear(); } });
    view = createPlayerView({ ...ctx, settings });
    return {
        afterReply, setAuto, transport, settings, quick: view.quick, edit: view.edit, radio: view.radio,
        get enabled() { return getConfig()?.studio?.mode !== 'legacy'; },
        syncFloor(id) {
            if (id === transport.state?.messageId) {
                transport.invalidate();
                view.refresh();
                mark(transport.state);
            }
            view.history.sync(id);
        },
        refresh() { transport.invalidate(); view.refresh(); view.history.refresh(); mark(transport.state); },
        reset() { pending.clear(); seen.clear(); settings.close(); transport.stop(true); transport.stopPreview(); ambience.reset(); inline.clear(); view.history.clear(); view.refresh(); },
        dispose() { pending.clear(); seen.clear(); settings.close(); transport.dispose(); inline.clear(); ambience.dispose(); view.dispose(); },
    };
}
