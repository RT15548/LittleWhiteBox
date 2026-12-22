import { autoReplyButton, el, button, ib, icon, input, select, small, host, notify } from './ui.js';
import { anchorCard, dockBar, dragPanel } from './floating.js';
import { lyric } from './script.js';
import { createRadio } from './radio.js';
import { ambienceControls, avatarChain, chorus, original, repairLabel, soundEditor, speaker, typeBadges } from './presentation.js';

const clock = n => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0');
export const statuses = {
    playing: '正在朗读', paused: '已暂停', extracting: '准备台本', sending: '合成中', ended: '播放完毕',
    idle: '待播放', prepared: '台词已就绪', blocked: '点击继续', error: '重试', waiting: '等待下一句',
};

function nextCaption(state) {
    const index = state?.waitTarget ?? state?.resumeIndex;
    const line = state?.rows[index];
    return line ? '下一句 · ' + speaker(line, state.takes[index]) + '：' + lyric(line.text) : '';
}

export function playbackRate({ getConfig, preferences, transport }) {
    const current = transport.state?.rate || getConfig().studio?.rate || 1;
    const rate = select(['0.75', '1', '1.25', '1.5', '1.75', '2'].map(v => [v, v + '×']), current, async value => {
        await preferences({ rate: +value });
        transport.setRate(+value);
    });
    rate.setAttribute('aria-label', '播放倍速');
    return rate;
}

function progress(root, state) {
    const range = root?.querySelector('.track input');
    const ratio = state?.duration ? Math.min(1, state.progress / state.duration) : 0;
    if (range) {
        range.max = state?.duration || 1;
        range.value = state?.progress || 0;
        range.disabled = !state?.duration;
        range.nextElementSibling.textContent = clock(state?.progress || 0) + ' / ' + clock(state?.duration || 0);
    }
    if (root) {
        root.style.setProperty('--played', (100 * ratio).toFixed(2) + '%');
        const waiting = state?.status === 'waiting' && Number.isFinite(state.waitRatio);
        root.classList.toggle('counting', waiting);
        if (waiting) root.style.setProperty('--wait', Math.max(0, Math.min(1, state.waitRatio)) + 'turn');
    }
}

