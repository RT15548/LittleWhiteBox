import { defaultLanguage, languages, localizedNames, nameLanguages, referenceOf } from './languages.js';
import { roleId, withCharacter } from './library.js';
import { voiceEditor } from './picker.js';
import { activeCards, cardOptions, hostCards } from '../../../draw/shared/character-card-scope.js';
import { avatarNode } from './avatar.js';
import { localAvatar, thumbnail } from './avatar-source.js';
import { coverUrl } from './catalog.js';

const titleOf = code => languages.find(([id]) => id === code)?.[1] || code;

// Edit private copies of every language at once. Switching language, search
// results or engine must never commit a partial role or replace a sibling ID.
export function roleEditor(ui, ctx, { character, group, groups, persist, close }) {
    const { el, box, button, hint, field, input, select, toggle } = ui;
    const original = character || {};
    const title = input(original.name, '角色姓名', '角色名称');
    const aliases = input(original.aliases?.join('，'), '多个别名用逗号分隔', '角色别名');
    const aliasList = () => aliases.value.split(/[,，、]/).map(v => v.trim()).filter(Boolean);
    const locked = toggle('锁定音色', !!original.locked);
    const enabled = toggle('启用角色', original.enabled !== false);
    const ignore = toggle('忽略翻译', !!original.ignoreTranslation);
    const autoName = toggle('自动译名', original.autoName === true);
    const originalNames = localizedNames(original.namesByLanguage);
    const names = {};
    const nameFields = box('vc-grid');
    for (const [code, label] of nameLanguages) {
        const control = input(originalNames[code], '可留空', label + '译名');
        control.maxLength = 80;
        names[code] = control;
        nameFields.append(field(label + '译名', control));
    }
    const translations = el('details', 'vc-tools', el('summary', '', '角色译名 · 中 / 日 / 英 / 韩'),
        nameFields, box('vc-inline vc-auto-name', autoName, hint('智能拉取时由 Agent 补全空白译名。手填优先，译名只用于朗读，不改角色名或音色。')));
    const folder = select([['', '未分组'], ...groups.map(g => [g.name, g.name])], original.group ?? group, '角色分组');
    const context = ctx.getContext?.();
    const cards = cardOptions(hostCards(context), original.cardAvatar, activeCards(context));
    const card = select(cards, original.cardAvatar || '', '绑定角色卡');
    let primary = defaultLanguage(original) || 'zh';
    const slots = structuredClone(original.languageBindings || {});
    slots[primary] = { ...original.bindings };
    let current = primary, chooser, modified = false;
    let avatar = localAvatar(original.avatar);
    const upload = el('input');
    upload.type = 'file';
    upload.hidden = true;
    upload.accept = 'image/png,image/jpeg,image/webp';
    const face = box('vc-face');
    const clear = button('恢复封面', () => { avatar = ''; modified = true; refreshFace(); });
    function refreshFace() {
        const cover = coverUrl(slots[current]?.fish?.cover) || coverUrl(slots[primary]?.fish?.cover);
        face.replaceChildren(avatarNode(ui, title.value, avatar || cover));
        clear.hidden = !avatar;
    }
    upload.addEventListener('change', async () => {
        const file = upload.files?.[0];
        upload.value = '';
        if (!file) return;
        submit.disabled = true;
        try {
            avatar = await thumbnail(ui.document, file);
            modified = true;
            refreshFace();
        } catch (error) { ui.notify(error.message || '图片无法读取。', true); }
        finally { submit.disabled = false; }
    });
    title.addEventListener('input', refreshFace);
    const tabs = box('vc-locales');
    const panel = box('vc-casting');
    const makeDefault = button('设为默认语言', () => {
        chooser.read();
        modified = true;
        primary = current;
        refresh();
    });
    const status = hint('');
    function refresh() {
        refreshFace();
        const codes = new Set(['zh', 'ja', 'en', 'ko', ...Object.keys(slots)]);
        const provider = chooser?.engine() || original.provider || 'fish';
        tabs.replaceChildren();
        for (const code of codes) {
            const assigned = !!slots[code]?.[provider]?.voiceId;
            const tab = button(titleOf(code), () => open(code));
            tab.setAttribute('aria-pressed', String(code === current));
            tab.setAttribute('aria-label', titleOf(code) + (assigned ? '，已绑定' : '，未绑定') + (code === primary ? '，默认语言' : ''));
            tab.classList.toggle('vc-bound', assigned);
            tabs.append(tab);
        }
        status.textContent = '默认语言 · ' + titleOf(primary);
        makeDefault.hidden = primary === current;
    }
    function open(code) {
        chooser?.cancel();
        current = code;
        const bindings = slots[current] ??= {};
        let ready = false;
        chooser = voiceEditor(ui, ctx, {
            bindings, start: chooser?.engine() || original.provider || 'fish', changeSlot: open,
            getName: () => title.value, getAlias: () => aliasList()[0], getLanguage: () => current, allowClear: true,
            getSpokenName: () => names[current]?.value.trim(),
            onChange() {
                if (ready) {
                    modified = true;
                    refresh();
                }
            },
        });
        ready = true;
        panel.replaceChildren(chooser.view);
        refresh();
        return chooser;
    }
    open(primary);
    const submit = button('保存角色', () => {
        const provider = chooser.engine();
        if (!slots[primary]?.[provider]?.voiceId) throw new Error('请先为默认语言「' + titleOf(primary) + '」绑定音色，或切换默认语言。');
        for (const bindings of Object.values(slots)) {
            if (referenceOf(bindings.fish?.voiceId)) throw new Error('请在社区音色名称中检索序号，点选后再保存。');
        }
        const draft = {
            name: title.value, aliases: aliasList(), provider, bindings: slots[primary], group: folder.value,
            cardAvatar: card.value, avatar,
            namesByLanguage: Object.fromEntries(Object.entries(names).map(([code, control]) => [code, control.value])),
            autoName: autoName.querySelector('input').checked,
            language: primary, languageBindings: slots, ignoreTranslation: ignore.querySelector('input').checked,
            locked: locked.querySelector('input').checked, enabled: enabled.querySelector('input').checked,
        };
        return persist(lib => withCharacter(lib, draft, character), '角色音色已保存。');
    }, 'primary');
    const controls = box('vc-actions', button('取消', close), submit);
    if (character) controls.prepend(button('删除角色', () => {
        if (!ui.confirm(`删除“${character.name}”的全部音色绑定？已生成的录音会保留。`)) return;
        return persist(lib => ({ ...lib, characters: lib.characters.filter(c => roleId(c) !== roleId(character)) }), '角色已删除。');
    }, 'vc-danger'));
    const view = box('section vc-panel vc-editor',
        box('vc-bar', el('h3', '', character ? '编辑角色 · ' + character.name : '添加角色'), button('返回', close)),
        box('vc-grid', field('角色名称', title), field('角色别名', aliases)),
        translations,
        box('vc-options', field('分组', folder), enabled, locked),
        field('绑定角色卡 · 仅在这张卡或其群聊生效', card),
        box('vc-inline', upload, face, button('更换头像', () => upload.click()), clear),
        box('vc-bar', el('strong', '', '语言音色'), status, makeDefault), tabs,
        box('vc-translation', ignore, hint('开启后保留原文，可用日语音色直接朗读中文。')),
        panel, hint('每种语言分别绑定 ID。当前引擎用于所有语言，切换后保留其他引擎的绑定。锁定可防止自动学习或导入覆盖。'),
        controls);
    view.addEventListener('change', () => { modified = true; });
    view.addEventListener('input', () => { modified = true; });
    return { view, cancel: () => chooser.cancel(), dirty: () => modified, title };
}
