import { lyric, draftSource, speechBreaks, sourceKey, historyKey } from './script.js';
import { playbackKey, replyKey } from './drafts.js';
import { replyAction } from '../tts-config.js';
import { identify, lineKey, matchesLine, selection, selectionKey, visibleRows, missingParts, missingLabel, supplementRows, orderedTakes } from './timeline.js';
import { readingPause } from './pacing.js';
import { adoptedLine, preparePerformance, remaster } from './performance.js';

export const busy = state => ['extracting', 'sending', 'playing', 'paused', 'blocked', 'waiting'].includes(state?.status);
const interrupted = () => new DOMException('已取消', 'AbortError');

// Unlock the same media element in a touch gesture, before an asynchronous
// extraction or directory search can consume transient browser activation.
function unlock(audio) {
    if (!globalThis.navigator?.userActivation?.isActive || !navigator.maxTouchPoints) return;
    audio.src = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';
    audio.play().catch(error => {
        // A fast cache hit can replace the silent source before its play promise resolves.
        if (error.name !== 'AbortError') console.debug('[TTS] 音频激活未完成', error.name);
    });
}

// Each run owns its pending requests, audio and object URL. A later run cannot inherit callbacks.
export function createTransport({ snapshot, prepare, resolve, request, recordings, drafts, ownership, render, notify, onManualStart, ambience, audio = new Audio() }) {
    let state, run, url, previewRun, waiting;
    let revision = 0, radio = false;
    function playable(i) {
        return state.rows[i] && !state.rows[i].invalid ? i : -1;
    }
    function gap(index) {
        endRun();
        const error = '第 ' + (index + 1) + ' 处台词未准备好，请在「台词与下载」中继续补充';
        show('error', { index, progress: 0, duration: 0, prepareOnly: false, error, waitTarget: undefined, resumeIndex: undefined, continuous: false });
        notify(error, true);
        return state;
    }
    const unsubscribe = recordings.onRemoved?.(ids => {
        if (!state) return;
        const owner = state;
        const removed = [];
        owner.takes.forEach((take, i) => {
            if (!take || !ids.has(take.id)) return;
            delete owner.takes[i];
            removed.push(i);
            if (run?.ahead?.index === i) run.ahead = null;
        });
        if (!removed.length) return;
        if (removed.includes(owner.index) && owner.status !== 'sending') stop();
        else render(owner);
        for (const i of removed) {
            const row = owner.rows[i];
            recordings.getActiveTake(owner.sourceId, row.slot).then(replacement => {
                if (owner !== state || owner.rows[i] !== row || owner.takes[i] || !matchesLine(row, replacement)) return;
                owner.takes[i] = replacement;
                render(owner);
            }).catch(error => notify(error.message, true));
        }
    });

    function forReading(current) {
        return { ...current, message: { ...current.message, mes: state.sourceText } };
    }

    async function saveScript(owner, rows, coverage) {
        const { draftId, sourceId, sourceText } = owner;
        await drafts.putDraft(draftId, rows, sourceId, coverage, speechBreaks(sourceText));
        await recordings.syncOrder?.(sourceId, rows);
    }
    const client = ownership.register(() => stop());
    const previewClient = ownership.register(stopPreview);
    const audition = new Audio();
    let previewUrl;

    function stopPreview() {
        previewRun?.abort();
        previewRun = null;
        audition.onended = audition.onerror = null;
        audition.pause();
        audition.removeAttribute('src');
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        previewUrl = null;
        previewClient.release();
    }

    async function preview(input) {
        stopPreview();
        if (!previewClient.acquire(true)) throw interrupted();
        const token = previewRun = new AbortController();
        unlock(audition);
        try {
            const blob = input instanceof Blob ? input : await (await request(input, input)).synthesize(token.signal, true);
            token.signal.throwIfAborted();
            audition.src = previewUrl = URL.createObjectURL(blob);
            audition.onended = audition.onerror = stopPreview;
            await audition.play();
            token.signal.throwIfAborted();
            return audition;
        } catch (error) {
            if (previewRun === token) stopPreview();
            throw error;
        }
    }

    function releaseAudio() {
        clearTimeout(waiting);
        waiting = null;
        audio.onended = audio.onerror = audio.ontimeupdate = audio.onloadedmetadata = null;
        audio.pause();
        audio.removeAttribute('src');
        if (url) URL.revokeObjectURL(url);
        url = null;
    }

    function endRun() {
        revision++;
        run?.abort();
        run = null;
        releaseAudio();
        client.release();
    }

    function show(status, extra = {}) {
        Object.assign(state, { status }, extra);
        ambience?.sync(state, audio, state.jumped === true);
        state.jumped = false;
        render(state);
    }

    function stop(reset = false) {
        endRun();
        state?.partials.clear();
        if (state) show('idle', { waitTarget: undefined, resumeIndex: undefined, continuous: false, progress: 0, error: '', detached: reset });
        if (reset) state = null;
    }

    function valid() {
        const current = state && snapshot(state.messageId);
        return current && sourceKey(current) === state.key && playbackKey(state.key, current.config) === state.draftId &&
            selectionKey(current.config.studio) === state.selection;
    }

    function check(token) {
        token.signal.throwIfAborted();
        if (!valid()) {
            stop(true);
            throw interrupted();
        }
    }

    function fail(token, error) {
        if (token.signal.aborted) return;
        endRun();
        show('error', { error: error.message || '播放失败' });
        notify(state.error, true);
    }

    async function takeAt(index, token, fresh) {
        const { rows, sourceId, label, takes } = state;
        const row = rows[index];
        const slot = row.slot ?? index;
        if (row.invalid) throw new Error(row.invalid);
        // An adopted take belongs to the saved line, not to today's default
        // voice or API settings. Replay should work with the network offline.
        if (!fresh && takes[index]?.blob) return takes[index];
        const partials = state.partials;
        const clips = partials.get(row) || new Map();
        partials.set(row, clips);
        const { voice, api: adapter } = await preparePerformance(adoptedLine(row, takes[index]), snapshot(state.messageId).config.studio, resolve, request, token.signal, clips);
        check(token);
        const { requestKey, model, provider } = adapter;
        let take;
        if (!fresh) {
            take = await recordings.getActiveTake(sourceId, slot, requestKey);
            check(token);
            if (take && recordings.selectTake && (!take.chosen || take.rowKey !== lineKey(row))) {
                // Switching back to the same effective request can restore a
                // take made before the manual override was added or cleared.
                take = await recordings.selectTake(sourceId, slot, requestKey, take.id, lineKey(row));
            }
        }
        if (!take) {
            const blob = await adapter.synthesize(token.signal, fresh);
            check(token);
            if (!blob?.size) throw new Error('没有收到音频');
            const record = { sourceId, draftId: state.draftId, index: slot, floor: state.messageId, chatKey: state.chatKey, category: row.type, lineId: row.lineId,
                start: row.start, reverb: adapter.reverb, total: Math.max(...state.script.map(r => r.slot)) + 1, resourceId: voice.resourceId, language: voice.language, label, requestKey, rowKey: lineKey(row), model, provider, blob,
                ...(adapter.stems && { stems: adapter.stems }),
                text: lyric(row.text), speaker: voice.speaker || row.speaker ||
                    (row.narration ? '旁白' : voice.name || (provider === 'gemini' && voice.voiceId) || '默认'), voiceId: voice.voiceId };
            try { take = await recordings.saveTake(record, state.script); }
            catch (error) {
                check(token);
                notify('本次录音仅能临时播放，保存失败 · ' + error.message, true);
                take = record;
            }
        }
        check(token);
        partials.delete(row);
        takes[index] = take;
        return take;
    }

    async function resume(token) {
        try {
            await audio.play();
            check(token);
            show('playing', { error: '' });
            const index = playable(state.index + 1);
            if (!state.single && index >= 0 && !token.ahead && snapshot(state.messageId).config.studio?.prefetch === true) {
                token.ahead = { index, result: takeAt(index, token, false).then(take => ({ take }), error => ({ error })) };
            }
        } catch (error) {
            if (token.signal.aborted) return;
            if (error.name === 'NotAllowedError') show('blocked', { error: '浏览器需要再次点击播放' });
            else fail(token, error);
        }
    }

    function advance(index, token) {
        try {
            check(token);
            releaseAudio();
            if (state.rows[index + 1]?.invalid) return gap(index + 1);
            const target = playable(index + 1);
            if (target < 0) { endRun(); show('ended', { waitTarget: undefined }); return; }
            const read = radio || state.continuous ? null : readingPause(forReading(snapshot(state.messageId)), state.rows[index], state.rows[target]);
            state.waitTarget = target;
            const tick = () => {
                if (token.signal.aborted || state.waitTarget !== target) return;
                const remaining = read ? read() : 0;
                if (remaining === 0) return playAt(target, token);
                if (state.status !== 'waiting' || remaining === null || state.waitRatio === null) {
                    show('waiting', { waitRatio: remaining, progress: state.duration });
                } else {
                    state.waitRatio = remaining;
                    render(state, true);
                }
                if (remaining !== null) waiting = setTimeout(() => {
                    try { tick()?.catch(error => fail(token, error)); }
                    catch (error) { fail(token, error); }
                }, 80);
            };
            return tick();
        } catch (error) { fail(token, error); }
    }

    async function playAt(index, token, fresh = false) {
        try {
            check(token);
            if (state.rows[index]?.invalid) return gap(index);
            releaseAudio();
            show('sending', { index, waitTarget: undefined, fresh, waitRatio: null, progress: 0, duration: 0, error: '' });
            let take;
            if (token.ahead?.index === index && !fresh) {
                const next = await token.ahead.result;
                token.ahead = null;
                if (next.error) throw next.error;
                take = next.take;
            } else take = await takeAt(index, token, fresh);
            check(token);
            // The new take exists. A playback failure must not buy another one.
            state.fresh = false;
            const prefs = snapshot(state.messageId).config.studio;
            take = await remaster(take, state.rows[index], prefs, recordings, token.signal);
            check(token);
            const sound = prefs?.normalize !== false && recordings.playbackBlob
                ? await recordings.playbackBlob(take.blob, token.signal) : take.blob;
            check(token);
            await ambience?.ready();
            check(token);
            // A cleanup may finish while normalizing a cached recording.
            if (state.takes[index]?.id !== take.id) return stop();
            audio.src = url = URL.createObjectURL(sound);
            audio.playbackRate = state.rate;
            audio.ontimeupdate = audio.onloadedmetadata = () => {
                if (token.signal.aborted) return;
                state.duration = Number.isFinite(audio.duration) ? audio.duration : 0;
                state.progress = audio.currentTime;
                render(state, true);
            };
            audio.onerror = () => fail(token, new Error('录音无法解码，请重抽本句'));
            audio.onended = () => {
                if (token.signal.aborted) return;
                ambience?.finish();
                if (!state.single && index + 1 < state.rows.length) return advance(index, token);
                endRun();
                const next = state.single ? playable(index + 1) : -1;
                show('ended', { progress: state.duration, resumeIndex: next < 0 ? undefined : next, continuous: false });
            };
            await resume(token);
        } catch (error) { fail(token, error); }
    }

    function begin(explicit) {
        endRun();
        if (!client.acquire(explicit)) return null;
        if (explicit) {
            unlock(audio);
            if (ambience?.state.enabled) ambience.unlock();
        }
        return (run = new AbortController());
    }

    function emptyFloor(automatic) {
        endRun();
        show('ended', { prepareOnly: false });
        if (!automatic) notify('当前范围内没有可读台词，请检查抽取方式和朗读范围');
    }

    async function start(messageId, { regenerate = false, automatic = false, review = false, prepareOnly = false, supplement = false, expectedDraft, fromIndex, single = false } = {}) {
        const current = snapshot(messageId);
        if (!current) return;
        if (automatic) {
            const action = replyAction(current.config.studio);
            if (busy(state) || action === 'manual') return;
            prepareOnly = action === 'prepare';
        }
        const { config, message, chatId } = current;
        const key = sourceKey(current);
        const draftId = playbackKey(key, config);
        // A recycled host node may still have a pending click after a swipe.
        if (expectedDraft && expectedDraft !== draftId) return;
        if (!automatic && !review) onManualStart?.(messageId, key);
        if (state && !automatic && !regenerate && !supplement && state.messageId === messageId && valid()) {
            if (state.status === 'error' && state.prepareOnly && fromIndex == null) prepareOnly = true;
            if ((review || prepareOnly) && (state.rows.length || busy(state))) return state;
            if (fromIndex != null && state.rows.length) return jump(fromIndex, { single });
            if (state.status === 'waiting') return jump(state.waitTarget);
            if (state.status === 'playing') { audio.pause(); show('paused'); return; }
            if (state.status === 'paused' || state.status === 'blocked') return resume(run);
            if (busy(state)) return stop();
            if (state.rows.length) {
                if (state.status === 'error') return jump(state.index, { single: state.single, fresh: state.fresh, retry: true });
                if (state.resumeIndex != null) return jump(state.resumeIndex);
                const token = begin(true);
                if (!token) return;
                state.single = false;
                state.index = 0;
                return advance(-1, token);
            }
        }
        if (state) stop(true);
        const token = review || prepareOnly ? (run = new AbortController()) : begin(!automatic);
        if (!token) return;
        state = { key, draftId, messageId, single, prepareOnly, chatKey: historyKey(current), label: String(chatId || message.name || '对话') + ' · #' + messageId,
            selection: selectionKey(config.studio), rows: [], takes: [], partials: new Map(),
            index: 0, progress: 0, duration: 0, rate: config.studio?.rate || 1 };
        show('extracting');
        try {
            const saved = !regenerate && await drafts.getDraft(draftId, current);
            let rows = saved?.rows;
            check(token);
            state.sourceText = draftSource(message.mes, saved?.breaks);
            const input = forReading(current);
            const coverage = saved ? { narration: rows.some(r => r.narration), thought: rows.some(r => r.thought), ...saved.coverage }
                : selection(config.studio);
            if (!rows) {
                if (review || expectedDraft || supplement) throw new Error('本楼台本已清理，请重新生成');
                rows = await prepare(input, token.signal, undefined, coverage);
                check(token);
                if (!rows.length) return emptyFloor(automatic);
                if (regenerate && rows.every(r => r.invalid) && await drafts.getDraft(draftId, current)) {
                    throw new Error('重新抽取没有有效台词，已保留原台本。点击播放可恢复。');
                }
            }
            check(token);
            rows = rows.map((row, i) => identify(row, draftId, i));
            state.sourceId = saved?.sourceId || replyKey(draftId, rows);
            const missing = missingParts(config.studio, coverage);
            const fill = saved && missing.length && !review && !automatic && fromIndex == null &&
                (supplement || config.studio.mode === 'local' ||
                    confirm('本楼缺少' + missingLabel(missing) +
                        '。发送本楼给 Agent 补充？可能计费，已有台词与录音会保留。取消则沿用现有台本。'));
            if (fill) {
                const extra = await prepare(input, token.signal);
                check(token);
                const next = supplementRows(rows, extra, missing, draftId);
                const incomplete = visibleRows(extra, config.studio).some(row => row.invalid);
                if (next.length === rows.length && incomplete) throw new Error('补充抽取失败，已保留原台本');
                if (incomplete) notify('部分内容未能补齐，可在台词卡中继续补充', true);
                else {
                    if (next.length === rows.length) notify('本楼没有找到可补充的' + missingLabel(missing));
                    for (const key of missing) coverage[key] = true;
                }
                rows = next;
            }
            if (!saved || saved.migrated || fill) await saveScript(state, rows, coverage);
            check(token);
            state.coverage = coverage;
            state.missing = missingParts(config.studio, coverage);
            state.script = rows;
            rows = visibleRows(rows, config.studio);
            if (!rows.length) return emptyFloor(automatic);
            if (saved && recordings.readReply) {
                const takes = await recordings.readReply(state.sourceId, state.chatKey, { draftId, floor: messageId, label: state.label });
                check(token);
                const positions = new Map(rows.map((r, i) => [r.slot, i]));
                for (const take of takes) {
                    const i = positions.get(take.index);
                    if (matchesLine(rows[i], take)) state.takes[i] = take;
                }
            }
            // A failed history read must retry loading, not synthesize a replacement.
            state.rows = rows;
            const firstGap = rows.findIndex(r => r.invalid);
            if (firstGap >= 0 && fromIndex == null) return gap(firstGap);
            if (review || prepareOnly) {
                endRun();
                state.prepareOnly = false;
                show(prepareOnly ? 'prepared' : 'idle');
                return state;
            }
            if (fromIndex != null && rows[fromIndex]) await playAt(fromIndex, token);
            else await advance(-1, token);
        } catch (error) { fail(token, error); }
    }

    async function jump(index, { fresh = false, single = false, continuous = false, retry = false } = {}) {
        if (!valid()) return stop(true);
        if (!state.rows[index]) return;
        onManualStart?.(state.messageId, state.key);
        if (state.rows[index].invalid) return gap(index);
        if (state.status === 'sending' && state.index === index) return;
        if (fresh && !retry) state.partials.delete(state.rows[index]);
        const ahead = !fresh && run?.ahead?.index === index;
        const token = ahead ? run : begin(true);
        if (!token) return;
        state.jumped = true;
        state.single = single;
        state.continuous = continuous;
        state.resumeIndex = undefined;
        return playAt(index, token, fresh);
    }

    async function retryLine(index) {
        if (!valid() || state.status === 'extracting' || !state.rows[index]?.invalid) return;
        const { rows, script, draftId, takes, coverage } = state;
        const row = rows[index];
        stop();
        const token = run = new AbortController();
        show('extracting', { index, error: '' });
        try {
            const repaired = await prepare(forReading(snapshot(state.messageId)), token.signal, row);
            check(token);
            const fixed = repaired.filter(r => ((r.start >= row.start && r.end <= row.end) ||
                (r.narration && r.start <= row.start && r.end >= row.end)) &&
                !script.some(old => old !== row && old.start < r.end && old.end > r.start));
            if (!fixed.length && repaired.length) throw new Error('未能补全，原台本保持不变');
            const next = script.slice();
            let slot = Math.max(...script.map(r => r.slot)) + 1;
            next.splice(script.indexOf(row), 1, ...fixed.map((r, i) => identify(r, draftId, i ? slot++ : row.slot)));
            next.sort((a, b) => a.start - b.start);
            await saveScript(state, next, coverage);
            check(token);
            state.script = next;
            state.rows = visibleRows(next, snapshot(state.messageId).config.studio);
            const bySlot = new Map(rows.map((old, i) => [old.slot, takes[i]]));
            state.takes = state.rows.map(r => bySlot.get(r.slot));
            const pending = state.rows.findIndex(r => r.invalid);
            if (pending >= 0) return gap(pending);
            endRun();
            show('idle', { index: Math.max(0, Math.min(index, state.rows.length - 1)), error: '' });
            notify(state.rows.length ? '台词已补齐' : '当前范围没有可读台词，可调整朗读设置');
        } catch (error) { fail(token, error); }
    }

    async function saveRow(owner, rows, index) {
        const previous = owner.rows;
        const script = owner.script.map(row => row === previous[index] ? rows[index] : row);
        await saveScript(owner, script, owner.coverage);
        if (state !== owner || !valid() || owner.rows !== previous) return false;
        owner.script = script;
        owner.rows = rows;
        return true;
    }

    async function edit(index, patch) {
        if (!valid() || !state.rows[index] || state.rows[index].invalid) return stop(true);
        const active = state;
        stop();
        const editRevision = revision;
        const rows = active.rows.slice();
        const line = patch.voice ? rows[index] : adoptedLine(rows[index], active.takes[index]);
        rows[index] = { ...line, ...patch, edited: true };
        if (rows[index].parts && patch.text != null) {
            const before = active.rows[index].text;
            rows[index].parts = rows[index].parts.map(p => ({ ...p, ...patch, text: p.text === before ? patch.text : p.text }));
        }
        if (!rows[index].fishOverride) delete rows[index].fishOverride;
        if (!lyric(rows[index].text)) throw new Error('台词不能为空');
        if (!await saveRow(active, rows, index)) return;
        delete active.takes[index];
        if (revision !== editRevision) return;
        return jump(index, { single: true });
    }

    function select(record) {
        const index = state?.rows.findIndex((r, i) => (r.slot ?? i) === record.index);
        if (state?.sourceId !== record.sourceId || index < 0) return;
        if (!matchesLine(state.rows[index], record)) throw new Error('台词已修改，请重新选择录音');
        stop();
        state.takes[index] = record;
        show('idle', { index, duration: 0 });
    }

    async function download(format, lyrics, index = state.index) {
        if (!valid()) return stop(true);
        const active = state;
        const records = format === 'single' ? [active.takes[index]] : orderedTakes(active.rows, active.takes);
        if (records.some(t => !t)) throw new Error('还有未合成的台词，请先连播完成');
        const signal = new AbortController().signal;
        const prefs = snapshot(state.messageId).config.studio;
        for (const [i, take] of records.entries()) {
            records[i] = await remaster(take, active.rows[format === 'single' ? index : i], prefs, recordings, signal);
        }
        if (state !== active || !valid()) return;
        if (records.some((take, i) => take.id !== active.takes[format === 'single' ? index : i]?.id)) {
            throw new Error('录音已改变，请重新选择下载');
        }
        return recordings.exportAudio(records, { format, lyrics, normalize: snapshot(state.messageId).config.studio?.normalize !== false,
            filename: active.label + (format === 'single' ? ' - ' + (index + 1) : '') });
    }

    async function setSounds(owner, index, events) {
        if (owner !== state || !valid() || !state.rows[index]) throw new Error('当前楼层已切换，请重新打开音效编辑');
        const rows = owner.rows.slice();
        const row = { ...rows[index], sounds: structuredClone(events) };
        delete row.ambience;
        rows[index] = row;
        if (!await saveRow(owner, rows, index)) return;
        render(owner);
        ambience?.replan();
    }

    function updatePacing() {
        if (state?.status === 'waiting' && run) return advance(state.waitTarget <= state.index ? -1 : state.index, run);
    }

    return {
        start, stop, jump, edit, setSounds, retryLine, select, preview, stopPreview, download, updatePacing,
        setRadio(value) { radio = value; return updatePacing(); },
        get state() { return state; },
        invalidate() { if (state && !valid()) stop(true); },
        seek(seconds) {
            if (!url || !state?.duration) return false;
            audio.currentTime = Math.max(0, Math.min(seconds, state.duration));
            ambience?.position();
            return true;
        },
        setRate(rate) { if (state) state.rate = audio.playbackRate = rate; },
        dispose() { unsubscribe?.(); stop(true); stopPreview(); client.dispose(); previewClient.dispose(); },
    };
}
