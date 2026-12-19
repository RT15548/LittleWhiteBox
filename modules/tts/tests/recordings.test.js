import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import 'fake-indexeddb/auto';
import { parseHTML } from 'linkedom';
import { unzipSync, strFromU8 } from '../../../libs/fflate.mjs';
import { saveTake, listTakes, selectTake, getActiveTake, pruneTakes, mountRecordings } from '../studio/recordings/index.js';
import { getRetention, deleteTakes, readReply, readTakes } from '../studio/recordings/store.js';
import { prepareAudio } from '../studio/recordings/export.js';

const record = (props = {}) => ({
    sourceId: 'chat-1', requestKey: 'fish:A', provider: 'fish', index: 0, total: 1,
    voiceId: 'fish-voice', speaker: '小白', model: 's2', text: '你好', label: '第一楼',
    blob: new Blob(['ID3a'], { type: 'audio/mpeg' }), ...props,
});

test('recordings serialize concurrent replacements and isolate selection by reply, segment and request', async () => {
    const rows = await Promise.all(Array.from({ length: 10 }, (_, i) => saveTake(record({ text: '版本' + i }))));
    const takes = await listTakes('chat-1', 0, 'fish:A');
    assert.deepEqual(takes.map(t => t.version), [3, 4, 5, 6, 7, 8, 9, 10]);
    assert.ok(takes.every(t => !('blob' in t)));
    assert.equal(takes.filter(t => t.active).length, 1);
    assert.equal(takes.at(-1).active, true);
    await assert.rejects(readTakes([rows[0].id]), /清理/);
    const chosen = await selectTake('chat-1', 0, 'fish:A', takes[0].id);
    assert.equal(await chosen.blob.text(), 'ID3a');
    const next = await saveTake(record({ requestKey: 'other', voiceId: 'other-voice' }));
    assert.equal((await getActiveTake('chat-1', 0)).id, next.id);
    assert.equal((await getActiveTake('chat-1', 0, 'fish:A')).id, chosen.id);
    assert.equal((await getActiveTake('chat-1', 0, 'fish:A')).chosen, false);
    assert.equal(await getActiveTake('chat-1', 1, 'fish:A'), null);
    assert.equal(await getActiveTake('chat-2', 0, 'fish:A'), null);
    await assert.rejects(selectTake('chat-1', 0, 'fish:A', next.id), /不属于/);
    await assert.rejects(selectTake('chat-2', 0, 'other', next.id), /不属于/);
    assert.equal((await readReply('chat-1'))[0].id, next.id);
    await deleteTakes([next.id]);
    assert.equal(await getActiveTake('chat-1', 0), null, 'do not promote a different voice silently');
    await selectTake('chat-1', 0, 'fish:A', chosen.id);
    await deleteTakes([chosen.id]);
    assert.equal((await getActiveTake('chat-1', 0)).version, 10);
    await assert.rejects(saveTake(record({ total: 0 })), /分段/);
    await assert.rejects(saveTake(record({ blob: new Blob() })), /为空/);
});

test('manual cleanup and opt-in retention keep audio and version metadata consistent', async () => {
    const first = await saveTake(record({ sourceId: 'trim' }));
    const second = await saveTake(record({ sourceId: 'trim' }));
    await assert.rejects(pruneTakes({ maxAgeDays: -1 }), /非负整数/);
    await pruneTakes({ maxBytes: second.blob.size }, { persist: true });
    assert.equal((await getRetention()).maxBytes, second.blob.size);
    assert.deepEqual((await listTakes('trim', 0, 'fish:A')).map(t => t.id), [second.id]);
    await assert.rejects(readTakes([first.id]), /清理/);
    await saveTake(record({ sourceId: 'new' }));
    assert.equal(await getActiveTake('trim', 0), null);
    await pruneTakes({}, { persist: true });
    assert.deepEqual(await getRetention(), { maxAgeDays: 0, maxBytes: 0 });
});

test('a complete reply is mandatory for both timeline formats including the last segment', async () => {
    const a = record({ total: 2 });
    for (const format of ['zip', 'wav']) {
        await assert.rejects(prepareAudio([a], { format }), /第 2 段/);
        await assert.rejects(prepareAudio([a, a], { format }), /重复/);
        await assert.rejects(prepareAudio([a, record({ sourceId: 'another', total: 2, index: 1 })], { format }), /同一版回复/);
        await assert.rejects(prepareAudio([a, record({ total: 3, index: 1 })], { format }), /同一版回复/);
    }
    const [audio, lrc] = await prepareAudio([a], { format: 'single', lyrics: true, filename: '../声音:测试.mp3' });
    assert.equal(audio.name, '_声音_测试.mp3');
    assert.equal(audio.blob, a.blob);
    assert.equal(lrc.name, '_声音_测试.lrc');
    assert.equal(await lrc.blob.text(), '[00:00.00]你好\n');
});

function decoder(t, decode) {
    const previous = globalThis.OfflineAudioContext;
    globalThis.OfflineAudioContext = class {
        constructor(_channels, _length, rate) { this.rate = rate; }
        decodeAudioData(bytes) { return decode(new Uint8Array(bytes), this.rate); }
    };
    t.after(() => {
        if (previous) globalThis.OfflineAudioContext = previous;
        else delete globalThis.OfflineAudioContext;
    });
}

