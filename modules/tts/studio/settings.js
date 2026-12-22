import { button, el, field, guard, host, ib, icon, input, notify, row, select, small } from './ui.js';
import { engines, modelFor, models, settingsKey } from './engine.js';
import { autoFish } from './fish-cues.js';
import { normalizeSpeed as doubaoSpeed } from '../providers/doubao/speed.js';
import { updateLibrary, withDefault } from './voices/library.js';
import { defaultVoice, mountVoices, mountPicker } from './voices/index.js';
import { mountRecordings } from './recordings/index.js';
import { mountAgent, mountPrompts } from './agent/index.js';
import { clearDrafts } from './drafts.js';
import { readingMode, replyAction } from '../tts-config.js';
import { dragPanel } from './floating.js';
import { validModel, resolveApiBase } from '../providers/fish/protocol.js';
import { resolveApiBase as geminiBase } from '../providers/gemini/protocol.js';

import { historyKey } from './script.js';
import { cues, storeSound } from './ambience.js';
import { soundEditor } from './sound-editor.js';
import { soundPrompt, intimateCues } from './sound-presets.js';
import { builtinSounds, fearRecordings } from './builtin-sounds.js';
import { fetchPreview, searchSounds, soundKey, setSoundKey, rememberedSoundKey } from './freesound.js';


const pages = [
    ['audio', '朗读设置', '朗读'], ['users', '角色与音色', '角色'], ['scene', '场景 Agent', '抽取'],
    ['prompt', '提示词', '提示词'], ['library', '录音库', '录音'],
];
const section = (title, ...children) => el('section', 'section group', el('h3', '', title), ...children);

function toggle(label, checked, action) {
    const control = input('', 'checkbox');
    control.checked = checked;
    control.onchange = guard(async () => {
        control.disabled = true;
        try { await action(control.checked); }
        catch (error) { control.checked = !control.checked; throw error; }
        finally { control.disabled = false; }
    });
    return el('label', 'switch', control, label);
}

function ranges(title, saved, save) {
    const container = el('div', 'group');
    function add({ start = '', end = '' }) {
        const a = input(start, 'text', '起始标记');
        const b = input(end, 'text', '结束标记');
        const line = el('div', 'range-row', a, b, ib('close', '移除此区间', () => line.remove()));
        container.append(line);
    }
    for (const rule of saved || []) add(rule);
    return el('div', 'group', row(el('b', '', title), button('添加区间', () => add({}))), container,
        button('保存' + title, async () => {
            const rules = Array.from(container.children, line => ({ start: line.children[0].value.trim(), end: line.children[1].value.trim() }));
            await save(rules.filter(r => r.start || r.end));
            notify('已保存' + title);
        }));
}

