import { ITEM_KINDS, parseItemDocument } from './item-document.js';
import { COPY } from './copy.js';
import { sha256 } from '../../libs/js-sha256.mjs';

export class CardSaveConflict extends Error {
    constructor(file) {
        const missing = file.originalContent == null;
        super(missing ? COPY.missingOriginal : COPY.conflict);
        this.reason = missing ? 'missing_original' : 'saved_changed';
    }
}

const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;

export const equalJson = (left, right) => JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
export const jsonFingerprint = value => sha256(JSON.stringify(canonical(value)));

export function equalText(left, right, settings = false) {
    if (left == null || right == null) return left === right;
    if (ITEM_KINDS[settings]) {
        const normalize = content => {
            const value = parseItemDocument(settings, content);
            return { ...value, body: value.body.replace(/\r\n/g, '\n') };
        };
        return equalJson(normalize(left), normalize(right));
    }
    return settings ? equalJson(JSON.parse(left), JSON.parse(right)) : left.replace(/\r\n/g, '\n') === right.replace(/\r\n/g, '\n');
}

export function assertUnchanged(file, actual, settings = false, originalForComparison = file.originalContent) {
    if (ITEM_KINDS[settings] && actual !== null && file.originalContent == null) throw new CardSaveConflict(file);
    if (equalText(actual, file.content, settings)) return false;
    if (actual === null) return true;
    if (!equalText(actual, originalForComparison, settings)) throw new CardSaveConflict(file);
    return true;
}
