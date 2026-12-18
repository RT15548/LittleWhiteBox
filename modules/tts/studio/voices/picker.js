import { asBinding, clean, defaultVoice, engines, findCommunity, key, languages, localCatalog, referenceOf } from './catalog.js';
import { active, currentConfig, matchCharacter, readLibrary, updateLibrary, withDefault } from './library.js';
import { uiFor } from './ui.js';
import { isSeed3CloneVoice, SEED3_CLONE_FEE_NOTICE } from '../../providers/doubao/catalog.js';

async function copyVoiceId(ui, text) {
    const { document } = ui;
    const clipboard = document.defaultView.navigator.clipboard;
    if (clipboard?.writeText && await clipboard.writeText(text).then(() => true, () => false)) {
        return ui.notify('音色 ID 已复制。');
    }
    const field = ui.input(text, '音色 ID');
    document.body.append(field);
    field.select();
    const copied = document.execCommand?.('copy');
    field.remove();
    if (copied) ui.notify('音色 ID 已复制。');
    else document.defaultView.prompt('复制音色 ID', text);
}

function candidate(ui, voice, pick, listen) {
    const { button, box, el, hint } = ui;
    const { rank, name, voiceId, cover, tags = [], languages: langs = [] } = voice;
    const meta = [...langs, ...tags].slice(0, 4);
    const counts = [[voice.uses, '使用'], [voice.downloads, '下载'], [voice.marks, '收藏'], [voice.likes, '赞']]
        .filter(([value]) => Number.isFinite(value)).map(([value, title]) => title + ' ' + value.toLocaleString());
    const info = el('span', 'vc-candidate-info', el('strong', '', (rank ? '#' + rank + ' ' : '') + name));
    if (voice.description) info.append(el('span', 'vc-description', voice.description));
    if (meta.length || counts.length) info.append(hint([...meta, ...counts].join(' · ')));
    const select = button('', pick, 'vc-choice');
    select.title = '选用 ' + name + ' · ' + voiceId;
    if (rank) {
        const avatar = el('span', 'vc-avatar', Array.from(name)[0]);
        if (cover) {
            const image = el('img');
            image.alt = '';
            image.referrerPolicy = 'no-referrer';
            image.loading = 'lazy';
            image.onerror = () => image.remove();
            image.src = cover;
            avatar.append(image);
        }
        select.append(avatar);
    }
    select.append(info);
    const item = box('vc-candidate', select, button('试听', listen));
    if (rank) item.append(button('复制 ID', () => copyVoiceId(ui, voiceId)));
    return item;
}

function availableVoices(provider, config) {
    const library = readLibrary(config);
    const rows = library.characters.filter(c => active(library, c) && c.bindings[provider]).map(c => ({
        ...c.bindings[provider], tags: [c.name, ...c.aliases, c.group].filter(Boolean),
    }));
    if (provider === 'fish') rows.push(...library.cache);
    const seen = new Set();
    return [...rows, ...localCatalog(provider, config)].filter(row => {
        if (seen.has(row.voiceId)) return false;
        seen.add(row.voiceId);
        return true;
    });
}

