import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { setHostRequestHeadersProvider } from '../../../shared/host-request-headers.js';
import { extractDialogue, mountAgent, mountPrompts } from '../studio/agent/index.js';
import { parseDialogue, readableLines } from '../studio/agent/dialogue.js';
import { buildMessages, presetText, readTavernPreset } from '../studio/agent/prompts.js';
import { clearRequests, fetchModels, newConnection, recentRequests } from '../studio/agent/runtime.js';

const settings = {
    apiPresets: [{ ...newConnection(), model: 'example-chat', baseUrl: 'https://mock.invalid', apiKey: 'private-fixture-agent-key' }],
    retries: 0,
};
const reply = content => Response.json({
    choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }],
});
const json = (...segments) => JSON.stringify({ segments });
const row = { speaker: '小雪', type: '话语', text: '出发！', language: 'zh' };

test('one model call, public text only, role aliases and engine-specific acting notes, exact UTF-16 anchors', async t => {
    const source = '<think>机密：出发！</think><script>隐私</script><details>状态栏</details>\n' +
        '🎧 雪儿心想：“出发！”<private>草稿</private>\n雪儿说：“出发！”\n那人说：“Hello there!”';
    const characters = [{ name: '小雪', aliases: ['雪儿'], provider: 'fish', locked: true, voiceId: 'private-id' },
        { name: '旅人', aliases: ['那人'], provider: 'gemini' }];
    const fetch = t.mock.method(globalThis, 'fetch', async () => {
        return reply(json(
            { id: 1, type: '心理', speaker: '雪儿' },
            { id: 2, type: '话语', speaker: '雪儿', actions: [{ before: '发！', cue: '[换气]' }], voiceId: 'invented', provider: 'doubao', emotion: '[happy]' },
            { id: 3, type: '话语', speaker: '那人', actions: [{ before: 'there!', cue: '<sigh>' }], language: 'en' },
        ));
    });
    const script = await extractDialogue({
        source, characters, settings, provider: 'doubao', skipRanges: [{ start: '<private>', end: '</private>' }],
    });
    assert.equal(fetch.mock.callCount(), 1);
    const [url, request] = fetch.mock.calls[0].arguments;
    assert.equal(url, 'https://mock.invalid/v1/chat/completions');
    const { messages, max_tokens: maxTokens } = JSON.parse(request.body);
    assert.equal(maxTokens, 20000);
    assert.doesNotMatch(messages[1].content, /private-id|隐私|机密|状态栏|草稿|private-fixture-agent-key/);
    assert.match(messages[0].content, /Fish Audio/);
    assert.match(messages[0].content, /Gemini/);
    assert.match(messages[0].content, /火山豆包/);
    assert.equal(JSON.parse(messages[1].content).passage.split('\n').length, 3);
    assert.equal(script.filter(r => r.thought).length, 1);
    const result = script.filter(r => !r.narration && !r.thought);
    assert.equal(result.length, 2);
    assert.deepEqual(result[0], {
        type: '话语', text: '出[换气]发！', provider: 'fish', speaker: '小雪', language: 'zh', emotion: 'happy', directionSource: 'agent',
        sourceLanguage: 'zh', spokenLanguage: 'zh', context: '', narration: false,
        start: source.lastIndexOf('出发！'), end: source.lastIndexOf('出发！') + 3,
    });
    assert.equal(result[1].provider, 'gemini');
    assert.equal(source.slice(result[1].start, result[1].end), 'Hello there!');
    assert.equal(result[1].text, 'Hello <sigh>there!');
});

test('hidden blocks never re-enter through matching or fallback, repeated quotes stay in reading order', async () => {
    const source = '<analysis>机密</analysis>“你好”[换气]“你好”<thinking>未闭合思考';
    const lines = readableLines(source);
    assert.equal(lines[0].text, '“你好”“你好”');
    const rows = parseDialogue(json({ text: '你好' }, { text: '你好' }), lines);
    assert.equal(rows[0].start, source.indexOf('你好'));
    assert.equal(rows[1].start, source.lastIndexOf('你好'));
    assert.throws(() => parseDialogue(json({ text: '机密' }), lines), /原文/);
    assert.throws(() => parseDialogue(json({ text: '你好', speaker: '某人#1' }), lines), /音色标识/);
    assert.throws(() => parseDialogue(json({ text: '[tts:speaker=无]你好' }), lines), /标记/);
    assert.deepEqual(await extractDialogue({ source: '<think>无正文' }), []);
    assert.deepEqual(await extractDialogue({ source: '<details><details>隐藏</details>内部内容</details>' }), []);
    assert.throws(() => parseDialogue('{oops}', lines), /JSON/);
    const narration = parseDialogue(json({ text: '你好', speaker: '旁白' }), lines, { includeNarration: true });
    assert.equal(narration[0].narration, true);
    assert.equal(narration[0].speaker, '');
});

test('tavern text presets retain only ordered enabled prompts and prefill, never host connection settings', () => {
    const preset = {
        apiKey: 'secret-fixture',
        prompt_order: [{ character_id: 100000, order: [
            { identifier: 'user', enabled: true }, { identifier: 'off', enabled: false },
            { identifier: 'history', enabled: true }, { identifier: 'first', enabled: true },
        ] }],
        prompts: [
            { identifier: 'first', content: '{{char}}的设定' }, { identifier: 'user', role: 'user', content: '涉及{{user}}' },
            { identifier: 'off', content: '不要发送' }, { identifier: 'history', marker: true, content: '聊天记录' },
        ],
        assistant_prefill: '开始',
    };
    const context = { name1: '玩家', name2: '朋友', chatCompletionSettings: preset,
        getPresetManager: () => ({ getCompletionPresetByName: name => name === '指定' && preset }) };
    const expected = { messages: [{ role: 'user', content: '涉及玩家' }, { role: 'system', content: '朋友的设定' }], prefill: '开始' };
    assert.deepEqual(presetText(preset, context), expected);
    assert.deepEqual(readTavernPreset({ tavern: 'current' }, context), expected);
    assert.deepEqual(readTavernPreset({ tavern: 'named', tavernName: '指定' }, context), expected);
    assert.throws(() => readTavernPreset({ tavern: 'named', tavernName: '已删除' }, context), /读取酒馆预设失败/);
    const built = buildMessages(readableLines('谢谢！'), { model: 'drama-3', includeNarration: true });
    assert.equal(JSON.parse(built.at(-1).content).passage, '谢谢！');
});

