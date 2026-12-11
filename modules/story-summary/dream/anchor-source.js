import { sha256 } from '../../../libs/js-sha256.mjs';

export function captureDreamAnchorSource({ atom }) {
    const text = String(atom?.semantic || '').trim();
    return atom?.atomId && text ? { id: atom.atomId, digest: sha256(text) } : null;
}

export function readDreamAnchorSource(atom, source) {
    const current = captureDreamAnchorSource({ atom });
    return current?.digest === source.digest ? { anchor: true, text: atom.semantic.trim() }
        : { anchor: true, status: atom ? 'changed' : 'removed' };
}
