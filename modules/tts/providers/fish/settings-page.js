import { FISH_COPY, searchVoices } from './api.js';
import { createDirectorySearch, recommendedVoices } from './catalog.js';
import { CONNECTIONS, favoritePatch, removeFavoritePatch } from './config.js';
import { MODELS, OFFICIAL_URL, resolveApiBase, validModel } from './protocol.js';
import { mountApiAddress } from '../../settings/api-address.js';
import markup from './settings-content.html?raw';

export { markup };

const $ = id => document.getElementById(id);
const COPY = {
    recommended: '推荐音色',
    noRecommendations: '推荐里没有匹配的音色，可以试试在线搜索。',
    searching: '正在搜索在线音色…',
    online: count => count ? `在线音色 · ${count}` : '没有找到匹配的音色，试试别的关键词。',
    dirty: '请先保存上方的连接设置。',
    invalidModel: '请输入有效的模型 ID。使用 Fish 官方地址时，请从建议列表中选择。',
    favorited: name => `已收藏「${name}」`,
    alreadySaved: name => `「${name}」已在我的音色里`,
    defaultVoice: name => `已用「${name}」朗读`,
    renamed: name => `已改名为「${name}」`,
    removed: name => `已移除「${name}」`,
    playback: '试听',
    favorite: '收藏',
    favoriteSaved: '已收藏',
    use: '设为默认',
    current: '默认朗读',
    rename: '改名',
    remove: '移除',
};

