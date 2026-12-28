// Model I/O uses a whole-number score; the store and UI keep their existing ratio.
export const ARC_PROGRESS_MAX = 100;

export function parseModelArcProgress(value) {
    let number = value;
    if (typeof value === 'string') {
        // Only accept an explicit score on the model's scale, never a number in prose.
        const match = value.trim().match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(?:[%％分]|\/\s*(\d+))?$/u);
        if (!match || (match[2] && Number(match[2]) !== ARC_PROGRESS_MAX)) return null;
        number = Number(match[1]);
    }
    if (typeof number !== 'number' || !Number.isFinite(number)) return null;
    return Math.trunc(Math.max(0, Math.min(ARC_PROGRESS_MAX, number))) / ARC_PROGRESS_MAX;
}

export function formatModelArcProgress(ratio) {
    // Stored hundredths must survive binary floating-point multiplication (e.g. .29).
    return Math.round(ratio * ARC_PROGRESS_MAX);
}
