import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveObjectURL } from 'node:buffer';
import { setImmediate as tick } from 'node:timers/promises';
import { createTtsPlaybackOwnership } from '../tts-playback-ownership.js';
import { createTransport, busy } from '../studio/transport.js';
import { parseScript } from '../studio/script.js';

const story = '<vic>[tts:speaker=A]第一句</vic><vic>(tts:id=B_1th)[开心]第二句</vic><vic>[tts:speaker=C]第三句</vic>';
const texts = ['第一句', '[开心]第二句', '第三句'];

function gate() {
    let release;
    const pending = new Promise(done => { release = done; });
    return { pending, release };
}

class AudioFixture extends EventTarget {
    paused = true;
    src = '';
    currentTime = 0;
    duration = 4.25;
    plays = [];
    async play() {
        if (this.blocked) throw new DOMException('Click to play', 'NotAllowedError');
        assert.ok(resolveObjectURL(this.src), 'never play an empty or revoked source');
        this.plays.push(this.src);
        this.paused = false;
        this.onloadedmetadata?.();
    }
    pause() { this.paused = true; }
    removeAttribute(name) {
        if (name === 'src') {
            this.src = '';
            this.currentTime = 0;
        }
    }
    async finish() {
        assert.ok(!this.paused && this.onended, 'expected a playing segment');
        this.paused = true;
        this.currentTime = this.duration;
        this.ontimeupdate?.();
        await this.onended();
        await tick();
    }
}

// Only the external services and HTML media are simulated. Exercise the
// production markup parser, message identity and playback arbitration.
function setup(t, options = {}) {
    const original = globalThis.Audio;
    globalThis.Audio = AudioFixture;
    const owner = createTtsPlaybackOwnership();
    const audio = new AudioFixture();
    const config = { studio: { mode: 'script', prefetch: false, ...options } };
    const message = { mes: story, swipe_id: 0, send_date: '2026-12-19' };
    const context = { chatId: 'chat', characterId: 'player', config, message };
    const prepared = [], sent = [], saved = [], downloads = [], notifications = [], views = [];
    const scripts = new Map();
    const hooks = {};
    const transport = createTransport({
        audio, ownership: owner,
        snapshot: messageId => ({ ...context, messageId }),
        async prepare(current, signal, lines) {
            prepared.push({ current, signal });
            await hooks.prepare?.(signal);
            if (hooks.rows) return hooks.rows(lines);
            return parseScript(current.message.mes, current.config);
        },
        async resolve(row) {
            return { provider: row.provider || 'fish', voiceId: row.speaker + '-id', speaker: row.speaker };
        },
        async request(row, voice) {
            return {
                provider: voice.provider, model: 'example',
                requestKey: JSON.stringify([row.text, voice.provider, voice.voiceId]),
                async synthesize(signal, fresh) {
                    const call = { signal, fresh, text: row.text, voiceId: voice.voiceId };
                    sent.push(call);
                    // This completion intentionally ignores abort. The transport
                    // must still reject the result of an obsolete request.
                    await hooks.synthesize?.(call);
                    return new Blob([row.text], { type: 'audio/mpeg' });
                },
            };
        },
        recordings: {
            async getActiveTake(sourceId, index, requestKey) {
                return saved.findLast(r => r.sourceId === sourceId && r.index === index && r.requestKey === requestKey);
            },
            async saveTake(row) {
                const take = { ...row, id: saved.length + 1, chosen: true };
                saved.push(take);
                return take;
            },
            async exportAudio(records, opts) { downloads.push({ records, opts }); },
        },
        drafts: {
            async getDraft(id) { return scripts.has(id) ? { id, rows: structuredClone(scripts.get(id)) } : undefined; },
            async putDraft(id, rows) {
                await hooks.put?.();
                scripts.set(id, structuredClone(rows));
            },
        },
        render: (state, progressOnly) => {
            if (!progressOnly) views.push({ status: state.status, index: state.index, messageId: state.messageId });
        },
        notify: (text, error) => notifications.push({ text, error }),
    });
    t.after(() => {
        transport.dispose();
        owner.dispose();
        if (original === undefined) delete globalThis.Audio;
        else globalThis.Audio = original;
    });
    return { transport, owner, audio, prepared, sent, saved, downloads, views, context, message, config, hooks, notifications };
}

