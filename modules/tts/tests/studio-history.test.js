import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveObjectURL } from 'node:buffer';
import { setTimeout as wait } from 'node:timers/promises';
import { parseHTML } from 'linkedom';
import 'fake-indexeddb/auto';
import { createTtsPlaybackOwnership } from '../tts-playback-ownership.js';
import { createTransport } from '../studio/transport.js';
import { createFloorHistory } from '../studio/floors.js';
import * as drafts from '../studio/drafts.js';
import { sourceKey } from '../studio/script.js';
import { compile } from '../studio/engine.js';
import * as recordings from '../studio/recordings/store.js';
import { adoptTake, exportReply } from '../studio/recordings/index.js';

class AudioFixture {
    plays = [];
    pause() {}
    removeAttribute() { this.src = ''; }
    async play() { this.plays.push(await resolveObjectURL(this.src).text()); }
}

async function until(test) {
    for (let i = 0; i < 100; i++) {
        if (test()) return;
        await wait(5);
    }
    assert.fail('the saved floor did not finish mounting');
}

// Real draft, recording and DOM paths. Only the remote engines and audio device
// are substituted, so a second lookup, synthesis or play is independently visible.
function setup(t) {
    const { document } = parseHTML('<html><body><div id="chat">' +
        '<div class="mes" mesid="2"><div class="mes_text">旧楼</div></div>' +
        '<div class="mes" mesid="4"><div class="mes_text">新楼</div></div></div></body></html>');
    const environment = {
        document, Audio: AudioFixture, matchMedia: () => ({ matches: false }),
        getComputedStyle: () => ({ getPropertyValue: () => '' }),
    };
    const restoreEnvironment = [];
    for (const [name, value] of Object.entries(environment)) {
        const original = Object.getOwnPropertyDescriptor(globalThis, name);
        Object.defineProperty(globalThis, name, { configurable: true, value });
        restoreEnvironment.push(() => {
            if (original) Object.defineProperty(globalThis, name, original);
            else delete globalThis[name];
        });
    }
    const chat = {
        2: { mes: '原文一句\n原文二句', swipe_id: 0, send_date: 'date' },
        4: { mes: '新一楼', swipe_id: 0, send_date: 'date2' },
    };
    const scope = { chatId: t.name, config: { showFloorButton: true, studio: { mode: 'agent', prefetch: false } } };
    const snapshot = messageId => chat[messageId] && ({ ...scope, messageId, message: chat[messageId] });
    const calls = { extract: 0, resolve: 0, synthesize: 0 };
    const exported = [], reviewed = [];
    const audio = new AudioFixture();
    const owner = createTtsPlaybackOwnership();
    let history;
    const transport = createTransport({
        ownership: owner, snapshot, audio, drafts,
        recordings: {
            ...recordings,
            readReply(...args) {
                if (scope.readFailure) throw new Error('无法读取历史录音');
                return recordings.readReply(...args);
            },
            exportAudio: list => exported.push(list.map(r => r.id)),
        },
        prepare({ message }, signal, retryLines, coverage) {
            calls.extract++;
            if (scope.extract) return scope.extract(retryLines, coverage, message.mes);
            return message.mes.split('\n').map((text, start) => ({ text, start, end: start + text.length }));
        },
        resolve() {
            calls.resolve++;
            return { provider: 'fish', voiceId: 'voice' };
        },
        request(row, voice) {
            return {
                ...compile(row, voice, { fish: { model: 's2-pro' } }),
                synthesize() {
                    calls.synthesize++;
                    if (scope.failing) throw new Error('offline');
                    return new Blob([row.text + '-' + calls.synthesize]);
                },
            };
        },
        render(state) {
            if (state.detached) history.sync(state.messageId, state);
            else history.remove(state.messageId);
        },
        notify() {},
    });
    history = createFloorHistory({ base: '', transport, snapshot, getConfig: () => scope.config }, state => reviewed.push(state));
    const entry = id => document.getElementById('xb-tts-floor-' + id)?.shadowRoot;
    t.after(() => {
        transport.dispose();
        history.clear();
        owner.dispose();
        for (const restore of restoreEnvironment) restore();
    });
    return { transport, chat, scope, audio, history, entry, calls, exported, reviewed };
}

