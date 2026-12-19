import { getTtsProvider, TTS_PROVIDER_OPTIONS } from '../../providers/registry.js';
import { FREE_VOICES, getVoiceSource } from '../../providers/doubao/voices.js';
import { inferResourceIdBySpeaker, VOICE_DATA, voiceVersion } from '../../providers/doubao/catalog.js';
import { recommendedVoices as geminiVoices } from '../../providers/gemini/catalog.js';
import { recommendedVoices as fishVoices } from '../../providers/fish/catalog.js';
import { searchVoices } from '../../providers/fish/api.js';
import { catalogRequest, OFFICIAL_URL, resolveApiBase } from '../../providers/fish/protocol.js';
import { CONNECTIONS } from '../../tts-relay-contract.js';

export const engines = TTS_PROVIDER_OPTIONS.filter(p => p.load);
export const label = id => getTtsProvider(id)?.label || id;
export const clean = value => typeof value === 'string' ? value.trim() : '';
export const key = value => clean(value).normalize('NFKC').toLowerCase();
export const languages = [['', '不限语种'], ['zh', '中文'], ['ja', '日语'], ['en', '英语'], ['ko', '韩语'],
    ['fr', '法语'], ['de', '德语'], ['es', '西语'], ['pt', '葡语'], ['ru', '俄语']];

export function languageOf(raw) {
    const name = key(raw).split(/[-_]/)[0];
    return languages.find(([, title]) => title === name)?.[0] ?? (/^[a-z]{2,3}$/.test(name) ? name : '');
}

export function asBinding(provider, value) {
    const voiceId = clean(value?.voiceId);
    if (!voiceId || !getTtsProvider(provider)) return null;
    const binding = { voiceId, name: clean(value.name) || voiceId };
    if (provider === 'doubao') {
        binding.voiceSource = getVoiceSource(voiceId);
        if (binding.voiceSource === 'auth') binding.resourceId = inferResourceIdBySpeaker(voiceId, clean(value.resourceId));
    }
    if (provider === 'fish') {
        if (clean(value.ref)) binding.ref = clean(value.ref);
        if (languageOf(value.language)) binding.language = languageOf(value.language);
    }
    return binding;
}

export function savedVoices(provider, config) {
    if (provider === 'doubao') return [
        ...(config.volc?.mySpeakers || []).map(v => asBinding(provider, { ...v, voiceId: v.value })),
        ...FREE_VOICES.map(v => ({ voiceId: v.key, name: v.name, tags: [v.tag], voiceSource: 'free' })),
    ].filter(Boolean);
    const voices = getTtsProvider(provider)?.publicVoices(config).voices || [];
    return voices.map(v => ({ voiceId: v.id, name: v.name }));
}

export function defaultVoice(provider, config) {
    const custom = config.studio?.voices?.defaults?.[provider];
    if (custom?.voiceId) return asBinding(provider, custom);
    const voiceId = getTtsProvider(provider)?.publicVoices(config).defaultVoice || '';
    return savedVoices(provider, config).find(v => v.voiceId === voiceId) || asBinding(provider, { voiceId }) || { voiceId: '' };
}

export function localCatalog(provider, config) {
    const rows = savedVoices(provider, config);
    const presets = provider === 'fish' ? fishVoices('', '') : provider === 'gemini' ? geminiVoices('') :
        provider === 'doubao' ? VOICE_DATA : [];
    const seen = new Set();
    const result = [];
    for (const voice of [...rows, ...presets]) {
        const voiceId = voice.voiceId || voice.value;
        if (seen.has(voiceId)) continue;
        seen.add(voiceId);
        const binding = asBinding(provider, { ...voice, voiceId });
        const version = binding.voiceSource === 'free' ? '试用' : binding.resourceId ? voiceVersion(binding.resourceId) : '';
        const tags = [version, voice.scene, ...(voice.tags || [])].filter(Boolean);
        result.push({ ...binding, tags, saved: !!voice.voiceId });
    }
    return result;
}

