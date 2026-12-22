import { asBinding, clean, engines, key, languageOf } from './catalog.js';
import { defaultLanguage, localizedNames, rankedName, referenceOf } from './languages.js';
import { createIdentifier } from '../../../../shared/common/identifier.js';
import { activeCards, inCardScope } from '../../../draw/shared/character-card-scope.js';
import { localAvatar } from './avatar-source.js';
import { castScope, sceneRoles, temporaryId } from './hints.js';

const list = value => Array.isArray(value) ? value : [];
const sameName = (a, b) => key(a) === key(b);
export const currentConfig = ctx => ctx.getConfig?.() || ctx.config;
export const readLibrary = config => {
    const value = config?.studio?.voices || {};
    return {
        ...value, characters: list(value.characters), groups: list(value.groups), cache: list(value.cache),
        defaults: value.defaults || {}, autoLearn: value.autoLearn !== false, autoSearch: value.autoSearch !== false,
    };
};

// Network lookups can finish concurrently. Serialize only the read-modify-write
// step and re-read the host's successful configuration after every save.
let writing = Promise.resolve();
export function updateLibrary(ctx, change) {
    const job = writing.then(async () => {
        ctx.signal?.throwIfAborted();
        const config = currentConfig(ctx);
        const previous = readLibrary(config);
        const next = change(previous, config);
        if (next && next !== previous) {
            if (await ctx.save(next) === false) throw new Error('角色音色保存失败。');
        }
        return next;
    });
    writing = job.catch(() => undefined);
    return job;
}

export function roleId(character) {
    return clean(character.id) || 'legacy:' + JSON.stringify([key(character.group), key(character.name), character.cardAvatar || '']);
}

export function availableRoles(library, context) {
    const off = new Set(library.groups.filter(group => group.enabled === false).map(group => group.name));
    const active = inCardScope(library.characters.filter(c => c.enabled !== false && !off.has(c.group)), activeCards(context));
    if (!library.sceneVoices?.length) return active;
    const local = sceneRoles(library, castScope(context)).filter(role => !library.characters.some(c => matches(c, role.name) ||
        Object.values(c.namesByLanguage || {}).some(name => sameName(role.name, name))));
    return local.length ? [...active, ...local] : active;
}

// Saved #N search results must not resurrect a role that has been disabled
// or moved to another card. A voice shared by an active role is still legal.
export function availableCache(library, context) {
    if (!library.cache.length) return [];
    const active = new Set(availableRoles(library, context));
    const hidden = new Set(), visible = new Set();
    for (const role of library.characters) {
        for (const slot of [role.bindings, ...Object.values(role.languageBindings || {})]) {
            if (slot?.fish?.voiceId) (active.has(role) ? visible : hidden).add(slot.fish.voiceId);
        }
    }
    return library.cache.filter(v => visible.has(v.voiceId) || !hidden.has(v.voiceId));
}

// The original bindings remain the default, so existing files and provider
// preferences work without a destructive migration or two copies of each ID.
export function characterLanguages(character, provider = character.provider) {
    const first = defaultLanguage(character);
    return [first, ...Object.keys(character.languageBindings || {}).filter(language =>
        language !== first && character.languageBindings[language]?.[provider]?.voiceId)].filter(Boolean);
}

export function bindingFor(character, provider, language) {
    if (!character) return;
    const target = languageOf(language);
    const primary = defaultLanguage(character);
    if (!target || target === primary) return character.bindings?.[provider];
    const extra = character.languageBindings?.[target]?.[provider];
    if (extra) return extra;
    if (primary) return;
    const fallback = character.bindings?.[provider];
    // Legacy roles without a declared language may be used across languages.
    if (!fallback?.language || languageOf(fallback.language) === target) return fallback;
}

export function getCharacters(config, context) {
    const library = readLibrary(config);
    return availableRoles(library, context).map(c => ({
        id: roleId(c), group: clean(c.group),
        name: c.name, aliases: [...list(c.aliases)], provider: c.provider, language: defaultLanguage(c), locked: !!c.locked,
        languages: characterLanguages(c), ignoreTranslation: c.ignoreTranslation === true,
        namesByLanguage: localizedNames(c.namesByLanguage), autoName: c.autoName === true,
        ...(c.temporary && { temporary: true, voiceHint: c.voiceHint }),
    }));
}

