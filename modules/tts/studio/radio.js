import { autoReplyButton, button, el, host, ib, input, notify } from './ui.js';
import { fitRadio } from './floating.js';
import { lyric } from './script.js';
import { ambienceControls, avatarChain, chorus, original, repairLabel, speaker, typeBadges } from './presentation.js';
import { labelOf } from './engine.js';

export function createRadio(ctx, { close, start, skip, count, edit, progress, statuses, play }) {
    const { transport, settings, provider } = ctx;
    const view = host('xb-tts-radio', ctx.base);
    const { main } = view;
    const back = ib('back', '退出电台', close);
    const config = ib('settings', '朗读设置', () => settings.open());
    const mode = el('h2', 'radio-mode', '电台');
    const floor = el('span', 'radio-floor');
    const auto = autoReplyButton(ctx, 'auto-reply');
    const live = el('header', 'radio-head', back, mode, floor, auto, config);
    const portrait = el('div', 'radio-art');
    const expression = el('span', 'radio-expression');
    const hero = el('div', 'radio-hero', portrait);
    const waveform = el('div', 'radio-wave');
    waveform.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 5; i++) {
        const bar = el('i', '');
        bar.style.setProperty('--wave-h', (i % 2 ? 14 : 10) + 'px');
        bar.style.animationDelay = -i * 0.13 + 's';
        waveform.append(bar);
    }
    const engine = el('span', 'radio-engine');
    const name = el('strong', 'radio-name');
    const tag = el('div', 'radio-tag');
    const heading = el('div', 'radio-meta', tag, expression, engine);
    const text = el('p', 'radio-spoken');
    const source = el('p', 'radio-source');
    const status = el('span', 'radio-status');
    const retry = button('重抽', () => transport.state.rows[transport.state.index].invalid
        ? transport.retryLine(transport.state.index) : transport.jump(transport.state.index, { single: true, fresh: true }), 'retry');
    const pen = ib('edit', '编辑本句', () => edit(transport.state));
    const card = el('section', 'radio-card', name, heading, el('div', 'radio-copy', text, source),
        el('div', 'radio-foot', waveform, status, pen, retry));
    const rail = input(0, 'range');
    rail.step = '0.05';
    rail.setAttribute('aria-label', '本句进度');
    rail.oninput = () => transport.seek(+rail.value);
    const track = el('div', 'track', rail, el('span', 'clock'));
    const stop = ib('stop', '停止朗读', () => transport.stop());
    const buttons = el('div', 'radio-actions', stop, skip.prev, start, skip.next, count);
    const ambience = ambienceControls(ctx.ambience);
    const deck = el('div', 'radio-deck', live, hero, card, track, buttons, ambience.node);
    main.classList.add('radio');
    main.setAttribute('role', 'region');
    main.setAttribute('aria-label', '电台模式');
    main.append(deck);
    const layout = fitRadio(main);
    main.onkeydown = e => {
        if (e.key === 'Escape') close();
        if (e.code === 'Space' && e.target === main) { e.preventDefault(); play(); }
    };
    main.tabIndex = -1;
    view.ready.then(() => {
        if (main.isConnected && !document.activeElement?.closest('#send_form')) main.focus({ preventScroll: true });
    })
        .catch(error => notify(error.message, true));
    let previous;
    function paint(state) {
        const line = state?.rows[state.index], take = state?.takes[state.index];
        const who = speaker(line, take);
        main.dataset.status = state?.status || 'idle';
        layout.fit();
        auto.paint();
        floor.textContent = state ? '#' + state.messageId : '';
        expression.textContent = line?.emotion || '';
        expression.hidden = !line?.emotion;
        const chain = avatarChain(ctx, line || { speaker: '声' }, true);
        portrait.replaceChildren(chain);
        hero.classList.toggle('ensemble', chain.childElementCount > 1 || line?.parts?.length > 1);
        name.textContent = line ? chain.title || who : state?.status === 'extracting' ? '准备台本' : '等待播放';
        name.title = name.textContent;
        tag.replaceChildren(...(line ? [typeBadges(line)] : []));
        engine.textContent = labelOf(take?.provider || line?.voice?.provider || line?.provider || provider());
        const invalidText = line?.invalid && state.sourceText.slice(line.start, line.end);
        text.textContent = line ? invalidText || lyric(line.text)
            : state?.status === 'extracting' ? '正在分析这条回复…' : '点击播放，朗读最新回复';
        source.textContent = original(line);
        source.hidden = !source.textContent;
        if (line !== previous) text.parentElement.scrollTop = 0;
        previous = line;
        status.textContent = state?.error || line?.invalid || statuses[state?.status] || '待播放';
        retry.disabled = !line || state.status === 'extracting';
        pen.hidden = !!line?.invalid || chorus(line);
        retry.title = line?.invalid ? repairLabel : chorus(line) ? '整组重抽' : '重抽本句';
        retry.textContent = line?.invalid ? '补充' : '重抽';
        retry.setAttribute('aria-label', retry.title);
        stop.disabled = !state;
        skip.paint(state);
        start.paint(state);
        count.paint(state);
        progress(main, state);
    }
    return { ...view, paint, dispose() { layout.dispose(); ambience.dispose(); view.container.remove(); } };
}