test('older floor keeps its own controls, saved edits, adopted versions and immediately downloadable reply', async t => {
    const { transport, chat, audio, history, entry, calls, exported, reviewed } = setup(t);
    await transport.start(2);
    await audio.onended();
    await audio.onended();
    await transport.edit(0, { text: '改词' });
    await audio.onended();
    await transport.jump(1, { single: true, fresh: true });
    await audio.onended();
    const original = transport.state.takes.map(r => r.id);
    assert.equal(transport.state.takes[1].version, 2);
    await transport.start(4);
    assert.ok(entry(2).querySelector('.caption').textContent.includes('改词'));
    assert.equal(entry(4), undefined);
    const before = { ...calls }, plays = audio.plays.length;
    chat[2].mes = '原文一句\n[image:slot-draw-demo]\n原文二句';
    const existing = entry(2);
    history.refresh();
    assert.equal(entry(2), existing, 'loading more messages must not drop existing cards');
    history.clear();
    history.refresh();
    await until(() => entry(2));
    entry(2).querySelector('[aria-label="台词与下载"]').click();
    await until(() => reviewed.length === 1);
    assert.equal(reviewed[0].messageId, 2);
    assert.equal(entry(2), undefined);
    assert.ok(entry(4));
    assert.equal(audio.plays.length, plays, 'opening the script never starts playback');
    await transport.download('wav', true);
    assert.deepEqual(exported, [original]);
    await transport.start(2);
    await audio.onended();
    await audio.onended();
    assert.deepEqual(audio.plays.slice(-2), ['改词-3', '原文二句-4']);
    assert.deepEqual(calls, before, 'review and replay must not contact the agent or either voice service');
    transport.stop(true);
});

test('switching one Fish line back to its original model restores the same take across floors and reloads', async t => {
    const { transport, audio, calls } = setup(t);
    await transport.start(2);
    await audio.onended();
    await audio.onended();
    const original = transport.state.takes.map(r => r.id);
    await transport.edit(0, { fishOverride: 'drama-3' });
    await audio.onended();
    const dramaId = transport.state.takes[0].id;
    assert.notEqual(dramaId, original[0]);
    assert.equal(transport.state.takes[0].model, 'drama-3');
    assert.equal(transport.state.takes[1].id, original[1]);
    await transport.edit(0, { fishOverride: '' });
    await audio.onended();
    transport.stop(true);
    await transport.start(2, { review: true });
    assert.deepEqual(transport.state.takes.map(r => r.id), original);
    await transport.edit(0, { fishOverride: 'drama-3' });
    await audio.onended();
    transport.stop(true);
    await transport.start(2, { review: true });
    assert.equal(transport.state.takes[0].id, dramaId);
    assert.equal(transport.state.rows[0].fishOverride, 'drama-3');
    assert.equal(calls.synthesize, 3);
    assert.equal(calls.extract, 1);
});