function connection(ctx, provider, switchView) {
    const { getConfig, save, preferences, advanced, transport, provider: current, open } = ctx;
    const config = getConfig();
    const key = settingsKey(provider);
    const settings = config[key] || {};
    const fields = new Map();
    let routing;
    const controls = el('div', 'columns');
    function add(name, title, widget, hint) {
        fields.set(name, widget);
        controls.append(field(title, widget, hint));
    }
    const engineSwitch = el('div', 'tabs');
    for (const engine of engines) {
        const b = button(engine.label, () => switchView(engine.id), '', engine.id === provider ? 'chosen' : '');
        b.setAttribute('aria-pressed', String(engine.id === provider));
        engineSwitch.append(b);
    }
    const secret = name => input(settings[name], 'password', '未配置');
    if (provider === 'doubao') {
        add('appId', 'App ID', input(settings.appId));
        add('accessKey', 'Access Key', secret('accessKey'));
        add('seed3ApiKey', 'Seed 3.0 API Key', secret('seed3ApiKey'));
        add('emotionScale', '情绪强度', select(['1', '2', '3', '4', '5'], settings.emotionScale ?? 5));
    } else {
        const list = models[provider] || [];
        const model = modelFor(provider, config);
        const custom = input(list.includes(model) ? '' : model, 'text', '自定义模型 ID');
        const choices = list.map(id => id === 's3-pro-free' ? [id, 'S3 Pro Free'] : id);
        const modelChoice = select([...choices, ['custom', '其他模型…']], list.includes(model) ? model : 'custom', value => {
            custom.hidden = value !== 'custom';
            if (routing) routing.checked = autoFish(value);
        });
        custom.hidden = modelChoice.value !== 'custom';
        add('apiKey', 'API Key', secret('apiKey'));
        add('connection', '请求路径', select([['direct', '浏览器直连'], ['server', '酒馆服务端转发']], settings.connection || 'direct'));
        add('model', '模型', modelChoice);
        controls.children[2].append(custom);
        fields.set('custom', custom);
        add('baseUrl', 'API 地址', input(settings.baseUrl, 'url', '留空使用官方地址'));
        if (provider === 'fish') {
            routing = input('', 'checkbox');
            routing.checked = autoFish(model, config.studio?.fishAuto);
        }
        if (provider === 'gemini') add('speechApi', '语音协议', select([['auto', '根据地址选择'], 'generateContent', 'interactions'], settings.speechApi || 'auto'));
    }
    const initialSpeed = provider === 'doubao' ? doubaoSpeed(settings.speechRate) : Number(settings.speed) || 1;
    const speed = input(initialSpeed, 'number');
    speed.step = '0.01'; speed.min = '0.5'; speed.max = '2';
    add(provider === 'doubao' ? 'speechRate' : 'speed', '合成语速', speed);
    if (provider === 'doubao') controls.append(row(button('恢复 1×', () => { speed.value = '1'; }),
        small('保存后用于新录音。已有录音可重生成，播放倍速单独调节。')));
    async function persist() {
        const patch = Object.fromEntries([...fields].map(([name, control]) => [name, control.value.trim()]));
        if (patch.model === 'custom') patch.model = patch.custom;
        delete patch.custom;
        if (provider === 'fish') {
            if (!validModel(resolveApiBase(patch.baseUrl, patch.connection === 'server'), patch.model)) {
                throw new Error('官方地址请选择列表中的模型。自定义模型需要兼容地址。');
            }
        }
        if (provider === 'gemini') {
            geminiBase(patch.baseUrl);
            if (!patch.model) throw new Error('请填写模型 ID');
        }
        if (!speed.value.trim() && !speed.validity?.badInput) {
            speed.value = '1';
            patch[provider === 'doubao' ? 'speechRate' : 'speed'] = '1';
        }
        if (!speed.checkValidity() || !speed.value) throw new Error('合成语速范围为 0.5 到 2');
        for (const name of ['speed', 'speechRate', 'emotionScale']) if (name in patch) patch[name] = Number(patch[name]);
        await save(c => ({
            [key]: { ...c[key], ...patch },
            ...(routing ? { studio: { ...c.studio, fishAuto: routing.checked } } : {}),
        }));
    }
    const voice = defaultVoice(provider, config);
    const voiceName = voice.name || voice.voiceId || (provider === 'fish' ? '服务默认' : '选择音色');
    const example = input(config.studio?.sample || '欢迎回来，今天想听谁的故事？');
    example.setAttribute('aria-label', '试听台词');
    const status = el('span', 'muted', '');
    return section('语音引擎', engineSwitch,
        row(current() === provider ? el('span', 'chip', '默认引擎') : button('设为默认引擎', async () => {
            await persist(); await preferences({ provider }); switchView(provider);
        }), small(provider === 'doubao' ? '试用音色无需密钥，复刻音色请核对资源。' : '只影响未指定引擎的台词。')),
        controls,
        routing ? el('div', 'group',
            el('label', 'switch', routing, '允许 Agent 为强烈情绪选用 Drama 3'),
            small('开启后，新台本常规使用 S3 Pro Free，仅剧烈喘息、失控哭喊等使用付费 Drama 3。关闭时使用上方固定模型，已有台本保留原选择。')) : null,
        row(button('保存连接', async () => { await persist(); status.textContent = '已保存'; }, '', 'primary'),
            button(provider === 'doubao' ? '火山引擎音色与高级设置' : '高级设置', async () => { await persist(); await advanced(provider); }, 'settings'), status),
        el('hr', ''), row(el('b', '', '默认音色'), button(voiceName, () => open('picker', { provider, ...voice }), 'users')),
        example, row(button('保存并试听', async () => {
            await persist();
            await transport.preview({ ...defaultVoice(provider, getConfig()), text: example.value, provider });
        }, 'play'), button('停止', transport.stopPreview, 'stop')));
}

