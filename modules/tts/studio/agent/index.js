import { projectDialogue } from './dialogue.js';
import { autoFish, directionLevel, fishCues, legacyCues, scopedFish } from '../fish-cues.js';
import { buildMessages, CUES, defaultTemplate, outputFormat, inlineGuide, modelInstructions, promptLabels, readTemplate, SCRIPT, templateFields } from './prompts.js';
import { clearRequests, DEFAULT_MAX_TOKENS, DEFAULT_RETRIES, MAX_COMPLETIONS, extractDialogue, fetchModels, newConnection, observeRequests, recentRequests, sharedLibrary } from './runtime.js';
import { button, dump, editor, field, fold, node, note, panel, row, select, textField } from './editor.js';

export { extractDialogue };

const EXAMPLE = '小雪抬起头，轻声问：“你听见了吗？”';
const CONNECTIONS = [
    ['openai-compatible', 'OpenAI 兼容 · 直连'],
    ['sillytavern-openai-compatible', 'OpenAI 兼容 · 酒馆通道'],
    ['shared', '引用小白盒共享 Agent 预设'],
];

function copyButton(label, read, report) {
    const copy = button(label, () => {
        if (!navigator.clipboard?.writeText) { report(new Error('浏览器未开放剪贴板，请展开后手动复制。')); return; }
        navigator.clipboard.writeText(read()).then(() => {
            copy.textContent = '已复制';
            setTimeout(() => { copy.textContent = label; }, 1800);
        }).catch(error => report(error));
    });
    return copy;
}

