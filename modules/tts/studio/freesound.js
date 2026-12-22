const endpoint = 'https://freesound.org/apiv2/search/';
const allowed = value => /^https:\/\/(?:cdn\d*\.)?freesound\.org\//i.test(value);
export async function searchSounds(query, token, signal, kind) {
    if (!query.trim() || !token.trim()) throw new Error('请填写 Freesound API Key 和关键词');
    const params = new URLSearchParams({
        query: query.trim(), page_size: '20', filter: kind === 'once' ? 'duration:[0.2 TO 8]' : kind === 'loop' ? 'duration:[8 TO 90]' : 'duration:[1 TO 180]',
        fields: 'id,name,url,username,license,previews,duration,tags,description',
    });
    const response = await fetch(endpoint + '?' + params, {
        signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
        headers: { Authorization: 'Token ' + token.trim() },
    });
    if (!response.ok) throw new Error('Freesound 搜索失败 · ' + response.status);
    const { results } = await response.json();
    return results.flatMap(r => {
        const preview = r.previews?.['preview-hq-mp3'] || r.previews?.['preview-lq-mp3'];
        if (!allowed(preview) || !allowed(r.url)) return [];
        return [{ source: 'freesound', preview, name: String(r.name), url: r.url, author: r.username,
            license: r.license, duration: Math.round(r.duration * 100) / 100, soundId: r.id,
            tags: r.tags?.slice(0, 45), description: String(r.description || '').slice(0, 480) }];
    });
}

export async function fetchPreview(item, signal) {
    if (!allowed(item.preview)) throw new Error('音效来源无效');
    const response = await fetch(item.preview, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error('Freesound 试听失败 · ' + response.status);
    const blob = await response.blob();
    if (!blob.type.startsWith('audio/') || !blob.size) throw new Error('未取得有效试听音频');
    return blob;
}

let sessionKey = '';
export function setSoundKey(value, remember = false) {
    sessionKey = value.trim();
    try {
        if (remember && sessionKey) globalThis.localStorage?.setItem('xb-tts-freesound-key', sessionKey);
        else globalThis.localStorage?.removeItem('xb-tts-freesound-key');
    } catch {
        if (remember) throw new Error('浏览器禁止本地保存，密钥仅本页有效');
    }
}
export function rememberedSoundKey() {
    try { return globalThis.localStorage?.getItem('xb-tts-freesound-key') || ''; }
    catch { return ''; }
}
export const soundKey = () => sessionKey || rememberedSoundKey();

// Keep the candidate's original page and attribution with every saved preview.
export function pickSound(items, kind, keyword = '') {
    const rank = item => (/publicdomain\/zero|creative commons 0/i.test(item.license) ? 3 : 0) +
        (kind === 'loop' ? Number(/loop|ambien/i.test(item.name)) : Number(item.duration <= 3));
    const safe = item => {
        if (!item.license || !(item.duration > 0)) return false;
        const name = item.name.toLowerCase().replace(/[_-]/g, ' ');
        const fields = [name, ...item.tags || [], item.description || ''].join(' ').toLowerCase().replace(/[_-]/g, ' ')
            .replace(/\b(?:no|without)\s+(?:speech|voices?|talking|people|music)\b/g, '');
        if (/\b(?:voices?|speaking|talking|speech|conversation|chatter|narration|vocal|announcer|slate|interview|podcast|monologue|countdown|dialogue|scream|moan(?:ing)?|orgasm|sex)\b/.test(fields)) return false;
        if (kind === 'once' && /\b(?:collection|compilation|sequence|pack|multiple|series)\b/.test(name)) return false;
        if (/\bdoor\b/i.test(keyword) && /\bopen(?:ing|s|ed)?\b/.test(name) &&
            /\b(?:clos(?:e[ds]?|ing)|shut|slam)\b/.test(name)) return false;
        return true;
    };
    return items.filter(safe).sort((a, b) => rank(b) - rank(a))[0];
}
