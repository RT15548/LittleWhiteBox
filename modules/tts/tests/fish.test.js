import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { setImmediate as tick } from 'node:timers/promises';
import test from 'node:test';
import 'fake-indexeddb/auto';
import { getTtsProvider, migrateTtsSelection } from '../providers/registry.js';
import { readTtsConfig, mergeTtsConfig, settingsView } from '../tts-config.js';
import { createDirectorySearch } from '../providers/fish/catalog.js';
import { searchVoices } from '../providers/fish/api.js';
import { splitFishText } from '../providers/fish/message-segments.js';
import { favoritePatch, removeFavoritePatch } from '../providers/fish/config.js';
import { getCacheEntry, setCacheEntry, updateCacheEntry } from '../tts-cache.js';

const provider = getTtsProvider('fish');
const fish = await provider.load();
const defaultSpeaker = { value: 'fish-first', name: '第一个声音' };
const config = () => readTtsConfig({ fish: { apiKey: 'fixture', favorites: [defaultSpeaker], defaultVoice: defaultSpeaker.value },
    volc: { seed3ApiKey: 'other fixture', mySpeakers: [{ value: 'female_1', name: '晓晓' }], defaultSpeaker: 'female_1' } }, fish).config;

// Node has no browser decoder. The real decoder is exercised in browser acceptance.
function mockDecoder(t, decode = async () => {}) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'OfflineAudioContext');
    globalThis.OfflineAudioContext = class { decodeAudioData(bytes) { return decode(bytes); } };
    t.after(() => {
        if (descriptor) Object.defineProperty(globalThis, 'OfflineAudioContext', descriptor);
        else delete globalThis.OfflineAudioContext;
    });
}

// Must retain each provider's saved voices and the selected model after reload (data loss / wrong voice).
test('Fish favorites are separate from discovery and from Doubao settings', () => {
    const starting = config();
    assert.deepEqual(favoritePatch(starting.fish, { ...defaultSpeaker, name: '另一名字' }), {});
    const added = { value: 'fish-next', name: '第二个声音' };
    const saved = mergeTtsConfig(starting, { fish: { ...favoritePatch(starting.fish, added), model: 's3-pro' } }, 'fish');
    const reloaded = readTtsConfig(JSON.parse(JSON.stringify(saved)), fish).config;
    assert.deepEqual(reloaded.volc, starting.volc);
    assert.equal(reloaded.fish.model, 's3-pro');
    assert.equal(fish.playbackPreferences(reloaded).defaultSpeaker, defaultSpeaker.value);
    const { voices } = provider.publicVoices(reloaded);
    assert.deepEqual(voices.map(voice => voice.id), [defaultSpeaker.value, added.value]);
    assert.equal(JSON.stringify(voices).includes(starting.fish.apiKey), false);
    assert.equal(Object.hasOwn(settingsView(reloaded, 'fish'), 'volc'), false);
    assert.deepEqual(removeFavoritePatch(reloaded.fish, defaultSpeaker.value), { favorites: [added], defaultVoice: '' });
    const host = { ttsProvider: 'fish', prevModuleStatesV2: { ttsProvider: 'fish' } };
    assert.equal(migrateTtsSelection(host), false);
});

// Directory calls must send the requested filters and no synthesis credentials (leak / wrong candidate).
test('Fish search queries only the public directory with the selected filters', async t => {
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        const parsed = new URL(url);
        assert.equal(parsed.origin + parsed.pathname, 'https://api.fish.audio/model');
        assert.deepEqual(Object.fromEntries(parsed.searchParams), {
            page_size: '50', page_number: '1', sort_by: 'created_at', title: '温柔', language: 'ja', tag: 'female',
        });
        assert.equal(init.credentials, 'omit');
        assert.equal(init.cache, 'no-store');
        assert.equal(new Headers(init.headers).has('authorization'), false);
        assert.equal(url.includes('fixture'), false);
        return Response.json({ items: [{ _id: 'id', title: '音色', tags: ['female'] }] });
    });
    assert.deepEqual(await searchVoices({ query: ' 温柔 ', language: 'ja', gender: 'female', sort: 'created_at' }), [
        { value: 'id', name: '音色', tags: ['female'] },
    ]);
});