export function createControls(ctx, { openDrawer, locateLine, choose, edit }) {
    const { base, transport, latest, settings, preferences, getConfig } = ctx;
    let floating, quick, dock, radio;

    function targetId() {
        const state = transport.state;
        if (!state || (state.status === 'ended' && state.resumeIndex == null)) return latest();
        return state.messageId;
    }

    function play() {
        const id = targetId();
        if (id < 0) return notify('没有可朗读的回复');
        return transport.start(id);
    }

    function playButton(run = play) {
        const action = ib('play', '朗读', () => action.dataset.status === 'gap' ? openDrawer(transport.state) : run(), 'toggle-play');
        action.paint = state => {
            const status = state?.status === 'error' && state.rows[state.index]?.invalid ? 'gap' : state?.status || 'ready';
            if (action.dataset.status === status) return;
            action.dataset.status = status;
            const working = status === 'extracting' || status === 'sending';
            const label = { playing: '暂停', waiting: '立即播放下一句', gap: '查看待补充的台词', error: '重试', ready: '朗读' }[status] ||
                (working ? '取消' : '播放');
            action.title = label;
            action.setAttribute('aria-label', label);
            action.replaceChildren(working ? el('span', 'mini-spinner')
                : icon(status === 'gap' ? 'list' : status === 'playing' ? 'pause' : status === 'error' ? 'retry' : 'play'));
        };
        return action;
    }

    function jumps() {
        const prev = ib('prev', '上一句', () => transport.jump(transport.state.index - 1), 'skip');
        const nextIndex = state => state.waitTarget ?? state.resumeIndex ?? (state.index + 1);
        const next = ib('next', '下一句', () => transport.jump(nextIndex(transport.state)), 'skip');
        return { prev, next, paint(state) {
            prev.disabled = !state?.index;
            next.disabled = !state || nextIndex(state) >= state.rows.length;
        } };
    }

    function link() {
        const count = ib('list', '台词与下载', () => openDrawer(transport.state), 'counter');
        count.paint = state => {
            const total = state?.rows.length || 0;
            const value = total ? (state.index + 1) + '/' + total : '';
            count.hidden = !total;
            count.title = '台词与下载 · ' + value;
            if (count.textContent !== value) count.textContent = value;
        };
        return count;
    }

    function closeQuick() {
        if (!quick) return;
        quick.unwatch?.();
        quick.ambience.dispose();
        quick.trigger?.setAttribute('aria-expanded', 'false');
        quick.container.remove();
        quick = null;
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('keydown', escape);
        document.removeEventListener('scroll', scroll, true);
    }
    function scroll(e) {
        if (quick && !e.composedPath().includes(quick.container)) closeQuick();
    }
    function outside(event) {
        const from = event.composedPath();
        if (!from.includes(quick.container) && !from.includes(quick.trigger) && !from.includes(floating?.container)) closeQuick();
    }
    function escape(e) { if (e.key === 'Escape') closeQuick(); }

    function closeRadio() {
        if (!radio) return;
        radio.dispose();
        radio = null;
        for (const view of [floating, dock]) if (view) view.main.hidden = false;
        transport.setRadio(false);
    }
    function openRadio() {
        closeQuick();
        if (radio) return;
        radio = createRadio(ctx, { close: closeRadio, start: playButton(), skip: jumps(), count: link(), edit, progress, statuses, play });
        for (const view of [floating, dock]) if (view) view.main.hidden = true;
        transport.setRadio(true);
        radio.paint(transport.state);
    }

    function toggleQuick(target, messageId) {
        const trigger = target || floating?.expand;
        if (quick?.trigger === trigger) return closeQuick();
        closeQuick();
        const card = quick = host('xb-tts-quick', base);
        card.trigger = trigger;
        card.messageId = messageId;
        trigger.setAttribute('aria-expanded', 'true');
        const pace = el('div', 'pace');
        for (const [value, label] of [['manual', '手动'], ['auto', '自动'], ['continuous', '连播']]) {
            const item = button(label, () => preferences({ pacing: value }));
            item.dataset.pacing = value;
            pace.append(item);
        }
        const generation = el('div', 'pace');
        for (const [prefetch, label] of [[false, '按需生成'], [true, '提前一句']]) {
            const option = button(label, () => preferences({ prefetch }));
            option.dataset.prefetch = String(prefetch);
            option.title = prefetch ? '播放时提前合成下一句，可能产生额外费用' : '播放到本句时才合成';
            generation.append(option);
        }
        const budget = el('div', 'generation', small('合成时机'), generation);
        const auto = autoReplyButton(ctx, 'auto-reply');
        const prepare = button('只准备台词', async () => {
            const id = messageId ?? targetId();
            if (id < 0) return notify('没有可朗读的回复');
            const prepared = await transport.start(id, { prepareOnly: true });
            if (prepared?.status === 'error') return openDrawer(prepared);
            if (prepared?.rows.length && transport.state === prepared) {
                notify('已准备 ' + prepared.rows.length + ' 句台词');
            }
        }, 'list');
        const prompts = button('提示词', () => { closeQuick(); return settings.open('prompt'); }, 'prompt');
        const replies = el('div', 'reply-options', auto, prepare, prompts);
        const config = ib('settings', '设置', () => { closeQuick(); settings.open(); }, 'gear');
        const listen = ib('radio', '电台模式', openRadio, 'radio-link');
        const current = () => messageId == null || transport.state?.messageId === messageId ? transport.state : null;
        const who = button('', () => {
            const state = current();
            if (chorus(state.rows[state.index])) return openDrawer(state);
            return choose(state, state.index);
        }, '', 'who');
        const status = small('');
        const tags = el('div', 'quick-tags');
        const editBtn = ib('edit', '编辑本句', () => edit(current()));
        const retry = ib('retry', '重抽本句', () => {
            const state = current();
            return state.rows[state.index].invalid ? transport.retryLine(state.index)
                : transport.jump(state.index, { single: true, fresh: true });
        });
        const caption = button('', () => locateLine(current(), current().index), '', 'caption');
        const source = el('div', 'quick-source');
        const upcoming = el('div', 'upcoming');
        const scrub = input(0, 'range');
        scrub.step = '0.05';
        scrub.setAttribute('aria-label', '本句进度');
        scrub.oninput = () => transport.seek(+scrub.value);
        const track = el('div', 'track', scrub, el('span', 'clock muted'));
        const sound = soundEditor(ctx.ambience, () => current().index);
        const line = el('div', 'quick-line', el('div', 'now', who, tags, editBtn, retry), caption, source, upcoming, track);
        const start = playButton(() => messageId == null ? play() : transport.start(messageId)), skip = jumps();
        const stop = ib('stop', '停止朗读', () => transport.stop());
        const more = ib('list', '台词与下载', () => openDrawer(current()));
        const rate = playbackRate(ctx);
        const actions = el('div', 'controls', skip.prev, start, skip.next, stop, more, rate);
        card.ambience = ambienceControls(ctx.ambience);
        const panel = el('section', 'quick popover', el('div', 'quick-top', pace, listen, config), budget, replies,
            line, actions, card.ambience.node, sound);
        panel.setAttribute('aria-label', '朗读快捷设置');
        card.main.append(panel);
        card.paint = () => {
            const state = current();
            const mode = getConfig().studio?.pacing || 'auto';
            for (const item of pace.children) item.setAttribute('aria-pressed', String(mode === item.dataset.pacing));
            for (const item of generation.children) {
                item.setAttribute('aria-pressed', String(item.dataset.prefetch === String(getConfig().studio?.prefetch === true)));
            }
            const i = state?.index, currentLine = state?.rows[i];
            auto.paint();
            prepare.disabled = ['sending', 'extracting'].includes(transport.state?.status);
            upcoming.textContent = nextCaption(state);
            upcoming.hidden = !upcoming.textContent;
            sound.paint(currentLine);
            line.hidden = !currentLine && !state?.error;
            track.hidden = !currentLine;
            retry.disabled = !currentLine || state.status === 'extracting';
            who.disabled = editBtn.disabled = !currentLine || !!currentLine.invalid;
            caption.disabled = more.disabled = !currentLine;
            retry.title = currentLine?.invalid ? repairLabel : '重抽本句';
            retry.setAttribute('aria-label', retry.title);
            editBtn.hidden = chorus(currentLine);
            const name = currentLine ? speaker(currentLine, state.takes[i]) : '朗读';
            const chain = avatarChain(ctx, currentLine);
            who.replaceChildren(chain, el('span', 'who-label', name));
            who.title = chain.title;
            who.setAttribute('aria-label', name + (chorus(currentLine) ? ' · 实验性合音详情' : ' · 更换本句音色'));
            status.textContent = (state?.coverage?.localFallback ? '本地规则 · ' : '') + (statuses[state?.status] || '');
            tags.replaceChildren(...(currentLine ? [typeBadges(currentLine)] : []), status);
            caption.textContent = state?.error || currentLine?.invalid || (currentLine ? lyric(currentLine.text) : '');
            caption.classList.toggle('failed', !!(state?.error || currentLine?.invalid));
            source.textContent = original(currentLine);
            source.hidden = !source.textContent;
            stop.disabled = !state;
            start.paint(state);
            skip.paint(state);
            progress(card.main, state);
        };
        card.paint();
        card.unwatch = anchorCard(panel, target || floating.main);
        document.addEventListener('pointerdown', outside, true);
        document.addEventListener('keydown', escape);
        if (target) document.addEventListener('scroll', scroll, true);
    }

    function createFloating() {
        const view = host('xb-tts-floating', base);
        const { main } = view;
        const action = playButton();
        const count = link();
        const skip = jumps();
        const expand = view.expand = ib('up', '展开', () => toggleQuick(), 'resize');
        expand.setAttribute('aria-expanded', 'false');
        const dot = autoReplyButton(ctx);
        const upcoming = el('span', 'upcoming');
        const mini = el('div', 'mini', action, dot, upcoming, count, el('span', 'mini-sep'), expand);
        main.classList.add('floating');
        main.append(skip.prev, mini, skip.next);
        view.unwatch = dragPanel(main, main, { capsule: true, onMove: closeQuick });
        view.paint = state => {
            const status = state?.status || 'ready';
            mini.dataset.status = status;
            mini.title = state?.error || statuses[status] || '朗读';
            upcoming.textContent = nextCaption(state);
            upcoming.hidden = !upcoming.textContent;
            upcoming.title = upcoming.textContent;
            action.paint(state);
            count.paint(state);
            dot.paint();
            skip.paint(state);
            progress(main, state);
        };
        return view;
    }

    function createDock() {
        const view = host('xb-tts-bottom', base);
        const { main } = view;
        const action = playButton();
        const skip = jumps();
        const count = link();
        const caption = button('', () => {
            const state = transport.state;
            locateLine(state, state.waitTarget ?? state.resumeIndex ?? state.index);
        }, '', 'caption');
        const stop = ib('stop', '停止朗读', () => transport.stop());
        const config = ib('settings', '设置', () => settings.open());
        main.classList.add('docked');
        main.append(skip.prev, action, skip.next, caption, count, stop, config);
        view.unwatch = dockBar(main);
        view.paint = state => {
            const line = state?.rows[state.index];
            const text = line ? speaker(line, state.takes[state.index]) + ' · ' + lyric(line.text) : '';
            caption.textContent = state?.error || nextCaption(state) || text || statuses[state?.status] || '朗读最新回复';
            caption.setAttribute('aria-label', '定位原文');
            caption.disabled = !line;
            action.paint(state);
            skip.paint(state);
            count.paint(state);
            stop.disabled = !state;
            progress(main, state);
        };
        return view;
    }

    function remove(view) {
        view?.unwatch();
        view?.container.remove();
    }
    function refresh(state, progressOnly) {
        if (progressOnly) {
            for (const view of [floating, quick, dock, radio]) {
                if (view?.messageId == null || view.messageId === state?.messageId) progress(view?.main, state);
            }
            return;
        }
        const config = getConfig(), active = config.studio?.mode !== 'legacy';
        if (active && config.studio?.bottomBar) {
            dock ??= createDock();
            dock.paint(state);
        } else if (dock) { remove(dock); dock = null; }
        if (active && config.showFloatingButton !== false) {
            floating ??= createFloating();
            floating.paint(state);
        } else if (floating) {
            if (quick?.trigger === floating.expand) closeQuick();
            remove(floating);
            floating = null;
        }
        if (!active || !quick?.trigger?.isConnected) closeQuick();
        else quick.paint();
        if (!active) closeRadio();
        else if (radio) {
            for (const view of [floating, dock]) if (view) view.main.hidden = true;
            radio.paint(state);
        }
    }
    return {
        refresh, closeQuick, quick: toggleQuick, radio: openRadio,
        anchor: () => radio ? null : floating?.main ?? dock?.main,
        dispose() { closeQuick(); closeRadio(); remove(floating); remove(dock); },
    };
}
