import { lyric, sourceKey, digest, speechSource } from './script.js';
import { draftKey, replyKey } from './drafts.js';
import { supportsAutoSpeak } from '../tts-config.js';

export const busy = state => ['extracting', 'sending', 'playing', 'paused', 'blocked'].includes(state?.status);
const interrupted = () => new DOMException('已取消', 'AbortError');
const lineKey = row => digest({ ...row, edited: undefined, fishReason: undefined });

function matchesLine(row, take) {
    if (!row || !take.blob?.size) return false;
    if (take.rowKey) return take.rowKey === lineKey(row);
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
export function createTransport({ snapshot, prepare, resolve, request, recordings, drafts, ownership, render, notify, audio = new Audio() }) {
    let state, run, url, previewRun;
    let revision = 0;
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
        render(state);
    }

    function stop(reset = false) {
        endRun();
        if (state) show('idle', { progress: 0, error: '', detached: reset });
        if (reset) state = null;
    }

    function valid() {
        const current = state && snapshot(state.messageId);
        return current && sourceKey(current) === state.key && draftKey(state.key, current.config) === state.draftId;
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
        // An adopted take belongs to the saved line, not to today's default
        // voice or API settings. Replay should work with the network offline.
        if (!fresh && takes[index]?.blob) return takes[index];
        const voice = row.voice || await resolve(row, token.signal);
        check(token);
        const adapter = await request(row, voice);
        check(token);
        const { requestKey, model, provider } = adapter;
        let take;
        if (!fresh) {
            take = await recordings.getActiveTake(sourceId, index, requestKey);
            check(token);
            if (take && recordings.selectTake && (!take.chosen || take.rowKey !== lineKey(row))) {
                // Switching back to the same effective request can restore a
                // take made before the manual override was added or cleared.
                take = await recordings.selectTake(sourceId, index, requestKey, take.id, lineKey(row));
            }
        }
        if (!take) {
            const blob = await adapter.synthesize(token.signal, fresh);
            check(token);
            if (!blob?.size) throw new Error('没有收到音频');
            const record = { sourceId, index, total: rows.length, label, requestKey, rowKey: lineKey(row), model, provider, blob,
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
            if (!state.single && state.index + 1 < state.rows.length && !token.ahead && snapshot(state.messageId).config.studio?.prefetch !== false) {
                const index = state.index + 1;
                token.ahead = { index, result: takeAt(index, token, false).then(take => ({ take }), error => ({ error })) };
            }
        } catch (error) {
            if (token.signal.aborted) return;
            if (error.name === 'NotAllowedError') show('blocked', { error: '浏览器需要再次点击播放' });
            else fail(token, error);
        }
    }

    async function playAt(index, token, fresh = false) {
        try {
            check(token);
            releaseAudio();
            show('sending', { index, fresh, progress: 0, duration: 0, error: '' });
            let take;
            if (token.ahead?.index === index && !fresh) {
                const next = await token.ahead.result;
                token.ahead = null;
                if (next.error) throw next.error;
                take = next.take;
            } else take = await takeAt(index, token, fresh);
            check(token);
            const sound = snapshot(state.messageId).config.studio?.normalize !== false && recordings.playbackBlob
                ? await recordings.playbackBlob(take.blob, token.signal) : take.blob;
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
                if (!state.single && index + 1 < state.rows.length) return playAt(index + 1, token);
                endRun();
                show('ended', { progress: state.duration });
            };
            await resume(token);
        } catch (error) { fail(token, error); }
    }

    function begin(explicit) {
        endRun();
        if (!client.acquire(explicit)) return null;
        if (explicit) unlock(audio);
        return (run = new AbortController());
    }

    async function start(messageId, { regenerate = false, automatic = false, review = false, expectedDraft } = {}) {
        const current = snapshot(messageId);
        if (!current || (automatic && (busy(state) || !supportsAutoSpeak(current.config.studio)))) return;
        const { config, message, chatId } = current;
        const key = sourceKey(current);
        const draftId = draftKey(key, config);
        // A recycled host node may still have a pending click after a swipe.
        if (expectedDraft && expectedDraft !== draftId) return;
        if (state && !automatic && !regenerate && state.messageId === messageId && valid()) {
            if (review) return state;
            if (state.status === 'playing') { audio.pause(); show('paused'); return; }
            if (state.status === 'paused' || state.status === 'blocked') return resume(run);
            if (busy(state)) return stop();
            if (state.rows.length) return state.status === 'error'
                ? jump(state.index, { single: state.single, fresh: state.fresh }) : jump(0);
        }
        if (state) stop(true);
        const token = review ? (run = new AbortController()) : begin(!automatic);
        if (!token) return;
        state = { key, draftId, messageId, label: String(chatId || message.name || '对话') + ' · #' + messageId,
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
                await drafts.putDraft(draftId, rows);
            }
            check(token);
            state.rows = rows;
            state.sourceId = saved?.sourceId || replyKey(draftId, rows);
            if (saved && recordings.readReply) {
                const takes = await recordings.readReply(state.sourceId);
                check(token);
                for (const take of takes) {
                    if (matchesLine(rows[take.index], take)) state.takes[take.index] = take;
                }
            }
            if (review) {
                endRun();
                show('idle');
                return state;
            }
            await playAt(0, token);
        } catch (error) { fail(token, error); }
    }

    async function jump(index, { fresh = false, single = false } = {}) {
        if (!valid()) return stop(true);
        if (!state.rows[index]) return;
        if (state.status === 'sending' && state.index === index) return;
        const ahead = !fresh && run?.ahead?.index === index;
        const token = ahead ? run : begin(true);
        if (!token) return;
        state.single = single;
        return playAt(index, token, fresh);
    }

    async function edit(index, patch) {
        if (!valid() || !state.rows[index]) return stop(true);
        const active = state;
        stop();
        const editRevision = revision;
        const rows = active.rows.slice();
        rows[index] = { ...rows[index], ...patch, edited: true };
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
        if (state?.sourceId !== record.sourceId || state.takes[record.index]?.requestKey !== record.requestKey) return;
        stop();
        state.takes[record.index] = record;
        show('idle', { index: record.index, duration: 0 });
    }

    async function download(format, lyrics, index = state.index) {
        if (!valid()) return stop(true);
        const active = state;
        const records = format === 'single' ? [active.takes[index]] : Array.from(active.rows, (_, i) => active.takes[i]);
        if (records.some(t => !t)) throw new Error('还有未合成的台词，请先连播完成');
        return recordings.exportAudio(records, { format, lyrics, normalize: snapshot(state.messageId).config.studio?.normalize !== false,
            filename: active.label + (format === 'single' ? ' - ' + (index + 1) : '') });
    }

    return {
        start, stop, jump, edit, select, preview, stopPreview, download,
        get state() { return state; },
        invalidate() { if (state && !valid()) stop(true); },
        seek(seconds) {
            if (!url || !state?.duration) return false;
            audio.currentTime = Math.max(0, Math.min(seconds, state.duration));
            return true;
        },
        setRate(rate) { if (state) state.rate = audio.playbackRate = rate; },
        dispose() { stop(true); stopPreview(); client.dispose(); previewClient.dispose(); },
    };
}
