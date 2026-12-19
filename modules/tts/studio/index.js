import { createTransport } from './transport.js';
import { createSettings } from './settings.js';
import { createPlayerView } from './player.js';
import { makeRequest, modelFor, selectedEngine } from './engine.js';
import { parseScript, speechSource } from './script.js';
import { splitParagraph } from './segments.js';
import { notify } from './ui.js';
import { getCharacters, resolveVoice } from './voices/index.js';
import { extractDialogue } from './agent/index.js';
import { readingMode } from '../tts-config.js';
import * as recordings from './recordings/index.js';
import * as drafts from './drafts.js';

export function createStudio({ native, getConfig, getContext, saveConfig, ownership, base, panel, getCache, advanced, changed }) {
    const provider = () => selectedEngine(getConfig(), native);
    const characters = () => getCharacters(getConfig());
    let view;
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
        if (previous.studio?.mode !== next.studio?.mode || previous.autoSpeak !== next.autoSpeak ||
            previous.showFloorButton !== next.showFloorButton || previous.showFloatingButton !== next.showFloatingButton) {
            changed(previous);
        }
        if (previous.showFloorButton !== next.showFloorButton || drafts.draftKey('', previous) !== drafts.draftKey('', next)) {
            view.history.refresh();
        }
        view.refresh();
        return true;
    }
    const preferences = patch => save(c => ({ studio: { ...c.studio, ...patch } }));
    const saveChild = (child, value) => preferences({ [child]: value });
    async function prepare({ message, config }, signal) {
        const prefs = config.studio || {};
        if (readingMode(prefs) !== 'agent') return parseScript(message.mes, config, characters());
        try {
            return await extractDialogue({
                source: speechSource(message.mes), provider: provider(), model: modelFor(provider(), config),
                fishModel: modelFor('fish', config), fishAuto: prefs.fishAuto, settings: prefs.agent || {},
                includeNarration: !!prefs.includeNarration, skipRanges: config.skipRanges, signal, characters: characters(),
            });
        } catch (error) {
            signal.throwIfAborted();
            if (!prefs.fallback || error.name === 'AbortError') throw error;
            notify('智能拉取失败，改用本地规则 · ' + error.message, true);
            return parseScript(message.mes, { ...config, readRangesEnabled: false, studio: { ...prefs, mode: 'local' } }, characters());
        }
    }
    const transport = createTransport({
        snapshot, prepare: async (...args) => (await prepare(...args)).flatMap(splitParagraph),
        ownership, recordings, drafts, notify,
        resolve: (line, signal) => resolveVoice({
            speaker: line.speaker, language: line.language, ref: line.ref, provider: line.explicit ? line.provider : provider(),
            explicit: !!line.explicit, getConfig, config: getConfig(), save: next => saveChild('voices', next), notify, signal,
        }),
        request: (line, voice) => makeRequest(line, voice, getConfig(), getCache),
        render(state, progress) {
            panel(state.messageId, {
                status: state.status === 'extracting' ? 'sending' : state.status,
                progress: state.progress, duration: state.duration, error: state.error || '',
                totalSegments: state.rows.length, currentSegment: state.rows.length ? state.index + 1 : 0,
            });
            view?.refresh(state, progress);
        },
    });
    const source = () => speechSource(snapshot(transport.state?.messageId ?? latest())?.message.mes || '');
    const ctx = { base, getConfig, provider, native, characters, latest, snapshot, source, save, saveChild, preferences, transport, advanced };
    const settings = createSettings({ ...ctx, clearHistory: () => view.history.clear() });
    view = createPlayerView({ ...ctx, settings });
    return {
        transport, settings,
        get enabled() { return getConfig()?.studio?.mode !== 'legacy'; },
        syncFloor(id) {
            if (id === transport.state?.messageId) {
                transport.invalidate();
                view.refresh();
            }
            view.history.sync(id);
        },
        refresh() { transport.invalidate(); view.refresh(); view.history.refresh(); },
        reset() { settings.close(); transport.stop(true); transport.stopPreview(); view.history.clear(); view.refresh(); },
        dispose() { settings.close(); transport.dispose(); view.dispose(); },
    };
}
