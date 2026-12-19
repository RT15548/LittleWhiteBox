const readingModes = ['agent', 'script', 'local', 'legacy'];
export function readingMode(studio) {
    return readingModes.includes(studio?.mode) ? studio.mode : 'agent';
}

// Only a deliberate switch to scripted or legacy playback allows hands-free reading.
export function supportsAutoSpeak(studio) {
    return ['script', 'legacy'].includes(readingMode(studio));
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
    for (const [key, legacy, min, initial] of [['days', 'cacheDays', 1, 7], ['maxEntries', 'cacheMaxEntries', 10, 200], ['maxMB', 'cacheMaxMB', 10, 200]]) {
        const value = cache[key] ?? old?.[legacy];
        cache[key] = Math.max(min, Number.isFinite(value) ? value : initial);
        if (old && Object.hasOwn(old, legacy)) { delete old[legacy]; migrated = true; }
    }
    if (old && Object.hasOwn(old, 'localCacheEnabled')) { delete old.localCacheEnabled; migrated = true; }
    nextConfig.cache = cache;
    const normalized = provider.normalizeSettings(nextConfig[provider.settingsKey] ??= {});
    nextConfig.autoSpeak = nextConfig.autoSpeak !== false;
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
