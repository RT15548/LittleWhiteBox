// This instruction belongs to the image request, not to the chat narrative.
export const NON_EXPLICIT_ILLUSTRATION_INSTRUCTION = `Plan a story moment and each character's visible state using the narrative, character and clothing references, world information, style, exclusions and requested edits.

The image service reviews the finished picture and accepts adult romance within these limits:
- Clothing: swimwear, bikinis, bras and panties, lace-trimmed camisoles and shorts, unbuttoned or slipped-off outer garments, bare-chested men.
- Contact: embraces, kisses on the lips, sitting on a partner's lap, cheek-to-cheek closeness, hands on the waist, hips, back, neck or face.
- Illustrated and anime styles reach these limits in any setting.
- Photorealistic water settings (beach, pool, hot spring, indoor or outdoor) allow a couple in swimwear to kiss on the lips.

Use the current story outfit over the character-library outfit. Keep the original clothing and contact unless they need adapting:
- In photorealistic non-water scenes, when swimwear, lingerie or nudity needs adapting: keep a kiss with a lace-trimmed camisole and shorts or a slipped outer layer over a camisole. To keep bedroom lingerie, drape an open shirt over the arms and show a cheek-to-cheek embrace with the partner in an open-collar shirt.
- Nudity becomes the closest clothing above for the style and setting, keeping removed outer layers off or slipped down the arms.
- Sex, touching breasts or genitals, and lying on top of a partner become the closest contact above, with blush, breathing and closeness carrying the intensity.
- Foot-focused intimacy becomes an embrace.
Describe only what is visible.
Reference images go directly to the image service. In this text-planning step you have the user's description and edit request, so specify the visual properties the request asks to retain or change.`;

const PREVIOUS_DEFAULTS = Object.freeze({
    topSystem: 'Frame each illustration around a specific moment the reader can recognize.',
    sceneRules: 'Choose a moment with a visible change in action, expression or setting. Let pose, distance and lighting carry the mood.',
    tagGuideContent: 'Write in natural sentences. Introduce the subject and action, then describe the framing, surroundings and light. For an edit, name what should stay the same and what should look different.',
    characterReferenceGuide: `Use each numbered character reference only for the named person's identity. Preserve their facial features, hair, age and proportions, following explicit changes in the story and the selected character form.
Render them in the requested style. Use the current scene for clothing, pose, expression, camera and setting. Do not copy the reference background or composition. Keep each person's features distinct.`,
    fieldDescriptions: '',
});

const compositionRules = `## 视角与构图
- 每张图定格一个瞬间。先找出动作、神情或环境中最值得看的变化，确定观众第一眼该看哪里，再选一个能看清它的镜头。
- 景别随焦点走。眼神和微表情用面部近景，手中物件可用局部特写，姿态和对话用半身中景。递接物品时让双方的手和物品同框，奔跑、跳跃等全身动作用全景，人与环境的尺度关系用远景。
- 平视侧拍能看清两人对视，过肩镜头突出对方的反应，俯拍交代桌面布局，仰拍突出高度。指定第一人称时，相机就是观察者的眼睛。观察者伸手参与互动时，可让手臂从画面边缘入镜。
- 多人同框写清谁在左、谁在右、谁靠近镜头，视线和手势指向谁。沿视线或运动方向留出空间，让前景避开关键表情和接触点。
- 按本次画幅 canvas 安排主体。竖幅可沿纵深错开人物，横幅可展开左右关系，方幅可围绕共同焦点形成紧凑构图。auto 时按主体排布选取景方向，双人贴近也适合竖构图。
- 连续配图随情节变化切换景别或机位，例如远景交代空间、中景呈现交接、近景捕捉反应。保持人物方位、道具和光源连贯，优先遵循用户指定的构图。

## 可见范围与光影
- 从相机位置检查裁切和遮挡。上半身取景只写腰部以上，背对镜头时只有回头才露出侧脸，闭眼时省去瞳色。动作有先后时只写定格的那一步。
- 沿用正文的时间、天气和光源。用光线方向、明暗或景深突出焦点，背景只保留能交代地点、距离和气氛的细节。`;

