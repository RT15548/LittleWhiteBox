import { getContext } from '../../../../../../extensions.js';
import { activeCards } from './character-card-scope.js';
import { characterLibraryFromSettings, selectEnabledCharacters } from './character-library.js';

// Keep UI, persistence and imports on the complete library. Only the
// generation snapshot is scoped; the browser owns the current chat context.
export function currentCharacterLibrary(settings, avatars = settings?.generationAvatars) {
    const scoped = settings?.characterTags?.some(c => c?.cardAvatar);
    return characterLibraryFromSettings(settings, avatars ?? (scoped ? activeCards(getContext()) : undefined));
}

export function currentCharacterSettings(settings) {
    if (!settings?.characterTags?.some(c => c?.cardAvatar)) return settings;
    return { ...settings, characterTags: selectEnabledCharacters(currentCharacterLibrary(settings)) };
}