function readingOptions(prefs, preferences) {
    function number(key, label, fallback, min, max, step) {
        const box = input(prefs[key] ?? fallback, 'number');
        Object.assign(box, { min, max, step });
        box.onchange = guard(async () => {
            if (!box.value || !box.checkValidity()) {
                box.value = prefs[key] ?? fallback;
                throw new Error(label + '范围为 ' + min + ' 至 ' + max);
            }
            await preferences({ [key]: Number(box.value) });
        });
        return field(label, box);
    }
    return el('details', 'section', el('summary', '', '跟读节奏与心理混响'),
        el('div', 'group',
            field('句间播放', select([['auto', '自动 · 跟随阅读'], ['manual', '手动 · 每句等待'], ['continuous', '连播 · 不等待']],
                prefs.pacing || 'auto', pacing => preferences({ pacing }))),
            toggle('按正文可见位置跟读', prefs.followViewport !== false, followViewport => preferences({ followViewport })),
            small('自动模式下，下一句进入可见区域后再播放。关闭定位或无法定位时按中间的旁白字数计时。点击播放可跳过等待。'),
            el('div', 'columns', number('readingSpeed', '阅读速度（字/分）', 480, 60, 3000, 10),
                number('readingDelay', '入屏后等待（秒）', 2, 0, 10, 0.5)),
            number('thoughtReverb', '心理混响（%，0 为关闭）', 25, 0, 100, 1),
            small('在「场景 Agent」中开启心理描写。混响在本机处理，回放时应用，无需重新合成。')));
}

