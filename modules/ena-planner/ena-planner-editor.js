import { createIdentifier } from '../../shared/common/identifier.js';
import { PLANNER_ROLES } from './ena-planner-messages.js';
import { BUILTIN_TEMPLATES, DEFAULT_PROMPT_BLOCKS } from './ena-planner-presets.js';

const byId = id => document.getElementById(id);
const roles = Object.entries(PLANNER_ROLES);
const isSystem = block => block.role === 'system';
const systemFirst = (a, b) => Number(isSystem(b)) - Number(isSystem(a));
const blockName = block => (block.name ?? '').trim() || block.content?.trim().split('\n', 1)[0].slice(0, 36) || '未命名区块';
const copy = {
    current: '当前提示词',
    create: '新模板名称',
    switch: (current, next) => '切换到「' + next + '」前，如何处理' + (current ? '「' + current + '」的修改' : '当前草稿') + '？',
    overwrite: name => '覆盖模板「' + name + '」？',
    remove: name => '删除区块「' + name + '」？',
    reset: '恢复默认提示词？当前区块将被替换。',
    deleted: name => '已删除模板「' + name + '」',
};

function bindMenu(toggle) {
    const menu = toggle.nextElementSibling;
    function setOpen(open) {
        toggle.setAttribute('aria-expanded', String(open));
        menu.hidden = !open;
        if (open) menu.querySelector('button:enabled')?.focus();
    }
    toggle.onclick = () => setOpen(menu.hidden);
    menu.onclick = () => setOpen(false);
    document.addEventListener('pointerdown', event => {
        if (!toggle.parentElement.contains(event.target)) setOpen(false);
    });
    document.addEventListener('focusin', event => {
        if (!toggle.parentElement.contains(event.target)) setOpen(false);
    });
    toggle.parentElement.onkeydown = event => {
        if (event.key !== 'Escape' || menu.hidden) return;
        event.stopPropagation();
        setOpen(false);
        toggle.focus();
    };
}

