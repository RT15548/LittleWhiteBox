import { getTtsProvider } from '../providers/registry.js';
import { observeBackgroundTask } from '../../../shared/common/async-errors.js';
import { mountCommonTtsSettings } from './common-settings.js';
import { mountSettingsPreview } from './preview.js';
import { createSettingsSession, postSettings } from './session.js';

const $ = id => document.getElementById(id);
const close = () => postSettings('close');
$('close-settings').addEventListener('click', close);
window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) close();
});

const provider = getTtsProvider(new URLSearchParams(window.location.search).get('provider'));
if (!provider?.settings.load) throw new Error('Unavailable TTS settings provider');
const [backend, page] = await Promise.all([provider.load(), provider.settings.load()]);
const { settingsKey } = backend;
$('provider-name').textContent = provider.label;
document.title = `${provider.label} · 语音设置`;
const nav = document.querySelector('.views');
const tabs = [...nav.querySelectorAll('[data-view]')];
const root = view => $(`view-${view}`);
const markup = new DOMParser().parseFromString(page.markup, 'text/html');
for (const view of ['connection', 'library', 'favorites']) root(view).append(markup.getElementById(view).content.cloneNode(true));

function showView(view) {
    for (const button of tabs) {
        const active = button.dataset.view === view;
        button.setAttribute('aria-pressed', String(active));
        root(button.dataset.view).hidden = !active;
    }
    $('preview-sample').hidden = view !== 'library' && view !== 'favorites';
    document.scrollingElement.scrollTop = 0;
}
for (const button of tabs) button.addEventListener('click', () => showView(button.dataset.view));

function report(message = '', failed = false) {
    $('provider-status').textContent = message;
    $('provider-status').dataset.error = String(failed);
}
const preview = mountSettingsPreview({ input: $('preview-text'), status: $('preview-status'), stopButton: $('stop-preview') });
const session = createSettingsSession((config, patch) => {
    if (!patch || patch[settingsKey]) ownPage.update(config[settingsKey], patch?.[settingsKey]);
    if (!patch) {
        showCommonSettings(config);
        showView('library');
        nav.hidden = false;
    }
});
const showCommonSettings = mountCommonTtsSettings({
    reading: root('reading'), cache: root('cache'), guide: root('guide'),
    guidePart: name => markup.getElementById(`guide-${name}`)?.content.cloneNode(true),
    save: session.save, readSpeed: config => backend.playbackPreferences(config).speed, speedPatch: backend.speedPatch,
});

let pendingSection = null;
async function saveProvider(changes, { message = '已保存', afterSave, section = 'voices' } = {}) {
    if (pendingSection) return;
    pendingSection = section;
    report();
    ownPage.refreshControls();
    try {
        await session.save({ [settingsKey]: changes });
        afterSave?.();
        report(message);
    } catch (error) {
        report(error.message, true);
    } finally {
        pendingSection = null;
        ownPage.refreshControls();
    }
}
const ownPage = page.mount({ showView, report, preview, pending: () => pendingSection, save: (changes, options) => {
    observeBackgroundTask(saveProvider(changes, options), { source: import.meta.url, operation: 'saveProvider' });
} });
session.ready();