// A late response or a closed directory must not replace the current candidate list.
test('only the current Fish search may publish results', async () => {
    const updates = [];
    const requests = [];
    const directory = createDirectorySearch((...update) => updates.push(update), (_filters, signal) =>
        new Promise(resolve => requests.push({ resolve, signal })));
    const old = directory.run({ query: 'old' });
    const fresh = directory.run({ query: 'new' });
    assert.equal(requests[0].signal.aborted, true);
    requests[1].resolve(['new']);
    await fresh;
    requests[0].resolve(['old']);
    await old;
    const closed = directory.run({ query: 'closed' });
    directory.cancel();
    requests[2].resolve(['closed']);
    await closed;
    assert.deepEqual(updates.filter(([type]) => type === 'results'), [['results', ['new']]]);
});

function makeCache() {
    const entries = new Map();
    return {
        entries,
        tryLoadLocalCache: async params => {
            const key = fish.buildCacheKey(params);
            return entries.has(key) ? { entry: entries.get(key) } : null;
        },
        storeLocalCache: (key, blob, meta) => entries.set(key, { blob, meta }),
    };
}

// Headers for the mocked decoder; browser acceptance uses real MP3 frames.
const mp3 = (payload = '') => Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0]), Buffer.from(payload)]);
const waveHeader = Buffer.from('RIFF0000WAVE');

// The model, voice, format and account must match the actual synthesized audio (wrong sound / repeat charge).
test('Fish preview and public synthesis use the exact request without changing the reading voice', async t => {
    mockDecoder(t);
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        assert.equal(url, 'https://api.fish.audio/v1/tts');
        calls.push([init.headers.Authorization, init.headers.model, JSON.parse(init.body)]);
        return new Response(calls.at(-1)[2].format === 'wav' ? waveHeader : mp3(), {
            headers: { 'Content-Type': 'application/octet-stream' },
        });
    });
    const cfg = config();
    const cache = makeCache();
    await fish.synthesize('同一句', { speaker: 'candidate' }, cfg, cache, 'preview');
    await fish.synthesize('同一句', {}, cfg, cache);
    await fish.synthesize('同一句', {}, cfg, cache);
    const wave = await fish.synthesize('同一句', { model: 's3-pro', format: 'wav', language: 'ja', speed: 1.25 }, cfg, cache);
    assert.equal(wave.type, 'audio/wav');
    await fish.synthesize('同一句', {}, { ...cfg, fish: { ...cfg.fish, apiKey: 'another key' } }, cache);
    assert.deepEqual(calls, [
        ['Bearer fixture', 's3-pro-free', { text: '同一句', format: 'mp3', reference_id: 'candidate' }],
        ['Bearer fixture', 's3-pro-free', { text: '同一句', format: 'mp3', reference_id: defaultSpeaker.value }],
        ['Bearer fixture', 's3-pro', { text: '同一句', format: 'wav', reference_id: defaultSpeaker.value, prosody: { speed: 1.25 }, language: 'ja' }],
        ['Bearer another key', 's3-pro-free', { text: '同一句', format: 'mp3', reference_id: defaultSpeaker.value }],
    ]);
    assert.equal([...cache.entries.keys()].some(key => key.includes('fixture')), false);
    assert.equal(cfg.fish.defaultVoice, defaultSpeaker.value);
    await assert.rejects(fish.synthesize('同一句', { resourceId: 'doubao' }, cfg, cache), { code: 'unsupported_field' });
    await assert.rejects(fish.synthesize('同一句', {}, { ...cfg, fish: { ...cfg.fish, apiKey: '' } }, cache), { code: 'not_configured' });
    assert.equal(calls.length, 4);
});

// A third-party server must not replay another server's audio or change the original official cache.
test('Fish reuses each canonical API address separately, including nested third-party paths', async t => {
    mockDecoder(t);
    const fetch = t.mock.method(globalThis, 'fetch', async url => new Response(mp3(url), { headers: { 'Content-Type': 'audio/mpeg' } }));
    const cfg = config();
    const cache = makeCache();
    const withAddress = baseUrl => ({ ...cfg, fish: { ...cfg.fish, baseUrl } });
    for (const [baseUrl, endpoint] of [
        ['', 'https://api.fish.audio/v1/tts'],
        ['https://api.fish.audio/', 'https://api.fish.audio/v1/tts'],
        ['https://third.example/fish/', 'https://third.example/fish/v1/tts'],
        ['https://third.example/fish', 'https://third.example/fish/v1/tts'],
        ['https://third.example/other', 'https://third.example/other/v1/tts'],
    ]) {
        assert.equal(await (await fish.synthesize('同一句', {}, withAddress(baseUrl), cache)).slice(4).text(), endpoint);
    }
    assert.equal(fetch.mock.callCount(), 3);
});

