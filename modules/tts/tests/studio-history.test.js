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
    for (const [name, value] of Object.entries(environment)) {
        const original = Object.getOwnPropertyDescriptor(globalThis, name);
        Object.defineProperty(globalThis, name, { configurable: true, value });
        t.after(() => {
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
        recordings: { ...recordings, exportAudio: list => exported.push(list.map(r => r.id)) },
        prepare({ message }) {
            calls.extract++;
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
        history.clear();
        owner.dispose();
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
