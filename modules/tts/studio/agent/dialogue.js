import { lyric, speechSource } from '../script.js';
import { autoFish, fishDecision } from '../fish-cues.js';
import { castFor, castKey, describedSpeaker, isGloss, learnedNames, listenersFor, sourceLanguage, speechText, voiceText, withRecentRoles } from './cast.js';
import { explicitSpeech } from './native.js';
import { classify, cleanActions, delivery, safeDirection } from './direction.js';
import { applySounds, soundsFor } from './sounds.js';
import { vocalScene } from './sound-policy.js';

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
    return projection(source, skipRanges).lines;
}

export function projectDialogue(source, skipRanges = [], characters = []) {
    return projection(source, skipRanges, characters);
}

function projection(source, skipRanges, characters) {
    source = speechSource(source);
    const mask = new Uint8Array(source.length);
    for (const re of opaque) {
        for (const match of source.matchAll(re)) mask.fill(1, match.index, match.index + match[0].length);
    }
    hideBlocks(source, mask);
    for (const range of skipRanges ?? []) if (range) markExcluded(source, mask, range);
    const native = characters ? explicitSpeech(source, mask, characters) : [];
    for (const re of markup) {
        for (const match of source.matchAll(re)) mask.fill(1, match.index, match.index + match[0].length);
    }
    for (const row of native) {
        mask.fill(2, row.start, row.end);
        // A plain name#CN_1 label is part of the explicit assignment too.
        if (!row.ref?.includes('#')) continue;
        const prefix = source.slice(Math.max(0, row.start - 120), row.start);
        const label = /[\p{L}\p{M}\d·・_ -]+#(?:[a-z]{2,3}_)?\d+\s*[:：]?\s*[“「『"‘]?$/iu.exec(prefix);
        if (label) mask.fill(2, row.start - label[0].length, row.start);
    }
    const lines = [];
    let text = '', offsets = [];
    function flush() {
        if (text.trim() && (!characters || /[\p{L}\p{N}]/u.test(text))) lines.push({ line: lines.length + 1, text, offsets });
        text = '';
        offsets = [];
    }
    for (let i = 0; i < source.length; i++) {
        if (source[i] === '\n' || mask[i] === 2) {
            if (text) flush();
        } else if (!mask[i] && source[i] !== '\r') {
            text += source[i];
            offsets.push(i);
        }
    }
    flush();
    return { lines, native };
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
    return { rows, names: value.names };
}

function findQuote(lines, quote, after) {
    for (const row of lines) {
        if (!row || row.offsets.at(-1) < after) continue;
        const startAt = after > row.offsets[0] ? row.offsets.findIndex(offset => offset >= after) : 0;
        const index = row.text.indexOf(quote, startAt);
        const context = row.text;
        if (index >= 0) return { context, start: row.offsets[index], end: row.offsets[index + quote.length - 1] + 1 };
        // A cue inserted at an English word boundary can leave a double space.
        const plain = quote.replace(/\s+/g, ' ');
        const positions = [];
        let compact = '';
        for (let i = startAt; i < row.text.length; i++) {
            const unit = /\s/.test(row.text[i]) ? ' ' : row.text[i];
            if (unit === ' ' && compact.endsWith(' ')) continue;
            compact += unit;
            positions.push(row.offsets[i]);
        }
        const compactStart = compact.indexOf(plain);
        if (compactStart >= 0) return { context, start: positions[compactStart], end: positions[compactStart + plain.length - 1] + 1 };
    }
    return null;
}