test('pre-upgrade raw Draw key reconnects to old versions even after the slot is removed', async t => {
    const { transport, chat, history, entry, scope, audio, calls } = setup(t);
    const text = '已录台词';
    const raw = chat[2].mes = '[image:slot-draw-789]\n' + text;
    const id = drafts.draftKey(sourceKey({ ...scope, messageId: 2, message: chat[2] }, raw), scope.config);
    const rows = [{ text, start: raw.indexOf(text), end: raw.length }];
    const sourceId = drafts.replyKey(id, rows);
    await drafts.putDraft(id, rows);
    for (const version of [1, 2]) {
        await recordings.saveTake({ sourceId, index: 0, total: 1, text, requestKey: 'old', blob: new Blob(['take-' + version]) });
    }
    history.refresh();
    await until(() => entry(2));
    entry(2).querySelector('[aria-label="播放本楼"]').click();
    await until(() => audio.plays.length);
    assert.equal(transport.state.rows[0].start, 0);
    transport.stop(true);
    chat[2].mes = text;
    await transport.start(2);
    assert.deepEqual(audio.plays, ['take-2', 'take-2']);
    assert.equal(transport.state.sourceId, sourceId);
    assert.deepEqual(calls, { extract: 0, resolve: 0, synthesize: 0 });
    const [take] = transport.state.takes;
    await drafts.clearDrafts();
    assert.equal((await exportReply(take, scope.config.studio))[0].id, take.id);
});

test('a stale history click cannot read another chat, swipe, or edited message with the same floor number', async t => {
    const { transport, chat, history, entry, scope, calls } = setup(t);
    await transport.start(2);
    await transport.start(4);
    const old = entry(2).querySelector('[aria-label="播放本楼"]');
    const before = { ...calls };
    chat[2].swipe_id++;
    history.sync(2);
    assert.equal(entry(2), undefined);
    old.click();
    await wait(10);
    assert.equal(transport.state.messageId, 4);
    chat[2].swipe_id--;
    history.sync(2);
    await until(() => entry(2));
    chat[2].mes += '新的句子';
    history.sync(2);
    assert.equal(entry(2), undefined);
    scope.chatId = 'other';
    transport.invalidate();
    assert.equal(transport.state, null);
    old.click();
    await wait(10);
    assert.equal(transport.state, null);
    assert.deepEqual(calls, before);
});

test('failed edits with identical lyrics never substitute the previous voice or delivery on a later visit', async t => {
    const { transport, scope, calls } = setup(t);
    await transport.start(2);
    scope.failing = true;
    await transport.edit(0, { emotion: 'happy' });
    assert.equal(transport.state.status, 'error');
    transport.stop(true);
    const before = { ...calls };
    const restored = await transport.start(2, { review: true });
    assert.equal(restored.rows[0].emotion, 'happy');
    assert.equal(restored.takes[0], undefined);
    assert.deepEqual(calls, before);
    await assert.rejects(transport.download('single'), /未合成/);
    transport.stop(true);
});

// 历史录音读取失败时重试，必须先恢复原录音，不能发起新的合成（重复计费）。
test('a history read failure retries loading instead of paying for another voice', async t => {
    const { transport, scope, audio, calls } = setup(t);
    await transport.start(4);
    const original = transport.state.takes[0].id;
    const before = { ...calls };
    transport.stop(true);
    scope.readFailure = true;
    await transport.start(4, { prepareOnly: true });
    assert.equal(transport.state.status, 'error');
    scope.readFailure = false;
    await transport.start(4);
    assert.equal(transport.state.status, 'prepared');
    assert.equal(transport.state.takes[0].id, original);
    assert.equal(audio.plays.length, 1);
    assert.deepEqual(calls, before);
    transport.stop(true);
});

// 采用旧音色后，当前播放、重新打开和下载必须使用同一份录音（错播、重复计费）。
test('a library choice across voices survives reload and export', async t => {
    const { transport, scope, calls } = setup(t);
    await transport.start(4);
    const first = transport.state.takes[0];
    await transport.edit(0, { voice: { provider: 'gemini', voiceId: 'second' } });
    assert.notEqual(transport.state.takes[0].id, first.id);
    transport.select(await adoptTake(first));
    assert.equal(transport.state.takes[0].id, first.id);
    transport.stop(true);
    await transport.start(4);
    assert.equal(transport.state.takes[0].id, first.id);
    assert.equal((await exportReply(first, scope.config.studio))[0].id, first.id);
    assert.equal(calls.synthesize, 2);
    await transport.jump(0, { fresh: true, single: true });
    assert.equal(transport.state.takes[0].provider, first.provider);
    assert.equal(transport.state.takes[0].voiceId, first.voiceId);
    await transport.edit(0, { text: '另一句' });
    await assert.rejects(adoptTake(first));
    transport.stop(true);
});

