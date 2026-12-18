import { asBinding, clean, engines, key, languageOf } from './catalog.js';
import { createIdentifier } from '../../../../shared/common/identifier.js';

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

export function active(library, character) {
    return character.enabled !== false && !library.groups.some(group => group.name === character.group && !group.enabled);
}

export function getCharacters(config) {
    const library = readLibrary(config);
    return library.characters.filter(c => active(library, c)).map(c => ({
        name: c.name, aliases: [...list(c.aliases)], provider: c.provider, language: c.language || '', locked: !!c.locked,
    }));
}

export function matches(c, name) {
    return sameName(c.name, name) || list(c.aliases).some(a => sameName(a, name));
}

export function matchCharacter(library, name, language) {
    if (!name) return;
    const options = library.characters.filter(c => active(library, c) && matches(c, name));
    const exact = options.filter(c => sameName(c.name, name));
    const candidates = exact.length ? exact : options;
    const spoken = language && candidates.filter(c => c.language === language);
    const available = spoken?.length ? spoken : candidates;
    if (available.length > 1) throw new Error(`“${name}”对应多个角色，请检查已启用的分组或使用独有别名。`);
    return available[0];
}

function toCharacter(raw, id) {
    const name = clean(raw?.name);
    if (!name) throw new Error('请填写角色名称。');
    const aliases = [...new Set(list(raw.aliases).map(clean).filter(a => a && !sameName(a, name)))];
    const bindings = {};
    for (const { id: provider } of engines) {
        const binding = asBinding(provider, raw.bindings?.[provider]);
        if (binding) bindings[provider] = binding;
    }
    const provider = raw.provider;
    if (!bindings[provider] || !Object.hasOwn(bindings, provider)) throw new Error(`请为“${name}”选择当前引擎的音色。`);
    return {
        id: id || createIdentifier(), name, aliases, group: clean(raw.group), provider, bindings,
        language: languageOf(raw.language), locked: raw.locked === true, enabled: raw.enabled !== false,
        learned: raw.learned === true,
    };
}

export function withCharacter(library, raw, original) {
    const target = toCharacter(raw, original?.id);
    const index = original ? library.characters.findIndex(c => c.id === original.id) : -1;
    if (original && (index < 0 || JSON.stringify(library.characters[index]) !== JSON.stringify(original))) {
        throw new Error('角色已在其他位置修改或删除，请重新打开后编辑。');
    }
    if (library.characters.some(c => c.id !== target.id && sameName(c.group, target.group) &&
        [target.name, ...target.aliases].some(name => matches(c, name)))) {
        throw new Error('本组已有同名角色或别名。');
    }
    const characters = [...library.characters];
    if (index < 0) characters.unshift(target);
    else characters[index] = target;
    const groups = [...library.groups];
    if (target.group && !groups.some(g => g.name === target.group)) groups.push({ name: target.group, enabled: true });
    const fish = target.bindings.fish;
    const next = { ...library, groups, characters };
    return fish?.ref ? remember(next, fish) : next;
}

export function remember(library, binding, automaticFor = '') {
    const value = asBinding('fish', binding);
    if (!value?.ref) return library;
    if (automaticFor) value.automaticFor = automaticFor;
    const cache = library.cache.filter(v => !sameName(v.ref, value.ref) || languageOf(v.language) !== languageOf(value.language));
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
        const previous = next.characters.find(c => sameName(c.name, incoming.name) && sameName(c.group, incoming.group));
        if (previous?.locked) { skipped++; continue; }
        next = withCharacter(next, incoming, previous);
    }
    return { library: next, skipped };
}
