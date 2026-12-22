import { el as node } from '../ui.js';
export { node };

export const row = (...children) => node('div', 'row tts-agent-row', ...children);
export const note = text => node('div', 'muted', text);
export const field = (name, control) => node('label', 'field', node('span', '', name), control);
export const panel = (name, ...children) => node('section', 'section tts-agent-section', node('h3', '', name), ...children);
export const fold = (name, ...children) => node('details', 'tts-agent-fold', node('summary', '', name), ...children);
export const dump = text => node('pre', 'tts-agent-code', text);
export function button(title, callback, kind = '') {
    const btn = node('button', 'btn ' + kind, title);
    btn.type = 'button';
    btn.addEventListener('click', callback);
    return btn;
}
export function textField(object, key, { type = 'text', placeholder = '', rows, min, max, step } = {}) {
    const el = node(rows ? 'textarea' : 'input', 'input');
    if (rows) el.rows = rows;
    else el.type = type;
    if (min != null) Object.assign(el, { min, max, step: step ?? 1 });
    el.value = String(object[key] ?? '');
    el.placeholder = placeholder;
    el.autocomplete = type === 'password' ? 'new-password' : 'off';
    el.spellcheck = false;
    el.addEventListener('input', () => { object[key] = type === 'number' ? Number(el.value) : el.value; });
    return el;
}
export function select(items, current, change) {
    const el = node('select', 'input');
    for (const [key, label] of items) {
        const option = node('option', '', label);
        option.value = String(key);
        option.selected = key === current;
        el.append(option);
    }
    el.addEventListener('change', () => change(el.value));
    return el;
}

// The two editors share one settings record. A draft and a save receipt are
// scoped to the mounted view; credentials are never copied to template JSON.
export function editor(root, ctx, { key, index, title, create, draw }) {
    const settings = structuredClone(ctx.settings ?? {});
    if (!settings[key]?.length) settings[key] = [create()];
    const presets = settings[key];
    if (!presets[settings[index]]) settings[index] = 0;
    const controller = new AbortController();
    const signal = ctx.signal ? AbortSignal.any([controller.signal, ctx.signal]) : controller.signal;
    const shell = node('div', 'tts-agent');
    const body = node('div', 'tts-agent-body');
    const status = node('span', 'muted');
    status.setAttribute('role', 'status');
    let reset;
    let saving = false;
    function change() { status.textContent = '修改后请保存'; }
    function report(error) {
        if (!signal.aborted) ctx.notify(error.message || '操作失败。', true);
    }
    async function persist() {
        if (saving || signal.aborted) return;
        const names = presets.map(item => item.name.trim());
        if (names.includes('') || new Set(names).size !== names.length) throw new Error('每个预设都需要不同的名称。');
        if ([...shell.querySelectorAll('input')].some(input => input.validity?.valid === false)) throw new Error('请检查参数范围。');
        saving = true;
        shell.inert = true;
        status.textContent = '正在保存…';
        try {
            const latest = ctx.getConfig?.()?.studio?.agent ?? settings;
            const next = structuredClone({ ...latest, [key]: presets, [index]: settings[index] });
            if (key === 'apiPresets') {
                for (const k of ['retries', 'timeout', 'tavern', 'tavernName', 'languageMode', 'includeThoughts', 'avatarChain', 'director', 'directorStrength']) {
                    next[k] = settings[k];
                }
            }
            next[key].forEach((item, i) => { item.name = names[i]; });
            if (await ctx.save(next) === false) throw new Error('保存失败，已保留本页草稿。');
            if (signal.aborted) return;
            status.textContent = '已保存';
            ctx.notify(`${title}已保存`);
        } catch (error) {
            status.textContent = '保存失败';
            report(error);
        } finally {
            shell.inert = false;
            saving = false;
        }
    }
    const controls = row();
    function uniqueName(label) {
        let name = label;
        for (let n = 2; presets.some(item => item.name.trim() === name); n++) name = label + ' ' + n;
        return name;
    }
    function append(item) {
        if (signal.aborted) return;
        presets.push({ ...item, name: uniqueName(item.name) });
        choose(presets.length - 1);
    }
    function choose(i) {
        settings[index] = Number(i);
        change();
        render();
    }
    function render() {
        reset?.();
        const active = settings[index];
        const item = presets[active];
        const picker = select(presets.map((p, i) => [i, p.name]), active, choose);
        picker.setAttribute('aria-label', title);
        const name = textField(item, 'name');
        name.addEventListener('input', () => { picker.options[active].textContent = name.value || '未命名'; });
        const remove = button('删除', () => {
            if (!confirm(`删除“${item.name}”？保存后生效。`)) return;
            presets.splice(active, 1);
            choose(Math.max(0, active - 1));
        });
        remove.disabled = presets.length === 1;
        controls.replaceChildren(picker, button('新建', () => append(create())),
            button('复制', () => append({ ...structuredClone(item), name: item.name + ' 副本' })), remove,
            button('保存', () => { persist().catch(report); }, 'primary'));
        body.replaceChildren(field('预设名称', name));
        reset = draw({ body, settings, item, ctx, signal, report, change, append });
    }
    controls.classList.add('tts-agent-actions');
    shell.addEventListener('input', event => {
        if (event.target.matches('textarea, input.input')) change();
    });
    shell.append(row(node('h3', '', title), status), controls, body);
    root.replaceChildren(shell);
    render();
    return () => {
        controller.abort();
        reset?.();
        shell.remove();
    };
}
