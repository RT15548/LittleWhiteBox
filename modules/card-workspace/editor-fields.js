import { equalText } from './comparison.js';

export const TEXT_FIELDS = ['description', 'personality', 'scenario', 'mes_example', 'system_prompt', 'post_history_instructions', 'creator_notes'];
export const CARD_FIELDS = ['name', 'tags', 'creator', 'character_version'];

// The native editor posts these controls over its hidden JSON snapshot.
// Use the same projection for rebasing mixed writes and checking publication.
export function editorFields(data) {
    const extensions = data.extensions ?? {};
    const depth = extensions.depth_prompt;
    const fields = {
        world: extensions.world ?? '',
        talkativeness: extensions.talkativeness ?? 0.5,
        depth_prompt_prompt: depth?.prompt ?? '',
        depth_prompt_depth: depth?.depth ?? 4,
        depth_prompt_role: depth?.role ?? 'system',
    };
    for (const key of [...CARD_FIELDS, ...TEXT_FIELDS, 'first_mes']) {
        const value = data[key];
        fields[key === 'name' ? 'ch_name' : key] = Array.isArray(value) ? value.join(', ') : value ?? '';
    }
    return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, String(value)]));
}

function fieldText(key, value) {
    if (key === 'tags') return value.split(',').map(tag => tag.trim()).filter(Boolean).join(', ');
    if (key === 'depth_prompt_depth') return String(Number(value));
    return value;
}

// Use the same rules for the visible editor and a form already waiting to
// be posted. Replace only controls the author left at their saved value.
export function rebaseFields(previous, saved, read, write) {
    const before = editorFields(previous);
    for (const [key, value] of Object.entries(editorFields(saved))) {
        if (value === before[key]) continue;
        const current = read(key);
        if (current != null && equalText(fieldText(key, current), before[key])) write(key, value);
    }
}

export function captureEditor(controls, data) {
    const fields = {};
    for (const key of Object.keys(editorFields(data))) {
        const input = controls[key];
        if (!input) continue;
        fields[key] = fieldText(key, input.value);
    }
    return { fields, greetings: [...(data.alternate_greetings ?? [])] };
}

// ST edits this array in memory (including inserts, moves and deletions)
// until the popup closes. The raw JSON remains the last saved baseline.
export function editedGreetings(card) {
    const live = card.data.alternate_greetings ?? [];
    const saved = card.json_data ? JSON.parse(card.json_data).data?.alternate_greetings ?? [] : [];
    return JSON.stringify(live) === JSON.stringify(saved) ? undefined : live;
}
