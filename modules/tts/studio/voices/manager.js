import { asBinding, defaultVoice, engines, key, label, languages } from './catalog.js';
import {
    currentConfig, exportLibrary, importLibrary, readLibrary, updateLibrary, withCharacter, withDefault,
} from './library.js';
import { voiceEditor } from './picker.js';
import { uiFor } from './ui.js';

function saveFile(document, library) {
    const blob = new Blob([JSON.stringify(exportLibrary(library), null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = '角色音色.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function mountVoices(root, ctx) {
    const ui = uiFor(root, ctx);
    const { document, el, box, button, hint, field, input, select, toggle, signal, notify } = ui;
    const shell = box('vc-root');
    const config = () => currentConfig(ctx);
    const library = () => readLibrary(config());
    const save = change => updateLibrary({ ...ctx, signal }, change);
    const closed = new Set();
    let query = '', cancelPicker;
    root.replaceChildren(shell);

    function closeEditor() {
        cancelPicker?.();
        cancelPicker = null;
        display();
    }
    async function persist(change, text = '已保存。') {
        await save(change);
        if (signal.aborted) return;
        closeEditor();
        notify(text);
    }
    function defaults(start) {
        cancelPicker?.();
        const bindings = {};
        let language = 'zh';
        for (const p of engines) bindings[p.id] = asBinding(p.id, defaultVoice(p.id, config()));
        const chooser = voiceEditor(ui, ctx, {
            bindings, start, getLanguage: () => language, onLanguage: l => { language = l; },
        });
        cancelPicker = chooser.cancel;
        const reset = button('跟随原设置', () => persist(lib => withDefault(lib, chooser.engine(), null), '已恢复跟随引擎的默认音色。'));
        const submit = button('设为默认', () => {
            const choice = chooser.read();
            return persist(lib => withDefault(lib, choice.provider, choice), '已保存 ' + label(choice.provider) + ' 默认音色。');
        }, 'primary');
        shell.replaceChildren(box('section vc-panel', box('vc-bar', el('h3', '', '默认音色'), button('返回', closeEditor)),
            hint('用于未绑定角色和旁白。每个引擎可单独设置，保存只影响当前引擎。'), chooser.view, box('vc-actions', reset, submit)));
    }
    function edit(character, group = '') {
        cancelPicker?.();
        const data = library();
        const original = character || {};
        const title = input(original.name, '角色姓名');
        const aliases = input(original.aliases?.join('，'), '多个别名用逗号分隔');
        const aliasList = () => aliases.value.split(/[,，、]/).map(v => v.trim()).filter(Boolean);
        const locked = toggle('锁定音色', !!original.locked);
        const enabled = toggle('启用角色', original.enabled !== false);
        const groups = select([['', '未分组'], ...data.groups.map(g => [g.name, g.name])],
            original.group ?? group, '角色分组');
        const locale = select([['', '跟随台词'], ...languages.slice(1)], original.language || '', '角色语种');
        let filter = original.language || 'zh';
        const bindings = { ...original.bindings };
        const chooser = voiceEditor(ui, ctx, {
            bindings, start: original.provider || 'fish', getName: () => title.value, getAlias: () => aliasList()[0],
            getLanguage: () => filter, onLanguage: l => { filter = l; }, allowClear: true,
        });
        cancelPicker = chooser.cancel;
        const submit = button('保存角色', () => {
            const { provider } = chooser.read();
            const draft = {
                name: title.value, aliases: aliasList(), provider, bindings, group: groups.value, language: locale.value,
                locked: locked.querySelector('input').checked, enabled: enabled.querySelector('input').checked,
            };
            return persist(lib => withCharacter(lib, draft, character), '角色音色已保存。');
        }, 'primary');
        const controls = box('vc-actions', button('取消', closeEditor), submit);
        if (character) controls.prepend(button('删除角色', () => {
            if (!ui.confirm(`删除“${character.name}”的全部音色绑定？已生成的录音会保留。`)) return;
            return persist(lib => ({ ...lib, characters: lib.characters.filter(c => c.id !== character.id) }), '角色已删除。');
        }, 'vc-danger'));
        shell.replaceChildren(box('section vc-panel',
            box('vc-bar', el('h3', '', character ? '编辑角色' : '添加角色'), button('返回', closeEditor)),
            box('vc-grid', field('姓名', title), field('别名', aliases), field('分组', groups), field('朗读语种', locale)),
            box('vc-inline', enabled, locked), hint('选中的引擎用于日常配音，切换后仍保留其他绑定。锁定可防止自动学习或导入覆盖。'),
            chooser.view, controls));
        if (!character) title.focus();
    }
    function settings(data) {
        const choices = box('vc-defaults');
        for (const p of engines) {
            const binding = defaultVoice(p.id, config());
            const name = binding.name || (p.id === 'fish' ? '服务默认' : '未设置');
            const pick = button('', () => defaults(p.id), 'vc-default');
            pick.append(hint(p.label), el('strong', '', name));
            pick.title = `${p.label} 默认音色 · ${name}`;
            choices.append(pick);
        }
        const auto = toggle('自动检索 Fish', data.autoSearch, autoSearch => save(lib => ({ ...lib, autoSearch })));
        const learn = toggle('自动学习新角色', data.autoLearn, autoLearn => save(lib => ({ ...lib, autoLearn })));
        const target = select([['', '未分组'], ...data.groups.filter(g => g.enabled).map(g => [g.name, g.name])],
            data.learnGroup || '', '新角色保存到', learnGroup => save(lib => ({ ...lib, learnGroup })));
        return box('section vc-panel', el('h3', '', '默认音色'), choices, box('vc-inline', auto, learn,
            box('vc-learn', hint('新角色保存到'), target)),
        hint('按姓名、别名匹配。芙宁娜#1 表示社区热度第一名，首次选定后使用保存的 ID。'));
    }
    function tools(data) {
        const file = el('input');
        file.type = 'file';
        file.accept = '.json,application/json';
        file.hidden = true;
        file.addEventListener('change', async () => {
            const selected = file.files[0];
            if (!selected || signal.aborted) return;
            file.value = '';
            try {
                if (selected.size > 5 * 1024 * 1024) throw new Error('角色文件不能超过 5 MB。');
                const parsed = JSON.parse(await selected.text());
                if (signal.aborted || !ui.confirm('导入并合并角色？同组同名角色会更新，锁定角色会保留。')) return;
                let skipped = 0;
                await save(lib => {
                    const imported = importLibrary(lib, parsed);
                    skipped = imported.skipped;
                    return imported.library;
                });
                if (!signal.aborted) {
                    display();
                    notify(`已导入 ${parsed.characters.length - skipped} 位角色，保留 ${skipped} 位锁定角色。`);
                }
            } catch (error) { notify(error instanceof SyntaxError ? '无法读取此 JSON 文件。' : error.message, true); }
        });
        const group = input('', '新分组名称');
        const create = button('新建分组', () => persist(lib => {
            const name = group.value.trim();
            if (!name || name === '未分组' || lib.groups.some(g => key(g.name) === key(name))) throw new Error('请填写不重复的分组名称。');
            return { ...lib, groups: [...lib.groups, { name, enabled: true }] };
        }));
        const reset = button(`清除检索记录（${data.cache.length}）`, () => {
            if (!ui.confirm('清空检索记录？已绑定角色的音色和已有录音会保留。')) return;
            return persist(lib => ({ ...lib, cache: [] }), '检索记录已清除。');
        });
        reset.disabled = !data.cache.length;
        return el('details', 'vc-tools', el('summary', '', '分组与管理'), box('vc-inline', group, create),
            box('vc-inline', file, button('导入角色', () => file.click()), button('导出角色', () => saveFile(document, library())), reset));
    }
    function row(character) {
        const binding = character.bindings[character.provider];
        const name = el('strong', '', character.name);
        const badges = [label(character.provider), binding?.name, binding?.ref, character.locked && '锁定',
            character.learned && '已学习', !character.enabled && '停用'].filter(Boolean);
        const open = button('', () => edit(character), 'vc-open');
        open.append(name, hint(badges.join(' · ')));
        open.title = `编辑 ${character.name}  ${(character.aliases || []).join('、')}`;
        const listen = button('试听', () => ui.preview(character.provider, binding, character.name, character.aliases?.[0]));
        const lock = button(character.locked ? '解锁' : '锁定', () => {
            if (character.locked && !ui.confirm('解除锁定后，导入可以更新此角色。确认解锁？')) return;
            return persist(lib => withCharacter(lib, { ...character, locked: !character.locked }, character));
        }, 'vc-lock');
        return box('vc-person', open, listen, lock);
    }
    function renderList(list) {
        const data = library();
        const needle = key(query);
        const filtered = data.characters.filter(c => key([c.name, ...c.aliases, c.group, label(c.provider),
            ...Object.values(c.bindings).flatMap(v => [v.name, v.ref, v.voiceId])].join(' ')).includes(needle));
        list.replaceChildren();
        if (!filtered.length) list.append(box('vc-empty', hint(needle ? '没有匹配的角色' : '还没有角色，添加一位或在配音时自动学习。')));
        for (const group of [...data.groups, { name: '', enabled: true }]) {
            const rows = filtered.filter(item => item.group === group.name);
            if (!rows.length && (!group.name || needle)) continue;
            const personList = box('vc-people', ...rows.map(row));
            const name = group.name || '未分组';
            const fold = button('', () => {
                if (closed.has(name)) closed.delete(name);
                else closed.add(name);
                update();
            }, 'vc-folder');
            function update() {
                personList.hidden = closed.has(name) && !needle;
                fold.setAttribute('aria-expanded', String(!personList.hidden));
                fold.textContent = `${personList.hidden ? '▸' : '▾'}  ${name}  (${rows.length})`;
            }
            update();
            const groupBar = box('vc-group', fold);
            if (group.name) {
                groupBar.append(toggle('启用', group.enabled, enabled => persist(lib => ({
                    ...lib, learnGroup: !enabled && lib.learnGroup === name ? '' : lib.learnGroup,
                    groups: lib.groups.map(g => g.name === name ? { ...g, enabled } : g),
                }))), button('添加', () => edit(null, group.name)));
                if (!rows.length) groupBar.append(button('删除', () => {
                    if (!ui.confirm(`删除空分组“${name}”？`)) return;
                    return persist(lib => {
                        if (lib.characters.some(c => c.group === name)) throw new Error('分组已包含角色。');
                        return { ...lib, groups: lib.groups.filter(g => g.name !== name),
                            learnGroup: lib.learnGroup === name ? '' : lib.learnGroup };
                    });
                }, 'vc-danger'));
            }
            list.append(groupBar, personList);
        }
    }
    function display() {
        const data = library();
        const search = input(query, '搜索角色、别名、分组或音色');
        const list = box('vc-list');
        search.addEventListener('input', () => { query = search.value; renderList(list); });
        const title = box('vc-bar', el('h3', '', '角色列表 · ' + data.characters.length), button('停止试听', () => ctx.stop()));
        shell.replaceChildren(settings(data), box('section vc-panel', title,
            box('vc-search', search, button('添加角色', () => edit(null), 'primary')), tools(data), list));
        renderList(list);
    }
    display();
    return () => { cancelPicker?.(); ui.dispose(); };
}
