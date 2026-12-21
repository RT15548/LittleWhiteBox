// The legacy setting used a percentage offset (-50..100), while the UI and
// current configuration use a multiplier (0.5..2). Convert before assigning
// a range input: browsers clamp a legacy zero to the minimum of 0.5.
export function normalizeSpeed(raw) {
    const value = typeof raw === 'string' && raw.trim() ? Number(raw) : raw;
    if (!Number.isFinite(value)) return 1;
    if (value >= 0.5 && value <= 2) return value;
    if (Number.isInteger(value) && value >= -50 && value <= 100) return (100 + value) / 100;
    return 1;
}

// The legacy slider previews the desired synthesis speed on the current
// audio only. A persistent player rate would multiply the speed a second
// time when the next already-speed-adjusted recording starts.
export function setLiveSpeed(player, rate) {
    const audio = player.currentAudio;
    if (!audio) return;
    const recorded = normalizeSpeed(player.currentItem?.synthesisRate);
    audio.playbackRate = normalizeSpeed(rate) / recorded;
}
