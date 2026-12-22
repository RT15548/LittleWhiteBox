import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMessages } from '../studio/agent/prompts.js';
import { parseDialogue, readableLines } from '../studio/agent/dialogue.js';
import { compile, makeRequest } from '../studio/engine.js';
import { autoFish, resolveFishModel } from '../studio/fish-cues.js';
import { splitParagraph } from '../studio/segments.js';

const options = { provider: 'fish', model: 's2-pro', characters: [{ name: '店员', provider: 'doubao' }] };
const fish = { provider: 'fish', voiceId: 'a'.repeat(32), language: 'zh' };
const dramatic = { fishModel: 'drama-3', fishReason: '失控哭泣' };
const line = { speaker: '小夏', text: '等等。', ...dramatic };
const parse = (rows, config = options) => parseDialogue(JSON.stringify({ segments: rows }),
    readableLines(rows.map(() => '“等等。”').join('\n')), config);

test('Agent nominates only strongly justified Fish dialogue, never other engines or narration', () => {
    const rows = parse([
        line, { ...line, narration: true }, { ...line, speaker: '店员' },
        { ...line, fishReason: '普通轻笑' }, { ...line, fishReason: null }, { ...line, fishModel: 'foreign' },
        { text: '等等。', provider: 'other', fishOverride: 'drama-3' },
    ], { ...options, includeNarration: true, fishAuto: true });
    assert.deepEqual(rows.map(row => row.fishModel), ['drama-3', 's3-pro-free', undefined, 's3-pro-free', 's3-pro-free', 's3-pro-free', 's3-pro-free']);
    assert.equal(rows[0].fishReason, '失控哭泣');
    assert.equal(rows[1].fishReason, undefined);
    assert.equal(rows[2].provider, 'doubao');
    assert.equal(rows.at(-1).fishOverride, undefined);
    assert.ok(splitParagraph({ ...rows[0], text: '等等。'.repeat(500) }).every(r => r.fishModel === 'drama-3'));
});

test('fixed, free and custom connections do not silently request a paid alternative', () => {
    for (const model of ['s2-pro', 's3-pro-free', 's2.1-pro-free', 's3-pro', 'my-local-adapter']) {
        assert.equal(autoFish(model), false);
        assert.equal(parse([line], { ...options, model })[0].fishModel, undefined);
        assert.doesNotMatch(buildMessages([], { ...options, model })[0].content, /fishReason/);
    }
    assert.equal(parse([line], { ...options, fishAuto: false })[0].fishModel, undefined);
    assert.equal(parse([line], { ...options, model: 's3-pro-free', fishAuto: true })[0].fishModel, 'drama-3');
    const mixed = { provider: 'gemini', model: 'example', fishModel: 's3-pro-free', fishAuto: true, characters: [{ name: '小夏', provider: 'fish' }] };
    assert.match(buildMessages([], mixed)[0].content, /fishReason/);
    assert.equal(parse([line], mixed)[0].fishModel, 'drama-3');
    assert.equal(parse([{ ...line, speaker: '小雪' }], mixed)[0].fishModel, undefined);
});

test('manual model takes precedence, including native scopes and real request identity', async () => {
    const row = { ...line, text: '<whisper>等等。</whisper>' };
    const config = { fish: { apiKey: 'fixture', model: 's2-pro' } };
    const first = await makeRequest(row, fish, config);
    assert.equal(first.model, 'drama-3');
    assert.equal(first.text, row.text);
    const second = await makeRequest({ ...row, fishOverride: 's2-pro' }, fish, config);
    assert.equal(second.model, 's2-pro');
    assert.equal(second.text, '等等。');
    assert.notEqual(first.requestKey, second.requestKey);
    assert.equal(first.requestKey, (await makeRequest({ ...row, fishOverride: '' }, fish, config)).requestKey);
    assert.equal(config.fish.model, 's2-pro');
    assert.equal(resolveFishModel({ fishOverride: 'untrusted' }, 's2-pro'), 's2-pro');
    assert.equal(compile(row, { provider: 'doubao', voiceId: 'female_1' }, config).text, '等等。');
});
