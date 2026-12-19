import { lyric, speechSource } from '../script.js';
import { autoFish, fishDecision } from '../fish-cues.js';

// Offsets are UTF-16 indexes into speechSource. The model only sees numbered
// public lines. Its output is matched against that same projection, never the
// original (which might contain the very same sentence inside a private block).
const opaque = [
    /<!--[^]*?(?:-->|$)/g,
    /(?:```[^]*?(?:```|$)|~~~[^]*?(?:~~~|$))/g,
];
const markup = [
    /!\[[^\]\n]*\]\([^\n)]*\)|<[^<>\n]+>|\[tts:[^\]\n]*\]|\(tts:[^)\n]*\)|\{\{[^{}\n]*\}\}/gi,
    /\[(?:voice|语音)\s*:(?:[^:\]\n]*:)?/gi,
    /\[(?!(?:voice|语音)\s*:)[^\]\n]{1,180}\](?!\()/gi,
    /\]\([^\n)]*\)|\*\*|~~|`/g,
];
const privateTag = /<(\/?)(think|thinking|analysis|reasoning|thoughts?|cot|script|style|code|pre|details|status(?:bar)?|summary|metadata|memo|思考|思维链|状态栏|摘要)(?=[\s>])[^>]*>/gi;

// Nested disclosures must not expose the rest of an outer hidden block.
function hideBlocks(source, mask) {
    let tag, start, depth = 0;
    for (const match of source.matchAll(privateTag)) {
        if (mask[match.index]) continue;
        const name = match[2].toLowerCase();
        if (!depth) {
            if (match[1] || match[0].endsWith('/>')) continue;
            tag = name;
            start = match.index;
            depth = 1;
        } else if (name === tag) {
            if (!match[1]) depth++;
            else if (--depth === 0) mask.fill(1, start, match.index + match[0].length);
        }
    }
    if (depth) mask.fill(1, start);
}

function markExcluded(source, mask, { start, end }) {
    start = String(start ?? '').trim();
    end = String(end ?? '').trim();
    if (!start && !end) return;
    let cursor = 0;
    while (cursor < source.length) {
        const from = source.indexOf(start, cursor);
        if (from < 0) return;
        const to = end ? source.indexOf(end, from + start.length) : -1;
        if (!start && to < 0) return;
        cursor = to < 0 ? source.length : to + end.length;
        mask.fill(1, from, cursor);
        if (!start) return;
    }
}

export function readableLines(source, skipRanges = []) {
    source = speechSource(source);
    const mask = new Uint8Array(source.length);
    for (const re of opaque) {
        for (const match of source.matchAll(re)) mask.fill(1, match.index, match.index + match[0].length);
    }
    hideBlocks(source, mask);
    for (const range of skipRanges ?? []) if (range) markExcluded(source, mask, range);
    for (const re of markup) {
        for (const match of source.matchAll(re)) mask.fill(1, match.index, match.index + match[0].length);
    }
    const lines = [];
    let text = '', offsets = [];
    function flush() {
        if (text.trim()) lines.push({ line: lines.length + 1, text, offsets });
        text = '';
        offsets = [];
    }
    for (let i = 0; i < source.length; i++) {
        if (source[i] === '\n') flush();
        else if (!mask[i] && source[i] !== '\r') {
            text += source[i];
            offsets.push(i);
        }
    }
    flush();
    return lines;
}

function modelRows(raw) {
    let value;
    try {
        const json = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
        value = JSON.parse(json);
    } catch {
        throw new Error('场景 Agent 未返回有效 JSON，请展开最近请求检查输出。');
    }
    const rows = Array.isArray(value) ? value : value?.segments;
    if (!Array.isArray(rows)) throw new Error('场景 Agent 缺少 segments 数组。');
    return rows;
}

function findQuote(lines, line, quote, after) {
    const candidates = line == null ? lines : [lines[Number(line) - 1]];
    for (const row of candidates) {
        if (!row || row.offsets.at(-1) < after) continue;
        const startAt = after > row.offsets[0] ? row.offsets.findIndex(offset => offset >= after) : 0;
        const index = row.text.indexOf(quote, startAt);
        if (index >= 0) return { start: row.offsets[index], end: row.offsets[index + quote.length - 1] + 1 };
        // A cue inserted at an English word boundary can leave a double space.
        const plain = quote.replace(/\s+/g, '');
        const positions = [];
        let compact = '';
        for (let i = startAt; i < row.text.length; i++) {
            if (/\s/.test(row.text[i])) continue;
            compact += row.text[i];
            positions.push(row.offsets[i]);
        }
        const compactStart = compact.indexOf(plain);
        if (compactStart >= 0) return { start: positions[compactStart], end: positions[compactStart + plain.length - 1] + 1 };
    }
    return null;
}

const clean = (value, limit) => typeof value === 'string'
    ? value.replace(/[[\]<>\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) : '';
const norm = name => String(name).trim().toLowerCase();

export function parseDialogue(raw, lines, {
    includeNarration = false, characters = [], provider = 'fish', model = '', fishModel = '', fishAuto,
} = {}) {
    const automatic = autoFish(provider === 'fish' ? model : fishModel, fishAuto);
    const result = [];
    let after = 0;
    for (const [index, item] of modelRows(raw).entries()) {
        const name = clean(item?.speaker, 96);
        const narration = item?.narration === true || item?.narration === 'true' || /^(?:旁白|narrator|narration)$/i.test(name);
        if (narration && !includeNarration) continue;
        // Never allow a model-generated search rank or engine identifier to
        // bypass the user's character bindings and the directory resolver.
        if (!narration && /^(?:fish:|volc:|tts:)|[a-f0-9]{32}|(?:#\d+|_\d+(?:th|st|nd|rd))$/i.test(name)) {
            throw new Error(`第 ${index + 1} 句返回了音色标识，需要角色姓名。`);
        }
        const text = typeof item?.text === 'string' ? item.text.trim() : '';
        if (/(?:[[(]tts\s*:|\[(?:voice|语音)\s*:|<\/?vic\b)/i.test(text)) throw new Error('台词包含引擎或音色标记，请检查模型返回。');
        const spoken = lyric(text);
        const anchor = spoken && findQuote(lines, item.line, spoken, after);
        if (!anchor) throw new Error(`第 ${index + 1} 句无法对应原文，已停止本次抽取。请检查最近请求中的行号与台词。`);
        after = anchor.end;
        const language = typeof item.language === 'string' && /^[a-z]{2,3}(?:-[a-z]{2,4})?$/i.test(item.language) ? item.language.toLowerCase() : '';
        const exact = characters.filter(c => norm(c.name) === norm(name));
        const matches = exact.length ? exact : characters.filter(c => c.aliases?.some(alias => norm(alias) === norm(name)));
        const spokenMatches = language && matches.filter(c => c.language === language);
        const available = spokenMatches?.length ? spokenMatches : matches;
        const actor = !narration && available.length === 1 && available[0];
        result.push({
            ...anchor, text, narration, speaker: narration ? '' : actor?.name || name,
            language: (actor?.locked && actor.language) || language || actor?.language || '',
            emotion: clean(item.emotion, 48), context: clean(item.context, 200),
            ...(automatic && (actor?.provider || provider) === 'fish' ? fishDecision(item, narration) : {}),
            ...(actor?.provider ? { provider: actor.provider } : {}),
        });
    }
    return result;
}
