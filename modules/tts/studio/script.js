import { createMessageVoiceRegex, replaceMessageVoiceMarkers } from '../tts-message-markup.js';
import { normalizeEmotion } from '../providers/doubao/emotion.js';
import { sha256 } from '../../../libs/js-sha256.mjs';
import { createDrawImageSlotRegex } from '../../draw/shared/image-marker-syntax.js';
import { isFishCue } from './fish-cues.js';
import { languageOf, rankedName, referenceOf } from './voices/languages.js';
import { quotationSpans, quoteOpeners, quoteClosers } from '../../../shared/quotation-spans.js';

export const digest = data => sha256(JSON.stringify(data));

// Draw inserts a block on its own line, or an inline marker. Project both
// onto the same text for the key, extraction, saved offsets and navigation.
// Leave unrelated whitespace, Markdown links and Fish performance cues intact.
export function speechSource(source) {
    if (!/\[image\s*:/i.test(source)) return source;
    const lines = source.split('\n');
    const result = [];
    for (const line of lines) {
        const clean = line.replace(createDrawImageSlotRegex(), '');
        if (clean !== line && !clean.trim()) continue;
        result.push(clean);
    }
    return result.join('\n');
}

// A Draw scene point can also be inside a paragraph. In that case the
// renderer surrounds the slot with TWO newlines. After removing the slot
// its line break is indistinguishable from a pre-existing sentence break.
// Fold that boundary only for identity, never in the text sent to the Agent.
const sentenceBreak = new RegExp(String.raw`([。！？!?….][${quoteClosers}】）》〉〕\]})'*_~～]*[ \t\u00a0]*)\r?\n`, 'g');
export const speechIdentity = source => speechSource(source).replace(sentenceBreak, '$1');

// Draft offsets belong to the layout used at extraction. Store only the
// ambiguous line endings, indexed in the folded text shared by both layouts.
export function speechBreaks(source) {
    const breaks = [];
    let removed = 0;
    for (const match of source.matchAll(sentenceBreak)) {
        const size = match[0].length - match[1].length;
        breaks.push([match.index + match[1].length - removed, size]);
        removed += size;
    }
    return breaks;
}

export function draftSource(source, breaks) {
    if (!breaks) return speechSource(source);
    const text = speechIdentity(source);
    const parts = [];
    let cursor = 0;
    for (const [at, size] of breaks) {
        parts.push(text.slice(cursor, at), size === 2 ? '\r\n' : '\n');
        cursor = at;
    }
    parts.push(text.slice(cursor));
    return parts.join('');
}
const messageKeys = new WeakMap();
function owner({ chatId, characterId, characters, groupId }) {
    // The Tavern changes characterId for each turn in a group. For a
    // one-to-one chat the avatar, not the roster position, owns the chat.
    const group = groupId != null && groupId !== '';
    return [chatId, group ? null : characters?.[characterId]?.avatar || characterId, groupId];
}
export const historyKey = context => digest(owner(context));
export function stableFloor({ messageId, message, chat }) {
    // A unique send date survives renumbering. Keep identical imported timestamps separate.
    const stable = message.send_date && chat && !chat.some((other, i) =>
        i !== messageId && other?.send_date === message.send_date);
    return stable ? null : messageId;
}
export function sourceKey(context, text) {
    const { message } = context;
    const ids = [...owner(context), stableFloor(context), message.swipe_id ?? 0, message.send_date];
    if (text !== undefined) return digest([...ids, text]);
    const old = messageKeys.get(message);
    if (old?.raw === message.mes && ids.every((id, i) => id === old.ids[i])) return old.key;
    const key = digest([...ids, speechIdentity(message.mes)]);
    messageKeys.set(message, { raw: message.mes, ids, key });
    return key;
}
// The two captures are also used by the host's inline badge renderer.
export const directivePattern = () => /\[tts:\s*([^\]\r\n]*)\]|\(tts:\s*(id\s*=[^)\r\n]*)\)/gi;
const wrapped = /<\/?vic\s*>/gi;
const eventTag = /^<\/?(?:whisper|laugh|sigh|breath|shout|break|pause|cry|soft|sing|giggle|yawn|cough|gasp|chuckle|sob|inhale|exhale)\s*\/?>$/i;
const bracket = /\[([^[\]\r\n]{1,180})\](?!\()/g;
const cueEn = /^(?:(?:deep|soft|short|long|slow|shaky|heavy|low|high|quiet|gentle|slight|quick|nervous|throaty|very)[ -])*(?:break|pause|whisper(?:s|ing)?|laugh(?:s|ing|ter)?|giggl(?:e|es|ing)|chuckl(?:e|es|ing)|sigh(?:s|ing)?|breath(?:s|ing|y|less)?|inhal(?:e|es|ing)|exhal(?:e|es|ing)|gasps?|panting|moaning|groaning|sobbing|crying|shouting|yelling|singing|cough(?:s|ing)?|yawn(?:s|ing)?|nervous|calm|softly|slowly|quietly|loudly|gently|trembling|cheerful|voice (?:breaking|cracking)|(?:chest )?voice|pitch|vocal fry)(?: (?:softly|quietly|heavily|loudly|gently))?$/i;
const cueZh = /^(?:(?:轻轻|缓缓|深深|急促|短暂|小声|低声|轻声|慢慢|微微|紧张|轻|深)地?)?(?:换气|呼气|吸气|喘气|喘息|呼吸|屏息|叹气|叹息|笑|轻笑|微笑|含笑|笑声|大笑|苦笑|哽咽|抽泣|哭腔|哭声|呜咽|颤抖|颤音|停顿|短停|长停|轻声|小声|低声|低语|耳语|轻柔|温柔|压低声线|放慢语速|加快语速|语速放慢|语速加快|语调上扬|坚定清晰|若有所思|平静|紧张|气声|咳嗽|清嗓|哈欠|惊呼|喊叫|低吼|兴奋|轻快|开心|惊讶|悲伤|愤怒|害羞|羞涩|温暖|低沉|沙哑|故作镇定)(?:地|着|一下|地说|着说|说|一声|片刻|\d+秒)?$/;
const isCue = value => value.split(/[,，、]/).every(part => {
    const cue = part.trim();
    return !!normalizeEmotion(cue) || isFishCue(cue) || cueEn.test(cue) || cueZh.test(cue) ||
        /^.{1,24}(?:的语气|的声音|的声线)$/.test(cue);
});

// A pair of brackets can also be an ordinary title, calculation or link.
// Only acting cues are removed from lyrics or moved into Gemini's Style.
export function stripCues(text, onCue) {
    return text.replace(bracket, (marker, value) => {
        const cue = value.trim();
        if (!isCue(cue)) return marker;
        onCue?.(cue);
        return '';
    });
}

export function lyric(text) {
    const speech = replaceMessageVoiceMarkers(speechSource(text), spoken => spoken).replace(directivePattern(), '');
    return stripCues(speech).replace(/<\/?[a-z][^<>\r\n]*>/gi, '').trim();
}

export function parseMarker(params, fish = false) {
    const values = new Map();
    for (const match of params.matchAll(/(?:^|[;；])\s*(\w+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^;；]*))/g)) {
        values.set(match[1].toLowerCase(), (match[2] ?? match[3] ?? match[4]).trim());
    }
    const engine = values.get('provider')?.toLowerCase();
    const raw = values.get('id') || '';
    const speaker = values.get('speaker') || '';
    const rank = (!engine || engine === 'fish' || fish) && referenceOf(raw || speaker, false);
    const provider = fish || rank ? 'fish' : (!engine || engine === 'volc' ? 'doubao' : engine);
    const ref = rank ? rankedName(rank.query, rank.rank, rank.language) : raw;
    return {
        provider, explicit: true, ref,
        speaker: rank ? (raw && speaker) || rank.query : speaker,
        emotion: values.get('emotion') || '', context: values.get('context') || '',
        language: rank?.language || languageOf(values.get('language') || values.get('lang')),
    };
}

