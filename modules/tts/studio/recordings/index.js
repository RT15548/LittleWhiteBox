import { TTS_PROVIDER_OPTIONS } from '../../providers/registry.js';
import { deleteTakes, getRetention, pruneTakes, readOrder, readReply, readStem, readTakes, selectTake, watchPage } from './store.js';
import { exportAudio } from './export.js';
import { getDraft, replyKey } from '../drafts.js';
import { identify, lineKey, matchesMetadata, orderedTakes, visibleRows } from '../timeline.js';
import { digest, lyric } from '../script.js';

export { saveTake, onRemoved, syncOrder, listTakes, getActiveTake, selectTake, pruneTakes, readReply, readStem } from './store.js';
export { exportAudio, playbackBlob } from './export.js';

const paths = {
    play: 'M7 4l13 8-13 8z', pause: 'M8 5v14M16 5v14', stop: 'M6 6h12v12H6z',
    download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
    delete: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
    back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7',
};
const engines = TTS_PROVIDER_OPTIONS.filter(option => option.load);
const mb = 1024 * 1024;
const sizeText = bytes => bytes < mb ? Math.ceil(bytes / 1024) + ' KB' : (bytes / mb).toFixed(1) + ' MB';
const timeText = n => Math.floor(n / 60) + ':' + String(Math.floor(n % 60)).padStart(2, '0');

// A recording can outlive the draft that defined its playback order.
async function scriptFor(row) {
    const saved = row.draftId && await getDraft(row.draftId);
    if (saved && (saved.sourceId || replyKey(saved.id, saved.rows)) === row.sourceId) {
        return saved.rows.map((line, i) => identify(line, saved.id, i));
    }
    return readOrder(row.sourceId);
}

function canAdopt(line, row) {
    if (!line || line.invalid) return false;
    if (!line.rowKey) return lyric(line.text) === row.text;
    return line.rowKey === row.rowKey || line.textKey === digest(row.text);
}

export async function adoptTake(row) {
    const script = await scriptFor(row);
    const line = script?.find(r => r.slot === row.index);
    if (script && !canAdopt(line, row)) {
        throw new Error('台词内容已改变，这版录音可试听或下载，无法替换当前台词');
    }
    return selectTake(row.sourceId, row.index, row.requestKey, row.id, line && (line.rowKey ?? lineKey(line)));
}

export async function exportReply(row, studio) {
    const script = await scriptFor(row);
    const takes = await readReply(row.sourceId);
    if (script) return orderedTakes(visibleRows(script, studio), takes);
    // Early recordings only have monotonically allocated slots. Supplementing
    // appended slots but did not rewrite total on already recorded takes.
    const total = Math.max(0, ...takes.map(t => t.total));
    if (total !== takes.length || new Set(takes.map(t => t.index)).size !== total ||
        takes.some(t => t.index < 0 || t.index >= total)) throw new Error('录音不完整，请检查缺少的分段');
    const ordered = visibleRows(takes.map(t => ({ ...t, narration: t.category === '旁白', thought: t.category === '心理' })), studio);
    return ordered.map((t, index) => ({ ...t, index, total: ordered.length }));
}
const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

