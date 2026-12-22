import { sha256 } from '../../../../libs/js-sha256.mjs';
import { activeCards } from '../../../draw/shared/character-card-scope.js';
import { languageOf } from './languages.js';

// A short, descriptive community query, never a model identifier or URL.
const hintPattern = /^(\p{Script=Han}{0,9}?)(男|女|童|中性|正太|少女|少年|御姐|青年|大叔|萝莉)(?:声线|声音|音|声)$/u;
const voiceCategories = new Set(['男', '女', '童', '中性']);
export function voiceDescription(value) {
    if (typeof value !== 'string') return '';
    const text = value.trim().normalize('NFKC').replace(/ /g, '');
    const match = text.match(hintPattern);
    if (!match) return '';
    const [, description, category] = match;
    return description + category + (voiceCategories.has(category) ? '声' : '音');
}

export function castScope(context) {
    const id = context?.chatId;
    if (id == null || id === '') return '';
    const group = context.groupId;
    const card = activeCards(context)[0] || context.characterId;
    const identity = group == null || group === '' ? ['card', card] : ['group', String(group)];
    return sha256(JSON.stringify([...identity, String(id)]));
}

export const temporaryId = (scope, name) => 'scene:' + sha256(JSON.stringify([scope, name.trim().normalize('NFKC').toLowerCase()]));

export function sceneRoles(library, scope) {
    if (!scope || !Array.isArray(library.sceneVoices)) return [];
    const roles = library.sceneVoices.find(entry => entry?.scope === scope)?.roles;
    return Array.isArray(roles) ? roles.filter(role => role?.temporary && typeof role.name === 'string' &&
        role.id === temporaryId(scope, role.name) && role.bindings?.fish?.voiceId && voiceDescription(role.voiceHint)) : [];
}

// Retain the chosen voice per chat without the dialogue, card filename or
// directory results. This collection never enters character exports.
export function rememberScene(library, scope, current, name, hint, language, binding) {
    const id = temporaryId(scope, name);
    const slot = { fish: binding };
    const role = current ? { ...current, languageBindings: { ...current.languageBindings, [language]: slot } } : {
        id, name, provider: 'fish', aliases: [], language, bindings: slot, voiceHint: hint, temporary: true,
    };
    const roles = [role, ...sceneRoles(library, scope).filter(c => c.id !== id)].slice(0, 32);
    const older = Array.isArray(library.sceneVoices) ? library.sceneVoices.filter(entry => entry?.scope !== scope) : [];
    return { ...library, sceneVoices: [{ scope, roles }, ...older].slice(0, 12) };
}

export function hintQueries(value) {
    const hint = voiceDescription(value);
    if (!hint) return [];
    const prefix = hint.match(hintPattern)[1];
    return prefix ? [hint, hint.slice(prefix.length)] : [hint];
}

export function candidates(rows, language) {
    const seen = new Set();
    return rows.filter(row => {
        const locales = row.languages?.map(languageOf).filter(Boolean) || [];
        if (language && locales.length && !locales.includes(language)) return false;
        if (!row.voiceId || seen.has(row.voiceId)) return false;
        seen.add(row.voiceId);
        return true;
    });
}
