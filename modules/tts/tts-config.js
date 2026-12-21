import { DEFAULT_MODEL } from './providers/fish/config.js';

const readingModes = ['agent', 'script', 'local', 'legacy'];
export function readingMode(studio) {
    return readingModes.includes(studio?.mode) ? studio.mode : 'agent';
}

// The old global default was true even in modes with no automatic extraction.
// Never let an upgrade start sending replies to an Agent without a click.
export function supportsAutoSpeak(studio) {
    return studio?.autoAfterReply === true || ['script', 'legacy'].includes(readingMode(studio));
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
        nextConfig.studio = { ...studio, mode: 'agent', modeVersion: 1 };
        migrated = true;
    }
    // Do not turn on the host's disabled TTS module, change character bindings,
    // or replace a later manual selection on the next settings load.
    if (!nextConfig.studio.fishDefaultsApplied) {
        nextConfig.studio = { ...nextConfig.studio, provider: 'fish', fishAuto: false, fishDefaultsApplied: true };
        // Remove the old preset default so the Agent editor and runtime use
        // their common 20k default. Leave shared presets and other limits alone.
        const presets = nextConfig.studio.agent?.apiPresets;
        if (Array.isArray(presets)) for (const preset of presets) {
            if (preset?.provider !== 'shared' && preset?.maxTokens === 4096) delete preset.maxTokens;
        }
        nextConfig.fish = { ...nextConfig.fish, model: DEFAULT_MODEL };
        nextConfig.showFloatingButton ??= true;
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
    nextConfig.autoSpeak = supportsAutoSpeak(nextConfig.studio) && nextConfig.autoSpeak !== false;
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
    if (patch[settingsKey]) next[settingsKey] = { ...current[settingsKey], ...patch[settingsKey] };
    if (patch.cache) next.cache = { ...current.cache, ...patch.cache };
    return next;
}

const commonSettings = ['autoSpeak', 'readRanges', 'skipRanges', 'readRangesEnabled', 'showFloorButton', 'showFloatingButton', 'cache'];

// The settings frame can read and patch only its own backend and the shared controls.
export function settingsView(config, settingsKey) {
    return Object.fromEntries([...commonSettings, settingsKey].filter(key => Object.hasOwn(config, key)).map(key => [key, config[key]]));
}
