import { el, button, ib, row, host, input, small, field, select, notify } from './ui.js';
import { lyric } from './script.js';
import { createFloorHistory } from './floors.js';
import { missingLabel } from './timeline.js';
import { labelOf, modelFor, models } from './engine.js';
import { resolveFishModel } from './fish-cues.js';
import { listTakes, selectTake } from './recordings/index.js';
import { findRange } from './anchor.js';
import { anchorCard } from './floating.js';
import { createControls, playbackRate, statuses } from './controls.js';
import { avatarChain, chorus, original, repairLabel, soundEditor, speaker, typeBadges } from './presentation.js';

function locate(messageId, line, source) {
    const content = document.querySelector('.mes[mesid="' + messageId + '"] .mes_text');
    if (!content) return notify('请先载入这一楼', true);
    const range = findRange(messageId, line, source);
    if (!range) {
        content.scrollIntoView({ block: 'center', behavior: 'smooth' });
        notify('已定位到原楼层，正文展示与台词有差异');
        return;
    }
    const target = range.startContainer.parentElement;
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (globalThis.Highlight && CSS.highlights) {
        const mark = new Highlight(range);
        CSS.highlights.set('xb-tts-reading', mark);
        setTimeout(() => {
            if (CSS.highlights.get('xb-tts-reading') === mark) CSS.highlights.delete('xb-tts-reading');
        }, 2800);
    } else target.animate?.([{ background: '#ffc85e80' }, { background: 'transparent' }], 2400);
}

const fishLabel = id => ({
    's2-pro': 'S2 Pro', 'drama-3': 'Drama 3', 's3-pro': 'S3 Pro', 's3-pro-free': 'S3 Pro Free',
    's2.1-pro': 'S2.1 Pro', 's2.1-pro-free': 'S2.1 Pro Free', s1: 'S1',
})[id] || id;

function fishDirections(text, model, settings) {
    if (model === 's1') return small('S1 仅支持句首情绪，切换至 S3 后可在句中插入动作。');
    const cues = el('div', 'cue-options');
    for (const [name, tag] of [['喘息', 'panting'], ['吸气', 'inhale'], ['呼气', 'exhale'], ['颤息', 'shaky breath'], ['停顿', 'break']]) {
        const token = '[' + tag + ']';
        const insert = button(name, () => {
            const at = text.selectionStart ?? text.value.length;
            text.setRangeText(token, at, at, 'end');
            text.focus({ preventScroll: true });
        });
        insert.title = '在光标处插入 ' + token;
        insert.onpointerdown = event => event.preventDefault();
        cues.append(insert);
    }
    const prompt = button('提示词', () => settings.open('prompt'), 'prompt');
    return el('div', 'cue-tools', el('div', 'row', el('strong', '', 'Fish · 句内动作'), prompt),
        cues, small('点选标签插入到光标处，如「等一下，[panting]我来了」。'));
}

