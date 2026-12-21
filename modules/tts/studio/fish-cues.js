import { MODELS } from '../providers/fish/protocol.js';

// Keep insertable directions, the Agent's vocabulary and lyric stripping in
// sync. Free-form direction goes in context, outside the verbatim quote.
export const fishCues = {
    情绪: ['excited', 'happy', 'sad', 'angry', 'surprised', 'nervous', 'calm', 'relieved', 'embarrassed'],
    声线: ['whispering', 'soft tone', 'in a hurry tone', 'shouting', 'emphasis', 'voice breaking', 'low chest voice', 'vocal fry'],
    呼吸: ['inhale', 'exhale', 'shaky breath', 'gasping', 'panting', 'breathless', 'sighing', 'moaning', '换气'],
    动作: ['chuckling', 'laughing', 'sobbing', 'clear throat', 'yawning', 'coughing', 'groaning'],
    停顿: ['break', 'long-break'],
};
const known = new Set([...Object.values(fishCues).flat(), 'snoring', 'screaming', 'crying loudly', 'audience laughing',
    'background laughter', 'crowd laughing', 'forcing a smile', 'barely holding it together', 'shaky voice',
    'trembling voice', 'quivering voice', 'voiced', 'loud', 'exhausted', 'exhausted sigh']);
export const isFishCue = cue => known.has(cue.toLowerCase());
export const scopedFish = model => /^(?:drama-3|s3-pro)(?:-free)?$/i.test(model);
export const legacyCues = ['happy', 'sad', 'angry', 'excited', 'surprised', 'whispering', 'sighing', 'laughing'];

// This policy is applied only when preparing a NEW agent script. Other
// presets (notably free endpoints) never opt into paid models implicitly.
const savedModels = ['s2-pro', 's3-pro-free', 'drama-3'];
const extremes = ['剧烈喘息', '失控哭泣', '失声喊叫', '失控大笑'];
export const autoFish = (model, enabled) => enabled === true;

export function resolveFishModel(line, defaultModel) {
    if (MODELS.includes(line.fishOverride)) return line.fishOverride;
    return savedModels.includes(line.fishModel) ? line.fishModel : defaultModel;
}

export function fishDecision(item, narration) {
    if (!narration && item.fishModel === 'drama-3' && extremes.includes(item.fishReason)) {
        return { fishModel: 'drama-3', fishReason: item.fishReason };
    }
    return { fishModel: 's3-pro-free' };
}

export const directionLevel = value => ['light', 'normal', 'strong'].includes(value) ? value : 'normal';
const strengths = {
    light: '轻度。只在有明显语气、动作依据时补一个关键动作。',
    normal: '标准。每句主动找最自然的气口或重音，通常补 1–2 个动作，长句可在情绪转折时另加。',
    strong: '丰富。根据动作密度安排起音、转折、收尾，长句可有 2–4 处变化，短句也应有表现。不要机械堆叠。',
};
export function fishInstructions(model, automatic = false, director = true, strength) {
    const policy = automatic ? [
        '对每段 Fish 台词独立选择 fishModel。首要目标是保持原音，默认用 "s3-pro-free"，fishReason 留空。旁白、普通喜怒哀乐、轻笑、轻微颤音、耳语、单次吸气、叹息或停顿都用 s3-pro-free。',
        '只有原文明示角色失去正常发声能力、非常态表现贯穿本段时，才允许 "drama-3"，并从 ' + extremes.join('、') + ' 中选一个准确的中文值填入 fishReason。原文没有充分依据、只凭标点或你新增的表演标签，一律用 s3-pro-free。允许全篇都用 s3-pro-free。',
        '例如刚跑完仍喘到说不出整句，可选剧烈喘息。忍住眼泪、只是难过仍用 s3-pro-free。恢复正常说话后立即切回 s3-pro-free。非 Fish 角色不填这两个字段。',
    ] : [];
    if (model === 's1' && !automatic) return 'Fish Audio S1 使用圆括号。emotion 只选 ' + legacyCues.join('、') +
        ' 中的一项或留空，合成时自动加圆括号。context 留空，text 只放原词，不插入任何标签。';
    const scope = automatic || scopedFish(model);
    return [
        'Fish Audio ' + (automatic ? 'S3 Pro Free / Drama 3' : model || 'S3 Pro Free') + ' 仅用于该引擎的角色。先判断角色此刻想掩饰或表达什么，再找出语气改变的位置。',
        ...policy,
        '整句只选一个起始提示。单一情绪写 emotion（如 nervous），复杂表演写 context，二者不叠加。用简短英文舞台指示，字段内不写括号。合成器会把它放到句首的一对 [] 内。',
        '句中变化直接写进 text。把 [动作] 放在发生的位置，[emphasis] 紧贴重读词前，转折用 [break]，明显留白才用 [long-break]。标点已有节奏时不重复停顿。',
        '可选动作：' + Object.values(fishCues).map(group => group.filter(c => c !== 'moaning').map(c => '[' + c + ']').join('')).join('、') + '。不添加拟声词或人物名。',
        ...(director ? [
            '开启了声优导演补全，强度为' + strengths[directionLevel(strength)] + '不要只复制原文。表演必须直接写进 text 和每份对应译文，不应仅填 emotion、context 或 sounds。去掉动作后原词与标点不变。',
            '根据语境补足省去的非语言表演。刚停下奔跑时先 [inhale]，说不下去时句中 [panting]，平复时 [exhale]。恐惧时优先 [shaky breath]、[whispering] 或短暂停顿，突然受惊可用 [gasping]。普通对话可在犹豫、强调、忍笑处加自然动作。句中换气不需要再开启人声循环。',
            '例如喘着说“等一下，我跟不上了！”时，text 可用“[panting]等一下，[inhale]我跟不上了！”，英语译文可用“[panting]Wait,[inhale] I can’t keep up!”。译文须保留气口，按语义而非字符位置对齐。',
            '只有台词里本来写出的拟声字才照读。舞台动作不能变成新增台词，禁止额外起音、拟声字、音素或重复破折号。补全不改变选模型规则。',
        ] : ['已关闭导演补全，仅保留有明确原文依据的表演，不补省略的拟声或气口。']),
        scope ? '局部耳语只把对应原词包在 <whisper> 和 </whisper> 之间，之后恢复原声。整句耳语用 whispering。避免重复破折号、虚构拼音或音素。'
            : '只用方括号，整句耳语可写 emotion 为 whispering。不用尖括号、音素或其他引擎的标记。',
        '例如“我没事，真的。”在强作镇定时可输出 ' + JSON.stringify({
            text: scope ? '我没事，[shaky breath]<whisper>真的。</whisper>' : '我没事，[shaky breath]真的。',
            emotion: '', context: scope ? 'forcing a smile, voice breaking' : 'forcing a smile',
        }) + '。只示范表演字段。去掉新增标记后必须逐字还原原句，不能更改任何标点。',
    ].join('\n');
}
