import {
    asBinding, clean, defaultVoice, findCommunity, key, languageOf, localCatalog, matchCommunity, referenceOf, savedVoices,
} from './catalog.js';
import { VOICE_DATA } from '../../providers/doubao/catalog.js';
import { currentConfig, matchCharacter, matches, readLibrary, remember, updateLibrary, withCharacter } from './library.js';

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

function remembered(library, query, rank, language) {
    return library.cache.find(v => key(v.ref) === key(`${query}#${rank}`) && languageOf(v.language) === language);
}

export async function resolveVoice(ctx) {
    ctx.signal?.throwIfAborted();
    const config = currentConfig(ctx);
    const lib = readLibrary(config);
    const ref = clean(ctx.ref);
    const language = languageOf(ctx.language);
    if (ref && ctx.explicit && ctx.provider && ctx.provider !== 'fish') {
        const selected = asBinding(ctx.provider, { voiceId: ref });
        if (!selected) throw new Error('无法识别所选配音引擎。');
        return result(ctx.provider, selected, clean(ctx.speaker), language);
    }
    const rankRef = referenceOf(ref || (ctx.provider === 'fish' ? ctx.speaker : ''));
    const name = rankRef && (!clean(ctx.speaker) || !ref || key(ctx.speaker) === key(ref))
        ? rankRef.query : clean(ctx.speaker);
    if (ref && !rankRef) {
        if (!fishId.test(ref)) throw new Error('请使用 Fish 音色 ID 或 角色名#序号。');
        return result('fish', { voiceId: ref }, name, language);
    }
    const character = matchCharacter(lib, name, language);
    const provider = rankRef ? 'fish' : (!ctx.explicit && character?.provider) || ctx.provider || 'fish';
    const speaker = character?.name || name;
    const spoken = language || character?.language || '';
    const chosen = character?.bindings?.[provider];
    const fallback = () => result(provider, defaultVoice(provider, currentConfig(ctx)), speaker, spoken);
    const sameRequest = !rankRef || key(chosen?.ref) === key(`${rankRef.query}#${rankRef.rank}`);
    const otherLanguage = !!(chosen?.language && spoken && chosen.language !== spoken);
    if (chosen && sameRequest && (character.locked || !character.learned || !otherLanguage)) {
        return result(provider, chosen, speaker, spoken);
    }
    if (!rankRef) {
        if (!speaker || /^(?:旁白|narrator|narration|未指定|默认)$/i.test(speaker)) return fallback();
        if (provider === 'fish' && fishId.test(name)) return result(provider, { voiceId: name }, speaker, spoken);
        const voices = provider === 'gemini' ? localCatalog(provider, config) : savedVoices(provider, config);
        const favorite = voices.find(v => v.voiceId === name || key(v.name) === key(name));
        if (favorite) return result(provider, favorite, speaker, spoken);
        if (provider === 'doubao') {
            const preset = VOICE_DATA.find(v => v.value === name || key(v.name) === key(name));
            if (preset) return result(provider, asBinding(provider, { ...preset, voiceId: preset.value }), speaker, spoken);
        }
        if (provider !== 'fish' || !lib.autoSearch || (!character && lib.characters.some(c => matches(c, name)))) return fallback();
    }
    const query = rankRef?.query || speaker;
    const rank = rankRef?.rank || 1;
    let match = rankRef ? remembered(lib, query, rank, spoken) :
        lib.cache.find(v => key(v.automaticFor) === key(query) && languageOf(v.language) === spoken);
    if (!match) {
        try {
            const rows = await request(ctx, query, spoken, rank);
            ctx.signal?.throwIfAborted();
            const row = rankRef ? rows.find(v => v.rank === rank) : matchCommunity(rows, query, spoken);
            if (row) match = asBinding('fish', { ...row, ref: `${query}#${row.rank}`, language: spoken });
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
        const now = matchCharacter(latest, name, language);
        if (JSON.stringify(now) !== JSON.stringify(character) ||
            (!now && latest.characters.some(c => matches(c, name)))) {
            // The editor won the race. Don't re-create, overwrite or silently
            // cache a different selection after a deletion or manual correction.
            if (!rankRef) {
                resolvedProvider = ctx.explicit ? provider : now?.provider || provider;
                resolved = now?.bindings?.[resolvedProvider];
            }
            return latest;
        }
        const known = remembered(latest, query, referenceOf(match.ref).rank, spoken);
        if (rankRef && known) resolved = known;
        if (!now && latest.autoLearn && speaker && speaker !== ref && !/^(?:旁白|narrator)$/i.test(speaker)) {
            const group = latest.groups.find(g => g.enabled && g.name === latest.learnGroup)?.name || '';
            return withCharacter(latest, {
                name: speaker, group, provider: 'fish', language: spoken, learned: true, bindings: { fish: resolved },
            });
        }
        return known?.voiceId === resolved.voiceId ? latest : remember(latest, resolved, rankRef ? '' : query);
    });
    ctx.signal?.throwIfAborted();
    if (!resolved) return fallback();
    return result(resolvedProvider, resolved, speaker, spoken);
}