async function sounds(root, ctx, index) {
    const { ambience, signal, characters, getConfig, transport } = ctx;
    const prefs = getConfig().studio?.ambience || {};
    const roles = characters();
    const owner = select([['', '通用场景'], ...roles.map(c => [c.id, [c.group, c.name].filter(Boolean).join(' / ')])], '');
    const cue = select(Object.entries(cues).map(([id, label]) => [id, intimateCues.has(id) ? label + ' · 成人' : label]), 'breath');
    const actor = () => ({ speaker: roles.find(c => c.id === owner.value)?.name || '', roleId: owner.value });
    const timeline = el('div', 'group'), live = el('div', 'group');
    const library = el('div', 'group');
    const status = small('');
    let previous;
    const update = () => {
        const state = ambience.state;
        status.textContent = state.message || (!state.enabled ? '环境音已关闭' : !state.live.length ? '等待朗读或场景指令' : '正在使用 · ' + state.live.length + ' 轨');
        const key = JSON.stringify(state.live.map(t => [t.id, t.assetId, t.muted]));
        if (key === previous) return;
        previous = key;
        live.replaceChildren(...state.live.map(t => {
            const level = input(t.level, 'range');
            level.min = '0'; level.max = '1'; level.step = '.01';
            level.oninput = () => ambience.trackVolume(t.id, +level.value);
            return row(field(t.name + (t.muted ? ' · 本人说话，已停播' : ''), level), ib('stop', '停止本轨', () => ambience.stopTrack(t.id)));
        }));
    };
    signal.addEventListener('abort', ambience.subscribe(update), { once: true });
    update();
    const listen = (item, title = '试听') => button(title, async () => {
        const blob = await ambience.read(item.id, signal);
        if (!signal.aborted) return transport.preview(blob);
    }, 'play');
    const saveLoop = async a => {
        const data = await ambience.exportLoop(a, signal);
        signal.throwIfAborted();
        const anchor = document.createElement('a');
        const url = URL.createObjectURL(data);
        anchor.href = url;
        anchor.download = a.name + '-循环.wav';
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
    };
    const refresh = async () => {
        const items = [...builtinSounds, ...await ambience.library()];
        if (signal.aborted) return;
        timeline.replaceChildren(soundEditor(ctx, index, items));
        if (Number.isInteger(index)) timeline.scrollIntoView({ block: 'start' });
        library.replaceChildren(...items.filter(a => !builtinSounds.includes(a)).map(a => el('div', 'section group', el('strong', '', a.name),
            small([a.speaker || '通用', a.model, a.author, a.license].filter(Boolean).join(' · ')),
            a.prompt ? el('details', 'section', el('summary', '', '本次实际提示'), small(a.prompt)) : null,
            a.url ? link(a) : null, row(
                listen(a),
                a.model ? ib('download', '下载无缝循环 WAV', () => saveLoop(a)) : null,
                button(ambience.isPinned(a.id) ? '循环中' : '固定循环', async () => { await ambience.choose(a); await refresh(); }),
                ib('delete', '删除音效', async () => {
                    if (confirm('从本机音效库删除这条音效？')) { await ambience.remove(a.id); await refresh(); }
                })))));
        if (items.length === builtinSounds.length) library.append(small('暂无自存素材。上方内置音效可直接使用。'));
    };
    function link(a, label = 'Freesound · ' + a.author) {
        const anchor = el('a', 'muted', label);
        anchor.href = a.url;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        return anchor;
    }
    const credits = [...builtinSounds, ...fearRecordings].filter(item => item.credit).map(({ name, credit }) => {
        const label = [name, credit.author, credit.license].filter(Boolean).join(' · ');
        return /^https:\/\/(?:www\.)?freesound\.org\/(?:people\/[^/?#]+\/sounds|s)\/\d+\/?$/i.test(credit.url)
            ? link(credit, label) : small(label);
    });
    const file = input('', 'file');
    file.accept = 'audio/*';
    file.multiple = true;
    file.onchange = guard(async () => {
        for (const f of file.files) {
            if (!f.type.startsWith('audio/')) throw new Error('请选择音频文件');
            await storeSound({ name: f.name, ...actor() }, f, signal);
        }
        file.value = '';
        await refresh();
    });
    const templates = () => getConfig().studio?.ambience?.templates || {};
    const text = input(soundPrompt(cue.value, templates()), 'textarea');
    text.rows = 4;
    const controls = el('div', 'group');
    const changeCue = () => { text.value = soundPrompt(cue.value, templates()); };
    cue.onchange = changeCue;
    const model = select([['drama-3', 'Drama 3 · 付费'], ['s3-pro-free', 'S3 Pro Free']], prefs.loopModel || 'drama-3', async loopModel => {
        await ambience.configure({ loopModel });
        refreshLabel();
    });
    const duration = input(prefs.loopSeconds || 24, 'number'), fade = input(prefs.crossfade || .75, 'number');
    duration.min = 15; duration.max = 35; fade.min = .5; fade.max = 1; fade.step = .05;
    const saveTemplate = async () => {
        if (!duration.checkValidity() || !fade.checkValidity() || !text.value.trim() || text.value.length > 800 ||
            +duration.value < 15 || +fade.value < .5) throw new Error('循环长度 15–35 秒，接缝淡化 0.5–1 秒，提示不超过 800 字');
        await ambience.configure({ templates: { ...templates(), [cue.value]: text.value.trim() }, loopSeconds: +duration.value, crossfade: +fade.value });
        notify('本档提示和循环设置已保存');
    };
    const make = button('生成并保存 · Drama 3（付费）', async () => {
        make.disabled = true;
        try {
            if (!owner.value) throw new Error('请先在「音效归属」选择已绑定 Fish 的角色');
            await saveTemplate();
            const entry = await ambience.generate({ ...actor(), cue: cue.value, prompt: text.value, model: model.value }, signal, true);
            if (signal.aborted) return;
            await refresh();
            notify(entry.name + ' 已入库，下方可试听或下载');
            library.scrollIntoView?.({ block: 'nearest' });
        }
        finally { make.disabled = false; }
    });
    function refreshLabel() {
        const label = model.value === 'drama-3' ? '生成并保存 · Drama 3（付费）' : '生成并保存 · S3 Pro Free';
        make.textContent = make.title = label;
        make.setAttribute('aria-label', label);
    }
    refreshLabel();
    controls.append(field('选择档位', cue), field('环境人声模型', model),
        field('纯语气提示词 · 可只填动作', text, '支持无字呼吸、音素和中日混写。改词后点生成会制作新素材。'),
        row(button('恢复本档示例', () => { text.value = soundPrompt(cue.value); }), button('保存本档提示', saveTemplate)),
        el('div', 'columns', field('循环秒数', duration), field('淡化秒数', fade)), make);
    const token = input(soundKey(), 'password'), query = input('', 'search', '例如 rain、forest');
    const remember = input('', 'checkbox');
    remember.checked = !!rememberedSoundKey();
    const persistToken = () => setSoundKey(token.value, remember.checked);
    const results = el('div', 'group');
    const find = button('搜索音效', async () => {
        find.disabled = true;
        persistToken();
        try {
            const list = await searchSounds(query.value, soundKey(), signal);
            if (signal.aborted) return;
            results.replaceChildren(...list.map(a => el('div', 'section group', el('strong', '', a.name),
                link(a), small(a.duration + ' 秒 · ' + a.license), row(
                    button('试听', async () => transport.preview(await fetchPreview(a, signal)), 'play'),
                    button('导入预览版', async () => {
                        await storeSound({ ...a, ...actor() }, a, signal);
                        await refresh();
                        notify('音效已存到本机');
                    })))));
            if (!list.length) results.append(small('未找到音效'));
        } finally { find.disabled = false; }
    });
    const follow = toggle('跟随朗读', ambience.state.enabled, enabled => ambience.configure({ enabled }));
    const own = field('音效归属', owner, '导入为通用场景音，或先选角色再导入、制作专属人声。');
    const linkAuto = toggle('允许 Agent 联网补充音效', !!prefs.autoSearch, async autoSearch => {
        if (autoSearch && !token.value.trim()) throw new Error('请先填写 Freesound API Key');
        persistToken();
        await ambience.configure({ autoSearch });
    });
    root.append(el('div', 'group',
        section('多轨环境音', row(follow, button('恢复场景自动切换', async () => { await ambience.choose(null); await refresh(); })), status, live,
        small('开启后自动配雨、风、雷和敲门、开门、关门声，无需密钥。已有楼层请重新抽取。氛围音持续到替换或停止，短音效只响一次。')),
        timeline,
        el('details', 'section', el('summary', '', '内置音效 · 免密钥试听'),
            el('div', 'group', ...builtinSounds.map(a => row(small(a.name), listen(a))))),
        section('呼吸与角色循环',
            row(el('strong', '', '恐惧呼吸'), ...fearRecordings.map(a => listen(a, a.id === 'fear:female' ? '试听女声' : '试听男声'))),
            small('门声和恐惧呼吸均为离线实录。呼吸使用真人录音，不克隆角色声线。人物开口时淡出停播，说完再淡入。'),
            el('details', '', el('summary', '', 'Freesound 实录来源'), el('div', 'group', ...credits)),
            toggle('允许成人亲密场景自动配人声', !!prefs.intimateAmbience, intimateAmbience => ambience.configure({ intimateAmbience })),
            small('普通场景不自动播放呼吸声，包括恐惧和屏息。仅开启此项且原文明示成人亲密场景时才自动配人声。手动指定的素材优先。'),
            own,
            toggle('缺少角色音效时自动生成', !!prefs.generate, generate => ambience.configure({ generate })),
            small('按角色复用已有素材，缺失时使用所选模型。Drama 3 会计费，平静呼吸也可能带亲密语气。'),
            controls),
        el('details', 'section', el('summary', '', 'Freesound · 可选联网扩展'),
            el('div', 'group', field('API Key', token, '默认只在本页记忆。仅向 Freesound 提交密钥及关键词。'),
                row(el('label', 'switch', remember, '在本机记住密钥'), button('保存密钥', () => { persistToken(); notify('密钥设置已更新'); })),
                linkAuto, small('自动搜索会选取预览版并存到本机。关闭后仍可使用内置音效与本机素材。'),
                field('搜索词', query), find, small('使用前请核对作者及许可。'), results)),
        section('音效库', field('导入本地音频', file), small('仅本机保存。抽取时提供最近 64 条可用音效的名称和归属，不上传音频。'), library)));
    const followBox = follow.querySelector('input');
    signal.addEventListener('abort', ambience.subscribe(() => { followBox.checked = ambience.state.enabled; }), { once: true });
    return refresh();
}

function home(root, ctx) {
    const { provider, getConfig, preferences, save, open } = ctx;
    const config = getConfig();
    const prefs = config.studio || {};
    const mode = readingMode(prefs);
    const picked = mode === 'agent';
    const main = el('div', 'group');
    function switchView(id) { main.replaceChildren(connection(ctx, id, switchView)); }
    const legacy = mode === 'legacy';
    if (legacy) {
        const engine = engines.find(item => item.id === ctx.native);
        main.append(section('当前引擎 · ' + engine.label, button('进入原版设置', () => ctx.advanced(ctx.native), 'settings', 'primary')));
    } else switchView(ctx.view || provider());
    const method = select([['agent', '智能拉取 · 场景 Agent（默认）'], ['script', '原生标记 · 多引擎混读'], ['local', '本地规则 · 对话识别'], ['legacy', '原版单引擎 · 流式播放']], mode,
        async value => { await preferences({ mode: value }); open('audio'); });
    method.setAttribute('aria-label', '朗读方式');
    const actions = [['manual', '手动开始'], ...(!legacy ? [['prepare', '只准备台词']] : []), ['play', '自动朗读新回复']];
    const after = select(actions, replyAction(prefs), async value => {
        after.disabled = true;
        try { await ctx.setReply(value); }
        finally { after.value = replyAction(getConfig().studio); after.disabled = false; }
    });
    after.setAttribute('aria-label', '收到新回复');
    const scenes = el('div', 'tabs');
    const narration = toggle('包含旁白', !!prefs.includeNarration, async includeNarration => {
        await preferences({ includeNarration });
        paintScenes();
    });
    const rhythm = readingOptions(prefs, async patch => {
        await preferences(patch);
        paintScenes();
    });
    function paintScenes() {
        const current = getConfig().studio;
        for (const item of scenes.children) {
            const story = item.dataset.pacing === 'continuous';
            item.setAttribute('aria-pressed', String(!!current.includeNarration === story && current.pacing === item.dataset.pacing));
        }
        narration.querySelector('input').checked = !!current.includeNarration;
        rhythm.querySelector('select').value = current.pacing || 'auto';
    }
    if (picked || mode === 'local') {
        for (const [label, pacing] of [['听故事', 'continuous'], ['边看边听', 'manual']]) {
            const option = button(label, async () => {
                await preferences({ includeNarration: pacing === 'continuous', pacing });
                paintScenes();
            }, pacing === 'continuous' ? 'audio' : 'prompt');
            option.dataset.pacing = pacing;
            scenes.append(option);
        }
        paintScenes();
    }
    const read = section('朗读方式', method,
        small(({ script: '可直接朗读正文。使用 <vic> 包裹台词时只读台词。', local: '本地识别引号、角色名和语音标记。', agent: 'Agent 阅读可读正文，只标注重点。遗漏会自动补充，切换旁白和心声复用新台本。分析、补充和语音合成都可能计费。', legacy: '使用扩展主菜单选定的引擎及原版播放队列。' })[mode]),
        picked ? button('配置场景 Agent', () => open('scene'), 'scene') : null,
        scenes.childElementCount ? scenes : null,
        field('收到新回复', after),
        !legacy ? row(button('环境音效库', () => open('sounds'), 'audio'),
            toggle('句末播放键', prefs.inline !== false, inline => preferences({ inline })),
            toggle('点句只读一句', prefs.inlineSingle !== false, inlineSingle => preferences({ inlineSingle }))) : null,
        scenes.childElementCount ? row(narration, picked ? toggle('抽取失败时用本地规则', !!prefs.fallback, fallback => preferences({ fallback })) : null) : null,
        row(toggle('楼层播放键', config.showFloorButton, showFloorButton => save({ showFloorButton })),
            toggle('悬浮播放器', config.showFloatingButton, showFloatingButton => save({ showFloatingButton })),
            mode !== 'legacy' ? toggle('底部播放条', !!prefs.bottomBar, bottomBar => preferences({ bottomBar })) : null),
        legacy ? null : row(
            toggle('预取下一句（可能计费）', prefs.prefetch === true, prefetch => preferences({ prefetch })),
            toggle('导出歌词', prefs.lyrics !== false, lyrics => preferences({ lyrics }))),
        mode !== 'legacy' ? row(toggle('均衡音量', prefs.normalize !== false, normalize => preferences({ normalize })),
            small('逐句调整播放和合并 WAV 的响度。分段下载与录音原件保持原声。')) : null);
    const rules = el('details', 'section', el('summary', '', '区间与本地台本'),
        el('div', 'group', picked ? small('智能拉取只应用跳过区间，忽略只读区间。') :
            toggle('只朗读匹配区间', config.readRangesEnabled, readRangesEnabled => save({ readRangesEnabled })),
        !picked ? ranges('只读区间', config.readRanges, readRanges => save({ readRanges })) : null,
        ranges('跳过区间', config.skipRanges, skipRanges => save({ skipRanges })),
        small('本机保留最近 500 份台本与编辑。原聊天和录音独立保存。'),
        button('清除本机台本', async () => {
            if (!confirm('清除本机全部抽取结果与手动编辑？下次播放需要重新抽取。')) return;
            ctx.transport.stop(true); await clearDrafts(); ctx.clearHistory(); notify('已清除台本');
        })));
    const syntax = el('details', 'section', el('summary', '', '混读标记示例'),
        el('div', 'group', ...['[tts:speaker=晓晓;emotion=happy]欢迎回来。',
            '(tts:id=芙宁娜#1)[excited]你好！[sighing]好久不见。',
            '[tts:provider=gemini;id=Kore;context=轻柔地]<sigh>再晚一点吧。'].map(text => el('code', '', text))));
    root.append(el('div', 'home', main, el('div', 'group', read,
        legacy ? null : rhythm, rules, legacy ? null : syntax)));
}

export function createSettings(ctx) {
    let active;
    const { base, getConfig, transport, provider, saveChild, source, characters } = ctx;
    function close() {
        if (!active) return;
        const old = active;
        active = null;
        old.controller.abort();
        old.dispose?.();
        transport.stopPreview();
        old.container.remove();
        old.returnFocus?.focus?.({ preventScroll: true });
    }
    const open = guard(async (page = 'audio', options = {}) => {
        close();
        const picker = page === 'picker';
        const { container, main, shadow, ready } = host('xb-tts-settings', base, ['voices/style', 'agent/style', 'recordings/style']);
        const controller = new AbortController();
        const { signal } = controller;
        const ref = active = { controller, container, returnFocus: document.activeElement };
        const title = page === 'sounds' ? '环境音效库' : picker ? options.choose ? '本句音色' : '默认音色' : pages.find(([id]) => id === page)[1];
        const body = el('div', 'workspace');
        const header = el('header', 'bar', el('h2', '', title), ib('close', '关闭', close));
        const nav = el('nav', 'nav', el('div', 'brand', icon('audio'), '语音工作室'));
        for (const [id, name, brief] of pages) {
            const item = button('', () => open(id), id, page === id ? 'chosen' : '');
            item.title = name;
            item.setAttribute('aria-label', name);
            item.append(el('span', 'long', name), el('span', 'short', brief));
            nav.append(item);
        }
        const panel = el('div', picker ? 'panel picker' : 'panel', !picker ? nav : null, el('main', '', header, body));
        panel.role = 'dialog';
        panel.setAttribute('aria-modal', 'true');
        panel.setAttribute('aria-label', title);
        main.classList.add('shade');
        main.append(panel);
        signal.addEventListener('abort', dragPanel(header, panel), { once: true });
        main.onpointerdown = e => { if (e.target === main) close(); };
        main.onkeydown = e => {
            if (e.key === 'Escape') { e.stopPropagation(); close(); }
            if (e.key !== 'Tab') return;
            const all = [...main.querySelectorAll('button,input,select,textarea,summary,[tabindex="0"]')].filter(n => !n.disabled && n.getClientRects().length);
            const end = e.shiftKey ? all[0] : all.at(-1);
            if (shadow.activeElement === end) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0])?.focus(); }
        };
        await ready;
        if (signal.aborted) return;
        header.querySelector('button').focus({ preventScroll: true });
        const config = getConfig();
        const engine = options.provider || provider();
        const common = { config, getConfig, getContext: ctx.getContext, signal, notify, provider: engine, preview: transport.preview, stop: transport.stopPreview };
        const voiceCtx = { ...common, save: next => saveChild('voices', next) };
        let dispose;
        if (page === 'sounds') dispose = await sounds(body, { ...ctx, signal }, options.index);
        if (page === 'audio') home(body, { ...ctx, open, view: options.provider });
        if (page === 'users') dispose = await mountVoices(body, voiceCtx);
        if (picker) dispose = await mountPicker(body, { ...voiceCtx, ...options, defaultOnly: !options.choose, choose: async voice => {
            if (signal.aborted) return;
            if (!options.choose) await updateLibrary(voiceCtx, lib => withDefault(lib, voice.provider, voice));
            close();
            if (options.choose) await options.choose(voice);
            else await open('audio', { provider: voice.provider });
        } });
        if (page === 'library') dispose = await mountRecordings(body, { ...common, chatKey: historyKey(ctx.getContext()), onSelect: transport.select });
        if (page === 'scene' || page === 'prompt') {
            dispose = await (page === 'scene' ? mountAgent : mountPrompts)(body, {
                ...common, ambienceContext: await ctx.ambience.context(), settings: config.studio?.agent || {}, save: next => saveChild('agent', next),
                model: modelFor(engine, config), fishModel: modelFor('fish', config), fishAuto: config.studio?.fishAuto,
                characters: characters(), source: source(), includeNarration: !!config.studio?.includeNarration,
            });
        }
        if (signal.aborted) dispose?.();
        else ref.dispose = dispose;
    });
    return { open, close };
}