test('Fish sends a custom model to its third-party service but blocks unknown IDs on the billed official API', async t => {
    mockDecoder(t);
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(mp3(), { headers: { 'Content-Type': 'audio/mpeg' } }));
    const cfg = config();
    const cache = makeCache();
    const model = 'private-voice-engine';
    await assert.rejects(fish.synthesize('文本', { model }, cfg, cache), { code: 'invalid_request' });
    assert.equal(fetch.mock.callCount(), 0);
    await fish.synthesize('文本', {}, { ...cfg, fish: { ...cfg.fish, baseUrl: 'https://third.example/fish', model } }, cache);
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(fetch.mock.calls[0].arguments[1].headers.model, model);
});

async function prepareFloor(t, segments, { supported = true, cache = makeCache(), retry } = {}) {
    const original = globalThis.MediaSource;
    globalThis.MediaSource = { isTypeSupported: format => supported && format === 'audio/mpeg' };
    t.after(() => {
        if (original) globalThis.MediaSource = original;
        else delete globalThis.MediaSource;
    });
    const controller = new AbortController();
    const player = { queue: [], enqueue(item) { this.queue.push(item); } };
    const cfg = config();
    const { playable } = fish.prepareSegments(segments, cfg);
    const states = [];
    await fish.enqueueMessage({
        segments: playable, messageId: 1, batchId: 1, config: cfg, cache, signal: controller.signal, retry,
        player, updateState: state => states.push(state), updateQueueState: () => {},
    });
    return { player, controller, states };
}

// Short messages must start before EOF and reuse their recording (delay / duplicate billing).
test('Fish streams a short floor before EOF then reuses the complete audio', async t => {
    mockDecoder(t);
    const text = '第一句。';
    const cache = makeCache();
    const calls = [];
    let server;
    const fetch = t.mock.method(globalThis, 'fetch', async (_url, init) => {
        calls.push(JSON.parse(init.body));
        return new Response(new ReadableStream({ start(controller) { server = controller; controller.enqueue(mp3('first')); } }), {
            headers: { 'Content-Type': 'audio/mpeg' },
        });
    });
    const { player } = await prepareFloor(t, [{ text }], { cache });
    const first = player.queue.shift().streamFactory();
    assert.equal(fetch.mock.callCount(), 0);
    let received;
    const receipt = new Promise(resolve => { received = resolve; });
    const played = [];
    let ended = false;
    const pending = first.start(chunk => { played.push(...chunk); received(); }, () => { ended = true; });
    await receipt;
    assert.deepEqual(Buffer.from(played), mp3('first'));
    assert.equal(ended, false);
    assert.equal(cache.entries.size, 0);
    assert.deepEqual(calls, [{ text, format: 'mp3', reference_id: defaultSpeaker.value }]);
    server.enqueue(Buffer.from('last'));
    server.close();
    await pending;
    assert.equal(ended, true);
    assert.equal(cache.entries.size, 1);
    const replay = await fish.synthesize(text, {}, config(), cache);
    assert.deepEqual(Buffer.from(await replay.arrayBuffer()), mp3('firstlast'));
    assert.equal(fetch.mock.callCount(), 1);
});

// Audio-shaped HTTP responses are not recordings until the payload can be decoded.
test('Fish rejects undecodable, mislabeled and wrong-format audio before it can be cached', async t => {
    mockDecoder(t, async bytes => {
        if (Buffer.from(bytes).subarray(4).toString() === 'invalid') throw new DOMException('decode failed', 'EncodingError');
    });
    const cache = makeCache();
    const replies = [
        [mp3('invalid'), 'audio/mpeg'], [waveHeader, 'audio/wav'], [waveHeader, 'audio/mpeg'],
        [waveHeader, 'application/octet-stream'], [mp3('valid'), 'audio/mpeg'],
    ];
    const fetch = t.mock.method(globalThis, 'fetch', async () => {
        const [data, type] = replies.shift();
        return new Response(data, { headers: { 'Content-Type': type } });
    });
    for (let i = 0; i < 4; i++) {
        await assert.rejects(fish.synthesize('同一句', {}, config(), cache), { code: 'invalid_result' });
        assert.equal(cache.entries.size, 0);
    }
    const valid = await fish.synthesize('同一句', {}, config(), cache);
    assert.equal(await valid.slice(4).text(), 'valid');
    assert.equal(await fish.synthesize('同一句', {}, config(), cache), valid);
    assert.equal(fetch.mock.callCount(), 5);
});

