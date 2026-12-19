import { el, button, ib, icon, row, host, input, small, field, select, notify } from './ui.js';
import { lyric, speechSource } from './script.js';
import { createFloorHistory } from './floors.js';
import { labelOf, modelFor, models } from './engine.js';
import { resolveFishModel } from './fish-cues.js';
import { listTakes, selectTake } from './recordings/index.js';

function locate(messageId, line, source) {
    const content = document.querySelector('.mes[mesid="' + messageId + '"] .mes_text');
    if (!content) return notify('请先载入这一楼', true);
    const original = lyric(source.slice(line.start, line.end)).replace(/\s/g, '');
    const words = lyric(line.text).replace(/\s/g, '');
    const needle = !line.edited || original.includes(words) ? words : original || words;
    const before = source.slice(0, line.start).replace(/\s/g, '');
    const ordinal = needle ? before.split(needle).length - 1 : 0;
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    let text = '';
    const positions = [];
    while (walker.nextNode()) {
        const node = walker.currentNode;
        if (node.parentElement.closest('pre,code,.xb-tts-tag,script,style')) continue;
        for (let i = 0; i < node.length; i++) {
            if (!/\s/.test(node.data[i])) {
                positions.push({ node, i });
                text += node.data[i];
            }
        }
    }
    let idx = -1;
    for (let k = 0; k <= ordinal && needle; k++) {
        const found = text.indexOf(needle, idx + 1);
        if (found === -1) break;
        idx = found;
    }
    if (idx === -1) {
        content.scrollIntoView({ block: 'center', behavior: 'smooth' });
        notify('已定位到原楼层，正文展示与台词有差异');
        return;
    }
    const from = positions[idx], to = positions[idx + needle.length - 1];
    const range = document.createRange();
    range.setStart(from.node, from.i);
    range.setEnd(to.node, to.i + 1);
    from.node.parentElement.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (globalThis.Highlight && CSS.highlights) {
        const mark = new Highlight(range);
        CSS.highlights.set('xb-tts-reading', mark);
        setTimeout(() => {
            if (CSS.highlights.get('xb-tts-reading') === mark) CSS.highlights.delete('xb-tts-reading');
        }, 2800);
    } else from.node.parentElement.animate?.([{ background: '#ffc85e80' }, { background: 'transparent' }], 2400);
}

const clock = n => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0');
const statuses = { playing: '正在朗读', paused: '已暂停', extracting: '准备台本', sending: '合成中', ended: '播放完毕', idle: '待播放', blocked: '点击继续', error: '重试' };
const compactStatus = { playing: '在读', paused: '暂停', extracting: '分析', sending: '合成', ended: '完毕', idle: '待播', blocked: '继续', error: '重试' };

const fishLabel = id => ({
    's2-pro': 'S2 Pro', 'drama-3': 'Drama 3', 's3-pro': 'S3 Pro', 's3-pro-free': 'S3 Pro Free',
    's2.1-pro': 'S2.1 Pro', 's2.1-pro-free': 'S2.1 Pro Free', s1: 'S1',
})[id] || id;

function editFishModel(edit, line, fallback, current, save, close) {
    const automatic = resolveFishModel({ ...line, fishOverride: '' }, fallback);
    const follow = (line.fishModel ? '跟随 Agent' : '跟随默认模型') + ' · ' + fishLabel(automatic);
    const ids = new Set(['s2-pro', 'drama-3', ...models.fish]);
    const choice = select([['', follow], ...Array.from(ids, id => [id, fishLabel(id)])], line.fishOverride || '', update);
    choice.setAttribute('aria-label', '本句 Fish 模型');
    const hint = small('');
    const apply = button('应用并播放本句', async () => {
        if (apply.disabled || (choice.value || automatic) === current) return;
        apply.disabled = choice.disabled = true;
        try { await save(choice.value); }
        finally { choice.disabled = false; update(); }
    }, 'play', 'primary');
    function update() {
        const model = choice.value || automatic;
        apply.disabled = model === current;
        const drama = model === 'drama-3';
        hint.textContent = (drama ? 'Drama 3 可能改变音色。' : '') + '优先复用已有录音，重新合成可能计费。';
    }
    update();
    const label = line.fishModel ? ['Agent 建议', fishLabel(line.fishModel), line.fishReason].filter(Boolean).join(' · ')
        : '默认模型 · ' + fishLabel(automatic);
    edit.replaceChildren(field(label, choice), hint, row(apply, button('取消', close)));
    choice.focus({ preventScroll: true });
    edit.scrollIntoView?.({ block: 'nearest' });
}

