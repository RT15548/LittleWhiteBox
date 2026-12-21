import { lyric } from '../script.js';
import { languageOf } from '../voices/languages.js';
import { voiceDescription } from '../voices/hints.js';
export { voiceDescription };

const norm = name => String(name).trim().normalize('NFKC').toLowerCase();
const supported = new Set(['zh', 'ja', 'en', 'ko']);
export const MAX_CHORUS = 8;
const scripts = {
    zh: /\p{Script=Han}/u,
    ja: /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u,
    ko: /\p{Script=Hangul}/u,
    en: /\p{Script=Latin}/u,
};
const namesOf = actor => [actor.name, ...actor.aliases || [], ...Object.values(actor.namesByLanguage || {}).filter(Boolean)];
const hasName = (actor, name) => namesOf(actor).some(value => norm(value) === norm(name));
const voices = actor => [actor?.language, ...actor?.languages || []].map(languageOf).filter(Boolean);

export function speechText(value) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (/(?:[[(]tts\s*:|\[(?:voice|语音|image)\s*:|<(?!\/?(?:whisper|sigh|laugh)\s*\/?>)[a-z/|])/i.test(text)) {
        throw new Error('台词包含引擎或音色标记，请检查模型返回。');
    }
    return text;
}

// The source language must describe the words, not the selected voice.
// Han-only lines can be Japanese too, so trust a plausible explicit tag.
export function sourceLanguage(text, language) {
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja';
    if (/\p{Script=Hangul}/u.test(text)) return 'ko';
    const tag = languageOf(language);
    if (/\p{Script=Han}/u.test(text)) return tag === 'ja' ? 'ja' : 'zh';
    return scripts.en.test(text) && (!tag || supported.has(tag)) ? 'en' : tag;
}

function actorFor(characters, name, language) {
    if (!name) return;
    const exact = characters.filter(c => norm(c.name) === norm(name));
    const candidates = exact.length ? exact : characters.filter(c => hasName(c, name));
    const matching = language ? candidates.filter(c => voices(c).includes(language)) : [];
    const available = matching.length ? matching : candidates;
    if (available.length > 1) throw new Error('“' + name + '”匹配多个角色，请设置唯一的角色名称或别名。');
    return available[0];
}

export const castKey = ({ actor, speaker }) => actor?.id ? 'id:' + actor.id : 'name:' + norm(speaker);

// Names are the only model-supplied lookup key. IDs, avatars, providers and
// language-specific bindings stay local, even when two canonical names match.
export function roleFor(characters, member, language, index) {
    if (member.length > 96 || (member && characters.some(c => c.id === member && !hasName(c, member))) ||
        /[[\]<>\r\n\\/]|^(?:fish|volc|tts|gemini|doubao|https?|data|file):|[a-f\d]{32}|[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}|#(?:[a-z]{2,3}(?:-[a-z]{2,4})?_)?\d+|_\d+(?:th|st|nd|rd)$/i.test(norm(member))) {
        throw new Error('第 ' + index + ' 句返回了音色标识，需要角色姓名。');
    }
    const actor = actorFor(characters, member, language);
    return { actor, speaker: actor?.name || member };
}

export function recentRoles(recentCast, characters) {
    if (!Array.isArray(recentCast)) return [];
    const result = [];
    const valid = name => {
        if (typeof name !== 'string' || !name.trim()) return false;
        try { roleFor(characters, name.trim()); return true; } catch { return false; }
    };
    for (const row of recentCast.slice(-32)) {
        if (!valid(row?.speaker)) continue;
        const aliases = Array.isArray(row.aliases) ? row.aliases.filter(valid).slice(0, 8) : [];
        result.push({ name: row.speaker.trim(), aliases, voiceHint: voiceDescription(row.voiceHint) });
    }
    return result;
}

export function withRecentRoles(characters, recentCast) {
    const fresh = [...characters];
    for (const recent of recentRoles(recentCast, characters)) {
        let existing;
        try { existing = actorFor(fresh, recent.name); } catch { continue; }
        const aliases = recent.aliases.filter(alias => !fresh.some(actor => hasName(actor, alias)));
        if (!existing) fresh.push({ ...recent, aliases });
        else if (aliases.length) fresh[fresh.indexOf(existing)] = { ...existing, aliases: [...existing.aliases || [], ...aliases] };
    }
    return fresh;
}

export function describedSpeaker(stage) {
    const match = /((?:红伞|短发|长发|戴眼镜的|高个子|戴帽子的|高个|矮个|年轻|年长|瘦小|白衣|黑衣)?(?:男学生|女学生|同学|学生|男孩|女孩|少年|少女|男子|女子|男人|女人|老人|青年|老师|店员|司机|护士|医生|职员|OL))(?:[轻小低高]声)?(?:说|问|喊|答|道|心想|暗想|想|想道|嘀咕|心里想)?[：:“「『"\s]*$/iu.exec(stage);
    return match?.[1] || '';
}

// Prefer the model's contextual choice. If it omitted the hint, only use
// traits explicit in the label; e.g. "学生" alone doesn't indicate gender.
function describedVoice(speaker) {
    if (/(?:女孩|女生|女学生|少女)[甲乙丙丁]?$/.test(speaker)) return '少女音';
    if (/(?:男孩|男生|男学生|少年)[甲乙丙丁]?$/.test(speaker)) return '少年音';
    if (/(?:学生|同学|青年)[甲乙丙丁一二三四0-9]?$/.test(speaker)) return '青年音';
    if (/(?:OL|女人|女子|女性)[甲乙丙丁]?$/i.test(speaker)) return '成熟女声';
    if (/(?:男人|男子|男性)[甲乙丙丁]?$/.test(speaker)) return '成熟男声';
    return '';
}

export function learnedNames(names, rows, characters) {
    if (!Array.isArray(names)) return [];
    const present = new Set(rows.flatMap(row => (row.parts || [row]).map(part => part.roleId)).filter(Boolean));
    const updates = new Map();
    for (const entry of names.slice(0, characters.length * 4)) {
        if (typeof entry?.speaker !== 'string' || !entry.namesByLanguage) continue;
        let actor;
        try { ({ actor } = roleFor(characters, entry.speaker.trim())); } catch { continue; }
        if (!actor?.autoName || !present.has(actor.id)) continue;
        const update = updates.get(actor.id) || { roleId: actor.id, sourceName: actor.name, namesByLanguage: {} };
        for (const [key, raw] of Object.entries(entry.namesByLanguage)) {
            const code = languageOf(key);
            if (!supported.has(code) || actor.namesByLanguage?.[code] || update.namesByLanguage[code]) continue;
            const value = typeof raw === 'string' ? raw.trim().normalize('NFKC') : '';
            if (!/^[\p{L}\p{M}'’·・ .-]{1,48}$/u.test(value) || /\.[a-z]{2,}$/i.test(value) || !scripts[code].test(value)) continue;
            if (characters.some(c => c.id === value || (c.id !== actor.id && hasName(c, value)))) continue;
            update.namesByLanguage[code] = value;
            updates.set(actor.id, update);
        }
    }
    return [...updates.values()];
}

export function listenersFor(item, cast, characters) {
    const members = Array.isArray(item.addressees) ? item.addressees : [];
    const excluded = new Set(cast.map(castKey));
    const addressees = [], addresseeIds = [];
    for (const name of members.slice(0, MAX_CHORUS)) {
        if (typeof name !== 'string' || !name.trim()) continue;
        let role;
        // Unknown or ambiguous listeners may be omitted; no guessed identity
        // should make an otherwise verified utterance unplayable.
        try { role = roleFor(characters, name.trim()); } catch { continue; }
        if (excluded.has(castKey(role))) continue;
        excluded.add(castKey(role));
        addressees.push(role.speaker);
        addresseeIds.push(role.actor?.id || '');
    }
    return { addressees, addresseeIds };
}

// Avoid splitting arbitrary names containing 和 (e.g. 大和抚子).
// A prior version may also have learned a composite name as one character.
function speakers(item, name, characters, context) {
    if (item.speakers != null && !Array.isArray(item.speakers)) throw new Error('合唱的 speakers 应为角色姓名数组。');
    if (Array.isArray(item.speakers) && item.speakers.length) return item.speakers;
    if (!name) return [name];
    const parts = name.split(/\s*(?:和|与|、|&|\+|,|，|\band\b)\s*/i);
    if (parts.length < 2 || !parts.every(Boolean)) return [name];
    const registered = characters.some(c => hasName(c, name));
    const known = parts.every(part => characters.some(c => hasName(c, part)));
    const simultaneous = /齐声|同时|一同|一起|异口同声|合唱|in unison/i.test(context);
    if (known && (simultaneous || !registered)) return parts;
    if (!registered && simultaneous && parts.every(part => context.includes(part))) return parts;
    return [name];
}

export function castFor(item, name, characters, language, context, index) {
    const cast = new Map();
    if (item.speaker != null && typeof item.speaker !== 'string') throw new Error('说话人必须使用角色姓名。');
    const members = speakers(item, name, characters, context);
    if (members.length > MAX_CHORUS) throw new Error('第 ' + index + ' 句合唱超过 ' + MAX_CHORUS + ' 人，已停止以免产生额外合成费用。');
    for (const [position, raw] of members.entries()) {
        const member = typeof raw === 'string' ? raw.trim() : '';
        if (!member && item.speakers?.length) throw new Error('合唱需要每位说话人的角色姓名。');
        const role = roleFor(characters, member, language, index);
        const hint = Array.isArray(item.voiceHints) ? item.voiceHints[position] : item.voiceHints?.[member] ?? item.voiceHint;
        role.voiceHint = voiceDescription(role.actor?.voiceHint) || voiceDescription(hint) || (!role.actor && describedVoice(member));
        if (!cast.has(castKey(role))) cast.set(castKey(role), role);
    }
    return [...cast.values()];
}

function targetLanguage(item, actor, mode, source) {
    const primary = languageOf(actor?.language);
    if (mode === 'off' || actor?.ignoreTranslation) return primary || source;
    if (mode === 'context') {
        const requested = languageOf(item.targetLanguage) || source;
        if (supported.has(requested) && voices(actor).includes(requested)) return requested;
    }
    return primary || source;
}

// Only correct a literal, unambiguous name left untranslated as a whole
// word. Do not replace a syllable inside another word, or a performance tag.
function translatedNames(text, language, characters) {
    const replacements = new Map();
    for (const actor of characters) {
        const spelling = actor.namesByLanguage?.[language];
        if (!spelling || !actor.name || actor.name === spelling || !text.includes(actor.name)) continue;
        if (characters.some(other => other !== actor && hasName(other, actor.name))) continue;
        replacements.set(actor.name, spelling);
    }
    if (!replacements.size) return text;
    return text.replace(/\[[^\]\r\n]*\]|<[^>\r\n]*>|[\p{L}\p{M}\p{N}·・'-]+/gu, word => replacements.get(word) || word);
}

export function voiceText(item, actor, mode, source, text, index, characters = []) {
    const language = targetLanguage(item, actor, mode, source);
    const ignoreTranslation = mode === 'off' || !!actor?.ignoreTranslation;
    const translate = !ignoreTranslation && language !== source && supported.has(language) && supported.has(source);
    const line = {
        language, sourceLanguage: source, spokenLanguage: translate ? language : source,
        ...(ignoreTranslation ? { ignoreTranslation: true } : {}),
    };
    if (!translate) return { ...line, text };
    const translations = item.translations;
    const entry = translations && typeof translations === 'object' && !Array.isArray(translations) &&
        Object.entries(translations).find(([key]) => languageOf(key) === language);
    const translated = translatedNames(speechText(entry?.[1]), language, characters);
    const plain = lyric(translated);
    if (!plain) {
        throw new Error('第 ' + index + ' 句缺少 ' + language + ' 译文，请检查最近请求中的 translations。');
    }
    if (/\p{L}/u.test(plain) && !scripts[language].test(plain)) {
        throw new Error('第 ' + index + ' 句译文与目标语种 ' + language + ' 不匹配，请检查最近请求。');
    }
    return { ...line, originalText: text, text: translated };
}

// Accept genuine repeats. Suppress only an adjacent gloss, never another
// person's answer or an unmarked language switch in the same conversation.
export function isGloss(previous, current, lines) {
    if (!previous || current.start - previous.end > 64 || previous.cast !== current.cast ||
        !previous.language || !current.language || previous.language === current.language) return false;
    let gap = '';
    for (const line of lines) {
        if (line.offsets.at(-1) < previous.end) continue;
        if (line.offsets[0] >= current.start) break;
        for (let i = 0; i < line.offsets.length && line.offsets[i] < current.start; i++) {
            if (line.offsets[i] >= previous.end) gap += line.text[i];
        }
    }
    return /^[\s"'“”「」『』。？！.!?]*(?:[(（]\s*|(?:中文)?(?:译文|翻译|中译|译)\s*[:：])(?:[\s"'“「『]|中文|翻译|译文|[:：])*$/u.test(gap);
}
