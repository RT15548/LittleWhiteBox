import { builtinFor } from '../builtin-sounds.js';
import { intimateCues } from '../sound-presets.js';

// The scene must be grounded in the public source. A template, model field,
// asset title or generated emotion is never evidence of the scene.
const danger = /恐惧|害怕|惊恐|惊慌|惊吓|吓了一跳|惊魂|毛骨悚然|不寒而栗|屏(?:住|着)?(?:呼吸|气|息)|紧张得|别出声|别被发现|恐怖|怯え|息を(?:潜|殺|止)|겁에 질|숨을 죽|무서워|\b(?:afraid|terrified|frightened|fearful|held (?:his|her|their) breath)\b/i;
const adultScene = /成人亲密|成年人?[^。！？\n]{0,16}(?:亲密|情欲|床笫|性爱)|\b(?:adult intimacy|intimacy between adults|nsfw scene)\b|\bnsfw(?:场景|情节)|成人同士の(?:親密|性)|성인들의 친밀/i;
const excluded = /未成年|未满十八|儿童|小孩|中学生|小学生|미성년|\b(?:children|child|minor|underage|sfw)\b|非成人|非亲密|不含亲密|(?:非|不是|没有|不含|non-|not )\s*nsfw/i;
export const release = /解除警报|警报解除|脱离危险|危险(?:已经|已)?解除|松了(?:一)?口气|平复|放下心|恢复平静|缓过来|放松下来|安下心|原来是你|终于笑了|已经安全|安全了|次日|第二天|翌日|天亮|转场|场景切换|翌朝|안도|the next (?:day|morning)|all clear/i;

export function vocalScene(text, settings) {
    if (release.test(text)) return '';
    if (settings.intimateAmbience === true && adultScene.test(text) && !excluded.test(text)) return 'intimate';
    return '';
}

export const isVocal = cue => cue === 'fear' || cue === 'breath' || intimateCues.has(cue);
const privateVoice = /娇喘|喘息|呻吟|剧烈喘|低吟|[哦噢]齁|おっ?ほ|(?:moan|panting|orgasm|erotic|nsfw|oho)/i;
const breath = /呼吸|喘气|气息|寝息|숨소리|breath|gasp/i;

export function assetVoice(asset) {
    if (isVocal(asset?.cue)) return asset.cue;
    // Old imports may only have a filename, without a machine-readable cue.
    if (privateVoice.test(asset?.name)) return 'moan';
    if (breath.test(asset?.name)) return danger.test(asset.name) || /fear/i.test(asset.name) ? 'fear' : 'breath';
}

export function permitted(cue, scene) {
    return scene === 'intimate' && cue !== 'fear';
}

// Keep the catalog's original ordinals even when an entry is hidden.
export function visibleAssets(lines, settings) {
    const scenes = new Set(lines.map(line => vocalScene(line.text, settings)));
    return (settings.ambienceAssets || []).flatMap((asset, index) => {
        const cue = assetVoice(asset);
        if (cue && !Array.from(scenes).some(scene => permitted(cue, scene))) return [];
        const name = String(asset.name || '').split(/[?#]/, 1)[0].split(/[\\/]/).at(-1);
        return [{ asset: index + 1, name, speaker: asset.speaker, cue: asset.cue }];
    });
}

export function builtinSound(keyword, settings) {
    const mapped = builtinFor(keyword);
    return settings.builtinSounds?.find(b => b.keyword === (mapped?.keyword || keyword));
}