// 先准备再插图，重开时必须复用台本；补句按旧的文字坐标取完整对白，不能改动聊天（错位、重复计费）。
test('repair after inserting an illustration uses the stored layout across a reload', async t => {
    const { transport, chat, scope, calls } = setup(t);
    const source = '天黑了。她说：「回家吧。」\r\n「好。」';
    const start = source.indexOf('回家吧。');
    const target = { start, end: start + '回家吧。'.length };
    chat[2].mes = source;
    const seen = [];
    scope.extract = (retry, coverage, mes) => {
        seen.push(mes);
        if (retry) return [{ ...target, text: mes.slice(retry.start, retry.end) }];
        return [{ ...target, text: '', invalid: '缺词' }];
    };
    await transport.start(2, { prepareOnly: true });
    transport.stop(true);
    const illustrated = source.replace('她说', '\n[image:slot-new]\n她说');
    chat[2].mes = illustrated;
    await transport.start(2, { review: true });
    assert.equal(calls.extract, 1);
    assert.equal(transport.state.sourceText, source);
    await transport.retryLine(0);
    assert.deepEqual(seen, [source, source]);
    assert.equal(transport.state.rows[0].text, '回家吧。');
    assert.equal(chat[2].mes, illustrated);
    assert.equal(calls.synthesize, 0);
});

// 台本清除后仍能换回同词旧音色并导出；已改词的版本不得覆盖新词（下载失败、错词）。
test('adoption without a draft respects the recorded lyrics and export order', async t => {
    const { transport, scope, calls } = setup(t);
    await transport.start(4);
    const fish = transport.state.takes[0];
    await transport.edit(0, { voice: { provider: 'gemini', voiceId: 'second' } });
    assert.notEqual(transport.state.takes[0].id, fish.id);
    await drafts.clearDrafts();
    transport.select(await adoptTake(fish));
    assert.equal((await exportReply(fish, scope.config.studio))[0].id, fish.id);
    assert.equal(calls.synthesize, 2);
    await transport.edit(0, { text: '另一句' });
    const changed = transport.state.takes[0];
    transport.stop(true);
    await drafts.clearDrafts();
    await assert.rejects(adoptTake(fish));
    assert.equal((await exportReply(changed, scope.config.studio))[0].id, changed.id);
});

// 一条失败台词修成两句时，已有录音原样保留，整楼导出仍按原文排序（错序、丢录音）。
test('repair expands a line without renumbering the recorded neighbours', async t => {
    const { transport, scope, audio, calls, exported } = setup(t);
    scope.config.studio.pacing = 'continuous';
    const line = (text, start) => ({ text, start, end: start + 1 });
    scope.extract = retry => retry ? [line('B', 1), line('C', 2)] :
        [line('A', 0), { text: '', invalid: 'missing', retryLine: 1, start: 1, end: 3 }, line('D', 3)];
    await transport.start(2);
    assert.equal(transport.state.status, 'error');
    await transport.jump(0, { single: true });
    await audio.onended();
    await transport.jump(1);
    assert.equal(calls.extract, 1);
    assert.equal(calls.synthesize, 1);
    await transport.jump(2, { single: true });
    await audio.onended();
    const [a, , d] = transport.state.takes;
    await transport.retryLine(1);
    await transport.jump(1);
    await audio.onended();
    await audio.onended();
    await transport.download('zip');
    const rows = await exportReply(a, scope.config.studio);
    assert.deepEqual(rows.map(r => r.text), ['A', 'B', 'C', 'D']);
    assert.deepEqual(rows.map(r => r.id), exported[0]);
    assert.equal(rows[3].id, d.id);
    assert.equal(calls.synthesize, 4);
    await drafts.clearDrafts();
    assert.deepEqual((await exportReply(a, scope.config.studio)).map(r => r.id), exported[0]);
    await recordings.deleteTakes([d.id]);
    assert.equal(transport.state.takes.at(-1), undefined);
    await assert.rejects(transport.download('zip'));
    await assert.rejects(exportReply(a, scope.config.studio));
    transport.stop(true);
});

