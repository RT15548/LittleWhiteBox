import { digest, lyric, speechSource } from './script.js';
import { readingMode } from '../tts-config.js';

// slot identifies a family of recordings. Array position is only reading
// order: inserting a missing line must never reassign an existing voice.
export function identify(row, draftId, ordinal) {
    const type = row.type || (row.narration ? '旁白' : row.thought ? '心理' : row.parts ? '合音' : '话语');
    const lineId = row.lineId || digest([draftId, row.start, row.end, ordinal]);
    return { ...row, type, lineId, slot: row.slot ?? ordinal };
}

const legacyLineKey = row => digest({ ...row, edited: undefined, fishReason: undefined, lineId: undefined, slot: undefined });
export const lineKey = row => legacyLineKey({ ...row, sounds: undefined, ambience: undefined, directionSource: undefined });

export function matchesLine(row, take) {
    return !!take?.blob?.size && matchesMetadata(row, take);
}

export function matchesMetadata(row, take) {
    if (!row || row.invalid) return false;
    if (row.rowKey) return row.rowKey === take.rowKey;
    if (take.rowKey) return take.rowKey === lineKey(row) || take.rowKey === legacyLineKey(row) ||
        (!take.lineId && take.rowKey === lineKey({ ...row, type: undefined }));
    return !row.edited && speechSource(take.text) === lyric(row.text) &&
        (!row.voice || (row.voice.voiceId === take.voiceId && row.voice.provider === take.provider));
}

export function selection(studio) {
    const mode = readingMode(studio);
    return {
        narration: (mode === 'agent' || mode === 'local') && !!studio?.includeNarration,
        thought: mode === 'agent' && !!studio?.agent?.includeThoughts,
    };
}

export const selectionKey = studio => JSON.stringify(selection(studio));
export const missingLabel = missing => missing.map(key => key === 'thought' ? '心理描写' : '旁白').join('和');

export function visibleRows(rows, studio) {
    const { narration, thought } = selection(studio);
    return rows.filter(row => (!row.narration || narration) && (!row.thought || thought));
}

export function missingParts(studio, coverage) {
    const requested = selection(studio);
    return Object.keys(requested).filter(key => requested[key] && !coverage[key]);
}

export function supplementRows(rows, extra, missing, draftId) {
    const added = extra.filter(row => !row.invalid && missing.some(key => row[key]) &&
        !rows.some(old => old.start < row.end && row.start < old.end));
    const first = Math.max(-1, ...rows.map(row => row.slot)) + 1;
    return rows.concat(added.map((row, i) => identify(row, draftId, first + i)))
        .sort((a, b) => a.start - b.start);
}

// Minimal export information survives draft eviction, including gaps and
// hidden narration. No message text, model instructions or audio here.
export function recordingOrder(rows) {
    return rows.map(row => ({
        slot: row.slot, type: row.type, rowKey: lineKey(row), invalid: !!row.invalid,
        textKey: digest(lyric(row.text ?? '')),
        narration: !!row.narration, thought: !!row.thought,
    }));
}

export function orderedTakes(rows, takes) {
    const bySlot = new Map(takes.filter(Boolean).map(take => [take.index, take]));
    return rows.map((row, index) => {
        const take = bySlot.get(row.slot);
        if (!matchesLine(row, take)) throw new Error('第 ' + (index + 1) + ' 句还没有可用录音，请先补齐台词');
        return { ...take, index, total: rows.length };
    });
}