// One chooser serves character editing, defaults, and line-only overrides.
// Switching tabs preserves the other backends' selections in the draft.
export function voiceEditor(ui, ctx, { bindings, start, getName, getAlias, getLanguage, onLanguage, onChange, allowClear }) {
    const { box, hint, button, input, select, field, signal, el } = ui;
    const view = box('vc-picker');
    let engine = start || 'fish', request;
    const name = () => clean(getName?.());
    const language = () => clean(getLanguage?.());
    const cancel = () => { request?.abort(); request = null; };
    const read = () => {
        const binding = bindings[engine];
        if (!binding?.voiceId) throw new Error('请选择音色或填写 ID。');
        if (engine === 'fish' && referenceOf(binding.voiceId)) throw new Error('请将角色名填入社区检索框，点选结果后会自动填入 ID。');
        return { provider: engine, ...binding };
    };
    function open(provider) {
        cancel();
        engine = provider;
        const fish = provider === 'fish';
        const local = availableVoices(provider, currentConfig(ctx));
        const tabs = box('vc-tabs');
        for (const p of engines) {
            const tab = button(p.label, () => open(p.id));
            tab.setAttribute('aria-pressed', String(p.id === provider));
            tabs.append(tab);
        }
        const chosen = box('vc-selected');
        const voice = input(bindings[provider]?.voiceId, '选取后自动回填，或直接粘贴 ID', '音色 ID');
        const version = select([['', '自动识别'], ['seed-tts-1.0', '1.0'], ['seed-tts-2.0', '2.0'],
            ['seed-icl-2.0', '复刻 2.0'], ['doubao-seed-tts-3.0', '3.0']], bindings[provider]?.resourceId || '', '豆包音色版本', manual);
        const summary = box('vc-summary');
        summary.setAttribute('aria-live', 'polite');
        const query = input(fish ? name() : '', fish ? '按角色名搜索社区' : '搜索名称、音色 ID 或标签');
        const results = box('vc-results');
        const region = box('vc-results-wrap');
        const status = hint('');
        status.setAttribute('role', 'status');
        const hide = button('收起', () => { cancel(); region.hidden = true; });
        region.append(box('vc-inline', status, hide), results);
        function sync() {
            const value = bindings[provider];
            summary.replaceChildren();
            if (value) {
                summary.append(el('strong', '', value.name), hint(value.ref || ''));
                if (provider === 'doubao' && isSeed3CloneVoice(value.voiceId, value.resourceId)) {
                    summary.append(hint(SEED3_CLONE_FEE_NOTICE));
                }
                if (allowClear) summary.append(button('解绑', () => {
                    if (!ui.confirm('解绑此音色？保存角色后生效。')) return;
                    delete bindings[provider];
                    voice.value = '';
                    sync();
                }, 'vc-danger'));
            }
            onChange?.(provider, value);
        }
        function manual() {
            const voiceId = voice.value.trim();
            const known = local.find(item => item.voiceId === voiceId);
            bindings[provider] = asBinding(provider, { ...known, voiceId, resourceId: version.value || known?.resourceId });
            sync();
        }
        voice.addEventListener('input', manual);
        const hear = binding => ui.preview(provider, binding, name(), getAlias?.());
        const controls = box('vc-inline', button('试听', () => hear(read())), button('停止', () => ctx.stop()));
        chosen.append(field('音色 ID', voice));
        if (provider === 'doubao') chosen.append(field('音色版本', version));
        chosen.append(controls);
        function show(rows, message, source) {
            status.textContent = message;
            region.hidden = false;
            results.replaceChildren();
            let cursor = 0;
            function more() {
                for (const row of rows.slice(cursor, cursor + 20)) {
                    const binding = asBinding(provider, {
                        ...row, ref: source && row.rank ? `${source}#${row.rank}` : row.ref,
                        language: source ? language() : row.language,
                    });
                    results.append(candidate(ui, row, () => {
                        bindings[provider] = binding;
                        voice.value = row.voiceId;
                        if (provider === 'doubao') {
                            for (const item of version.options) {
                                if (item.value === (binding.resourceId || '')) item.selected = true;
                            }
                        }
                        region.hidden = true;
                        sync();
                    }, () => hear(binding)));
                }
                cursor += 20;
                if (cursor < rows.length) {
                    const next = button('显示更多', () => { next.remove(); more(); });
                    results.append(next);
                }
            }
            more();
            results.scrollTop = 0;
        }
        function localResults() {
            cancel();
            const needle = key(query.value);
            const rows = local.filter(row => key([row.name, row.ref, row.voiceId, ...row.tags || []].join(' ')).includes(needle));
            show(rows, rows.length ? `本地音色 · ${rows.length}` : fish ? '本地无匹配，点击「搜社区」在线查找。' : '未找到匹配的音色。');
        }
        async function search() {
            cancel();
            const ref = referenceOf(query.value);
            const text = ref?.query || query.value.trim() || name();
            query.value = ref ? query.value : text;
            const task = new AbortController();
            const scoped = AbortSignal.any([task.signal, signal]);
            request = task;
            show([], '正在搜索 Fish 社区…');
            try {
                const rows = await findCommunity(text, language(), currentConfig(ctx).fish, scoped, ref?.rank);
                if (scoped.aborted || request !== task) return;
                const selected = ref ? rows.filter(item => item.rank === ref.rank) : rows;
                show(selected, selected.length ? `社区音色 · ${selected.length} 个结果，点击名称选用` : '社区无匹配，请更换关键词或语种。', text);
            } catch (error) {
                if (!scoped.aborted) show([], error.name === 'TimeoutError' ? '检索超时，请重试。' : error.message || '检索失败，请重试。');
            }
        }
        const lookup = box('vc-lookup', query);
        if (fish) {
            const searchButton = button('搜社区', search);
            lookup.append(select(languages, language(), '社区语种', value => { onLanguage(value); localResults(); }), searchButton);
            query.addEventListener('keydown', event => {
                if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); searchButton.click(); }
            });
        }
        query.addEventListener('input', localResults);
        query.addEventListener('focus', () => { if (region.hidden) localResults(); });
        view.replaceChildren(tabs, chosen, summary, lookup, region);
        sync();
        localResults();
    }
    open(engine);
    return { view, read, cancel, engine: () => engine };
}

export function mountPicker(root, ctx) {
    const ui = uiFor(root, ctx);
    const { box, button, hint, signal } = ui;
    const config = currentConfig(ctx);
    let role;
    try { role = matchCharacter(readLibrary(config), ctx.speaker, ctx.language); }
    catch (error) { ui.notify(error.message); } // A line-only override can still disambiguate this speaker.
    const bindings = {};
    for (const p of engines) bindings[p.id] = role?.bindings?.[p.id] || asBinding(p.id, defaultVoice(p.id, config));
    const start = ctx.provider || role?.provider || 'fish';
    if (ctx.voiceId && ctx.voiceId !== bindings[start]?.voiceId) bindings[start] = asBinding(start, ctx);
    let language = ctx.language || role?.language || 'zh';
    const chooser = voiceEditor(ui, ctx, { bindings, start, getName: () => ctx.speaker, getAlias: () => role?.aliases?.[0],
        getLanguage: () => language, onLanguage: value => { language = value; } });
    if (ctx.defaultOnly) {
        const apply = button('采用为默认音色', () => ctx.choose(chooser.read()), 'primary');
        root.replaceChildren(box('vc-root', chooser.view, box('vc-actions', apply)));
        return ui.dispose;
    }
    const set = button('设为默认', async () => {
        const choice = chooser.read();
        await updateLibrary({ ...ctx, signal }, lib => withDefault(lib, choice.provider, choice));
        ui.notify('已保存为此引擎的默认音色。');
    });
    const choose = button('只换本句', () => ctx.choose({ ...chooser.read(), speaker: ctx.speaker || '' }), 'primary');
    root.replaceChildren(box('vc-root', hint('切换本句音色会保留角色原来的绑定。'), chooser.view,
        box('vc-actions', set, choose)));
    return ui.dispose;
}