// An upgrade must preserve good recordings, quarantine the bad one, and never pay for a retry on its own.
test('Fish validates old recordings once and removes only the damaged hit', async t => {
    let decodes = 0;
    mockDecoder(t, async () => { decodes++; });
    const fetch = t.mock.method(globalThis, 'fetch', async () =>
        new Response(mp3('replacement'), { headers: { 'Content-Type': 'audio/mpeg' } }));
    const cfg = config();
    const key = text => fish.buildCacheKey({ apiKey: cfg.fish.apiKey, model: cfg.fish.model,
        body: { text, format: 'mp3', reference_id: defaultSpeaker.value } });
    const good = await setCacheEntry(key('旧好'), new Blob([mp3('good')], { type: 'audio/mpeg' }), { text: '旧好' });
    await setCacheEntry(key('旧坏'), new Blob([waveHeader], { type: 'audio/mpeg' }), { text: '旧坏' });
    const cache = {
        tryLoadLocalCache: async request => ({ entry: await getCacheEntry(fish.buildCacheKey(request)) }),
        updateLocalCacheEntry: updateCacheEntry,
        storeLocalCache: setCacheEntry,
    };
    await assert.rejects(fish.synthesize('旧坏', {}, cfg, cache, 'message',
        () => assert.fail('A damaged recording reached playback')), { code: 'invalid_result' });
    assert.equal(await getCacheEntry(key('旧坏')), null);
    assert.equal(fetch.mock.callCount(), 0);
    for (let i = 0; i < 2; i++) {
        assert.equal(await (await fish.synthesize('旧好', {}, cfg, cache)).slice(4).text(), 'good');
    }
    assert.equal((await getCacheEntry(key('旧好'))).createdAt, good.createdAt);
    assert.equal(decodes, 1);
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(await (await fish.synthesize('旧坏', {}, cfg, cache)).slice(4).text(), 'replacement');
    assert.equal(fetch.mock.callCount(), 1);
});

// Stopping an in-flight read must discard late bytes and must not write an incomplete cache entry.
test('Fish stops a cancelled floor stream without writing or playing late audio', async t => {
    const cache = makeCache();
    const servers = [];
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
        start(controller) { servers.push(controller); controller.enqueue(Buffer.from('first')); },
    }), { headers: { 'Content-Type': 'audio/mpeg' } }));
    const { player, controller } = await prepareFloor(t, [
        { text: '第一段。[voice:轻声:气泡文字。]' }, { text: '第二段', speaker: defaultSpeaker.name },
    ], { cache });
    assert.equal(player.queue[0].text, '第一段。气泡文字。');
    const first = player.queue.shift().streamFactory();
    let received;
    const receipt = new Promise(resolve => { received = resolve; });
    const played = [];
    const pending = first.start(chunk => { played.push(...chunk); received(); }, () => assert.fail('A stopped stream ended as success'));
    await receipt;
    controller.abort();
    for (const server of servers) { server.enqueue(Buffer.from('late')); server.close(); }
    await assert.rejects(pending, { name: 'AbortError' });
    await player.queue.shift().streamFactory().start(() => assert.fail('Cancelled audio played'), () => assert.fail('Cancelled audio ended'));
    assert.equal(Buffer.from(played).toString(), 'first');
    assert.ok(fetch.mock.calls.every(({ arguments: [, init] }) => init.signal.aborted));
    assert.equal(fetch.mock.callCount(), 2);
    assert.equal(cache.entries.size, 0);
});

// A stream failure may not buy the rest of the same batch, or discard another floor.
test('Fish aborts the remainder of a failed batch without retry or partial cache', async t => {
    const cache = makeCache();
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
        start(controller) { controller.error(new Error('connection lost')); },
    }), { headers: { 'Content-Type': 'audio/mpeg' } }));
    const { player, states } = await prepareFloor(t, Array.from('一二三四五六七八', text => ({ text })), { cache });
    const first = player.queue.shift().streamFactory();
    const otherFloor = { messageId: 2, batchId: 2 };
    player.queue.push(otherFloor);
    await assert.rejects(first.start(() => {}, () => assert.fail('A failed stream ended as success')), error => {
        first.onError(error);
        return true;
    });
    assert.deepEqual(player.queue, [otherFloor]);
    assert.equal(states.at(-1).status, 'error');
    assert.equal(cache.entries.size, 0);
    assert.equal(fetch.mock.callCount(), 5);
});

