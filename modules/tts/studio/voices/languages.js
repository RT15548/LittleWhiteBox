// Keep the script parser independent of providers and the community client.
export const languages = [['', '不限语种'], ['zh', '中文'], ['ja', '日语'], ['en', '英语'], ['ko', '韩语'],
    ['fr', '法语'], ['de', '德语'], ['es', '西语'], ['pt', '葡语'], ['ru', '俄语']];
const aliases = new Map([
    ['cn', 'zh'], ['zh', 'zh'], ['中文', 'zh'], ['汉语', 'zh'], ['chinese', 'zh'],
    ['jp', 'ja'], ['日文', 'ja'], ['日本語', 'ja'], ['japanese', 'ja'],
    ['us', 'en'], ['uk', 'en'], ['英文', 'en'], ['english', 'en'],
    ['kr', 'ko'], ['韩文', 'ko'], ['한국어', 'ko'], ['korean', 'ko'],
]);
const codes = new Map([['zh', 'CN'], ['ja', 'JP'], ['en', 'EN'], ['ko', 'KR']]);
export const nameLanguages = languages.filter(([code]) => codes.has(code));

// Pronunciation aids are data, never voice references, dialogue markup or aliases.
export function localizedNames(input, strict = false) {
    const result = {};
    if (!input || typeof input !== 'object' || Array.isArray(input)) return result;
    for (const [code, value] of Object.entries(input)) {
        const language = languageOf(code);
        if (!codes.has(language) || typeof value !== 'string') continue;
        const name = value.trim();
        if (!name) continue;
        if (name.length > 80 || /[<>[\]\u0000-\u001f\u007f]/u.test(name)) {
            if (strict) throw new Error('译名请填写 80 字以内的纯文本，不含换行、方括号或尖括号。');
            continue;
        }
        result[language] = name;
    }
    return result;
}
export function languageOf(raw) {
    const name = typeof raw === 'string' ? raw.trim().normalize('NFKC').toLowerCase().split(/[-_]/)[0] : '';
    return aliases.get(name) ?? languages.find(([, title]) => title === name)?.[0] ?? (/^[a-z]{2,3}$/.test(name) ? name : '');
}

// Earlier releases could store only the Fish search locale on the voice.
export function defaultLanguage(character) {
    return languageOf(character?.language) || languageOf(character?.bindings?.[character.provider]?.language);
}

export function rankedName(query, rank, language) {
    const locale = languageOf(language);
    const tag = codes.get(locale) || locale.toUpperCase();
    return query.trim() + '#' + (tag ? tag + '_' : '') + rank;
}

export function referenceOf(raw, strict = true) {
    if (typeof raw !== 'string') return null;
    const value = raw.trim().replace(/_(\d+)(?:th|st|nd|rd)$/i, '#$1');
    const match = /^(.+?)\s*#(?:([a-z]{2,3}(?:-[a-z]{2,4})?)_)?(\d+)$/i.exec(value);
    if (!match) return null;
    const rank = Number(match[3]);
    if (!rank || rank > 1000 || !match[1].trim()) {
        if (strict) throw new Error('请填写角色名和 1 至 1000 的序号，如 芙宁娜#CN_1。');
        return null;
    }
    const language = languageOf(match[2]);
    return { query: match[1].trim(), rank, ...(language && { language }) };
}