test('manual mode stays between lines; play and next advance without replaying a completed take', async t => {
    const { transport, audio, sent, config } = setup(t, { pacing: 'manual' });
    await transport.start(4);
    await audio.onended();
    assert.equal(transport.state.status, 'waiting');
    assert.equal(transport.state.waitRatio, null);
    assert.equal(sent.length, 1);
    await transport.start(4);
    assert.equal(transport.state.index, 1);
    await audio.onended();
    await transport.jump(2);
    assert.equal(transport.state.index, 2);
    await audio.onended();
    assert.equal(transport.state.status, 'ended');
    await transport.start(4);
    await audio.onended();
    config.studio.pacing = 'continuous';
    await transport.updatePacing();
    assert.equal(transport.state.index, 1);
    assert.equal(sent.length, 3);
});

test('reading waits can be skipped or cancelled during a prefetch without replaying that line', async t => {
    const { transport, audio, message, sent } = setup(t, { pacing: 'auto', prefetch: true, followViewport: false });
    message.mes = story.replace('</vic><vic>', '</vic>她低下头慢慢走过了这条街道。<vic>');
    await transport.start(4);
    await audio.onended();
    assert.equal(transport.state.status, 'waiting');
    assert.ok(transport.state.waitRatio > 0);
    await transport.start(4);
    assert.equal(transport.state.index, 1);
    await transport.jump(0);
    await audio.onended();
    assert.equal(transport.state.status, 'waiting');
    transport.stop(true);
    await new Promise(resolve => setTimeout(resolve, 120));
    assert.equal(transport.state, null);
    assert.deepEqual(sent.map(call => call.text), texts.slice(0, 2), 'the abandoned third line never reached synthesis');
});

test('one play reads the whole mixed reply in order, using clean lyrics and one shared timeline', async t => {
    const { transport, audio, prepared, sent, saved, downloads, views } = setup(t);
    await transport.start(4);
    assert.equal(sent.length, 1, 'disabled prefetch');
    assert.equal(transport.state.status, 'playing');
    assert.equal(busy(transport.state), true);
    const firstUrl = audio.src;
    await assert.rejects(transport.download('zip', true));
    assert.equal(downloads.length, 0);
    for (const index of [0, 1, 2]) {
        assert.equal(transport.state.index, index);
        assert.equal(await resolveObjectURL(audio.src).text(), texts[index]);
        await audio.finish();
    }
    assert.equal(resolveObjectURL(firstUrl), undefined);
    assert.equal(audio.src, '');
    assert.equal(prepared.length, 1);
    assert.deepEqual(saved.map(r => r.provider), ['doubao', 'fish', 'doubao']);
    assert.deepEqual(saved.map(r => r.text), ['第一句', '第二句', '第三句']);
    assert.equal(audio.plays.length, 3);
    assert.deepEqual(views.filter(v => v.status === 'sending').map(v => v.index), [0, 1, 2]);
    assert.equal(busy(transport.state), false);
    assert.equal(transport.state.status, 'ended');
    await transport.download('wav', true);
    assert.deepEqual(downloads[0].records, saved);
    assert.equal(downloads[0].opts.lyrics, true);
    await transport.start(4);
    assert.equal(transport.state.index, 0);
    assert.equal(sent.length, 3, 'replay uses cached audio');
});