function connection({ body, settings, item, ctx, signal, report, change }) {
    const local = new AbortController();
    const lifetime = AbortSignal.any([signal, local.signal]);
    const fields = node('div', 'tts-agent-stack');
    const info = note('');
    info.setAttribute('role', 'status');
    let pending;
    function reset() {
        pending?.abort();
        info.textContent = '';
    }
    function run(task) {
        reset();
        pending = new AbortController();
        const active = AbortSignal.any([lifetime, pending.signal]);
        task(active).catch(error => {
            if (!active.aborted) {
                info.textContent = error.message;
                report(error);
            }
        });
    }
    function refresh() {
        reset();
        fields.replaceChildren();
        if (item.provider === 'shared') {
            fields.append(note('仅引用预设名称，跟随其最新配置。修改这里的选择不会切换 Draw 的预设。'));
            run(async active => {
                info.textContent = '正在读取预设…';
                const { presets } = await sharedLibrary();
                if (active.aborted) return;
                info.textContent = '';
                const options = [['', '选择共享预设'], ...Object.entries(presets).map(([name, value]) => [name, name + ' · ' + value.model])];
                fields.append(field('共享 Agent', select(options, item.sharedName || '', value => {
                    item.sharedName = value;
                    change();
                })));
            });
            return;
        }
        item.maxTokens ??= DEFAULT_MAX_TOKENS;
        const direct = item.provider === 'openai-compatible';
        const url = textField(item, 'baseUrl', { type: 'url', placeholder: direct ? 'https://api.deepseek.com/v1' : '留空使用酒馆连接' });
        const secret = textField(item, 'apiKey', { type: 'password', placeholder: 'API Key' });
        const reveal = button('显示', () => {
            secret.type = secret.type === 'password' ? 'text' : 'password';
            reveal.textContent = secret.type === 'password' ? '显示' : '隐藏';
        });
        const model = textField(item, 'model', { placeholder: '手动填写或从列表中选择' });
        const list = node('div', 'tts-agent-row');
        const load = button('拉取模型', () => run(async active => {
            info.textContent = '正在拉取模型…';
            const names = await fetchModels(structuredClone(settings), active);
            if (active.aborted) return;
            const options = [['', '选择已拉取的模型'], ...names.map(name => [name, name])];
            const picker = select(options, item.model, value => {
                if (value) {
                    model.value = value;
                    item.model = value;
                    change();
                }
            });
            picker.setAttribute('aria-label', '已拉取模型');
            list.replaceChildren(picker);
            info.textContent = `找到 ${names.length} 个模型`;
        }));
        for (const control of [url, secret]) control.addEventListener('input', () => { reset(); list.replaceChildren(); });
        fields.append(field('API 地址', url), field('API 密钥', row(secret, reveal)), field('模型', row(model, load)), list,
            row(field('最大输出 Token', textField(item, 'maxTokens', { type: 'number', min: 1, max: 1000000 })),
                field('温度', textField(item, 'temperature', { type: 'number', min: 0, max: 2, step: 0.1 }))));
    }
    const mode = select(CONNECTIONS, item.provider, value => {
        item.provider = value;
        change();
        refresh();
    });
    settings.retries ??= DEFAULT_RETRIES;
    settings.timeout ??= 90;
    const named = textField(settings, 'tavernName', { placeholder: '酒馆中的完整预设名' });
    named.setAttribute('aria-label', '指定酒馆预设名称');
    named.hidden = settings.tavern !== 'named';
    const preset = select([['', '不附加'], ['current', '跟随当前酒馆预设'], ['named', '指定酒馆预设']], settings.tavern || '', value => {
        settings.tavern = value;
        named.hidden = value !== 'named';
        change();
    });
    const test = button('试抽取', () => run(async active => {
        info.textContent = '正在抽取示例…';
        const segments = await extractDialogue({
            source: EXAMPLE, settings: { ...structuredClone(settings), ...ctx.ambienceContext, retries: 0 }, provider: ctx.provider, model: ctx.model,
            fishAuto: ctx.fishAuto, fishModel: ctx.fishModel,
            characters: [], signal: active,
        });
        if (active.aborted) return;
        const direction = { local: '本机补全', agent: 'Agent 演绎', restored: '已补回译文动作' };
        info.textContent = segments.length ? segments.map(s => s.invalid ||
            [s.type, s.speaker || '未指定', s.fishModel, s.fishReason, direction[s.directionSource], s.text].filter(Boolean).join(' · ')).join('\n') : '已连接，未提取到对话。';
    }));
    const languages = select([
        ['default', '按角色默认音色翻译'],
        ['context', '按语境切换已绑定音色并翻译'],
        ['off', '关闭 · 保留原文'],
    ], settings.languageMode || 'default', value => {
        settings.languageMode = value;
        change();
    });
    settings.director ??= true;
    settings.directorStrength = directionLevel(settings.directorStrength);
    const strength = select([['light', '轻度 · 仅关键动作'], ['normal', '标准 · 主动补气口'], ['strong', '丰富 · 多处表演']],
        settings.directorStrength, value => { settings.directorStrength = value; change(); });
    strength.disabled = !settings.director;
    function toggle(key, label) {
        const control = node('input', '');
        control.type = 'checkbox';
        control.checked = !!settings[key];
        control.addEventListener('change', () => {
            settings[key] = control.checked;
            if (key === 'director') strength.disabled = !control.checked;
            change();
        });
        return node('label', 'tts-agent-check', control, label);
    }
    body.append(field('连接方式', mode), fields,
        field('语言识别与翻译', languages),
        note('支持中、日、英、韩。角色勾选「忽略翻译」后可用外语音色读原文。原文附译文时只读一次。'),
        toggle('includeThoughts', '朗读角色心理描写'),
        toggle('avatarChain', '对话识别头像链'),
        toggle('director', '声优导演补全'),
        field('Fish 表演强度', strength),
        note('按语境补充换气、喘息和气声，保留译文动作。Fish 使用动作标签，豆包和 Gemini 使用表演说明。原文和歌词保持不变。'),
        field('酒馆文本预设', preset), named,
        note('按启用顺序附加预设文本与助手预填。可在提示词页预览，不自动附加历史聊天。'),
        row(field('请求失败重试次数', textField(settings, 'retries', { type: 'number', min: 0, max: 3 })),
            field('超时（秒）', textField(settings, 'timeout', { type: 'number', min: 5, max: 300 }))),
        row(test, button('停止', reset), info),
        note('试抽取会发送示例与已选预设。每次请求都可能计费。失败重试填 0 关闭；收到批注但重点不全时，会单独补充，最多 ' + MAX_COMPLETIONS + ' 次。'));
    refresh();
    return () => local.abort();
}