export function mount({ showView, report, preview, pending, save }) {
    let settings;
    let gender = '';
    let online = false;
    let onlineResults;
    let directoryState;
    let directoryError;
    let renameId;

    function status(id, message = '', error = false) {
        const node = $(id);
        node.textContent = message;
        node.dataset.error = String(error);
    }

    const directory = createDirectorySearch((state, voices, error) => {
        directoryState = state;
        directoryError = error;
        if (state === 'results') onlineResults = voices;
        renderLibrary();
    }, (filters, signal) => searchVoices(filters, signal, settings));

    function renderLibrary() {
        const results = onlineResults ?? recommendedVoices($('query').value, gender);
        const label = directoryState === 'loading' ? COPY.searching :
            directoryState === 'failed' ? directoryError?.message ?? FISH_COPY.catalogUnavailable :
                onlineResults ? COPY.online(results.length) : results.length ? COPY.recommended : COPY.noRecommendations;
        status('search-status', label, directoryState === 'failed');
        $('recommendations').hidden = !online;
        renderVoices($('results'), results, false);
    }

    function renderVoices(list, voices, saved) {
        const active = list.contains(document.activeElement) ? document.activeElement : null;
        const favorites = new Set(settings.favorites.map(voice => voice.value));
        const activeId = settings.defaultVoice;
        list.replaceChildren(...voices.map(voice => {
            const row = document.createElement('li');
            row.className = 'voice-row';
            const title = document.createElement('div');
            const name = document.createElement('strong');
            name.textContent = voice.name;
            title.append(name);
            if (voice.tags?.length) {
                const tags = document.createElement('small');
                tags.textContent = voice.tags.slice(0, 3).join(' · ');
                title.append(tags);
            }
            const buttons = document.createElement('div');
            buttons.className = 'voice-actions';
            function action(text, id, run, disabled = false) {
                const button = document.createElement('button');
                button.type = 'button';
                button.dataset.action = id;
                button.dataset.voice = voice.value;
                button.textContent = text;
                button.setAttribute('aria-label', `${text}：${voice.name}`);
                button.disabled = disabled;
                button.addEventListener('click', run);
                buttons.append(button);
            }
            action(COPY.playback, 'preview', () => startPreview(voice));
            if (!saved) {
                const favorited = favorites.has(voice.value);
                action(favorited ? COPY.favoriteSaved : COPY.favorite, 'favorite', () => addFavorite(voice), favorited);
            } else {
                if (activeId === voice.value) {
                    const current = document.createElement('span');
                    current.className = 'current';
                    current.textContent = COPY.current;
                    buttons.append(current);
                } else {
                    action(COPY.use, 'default', () => save({ defaultVoice: voice.value }, { message: COPY.defaultVoice(voice.name) }));
                }
                action(COPY.rename, 'rename', () => openRename(voice));
                action(COPY.remove, 'remove', () => save(removeFavoritePatch(settings, voice.value), { message: COPY.removed(voice.name) }));
            }
            row.append(title, buttons);
            return row;
        }));
        if (active) {
            const next = [...list.querySelectorAll('button')].find(button => !button.disabled &&
                button.dataset.voice === active.dataset.voice && button.dataset.action === active.dataset.action);
            next?.focus({ preventScroll: true });
        }
    }

    function renderFavorites() {
        const favorites = settings.favorites;
        $('favorite-count').textContent = favorites.length || '';
        $('no-favorites').hidden = favorites.length !== 0;
        renderVoices($('saved-voices'), favorites, true);
    }

    function connectionDraft() {
        return { baseUrl: $('address').value.trim(), connection: $('delivery').value, apiKey: $('key').value.trim(), model: $('model').value.trim() };
    }

    function connectionChanged() {
        return settings && Object.entries(connectionDraft()).some(([key, value]) => value !== settings[key]);
    }

    function renderControls(syncConnection = false) {
        if (syncConnection) {
            $('address').value = settings.baseUrl;
            $('delivery').value = settings.connection;
            $('key').value = settings.apiKey;
            $('model').value = settings.model;
        }
        for (const id of ['address', 'delivery', 'key', 'model', 'reset-address']) $(id).disabled = !settings || pending() === 'connection';
        $('save-connection').disabled = Boolean(pending()) || !connectionChanged();
    }

    function addFavorite(voice, onSaved) {
        if (!settings || pending()) return;
        const { value, name } = voice;
        const fish = settings;
        const patch = favoritePatch(fish, { value, name });
        if (!patch.favorites) {
            report(COPY.alreadySaved(fish.favorites.find(item => item.value === value).name));
            return;
        }
        save(patch, { message: COPY.favorited(name), afterSave: onSaved });
    }

    function openRename(voice) {
        if (!settings || pending()) return;
        renameId = voice.value;
        $('rename-name').value = voice.name;
        $('rename-voice').showModal();
        $('rename-name').select();
    }

    function startPreview(voice) {
        if (!settings || pending()) return;
        if (connectionChanged() || !settings.apiKey) {
            report(connectionChanged() ? COPY.dirty : FISH_COPY.keyRequired, true);
            showView('connection');
            $(connectionChanged() ? 'save-connection' : 'key').focus();
            return;
        }
        report();
        preview.start(voice);
    }

    function searchOnline() {
        if (!settings || pending() === 'connection') return;
        const { baseUrl, connection } = connectionDraft();
        if (baseUrl !== settings.baseUrl || connection !== settings.connection) {
            report(COPY.dirty, true);
            showView('connection');
            $('save-connection').focus();
            return;
        }
        report();
        online = true;
        directory.run({ query: $('query').value, language: $('language').value, gender, sort: $('sort').value })
            .catch(error => console.error('[Fish TTS]', error));
    }

    function resetDirectory() {
        directory.cancel();
        online = false;
        onlineResults = undefined;
        directoryState = undefined;
        directoryError = undefined;
        renderLibrary();
    }

    for (const model of MODELS) $('models').append(new Option(model, model));
    $('delivery').append(new Option('浏览器直连', CONNECTIONS.direct), new Option('由酒馆发送', CONNECTIONS.server));
    window.addEventListener('pagehide', directory.cancel);
    $('key').addEventListener('input', () => renderControls());
    $('model').addEventListener('input', () => renderControls());
    $('delivery').addEventListener('change', () => renderControls());
    mountApiAddress(OFFICIAL_URL, () => renderControls());
    $('connection').addEventListener('submit', event => {
        event.preventDefault();
        if (!connectionChanged()) return;
        const draft = connectionDraft();
        let base;
        try { base = resolveApiBase(draft.baseUrl, draft.connection === CONNECTIONS.server); }
        catch {
            report(FISH_COPY.invalidAddress, true);
            $('address').focus();
            return;
        }
        if (!validModel(base, draft.model)) {
            report(COPY.invalidModel, true);
            $('model').focus();
            return;
        }
        const saved = settings;
        save(draft, { section: 'connection', afterSave() {
            preview.stop();
            if (saved.baseUrl !== draft.baseUrl || saved.connection !== draft.connection) resetDirectory();
        } });
    });
    for (const button of document.querySelectorAll('[data-gender]')) {
        button.addEventListener('click', () => {
            gender = button.dataset.gender;
            for (const option of document.querySelectorAll('[data-gender]')) option.setAttribute('aria-pressed', String(option === button));
            if (online) searchOnline();
            else renderLibrary();
        });
    }
    $('search').addEventListener('submit', event => { event.preventDefault(); searchOnline(); });
    $('query').addEventListener('input', () => { if (!online) renderLibrary(); });
    for (const id of ['language', 'sort']) $(id).addEventListener('change', searchOnline);
    $('recommendations').addEventListener('click', resetDirectory);
    $('browse-voices').addEventListener('click', () => showView('library'));
    $('add-voice').addEventListener('submit', event => {
        event.preventDefault();
        const id = $('voice-id').value;
        const name = $('voice-name').value;
        const value = id.trim();
        if (value) addFavorite({ value, name: name.trim() || value }, () => {
            if ($('voice-id').value === id && $('voice-name').value === name) $('add-voice').reset();
        });
    });
    $('cancel-rename').addEventListener('click', () => $('rename-voice').close());
    $('rename-form').addEventListener('submit', event => {
        event.preventDefault();
        const name = $('rename-name').value.trim();
        if (!name) return;
        const favorites = settings.favorites.map(voice => voice.value === renameId ? { ...voice, name } : voice);
        $('rename-voice').close();
        save({ favorites }, { message: COPY.renamed(name) });
    });
    return {
        refreshControls: renderControls,
        update(next, patch) {
            settings = next;
            renderControls(!patch || Object.hasOwn(patch, 'baseUrl'));
            if (!patch || Object.hasOwn(patch, 'favorites') || Object.hasOwn(patch, 'defaultVoice')) {
                renderFavorites();
                renderLibrary();
            }
        },
    };
}