// Mask in UTF-16 units so slice(start, end) refers to the exact original swipe.
const blank = value => '\x00'.repeat(value.length);
function spans(text, rules, requireEnd = false) {
    const output = [];
    for (const rule of rules || []) {
        const start = String(rule?.start || '').trim();
        const end = String(rule?.end || '').trim();
        if (!start && !end) continue;
        let at = 0;
        while (at < text.length) {
            const a = start ? text.indexOf(start, at) : 0;
            if (a < 0) break;
            const from = a + start.length;
            const b = end ? text.indexOf(end, from) : -1;
            if (b < 0 && (!start || (requireEnd && end))) break;
            const to = b < 0 ? text.length : b;
            at = b < 0 ? to : to + end.length;
            output.push({ a, from, to, after: at });
            if (!start || !end) break;
        }
    }
    return output;
}

function hidePrivate(source) {
    const text = source.replace(/<!--[\s\S]*?(?:-->|$)|\x60{3}[\s\S]*?(?:\x60{3}|$)|~~~[\s\S]*?(?:~~~|$)/g, blank);
    const units = text.split('');
    let tag, from, depth = 0;
    for (const m of text.matchAll(/<(\/?)(think|thinking|analysis|reasoning|thoughts?|cot|script|style|code|pre|details|status(?:bar)?|summary|metadata|memo|思考|思维链|状态栏|摘要)(?=[\s>])[^>]*>/gi)) {
        const name = m[2].toLowerCase();
        if (!depth) {
            if (m[1] || m[0].endsWith('/>')) continue;
            tag = name;
            from = m.index;
            depth = 1;
        } else if (tag === name) {
            if (!m[1]) depth++;
            else if (--depth === 0) units.fill('\x00', from, m.index + m[0].length);
        }
    }
    if (depth) units.fill('\x00', from);
    return units.join('');
}