export function referenceOf(raw) {
    const value = clean(raw);
    const match = /^(.+?)\s*#(\d+)$/.exec(value);
    if (!match) return null;
    const rank = Number(match[2]);
    if (!rank || rank > 1000 || !clean(match[1])) throw new Error('请填写角色名和 1 至 1000 的序号，如 芙宁娜#1。');
    return { query: match[1].trim(), rank };
}

function coverUrl(raw) {
    const path = clean(raw);
    if (!path) return '';
    try {
        const url = new URL(path, 'https://public-platform.r2.fish.audio/');
        if (url.protocol === 'https:' && url.hostname.endsWith('.fish.audio') && !url.username && !url.password) return url.href;
    } catch { return ''; }
    return '';
}

function catalogItem(item, rank) {
    const voiceId = clean(item?._id);
    if (!voiceId || item.dmca_taken_down || (item.state && item.state !== 'trained')) return null;
    const strings = value => Array.isArray(value) ? value.map(clean).filter(Boolean) : [];
    return {
        voiceId, rank, name: clean(item.title) || voiceId, tags: strings(item.tags), languages: strings(item.languages),
        description: clean(item.description), cover: coverUrl(item.cover_image), uses: item.task_count,
        likes: item.like_count, marks: item.mark_count, downloads: item.download_count,
    };
}

// #N always denotes the server's popularity order for this query and language.
// The rich direct result is kept in memory only. Never send credentials to a custom directory.
export async function findCommunity(query, language, settings = {}, signal, rank = 1) {
    const filters = { query, language: languageOf(language), gender: '', sort: 'task_count' };
    const page = Math.ceil(rank / 50);
    const bound = AbortSignal.timeout(15000);
    const requestSignal = signal ? AbortSignal.any([bound, signal]) : bound;
    requestSignal.throwIfAborted();
    if (settings.connection === CONNECTIONS.server) {
        if (page !== 1) throw new Error('酒馆转发仅支持前 50 个音色，请使用更精确的角色名。');
        const voices = await searchVoices(filters, requestSignal, settings);
        return voices.map((v, i) => ({ ...v, voiceId: v.value, rank: i + 1, languages: [] }));
    }
    const base = resolveApiBase(settings.baseUrl);
    const url = new URL(catalogRequest(base, filters));
    url.searchParams.set('page_number', String(page));
    const headers = base === OFFICIAL_URL && settings.apiKey ? { Authorization: `Bearer ${settings.apiKey}` } : {};
    const response = await fetch(url.href, { headers, signal: requestSignal, credentials: 'omit', redirect: 'error', cache: 'no-store' });
    if (!response.ok) {
        if (response.status === 401 || response.status === 403) throw new Error('社区检索未授权，请检查 Fish Audio 连接与凭据。');
        throw new Error(`Fish 社区检索失败（${response.status}）。`);
    }
    const data = await response.json();
    requestSignal.throwIfAborted();
    if (!Array.isArray(data?.items)) throw new Error('Fish 社区返回了无法识别的音色列表。');
    return data.items.map((item, i) => catalogItem(item, (page - 1) * 50 + i + 1)).filter(Boolean);
}

// An explicit #N never goes through this scoring pass. Automatic casting needs
// evidence of the name in the title, tags or description, not popularity alone.
export function matchCommunity(rows, name, language) {
    const query = key(name);
    let best = null, bestScore = 0;
    for (const row of rows) {
        const langs = row.languages.map(languageOf).filter(Boolean);
        if (language && langs.length && !langs.includes(language)) continue;
        const title = key(row.name);
        const relevance = title === query ? 4 : title.includes(query) ? 3 :
            row.tags?.some(tag => key(tag) === query) ? 2 : key(row.description).includes(query) ? 1 : 0;
        if (!relevance) continue;
        const score = relevance + (language && langs.includes(language) ? 0.5 : 0);
        if (score > bestScore) { best = row; bestScore = score; }
    }
    return best;
}