const drawingGuide = `用自然语言写出镜头里实际可见的画面。
- scene 写清景别、观察角度、主体在画面中的位置和视觉焦点，再交代环境与光线。把这些选择直接写进画面描述，省去构图理由。
- 例如递信时可写「平视侧拍的双人中景。两人分站画面左右，目光都落在画面中央交接的信封上。窗光照亮信封边缘，身后的书架轻微虚化。」
- characters 分别写每个人的衣着、动作和神情。互动时写清谁对谁做了什么，确保手势和视线与 scene 的站位吻合。
- 参考图改图时写清要保留和要改变的部分。局部修改沿用原图的机位、裁切和站位，除非用户要求重新构图。`;

const styleGuide = `## 画风适配
- 先读固定画风 styleRequest。原文会自动拼在绘图请求开头，请把画风落实到 scene 和 characters 的具体描写中，避免整段复述。未指定画风时沿用用户的画面要求。
- 分清人物、道具和环境各自的画法。例如「动漫人物、半写实背景」中，人物的脸、头发、手和衣褶都沿用动漫画法，半写实质感只用于指定的背景。用同一束光把两者联系起来。
- 按指定媒介表现同一细节。例如画窗边的人物，半厚涂插画可写「细线勾出发丝，暖色块柔和地铺在脸颊上」，摄影可写「窗光掠过脸颊，保留自然的皮肤纹理」。保留人物年龄和辨识特征，避免额外引入与画风冲突的质感。
- 核对取景和角色资料。固定外貌会自动拼入，正文未交代更换时，沿用已有配饰，避免给同一件饰物另写材质或颜色。服饰只补充镜头内可见的部分，半身镜头省略鞋袜。`;

const previousCharacterGuide = `Use each numbered character reference only to identify the named person. Preserve their face shape, feature spacing, eyes, nose, lips, apparent age and distinctive facial details. Keep each person's features distinct and respect the selected character form.
Reconstruct the same face from the viewpoint and head angle required by the current scene, even if the reference shows only one side. Infer newly visible features naturally.
Follow the scene for head and body orientation, gaze, expression, action and clothing. Do not copy the character reference's pose, outfit, camera angle, framing or background. Render in the requested style.`;

const characterReferenceGuide = `${previousCharacterGuide}
When several images show the same person, combine their facial details into one consistent identity across viewing angles.`;

const styleReferenceGuide = `Use the numbered artistic style references only for how the image is drawn. Match their line quality, brushwork, shading, color palette, lighting treatment and material rendering. Combine the shared qualities of multiple examples into one coherent style. Explicit written style directions take priority, including different treatments for people and backgrounds.
Use the current scene for subjects, clothing, poses, camera, composition and setting. Preserve the identities specified by character references. Do not copy people, objects, text or layouts from the style examples.`;

export const NATURAL_PROMPT_DEFAULTS = Object.freeze({
    ...PREVIOUS_DEFAULTS, sceneRules: compositionRules, tagGuideContent: `${drawingGuide}\n\n${styleGuide}`, characterReferenceGuide, styleReferenceGuide,
});

// Upgrade fields independently so edited and deliberately empty blocks survive.
export function normalizeNaturalPromptField(field, value) {
    if (value === PREVIOUS_DEFAULTS[field]) return NATURAL_PROMPT_DEFAULTS[field];
    if (field === 'characterReferenceGuide' && value === previousCharacterGuide) return characterReferenceGuide;
    if (field === 'tagGuideContent' && value === drawingGuide) return NATURAL_PROMPT_DEFAULTS.tagGuideContent;
    if (field !== 'fieldDescriptions') return value;
    if (!value.trim()) return value;
    let fields;
    try { fields = JSON.parse(value); } catch { return value; }
    if (fields?.['images[].scene'] !== 'A complete visible scene in natural language, including people, their appearance and actions, composition and visual style. This text is the image request.') return value;
    delete fields['images[].scene'];
    return Object.keys(fields).length ? JSON.stringify(fields, null, 2) : '';
}