function sections(source, config) {
    const text = hidePrivate(source);
    const search = text.replace(directivePattern(), blank).replace(createMessageVoiceRegex(), blank)
        .replace(bracket, (marker, value) => isCue(value.trim()) ? blank(marker) : marker);
    const units = text.split('');
    const visible = search.split('');
    for (const { a, after } of spans(search, config.skipRanges)) {
        units.fill('\x00', a, after);
        visible.fill('\x00', a, after);
    }
    const clean = units.join('').replace(/<\/?[a-z][^<>\r\n]*>/gi, tag => {
        if (/^<\/?vic\s*>$/i.test(tag) || eventTag.test(tag)) return tag;
        return /^(?:<br\b|<\/(?:p|div|li|h\d)>)/i.test(tag) ? '\n' + blank(tag.slice(1)) : blank(tag);
    });
    if (!config.readRangesEnabled) return [{ text: clean, offset: 0 }];

    // Read rules form a union. A skipped delimiter cannot start a read, and
    // adjacent intervals start with independent speaker and direction state.
    const keep = spans(visible.join(''), config.readRanges, true).sort((a, b) => a.from - b.from);
    const merged = [];
    for (const { a, from, to } of keep) {
        if (from >= to) continue;
        const last = merged.at(-1);
        if (last && from < last.to) last.to = Math.max(last.to, to);
        else merged.push({ a, from, to });
    }
    return merged.map(({ a, from, to }) => ({
        text: clean.slice(from, to), offset: from,
        // A quote selected as a read delimiter has already lost its label.
        // Keep only enough preceding text to resolve it, never to read aloud.
        beforeQuote: from === a + 1 && quoteOpeners.includes(clean[a]) ? clean.slice(Math.max(0, a - 64), a).replaceAll('\x00', '') : '',
    }));
}