const clean = (value, limit) => typeof value === 'string'
    ? value.replace(/[[\]<>\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, limit) : '';

function invalidLine(line, reason, range) {
    return {
        type: '话语', invalid: reason, text: '', retryLine: line.line,
        start: range?.start ?? line.offsets[0], end: range?.end ?? line.offsets.at(-1) + 1,
    };
}

function perform(item, anchor, index, options) {
    const { characters, settings, provider, automatic, scene } = options;
    const { context, text, category, stage, ...range } = anchor;
    const narration = category === '旁白';
    const thought = category === '心理';
    const detected = sourceLanguage(lyric(text), item.language);
    const source = settings.languageMode === 'off' ? '' : detected;
    const name = (typeof item.speaker === 'string' ? item.speaker.trim() : '') || describedSpeaker(stage);
    const cast = narration ? [{ speaker: '' }] : castFor(item, name, characters, source, context, index);
    const speakers = cast.map(member => member.speaker);
    if (category === '合音' && cast.length < 2 && !item.speakers?.length) throw new Error('合音需要列出各位说话人。');
    const identity = { ...range, language: detected, cast: JSON.stringify(cast.map(castKey)) };
    // An adjacent bilingual gloss is not another utterance. In particular,
    // it does not need a reverse translation to the speaker's first language.
    if (isGloss(options.previous, identity, options.lines)) return;
    const type = cast.length > 1 ? '合音' : category === '合音' ? '话语' : category;
    const listeners = settings.avatarChain && !narration && !thought ? listenersFor(item, cast, characters) : {};
    const parts = cast.map(({ actor, speaker, voiceHint }) => {
        const engine = actor?.provider || provider;
        const voice = voiceText(item, actor, settings.languageMode, source, text, index, characters);
        let emotion = clean(item.emotion, 48), context = clean(item.context, 200);
        if (scene !== 'intimate') {
            emotion = safeDirection(emotion);
            context = safeDirection(context);
            voice.text = cleanActions(voice.text);
            if (voice.originalText) voice.originalText = cleanActions(voice.originalText);
        }
        const model = automatic && engine === 'fish' ? fishDecision(item, narration) : {};
        return {
            ...range, type: type === '合音' ? '话语' : type, narration, speaker, ...listeners, ...voice,
            emotion, context,
            ...(thought ? { thought: true } : {}),
            ...(actor?.id ? { roleId: actor.id } : {}),
            ...(voiceHint ? { voiceHint } : {}),
            ...delivery({ emotion, context }, settings, type, engine, model.fishModel || options.fishModel, voice, stage),
            ...model, ...(actor?.provider ? { provider: actor.provider } : {}),
        };
    });
    if (parts.length === 1) return { identity, row: parts[0] };
    return { identity, row: { ...range, ...listeners, type, speaker: '合唱', speakers, parts, text: parts[0].text } };
}

export function parseDialogue(raw, lines, {
    includeNarration = false, characters = [], provider = 'fish', model = '', fishModel = '', fishAuto, settings = {},
    recover = false, onIssues, onNames, recentCast,
} = {}) {
    characters = withRecentRoles(characters, recentCast);
    const automatic = autoFish(provider === 'fish' ? model : fishModel, fishAuto);
    const result = [], events = [], issues = [];
    const visited = new Set(), cursors = new Map();
    const numbered = new Map(lines.map(row => [row.line, row]));
    let after = 0, previous;
    function reject(line, reason, range) {
        if (!line) throw new Error(reason);
        visited.add(line.line);
        issues.push(invalidLine(line, reason, range));
    }
    const { rows: segments, names } = modelRows(raw);
    for (const [index, item] of segments.entries()) {
        let range;
        const number = item?.line;
        let line = numbered.get(typeof number === 'string' && /^\d+$/.test(number) ? Number(number) : number);
        try {
            const category = classify(item);
            const skip = (category === '旁白' && !includeNarration) || (category === '心理' && !settings.includeThoughts);
            if (category === '环境' && !settings.ambienceEnabled) continue;
            if (line && category !== '环境') visited.add(line.line);
            if (skip && !((item?.ambience || item?.sounds?.length) && settings.ambienceEnabled)) continue;
            const text = speechText(item?.text);
            const spoken = lyric(text);
            const cursor = category === '环境' ? 0 : line ? cursors.get(line.line) || 0 : after;
            const anchor = spoken && findQuote(number == null ? lines : [line], spoken, cursor);
            if (!anchor) throw new Error('第 ' + (index + 1) + ' 句无法对应原文，请检查最近请求中的行号与台词。');
            line ??= lines.find(row => row.offsets[0] <= anchor.start && row.offsets.at(-1) >= anchor.start);
            range = { start: anchor.start, end: anchor.end };
            const prefix = line.text.slice(0, line.offsets.indexOf(anchor.start));
            const scene = vocalScene(prefix.slice(-140) + spoken, settings);
            const sounds = soundsFor(item, settings, characters, scene);
            if (category === '环境' || skip) {
                if (sounds.length) events.push({ ...range, sounds, line, legacy: !Array.isArray(item.sounds) });
                continue;
            }
            visited.add(line.line);
            after = Math.max(after, anchor.end);
            cursors.set(line.line, anchor.end);
            const stage = prefix.split(/[”」』。！？]/u).at(-1).slice(-48);
            const performed = perform(item, { ...anchor, text, category, stage }, index + 1, {
                characters, settings, provider, automatic, previous, lines, scene, fishModel: provider === 'fish' ? model : fishModel,
            });
            if (!performed) continue;
            for (const part of performed.row.parts || [performed.row]) {
                if (!part.speaker || !part.voiceHint || part.roleId || characters.some(c => c.name === part.speaker)) continue;
                characters.push({ name: part.speaker, voiceHint: part.voiceHint });
            }
            if (sounds.length) events.push({ start: anchor.start, sounds, line, owner: performed.row });
            previous = performed.identity;
            result.push(performed.row);
        } catch (error) {
            reject(line || lines[index] || lines.at(-1), error.message, range);
        }
    }
    if (recover) {
        for (const line of lines) {
            if (visited.has(line.line) || /心想|暗想|心里|心中|心声|译文|翻译/.test(line.text)) continue;
            if (/(?:说|答|喊|问|道|[:：])\s*[“「『"][^”」』"]+[”」』"]/.test(line.text)) {
                reject(line, '第 ' + line.line + ' 行有对白未返回，请重试。');
            }
        }
    }
    if (!recover && !result.length && issues.length) throw new Error(issues[0].invalid);
    if (issues.length) onIssues?.(issues);
    const rows = [...result, ...issues].sort((a, b) => a.start - b.start);
    applySounds(events, rows, lines, settings);
    // The first cue can precede a temporary actor's first line. Resolve its
    // voice through the same chat-scoped cache as the later dialogue.
    for (const row of rows) for (const event of row.sounds || []) {
        if (!event.speaker || event.roleId) continue;
        const actor = characters.find(c => c.name === event.speaker);
        if (actor?.voiceHint) {
            event.voiceHint = actor.voiceHint;
            event.language = row.language;
        }
    }
    if (settings.languageMode !== 'off' && onNames) {
        const updates = learnedNames(names, result, characters);
        if (updates.length) onNames(updates);
    }
    return rows;
}