function editFishModel(edit, line, fallback, current, save, close) {
    const automatic = resolveFishModel({ ...line, fishOverride: '' }, fallback);
    const follow = (line.fishModel ? '跟随 Agent' : '跟随默认模型') + ' · ' + fishLabel(automatic);
    const ids = new Set(['s3-pro-free', 'drama-3', ...models.fish]);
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

export function createPlayerView(ctx) {
    const { base, transport, settings, getConfig, snapshot, provider } = ctx;
    let drawer, detailId;
    const history = createFloorHistory(ctx, openDrawer);
    const controls = createControls(ctx, { openDrawer, choose, locateLine, edit });

    async function edit(state, index = state.index) {
        if (!state.rows[index] || state !== transport.state) return;
        await openDrawer(state, index);
        if (detailId === state && drawer.page.index === index) {
            drawer.main.querySelector('.line [aria-label="编辑台词"]')?.click();
        }
    }

    function locateLine(state, i) {
        closeDrawer();
        controls.closeQuick();
        const current = snapshot(state.messageId);
        if (current) locate(state.messageId, state.rows[i], state.sourceText);
    }

    function choose(state, i) {
        const line = state.rows[i], take = state.takes[i];
        const binding = line.voice || {};
        return settings.open('picker', { speaker: line.speaker, language: line.language, ...binding, roleId: line.roleId,
            voiceId: take?.voiceId || binding.voiceId, provider: take?.provider || binding.provider || line.provider || provider(),
            choose: voice => transport.state === state && state.rows[i] === line && transport.edit(i, { voice }),
        });
    }

    function closeDrawer() {
        drawer?.unwatch?.();
        drawer?.container.remove();
        drawer = null;
        detailId = null;
    }

    function lineView(state, i) {
        const { rows, takes, sourceId } = state;
        const line = rows[i], take = takes[i];
        const ensemble = chorus(line);
        const content = el('div', 'line');
        if (line.invalid) {
            const excerpt = state.sourceText.slice(line.start, line.end);
            content.append(el('div', 'invalid-line', excerpt, small(line.invalid),
                button(repairLabel, () => transport.retryLine(i), 'retry')));
            content._row = line;
            return content;
        }
        const edit = el('div', 'group editor');
        edit.hidden = true;
        const engine = take?.provider || line.voice?.provider || line.provider || provider();
        const who = ensemble ? el('span', 'speaker members', '合唱')
            : button(speaker(line, take), () => choose(state, i), '', 'speaker');
        who.prepend(avatarChain(ctx, line));
        const engineLabel = small(labelOf(engine) + (take ? ' · 已录制' : ''));
        const heading = row(who, engineLabel);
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
        if (engine === 'fish' && !ensemble) {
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
        if (!ensemble) who.title = '更换本句音色';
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
            const cues = engine === 'fish' ? fishDirections(text, resolveFishModel(line, modelFor('fish', getConfig())), settings) : null;
            edit.replaceChildren(field('台词与句内动作', text), ...(cues ? [cues] : []),
                el('div', 'columns', field('情绪', emotion), field('语气提示', context)),
                row(button('保存并重试本句', () => {
                    if (transport.state !== state || state.rows[i] !== line) return;
                    closeEditor();
                    return transport.edit(i, { text: text.value.trim(), emotion: emotion.value.trim(), context: context.value.trim() });
                }, 'retry', 'primary'), button('取消', closeEditor)));
            text.focus();
            text.setSelectionRange?.(0, 0);
            edit.scrollIntoView?.({ block: 'nearest' });
        };
        const actions = el('div', 'actions',
            ib('play', '从这里连播', () => transport.jump(i, { continuous: true })), ib('locate', '定位原文', () => locateLine(state, i)),
            ensemble ? null : ib('edit', '编辑台词', editText),
            ib('retry', ensemble ? '整组重抽' : '重新生成本句',
                () => transport.jump(i, { fresh: true, single: true })));
        if (take) {
            actions.append(ib('download', '下载本句', () => transport.download('single', getConfig().studio?.lyrics !== false, i)));
            if (take.id) {
                const variants = button('版本', async () => {
                    const entries = await listTakes(sourceId, line.slot ?? i, take.requestKey);
                    if (entries.length < 2) return notify('只有一个版本');
                    const choice = select(entries.map((v, pos) => [v.id, '第 ' + (pos + 1) + ' 版']), take.id, async value => {
                        const selected = await selectTake(sourceId, line.slot ?? i, take.requestKey, Number(value));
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
        const meta = el('div', 'line-meta', typeBadges(line));
        if (line.language) meta.append(small(line.language.toUpperCase()));
        if (line.emotion) meta.append(small(line.emotion));
        content.append(meta);
        if (ensemble) {
            meta.append(small('实验性 · 整组重抽'));
            content.append(small(line.parts.map(part => part.speaker).join('、')));
        }
        content.append(heading);
        const source = original(line);
        if (source) {
            content.append(el('div', 'line-source', small('原文'), source));
            read.classList.add('translated');
            read.prepend(small('译文'));
        }
        const sound = soundEditor(ctx.ambience, () => i);
        sound.paint(line);
        content.append(read, sound, actions, edit);
        content.classList.toggle('current', i === state.index);
        content._row = line;
        content._take = take;
        return content;
    }

    function updateDrawer(state) {
        if (!drawer || state !== detailId) return;
        const { entries, page, info } = drawer;
        if (page.total !== state.rows.length) return page.init();
        const index = page.index;
        const old = entries.firstElementChild;
        const line = state.rows[index];
        if (!old || old._row !== line || (old._take !== state.takes[index] && old.querySelector('.editor')?.hidden !== false)) {
            entries.replaceChildren(lineView(state, index));
        } else old.classList.toggle('current', index === state.index);
        info.classList.toggle('failed', !!state.error);
        info.textContent = state.error || (state.coverage?.localFallback ? '本地规则 · ' : '') + statuses[state.status];
        info.title = '已录制 ' + state.takes.filter(Boolean).length + ' / ' + state.rows.length;
    }

    // Browsing a card never interrupts playback or sends text for synthesis.
    function pages(state, entries, initial) {
        const page = { index: initial };
        const numbers = el('div', 'numbers');
        const jump = input(page.index + 1, 'number');
        jump.setAttribute('aria-label', '跳至第几句');
        jump.min = 1;
        jump.inputMode = 'numeric';
        const selectIndex = () => {
            const i = Number(jump.value) - 1;
            if (Number.isInteger(i) && i >= 0 && i < state.rows.length) go(i);
            else jump.value = page.index + 1;
        };
        jump.onchange = selectIndex;
        jump.onkeydown = e => {
            if (e.key === 'Enter') { e.preventDefault(); selectIndex(); jump.blur(); }
        };
        const prev = ib('prev', '上一张台词卡', () => go(page.index - 1));
        const next = ib('next', '下一张台词卡', () => go(page.index + 1));
        const nav = el('nav', 'pager', prev, numbers, next);
        nav.setAttribute('aria-label', '台词卡片');
        function go(i) {
            const total = state.rows.length;
            if (i < 0 || i >= total) return;
            page.total = total;
            jump.max = total;
            page.count.textContent = '/ ' + total;
            page.index = i;
            jump.value = i + 1;
            const start = Math.max(0, Math.min(i - 2, total - 5));
            numbers.replaceChildren();
            for (let n = start; n < Math.min(start + 5, total); n++) {
                const index = button(String(n + 1), () => go(n));
                index.setAttribute('aria-label', '第 ' + (n + 1) + ' 句');
                if (n === i) index.setAttribute('aria-current', 'true');
                numbers.append(index);
            }
            prev.disabled = i === 0;
            next.disabled = i === total - 1;
            updateDrawer(state);
        }
        let swipe;
        entries.addEventListener('touchstart', e => {
            swipe = e.touches.length === 1 && !e.target.closest('input,textarea,select,.editor') ? e.touches[0] : null;
        }, { passive: true });
        entries.addEventListener('touchend', e => {
            if (!swipe) return;
            const dx = e.changedTouches[0].clientX - swipe.clientX;
            const dy = e.changedTouches[0].clientY - swipe.clientY;
            if (Math.abs(dx) > Math.max(50, 2 * Math.abs(dy))) go(page.index + (dx > 0 ? -1 : 1));
            swipe = null;
        }, { passive: true });
        page.jump = jump;
        page.count = small('');
        page.nav = nav;
        page.init = () => go(Math.min(page.index, state.rows.length - 1));
        return page;
    }

    async function openDrawer(state, initial = state?.index) {
        if (!state?.rows.length) return;
        controls.closeQuick();
        closeDrawer();
        detailId = state;
        const view = drawer = host('xb-tts-lines', base);
        const { main } = view;
        main.classList.add('cards');
        const entries = view.entries = el('div', 'entries');
        const page = view.page = pages(state, entries, initial);
        const play = button('整楼连播', () => transport.jump(0, { continuous: true }), 'play', 'primary');
        const refresh = ib('retry', '重新抽取', () => {
            if (!confirm('重新生成台本会替换本楼的手动编辑，保留已有录音。继续吗？')) return;
            closeDrawer();
            return transport.start(state.messageId, { regenerate: true });
        });
        const lyrics = () => getConfig().studio?.lyrics !== false;
        const download = row(button('分段 ZIP', () => transport.download('zip', lyrics()), 'download'),
            button('合并 WAV', () => transport.download('wav', lyrics()), 'download'));
        view.info = el('span', 'drawer-status muted');
        const top = el('header', 'bar', el('b', '', '台词'), page.jump, page.count,
            view.info, ib('settings', '设置', () => settings.open()), ib('close', '收起台词', closeDrawer));
        const radio = ib('radio', '电台模式', () => { closeDrawer(); controls.radio(); });
        const tools = el('div', 'tools', play, ib('stop', '停止', () => transport.stop()), playbackRate(ctx), radio, refresh);
        const fill = state.missing?.length ? button('补充' + missingLabel(state.missing), async () => {
            if (getConfig().studio.mode === 'agent' && !confirm('将本楼发送给 Agent 补充台词，可能计费。保留已有编辑与录音，继续吗？')) return;
            closeDrawer();
            const updated = await transport.start(state.messageId, { prepareOnly: true, supplement: true });
            if (updated && updated === transport.state) await openDrawer(updated);
        }, 'scene') : null;
        const sheet = el('div', 'sheet popover', top, fill, page.nav, entries, tools, el('footer', 'bar', download, ib('library', '录音库', () => settings.open('library'))));
        sheet.setAttribute('role', 'dialog');
        sheet.setAttribute('aria-label', '台词与下载');
        main.append(sheet);
        main.onpointerdown = e => { if (e.target === main) closeDrawer(); };
        main.onkeydown = e => { if (e.key === 'Escape') closeDrawer(); };
        page.init();
        view.unwatch = anchorCard(sheet, controls.anchor());
        await view.ready;
        if (drawer === view) play.focus({ preventScroll: true });
    }

    function refresh(state = transport.state, progressOnly = false) {
        const detached = state?.detached ? state : null;
        if (detached || getConfig().studio?.mode === 'legacy') state = null;
        controls.refresh(state, progressOnly);
        if (progressOnly) return;
        if (state !== detailId || !state?.rows.length) closeDrawer();
        if (detached) history.sync(detached.messageId, detached);
        else if (state) history.remove(state.messageId);
        updateDrawer(state);
    }
    return {
        refresh, history, edit, quick: controls.quick, radio: controls.radio,
        dispose() {
            controls.dispose();
            closeDrawer();
            history.clear();
            globalThis.CSS?.highlights?.delete('xb-tts-reading');
        },
    };
}