export function mountAgent(root, ctx) {
    return editor(root, ctx, { key: 'apiPresets', index: 'apiIndex', title: '场景 Agent 预设', create: newConnection, draw: connection });
}

function diagnostics(body, report) {
    const list = node('div', 'tts-agent-log');
    const failed = node('input', '');
    failed.type = 'checkbox';
    const detailed = fold('最近 10 条请求', row(node('label', 'tts-agent-check', failed, '仅失败'), button('清空', clearRequests)),
        note('仅保留在当前页面内存中，含发送文本。'), list);
    body.append(detailed);
    function render() {
        const opened = new Set([...list.querySelectorAll('details[open]')].map(el => el.dataset.at));
        list.replaceChildren();
        for (const record of recentRequests()) {
            const success = record.count !== undefined && !record.missing;
            if (failed.checked && success) continue;
            const time = new Date(record.at).toLocaleTimeString();
            const status = record.missing ? record.count + ' 句 · ' + record.missing + ' 句待重试' : success ? record.count + ' 句' : '失败';
            const entry = fold(`${time} · ${record.model} · 重点 ${record.focus} 处 · ${status} · ${(record.elapsed / 1000).toFixed(1)}s`);
            entry.dataset.at = String(record.at);
            entry.open = opened.has(entry.dataset.at);
            entry.append(row(note(record.preset), copyButton('复制本条', () => JSON.stringify(record, null, 2), report)),
                fold('发送内容', dump(record.request)));
            record.attempts.forEach((turn, index) => {
                if (turn.request) entry.append(fold('补充请求', dump(turn.request)));
                if (turn.rejected) entry.append(note('未采用 ' + turn.rejected + ' 条无法定位或超出范围的批注'));
                if (turn.error) entry.append(node('div', 'tts-agent-error', turn.error));
                if (turn.response) entry.append(fold(`第 ${index + 1} 次返回 · ${turn.outputChars} 字符`, dump(turn.response)));
            });
            if (record.result) entry.append(fold('台词与定位', dump(record.result)));
            list.append(entry);
        }
        if (!list.children.length) list.append(note(failed.checked ? '没有失败的请求。' : '暂无请求记录。'));
    }
    failed.addEventListener('change', render);
    render();
    return observeRequests(render);
}