function add(rows, part, offset, meta, cues = '') {
    const start = offset + part.length - part.trimStart().length;
    const end = offset + part.trimEnd().length;
    const text = cues + replaceMessageVoiceMarkers(part, spoken => spoken).trim().replace(/ {2,}/g, ' ');
    const words = lyric(text);
    if (!words || (meta.narration && !/[\p{L}\p{N}]/u.test(words))) return;
    rows.push({ ...meta, start, end, text });
}

const narratorName = '(?:旁白|叙述|narrator|narration)';
const narrators = new RegExp('^' + narratorName + '$', 'i');
const spokenVerb = /(?:轻声|低声|大声|小声|笑着|轻轻|缓缓|悄悄|冷冷|轻|低|反|追|回|又|继续|突然|高声|轻轻地|转身|回头)?(?:说|问|答|喊|叫|回应|回答|开口|补充|道)(?:道|着|了句)?$|\s+(?:said|says|asked|replied|whispered|shouted)$/i;
function canonicalName(name, characters) {
    return characters.find(c => c.name === name)?.name ||
        characters.find(c => c.aliases?.includes(name))?.name || name;
}

const labelSuffix = new RegExp(String.raw`([^\n，,。！!？?、；;${quoteOpeners}${quoteClosers}：:]{1,48}?)([：:]?)\*{0,2}\s*$`, 'u');
export function speakerLabel(prefix) {
    const label = labelSuffix.exec(prefix);
    if (!label) return;
    const phrase = label[1].trim().replace(/^\*+|\*+$/g, '').trim();
    return { phrase, start: label.index, colon: !!label[2] };
}

function quoteSpeaker(prefix, characters) {
    const label = speakerLabel(prefix);
    if (!label) return { speaker: '', narration: prefix };
    const { phrase } = label;
    const name = characters.some(c => c.name === phrase || c.aliases?.includes(phrase))
        ? phrase : phrase.replace(spokenVerb, '').trim();
    const speaker = canonicalName(name, characters);
    const known = characters.some(c => c.name === speaker);
    const explicit = narrators.test(speaker) || referenceOf(speaker, false);
    const hasVerb = phrase !== name;
    // Don't turn a narrative phrase or a pronoun into a paid directory lookup.
    if (!known && !explicit && (label.colon || !hasVerb || /^(?:他|她|我|你|它|有人|对方|大家|he|she|they|we|you|I)$/i.test(speaker)
        || /(?:看着|望着|对着|盯着|走到|转向)/.test(speaker)
        || !/^[\p{L}\p{M}\d·・_ -]{1,24}$/u.test(speaker))) return { speaker: '', narration: prefix };
    return { speaker, narration: hasVerb ? prefix : prefix.slice(0, label.start) };
}

const labelled = new RegExp(String.raw`^[ \t]*\*{0,2}(?<name>${narratorName}|[\p{L}][\p{L}\p{M}\d·・_ -]{0,23}#(?:[a-z]{2,3}_)?\d+)\*{0,2}[ \t]*[：:](?!\*{0,2}[ \t]*(?:\/\/|\[(?:voice|语音)\s*:))\*{0,2}(?<body>[^\r\n${quoteOpeners}]+)$`, 'u');
const bubbles = /\[(?:voice|语音)\s*:(?:(?<emotion>[^:\]\n]*):)?(?<speech>[^\]\n]+)\]/;
const dialoguePattern = new RegExp([labelled, bubbles].map(re => re.source).join('|'), 'dgimu');

function localTurns(text) {
    const turns = quotationSpans(text).map(({ start, end }) => ({
        from: start, to: end, range: [start + 1, end - 1],
    }));
    for (const match of text.matchAll(dialoguePattern)) {
        const { speech, body } = match.indices.groups;
        const { name } = match.groups;
        if (body && !narrators.test(name) && !referenceOf(name, false)) continue;
        turns.push({ from: match.index, to: match.index + match[0].length, range: speech ?? body, ...match.groups });
    }
    return turns.sort((a, b) => a.from - b.from);
}