test('host and direct model listings use the same agent-core routes as Draw', async t => {
    const signal = new AbortController().signal;
    setHostRequestHeadersProvider(() => ({ 'X-CSRF-Token': 'fixture' }));
    t.after(() => setHostRequestHeadersProvider(null));
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, request) => {
        calls.push([url, request]);
        if (url.endsWith('/generate')) return reply(json(row));
        return Response.json({ data: [{ id: 'example-chat' }] });
    });
    const hosted = { apiPresets: [{ ...settings.apiPresets[0], provider: 'sillytavern-openai-compatible' }] };
    assert.deepEqual(await fetchModels(settings, signal), ['example-chat']);
    assert.deepEqual(await fetchModels(hosted, signal), ['example-chat']);
    assert.equal((await extractDialogue({ source: '出发！', settings: hosted }))[0].speaker, '小雪');
    assert.equal(calls[0][0], 'https://mock.invalid/v1/models');
    assert.equal(calls[0][1].headers.Authorization, 'Bearer private-fixture-agent-key');
    assert.equal(calls[1][0], '/api/backends/chat-completions/status');
    assert.equal(calls[1][1].method, 'POST');
    assert.equal(calls[1][1].headers['X-CSRF-Token'], 'fixture');
    assert.equal(calls[2][0], '/api/backends/chat-completions/generate');
    assert.equal(JSON.parse(calls[2][1].body).reverse_proxy, 'https://mock.invalid/v1');
});

// 没有主动开启重试时，异常响应不能再次发送整楼（重复计费）。
test('malformed Agent output does not resubmit by default', async t => {
    const fetch = t.mock.method(globalThis, 'fetch', async () => reply('invalid'));
    await assert.rejects(extractDialogue({ source: '出发！', settings: { apiPresets: settings.apiPresets } }));
    assert.equal(fetch.mock.callCount(), 1);
});

test('a malformed response retries once, 401 never retries, cancellation never publishes or resubmits', async t => {
    clearRequests();
    let count = 0;
    const controller = new AbortController();
    t.mock.method(globalThis, 'fetch', async () => {
        count++;
        if (count === 1) return reply('private-fixture-agent-key');
        if (count === 2) return reply(json(row));
        if (count === 3) return Response.json({ error: { message: 'private-fixture-agent-key' } }, { status: 401 });
        controller.abort();
        return reply(json(row));
    });
    const opts = { source: '出发！', settings: { ...settings, retries: 1 } };
    await extractDialogue(opts);
    assert.equal(recentRequests()[0].attempts.length, 2);
    await assert.rejects(extractDialogue(opts), /401/);
    assert.equal(count, 3);
    await assert.rejects(extractDialogue({ ...opts, signal: controller.signal }), { name: 'AbortError' });
    assert.equal(count, 4);
    assert.equal(recentRequests().length, 2);
    assert.doesNotMatch(JSON.stringify(recentRequests()), /private-fixture-agent-key/);
});

test('prompt editing, template copies, chips and diagnostics are interactive without any implicit request', async t => {
    clearRequests();
    const fetch = t.mock.method(globalThis, 'fetch', async () => reply(json(row)));
    const { document, Event } = parseHTML('<main></main>');
    const oldDocument = globalThis.document;
    globalThis.document = document;
    t.after(() => { globalThis.document = oldDocument; });
    const root = document.querySelector('main');
    let saved;
    const ctx = { settings, source: '出发！', save: next => { saved = next; }, notify() {} };
    const click = title => [...root.querySelectorAll('button')].find(b => b.textContent === title).click();
    const close = mountPrompts(root, ctx);
    click('复制');
    click('[happy]');
    click('保存');
    await Promise.resolve();
    assert.equal(saved.templateIndex, 1);
    assert.match(saved.templates[1].performance, /\[happy\]/);
    assert.doesNotMatch(saved.templates[0].performance, /\[happy\]/);
    const preview = [...root.querySelectorAll('summary')].find(el => el.textContent === '预览发送内容').parentElement;
    preview.open = true;
    preview.dispatchEvent(new Event('toggle'));
    assert.match(preview.textContent, /出发！/);
    assert.equal(fetch.mock.callCount(), 0);
    for (let i = 0; i < 11; i++) await extractDialogue({ settings, source: '出发！' });
    assert.equal(root.querySelector('.tts-agent-log').children.length, 10);
    assert.match(root.textContent, /台词与定位/);
    click('清空');
    assert.equal(recentRequests().length, 0);
    close();
    const closeAgent = mountAgent(root, { ...ctx, settings: saved });
    click('新建');
    click('保存');
    await Promise.resolve();
    assert.equal(saved.apiIndex, 1);
    assert.equal(saved.apiPresets[1].apiKey, '');
    assert.equal(saved.apiPresets[0].apiKey, settings.apiPresets[0].apiKey);
    assert.equal(saved.templates.length, 2);
    assert.equal(fetch.mock.callCount(), 11);
    closeAgent();
    assert.equal(root.children.length, 0);
});
