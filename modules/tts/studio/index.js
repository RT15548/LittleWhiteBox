import { createTransport, busy } from './transport.js';
import { createSettings } from './settings.js';
import { createPlayerView } from './player.js';
import { makeRequest, modelFor, selectedEngine } from './engine.js';
import { parseScript, speechSource, sourceKey } from './script.js';
import { selectionKey } from './timeline.js';
import { notify } from './ui.js';
import { createAmbience } from './ambience.js';
import { createInline } from './inline.js';
import { getAvatar, getCharacters, learnNames, resolveVoice } from './voices/index.js';
import { extractDialogue } from './agent/index.js';
import { readingMode, replyAction, withReplyAction } from '../tts-config.js';
import * as recordings from './recordings/index.js';
import * as drafts from './drafts.js';

export function createStudio({ native, getConfig, getContext, saveConfig, ownership, base, panel, getCache, advanced, changed }) {
    const provider = () => selectedEngine(getConfig(), native);
    const characters = () => getCharacters(getConfig(), getContext());
    let view;
    const pending = new Map();
    const seen = new Set();
    function setReply(action) {
        const mode = readingMode(getConfig().studio);
        return save(c => ({ studio: withReplyAction(c.studio, action, mode) }));
    }
    const setAuto = enabled => setReply((enabled ?? (replyAction(getConfig().studio) === 'manual')) ? 'play' : 'manual');
    function afterReply(id) {
        if (replyAction(getConfig()?.studio) === 'manual') return;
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
        if (replyAction(getConfig()?.studio) === 'manual' || busy(transport.state) || transport.state?.status === 'error') return;
        for (const [id, key] of pending) {
            pending.delete(id);
            const current = snapshot(id);
            if (current && sourceKey(current) === key) return transport.start(id, { automatic: true });
        }
    }
    const latest = () => (getContext().chat || []).findLastIndex(m => m && !m.is_user && !m.is_system);
    function snapshot(messageId) {
        const { chatId, characterId, characters, groupId, chat } = getContext();
        const message = chat?.[messageId];
        if (!getConfig() || message?.is_user || message?.is_system || typeof message?.mes !== 'string') return null;
        return { messageId, message, characterId, characters, groupId, chatId, chat, config: getConfig() };
    }
    async function save(patch) {
        const previous = getConfig();
        if (!await saveConfig(patch)) throw new Error('设置保存失败，请检查酒馆连接');
        transport.invalidate();
        const next = getConfig();
        const replyChanged = previous.studio?.mode !== next.studio?.mode || replyAction(previous.studio) !== replyAction(next.studio);
        if (replyChanged) pending.clear();
        if (['pacing', 'readingSpeed', 'readingDelay', 'followViewport'].some(k => previous.studio?.[k] !== next.studio?.[k])) {
            await transport.updatePacing();
        }
        if (replyChanged ||
            previous.showFloorButton !== next.showFloorButton || previous.showFloatingButton !== next.showFloatingButton) {
            changed(previous);
        }
        if (previous.studio?.inline !== next.studio?.inline || previous.showFloorButton !== next.showFloorButton ||
            selectionKey(previous.studio) !== selectionKey(next.studio) ||
            drafts.playbackKey('', previous) !== drafts.playbackKey('', next)) {
            view.history.refresh();
        }
        view.refresh();
        mark(transport.state);
        if (previous.studio?.voices !== next.studio?.voices) ambience.sync(transport.state);
        return true;
    }
    const preferences = patch => save(c => ({ studio: { ...c.studio, ...patch } }));
    const saveChild = (child, value) => preferences({ [child]: value });
    async function prepare({ message, config }, signal, target, coverage) {
        const prefs = config.studio || {};
        if (readingMode(prefs) !== 'agent') return parseScript(message.mes, config, characters());
        try {
            const rows = await extractDialogue({
                source: speechSource(message.mes), provider: provider(), model: modelFor(provider(), config),
                fishModel: modelFor('fish', config), fishAuto: prefs.fishAuto, settings: { ...prefs.agent, ...await ambience.context() }, target,
                recentCast: characters().filter(c => c.temporary).map(c => ({ speaker: c.name, aliases: c.aliases, voiceHint: c.voiceHint })),
                learnNames: entries => learnNames({ getConfig, getContext, signal, save: next => saveChild('voices', next) }, entries),
                skipRanges: config.skipRanges, signal, characters: characters(),
                onCompletion: count => notify('正在补充 ' + count + ' 处台词…'),
            });
            signal.throwIfAborted();
            if (coverage) Object.assign(coverage, { narration: true, thought: true });
            return rows;
        } catch (error) {
            signal.throwIfAborted();
            if (target || !coverage || !prefs.fallback || error.name === 'AbortError') throw error;
            coverage.localFallback = true;
            coverage.thought = false;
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
        snapshot, prepare,
        ownership, recordings, drafts, notify, resolve, request, ambience,
        onManualStart(id, key) {
            if (pending.get(id) === key) pending.delete(id);
        },
        render(state, progress) {
            panel(state.messageId, {
                status: state.status === 'extracting' ? 'sending' : state.status,
                progress: state.progress, duration: state.duration, error: state.error || '',
                totalSegments: state.rows.length, currentSegment: state.rows.length ? state.index + 1 : 0,
            });
            view?.refresh(state, progress);
            if (!progress) {
                mark(state);
                if (state.status === 'ended' || state.status === 'prepared') queueMicrotask(() => { drain()?.catch(e => notify(e.message, true)); });
                if (state.status === 'idle' && !state.detached) pending.clear();
            }
        },
    });
    const source = () => speechSource(snapshot(transport.state?.messageId ?? latest())?.message.mes || '');
    const inline = createInline({ snapshot, getConfig, transport, edit: (...args) => view.edit(...args) });
    const avatar = (speaker, roleId, language) => getAvatar(getConfig(), { roleId, speaker, language }, getContext());
    const ctx = { setAuto, setReply, base, getConfig, getContext, avatar, inline, ambience, provider, native, characters, latest, snapshot, source, save, saveChild, preferences, transport, advanced };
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
        refresh() { if (replyAction(getConfig()?.studio) === 'manual') pending.clear(); transport.invalidate(); view.refresh(); view.history.refresh(); mark(transport.state); },
        reset() { pending.clear(); seen.clear(); settings.close(); transport.stop(true); transport.stopPreview(); ambience.reset(); inline.clear(); view.history.clear(); view.refresh(); },
        dispose() { pending.clear(); seen.clear(); settings.close(); transport.dispose(); inline.clear(); ambience.dispose(); view.dispose(); },
    };
}