export function mountRecordings(root, { preview, stop, notify, onSelect, getConfig, chatKey } = {}) {
    const doc = root.ownerDocument;
    const selected = new Set();
    const state = { query: '', provider: '', chosen: false, sourceId: '', page: 1, pageSize: 15 };
    let view, current, busy, subscription, timer;
    let disposed = false;

    function el(tag, className, text) {
        const node = doc.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    }
    function title(node, text) {
        node.title = text;
        node.setAttribute('aria-label', text);
        return node;
    }
    function tell(text, error = false) {
        if (disposed) return;
        status.textContent = text;
        status.classList.toggle('rec-error', error);
        notify?.(text, error);
    }
    function fail(error) {
        if (error?.name !== 'AbortError') tell(error?.message || '录音操作失败', true);
    }
    function button(label, action, cls = '') {
        const node = el('button', 'btn ' + cls, label);
        node.type = 'button';
        node.onclick = () => {
            Promise.resolve().then(action).catch(fail);
        };
        return node;
    }
    function icon(button, key, label) {
        const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('aria-hidden', 'true');
        const path = doc.createElementNS(svg.namespaceURI, 'path');
        path.setAttribute('d', paths[key]);
        svg.append(path);
        button.replaceChildren(svg);
        return title(button, label);
    }
    function iconButton(key, label, action) {
        return icon(button('', action, 'icon'), key, label);
    }
    function input(type, label) {
        const field = el('input', type === 'checkbox' ? '' : 'input');
        field.type = type;
        return title(field, label);
    }
    function check(label, checked, change) {
        const box = input('checkbox', label);
        box.checked = checked;
        box.onchange = () => change(box.checked);
        const wrap = el('label', 'rec-check');
        wrap.append(box, label);
        return wrap;
    }
    function ask(text, yes, action) {
        const cancel = button('取消', () => confirmBox.replaceChildren());
        const proceed = button(yes, () => {
            confirmBox.replaceChildren();
            return action();
        }, 'rec-danger');
        confirmBox.replaceChildren(el('span', '', text), cancel, proceed);
        cancel.focus();
    }

    const panel = el('section', 'rec-library');
    const top = el('div', 'rec-tools');
    const search = input('search', '搜索角色、台词、音色或楼层');
    search.placeholder = '搜索角色、台词、音色或楼层';
    search.oninput = () => {
        clearTimeout(timer);
        timer = setTimeout(() => load({ query: search.value, page: 1 }), 120);
    };
    const filter = title(el('select', 'input'), '按引擎筛选');
    for (const { id, label } of [{ id: '', label: '全部引擎' }, ...engines]) {
        const option = el('option', '', label);
        option.value = id;
        filter.append(option);
    }
    filter.onchange = () => load({ provider: filter.value, page: 1 });
    const chosen = check('只看采用', false, value => load({ chosen: value, page: 1 }));
    let lyrics = true;
    const withLyrics = check('附歌词', true, value => { lyrics = value; });
    const limits = el('div', 'rec-tools rec-limits');
    limits.hidden = true;
    const age = input('number', '保留天数');
    const capacity = input('number', '容量上限，单位 MB');
    for (const field of [age, capacity]) {
        field.min = '0';
        field.step = '1';
        field.placeholder = '不限';
    }
    async function showRules() {
        if (!limits.hidden) {
            limits.hidden = true;
            return;
        }
        const limitsNow = await getRetention();
        age.value = String(limitsNow.maxAgeDays || 0);
        capacity.value = String(limitsNow.maxBytes / mb || 0);
        limits.hidden = false;
    }
    function applyLimits() {
        const maxAgeDays = Number(age.value);
        const maxMB = Number(capacity.value);
        if (![maxAgeDays, maxMB].every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error('请输入非负整数');
        ask('将按新规则永久清理整个录音库中的过期和超额录音，包括已采用版本。', '保存并清理', async () => {
            endPreview();
            const count = await pruneTakes({ maxAgeDays, maxBytes: maxMB * mb }, { persist: true });
            selected.clear();
            updateBatch();
            tell('已保存规则，清理 ' + count + ' 条录音');
            limits.hidden = true;
        });
    }
    limits.append('保留天数', age, '上限 MB', capacity, button('应用', applyLimits),
        el('span', 'muted', '0 表示不限。打开录音库或新增录音时，优先清理最早的录音。'));
    const scope = title(el('select', 'input'), '录音范围');
    for (const label of ['全部缓存', '当前对话历史']) scope.append(el('option', '', label));
    scope.onchange = () => {
        selected.clear();
        reply.replaceChildren();
        chosen.hidden = scope.selectedIndex === 1;
        load({ chatKey: scope.selectedIndex ? chatKey : '', sourceId: '', page: 1 });
    };
    top.append(scope, search, filter, chosen, withLyrics, button('清理规则', showRules));

    const confirmBox = el('div', 'rec-tools rec-confirm');
    confirmBox.setAttribute('role', 'alert');
    const reply = el('div', 'rec-tools rec-reply');
    const status = el('div', 'rec-status muted');
    status.setAttribute('role', 'status');
    const cancelExport = button('取消导出', () => busy?.abort());
    cancelExport.hidden = true;
    const statusBar = el('div', 'rec-tools');
    statusBar.append(status, cancelExport);
    async function runExport(read, format, filename, batch = false) {
        if (busy) throw new Error('请等待当前导出完成');
        const controller = new AbortController();
        busy = controller;
        cancelExport.hidden = false;
        status.classList.remove('rec-error');
        status.textContent = '准备录音…';
        try {
            const names = await exportAudio(await read(), {
                format, filename, lyrics, batch, signal: controller.signal,
                normalize: getConfig?.().studio?.normalize !== false,
                onProgress: (n, total) => { status.textContent = '正在导出 ' + n + ' / ' + total; },
            });
            tell('已请求下载 ' + names.join('、'));
        } catch (error) {
            if (controller.signal.aborted) tell('导出已取消');
            else throw error;
        } finally {
            cancelExport.hidden = true;
            busy = null;
        }
    }
    function focusReply(row) {
        clearTimeout(timer);
        search.value = '';
        filter.selectedIndex = 0;
        chosen.querySelector('input').checked = false;
        reply.replaceChildren();
        const sourceId = row?.sourceId || '';
        if (row) {
            const label = row.label || '同一条回复';
            const read = () => exportReply(row, getConfig?.()?.studio);
            reply.append(button('返回全部', () => focusReply(null)), el('strong', '', label),
                button('整条 ZIP', () => runExport(read, 'zip', label)),
                button('合并 WAV', () => runExport(read, 'wav', label), 'primary'));
            reply.title = '按原文顺序导出每段采用的版本，不受筛选影响';
        }
        load({ query: '', provider: '', chosen: false, sourceId, page: 1 });
    }
    function remove(ids) {
        ask('永久删除所选的 ' + ids.length + ' 条本地录音？', '删除录音', async () => {
            if (ids.includes(current?.id)) endPreview();
            const count = await deleteTakes(ids);
            for (const id of ids) selected.delete(id);
            updateBatch();
            tell('已删除 ' + count + ' 条录音');
        });
    }
    const batchBar = el('div', 'rec-tools rec-batch');
    const pageCheck = check('本页', false, value => {
        for (const row of view?.rows ?? []) {
            if (value) selected.add(row.id);
            else selected.delete(row.id);
        }
        updateBatch();
    });
    const summary = el('span', 'muted');
    const batchActions = el('div', 'rec-tools');
    const zip = button('打包所选', () => {
        const ids = [...selected];
        return runExport(() => readTakes(ids), 'zip', '录音-' + Date.now(), true);
    });
    batchActions.append(zip, button('删除', () => remove([...selected]), 'rec-danger'),
        button('取消选择', () => { selected.clear(); updateBatch(); }));
    batchBar.append(pageCheck, summary, batchActions);
    function updateBatch() {
        const box = pageCheck.querySelector('input');
        const rows = view?.rows ?? [];
        const count = rows.filter(row => selected.has(row.id)).length;
        box.disabled = !rows.length;
        box.checked = count > 0 && count === rows.length;
        box.indeterminate = count > 0 && count < rows.length;
        for (const item of list.querySelectorAll('.rec-item')) {
            const value = selected.has(Number(item.dataset.id));
            item.querySelector('input').checked = value;
            item.classList.toggle('is-marked', value);
        }
        batchActions.hidden = !selected.size;
        zip.textContent = '打包所选 (' + selected.size + ')';
    }

    const player = el('div', 'rec-tools rec-player');
    const track = el('span');
    const time = el('span', 'muted');
    const seek = input('range', '试听进度');
    seek.min = '0';
    seek.step = '0.05';
    seek.oninput = () => { if (current?.audio) current.audio.currentTime = Number(seek.value); };
    const pause = iconButton('pause', '暂停', () => {
        const audio = current?.audio;
        if (!audio) return;
        return audio.paused ? audio.play() : audio.pause();
    });
    player.append(pause, track, seek, time, iconButton('stop', '停止试听', () => endPreview()));
    player.hidden = true;
    function endPreview(stopAudio = true) {
        if (!current) return;
        current.events.abort();
        current = null;
        player.hidden = true;
        if (stopAudio) stop?.();
    }
    async function listen(row, part) {
        const same = current?.id === row.id && current.part === part;
        endPreview();
        if (same) return;
        const session = { id: row.id, part, events: new AbortController() };
        current = session;
        const { signal } = session.events;
        try {
            const blob = part == null ? (await readTakes([row.id]))[0].blob : await readStem(row.id, part);
            if (signal.aborted) return;
            const audio = await preview(blob);
            if (signal.aborted) return;
            if (!audio?.addEventListener) throw new Error('未连接试听播放器');
            session.audio = audio;
            const refresh = () => {
                const duration = Number.isFinite(audio.duration) ? audio.duration : 0;
                seek.disabled = !duration;
                seek.max = String(duration || 1);
                seek.value = String(audio.currentTime || 0);
                time.textContent = timeText(audio.currentTime || 0) + ' / ' + timeText(duration);
            };
            const toggle = () => audio.paused ? icon(pause, 'play', '继续试听') : icon(pause, 'pause', '暂停');
            for (const type of ['play', 'pause']) audio.addEventListener(type, toggle, { signal });
            for (const type of ['timeupdate', 'durationchange', 'loadedmetadata']) audio.addEventListener(type, refresh, { signal });
            for (const type of ['ended', 'error', 'emptied', 'abort']) audio.addEventListener(type, () => endPreview(false), { signal });
            track.textContent = row.stems?.[part]?.speaker || row.speaker || row.label || '试听';
            player.hidden = false;
            refresh();
            toggle();
        } catch (error) {
            if (signal.aborted) return;
            endPreview();
            throw error;
        }
    }

    const list = el('div', 'rec-list', '正在读取录音…');
    const footer = el('div', 'rec-tools rec-pages');
    const prev = iconButton('back', '上一页', () => load({ page: state.page - 1 }));
    const next = iconButton('next', '下一页', () => load({ page: state.page + 1 }));
    const pages = el('span', 'muted');
    footer.append(prev, pages, next);
    function renderRow(row, script) {
        // Display the current position in the complete script. The stored
        // index is a recording slot and never moves when lines are inserted.
        const index = script ? script.findIndex(line => line.slot === row.index) : row.index;
        const line = script?.[index];
        const selectedTake = row.chosen && (!script || matchesMetadata(line, row));
        const position = index < 0 ? '旧台词' : (index + 1) + '/' + (script?.length ?? row.total) + ' 段';
        const item = el('div', 'rec-item');
        item.dataset.id = String(row.id);
        const box = input('checkbox', '选择录音 ' + row.id);
        box.onchange = () => {
            if (box.checked) selected.add(row.id);
            else selected.delete(row.id);
            updateBatch();
        };
        const play = iconButton('play', '试听', () => listen(row));
        const info = el('button', 'rec-detail');
        info.type = 'button';
        const engine = engines.find(e => e.id === row.provider)?.label || row.provider;
        const heading = el('span', 'rec-heading');
        const text = el('span', 'rec-text', row.text);
        heading.append(el('strong', '', row.speaker || '旁白'), el('span', '', engine), el('span', '', row.label || ''));
        const meta = el('span', 'muted rec-meta', [
            position, 'v' + row.version,
            dateFormat.format(row.createdAt), sizeText(row.size),
        ].join(' · '));
        const detail = el('span', 'muted rec-more', [row.category, row.voiceId, row.model, row.type].filter(Boolean).join(' · '));
        info.append(heading, text, meta, detail);
        info.title = '展开台词与音色信息';
        info.setAttribute('aria-expanded', 'false');
        info.onclick = () => info.setAttribute('aria-expanded', String(info.classList.toggle('is-open')));
        const actions = el('div', 'rec-tools rec-actions');
        const outdated = script && !canAdopt(line, row);
        const use = button(outdated ? '旧台词' : selectedTake ? '已采用' : '采用', async () => {
            const result = await adoptTake(row);
            await onSelect?.(result);
            tell('第 ' + (index + 1) + ' 段已采用 v' + row.version);
        }, selectedTake ? 'rec-chosen' : '');
        use.disabled = !!(outdated || selectedTake);
        actions.append(use);
        if (row.stems?.length) {
            const originals = el('details', '');
            originals.append(el('summary', '', row.stems.length > 1 ? '分声部' : '心理原声'));
            for (const [i, stem] of row.stems.entries()) {
                const hear = button('试听 · ' + stem.speaker, () => listen(row, i));
                hear.title = [stem.text, stem.provider, stem.model, stem.voiceId].join(' · ');
                originals.append(hear);
            }
            actions.append(originals);
        }
        if (!state.sourceId) actions.append(button('同回复', () => focusReply(row)));
        const name = [row.label || '录音', index < 0 ? '旧台词' : index + 1, 'v' + row.version].join('-');
        actions.append(iconButton('download', '下载此段', () => runExport(() => readTakes([row.id]), 'single', name)),
            iconButton('delete', '删除此段', () => remove([row.id])));
        item.append(box, play, info, actions);
        return item;
    }
    let revision = 0;
    async function paint(newView) {
        const currentPage = ++revision;
        const scripts = new Map();
        for (const row of newView.rows) {
            if (!scripts.has(row.sourceId)) scripts.set(row.sourceId, scriptFor(row));
        }
        let lines;
        try {
            lines = await Promise.all(newView.rows.map(row => scripts.get(row.sourceId)));
        } catch (error) {
            if (currentPage === revision && !disposed) fail(error);
            return;
        }
        if (currentPage !== revision || disposed) return;
        view = newView;
        const count = Math.max(1, Math.ceil(view.total / state.pageSize));
        if (state.page > count) {
            load({ page: count });
            return;
        }
        pages.textContent = state.page + ' / ' + count;
        prev.disabled = state.page <= 1;
        next.disabled = state.page >= count;
        footer.hidden = count <= 1;
        summary.textContent = view.total + ' 条 · ' + sizeText(view.size);
        list.replaceChildren(...view.rows.map((row, i) => renderRow(row, lines[i])));
        if (!view.total) {
            const text = state.query || state.provider || state.chosen ? '没有符合条件的录音' : '暂无录音，合成后的音频会保存在这里';
            list.append(el('div', 'rec-empty muted', text));
        }
        updateBatch();
    }
    function load(patch) {
        if (disposed) return;
        revision++;
        Object.assign(state, patch);
        subscription?.unsubscribe();
        subscription = watchPage(state, paint, error => {
            revision++;
            list.replaceChildren();
            fail(error);
        });
    }

    panel.append(top, limits, reply, batchBar, confirmBox, statusBar, player, list, footer);
    root.replaceChildren(panel);
    pruneTakes().catch(fail).then(() => load({})).catch(fail);
    return () => {
        disposed = true;
        clearTimeout(timer);
        subscription?.unsubscribe();
        endPreview();
        busy?.abort();
        panel.remove();
    };
}
