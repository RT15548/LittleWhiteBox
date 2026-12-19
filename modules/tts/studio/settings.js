import { button, el, field, guard, host, ib, icon, input, notify, row, select, small } from './ui.js';
import { engines, modelFor, models, settingsKey } from './engine.js';
import { autoFish } from './fish-cues.js';
import { updateLibrary, withDefault } from './voices/library.js';
import { defaultVoice, mountVoices, mountPicker } from './voices/index.js';
import { mountRecordings } from './recordings/index.js';
import { mountAgent, mountPrompts } from './agent/index.js';
import { clearDrafts } from './drafts.js';
import { readingMode, supportsAutoSpeak } from '../tts-config.js';
import { validModel, resolveApiBase } from '../providers/fish/protocol.js';
import { resolveApiBase as geminiBase } from '../providers/gemini/protocol.js';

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
        const modelChoice = select([...list, ['custom', '其他模型…']], list.includes(model) ? model : 'custom', value => {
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
    const speed = input(settings.speechRate ?? settings.speed ?? 1, 'number');
    speed.step = '0.1'; speed.min = '0.5'; speed.max = '2';
    add(provider === 'doubao' ? 'speechRate' : 'speed', '合成语速', speed);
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
            el('label', 'switch', routing, '智能拉取时逐句选模型'),
            small('开启后，新抽取的 Fish 台词常规用 S2 Pro，只有失控哭喊、剧烈喘息等才用 Drama 3。两者均计费。关闭后使用上方固定模型。旧台本保留原选择。')) : null,
        row(button('保存连接', async () => { await persist(); status.textContent = '已保存'; }, '', 'primary'),
            button(provider === 'doubao' ? '火山引擎音色与高级设置' : '高级设置', async () => { await persist(); await advanced(provider); }, 'settings'), status),
        el('hr', ''), row(el('b', '', '默认音色'), button(voiceName, () => open('picker', { provider, ...voice }), 'users')),
        example, row(button('保存并试听', async () => {
            await persist();
            await transport.preview({ ...defaultVoice(provider, getConfig()), text: example.value, provider });
        }, 'play'), button('停止', transport.stopPreview, 'stop')));
}

function home(root, ctx) {
    const { provider, getConfig, preferences, save, open } = ctx;
    const config = getConfig();
    const prefs = config.studio || {};
    const mode = readingMode(prefs);
    const picked = mode === 'agent';
    const main = el('div', 'group');
    function switchView(id) { main.replaceChildren(connection(ctx, id, switchView)); }
    switchView(ctx.view || provider());
    const method = select([['agent', '智能拉取 · 场景 Agent（默认）'], ['script', '原生标记 · 多引擎混读'], ['local', '本地规则 · 对话识别'], ['legacy', '原版单引擎 · 流式播放']], mode,
        async value => { await preferences({ mode: value }); open('audio'); });
    method.setAttribute('aria-label', '朗读方式');
    const read = section('朗读方式', method,
        small(({ script: '可直接朗读正文。使用 <vic> 包裹台词时只读台词。', local: '点击播放后识别引号、角色名和语音标记。', agent: '点击播放后才将本楼正文发送给 Agent，自动识别说话人和语气。', legacy: '使用扩展主菜单选定的引擎及原版播放队列。' })[mode]),
        picked ? button('配置场景 Agent', () => open('scene'), 'scene') : null,
        row(...(supportsAutoSpeak(prefs)
            ? [toggle('自动朗读新回复', config.autoSpeak, autoSpeak => save({ autoSpeak }))]
            : [toggle('包含旁白', !!prefs.includeNarration, includeNarration => preferences({ includeNarration }))]),
        ...(picked ? [toggle('抽取失败时用本地规则', !!prefs.fallback, fallback => preferences({ fallback }))] : [])),
        row(toggle('楼层播放键', config.showFloorButton, showFloorButton => save({ showFloorButton })),
            toggle('悬浮播放器', config.showFloatingButton, showFloatingButton => save({ showFloatingButton }))),
        mode === 'legacy' ? button('进入原版设置', () => ctx.advanced(ctx.native)) : row(
            toggle('预取下一句', prefs.prefetch !== false, prefetch => preferences({ prefetch })),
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
    root.append(el('div', 'home', main, el('div', 'group', read, rules, syntax)));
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
        const title = picker ? options.choose ? '本句音色' : '默认音色' : pages.find(([id]) => id === page)[1];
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
        const common = { config, getConfig, signal, notify, provider: engine, preview: transport.preview, stop: transport.stopPreview };
        const voiceCtx = { ...common, save: next => saveChild('voices', next) };
        let dispose;
        if (page === 'audio') home(body, { ...ctx, open, view: options.provider });
        if (page === 'users') dispose = await mountVoices(body, voiceCtx);
        if (picker) dispose = await mountPicker(body, { ...voiceCtx, ...options, defaultOnly: !options.choose, choose: async voice => {
            if (signal.aborted) return;
            if (!options.choose) await updateLibrary(voiceCtx, lib => withDefault(lib, voice.provider, voice));
            close();
            if (options.choose) await options.choose(voice);
            else await open('audio', { provider: voice.provider });
        } });
        if (page === 'library') dispose = await mountRecordings(body, { ...common, onSelect: transport.select });
        if (page === 'scene' || page === 'prompt') {
            dispose = await (page === 'scene' ? mountAgent : mountPrompts)(body, {
                ...common, settings: config.studio?.agent || {}, save: next => saveChild('agent', next),
                model: modelFor(engine, config), fishModel: modelFor('fish', config), fishAuto: config.studio?.fishAuto,
                characters: characters(), source: source(), includeNarration: !!config.studio?.includeNarration,
            });
        }
        if (signal.aborted) dispose?.();
        else ref.dispose = dispose;
    });
    return { open, close };
}