// Only fill blanks on a still-active, opted-in role. Re-read the library
// after pending edits and never round-trip voice bindings through the Agent.
export function learnNames(ctx, entries) {
    if (!Array.isArray(entries) || !entries.length) return;
    return updateLibrary(ctx, library => {
        const pending = new Map();
        for (const entry of entries) {
            if (!entry?.roleId || !entry.sourceName) continue;
            const previous = pending.get(entry.roleId);
            if (previous && previous.sourceName !== entry.sourceName) continue;
            pending.set(entry.roleId, { sourceName: entry.sourceName,
                names: { ...localizedNames(entry.namesByLanguage), ...previous?.names } });
        }
        const active = new Set(availableRoles(library, ctx.getContext?.()));
        let changed = false;
        const characters = library.characters.map(role => {
            if (role.autoName !== true || !active.has(role)) return role;
            const entry = pending.get(roleId(role));
            if (!entry || entry.sourceName !== role.name) return role;
            const current = localizedNames(role.namesByLanguage);
            if (!Object.keys(entry.names).some(language => !current[language])) return role;
            changed = true;
            return { ...role, namesByLanguage: { ...entry.names, ...current } };
        });
        return changed ? { ...library, characters } : library;
    });
}

export function matches(c, name) {
    return sameName(c.name, name) || list(c.aliases).some(a => sameName(a, name));
}

export function matchCharacter(library, name, language, id, context) {
    const roles = availableRoles(library, context);
    // A user can create a permanent binding after the last script was
    // extracted. Old local IDs yield to that binding in the same chat.
    const local = name && id?.startsWith?.('scene:') && id === temporaryId(castScope(context), name);
    if (id && !local) {
        const selected = roles.filter(c => roleId(c) === id);
        if (selected.length !== 1) throw new Error('台词绑定的角色已停用、删除或不属于当前角色卡，请重新选择音色。');
        return selected[0];
    }
    if (!name) return;
    const options = roles.filter(c => matches(c, name));
    const exact = options.filter(c => sameName(c.name, name));
    const candidates = exact.length ? exact : options;
    const spoken = language && candidates.filter(c => characterLanguages(c).includes(languageOf(language)));
    const available = spoken?.length ? spoken : candidates;
    if (available.length > 1) throw new Error(`“${name}”对应多个角色，请检查已启用的分组或使用独有别名。`);
    return available[0];
}

function cleanBindings(raw, language) {
    const bindings = {};
    for (const { id: provider } of engines) {
        const binding = asBinding(provider, raw?.[provider]);
        if (!binding) continue;
        if (provider === 'fish' && language) {
            // A manual ID may intentionally have a foreign accent. Never cache
            // it against the popularity order of a different language.
            const origin = referenceOf(binding.ref, false)?.language || binding.language;
            if (origin && origin !== language) delete binding.ref;
            binding.language = language;
        }
        bindings[provider] = binding;
    }
    return bindings;
}

function toCharacter(raw, id) {
    const name = clean(raw?.name);
    if (!name) throw new Error('请填写角色名称。');
    const aliases = [...new Set(list(raw.aliases).map(clean).filter(a => a && !sameName(a, name)))];
    const language = languageOf(raw.language);
    const bindings = cleanBindings(raw.bindings, language);
    const languageBindings = {};
    for (const [code, voices] of Object.entries(raw.languageBindings || {})) {
        const target = languageOf(code);
        if (!target || target === language) continue;
        const extra = cleanBindings(voices, target);
        if (Object.keys(extra).length) languageBindings[target] = extra;
    }
    const provider = raw.provider;
    const avatar = localAvatar(raw.avatar);
    if (!bindings[provider] || !Object.hasOwn(bindings, provider)) throw new Error(`请为“${name}”选择当前引擎的音色。`);
    return {
        id: id || createIdentifier(), name, aliases, group: clean(raw.group), provider, bindings,
        ...(avatar && { avatar }), ...(clean(raw.cardAvatar) && { cardAvatar: clean(raw.cardAvatar) }),
        language, languageBindings, ignoreTranslation: raw.ignoreTranslation === true,
        namesByLanguage: localizedNames(raw.namesByLanguage, true), autoName: raw.autoName === true,
        locked: raw.locked === true, enabled: raw.enabled !== false,
        learned: raw.learned === true,
    };
}

