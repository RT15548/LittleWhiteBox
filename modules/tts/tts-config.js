import { DEFAULT_MODEL } from './providers/fish/config.js';

const readingModes = ['agent', 'script', 'local', 'legacy'];
export function readingMode(studio) {
    return readingModes.includes(studio?.mode) ? studio.mode : 'agent';
}

// Each method owns its consent. In particular, a local reader must never
// authorise sending the next reply to the scene Agent.
export function replyAction(studio) {
    const mode = readingMode(studio);
    const action = studio?.onReply?.[mode];
    if (action === 'play' || (action === 'prepare' && mode !== 'legacy')) return action;
    return 'manual';
}

export function withReplyAction(studio, action, mode = readingMode(studio)) {
    return { ...studio, onReply: { ...studio.onReply, [mode]: action } };
}

// Import boundary for the original TTS file. Audio entries and keys stay untouched.
export function readTtsConfig(stored, provider) {
    const nextConfig = structuredClone(stored);
    const old = nextConfig.volc;
    const cache = nextConfig.cache ?? {};
    let migrated = false;
    // Apply the new default once, then respect explicit choices across restarts and providers.
    const studio = nextConfig.studio;
    if (studio?.modeVersion !== 1 || studio.mode !== readingMode(studio)) {
        const upgrading = !studio && Object.keys(stored).length > 0;
        nextConfig.studio = { ...studio, mode: upgrading ? 'legacy' : readingMode(studio), modeVersion: 1 };
        migrated = true;
    }
    // Do not turn on the host's disabled TTS module, change character bindings,
    // or replace a later manual selection on the next settings load.
    if (!nextConfig.studio.fishDefaultsApplied) {
        const native = provider.settingsKey === 'volc' ? 'doubao' : provider.settingsKey;
        const legacy = nextConfig.studio.mode === 'legacy';
        nextConfig.studio = { provider: legacy ? native : 'fish', fishAuto: false, ...nextConfig.studio, fishDefaultsApplied: true };
        nextConfig.fish = { model: DEFAULT_MODEL, ...nextConfig.fish };
        nextConfig.showFloatingButton ??= !legacy;
        migrated = true;
    }
    for (const [key, legacy, min, initial] of [['days', 'cacheDays', 1, 7], ['maxEntries', 'cacheMaxEntries', 10, 200], ['maxMB', 'cacheMaxMB', 10, 200]]) {
        const value = cache[key] ?? old?.[legacy];
        cache[key] = Math.max(min, Number.isFinite(value) ? value : initial);
        if (old && Object.hasOwn(old, legacy)) { delete old[legacy]; migrated = true; }
    }
    if (old && Object.hasOwn(old, 'localCacheEnabled')) { delete old.localCacheEnabled; migrated = true; }
    nextConfig.cache = cache;
    const normalized = provider.normalizeSettings(nextConfig[provider.settingsKey] ??= {});
    // Original autoSpeak belongs to the original reader. The experimental
    // autoAfterReply bit was shared across methods and has no consent scope.
    if (!nextConfig.studio.onReply) {
        const mode = nextConfig.studio.mode;
        const resume = mode === 'legacy' ? nextConfig.autoSpeak !== false : mode === 'script' && nextConfig.autoSpeak === true;
        nextConfig.studio = withReplyAction(nextConfig.studio, resume ? 'play' : 'manual');
        delete nextConfig.autoSpeak;
        delete nextConfig.studio.autoAfterReply;
        migrated = true;
    }
    // Retire fields that the chat text extractor never reads; preserve the active range rules.
    for (const key of ['skipTags', 'skipCodeBlocks']) {
        if (!Object.hasOwn(nextConfig, key)) continue;
        delete nextConfig[key];
        migrated = true;
    }
    nextConfig.skipRanges = Array.isArray(nextConfig.skipRanges) ? nextConfig.skipRanges : [];
    nextConfig.readRanges = Array.isArray(nextConfig.readRanges) ? nextConfig.readRanges : [];
    nextConfig.readRangesEnabled = nextConfig.readRangesEnabled === true;
    nextConfig.showFloorButton = nextConfig.showFloorButton !== false;
    nextConfig.showFloatingButton = nextConfig.showFloatingButton === true;

    return { config: nextConfig, migrated: migrated || normalized };
}

export function mergeTtsConfig(current, patch, settingsKey) {
    const next = { ...current, ...patch };
    // The original settings frame submits all checkboxes even when just
    // changing speed. An unchecked box must not discard a prepare-only choice.
    if (Object.hasOwn(patch, 'autoSpeak')) {
        if (patch.autoSpeak !== (replyAction(next.studio) === 'play')) {
            next.studio = withReplyAction(next.studio, patch.autoSpeak ? 'play' : 'manual');
        }
        delete next.autoSpeak;
    }
    if (patch[settingsKey]) next[settingsKey] = { ...current[settingsKey], ...patch[settingsKey] };
    if (patch.cache) next.cache = { ...current.cache, ...patch.cache };
    return next;
}

const commonSettings = ['autoSpeak', 'readRanges', 'skipRanges', 'readRangesEnabled', 'showFloorButton', 'showFloatingButton', 'cache'];

// The settings frame can read and patch only its own backend and the shared controls.
export function settingsView(config, settingsKey) {
    const view = Object.fromEntries([...commonSettings, settingsKey].filter(key => Object.hasOwn(config, key)).map(key => [key, config[key]]));
    if (config.studio) view.autoSpeak = replyAction(config.studio) === 'play';
    return view;
}