// 完整台本在两种听法之间切换时，已有对白不能再次分析或合成（重复计费）。
test('a complete Agent draft reuses its dialogue when narration is toggled after reloading', async t => {
    const { transport, scope, chat, calls } = setup(t);
    chat[2].mes = '下雨了。“回家。”';
    scope.extract = (_, coverage) => {
        Object.assign(coverage, { narration: true, thought: true });
        return [{ text: '下雨了。', start: 0, end: 4, narration: true }, { text: '回家。', start: 5, end: 8 }];
    };
    await transport.start(2);
    const original = transport.state.takes[0];
    for (const narration of [true, false]) {
        transport.stop(true);
        scope.config.studio.includeNarration = narration;
        await transport.start(2, { prepareOnly: true });
        assert.deepEqual(transport.state.rows.map(r => r.text), narration ? ['下雨了。', '回家。'] : ['回家。']);
        assert.equal(transport.state.takes.at(-1).id, original.id);
        await transport.jump(narration ? 1 : 0, { single: true });
    }
    assert.equal(calls.extract, 1);
    assert.equal(calls.synthesize, 1);
});

// 开关旁白并编辑对白后，重载仍保留已录制的旁白和改词（丢数据、重复计费）。
test('adding narration and editing a filtered script retain the hidden takes', async t => {
    const { transport, scope, audio, calls, chat } = setup(t);
    const prefs = scope.config.studio;
    prefs.pacing = 'continuous';
    chat[2].mes = '下雨了。“回家。”';
    scope.extract = () => [
        ...(prefs.includeNarration ? [{ text: '下雨了。', start: 0, end: 4, narration: true }] : []),
        { text: '回家。', start: 5, end: 8 },
    ];
    await transport.start(2);
    await transport.edit(0, { text: '走吧。' });
    const original = transport.state.takes[0];
    prefs.includeNarration = true;
    await transport.start(2, { prepareOnly: true, supplement: true });
    assert.equal(transport.state.takes[1].id, original.id);
    await transport.start(2);
    await audio.onended();
    const narration = transport.state.takes[0];
    prefs.includeNarration = false;
    await transport.start(2, { review: true });
    assert.deepEqual(transport.state.rows.map(r => r.text), ['走吧。']);
    await transport.edit(0, { text: '回去吧。' });
    const edited = transport.state.takes[0];
    const effects = [{ id: 'rain', start: 0 }];
    await transport.setSounds(transport.state, 0, effects);
    transport.stop(true);
    prefs.includeNarration = true;
    await transport.start(2, { review: true });
    assert.deepEqual(transport.state.takes.map(take => take.id), [narration.id, edited.id]);
    assert.deepEqual(transport.state.rows[1].sounds, effects);
    assert.equal(calls.extract, 2);
    assert.equal(calls.synthesize, 4);
    assert.equal(chat[2].mes, '下雨了。“回家。”');
    transport.stop(true);
});

// 清理当前版本必须立即撤下播放器持有的音频，不能让下载绕过删除（隐私）。
test('cleanup removes the current audio and the last export order together', async t => {
    const { transport } = setup(t);
    await transport.start(4);
    const [take] = transport.state.takes;
    assert.ok(await recordings.readOrder(take.sourceId));
    await recordings.deleteTakes([take.id]);
    assert.equal(transport.state.takes[0], undefined);
    assert.equal(transport.state.status, 'idle');
    await assert.rejects(transport.download('single'));
    assert.equal(await recordings.readOrder(take.sourceId), undefined);
});
