import test from 'node:test';
import assert from 'node:assert/strict';
import { insertScenePlacements } from '../../draw/shared/scene-placement.js';
import { hashSceneSource } from '../../draw/shared/scene-source.js';
import { digest, draftSource, speechBreaks, lyric, parseScript, sourceKey, speechSource } from '../studio/script.js';
import { parseDialogue, readableLines } from '../studio/agent/dialogue.js';
import { buildMessages, inlineGuide, CUES } from '../studio/agent/prompts.js';
import { compile } from '../studio/engine.js';
import { playbackBlob, prepareAudio } from '../studio/recordings/export.js';

test('Draw block insertion, replacement, removal and inline markers leave speech, offsets and identity stable', () => {
    const source = '🌙夜里。\n小夏：“快[inhale]跑。”\n林岚：“等等我。”';
    const key = mes => sourceKey({ chatId: 'chat', messageId: 9, message: { mes, send_date: 1 } });
    assert.equal(key('你好'), digest(['chat', undefined, undefined, 9, 0, 1, '你好']));
    const tag = '[image:slot-draw-56e_a]';
    const slots = [0, source.indexOf('\n'), source.lastIndexOf('\n') + 1, source.length].map(offset =>
        ({ content: tag, placement: { mode: 'source', offset, sourceHash: hashSceneSource(source) } }));
    const inserted = insertScenePlacements(source, slots, { block: true });
    const local = { studio: { mode: 'local' } };
    for (const text of [inserted, inserted.replaceAll(tag, '[IMAGE:slot-draw-X7]'), source.replace('等等', '等' + tag + '等')]) {
        assert.equal(speechSource(text), source);
        assert.equal(key(text), key(source));
        assert.deepEqual(parseScript(text, local), parseScript(source, local));
        assert.deepEqual(readableLines(text), readableLines(source));
    }
    assert.notEqual(key(inserted.replace('跑', '走')), key(source));
    const paragraph = '小夏：“走吧！”林岚：“好。”';
    const illustrated = insertScenePlacements(paragraph, [{ content: tag, placement: {
        mode: 'source', offset: paragraph.indexOf('林'), sourceHash: hashSceneSource(paragraph),
    } }], { block: true });
    assert.equal(key(illustrated), key(paragraph));
    assert.notEqual(key(illustrated.replace('林岚', '小夏')), key(paragraph));
    // 插图引入的换行和原来就有的换行必须区分，双向复用台本都不能错位（读错句）。
    assert.equal(draftSource(illustrated, speechBreaks(paragraph)), paragraph);
    const laidOut = speechSource(illustrated);
    assert.equal(draftSource(paragraph, speechBreaks(laidOut)), laidOut);
    assert.equal(lyric('[第一章]' + tag + '[shaky breath]出发。'), '[第一章]出发。');
});

test('Fish action palette, scope and stage cues all anchor to exact spoken text', () => {
    const lines = readableLines('小夏：“我没事，真的。”');
    for (const tag of [...CUES.fish, 'forcing a smile, voice breaking', 'deep throaty moaning, low chest voice, loud, voiced, vocal fry']) {
        const text = '我没事，[' + tag + ']<whisper>真的。</whisper>';
        const [row] = parseDialogue(JSON.stringify([{ text, line: 1, speaker: '小夏' }]), lines);
        assert.equal(lyric(row.text), '我没事，真的。');
        assert.equal(lines[0].text.slice(row.start, row.end), '我没事，真的。');
    }
    assert.throws(() => parseDialogue(JSON.stringify([{ text: '我没事，[shaky breath]假的。' }]), lines), /无法对应/);
    assert.equal(lyric('[1][第一章][happy](url)'), '[1][第一章][happy](url)');
});

test('model scope follows the Fish role in a different default engine and survives model changes', () => {
    const mixed = buildMessages([], { provider: 'doubao', characters: [{ name: '小夏', provider: 'fish' }], fishModel: 'drama-3' });
    assert.equal(JSON.parse(mixed.at(-1).content).characters[0].provider, 'fish');
    assert.match(inlineGuide('fish', 's2-pro'), /\[break\]/);
    const line = { text: '我没事，[inhale]<whisper>真的。</whisper>', emotion: 'sad' };
    const forModel = model => compile(line, { provider: 'fish', voiceId: 'x' }, { fish: { model } });
    assert.equal(forModel('drama-3').text, line.text);
    assert.equal(forModel('s2-pro').text, '我没事，[inhale]真的。');
    assert.equal(forModel('s1').text, '(sad)我没事，真的。');
    assert.equal(forModel('s1').options.emotion, '');
    assert.equal(compile(line, { provider: 'doubao', voiceId: 'female_1' }, {}).text, '我没事，真的。');
});

test('normalized playback equals the merged WAV, while original segments and the off switch remain untouched', async t => {
    const original = globalThis.OfflineAudioContext;
    t.after(() => { if (original) globalThis.OfflineAudioContext = original; else delete globalThis.OfflineAudioContext; });
    const samples = Float32Array.from({ length: 24000 }, (_, i) => 0.04 * Math.sin(i * Math.PI / 24));
    const blob = new Blob(['ID3audio'], { type: 'audio/mpeg' });
    const records = [{ blob, index: 0, total: 1, sourceId: 'a' }];
    globalThis.OfflineAudioContext = class {
        async decodeAudioData() {
            return { sampleRate: 48000, numberOfChannels: 1, length: samples.length, getChannelData: () => samples };
        }
    };
    const wav = async normalize => (await prepareAudio(records, { format: 'wav', normalize }))[0].blob.arrayBuffer();
    const audio = await playbackBlob(blob);
    const normalized = await wav(true);
    assert.deepEqual(await audio.arrayBuffer(), normalized);
    assert.notEqual(new Int16Array(normalized, 44)[12], new Int16Array(await wav(false), 44)[12]);
    assert.equal((await prepareAudio(records, { format: 'single', normalize: true }))[0].blob, blob);
    assert.equal(await blob.text(), 'ID3audio');
    await assert.rejects(playbackBlob(blob, AbortSignal.abort()), { name: 'AbortError' });
    globalThis.OfflineAudioContext = class {};
    assert.equal(await playbackBlob(blob), blob);
});
