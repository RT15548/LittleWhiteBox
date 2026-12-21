import { lyric, stripCues } from '../script.js';
import { directionLevel } from '../fish-cues.js';

const categories = new Set(['旁白', '话语', '心理', '合音', '环境']);

export function classify(item) {
    if (item?.type && !categories.has(item.type)) throw new Error('无法识别台词类别。');
    if (item?.type === '环境') return '环境';
    if (item?.type === '心理' || item?.thought === true || item?.thought === 'true') return '心理';
    if (item?.narration === true || item?.narration === 'true' || /^(?:旁白|narrator|narration)$/i.test(item?.speaker)) return '旁白';
    return item?.type || '话语';
}

function actions(text) {
    const list = [];
    for (const m of text.matchAll(/\[[^[\]\r\n]{1,180}\](?!\()/g)) {
        if (stripCues(m[0]) === '') list.push({ tag: m[0], at: m.index });
    }
    return list;
}

// Preserve cues the translator already placed. A missing cue can attach to
// a clause boundary, never to the middle of an arbitrary word or grapheme.
function restoreCues(source, target, existing) {
    const used = existing.map(a => a.tag.toLowerCase());
    const places = [];
    for (const m of target.matchAll(/\[[^\]\r\n]*\]|<[^<>\n]*>|[，。！？、；,.!?;…]+/gu)) {
        if (m[0].startsWith('[') || m[0].startsWith('<')) continue;
        const end = m.index + m[0].length;
        if (end < target.length && !/\d[,.]\d/u.test(target.slice(end - 2, end + 1))) places.push(end);
    }
    const nearest = ratio => {
        const ideal = ratio * target.length;
        return places.length ? places.reduce((a, b) => Math.abs(ideal - a) < Math.abs(ideal - b) ? a : b) : 0;
    };
    const inserts = [];
    for (const { tag, at } of actions(source).slice(0, 16)) {
        const found = used.indexOf(tag.toLowerCase());
        if (found >= 0) {
            used.splice(found, 1);
            continue;
        }
        const prefix = lyric(source.slice(0, at));
        const suffix = lyric(source.slice(at + tag.length));
        const ratio = prefix.length / (prefix.length + suffix.length);
        const pos = !prefix ? 0 : !suffix ? target.length : nearest(ratio);
        inserts.push({ tag, pos });
    }
    let restored = target;
    for (const { tag, pos } of inserts.reverse()) restored = restored.slice(0, pos) + tag + restored.slice(pos);
    if (/^<whisper>[^<>]+<\/whisper>$/i.test(source) && !/<whisper>/i.test(target)) restored = '<whisper>' + restored + '</whisper>';
    return lyric(restored) === lyric(target) ? restored : target;
}

const hints = [
    [/气喘|喘[着息气]|上气不接下气|大口呼吸|\bpanting\b/i, 'panting'],
    [/吸了?一?口气|深呼吸|吸气|倒吸|\binhale\b/i, 'inhale'],
    [/呼了?一?口气|松了?口气|呼气|\bexhale\b/i, 'exhale'],
    [/叹[了口气息]|ため息|\bsigh(?:s|ing)?\b/i, 'sighing'],
    [/颤[抖声]|哽咽|抽泣|泣不成声|\bshaky breath\b/i, 'shaky breath'],
    [/轻声|低声|耳语|悄声|小声|囁|ささや|속삭|\bwhisper(?:ing)?\b/i, 'whispering'],
    [/轻笑|忍笑|偷笑|笑着|笑道|\bchuckling\b/i, 'chuckling'],
];

// Keep the original words intact. Filter only performance directions supplied
// by the Agent, including a translated copy, never user-authored native tags.
const intimateDirection = /娇喘|呻吟|[哦噢]齁|おっ?ほ|\b(?:moan\w*|erotic|orgasm\w*|sensual|sexual\w*|oho)\b/i;
export const safeDirection = text => intimateDirection.test(text) ? '' : text;
export function cleanActions(text) {
    return text.replace(/\[[^[\]\r\n]{1,180}\](?!\()/g, m =>
        intimateDirection.test(m) && stripCues(m) === '' ? '' : m);
}

export function delivery(item, settings, type, engine, model, voice, stage) {
    if (settings.director === false || engine !== 'fish' || model === 's1') return {};
    const { text, originalText } = voice;
    const existing = actions(text);
    if (originalText) {
        const restored = restoreCues(originalText, text, existing);
        if (restored !== text) return { text: restored, directionSource: 'restored' };
    }
    if (existing.length || /<whisper>/i.test(text)) {
        return { directionSource: 'agent' };
    }
    if (type === '旁白') return {};
    const strength = directionLevel(settings.directorStrength);
    const evidence = [stage, item.context, item.emotion].filter(v => typeof v === 'string').join(' ');
    const cue = hints.find(([pattern]) => pattern.test(evidence))?.[1];
    if (cue && cue !== item.emotion && cue !== item.context) return { text: '[' + cue + ']' + text, directionSource: 'local' };
    if (strength !== 'light' && /^[^<[\]…]{1,18}(?:…{1,2}|\.{3})[^\s…。.]/u.test(text)) {
        return { text: text.replace(/…{1,2}|\.{3}/u, '$&[break]'), directionSource: 'local' };
    }
    if (strength === 'strong' && /[！!]{2,}$/u.test(text)) return { text: '[emphasis]' + text, directionSource: 'local' };
    return {};
}