// Match the body itself, rather than finding it again by text. Two
// identical replies (or a name repeated as dialogue) have distinct anchors.
function dialogue(rows, text, characters, includeNarration, selected, beforeQuote) {
    function spoken(start, end, speaker, emotion, cues) {
        const narrator = narrators.test(speaker);
        if (narrator && !includeNarration) return;
        const meta = narrator ? { narration: true } : { speaker };
        const rank = referenceOf(speaker, false);
        if (rank) Object.assign(meta, {
            speaker: canonicalName(rank.query, characters), provider: 'fish', explicit: true,
            ref: rankedName(rank.query, rank.rank, rank.language), language: rank.language || '',
        });
        if (emotion?.trim()) meta.emotion = emotion.trim().toLowerCase();
        add(rows, text.slice(start, end), start, meta, cues);
    }
    let prev = 0;
    for (const { from, to, range, name, emotion } of localTurns(text)) {
        if (from < prev) continue;
        let prefix = text.slice(prev, from);
        let cues = '';
        if (!name) {
            const last = /(?:(?:\[[^[\]\r\n]{1,180}\]|<[a-z][^<>\r\n]*>)[ \t]*)+$/i.exec(prefix);
            if (last && !lyric(last[0])) {
                cues = last[0].trim();
                prefix = prefix.slice(0, last.index);
            }
        }
        const { speaker, narration } = name ? { speaker: name, narration: prefix } : quoteSpeaker(prefix, characters);
        if (includeNarration) add(rows, narration, prev, { narration: true });
        spoken(range[0], range[1], speaker, emotion, cues);
        prev = to;
    }
    // A read delimiter may itself be the quote removed by sections().
    if (selected && !prev) {
        const { speaker } = quoteSpeaker(beforeQuote || '', characters);
        spoken(0, text.length, speaker);
    } else if (includeNarration) add(rows, text.slice(prev), prev, { narration: true });
}

export function parseScript(source, config = {}, characters = []) {
    const rows = [];
    if (typeof source !== 'string' || !source.trim()) return rows;
    source = speechSource(source);
    const local = config.studio?.mode === 'local';
    const includeNarration = !!config.studio?.includeNarration;
    const boundaries = new RegExp(directivePattern().source + '|' + wrapped.source, 'gi');
    for (const { text, offset, beforeQuote } of sections(source, config)) {
        const hasVic = /<vic\s*>/i.test(text);
        let meta, inside = false, prev = 0;
        function flush(to) {
            const raw = text.slice(prev, to);
            const first = rows.length;
            const part = raw.replaceAll('\x00', '');
            if (inside || (meta && (local || !hasVic))) add(rows, part, 0, meta || {});
            else if (local) dialogue(rows, part, characters, includeNarration, config.readRangesEnabled, prev === 0 && beforeQuote);
            else if (!hasVic) add(rows, part, 0, {});
            if (first === rows.length) return;
            const map = [];
            if (part.length !== raw.length) {
                for (let i = 0; i < raw.length; i++) if (raw[i] !== '\x00') map.push(i);
            }
            for (let i = first; i < rows.length; i++) {
                rows[i].start = offset + prev + (map[rows[i].start] ?? rows[i].start);
                rows[i].end = offset + prev + (map[rows[i].end - 1] ?? rows[i].end - 1) + 1;
            }
        }
        for (const m of text.matchAll(boundaries)) {
            flush(m.index);
            if (m[1] !== undefined || m[2]) meta = parseMarker(m[2] ?? m[1], Boolean(m[2]));
            else { inside = /^<vic/i.test(m[0]); meta = undefined; }
            prev = m.index + m[0].length;
        }
        flush(text.length);
    }
    return rows;
}