export function mountPromptEditor(config, save, ask) {
    const template = byId('ep_tpl_select');
    const list = byId('ep_prompt_list'), picker = byId('ep_block_select');
    const name = byId('ep_block_name'), role = byId('ep_block_role'), content = byId('ep_block_content');
    const up = byId('ep_up'), down = byId('ep_down'), undo = byId('ep_tpl_undo');
    const templates = config.promptTemplates = { __proto__: null, ...config.promptTemplates };
    const scroll = new WeakMap();
    let blocks, selected, undoTimer;

    function renderTemplates(active) {
        template.replaceChildren(new Option(copy.current, ''));
        template.options[0].disabled = true;
        for (const key of Object.keys(templates)) template.add(new Option(key, key));
        template.value = Object.hasOwn(templates, active) ? active : '';
        config.activePromptTemplate = template.value;
        byId('ep_tpl_save').disabled = !template.value;
        byId('ep_tpl_delete').disabled = !template.value || Object.hasOwn(BUILTIN_TEMPLATES, template.value);
    }

    function select(block) {
        if (selected) scroll.set(selected, content.scrollTop);
        selected = block;
        byId('ep_editor').hidden = !block;
        byId('ep_prompt_empty').hidden = !!block;
        picker.disabled = !block;
        const index = blocks.indexOf(block);
        picker.selectedIndex = index;
        for (const [i, button] of [...list.children].entries()) {
            button.setAttribute('aria-pressed', String(i === index));
        }
        if (!block) return;
        list.children[index].scrollIntoView({ block: 'nearest' });
        name.value = block.name ?? '';
        role.value = block.role;
        content.value = block.content ?? '';
        content.scrollTop = scroll.get(block) ?? 0;
        up.disabled = !canMove(-1);
        down.disabled = !canMove(1);
    }

    function updateLabel(block, index) {
        const button = list.children[index];
        const label = blockName(block);
        button.firstChild.textContent = label;
        button.title = label;
        button.lastChild.textContent = PLANNER_ROLES[block.role];
        picker.options[index].text = label;
    }

    function render(block) {
        list.replaceChildren();
        picker.replaceChildren();
        blocks.forEach((item, index) => {
            const button = document.createElement('button');
            button.append(document.createElement('span'), document.createElement('small'));
            button.onclick = () => select(item);
            list.append(button);
            picker.add(new Option());
            updateLabel(item, index);
        });
        select(block);
    }

    // Match the request: system instructions precede the context and dialogue.
    function load(items) {
        blocks = config.promptBlocks = structuredClone(items);
        blocks.sort(systemFirst);
        render(blocks[0]);
    }
    function insert(block) {
        const firstTurn = blocks.findIndex(item => !isSystem(item));
        const index = isSystem(block) && firstTurn >= 0 ? firstTurn : blocks.length;
        blocks.splice(index, 0, block);
        render(block);
        save();
    }
    function canMove(offset) {
        const neighbor = blocks[blocks.indexOf(selected) + offset];
        return neighbor && isSystem(neighbor) === isSystem(selected);
    }
    function move(offset) {
        if (!canMove(offset)) return;
        const index = blocks.indexOf(selected);
        blocks.splice(index, 1);
        blocks.splice(index + offset, 0, selected);
        render(selected);
        save();
    }

    for (const [key, label] of roles) {
        role.add(new Option(label, key));
        const add = document.createElement('button');
        add.textContent = label;
        add.onclick = () => {
            insert({ id: createIdentifier(), role: key, name: '', content: '' });
            content.focus();
        };
        byId('ep_role_menu').append(add);
    }
    bindMenu(byId('ep_add_prompt'));
    bindMenu(byId('ep_tpl_more'));
    picker.onchange = () => select(blocks[picker.selectedIndex]);
    role.onchange = () => {
        const regroup = isSystem(selected) !== (role.value === 'system');
        selected.role = role.value;
        if (regroup) {
            blocks.splice(blocks.indexOf(selected), 1);
            insert(selected);
        } else {
            updateLabel(selected, blocks.indexOf(selected));
            save();
        }
    };
    name.oninput = () => {
        selected.name = name.value;
        updateLabel(selected, blocks.indexOf(selected));
        save();
    };
    content.oninput = () => {
        selected.content = content.value;
        if (!selected.name?.trim()) updateLabel(selected, blocks.indexOf(selected));
        save();
    };
    up.onclick = () => move(-1);
    down.onclick = () => move(1);
    byId('ep_remove').onclick = () => ask(copy.remove(blockName(selected)), () => {
        const index = blocks.indexOf(selected);
        blocks.splice(index, 1);
        render(blocks[Math.min(index, blocks.length - 1)]);
        save();
    });
    byId('ep_reset_prompt').onclick = () => ask(copy.reset, () => {
        load(DEFAULT_PROMPT_BLOCKS);
        renderTemplates('');
        save();
    });
    function hasDraft() {
        const saved = templates[config.activePromptTemplate] ?? DEFAULT_PROMPT_BLOCKS;
        return JSON.stringify(blocks) !== JSON.stringify([...saved].sort(systemFirst));
    }
    function saveTemplate(key, next = key) {
        clearUndo();
        templates[key] = structuredClone(blocks);
        if (next !== key) load(templates[next]);
        renderTemplates(next);
        save();
    }
    function saveAs(next) {
        ask(copy.create, key => {
            const accept = () => saveTemplate(key, next);
            if (Object.hasOwn(templates, key)) ask(copy.overwrite(key), accept);
            else accept();
        }, { naming: true });
    }
    template.onchange = () => {
        const next = template.value;
        const current = config.activePromptTemplate;
        const switchToNext = () => {
            load(templates[next]);
            renderTemplates(next);
            save();
        };
        if (!hasDraft()) return switchToNext();
        template.value = current;
        const dialog = byId('ep_switch');
        dialog.querySelector('h2').textContent = copy.switch(current, next);
        dialog.returnValue = '';
        dialog.onclose = () => {
            if (dialog.returnValue === 'discard') switchToNext();
            if (dialog.returnValue === 'save') {
                if (current) saveTemplate(current, next);
                else saveAs(next);
            }
        };
        dialog.showModal();
    };
    byId('ep_tpl_save').onclick = () => saveTemplate(config.activePromptTemplate);
    byId('ep_tpl_saveas').onclick = () => saveAs();

    function clearUndo() {
        clearTimeout(undoTimer);
        undo.hidden = true;
        undo.querySelector('button').onclick = null;
    }
    byId('ep_tpl_delete').onclick = () => {
        const key = config.activePromptTemplate;
        const previous = templates[key];
        const original = blocks;
        delete templates[key];
        renderTemplates('');
        clearUndo();
        undo.querySelector('span').textContent = copy.deleted(key);
        undo.querySelector('button').onclick = () => {
            templates[key] = previous;
            renderTemplates(blocks === original ? key : config.activePromptTemplate);
            clearUndo();
            save();
        };
        undo.hidden = false;
        undoTimer = setTimeout(clearUndo, 5000);
        save();
    };
    renderTemplates(config.activePromptTemplate);
    load(config.promptBlocks);
    return { hasDraft };
}