// A manual retry starts at the first unfinished part, reuses completed prefetches,
// and keeps the same position if the network drops again (duplicate audio/charges).
test('Fish retries the interrupted part without replaying earlier parts or rebuying later cached audio', async t => {
    mockDecoder(t);
    const cache = makeCache();
    const segments = [{ text: Array.from('甲乙丙丁', word => word.repeat(220) + '。').join('') }];
    const requests = [];
    let interrupt;
    let failingText;
    let fail = true;
    t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
        const { text } = JSON.parse(body);
        requests.push(text);
        const attempt = text === failingText && fail ? new ReadableStream({
            start(controller) {
                controller.enqueue(mp3('partial'));
                interrupt = () => controller.error(new TypeError('network disconnected'));
            },
        }) : mp3(text);
        return new Response(attempt, { headers: { 'Content-Type': 'audio/mpeg' } });
    });
    let floor = await prepareFloor(t, segments, { cache });
    const texts = floor.player.queue.map(item => item.text);
    failingText = texts[1];
    const heard = [];
    const play = item => item.streamFactory().start(bytes => heard.push(Buffer.from(bytes)), () => {});
    await play(floor.player.queue.shift());
    await tick();
    assert.equal(cache.entries.size, texts.length - 1);
    for (let attempt = 0; attempt < 2; attempt++) {
        const item = floor.player.queue.shift();
        assert.equal(item.segmentIndex, 1);
        const stream = item.streamFactory();
        const pending = stream.start(bytes => heard.push(Buffer.from(bytes)), () => assert.fail('Incomplete audio reported success'));
        await tick();
        interrupt();
        await assert.rejects(pending, error => { stream.onError(error); return true; });
        assert.equal(floor.player.queue.length, 0);
        const count = requests.length;
        await tick();
        assert.equal(requests.length, count);
        assert.equal(cache.entries.size, texts.length - 1);
        fail = attempt === 0;
        floor = await prepareFloor(t, segments, { cache, retry: floor.states.at(-1).retry });
    }
    assert.deepEqual(floor.player.queue.map(item => item.segmentIndex), texts.slice(1).map((_, index) => index + 1));
    for (const item of floor.player.queue) await play(item);
    assert.deepEqual(requests, [...texts, failingText, failingText]);
    assert.deepEqual(heard, [mp3(texts[0]), mp3('partial'), mp3('partial'), ...texts.slice(1).map(mp3)]);
});

// An unsupported browser does not buy audio it cannot play.
test('Fish never submits a floor request when MP3 stream playback is unsupported', async t => {
    const fetch = t.mock.method(globalThis, 'fetch');
    const { player, states } = await prepareFloor(t, [{ text: '我想朗读' }], { supported: false });
    assert.equal(states.at(-1).status, 'error');
    assert.equal(player.queue.length, 0);
    assert.equal(fetch.mock.callCount(), 0);
});

// A split must preserve the speaker's exact words (lost punctuation, broken emoji or wrong voice).
test('Fish splits at complete sentences, then clauses and graphemes, without changing the source', () => {
    const opening = '“' + '甲'.repeat(83) + '，温度为3.14？！”';
    const rest = '乙'.repeat(150) + '。';
    const text = opening + rest + '👩🏽‍💻'.repeat(100) + '。\n\n再见。';
    const parts = splitFishText(text, true);
    assert.equal(parts[0], opening);
    assert.equal(parts.join(''), text);
    assert.equal(parts.join('|').split('👩🏽‍💻').join('').includes('💻'), false);
    const clause = '甲'.repeat(88) + '，';
    assert.equal(splitFishText(clause + '乙'.repeat(500), true)[0], clause);
    assert.deepEqual(splitFishText('短句。第二句！', true), ['短句。第二句！']);
});

