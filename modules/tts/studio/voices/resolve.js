import {
    asBinding, clean, defaultVoice, findCommunity, key, languageOf, localCatalog, matchCommunity, referenceOf, savedVoices,
} from './catalog.js';
import { VOICE_DATA } from '../../providers/doubao/catalog.js';
import { availableCache, availableRoles, bindingFor, currentConfig, matchCharacter, matches, rankKey, readLibrary, remember, updateLibrary, withCharacter } from './library.js';
import { defaultLanguage, rankedName } from './languages.js';
import { candidates, castScope, hintQueries, rememberScene, voiceDescription } from './hints.js';

// Scope coalescing to a single playback lifetime. A cancellation in one chat
// must never cancel an unrelated chat that is looking up the same character.
const searches = new WeakMap();
const fishId = /^[a-f0-9]{32}$/i;
function request(ctx, query, language, rank) {
    const config = currentConfig(ctx);
    const scope = ctx.signal || config;
    if (!searches.has(scope)) searches.set(scope, new Map());
    const inFlight = searches.get(scope);
    const id = JSON.stringify([key(query), language, Math.ceil(rank / 50)]);
    if (!inFlight.has(id)) {
        const job = findCommunity(query, language, config.fish, ctx.signal, rank).finally(() => inFlight.delete(id));
        inFlight.set(id, job);
    }
    return inFlight.get(id);
}

function result(provider, binding, speaker, language) {
    if (provider === 'gemini' && !binding.voiceId) throw new Error('请先选择 Gemini 默认音色。');
    const { voiceId, resourceId, voiceSource } = binding;
    return { provider, voiceId, speaker, language, ...(resourceId && { resourceId }), ...(voiceSource && { voiceSource }) };
}

function remembered(cache, query, rank, language) {
    const expected = key(rankedName(query, rank, language));
    return cache.find(v => rankKey(v) === expected);
}

async function resolveHint(ctx, speaker, language, hint, fallback) {
    const scope = castScope(ctx.getContext?.());
    const queries = hintQueries(hint);
    let selected, changed, rows = [];
    function choose(library) {
        const context = ctx.getContext?.();
        if (castScope(context) !== scope) throw new DOMException('聊天已切换', 'AbortError');
        const now = matchCharacter(library, speaker, language, ctx.roleId, context);
        if ((now && !now.temporary) || (!now && library.characters.some(c => matches(c, speaker)))) {
            changed = true;
            return library;
        }
        selected = bindingFor(now, 'fish', language);
        if (selected || !library.autoSearch) return library;
        // The library is re-read inside the save queue. Even if two members
        // of a chorus shared one search, the second sees the first choice.
        const taken = new Set(availableRoles(library, context).flatMap(c =>
            [c.bindings, ...Object.values(c.languageBindings || {})].map(slot => slot?.fish?.voiceId)));
        const unused = rows.filter(row => !taken.has(row.voiceId));
        if (!unused.length && queries.length) return library;
        const pool = unused.length ? unused : rows;
        const row = matchCommunity(pool, hint, language) || pool[0];
        selected = asBinding('fish', { ...row, language });
        if (!scope || !ctx.save) return library;
        return rememberScene(library, scope, now, speaker, hint, language, selected);
    }
    // Broaden once if the exact description has no unused voices. A failed
    // second lookup must not discard an otherwise usable first result.
    while (queries.length) {
        const query = queries.shift();
        try {
            rows = candidates([...rows, ...await request(ctx, query, language, 1)], language);
        } catch {
            ctx.signal?.throwIfAborted();
            if (!rows.length) {
                ctx.notify?.(`未能检索“${hint}”，本次使用默认音色。请检查 Fish 社区连接。`, true);
                return fallback();
            }
        }
        ctx.signal?.throwIfAborted();
        if (!rows.length) continue;
        if (ctx.save && scope) await updateLibrary(ctx, choose);
        else choose(readLibrary(currentConfig(ctx)));
        ctx.signal?.throwIfAborted();
        if (changed) return resolveVoice({ ...ctx, voiceHint: '' });
        if (selected) return result('fish', selected, speaker, language);
    }
    ctx.notify?.(`“${speaker}”没有可用的“${hint}”音色，本次使用默认音色。`);
    return fallback();
}

