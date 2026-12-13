import contract from '../providers/novelai/character-reference-contract.cjs';
import references from './reference-image-contract.cjs';

export const REFERENCE_PROVIDERS = ['openai', 'gemini', 'novelai'];

// Only the legacy file field grants implicit NovelAI use. An explicit empty
// selection keeps the file without authorizing any provider.
export function characterReference(character) {
    const ref = character?.characterReference;
    if (ref === undefined) {
        const file = character?.novelReferenceFile;
        return contract.isCharacterReferenceFile(file) ? { file, providers: ['novelai'] } : null;
    }
    if (!ref || !references.isCharacterReferenceSet(ref)) return null;
    const providers = REFERENCE_PROVIDERS.filter(id => Array.isArray(ref.providers) && ref.providers.includes(id));
    return { file: ref.file, providers, ...(ref.extraFiles?.length ? { extraFiles: [...ref.extraFiles] } : {}) };
}

// The first file is also the single portrait used by NovelAI and older clients.
export function characterReferenceFiles(ref) {
    return ref ? [ref.file, ...(ref.extraFiles ?? [])] : [];
}

export function setCharacterReference(character, ref) {
    delete character.characterReference;
    delete character.novelReferenceFile;
    if (!ref) return;
    character.characterReference = ref;
    // Older clients send any file present here, with a per-image charge.
    if (ref.providers.includes('novelai')) character.novelReferenceFile = ref.file;
}

export function referenceForProvider(character, provider) {
    const ref = characterReference(character);
    return ref?.providers.includes(provider) ? ref.file : undefined;
}