test('mixed ZIP keeps original codecs, WAV preserves stereo, and both use the same decoded timeline', async t => {
    // Model Web Audio after its resampler. The two sources have different
    // channel counts and a duration which cannot be inferred from text size.
    decoder(t, (bytes, rate) => {
        const mono = bytes[0] === 73;
        const length = mono ? 1.25 * rate : 0.5 * rate;
        return {
            sampleRate: rate, numberOfChannels: mono ? 1 : 2, length,
            getChannelData: n => new Float32Array(length).fill(mono ? -1 : n ? 1 : 0),
        };
    });
    const mix = [
        record({ index: 1, total: 2, text: '再见\n朋友', blob: new Blob(['RIFF0000WAVE'], { type: 'audio/mpeg' }) }),
        record({ index: 0, total: 2 }),
    ];
    const [wav, lrc] = await prepareAudio(mix, { format: 'wav', lyrics: true, filename: '对白' });
    const pcm = new DataView(await wav.blob.arrayBuffer());
    assert.equal(pcm.getUint16(22, true), 2);
    assert.equal(pcm.getUint32(24, true), 48000);
    assert.equal(pcm.getUint32(40, true), 48000 * 1.75 * 4);
    assert.equal(pcm.byteLength, 44 + pcm.getUint32(40, true));
    assert.equal(pcm.getInt16(44, true), -32768);
    assert.equal(pcm.getInt16(46, true), -32768);
    assert.equal(pcm.getInt16(44 + 48000 * 1.25 * 4, true), 0);
    assert.equal(pcm.getInt16(46 + 48000 * 1.25 * 4, true), 32767);
    assert.equal(await lrc.blob.text(), '[00:00.00]你好\n[00:01.25]再见 朋友\n');
    const [zip] = await prepareAudio(mix, { format: 'zip', lyrics: true, filename: '对白' });
    const files = unzipSync(new Uint8Array(await zip.blob.arrayBuffer()));
    assert.equal(strFromU8(files['001.mp3']), 'ID3a');
    assert.equal(strFromU8(files['002.wav']), 'RIFF0000WAVE');
    assert.equal(strFromU8(files['对白.lrc']), await lrc.blob.text());
});

test('export can be aborted, never invents lyric timing, and supports explicit unrelated batch tracks', async t => {
    decoder(t, () => { throw new Error('unreadable'); });
    const rows = [record({ total: 2 }), record({ index: 1, total: 2 })];
    await assert.rejects(prepareAudio(rows, { format: 'zip', lyrics: true }), /解码失败/);
    const controller = new AbortController();
    await assert.rejects(prepareAudio(rows, { format: 'zip', signal: controller.signal, onProgress: () => controller.abort() }),
        { name: 'AbortError' });
    const [zip] = await prepareAudio([rows[1], record({ sourceId: 'other' })], { format: 'zip', batch: true, lyrics: true });
    const files = unzipSync(new Uint8Array(await zip.blob.arrayBuffer()));
    assert.deepEqual(Object.keys(files), ['001-小白.mp3', '001-小白.lrc', '002-小白.mp3', '002-小白.lrc']);
});

async function until(check) {
    for (let attempt = 0; attempt < 100; attempt++) {
        if (check()) return;
        await pause(10);
    }
    assert.fail('recordings UI did not reach expected state');
}

test('library loads pages, filters names safely, adopts a take and exposes seekable preview', async t => {
    const { document } = parseHTML('<html><body><main></main></body></html>');
    const root = document.querySelector('main');
    const imported = [];
    for (let i = 0; i < 16; i++) {
        imported.push(await saveTake(record({ sourceId: 'ui-' + i, text: '行号 ' + i, speaker: '示例 A' })));
    }
    const needle = await saveTake(record({ sourceId: 'ui-15', text: '<b>特殊台词</b>' }));
    const audio = Object.assign(new EventTarget(), { currentTime: 0, duration: 10, paused: false });
    const selected = [];
    let stopped = 0;
    const close = mountRecordings(root, {
        preview: async () => audio, stop: () => { stopped++; }, onSelect: row => selected.push(row.id),
    });
    t.after(close);
    const rows = () => [...root.querySelectorAll('.rec-item')];
    await until(() => rows().length === 15);
    assert.equal(root.querySelector('b'), null);
    root.querySelector('[title="下一页"]').click();
    await until(() => rows().length < 15);
    const field = root.querySelector('input[type="search"]');
    field.value = '特殊';
    field.oninput();
    await until(() => rows().length === 1);
    assert.equal(Number(rows()[0].dataset.id), needle.id);
    rows()[0].querySelector('[title="试听"]').click();
    await until(() => !root.querySelector('.rec-player').hidden);
    const progress = root.querySelector('input[type="range"]');
    progress.value = '3';
    progress.oninput();
    assert.equal(audio.currentTime, 3);
    root.querySelector('[title="停止试听"]').click();
    await until(() => stopped === 1);
    rows()[0].querySelector('.rec-actions button:nth-child(2)').click();
    await until(() => rows().length === 2 && !!root.querySelector('.rec-reply strong'));
    rows()[1].querySelector('.rec-actions button').click();
    await until(() => selected.length > 0);
    assert.equal(selected[0], imported.at(-1).id);
    assert.equal((await getActiveTake('ui-15', 0)).id, selected[0]);
    const checkbox = rows()[0].querySelector('input');
    checkbox.checked = true;
    checkbox.onchange();
    assert.equal(root.querySelector('.rec-batch button').textContent, '打包所选 (1)');
    rows()[0].querySelector('[title="删除此段"]').click();
    await until(() => !!root.querySelector('.rec-confirm .rec-danger'));
    assert.equal((await readTakes([needle.id]))[0].id, needle.id);
    root.querySelector('.rec-confirm .rec-danger').click();
    await until(() => rows().length === 1);
    await assert.rejects(readTakes([needle.id]), /清理/);
});