// A slow opening must stream immediately. Out-of-order prefetch may not overtake it;
// finished downloads alone must not advance the five-slot window or spend more money.
test('Fish plays only in source order, rolls forward on playback, and reuses validated parts', async t => {
    mockDecoder(t);
    const cache = makeCache();
    const rows = [];
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
        const body = JSON.parse(init.body);
        return new Response(new ReadableStream({ start(server) { rows.push({ ...body, server }); } }),
            { headers: { 'Content-Type': 'audio/mpeg' } });
    });
    const segments = [{ text: Array.from('壹贰叁肆伍陆柒捌', ch => ch.repeat(200) + '。').join(''),
        emotion: '轻声', context: '夜里', speaker: defaultSpeaker.name }, { text: '换人。', speaker: 'different' }];
    const { player } = await prepareFloor(t, segments, { cache });
    const texts = player.queue.map(item => item.text);
    assert.equal(texts.join(''), segments.map(s => s.text).join(''));
    const heard = [];
    const play = stream => stream.start(bytes => heard.push(Buffer.from(bytes)), () => {});
    const first = play(player.queue.shift().streamFactory());
    await tick();
    assert.equal(rows.length, 5);
    for (let i = 4; i >= 1; i--) { rows[i].server.enqueue(mp3(String(i))); rows[i].server.close(); }
    rows[0].server.enqueue(mp3('0'));
    await tick();
    assert.deepEqual(heard, [mp3('0')]);
    assert.equal(rows.length, 5);
    rows[0].server.close();
    await first;
    for (let i = 1; player.queue.length; i++) {
        const playing = play(player.queue.shift().streamFactory());
        await tick();
        assert.equal(rows.length, Math.min(i + 5, texts.length));
        if (i + 4 < texts.length) { rows[i + 4].server.enqueue(mp3(String(i + 4))); rows[i + 4].server.close(); }
        await playing;
    }
    assert.deepEqual(heard, texts.map((_, i) => mp3(String(i))));
    assert.deepEqual(rows.slice(0, -1).map(row => row.text), texts.slice(0, -1).map(text => '[轻声] [夜里] ' + text));
    assert.equal(rows.at(-1).text, '换人。');
    const replay = await prepareFloor(t, segments, { cache });
    for (const item of replay.player.queue) await play(item.streamFactory());
    assert.equal(rows.length, texts.length);
});

// A whole recording from before segmentation is still the same purchased audio.
test('an existing full Fish recording is replayed without buying the pieces', async t => {
    mockDecoder(t);
    const cache = makeCache();
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(mp3('already-paid'), { headers: { 'Content-Type': 'audio/mpeg' } }));
    const text = '老录音。'.repeat(800);
    await fish.synthesize(text, {}, config(), cache);
    const { player } = await prepareFloor(t, [{ text }], { cache });
    assert.equal(player.queue.length, 1);
    await player.queue[0].streamFactory().start(bytes => assert.deepEqual(Buffer.from(bytes), mp3('already-paid')), () => {});
    assert.equal(fetch.mock.callCount(), 1);
});

// If part two fails early, finish part one, report the fault at two, and never
// play past it or charge for the next window (lost audio / wasted requests).
test('a corrupt prefetched part cannot overtake or cancel an earlier healthy part', async t => {
    mockDecoder(t);
    const cache = makeCache();
    const rows = [];
    t.mock.method(globalThis, 'fetch', async (_url, { signal }) => new Response(new ReadableStream({
        start(server) {
            rows.push({ server, signal });
            signal.addEventListener('abort', () => server.error(signal.reason), { once: true });
        },
    }), { headers: { 'Content-Type': 'audio/mpeg' } }));
    const { player, states } = await prepareFloor(t, Array.from('甲乙丙丁戊己庚', text => ({ text })), { cache });
    const heard = [];
    const first = player.queue.shift().streamFactory().start(bytes => heard.push(Buffer.from(bytes)), () => {});
    await tick();
    rows[1].server.enqueue(waveHeader);
    rows[1].server.close();
    await tick();
    assert.ok(rows.slice(2).every(row => row.signal.aborted));
    assert.ok(!rows[0].signal.aborted);
    rows[0].server.enqueue(mp3('first'));
    rows[0].server.close();
    await first;
    const second = player.queue.shift().streamFactory();
    await assert.rejects(second.start(() => assert.fail('Damaged prefetch reached the player'), () => assert.fail()), err => {
        second.onError(err);
        return true;
    });
    assert.deepEqual(heard, [mp3('first')]);
    assert.equal(player.queue.length, 0);
    assert.equal(states.at(-1).status, 'error');
    assert.equal(rows.length, 5);
    assert.equal(cache.entries.size, 1);
});

test('identical Fish parts in one prefetch window pay once but play at both positions', async t => {
    mockDecoder(t);
    const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(mp3('same'), { headers: { 'Content-Type': 'audio/mpeg' } }));
    const { player } = await prepareFloor(t, [{ text: '回声。' }, { text: '回声。' }]);
    const heard = [];
    for (const item of player.queue) await item.streamFactory().start(bytes => heard.push(Buffer.from(bytes)), () => {});
    assert.deepEqual(heard, [mp3('same'), mp3('same')]);
    assert.equal(fetch.mock.callCount(), 1);
});