export async function resolveVoice(ctx) {
    ctx.signal?.throwIfAborted();
    const config = currentConfig(ctx);
    const lib = readLibrary(config);
    const ref = clean(ctx.ref);
    if (ref && ctx.explicit && ctx.provider && ctx.provider !== 'fish') {
        const selected = asBinding(ctx.provider, { voiceId: ref });
        if (!selected) throw new Error('无法识别所选配音引擎。');
        return result(ctx.provider, selected, clean(ctx.speaker), languageOf(ctx.language));
    }
    const rankRef = referenceOf(ref || (ctx.provider === 'fish' ? ctx.speaker : ''));
    const language = rankRef?.language || languageOf(ctx.language);
    const name = rankRef && (!clean(ctx.speaker) || !ref || key(ctx.speaker) === key(ref))
        ? rankRef.query : clean(ctx.speaker);
    if (ref && !rankRef) {
        if (!fishId.test(ref)) throw new Error('请使用 Fish 音色 ID 或 角色名#语言_序号，如 芙宁娜#CN_1。');
        return result('fish', { voiceId: ref }, name, language);
    }
    const character = matchCharacter(lib, name, language, ctx.roleId, ctx.getContext?.());
    const provider = rankRef ? 'fish' : (!ctx.explicit && character?.provider) || ctx.provider || 'fish';
    const speaker = character?.name || name;
    const spoken = language || defaultLanguage(character);
    const chosen = bindingFor(character, provider, spoken);
    const fallback = () => result(provider, defaultVoice(provider, currentConfig(ctx)), speaker, spoken);
    if (chosen && (!rankRef || rankKey(chosen) === key(rankedName(rankRef.query, rankRef.rank, spoken)))) {
        return result(provider, chosen, speaker, spoken);
    }
    if (!rankRef) {
        if (!speaker || /^(?:旁白|narrator|narration|未指定|默认)$/i.test(speaker)) return fallback();
        if (provider === 'fish' && fishId.test(name)) return result(provider, { voiceId: name }, speaker, spoken);
        const voices = provider === 'gemini' ? localCatalog(provider, config) : savedVoices(provider, config);
        const favorite = !character && voices.find(v => v.voiceId === name || key(v.name) === key(name));
        if (favorite) return result(provider, favorite, speaker, spoken);
        if (provider === 'doubao') {
            const preset = VOICE_DATA.find(v => v.value === name || key(v.name) === key(name));
            if (preset) return result(provider, asBinding(provider, { ...preset, voiceId: preset.value }), speaker, spoken);
        }
        if (provider !== 'fish' || !lib.autoSearch || (!character && lib.characters.some(c => matches(c, name)))) return fallback();
        const hint = voiceDescription(character?.voiceHint || ctx.voiceHint);
        if (hint && (!character || character.temporary)) return resolveHint(ctx, speaker, spoken, hint, fallback);
    }
    const query = rankRef?.query || speaker;
    const rank = rankRef?.rank || 1;
    const cache = availableCache(lib, ctx.getContext?.());
    let match = rankRef ? remembered(cache, query, rank, spoken) :
        cache.find(v => key(v.automaticFor) === key(query) && languageOf(v.language) === spoken);
    if (!match) {
        try {
            const rows = await request(ctx, query, spoken, rank);
            ctx.signal?.throwIfAborted();
            const row = rankRef ? rows.find(v => v.rank === rank && (!spoken || !v.languages?.length ||
                v.languages.map(languageOf).includes(spoken))) : matchCommunity(rows, query, spoken);
            if (row) match = asBinding('fish', {
                ...row, ref: rankedName(query, row.rank, rankRef && !rankRef.language ? '' : spoken), language: spoken,
            });
        } catch (error) {
            ctx.signal?.throwIfAborted();
            if (rankRef) throw error;
            ctx.notify?.(`未能检索“${query}”，本次使用默认音色。请检查 Fish 社区连接。`, true);
            return fallback();
        }
    }
    if (!match) {
        if (rankRef) throw new Error(`社区未找到“${query}”的第 ${rank} 个音色，请更换序号或语种。`);
        ctx.notify?.(`未找到“${query}”的匹配音色，已使用默认音色。`);
        return fallback();
    }
    if (!ctx.save) return result('fish', match, speaker, spoken);
    let resolved = match, resolvedProvider = 'fish';
    await updateLibrary(ctx, latest => {
        const now = matchCharacter(latest, name, language, ctx.roleId, ctx.getContext?.());
        const newLanguage = spoken && now?.learned && !now.locked && defaultLanguage(now) !== spoken && !bindingFor(now, 'fish', spoken);
        // The first two utterances can be in different languages and resolve
        // concurrently. A learned role can gain a slot without replacing its default.
        const concurrent = newLanguage && (!character || now.id === character.id);
        if ((!concurrent && JSON.stringify(now) !== JSON.stringify(character)) ||
            (!now && latest.characters.some(c => matches(c, name)))) {
            // The editor won the race. Don't re-create, overwrite or silently
            // cache a different selection after a deletion or manual correction.
            if (!rankRef) {
                resolvedProvider = ctx.explicit ? provider : now?.provider || provider;
                resolved = bindingFor(now, resolvedProvider, spoken);
            }
            return latest;
        }
        const known = remembered(availableCache(latest, ctx.getContext?.()), query, referenceOf(match.ref).rank, spoken);
        if (rankRef && known) resolved = known;
        if (!now && latest.autoLearn && speaker && speaker !== ref && !/^(?:旁白|narrator)$/i.test(speaker)) {
            const group = latest.groups.find(g => g.enabled && g.name === latest.learnGroup)?.name || '';
            return withCharacter(latest, {
                name: speaker, group, provider: 'fish', language: spoken, learned: true, bindings: { fish: resolved },
            });
        }
        if (newLanguage && latest.autoLearn) {
            const other = { ...now.languageBindings, [spoken]: { ...now.languageBindings?.[spoken], fish: resolved } };
            return withCharacter(latest, { ...now, languageBindings: other }, now);
        }
        return known?.voiceId === resolved.voiceId ? latest : remember(latest, resolved, rankRef ? '' : query);
    });
    ctx.signal?.throwIfAborted();
    if (!resolved) return fallback();
    return result(resolvedProvider, resolved, speaker, spoken);
}