function position(panel, box, left = box.left, top = box.top) {
    if (!box.width || !box.height) return;
    const viewport = window.visualViewport;
    const x = viewport?.offsetLeft || 0, y = viewport?.offsetTop || 0;
    const right = x + (viewport?.width || window.innerWidth);
    const bottom = y + (viewport?.height || window.innerHeight);
    left = Math.max(x + 6, Math.min(right - box.width - 6, left));
    top = Math.max(y + 6, Math.min(bottom - box.height - 6, top));
    if (left === box.left && top === box.top) return;
    Object.assign(panel.style, { transform: 'none', left: left + 'px', top: top + 'px', bottom: 'auto', right: 'auto' });
}

function draggable(handle, panel) {
    handle.onpointerdown = e => {
        if (e.button !== 0 || !e.isPrimary) return;
        const box = panel.getBoundingClientRect();
        const dx = e.clientX - box.left, dy = e.clientY - box.top;
        handle.setPointerCapture(e.pointerId);
        handle.onpointermove = ev => {
            if (ev.pointerId === e.pointerId) position(panel, panel.getBoundingClientRect(), ev.clientX - dx, ev.clientY - dy);
        };
        handle.onlostpointercapture = () => { handle.onpointermove = null; };
    };
}

export function createPlayerView(ctx) {
    const { base, transport, settings, getConfig, snapshot, provider, latest, preferences } = ctx;
    let floor, floating, drawer, detailId, pinned = false;
    const slim = () => getConfig().studio?.mode === 'legacy';
    const history = createFloorHistory(ctx, openDrawer);

    function locateLine(state, i) {
        closeDrawer();
        const current = snapshot(state.messageId);
        if (current) locate(state.messageId, state.rows[i], speechSource(current.message.mes));
    }

    function choose(state, i) {
        const line = state.rows[i], take = state.takes[i];
        const binding = line.voice || {};
        return settings.open('picker', { speaker: line.speaker, language: line.language, ...binding,
            voiceId: binding.voiceId || take?.voiceId, provider: binding.provider || take?.provider || line.provider || provider(),
            choose: voice => transport.state === state && transport.edit(i, { voice }),
        });
    }

    function controller(state, isFloat) {
        const bar = el('div', 'deck');
        if (isFloat) {
            const grip = el('span', 'grip', icon('drag'));
            draggable(grip, floating.main);
            bar.append(grip);
        }
        const { index: i, rows, takes, status, messageId, error } = state;
        const line = rows[i], take = takes[i];
        const waiting = ['sending', 'extracting'].includes(status);
        const play = ib(status === 'playing' ? 'pause' : waiting ? 'stop' : 'play',
            status === 'playing' ? '暂停' : waiting ? '取消' : '播放', () => transport.start(messageId), 'primary');
        const more = ib('list', '台词与下载', () => openDrawer(state));
        const speaker = line?.speaker || (line?.narration ? '旁白' : line?.voice?.name || take?.speaker || '朗读');
        const name = line ? button(speaker, () => choose(state, i), '', 'who') : el('b', '', speaker);
        name.title = '更换本句音色';
        const title = el('div', 'now', name,
            small((line ? (i + 1) + '/' + rows.length + ' · ' : '') + statuses[status]));
        if (line && isFloat) {
            title.append(ib('edit', '编辑本句', async () => {
                await openDrawer(state);
                drawer?.main.querySelector('.line.current [aria-label="编辑台词"]')?.click();
            }), ib('retry', '重抽本句', () => transport.jump(i, { single: true, fresh: true })));
        }
        const caption = button(error || (line ? lyric(line.text) : '正在准备…'), () => line ? locateLine(state, i) : settings.open(), '', 'caption');
        caption.classList.toggle('failed', !!error);
        const progress = input(0, 'range');
        progress.step = '0.05';
        progress.setAttribute('aria-label', '本句进度');
        progress.oninput = () => transport.seek(+progress.value);
        const time = small('');
        time.className += ' clock';
        const track = el('div', 'track', progress, time);
        const prev = ib('prev', '上一句', () => transport.jump(i - 1));
        const next = ib('next', '下一句', () => transport.jump(i + 1));
        prev.disabled = i === 0;
        next.disabled = i + 1 >= rows.length;
        const stop = ib('stop', '停止朗读', () => transport.stop());
        const buttons = el('div', 'controls', prev, play, next, stop, more,
            isFloat && take ? ib('download', '下载当前录音', () => transport.download('single', getConfig().studio?.lyrics !== false, i))
                : ib('settings', '设置', () => settings.open()));
        bar.append(el('div', 'body', title, caption, track), buttons);
        return bar;
    }

    function updateClock(view, state) {
        const capsule = view?.main.querySelector('.mini');
        if (capsule) {
            const ratio = state?.duration ? Math.min(1, state.progress / state.duration) : 0;
            capsule.style.setProperty('--played', (100 * ratio).toFixed(2) + '%');
            return;
        }
        const range = view?.main.querySelector('.track input');
        if (!range) return;
        range.max = state.duration || 1;
        range.value = state.progress;
        range.disabled = !state.duration;
        range.nextElementSibling.textContent = clock(state.progress) + ' / ' + clock(state.duration);
    }

    function closeDrawer() {
        drawer?.container.remove();
        drawer = null;
        detailId = null;
    }

    function lineView(state, i) {
        const { rows, takes, sourceId } = state;
        const line = rows[i], take = takes[i];
        const content = el('div', 'line');
        const edit = el('div', 'group editor');
        edit.hidden = true;
        const engine = take?.provider || line.voice?.provider || line.provider || provider();
        const who = button(line.speaker || (line.narration ? '旁白' : take?.speaker || '默认'), () => choose(state, i), 'users', 'speaker');
        const engineLabel = small(labelOf(engine) + (take ? ' · 已录制' : ''));
        const heading = row(small(String(i + 1).padStart(2, '0')), who, engineLabel);
        let modelButton;
        const closeEditor = () => {
            edit.hidden = true;
            edit.replaceChildren();
            if (modelButton) {
                modelButton.disabled = false;
                modelButton.setAttribute('aria-expanded', 'false');
            }
            updateDrawer(state);
        };
        if (engine === 'fish') {
            const fallback = modelFor('fish', getConfig());
            // A restored take can predate today's default or Agent settings.
            const current = take?.model || resolveFishModel(line, fallback);
            modelButton = button(fishLabel(current), () => {
                if (!edit.hidden) return closeEditor();
                edit.hidden = false;
                modelButton.setAttribute('aria-expanded', 'true');
                editFishModel(edit, line, modelFor('fish', getConfig()), current, fishOverride => {
                    if (transport.state !== state || state.rows[i] !== line) return;
                    return transport.edit(i, { fishOverride });
                }, closeEditor);
            }, 'down', 'fish-model');
            modelButton.dataset.model = current;
            modelButton.title = '切换本句模型 · ' + fishLabel(current);
            modelButton.setAttribute('aria-label', modelButton.title);
            modelButton.setAttribute('aria-expanded', 'false');
            heading.classList.add('fish-heading');
            if (take) engineLabel.replaceChildren(el('span', 'fish-provider', labelOf(engine) + ' · '), '已录制');
            heading.append(modelButton);
        }
        who.title = '更换本句音色';
        const read = button(lyric(line.text), () => { closeDrawer(); return transport.jump(i); }, '', 'utterance');
        const editText = () => {
            if (!edit.hidden && !edit.querySelector('select')) return closeEditor();
            if (modelButton) {
                modelButton.disabled = true;
                modelButton.setAttribute('aria-expanded', 'false');
            }
            edit.hidden = false;
            const text = input(line.text, 'textarea');
            const emotion = input(line.emotion);
            const context = input(line.context);
            edit.replaceChildren(field('台词与句内动作', text),
                el('div', 'columns', field('情绪', emotion), field('语气提示', context)),
                row(button('保存并重试本句', () => {
                    if (transport.state !== state) return;
                    closeEditor();
                    return transport.edit(i, { text: text.value.trim(), emotion: emotion.value.trim(), context: context.value.trim() });
                }, 'retry', 'primary'), button('取消', closeEditor)));
            text.focus();
        };
        const actions = el('div', 'actions',
            ib('play', '从这里连播', () => transport.jump(i)), ib('locate', '定位原文', () => locateLine(state, i)),
            ib('edit', '编辑台词', editText), ib('retry', '重新生成本句', () => transport.jump(i, { fresh: true, single: true })));
        if (take) {
            actions.append(ib('download', '下载本句', () => transport.download('single', getConfig().studio?.lyrics !== false, i)));
            if (take.id) {
                const variants = button('版本', async () => {
                    const entries = await listTakes(sourceId, i, take.requestKey);
                    if (entries.length < 2) return notify('只有一个版本');
                    const choice = select(entries.map((v, pos) => [v.id, '第 ' + (pos + 1) + ' 版']), take.id, async value => {
                        const selected = await selectTake(sourceId, i, take.requestKey, Number(value));
                        if (transport.state !== state) return;
                        transport.select(selected);
                        await transport.jump(i, { single: true });
                    });
                    choice.setAttribute('aria-label', '选择录音版本');
                    variants.replaceWith(choice);
                    choice.focus();
                });
                actions.append(variants);
            }
        }
        content.append(heading, read, actions, edit);
        content.classList.toggle('current', i === state.index);
        content._row = line;
        content._take = take;
        return content;
    }

    function updateDrawer(state) {
        if (!drawer || state !== detailId) return;
        const entries = drawer.main.querySelector('.entries');
        state.rows.forEach((line, i) => {
            const old = entries.children[i];
            if (!old) entries.append(lineView(state, i));
            else if (old._row !== line || (old._take !== state.takes[i] && old.querySelector('.editor').hidden)) old.replaceWith(lineView(state, i));
            else old.classList.toggle('current', i === state.index);
        });
        const info = drawer.main.querySelector('.drawer-status');
        info.classList.toggle('failed', !!state.error);
        info.textContent = state.error || (statuses[state.status] + ' · ' + state.takes.filter(Boolean).length + ' / ' + state.rows.length);
    }

    async function openDrawer(state) {
        closeDrawer();
        detailId = state;
        drawer = host('xb-tts-lines', base);
        const { main } = drawer;
        main.classList.add('shade');
        const entries = el('div', 'entries');
        const play = button('整楼连播', () => transport.jump(0), 'play', 'primary');
        const refresh = button('重新抽取', () => {
            if (!confirm('重新生成台本会替换本楼的手动编辑，保留已有录音。继续吗？')) return;
            closeDrawer();
            return transport.start(state.messageId, { regenerate: true });
        }, 'retry');
        const lyrics = () => getConfig().studio?.lyrics !== false;
        const download = row(button('分段 ZIP', () => transport.download('zip', lyrics()), 'download'),
            button('合并 WAV', () => transport.download('wav', lyrics()), 'download'));
        const rate = select(['0.75', '1', '1.25', '1.5', '1.75', '2'].map(v => [v, v + '×']), state.rate, async value => {
            await preferences({ rate: +value }); transport.setRate(+value);
        });
        rate.setAttribute('aria-label', '播放倍速');
        const top = el('header', 'bar', el('h2', '', '台词 · #' + state.messageId), ib('settings', '设置', () => settings.open()), ib('close', '收起台词', closeDrawer));
        const tools = el('div', 'tools', row(play, ib('stop', '停止', () => transport.stop()), rate, refresh), el('span', 'drawer-status muted'));
        main.append(el('div', 'sheet', top, tools, entries, el('footer', 'bar', download, ib('library', '录音库', () => settings.open('library')))));
        main.onpointerdown = e => { if (e.target === main) closeDrawer(); };
        main.onkeydown = e => { if (e.key === 'Escape') closeDrawer(); };
        updateDrawer(state);
        await drawer.ready;
        if (drawer?.main !== main) return;
        const current = entries.children[state.index];
        if (current) entries.scrollTop = current.getBoundingClientRect().top - entries.getBoundingClientRect().top - 12;
        play.focus({ preventScroll: true });
    }

    function toggleSize() {
        pinned = !pinned;
        refresh();
        floating?.main.querySelector('.resize')?.focus({ preventScroll: true });
    }

    // Keep the controls mounted between lines so focus and pointer capture
    // survive a synthesis response, pause or automatic jump.
    function createMini(panel) {
        const prev = ib('up', '上一句', () => transport.jump(transport.state.index - 1), 'mini-jump');
        const next = ib('down', '下一句', () => transport.jump(transport.state.index + 1), 'mini-jump');
        const play = ib('play', '朗读', () => {
            const id = transport.state?.messageId ?? latest();
            if (id < 0) return notify('没有可朗读的回复');
            pinned = true;
            return transport.start(id);
        }, 'mini-play');
        const label = el('span', 'mini-label');
        const count = el('span', 'mini-count');
        const info = el('span', 'grip', label, count);
        info.setAttribute('role', 'status');
        info.setAttribute('aria-atomic', 'true');
        draggable(info, panel);
        const stop = ib('stop', '停止朗读', () => transport.stop(), 'mini-stop');
        const lines = ib('list', '台词与下载', () => openDrawer(transport.state));
        lines.textContent = '词';
        const expand = ib('up', '展开', toggleSize, 'resize');
        const config = ib('settings', '设置', () => settings.open());
        const mini = el('div', 'mini', play, info, stop, lines, el('span', 'mini-sep'), expand, config);
        const root = el('div', 'mini-wrap', prev, mini, next);
        return state => {
            const total = state?.rows.length || 0;
            const i = state?.index ?? 0;
            const status = state?.status || 'ready';
            const waiting = status === 'extracting' || status === 'sending';
            if (mini.dataset.status !== status) {
                mini.dataset.status = status;
                label.textContent = compactStatus[status] || '朗读';
                const action = status === 'playing' ? '暂停' : waiting ? '取消' : status === 'error' ? '重试' : state ? '播放' : '朗读';
                play.title = action;
                play.setAttribute('aria-label', action);
                play.replaceChildren(waiting ? el('span', 'mini-spinner') : icon(status === 'playing' ? 'pause' : status === 'error' ? 'retry' : 'play'));
            }
            const number = total ? (i + 1) + '/' + total : '';
            if (count.textContent !== number) count.textContent = number;
            count.hidden = lines.hidden = !total;
            prev.hidden = next.hidden = total < 2;
            prev.disabled = !i;
            next.disabled = i + 1 >= total;
            stop.hidden = expand.hidden = !state;
            stop.disabled = !waiting && !['playing', 'paused', 'blocked'].includes(status);
            config.hidden = !!state;
            const row = state?.rows[i];
            info.title = (state?.error || (row && lyric(row.text)) || statuses[status] || '朗读') + ' · 拖动移位';
            if (panel.firstElementChild !== root) panel.replaceChildren(root);
        };
    }

    function refreshFloating(state) {
        if (!floating) {
            floating = host('xb-tts-floating', base);
            floating.main.classList.add('floating');
            floating.mini = createMini(floating.main);
            bounds?.observe(floating.main);
        }
        if (!state || pinned) floating.mini(state);
        else {
            const active = controller(state, true);
            active.querySelector('.now').append(ib('down', '最小化', toggleSize, 'resize'));
            floating.main.replaceChildren(active);
        }
        updateClock(floating, state);
    }

    function refresh(state = transport.state, progressOnly = false) {
        if (progressOnly) {
            updateClock(floor, state);
            updateClock(floating, state);
            return;
        }
        const detached = state?.detached ? state : null;
        if (detached || slim()) state = null;
        if (state !== detailId) closeDrawer();
        if (!state || !getConfig().showFloorButton) {
            floor?.container.remove();
            floor = null;
            if (detached) history.sync(detached.messageId, detached);
        } else {
            history.remove(state.messageId);
            const target = document.querySelector('.mes[mesid="' + state.messageId + '"] .mes_text');
            if (target) {
                floor ??= host('xb-tts-floor', base, [], false);
                if (target.nextElementSibling !== floor.container) target.after(floor.container);
                floor.main.classList.add('inline');
                floor.main.replaceChildren(controller(state, false));
                updateClock(floor, state);
            }
        }
        if (!slim() && (getConfig().showFloatingButton || (state && !floor?.container.isConnected))) {
            refreshFloating(state);
        } else {
            bounds?.disconnect();
            floating?.container.remove();
            floating = null;
        }
        updateDrawer(state);
    }

    function fit() {
        const panel = floating?.main;
        if (panel) position(panel, panel.getBoundingClientRect());
    }
    const bounds = window.ResizeObserver && new window.ResizeObserver(fit);
    window.addEventListener('resize', fit);
    window.visualViewport?.addEventListener('resize', fit);
    return {
        refresh, history,
        dispose() {
            bounds?.disconnect();
            window.removeEventListener('resize', fit);
            window.visualViewport?.removeEventListener('resize', fit);
            floor?.container.remove(); floating?.container.remove(); closeDrawer(); history.clear();
            globalThis.CSS?.highlights?.delete('xb-tts-reading');
        },
    };
}
