import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, makeRequest, selectedEngine, models } from '../studio/engine.js';
import { sourceKey, lyric, parseScript } from '../studio/script.js';
import { splitParagraph } from '../studio/segments.js';
import { draftKey } from '../studio/drafts.js';
import { parseDialogue, readableLines } from '../studio/agent/dialogue.js';

test('routes and model-native controls survive a mixed floor', () => {
    const rows = parseScript('<vic>[tts:speaker=晓晓;emotion=开心;context=愉悦]早安。</vic>' +
        '<vic>(tts:id=芙宁娜_1th)[excited]早[换气]上好。[break]</vic>' +
        '<vic>[tts:provider=gemini;id=Kore;context=轻柔]你好<sigh>[低语]。</vic>');
    const cfg = { fish: { model: 'drama-3' }, studio: { provider: 'fish' } };
    assert.equal(selectedEngine(cfg, 'gemini'), 'fish');
    assert.deepEqual(rows.map(r => r.provider), ['doubao', 'fish', 'gemini']);
    assert.equal(rows[1].ref, '芙宁娜#1');
    const trial = compile(rows[0], { provider: 'doubao', voiceId: 'female_1' }, cfg);
    assert.deepEqual(trial.options, { speaker: 'female_1', emotion: 'happy' });
    const paid = compile(rows[0], { provider: 'doubao', voiceId: 'custom', resourceId: 'seed-tts-2.0' }, cfg);
    assert.deepEqual(paid.options.contextTexts, ['愉悦']);
    const fish = compile(rows[1], { provider: 'fish', voiceId: 'fixture' }, cfg);
    assert.equal(fish.text, '[excited]早[换气]上好。[break]');
    assert.equal(lyric(fish.text), '早上好。');
    assert.equal(fish.model, 'drama-3');
    for (const id of ['s2-pro', 's2.1-pro', 'drama-3', 's3-pro']) assert.ok(models.fish.includes(id));
    const gemini = compile(rows[2], { provider: 'gemini', voiceId: 'Kore' }, cfg);
    assert.equal(gemini.text, '你好<sigh>。');
    assert.deepEqual(gemini.options.contextTexts, ['轻柔', '低语']);
});

test('credentials are hashed in recording identities, library-only changes do not invalidate audio', async () => {
    const voice = { provider: 'fish', voiceId: 'a'.repeat(32) };
    const key = async settings => (await makeRequest({ text: '你好。' }, voice, { fish: settings })).requestKey;
    const secret = 'fake-credential';
    const current = await key({ apiKey: secret });
    assert.equal(current.includes(secret), false);
    assert.equal(current, await key({ apiKey: secret, favorites: [{ value: voice.voiceId }] }));
    assert.notEqual(current, await key({ apiKey: 'other' }));
    assert.notEqual(current, await key({ apiKey: secret, speed: 1.2 }));
    assert.notEqual(current, await key({ apiKey: secret, model: 'drama-3' }));
});

test('changing templates or swipe invalidates the draft, unrelated UI changes preserve edits', () => {
    const message = { mes: '台词', swipe_id: 0 };
    const key = sourceKey({ chatId: 'a', messageId: 1, message });
    assert.notEqual(key, sourceKey({ chatId: 'b', messageId: 1, message }));
    assert.notEqual(key, sourceKey({ chatId: 'a', messageId: 1, message: { ...message, swipe_id: 2 } }));
    const studio = { mode: 'agent', agent: { templates: [{ name: '默认', role: '导演' }] } };
    const id = draftKey(key, { studio });
    assert.equal(id, draftKey(key, { studio: { ...studio, rate: 1.5 }, readRangesEnabled: true }));
    studio.agent.templates[0].role = '配音';
    assert.notEqual(id, draftKey(key, { studio }));
});

test('long paragraphs split without cutting an acting cue, emoji or role binding', () => {
    const text = '🎧'.repeat(399) + '[换气]台词。' + '👩‍🚀星星。'.repeat(160);
    const rows = splitParagraph({ text, speaker: '角色', start: 20, end: 20 + text.length });
    assert.ok(rows.length > 2);
    assert.equal(rows.map(r => r.text).join(''), text);
    for (const row of rows) {
        assert.equal(row.speaker, '角色');
        assert.equal(text.slice(row.start - 20, row.end - 20), row.text);
        assert.ok(row.text.length <= 800);
        assert.equal(row.text.isWellFormed(), true);
        assert.doesNotMatch(row.text, /\[[^\]]*$|^\u200d|\u200d$/);
    }
});

test('Agent cannot select engines, ranks or ids on its own', () => {
    const lines = readableLines('芙宁娜：“你好。”');
    const reply = speaker => JSON.stringify({ segments: [{ text: '你好。', speaker, line: 1, provider: 'gemini' }] });
    for (const name of ['芙宁娜#1', '芙宁娜_1th', 'b'.repeat(32)]) assert.throws(() => parseDialogue(reply(name), lines));
    assert.equal(parseDialogue(reply('芙宁娜'), lines)[0].provider, undefined);
});