export function withCharacter(library, raw, original) {
    const target = toCharacter(raw, original && roleId(original));
    const index = original ? library.characters.findIndex(c => roleId(c) === roleId(original)) : -1;
    if (original && (index < 0 || JSON.stringify(library.characters[index]) !== JSON.stringify(original))) {
        throw new Error('角色已在其他位置修改或删除，请重新打开后编辑。');
    }
    if (library.characters.some(c => roleId(c) !== target.id && sameName(c.group, target.group) &&
        (c.cardAvatar || '') === (target.cardAvatar || '') &&
        [target.name, ...target.aliases].some(name => matches(c, name)))) {
        throw new Error('本组已有同名角色或别名。');
    }
    const characters = [...library.characters];
    if (index < 0) characters.unshift(target);
    else characters[index] = target;
    const groups = [...library.groups];
    if (target.group && !groups.some(g => g.name === target.group)) groups.push({ name: target.group, enabled: true });
    let next = { ...library, groups, characters };
    for (const { fish } of [...Object.values(target.languageBindings), target.bindings]) {
        if (fish?.ref) next = remember(next, fish);
    }
    return next;
}

export function rankKey(binding) {
    const ref = referenceOf(binding?.ref, false);
    return ref ? key(rankedName(ref.query, ref.rank, ref.language || binding.language)) : '';
}

export function remember(library, binding, automaticFor = '') {
    const value = asBinding('fish', binding);
    const id = rankKey(value);
    if (!id) return library;
    if (automaticFor) value.automaticFor = automaticFor;
    const cache = library.cache.filter(v => rankKey(v) !== id);
    return { ...library, cache: [value, ...cache].slice(0, 500) };
}

export function withDefault(library, provider, binding) {
    const defaults = { ...library.defaults };
    if (binding) defaults[provider] = asBinding(provider, binding);
    else delete defaults[provider];
    const next = { ...library, defaults };
    return provider === 'fish' && binding?.ref ? remember(next, binding) : next;
}

// Only copy character data, never provider credentials, cache or network config.
export function exportLibrary(library) {
    return {
        format: 'lwb-tts-voices', version: 1,
        groups: library.groups.map(({ name, enabled }) => ({ name, enabled })),
        characters: library.characters.map(c => toCharacter(c, c.id)),
    };
}

export function importLibrary(library, data) {
    if (data?.format !== 'lwb-tts-voices' || data.version !== 1 || !Array.isArray(data.characters)) {
        throw new Error('请选择从角色音色管理导出的 JSON 文件。');
    }
    const groups = [...library.groups];
    for (const item of list(data.groups)) {
        const name = clean(item?.name);
        if (name && !groups.some(g => g.name === name)) groups.push({ name, enabled: item.enabled !== false });
    }
    let next = { ...library, groups };
    let skipped = 0;
    for (const raw of [...data.characters].reverse()) {
        const incoming = toCharacter(raw);
        const previous = next.characters.find(c => sameName(c.name, incoming.name) && sameName(c.group, incoming.group) &&
            (c.cardAvatar || '') === (incoming.cardAvatar || ''));
        if (previous?.locked) { skipped++; continue; }
        if (previous) {
            incoming.namesByLanguage = { ...incoming.namesByLanguage, ...localizedNames(previous.namesByLanguage) };
            if (!Object.hasOwn(raw, 'autoName')) incoming.autoName = previous.autoName === true;
        }
        next = withCharacter(next, incoming, previous);
    }
    return { library: next, skipped };
}
