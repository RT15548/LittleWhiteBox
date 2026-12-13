import { createIdentifier } from '../../../shared/common/identifier.js';
import { getSharedDrawSettings, updateSharedDrawSettingsPersistent } from './draw-settings.js';
import { characterReference, characterReferenceFiles, REFERENCE_PROVIDERS, setCharacterReference } from './character-reference.js';
import references from './reference-image-contract.cjs';
import contract from '../providers/novelai/character-reference-contract.cjs';
import { CHARACTER_REFERENCE_COPY as COPY, encodeReferenceBytes } from '../providers/novelai/character-reference-files.js';
import { holdNovelReferenceFiles, queueNovelReferenceCleanup, cancelNovelReferenceCleanup } from '../providers/novelai/character-reference-lifecycle.js';

function editFiles(current, provider, { operation, targetFile }, uploaded) {
    const files = characterReferenceFiles(current);
    const index = targetFile === undefined ? 0 : files.indexOf(targetFile);
    if (index < 0) throw new Error(COPY.saveFailed);
    if (operation === 'add') {
        if (files.length + uploaded.length > references.MAX_CHARACTER_IMAGES) throw new Error(COPY.saveFailed);
        files.push(...uploaded);
    } else if (operation === 'promote') {
        const [primary] = files.splice(index, 1);
        files.unshift(primary);
    } else if (uploaded.length) {
        files[index] = uploaded[0];
    } else {
        files.splice(index, 1);
    }
    const [file, ...extraFiles] = files;
    if (!file) return null;
    return { file, providers: current?.providers ?? [provider], ...(extraFiles.length ? { extraFiles } : {}) };
}

async function uploadPhoto(name, bytes, getHeaders) {
    const response = await fetch('/api/files/upload', { method: 'POST', headers: getHeaders(),
        signal: AbortSignal.timeout(10000),
        body: JSON.stringify({ name, data: encodeReferenceBytes(bytes) }) });
    if (!response.ok) throw new Error(COPY.saveFailed);
}

export async function saveCharacterReference(provider, change, owner, getHeaders) {
    const { characterId, bytes, toggle } = change;
    if (!REFERENCE_PROVIDERS.includes(provider)
        || !getSharedDrawSettings().characterTags.some(character => character.id === characterId)) {
        throw new Error(COPY.saveFailed);
    }
    let uploaded = [];
    let release;
    try {
        if (toggle !== undefined) {
            if (!REFERENCE_PROVIDERS.includes(toggle?.provider) || typeof toggle.enabled !== 'boolean') throw new Error(COPY.invalid);
        } else if (change.operation !== 'promote' && bytes !== null) {
            const images = change.operation === 'add' ? change.images : [bytes];
            if (!Array.isArray(images) || !images.length || images.length > references.MAX_CHARACTER_IMAGES
                || !images.every(contract.isCharacterReferencePng)) throw new Error(COPY.invalid);
            uploaded = images.map(() => `lwb-novel-character-ref-${createIdentifier()}.png`);
            release = holdNovelReferenceFiles(owner, uploaded);
            queueNovelReferenceCleanup(owner, uploaded);
            // Publish the entire selection in one settings write after all uploads finish.
            const results = await Promise.allSettled(images.map((image, index) => uploadPhoto(uploaded[index], image, getHeaders)));
            const failed = results.find(result => result.status === 'rejected');
            if (failed) throw failed.reason;
        }
        let saved;
        const ok = await updateSharedDrawSettingsPersistent(settings => {
            const character = settings.characterTags.find(item => item.id === characterId);
            if (!character) return;
            const current = characterReference(character);
            if (toggle) {
                if (!current) return;
                const providers = REFERENCE_PROVIDERS.filter(id =>
                    id === toggle.provider ? toggle.enabled : current.providers.includes(id));
                saved = { ...current, providers };
            } else {
                saved = editFiles(current, provider, change, uploaded);
            }
            setCharacterReference(character, saved);
        }, '', { editNovelReference: true });
        if (!ok || saved === undefined) throw new Error(COPY.saveFailed);
        for (const file of uploaded) cancelNovelReferenceCleanup(owner, file);
        return saved;
    } finally {
        release?.();
    }
}
