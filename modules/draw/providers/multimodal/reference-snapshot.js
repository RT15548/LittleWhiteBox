import { activeStyleFiles, getActiveParamsPreset } from './settings-model.js';
import { getCurrentUserHandle } from '../../../../../../../user.js';
import { characterLibraryFromSettings, selectEnabledCharacters } from '../../shared/character-library.js';
import { characterReference, characterReferenceFiles } from '../../shared/character-reference.js';
import { holdNovelReferenceFiles } from '../novelai/character-reference-lifecycle.js';

export function referencesInCast(bindings, cast) {
    const ids = new Set(cast.map(character => character.libraryCharacterId));
    return bindings.filter(binding => ids.has(binding.id));
}

export function captureReferenceSettings(provider, settings, shared, cast) {
    const enabled = selectEnabledCharacters(characterLibraryFromSettings(shared));
    const bindings = [];
    for (const character of enabled) {
        const { providers, ...files } = characterReference(character) ?? {};
        if (!character.id || !providers?.includes(provider)) continue;
        bindings.push({ id: character.id, ...files });
    }
    const characterReferences = cast ? referencesInCast(bindings, cast) : bindings;
    return { ...settings, characterReferences };
}

export function holdReferenceSnapshot(settings) {
    const files = (settings.characterReferences ?? []).flatMap(characterReferenceFiles);
    files.push(...activeStyleFiles(getActiveParamsPreset(settings)));
    if (files.length) return holdNovelReferenceFiles(getCurrentUserHandle(), files);
}

export async function withHeldReferences(settings, run) {
    const release = holdReferenceSnapshot(settings);
    try { return await run(settings); }
    finally { release?.(); }
}
