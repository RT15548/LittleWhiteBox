import { lyric } from '../script.js';
import { roleFor } from './cast.js';
import { assetVoice, builtinSound, isVocal, permitted, vocalScene } from './sound-policy.js';

const milliseconds = (n, max) => Number.isFinite(n) ? Math.max(0, Math.min(max, Math.round(n))) : 0;

// A catalog ordinal is scoped to this request. Neither track IDs nor asset
// IDs supplied by the model are used to address a local resource.
function sound(event, item, settings, characters, scene) {
    if (!event || (event.type && event.type !== '环境')) return;
    let kind = event.kind || (event.cue === 'stop' ? 'stop' : 'loop');
    if (!['loop', 'once', 'stop'].includes(kind)) return;
    const cue = kind === 'stop' ? 'stop' : event.cue;
    const library = settings.ambienceAssets || [];
    let asset, keyword;
    if (cue === 'asset') {
        if (!Number.isInteger(event.asset) || event.asset < 1) return;
        asset = library[event.asset - 1];
        if (!asset?.id) return;
    } else if (cue === 'search') {
        if (!settings.autoSearch || typeof event.keyword !== 'string') return;
        keyword = event.keyword.trim().replace(/ +/g, ' ').toLowerCase();
        if (!/^[a-z][a-z '-]{1,63}$/.test(keyword) || assetVoice({ name: keyword })) return;
        const builtin = builtinSound(keyword, settings);
        if (builtin) ({ keyword, kind } = builtin);
        else if (settings.remoteSounds === false) return;
    } else if (!isVocal(cue) && cue !== 'stop') return;
    const voice = asset ? assetVoice(asset) : isVocal(cue) && cue;
    const name = asset ? asset.speaker : voice ? event.speaker || item.speaker : cue === 'stop' ? event.speaker : '';
    if (voice && !permitted(voice, scene)) return;
    const actor = asset?.roleId && characters.find(c => c.id === asset.roleId);
    let role = actor ? { actor, speaker: actor.name } : undefined;
    if (!role && name) {
        if (typeof name !== 'string') return;
        try { role = roleFor(characters, name.trim()); } catch { return; }
    }
    const speaker = role?.speaker || '';
    const roleId = role?.actor?.id;
    if (voice && !speaker) return;
    if (isVocal(cue)) {
        asset = library.find(a => a?.id && a.cue === cue && (a.roleId ? a.roleId === roleId :
            a.speaker === speaker && characters.filter(c => c.name === speaker).length < 2));
        if (!asset && settings.autoGenerate === false) return;
    }
    const track = kind === 'once' ? 'effect' : speaker ? 'role:' + (roleId || speaker) :
        kind === 'stop' && event.track === 'effect' ? 'effect' : 'scene';
    let durationMs = milliseconds(event.durationMs, 3600000);
    // Let short effects play through their attack and tail. The user's
    // explicit trim in the manual sound editor bypasses this parser.
    if (kind === 'once') durationMs = 0;
    return {
        kind, track, cue, speaker, ...(roleId ? { roleId } : {}), ...(asset ? { assetId: asset.id } : {}),
        ...(keyword ? { keyword } : {}), offsetMs: milliseconds(event.offsetMs, 300000),
        durationMs, ...(voice ? { vocalScene: scene } : {}),
        anchor: typeof event.anchor === 'string' ? event.anchor.trim().slice(0, 80) : '',
    };
}

export function soundsFor(item, settings, characters, scene) {
    if (!settings.ambienceEnabled) return [];
    const events = Array.isArray(item.sounds) && item.sounds.length ? item.sounds : [item.type === '环境' ? item : item.ambience];
    return events.slice(0, 12).map(e => sound(e, item, settings, characters, scene)).filter(Boolean);
}

function legacy({ cue, speaker, roleId, assetId }) {
    if (cue === 'stop') return { type: '环境', cue };
    return { type: '环境', cue, speaker, ...(roleId ? { roleId } : {}), ...(assetId ? { assetId } : {}) };
}

// A narrator can specify the exact word that coincides with a knock. Use
// that word only if it actually occurs in the final spoken (possibly
// translated) text. Other standalone events prefer the nearest valid line.
const spokenAt = /(?:说到|念到|读到|喊到|唱到|讲到|说出|念出)\s*[“「『"]([^”」』"\n]{1,64})[”」』"]/gu;
function attach(event, action, candidates, nearest) {
    const explicit = action.kind === 'once' && !action.offsetMs
        ? Array.from(event.line.text.matchAll(spokenAt), m => m[1].trim()).filter(Boolean) : [];
    const anchors = [action.anchor, ...explicit].filter(Boolean);
    // A long stage direction before a quote can be closer to the preceding
    // paragraph in character count. Prefer the next quote on its own line.
    const row = event.owner || candidates.find(r => anchors.some(a => lyric(r.text).includes(a))) ||
        candidates.find(r => r.start >= event.start) || candidates.at(-1) || nearest;
    const plain = lyric(row.text);
    action.anchor = anchors.find(a => plain.includes(a)) || '';
    row.sounds ??= [];
    if (row.sounds.length >= 12) return;
    row.sounds.push(action);
    if (action.kind !== 'once' && action.cue !== 'search') row.ambience = legacy(action);
}

// Handle unambiguous stage directions even when the Agent returned just
// "stop rain" or omitted a non-spoken line. A spoken "close the door" is
// not itself the action. Each projected character is scanned only once.
const doorClose = /(?:门(?:砰[的地]?一声|吱呀一声|随即|缓缓|轻轻|猛地|被[^，。！？]{0,8})?(?:关上|合上|关闭)|(?:关上了?|合上了?|关闭了?|带上了?|摔上了?)(?:那扇|房|大|木|铁|屋)?门|关门声|door (?:slammed|closed|shut)|ドアが閉ま|문이 닫)/i;
const closeHeard = source => source.replace(/[“「『"][^”」』"]*(?:[”」』"]|$)/g, '').split(/[。！？；\n]/u)
    .some(stage => doorClose.test(stage) && !/并未|没有|没能|不要|别把|还没|即将|正要|打算|准备|车门|电梯|滑门|(?:not|never) |didn't/i.test(stage));
function completeScene(rows, lines, settings) {
    const voices = new Map();
    const door = settings.autoSearch && builtinSound('door close', settings);
    let index = 0, offset = 0;
    for (const row of rows) {
        let source = '';
        const end = row === rows.at(-1) ? Infinity : row.end;
        while (index < lines.length && lines[index].offsets[offset] < end) {
            const { text, offsets } = lines[index];
            const from = offset;
            while (offsets[offset] < end) offset++;
            source += text.slice(from, offset);
            if (offset < offsets.length) break;
            index++;
            offset = 0;
        }
        const cues = row.sounds || [];
        if (door && closeHeard(source) &&
            !cues.some(e => e.keyword === door.keyword || (e.assetId && e.kind === 'once' &&
                builtinSound(settings.ambienceAssets?.find(a => a.id === e.assetId)?.name, settings)?.keyword === door.keyword))) {
            (row.sounds ??= []).push({ kind: 'once', track: 'effect', cue: 'search', keyword: door.keyword,
                offsetMs: 0, durationMs: 0, speaker: '', anchor: '' });
        }
        if (voices.size && vocalScene(source, settings) !== 'intimate') {
            for (const [track, { speaker, roleId }] of voices) {
                if (!cues.some(e => e.track === track)) {
                    (row.sounds ??= []).push({ kind: 'stop', track, cue: 'stop', speaker, ...(roleId ? { roleId } : {}),
                        offsetMs: 0, durationMs: 0, anchor: '' });
                }
            }
            voices.clear();
        }
        for (const cue of cues) {
            if (cue.vocalScene && cue.kind === 'loop') voices.set(cue.track, cue);
            else voices.delete(cue.track);
        }
    }
}

export function applySounds(events, rows, lines, settings) {
    if (!settings.ambienceEnabled) return;
    const playable = rows.filter(row => !row.invalid);
    if (!playable.length) return;
    let next = 0;
    for (const event of events.sort((a, b) => a.start - b.start)) {
        while (next < playable.length && playable[next].start < event.start) next++;
        const before = playable[next - 1], after = playable[next];
        // Legacy standalone cues described a change before the next utterance.
        const closer = before && after && event.start - before.end < after.start - event.end;
        const nearest = !after || (!event.legacy && closer) ? before : after;
        const candidates = event.owner ? [] : playable.filter(row =>
            row.start >= event.line.offsets[0] && row.start <= event.line.offsets.at(-1));
        for (const action of event.sounds) attach(event, action, candidates, nearest);
    }
    completeScene(playable, lines, settings);
}