test('pause, resume, seek and rate changes stay on the same segment and stop releases the source', async t => {
    const { transport, audio, sent } = setup(t);
    await transport.start(4);
    const url = audio.src;
    await transport.start(4);
    assert.equal(transport.state.status, 'paused');
    assert.ok(audio.paused);
    assert.ok(transport.seek(99));
    assert.equal(audio.currentTime, audio.duration);
    transport.seek(-1);
    assert.equal(audio.currentTime, 0);
    transport.seek(2);
    audio.ontimeupdate();
    assert.equal(transport.state.progress, 2);
    transport.setRate(1.5);
    await transport.start(4);
    assert.equal(audio.src, url);
    assert.equal(audio.paused, false);
    assert.equal(sent.length, 1);
    await audio.finish();
    assert.equal(audio.playbackRate, 1.5);
    const done = audio.onended;
    transport.stop();
    await done();
    assert.equal(transport.state.status, 'idle');
    assert.equal(audio.src, '');
    assert.equal(transport.seek(1), false);
    assert.equal(sent.length, 2);
});

test('a browser-blocked play resumes on explicit click without repeating synthesis or keeping an error over the lyric', async t => {
    const { transport, audio, sent } = setup(t);
    audio.blocked = true;
    await transport.start(1);
    assert.equal(transport.state.status, 'blocked');
    assert.ok(transport.state.error);
    audio.blocked = false;
    await transport.start(1);
    assert.equal(transport.state.status, 'playing');
    assert.equal(sent.length, 1);
    assert.ok(!transport.state.error);
});

test('cancel during extraction prevents drafts, synthesis and stale playback; the next click retries', async t => {
    const { transport, audio, prepared, sent, hooks, notifications } = setup(t, { mode: 'agent' });
    const step = gate();
    hooks.prepare = () => step.pending;
    const first = transport.start(4);
    await tick();
    assert.equal(transport.state.status, 'extracting');
    await transport.start(4);
    assert.equal(prepared[0].signal.aborted, true);
    step.release();
    await first;
    assert.equal(sent.length, 0);
    assert.equal(audio.plays.length, 0);
    assert.equal(notifications.length, 0);
    await transport.start(4);
    assert.equal(prepared.length, 2);
    assert.equal(transport.state.status, 'playing');
});

test('stopping pending synthesis ignores a late provider error and frees the playback owner', async t => {
    const { transport, owner, audio, sent, hooks, notifications } = setup(t);
    const step = gate();
    hooks.synthesize = async () => {
        await step.pending;
        throw new Error('迟到的错误');
    };
    const pending = transport.start(7);
    await tick();
    assert.equal(transport.state.status, 'sending');
    transport.stop();
    assert.ok(sent[0].signal.aborted);
    const other = owner.register(() => {});
    assert.ok(other.acquire(false));
    step.release();
    await pending;
    assert.equal(transport.state.status, 'idle');
    assert.equal(audio.plays.length, 0);
    assert.equal(notifications.length, 0);
    other.dispose();
});

test('prefetch prepares exactly one segment and a jump consumes its unfinished request only once', async t => {
    const { transport, audio, sent, hooks } = setup(t, { prefetch: true });
    const step = gate();
    hooks.synthesize = call => call.text === texts[1] ? step.pending : undefined;
    await transport.start(4);
    await tick();
    assert.deepEqual(sent.map(x => x.text), texts.slice(0, 2));
    assert.equal(audio.plays.length, 1);
    await transport.start(4);
    await transport.start(4);
    const advancing = transport.jump(1);
    await tick();
    assert.equal(sent.length, 2);
    assert.equal(sent[1].signal.aborted, false);
    step.release();
    await advancing;
    await tick();
    assert.equal(transport.state.index, 1);
    assert.equal(await resolveObjectURL(audio.src).text(), texts[1]);
    assert.deepEqual(sent.map(x => x.text), texts);
    await audio.finish();
    await audio.finish();
    assert.equal(transport.state.status, 'ended');
    assert.equal(sent.length, 3);
});

test('a double jump during a slow prefetch plays the target only once', async t => {
    const { transport, audio, hooks, sent } = setup(t, { prefetch: true });
    const step = gate();
    hooks.synthesize = call => call.text === texts[1] ? step.pending : undefined;
    await transport.start(4);
    await tick();
    const first = transport.jump(1);
    const second = transport.jump(1);
    step.release();
    await Promise.all([first, second]);
    assert.equal(sent.filter(s => s.text === texts[1]).length, 1);
    assert.equal(audio.plays.length, 2);
    assert.equal(transport.state.index, 1);
});