const providers = [['fish', 'Fish Audio'], ['doubao', '火山豆包'], ['gemini', 'Gemini']];
function promptView({ body, settings, item, ctx, report, change, append }) {
    const { provider = 'fish', model = '' } = ctx;
    const runtime = { ...settings, ...ctx.ambienceContext };
    Object.assign(item, readTemplate(item));
    const preview = dump('');
    const previewBox = fold('预览发送内容', preview);
    function refreshPreview() {
        if (!previewBox.open) return;
        try {
            const source = ctx.source || EXAMPLE;
            const { lines, native } = projectDialogue(source, ctx.skipRanges ?? ctx.config?.skipRanges, ctx.characters);
            const messages = buildMessages(lines, { ...ctx, settings: runtime });
            preview.textContent = lines.length ? JSON.stringify(messages, null, 2) : native.length ? '已使用原文语音标记，无需发送。' : '没有可发送的正文。';
        } catch (error) {
            preview.textContent = error.message;
        }
    }
    previewBox.addEventListener('toggle', refreshPreview);
    const chips = node('div', 'tts-agent-stack');
    let performance, performanceBlock;
    const guide = note('');
    guide.classList.add('tts-agent-guide');
    const automatic = autoFish(provider === 'fish' ? model : ctx.fishModel, ctx.fishAuto);
    const engines = new Set([provider, ...(ctx.characters || []).map(c => c.provider)]);
    const activeFields = templateFields(runtime, engines, automatic);
    const example = dump('');
    function showCues(engine) {
        chips.replaceChildren();
        const active = engine === provider ? model : engine === 'fish' ? ctx.fishModel : '';
        const fish = engine === 'fish';
        guide.textContent = modelInstructions(engine, active, automatic, settings.director !== false, settings.directorStrength);
        example.textContent = inlineGuide(engine, active);
        function chip(tag) {
            return button(tag, () => {
                const end = performance.selectionEnd ?? performance.value.length;
                const start = performance.selectionStart ?? end;
                performance.value = performance.value.slice(0, start) + tag + performance.value.slice(end);
                performanceBlock.open = true;
                performance.focus({ preventScroll: true });
                performance.setSelectionRange?.(start + tag.length, start + tag.length);
                item.performance = performance.value;
                performanceBlock.querySelector('.muted').textContent = performance.value;
                change();
                refreshPreview();
            }, 'tts-agent-chip');
        }
        if (!fish || (active === 's1' && !automatic)) {
            chips.append(node('div', 'tts-agent-chips', ...(fish ? legacyCues : CUES[engine] ?? []).map(chip)));
            return;
        }
        for (const [label, cues] of Object.entries(fishCues)) {
            const controls = node('div', 'tts-agent-chips', ...cues.map(cue => chip('[' + cue + ']')));
            if (label === '声线' && (automatic || scopedFish(active))) controls.append(chip('<whisper>原词</whisper>'));
            chips.append(fold(label + ' · ' + cues.slice(0, 2).map(c => '[' + c + ']').join(' '), controls));
        }
    }
    const enginePicker = select(providers, provider, showCues);
    enginePicker.setAttribute('aria-label', '查看引擎提示');
    const blocks = panel('分项提示词', note('各项可独立修改和恢复。关闭的功能不发送对应提示，原文定位、音色绑定和输出校验始终生效。'));
    for (const [key, title] of Object.entries(promptLabels)) {
        const input = textField(item, key, { rows: 4 });
        const block = fold(title, input);
        if (!activeFields.includes(key)) block.insertBefore(note('当前未启用，编辑后将在对应功能开启时生效。'), input);
        if (key === 'performance') {
            performance = input;
            performanceBlock = block;
            block.open = true;
        }
        input.setAttribute('aria-label', title);
        input.addEventListener('input', refreshPreview);
        const reset = button('恢复默认', () => {
            input.value = item[key] = SCRIPT[key];
            change();
            refreshPreview();
        });
        const excerpt = note(item[key]);
        input.addEventListener('input', () => { excerpt.textContent = input.value; });
        reset.addEventListener('click', () => { excerpt.textContent = input.value; });
        block.querySelector('summary').append(excerpt);
        block.append(reset);
        blocks.append(block);
    }
    showCues(provider);
    const file = node('input', '');
    file.type = 'file';
    file.accept = '.json';
    file.hidden = true;
    file.addEventListener('change', () => {
        const source = file.files[0];
        if (!source) return;
        file.value = '';
        if (source.size > 256 * 1024) { report(new Error('模板文件不能超过 256 KB。')); return; }
        source.text().then(text => {
            const imported = JSON.parse(text);
            const keys = ['name', 'role', 'selection', 'performance'];
            if (!keys.every(key => typeof imported?.[key] === 'string')) throw new Error('请使用语音提示词导出的模板文件。');
            append(readTemplate(imported));
        }).catch(report);
    });
    const download = button('导出', () => {
        const link = node('a', '');
        link.href = URL.createObjectURL(new Blob([JSON.stringify(readTemplate(item), null, 2)], { type: 'application/json' }));
        link.download = item.name + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    });
    body.append(row(button('导入为新预设', () => file.click()), file, download), blocks,
        panel('演绎提示', enginePicker, fold('查看本模型的演绎规则和示例', guide), chips,
            note('这些规则已自动生效。点击标签可将它插入上方语气规则，实际请求按角色引擎选择提示。')),
        fold('主对话内联格式', example, copyButton('复制到剪贴板', () => example.textContent, report)),
        fold('结构化输出格式', dump(outputFormat(runtime))), previewBox,
        note(ctx.source ? '预览当前回复与模板草稿，不发送请求。' : '当前没有选中回复，预览使用示例台词。'));
    return diagnostics(body, report);
}

export function mountPrompts(root, ctx) {
    return editor(root, ctx, { key: 'templates', index: 'templateIndex', title: '提示词预设', create: defaultTemplate, draw: promptView });
}
