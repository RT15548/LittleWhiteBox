import { lyric, sourceKey, historyKey, digest, speechSource } from './script.js';
import { playbackKey, replyKey } from './drafts.js';
import { supportsAutoSpeak } from '../tts-config.js';
import { readingPause } from './pacing.js';
import { preparePerformance, remaster } from './performance.js';

export const busy = state => ['extracting', 'sending', 'playing', 'paused', 'blocked', 'waiting'].includes(state?.status);
const interrupted = () => new DOMException('已取消', 'AbortError');
const legacyLineKey = row => digest({ ...row, edited: undefined, fishReason: undefined, lineId: undefined, slot: undefined });

const lineKey = row => legacyLineKey({ ...row, sounds: undefined, ambience: undefined, directionSource: undefined });
function identify(row, draftId, ordinal) {
    const type = row.type || (row.narration ? '旁白' : row.thought ? '心理' : row.parts ? '合音' : '话语');
    const lineId = row.lineId || digest([draftId, row.start, row.end, ordinal]);
    return { ...row, type, lineId };
}

function matchesLine(row, take) {
    if (!row || !take.blob?.size) return false;
    if (take.rowKey) return take.rowKey === lineKey(row) || take.rowKey === legacyLineKey(row) ||
        (!take.lineId && take.rowKey === lineKey({ ...row, type: undefined }));
    // Prior releases stored only the lyric and voice. Allow those recordings
    // until a new edit (even one that only changes delivery) supersedes them.
    return !row.edited && speechSource(take.text) === lyric(row.text) &&
        (!row.voice || (row.voice.voiceId === take.voiceId && row.voice.provider === take.provider));
}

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
export function createTransport({ snapshot, prepare, resolve, request, recordings, drafts, ownership, render, notify, ambience, audio = new Audio() }) {
    let state, run, url, previewRun, waiting;
    let revision = 0, radio = false;
    function playable(i) {
        while (i < state.rows.length && state.rows[i].invalid) i++;
        return i < state.rows.length ? i : -1;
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
        if (state) show('idle', { waitTarget: undefined, resumeIndex: undefined, continuous: false, progress: 0, error: '', detached: reset });
        if (reset) state = null;
    }

    function valid() {
        const current = state && snapshot(state.messageId);
        return current && sourceKey(current) === state.key && playbackKey(state.key, current.config) === state.draftId;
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
        const { voice, api: adapter } = await preparePerformance(row, snapshot(state.messageId).config.studio, resolve, request, token.signal);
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
            const record = { sourceId, index: slot, floor: state.messageId, chatKey: state.chatKey, category: row.type, lineId: row.lineId,
                start: row.start, reverb: adapter.reverb, total: rows.length, label, requestKey, rowKey: lineKey(row), model, provider, blob,
                ...(adapter.stems && { stems: adapter.stems }),
                text: lyric(row.text), speaker: voice.speaker || row.speaker ||
                    (row.narration ? '旁白' : voice.name || (provider === 'gemini' && voice.voiceId) || '默认'), voiceId: voice.voiceId };
            try { take = await recordings.saveTake(record); }
            catch (error) {
                check(token);
                notify('本次录音仅能临时播放，保存失败 · ' + error.message, true);
                take = record;
            }
        }
        check(token);
        takes[index] = take;
        return take;
    }

    async function resume(token) {
        try {
            await audio.play();
            check(token);
            show('playing', { error: '' });
            const index = playable(state.index + 1);
            if (!state.single && index >= 0 && !token.ahead && snapshot(state.messageId).config.studio?.prefetch !== false) {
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
            const target = playable(index + 1);
            if (target < 0) { endRun(); show('ended', { waitTarget: undefined }); return; }
            const read = radio || state.continuous ? null : readingPause(snapshot(state.messageId), state.rows[index], state.rows[target]);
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
            const prefs = snapshot(state.messageId).config.studio;
            take = await remaster(take, state.rows[index], prefs, recordings, token.signal);
            check(token);
            const sound = prefs?.normalize !== false && recordings.playbackBlob
                ? await recordings.playbackBlob(take.blob, token.signal) : take.blob;
            check(token);
            await ambience?.ready();
            check(token);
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

    async function start(messageId, { regenerate = false, automatic = false, review = false, expectedDraft, fromIndex, single = false } = {}) {
        const current = snapshot(messageId);
        if (!current || (automatic && (busy(state) || !supportsAutoSpeak(current.config.studio)))) return;
        const { config, message, chatId } = current;
        const key = sourceKey(current);
        const draftId = playbackKey(key, config);
        // A recycled host node may still have a pending click after a swipe.
        if (expectedDraft && expectedDraft !== draftId) return;
        if (state && !automatic && !regenerate && state.messageId === messageId && valid()) {
            if (review) return state;
            if (fromIndex != null) return jump(fromIndex, { single });
            if (state.status === 'waiting') return jump(state.waitTarget);
            if (state.status === 'playing') { audio.pause(); show('paused'); return; }
            if (state.status === 'paused' || state.status === 'blocked') return resume(run);
            if (busy(state)) return stop();
            if (state.rows.length) return state.status === 'error'
                ? jump(state.index, { single: state.single, fresh: state.fresh }) : jump(state.resumeIndex ?? 0);
        }
        if (state) stop(true);
        const token = review ? (run = new AbortController()) : begin(!automatic);
        if (!token) return;
        state = { key, draftId, messageId, single, chatKey: historyKey(current), label: String(chatId || message.name || '对话') + ' · #' + messageId,
            rows: [], takes: [], index: 0, progress: 0, duration: 0, rate: config.studio?.rate || 1 };
        show('extracting');
        try {
            const saved = !regenerate && await drafts.getDraft(draftId, current);
            let rows = saved?.rows;
            check(token);
            if (saved?.migrated) await drafts.putDraft(draftId, rows, saved.sourceId);
            if (!rows) {
                if (review || expectedDraft) throw new Error('本楼台本已清理，请重新生成');
                rows = await prepare(current, token.signal);
                check(token);
                if (!rows.length) throw new Error('没有可读台词，请检查抽取方式和朗读区间');
                rows = rows.map((row, i) => identify(row, draftId, i));
                if (regenerate && rows.every(r => r.invalid) && await drafts.getDraft(draftId, current)) {
                    throw new Error('重新抽取没有有效台词，已保留原台本。点击播放可恢复。');
                }
                await drafts.putDraft(draftId, rows);
            }
            check(token);
            state.rows = saved ? rows.map((row, i) => identify(row, draftId, i)) : rows;
            state.sourceId = saved?.sourceId || replyKey(draftId, rows);
            if (saved && recordings.readReply) {
                const takes = await recordings.readReply(state.sourceId, state.chatKey);
                check(token);
                const positions = new Map(state.rows.map((r, i) => [r.slot ?? i, i]));
                for (const take of takes) {
                    const i = positions.get(take.index);
                    if (matchesLine(state.rows[i], take)) state.takes[i] = take;
                }
            }
            if (review) {
                endRun();
                show('idle');
                return state;
            }
            const failures = rows.filter(r => r.invalid).length;
            if (failures) notify(failures + ' 句待修复，可在台词卡中单独重试', true);
            if (fromIndex != null && rows[fromIndex]) await playAt(fromIndex, token);
            else if (failures === rows.length) throw new Error(rows[0].invalid);
            else await advance(-1, token);
        } catch (error) { fail(token, error); }
    }

    async function jump(index, { fresh = false, single = false, continuous = false } = {}) {
        if (!valid()) return stop(true);
        if (!state.rows[index]) return;
        if (state.rows[index].invalid) {
            if (!continuous) return retryLine(index);
            index = playable(index);
            if (index < 0) return notify('本楼没有可播放的句子，请先修复', true);
        }
        if (state.status === 'sending' && state.index === index) return;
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
        if (!valid() || !state.rows[index]?.invalid) return;
        const { rows, draftId, sourceId, takes } = state;
        const row = rows[index];
        stop();
        const token = run = new AbortController();
        show('extracting', { index, error: '' });
        try {
            const repaired = await prepare(snapshot(state.messageId), token.signal, [row.retryLine]);
            check(token);
            // A source line may contain several speeches, some already adopted.
            // Never replace a successful neighbour or change its recording slot.
            const fixed = repaired.filter(r => !r.invalid && r.start < row.end && r.end > row.start &&
                !rows.some(old => !old.invalid && old.start < r.end && old.end > r.start));
            if (!fixed.length) throw new Error(repaired.find(r => r.invalid)?.invalid || '本次未能修复，原台本保持不变');
            const next = rows.map((r, i) => ({ ...r, slot: r.slot ?? i }));
            next.splice(index, 1, ...fixed.map((r, i) => identify({ ...r, slot: i ? rows.length + i - 1 : next[index].slot }, draftId, i)));
            await drafts.putDraft(draftId, next, sourceId);
            check(token);
            state.rows = next;
            const bySlot = new Map(rows.map((old, i) => [old.slot ?? i, takes[i]]));
            state.takes = next.map(r => bySlot.get(r.slot));
            endRun();
            show('idle', { index });
            notify('已局部修复 ' + fixed.length + ' 句');
        } catch (error) { fail(token, error); }
    }

    async function edit(index, patch) {
        if (!valid() || !state.rows[index]) return stop(true);
        const active = state;
        stop();
        const editRevision = revision;
        const rows = active.rows.slice();
        rows[index] = { ...rows[index], ...patch, edited: true };
        if (rows[index].parts && patch.text != null) {
            const before = active.rows[index].text;
            rows[index].parts = rows[index].parts.map(p => ({ ...p, ...patch, text: p.text === before ? patch.text : p.text }));
        }
        if (!rows[index].fishOverride) delete rows[index].fishOverride;
        if (!lyric(rows[index].text)) throw new Error('台词不能为空');
        await drafts.putDraft(active.draftId, rows, active.sourceId);
        if (state !== active || !valid()) return;
        active.rows = rows;
        delete active.takes[index];
        if (revision !== editRevision) return;
        return jump(index, { single: true });
    }

    function select(record) {
        const index = state?.rows.findIndex((r, i) => (r.slot ?? i) === record.index);
        if (state?.sourceId !== record.sourceId || state.takes[index]?.requestKey !== record.requestKey) return;
        stop();
        state.takes[index] = record;
        show('idle', { index, duration: 0 });
    }

    async function download(format, lyrics, index = state.index) {
        if (!valid()) return stop(true);
        const active = state;
        const records = format === 'single' ? [active.takes[index]] : Array.from(active.rows, (_, i) => active.takes[i]);
        if (records.some(t => !t)) throw new Error('还有未合成的台词，请先连播完成');
        const signal = new AbortController().signal;
        const prefs = snapshot(state.messageId).config.studio;
        for (const [i, take] of records.entries()) {
            records[i] = await remaster(take, active.rows[format === 'single' ? index : i], prefs, recordings, signal);
        }
        if (state !== active || !valid()) return;
        return recordings.exportAudio(records, { format, lyrics, normalize: snapshot(state.messageId).config.studio?.normalize !== false,
            filename: active.label + (format === 'single' ? ' - ' + (index + 1) : '') });
    }

    async function setSounds(owner, index, events) {
        if (owner !== state || !valid() || !state.rows[index]) throw new Error('当前楼层已切换，请重新打开音效编辑');
        const revisionRows = owner.rows;
        const rows = revisionRows.slice();
        const row = { ...rows[index], sounds: structuredClone(events) };
        delete row.ambience;
        rows[index] = row;
        await drafts.putDraft(owner.draftId, rows, owner.sourceId);
        if (owner !== state || !valid() || owner.rows !== revisionRows) return;
        owner.rows = rows;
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
        dispose() { stop(true); stopPreview(); client.dispose(); previewClient.dispose(); },
    };
}