test('skipping past an outstanding prefetch cancels it and discards its late response', async t => {
    const { transport, audio, sent, saved, hooks, notifications } = setup(t, { prefetch: true });
    const step = gate();
    hooks.synthesize = call => call.text === texts[1] ? step.pending : undefined;
    await transport.start(4);
    await tick();
    const staleEnd = audio.onended;
    await transport.jump(2);
    assert.equal(sent[1].signal.aborted, true);
    step.release();
    await tick();
    await staleEnd();
    assert.deepEqual(saved.map(row => row.index), [0, 2]);
    assert.equal(transport.state.index, 2);
    assert.equal(audio.plays.length, 2);
    assert.equal(notifications.length, 0);
});

test('an error in the next segment does not stop the current one; retry starts at the failed segment', async t => {
    const { transport, audio, hooks, sent, notifications, prepared } = setup(t, { prefetch: true });
    hooks.synthesize = call => { if (call.text === texts[1]) throw new Error('合成失败'); };
    await transport.start(4);
    await tick();
    assert.equal(transport.state.status, 'playing');
    assert.equal(notifications.length, 0);
    await audio.finish();
    assert.equal(transport.state.status, 'error');
    assert.equal(transport.state.index, 1);
    assert.equal(notifications.length, 1);
    delete hooks.synthesize;
    await transport.start(4);
    assert.equal(transport.state.index, 1);
    await audio.finish();
    await audio.finish();
    assert.equal(prepared.length, 1);
    assert.deepEqual(sent.map(c => c.text), [texts[0], texts[1], texts[1], texts[2]]);
});

test('editing or re-rolling a single line preserves neighbors and the source message, and a second visit reads the draft', async t => {
    const { transport, audio, message, prepared, sent, downloads } = setup(t, { prefetch: true });
    await transport.start(4);
    await audio.finish();
    await audio.finish();
    await audio.finish();
    const before = [...transport.state.takes];
    await transport.edit(1, { text: '[低语]改词', voice: { provider: 'fish', voiceId: 'favorite' } });
    assert.equal(sent.at(-1).voiceId, 'favorite');
    assert.equal(transport.state.takes[1].text, '改词');
    assert.equal(transport.state.takes[0], before[0]);
    assert.equal(transport.state.takes[2], before[2]);
    assert.equal(message.mes, story);
    await audio.finish();
    assert.equal(transport.state.status, 'ended');
    await transport.jump(1, { fresh: true, single: true });
    await audio.finish();
    assert.equal(transport.state.status, 'ended');
    assert.equal(sent.length, 5);
    assert.equal(sent.at(-1).fresh, true);
    await transport.download('single', true, 1);
    assert.equal(downloads[0].records.length, 1);
    assert.equal(downloads[0].records[0], transport.state.takes[1]);
    transport.stop(true);
    await transport.start(4);
    assert.equal(prepared.length, 1);
    assert.equal(transport.state.rows[1].text, '[低语]改词');
});

test('retrying playback of a completed re-roll must not charge for a third synthesis', async t => {
    const { transport, audio, sent } = setup(t);
    await transport.start(4);
    await transport.jump(0, { fresh: true, single: true });
    audio.onerror();
    await transport.start(4);
    assert.equal(sent.length, 2);
    assert.equal(transport.state.status, 'playing');
});

test('retry after a failed single-line re-roll asks for fresh audio and ends after that line', async t => {
    const { transport, audio, hooks, sent } = setup(t);
    await transport.start(4);
    hooks.synthesize = () => { throw new Error('服务忙'); };
    await transport.jump(0, { fresh: true, single: true });
    assert.equal(transport.state.status, 'error');
    delete hooks.synthesize;
    await transport.start(4);
    assert.equal(sent.length, 3, 'retry must not silently play the previous cached take');
    assert.equal(sent.at(-1).fresh, true);
    await audio.finish();
    assert.equal(transport.state.status, 'ended');
});

