// The director emits bounded choices. Only the user may replace the actual
// performance text in the library. Never execute markup from search metadata.
export const intimateCues = new Set(['panting', 'moan', 'intense', 'oho', 'mixed']);
export const presets = {
    breath: ['平静呼吸', '[calm steady breathing, soft inhale and exhale, close mic, no words] [inhale] [exhale] [break] [inhale] [exhale] [break] [inhale] [exhale] [break] [inhale] [exhale]'],
    panting: ['喘息', '[out of breath, quick uneven breathing, close mic, no words] [inhale] [panting] [break] [gasping] [exhale] [panting] [inhale] [shaky breath] [exhale] [sighing]'],
    moan: ['娇喘', '[soft breathy panting, gentle moaning, rhythmic breathing, close mic, no words] [inhale] [moaning] [exhale] [panting] [inhale] [moaning] [exhale] [panting] [inhale] [moaning] [exhale]'],
    intense: ['剧烈喘息 · 高潮', '[intense heavy panting, trembling gasps, ecstatic moaning, breathless climax, close mic, no words] [panting heavily] [gasping] [moaning] [inhale] [gasping] [moaning] [panting heavily] [exhale] [shaky breath] [sighing]'],
    oho: ['纯哦齁', '[deep throaty moaning, low chest voice, loud, voiced, vocal fry, no words] [inhale] 噢… おっほぉ… <|phoneme_start|>AO1 HH AO1<|phoneme_end|>！ [panting] おほっ… おっほぉっ… [inhale] 噢… <|phoneme_start|>OW1 HH OW1<|phoneme_end|>！ [moaning, breathless] おっほぉ… おほぉ… <|phoneme_start|>AO1 HH AO1<|phoneme_end|>… [exhale] [sighing]'],
    mixed: ['综合娇喘', '[rhythmic moaning, breathless, sharp staccato gasps, low chest voice, vocal fry, no words] [inhale] んんっ… 嗯… 啊っ… [panting] あっ、あっ、嗯啊… おぉっ！ [moaning, quivering voice] 噢… おぉぉっ… おっおぉぉ！ <|phoneme_start|>AO1 AO1<|phoneme_end|>… [panting heavily] ぅっ、あっ、嗯… 啊哈！ [shaky breath] 嗯嗯… [exhale] [sighing]'],
};
export const cues = Object.fromEntries(Object.entries(presets).map(([id, [label]]) => [id, label]));
export const roleCues = { fear: '恐惧呼吸 · 实录', ...cues };
export const soundPrompt = (cue, overrides) => String(overrides?.[cue] || presets[cue]?.[1] || '').trim();

export async function performLoop(request, voice, text, signal, fresh, model = 'drama-3') {
    if (!text || text.length > 800 || /(?:——){2}—|https?:\/\//i.test(text)) {
        throw new Error('请填写 1–800 字的表演提示，避免网址或连续长破折号');
    }
    if (!['drama-3', 's3-pro-free'].includes(model)) throw new Error('不支持的环境音模型');
    const api = await request({ text, ambient: true, fishOverride: model }, voice);
    if (api.model && api.model !== model) throw new Error('环境音模型与选择不符');
    return api.synthesize(signal, fresh);
}
