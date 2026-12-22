import { button, el, field, input, row, select, small } from './ui.js';
import { eventsFor, trackFor } from './sound-timeline.js';
import { roleCues as cues } from './sound-presets.js';
import { lyric } from './script.js';

const modeOf = event => event.cue === 'stop' ? 'stop' : event.kind || 'loop';
const actionName = { loop: '循环', once: '单次', stop: '停止' };
const fearVersions = { female: '女声', male: '男声' };
const clip = row => lyric(row.text || '');
const who = actor => [actor.group, actor.name].filter(Boolean).join(' / ');

function number(value, max, step = 1) {
    const control = input(value ?? 0, 'number');
    Object.assign(control, { min: 0, max, step });
    return control;
}

function eventFields(event, actors, items, tracks, words) {
    const initial = modeOf(event) === 'stop' ? 'stop' : event.cue === 'search' ? 'search'
        : Object.hasOwn(cues, event.cue) ? 'role' : 'asset';
    const source = select([['asset', '指定素材'], ['role', '角色预设'], ['search', '音效关键词'], ['stop', '停止某轨']], initial);
    const kind = select([['loop', '循环'], ['once', '单次']], modeOf(event) === 'once' ? 'once' : 'loop');
    const assets = select([['', '选择本地素材'], ...items.map(a => [a.id, [a.speaker, a.name].filter(Boolean).join(' · ')])], event.assetId || '');
    const actor = select([['', '选择角色'], ...actors.map(a => [a.id, who(a)])],
        event.roleId || actors.find(a => a.name === event.speaker)?.id || '');
    const action = select(Object.entries(cues), Object.hasOwn(cues, event.cue) ? event.cue : 'fear');
    const fear = select([['', '自动'], ...Object.entries(fearVersions)], event.fearVariant || '');
    const keyword = input(event.keyword, 'text', '例如 rain on roof');
    const stop = select([...tracks], trackFor(event));
    const anchor = input(event.anchor, 'text', '留空从句首算起');
    anchor.maxLength = 80;
    const delay = number(event.offsetMs, 300000);
    const duration = number(event.durationMs, 3600000);
    const level = number(event.volume ?? 1, 1, .01);
    const fields = el('div', 'group');
    const timing = el('div', 'columns', field('锚词', anchor), field('额外延迟（毫秒）', delay));
    const mix = el('div', 'columns', field('持续毫秒（0 自动）', duration), field('音量（0–1）', level));
    const region = el('div', 'columns', field('音效来源', source), field('播放方式', kind));
    const track = small('');
    const asset = () => items.find(a => a.id === assets.value);
    function update() {
        const type = source.value;
        region.lastElementChild.hidden = mix.hidden = type === 'stop';
        if (type === 'stop') fields.replaceChildren(field('停止轨道', stop));
        if (type === 'asset') fields.replaceChildren(field('本地素材', assets));
        if (type === 'search') fields.replaceChildren(field('英文关键词', keyword, 'rain、wind、door knock、door open、door close、thunder 内置免填。'));
        if (type === 'role') {
            fields.replaceChildren(el('div', 'columns', field('绑定角色', actor), field('角色动作', action)));
            fields.append(action.value === 'fear'
                ? field('呼吸版本', fear, '真人录音，可离线播放。手选版本优先。')
                : small('手选人声会直接指定此轨，生成缺失素材可能计费。'));
        }
        track.hidden = type === 'stop';
        track.textContent = kind.value === 'once' ? '单次音效轨 · 可与场景同时播放'
            : type === 'role' || (type === 'asset' && (asset()?.speaker || asset()?.roleId))
                ? '角色轨 · 同一角色的新循环替换旧循环' : '场景轨 · 新循环替换当前场景';
    }
    source.onchange = kind.onchange = action.onchange = update;
    assets.onchange = () => {
        if (asset()?.kind) kind.value = asset().kind;
        update();
    };
    update();
    function read() {
        const type = source.value;
        for (const control of type === 'stop' ? [delay] : [delay, duration, level]) {
            if (control.value === '' || !Number.isFinite(+control.value) || +control.value < 0 || +control.value > +control.max
                || (control !== level && !Number.isInteger(+control.value))) throw new Error('请检查延迟、持续时间或音量的取值');
        }
        const result = { kind: type === 'stop' ? 'stop' : kind.value, anchor: anchor.value.trim(), offsetMs: +delay.value };
        if (result.anchor && !words.includes(result.anchor)) throw new Error('请填写本句台词中的原词作为锚词');
        if (type === 'stop') return { ...result, track: stop.value, cue: 'stop' };
        result.durationMs = +duration.value;
        result.volume = +level.value;
        if (type === 'asset') {
            const item = asset();
            if (!item) throw new Error('请选择本地素材');
            Object.assign(result, { cue: 'asset', assetId: item.id, name: item.name, speaker: item.speaker || '' });
            if (item.roleId) result.roleId = item.roleId;
            result.authored = true;
        } else if (type === 'role') {
            const person = actors.find(a => a.id === actor.value);
            if (!person) throw new Error('请选择已绑定音色的角色');
            Object.assign(result, { authored: true, cue: action.value, speaker: person.name, roleId: person.id });
            if (action.value === 'fear' && Object.hasOwn(fearVersions, fear.value)) result.fearVariant = fear.value;
        } else {
            const term = keyword.value.trim().replace(/ +/g, ' ');
            if (!/^[a-z][a-z '-]{1,63}$/i.test(term)) throw new Error('请使用 2–64 个英文字母、空格、连字符或撇号');
            Object.assign(result, { cue: 'search', keyword: term });
        }
        result.track = result.kind === 'once' ? 'effect' : trackFor(result);
        return result;
    }
    return { node: el('div', 'group sound-fields', region, fields, track, timing, mix), read };
}

export function soundEditor(ctx, index, items = []) {
    const { transport, signal } = ctx;
    const owner = transport.state;
    const title = el('summary', '', '本楼环境音');
    const root = el('details', 'section sound-editor-panel', title);
    const explicit = Number.isInteger(index);
    root.open = explicit;
    if (!owner?.rows.length || owner.detached) {
        root.append(small('先朗读一楼，再为其中的台词安排环境音。'));
        return root;
    }
    const actors = ctx.characters();
    const body = el('fieldset', 'group');
    const feedback = small('');
    feedback.setAttribute('role', 'status');
    root.append(body, feedback);
    let busy = false;
    function show(i) {
        const line = owner.rows[i];
        const events = eventsFor(line);
        const tracks = new Map([['scene', '场景轨'], ['effect', '全部单次音效']]);
        for (const actor of actors) tracks.set('role:' + actor.id, '角色 · ' + who(actor));
        const names = new Map(items.map(a => [a.id, a.name]));
        const positions = el('div', 'sound-positions');
        let count = 0;
        function describe(e) {
            const kind = modeOf(e);
            const name = kind === 'stop' ? tracks.get(trackFor(e)) || trackFor(e)
                : names.get(e.assetId) || e.name || e.keyword || cues[e.cue] || '素材缺失';
            return [actionName[kind], e.speaker, name, e.cue === 'fear' && fearVersions[e.fearVariant],
                e.anchor && '「' + e.anchor + '」', e.offsetMs && '+' + e.offsetMs + 'ms']
                .filter(Boolean).join(' · ');
        }
        const choices = owner.rows.map((r, n) => {
            const list = eventsFor(r);
            for (const e of list) {
                const key = trackFor(e);
                if (!tracks.has(key)) tracks.set(key, e.speaker || key);
                const label = '第 ' + (n + 1) + ' 句 · ' + describe(e);
                count++;
                positions.append(button(label, () => show(n), '', 'position'));
            }
            return [String(n), (n + 1) + '. ' + (list.length ? '〔' + list.length + '〕' : '') + clip(r).slice(0, 34)];
        });
        title.textContent = '本楼环境音 · ' + count + ' 项';
        const choose = select(choices, String(i), value => show(Number(value)));
        const edit = el('div', 'group');
        const list = el('div', 'group');
        async function persist(next) {
            if (busy || signal?.aborted) return;
            if (owner !== transport.state || owner.rows[i] !== line) throw new Error('楼层或台词已更改，请重新打开音效编辑');
            body.disabled = busy = true;
            try {
                await transport.setSounds(owner, i, next);
                if (signal?.aborted || owner !== transport.state) return;
                show(i);
                feedback.textContent = '已保存第 ' + (i + 1) + ' 句的环境音';
            } finally { body.disabled = busy = false; }
        }
        function open(pos) {
            add.hidden = true;
            const form = eventFields(events[pos] || {}, actors, items, tracks, clip(line));
            const save = button('保存本句音效', async () => {
                const next = [...events];
                next[pos] = form.read();
                await persist(next);
            }, '', 'primary');
            edit.replaceChildren(form.node, row(save, button('取消', () => { edit.replaceChildren(); add.hidden = false; })));
        }
        events.forEach((event, pos) => list.append(el('div', 'sound-item', el('span', '', describe(event)),
            button('编辑', () => open(pos)), button('删除', () => persist(events.filter((_, n) => n !== pos))))));
        const add = button('添加音效', () => open(events.length));
        add.disabled = !!line.invalid || events.length >= 12;
        feedback.textContent = '';
        body.replaceChildren(...(count ? [el('details', '', el('summary', '', '查看使用位置'), positions)] : []),
            field('选择台词', choose), small(clip(line) || '请先修复本句台词'), list, add, edit);
        if (!events.length && !line.invalid) open(0);
    }
    show(explicit && owner.rows[index] ? index : owner.index || 0);
    return root;
}