test('a pending draft write must not restart audio after an explicit stop', async t => {
    const { transport, audio, hooks } = setup(t);
    await transport.start(4);
    const step = gate();
    hooks.put = () => step.pending;
    const editing = transport.edit(1, { text: '新台词' });
    await tick();
    transport.stop();
    step.release();
    await editing;
    assert.equal(audio.plays.length, 1);
    assert.equal(transport.state.status, 'idle');
});

test('changing floor during generation and changing swipe during playback isolate all stale callbacks', async t => {
    const { transport, audio, hooks, sent, saved, message, context } = setup(t);
    const step = gate();
    hooks.synthesize = () => step.pending;
    const first = transport.start(4);
    await tick();
    delete hooks.synthesize;
    await transport.start(5);
    assert.equal(sent[0].signal.aborted, true);
    step.release();
    await first;
    assert.equal(transport.state.messageId, 5);
    assert.equal(saved.length, 1);
    const stale = audio.onended;
    message.swipe_id++;
    transport.invalidate();
    await stale();
    assert.ok(!transport.state);
    assert.equal(audio.src, '');
    await transport.start(5);
    assert.notEqual(saved[0].sourceId, saved[1].sourceId);
    context.chatId = 'other';
    transport.invalidate();
    assert.ok(!transport.state);
    assert.equal(audio.plays.length, 2);
});

test('preview and normal playback are exclusive, automatic reading never takes their ownership', async t => {
    const { transport, audio, prepared, owner } = setup(t);
    await transport.start(1);
    const player = await transport.preview(new Blob(['录音']));
    const url = player.src;
    assert.ok(audio.paused);
    assert.equal(transport.state.status, 'idle');
    await transport.start(2, { automatic: true });
    assert.equal(prepared.length, 1);
    assert.equal(player.paused, false);
    await transport.start(2);
    assert.equal(player.paused, true);
    assert.equal(resolveObjectURL(url), undefined);
    assert.equal(audio.paused, false);
    await transport.start(3, { automatic: true });
    assert.equal(transport.state.messageId, 2);
    const external = owner.register(() => {});
    assert.ok(external.acquire(true));
    assert.ok(audio.paused);
    external.release();
    external.dispose();
});

test('overridden preview requests cannot start after normal playback begins', async t => {
    const { transport, audio, hooks, sent } = setup(t);
    const step = gate();
    hooks.synthesize = () => step.pending;
    const pending = transport.preview({ text: '试听', provider: 'fish', voiceId: 'v' });
    await tick();
    delete hooks.synthesize;
    await transport.start(3);
    assert.equal(sent[0].signal.aborted, true);
    step.release();
    await assert.rejects(pending, { name: 'AbortError' });
    assert.equal(audio.paused, false);
    assert.equal(transport.state.messageId, 3);
});

test('automatic playback never extracts local or Agent scripts, while an explicit click can', async t => {
    const { transport, config, prepared, sent, views } = setup(t, { mode: 'agent' });
    await transport.start(4, { automatic: true });
    config.studio.mode = 'local';
    await transport.start(4, { automatic: true });
    assert.equal(views.length, 0);
    assert.equal(prepared.length, 0);
    assert.equal(sent.length, 0);
    await transport.start(4);
    assert.equal(sent.length, 1);
    assert.equal(transport.state.status, 'playing');
});

// 只读对白时自动遇到纯旁白楼须安静结束，下一楼仍能播放；关闭的心声缺译也不触发合成（阻塞、计费）。
test('an automatic empty selection releases playback for the following reply', async t => {
    const { transport, message, sent, hooks, config } = setup(t, { mode: 'local', onReply: { local: 'play', agent: 'play' }, pacing: 'continuous' });
    message.mes = '窗外的雨渐渐停了。';
    await transport.start(1, { automatic: true });
    assert.equal(transport.state.status, 'ended');
    config.studio.mode = 'agent';
    message.mes = '「想回家。」';
    hooks.rows = () => [{ text: '', start: 0, end: 1, type: '心理', thought: true, invalid: '无译文' }];
    await transport.start(2, { automatic: true });
    assert.equal(transport.state.status, 'ended');
    assert.equal(sent.length, 0);
    config.studio.mode = 'local';
    delete hooks.rows;
    message.mes = '「出发！」';
    await transport.start(3, { automatic: true });
    assert.deepEqual(sent.map(c => c.text), ['出发！']);
});

test('automatic script playback respects an active or paused manual session', async t => {
    const { transport, audio, prepared } = setup(t, { onReply: { script: 'play' } });
    await transport.start(1, { automatic: true });
    assert.equal(transport.state.status, 'playing');
    await transport.start(1);
    await transport.start(2, { automatic: true });
    assert.equal(transport.state.messageId, 1);
    assert.equal(transport.state.status, 'paused');
    assert.equal(prepared.length, 1);
    assert.equal(audio.plays.length, 1);
});

// 只准备不合成；用户点一句只买这句，不提前购买下一句（计费）。
test('both preparation paths stay silent until playback and reuse the script', async t => {
    const { transport, audio, sent, prepared, config } = setup(t, { onReply: { script: 'prepare' } });
    delete config.studio.prefetch;
    await transport.start(4, { automatic: true });
    await transport.start(4, { prepareOnly: true });
    assert.equal(transport.state.rows.length, 3);
    assert.equal(sent.length, 0);
    assert.equal(audio.plays.length, 0);
    await transport.start(4, { fromIndex: 1, single: true });
    await audio.finish();
    assert.deepEqual(sent.map(c => c.text), [texts[1]]);
    await transport.start(5, { prepareOnly: true });
    await transport.start(5);
    await tick();
    assert.equal(prepared.length, 2);
    assert.deepEqual(sent.map(c => c.text), [texts[1], texts[0]]);
});

// 无法定位时，首句前的长旁白也要等待，用户可主动跳过（意外合成）。
test('a first dialogue after narration waits before sending audio', async t => {
    const { transport, message, sent } = setup(t, { mode: 'local', pacing: 'auto', followViewport: false });
    message.mes = '雨'.repeat(300) + '。“等一下。”';
    await transport.start(4);
    assert.equal(transport.state.status, 'waiting');
    assert.equal(sent.length, 0);
    await transport.start(4);
    assert.equal(sent.length, 1);
});

// 静默准备出错，主按钮重试仍然只准备台词（意外计费）。
test('retrying a failed preparation never buys audio', async t => {
    const { transport, sent, hooks } = setup(t);
    hooks.prepare = () => { throw new Error('offline'); };
    await transport.start(4, { prepareOnly: true });
    assert.equal(transport.state.status, 'error');
    delete hooks.prepare;
    await transport.start(4);
    assert.equal(transport.state.status, 'prepared');
    assert.equal(sent.length, 0);
});

// 合唱第二人失败后续接，只重新购买未成功的声部（重复扣费）。
test('re-rolling a chorus resumes after the last paid stem', async t => {
    const original = globalThis.OfflineAudioContext;
    globalThis.OfflineAudioContext = class {
        async decodeAudioData() {
            return { length: 2, numberOfChannels: 1, sampleRate: 48000, getChannelData: () => new Float32Array([0, 0.1]) };
        }
    };
    t.after(() => {
        if (original) globalThis.OfflineAudioContext = original;
        else delete globalThis.OfflineAudioContext;
    });
    const { transport, sent, hooks, saved } = setup(t);
    hooks.rows = () => [{ text: '走', start: 0, end: 1, parts: ['甲', '乙'].map(speaker => ({ speaker, text: '走' })) }];
    await transport.start(4, { prepareOnly: true });
    hooks.synthesize = call => { if (call.voiceId === '乙-id') throw new Error('offline'); };
    await transport.jump(0, { fresh: true, single: true });
    assert.equal(saved.length, 0);
    delete hooks.synthesize;
    await transport.start(4);
    assert.deepEqual(sent.map(c => c.voiceId), ['甲-id', '乙-id', '乙-id']);
    assert.equal(saved[0].stems.length, 2);
});
