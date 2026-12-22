/** Isolated Chromium acceptance. The browser can only reach the in-memory fixtures below. */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { unzipSync, strFromU8 } from '../libs/fflate.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const output = path.resolve(process.env.TTS_SMOKE_OUTPUT || 'output/tts-browser');
await fs.mkdir(output, { recursive: true });
const mock = {
    'script.js': 'export const event_types=new Proxy({}, {get:(x,id)=>id})',
    'extensions.js': 'export const extension_settings={xb:{enabled:true,ttsProvider:"fish"}},getContext=()=>globalThis.context',
    'core/constants.js': 'export const EXT_ID="xb",extensionFolderPath="/plugin"',
    'core/server-storage.js': 'export const TtsStorage={waitForQueuedWrites:async()=>{},load:async()=>globalThis.saved,replaceAndSave:async c=>{globalThis.saved=c}}',
    'core/after-ai-gate.js': 'export const initAfterAiGate=()=>{},notifyAfterAiHint=hint=>globalThis.dispatchHint?.(hint),registerAfterAiHandler=(id,f)=>{globalThis.after=f;return ()=>{}}',
    'core/event-manager.js': 'export function createModuleEvents(){return {on:(e,fn)=>globalThis.events[e]=fn,cleanup:()=>globalThis.events={}}}',
    'widgets/message-toolbar.js': 'export function registerToToolbar(i,p){document.querySelector(".mes[mesid="+CSS.escape(String(i))+"]").append(p);return true} export const removeFromToolbar=()=>{}',
};
const app = await build({
    stdin: { contents: 'import * as tts from "./modules/tts/tts.js";globalThis.app=tts;', resolveDir: process.cwd() },
    write: false, bundle: true, platform: 'browser', format: 'iife', loader: { '.html': 'text' }, define: { 'import.meta.url': '"https://host.test/plugin"' }, plugins: [{
        name: 'mock-st',
        setup(builder) {
            builder.onResolve({ filter: /^\.\.?\// }, ({ path: id }) => {
                if (id === '../script.js') return;
                const relative = id.replace(/^(\.\.\/)+/, '');
                if (Object.hasOwn(mock, relative)) return { path: relative, namespace: 'mock' };
            });
            builder.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: mock[args.path] }));
        },
    }],
});
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const original = '<vic>[tts:speaker=晓晓;emotion=happy]第一句。</vic>\n<vic>(tts:id=芙宁娜#1)[excited]第二句。[sighing]</vic>\n<vic>[tts:provider=gemini;id=Kore;context=温柔]<sigh>第三句。</vic>';
const frame = Buffer.alloc(417);
frame.set([0xff, 0xfb, 0x90, 0]);
const mp3 = Buffer.concat(Array(21).fill(frame));
const pcm = Buffer.alloc(24000);
for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(Math.round(2400 * Math.sin(i / 18)), i);
const voice = 'a'.repeat(32);

const talk = [
    { id: 1, type: '话语', speaker: '玛丽娜', addressees: ['兰'], ambience: { type: '环境', cue: 'asset', asset: 1 } },
    { id: 3, type: '话语', speaker: '玛丽娜', ambience: { type: '环境', cue: 'stop' } },
];
const replies = ['天快亮了。', '我们去看日出吧。', '远处有座桥。', '走慢一点。', '明天见。'];
const handoff = ['天色晚了。', '跟我来。', '到家了。'];
const narrationOnly = '雨声渐渐停了。';
const longTurn = '先听我说。'.repeat(170) + '就这些。';
async function verify(width, height, twins = false, automatic = false) {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600, colorScheme: width < 600 ? 'dark' : 'light' });
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    const errors = [], calls = [], downloads = [];
    let resumeThird;
    const holdThird = new Promise(resolve => { resumeThird = resolve; });
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
    page.on('console', message => {
        if (message.type() === 'error') console.error(message.text());
        if (/attribute d:|Uncaught/.test(message.text())) errors.push(message.text());
    });
    page.on('download', download => downloads.push(download));
    await page.route('**/*', async route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.href === 'https://host.test/') return route.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{background:#858c91}.mes{margin:auto;max-width:740px}.mes_text{white-space:pre-line;background:#eeece7;padding:15px;border-radius:12px}</style><body><div id="chat"><div class="mes" mesid="0"><div class="mes_text"></div></div></div></body></html>' });
        if (/^\/plugin\/modules\/tts\/studio\/(?:(?:agent|voices|recordings)\/)?style\.css$/.test(url.pathname)) {
            return route.fulfill({ contentType: 'text/css', path: url.pathname.slice(8) });
        }
        if (url.origin === 'https://host.test' && /^\/plugin\/modules\/tts\/studio\/sounds\/(?:knock|open|close|fear-female|fear-male)\.wav$/.test(url.pathname)) {
            return route.fulfill({ contentType: 'audio/wav', path: url.pathname.slice(8) });
        }
        const headers = { 'access-control-allow-origin': '*' };
        const json = object => route.fulfill({ headers, json: object });
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        calls.push([url.href, req.postData(), req.headers().model]);
        if (url.hostname === 'edgetts.velure.codes') return json({ code: 3000, data: mp3.toString('base64') });
        if (url.pathname === '/model') return json({ items: [{ title: '芙宁娜', _id: voice, languages: ['zh'] }] });
        if (url.pathname === '/v1/tts') return route.fulfill({ headers, contentType: 'audio/mpeg', body: mp3 });
        if (url.href.includes('generateContent')) return json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;rate=24000', data: pcm.toString('base64') } }] }, finishReason: 'STOP' }] });
        if (automatic && url.hostname === 'agent.test' && url.pathname.endsWith('/chat/completions')) {
            const input = JSON.parse(req.postData()).messages.at(-1).content;
            const text = [...replies, ...handoff, narrationOnly, longTurn].find(quote => input.includes(quote));
            if (!text) { errors.push('unexpected automatic extraction'); return route.abort(); }
            if (text === replies[2]) await holdThird;
            const content = JSON.stringify({ segments: text === narrationOnly ? [] : [{ type: '话语', id: 1, speaker: '兰' }] });
            return json({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] });
        }
        if (url.hostname === 'agent.test' && url.pathname.endsWith('/chat/completions')) return json({
            choices: [{ message: { role: 'assistant', content: JSON.stringify({ segments: !twins
                ? [{ id: 1, type: '话语', speaker: '芙宁娜', actions: [{ cue: '[换气]', before: '好。' }] }]
                : JSON.parse(JSON.parse(req.postData()).messages.at(-1).content).missing
                    ? [{ id: 2, type: '话语', speaker: '兰' }] : talk }) }, finish_reason: 'stop' }],
        });
        errors.push(url.href);
        return route.abort();
    });
    await page.goto('https://host.test/');
    await page.evaluate(value => {
        globalThis.events = {};
        globalThis.context = { chatId: '试音', chat: [{ mes: value, name: '琴', is_user: false }] };
        globalThis.toastr = { info: console.info, error: console.error, warning: console.warn };
        globalThis.saved = {
            autoSpeak: true, showFloatingButton: true,
            fish: { apiKey: 'fake', model: 'drama-3' },
            gemini: { apiKey: 'fake', model: 'gemini-3.8-flash-tts', speechApi: 'generateContent' },
            studio: { agent: { apiPresets: [{ name: '本机', model: 'fixture', baseUrl: 'https://agent.test', apiKey: 'fake', provider: 'openai-compatible' }], retries: 0 } },
        };
        globalThis.document.querySelector('.mes_text').textContent = value.replaceAll(/<\/?vic>/g, '');
    }, original);
    await page.addScriptTag({ content: app.outputFiles[0].text });
    const shot = name => page.screenshot({ path: path.join(output, width + '-' + name + '.png') });
    const button = (scope, name) => scope.getByRole('button', { name, exact: true }).first();
    const modal = page.locator('#xb-tts-settings');
    const mode = modal.getByRole('combobox', { name: '朗读方式' });
    const lines = page.locator('#xb-tts-lines');
    const floor = page.locator('#xb-tts-floor');
    const status = state => page.locator('.xb-tts-panel[data-status="' + state + '"]').first().waitFor({ state: 'attached' });
    async function verifyAutomatic() {
        await page.evaluate(() => {
            Object.assign(globalThis.saved.studio, {
                provider: 'fish', fishDefaultsApplied: true, pacing: 'manual', prefetch: false,
                voices: { characters: [{ name: '兰', provider: 'fish', bindings: { fish: { voiceId: 'c'.repeat(32) } } }] },
            });
            // Forward all three host hints, including duplicates. The real TTS
            // handler, queue, extraction, audio, and mounted buttons stay in use.
            globalThis.dispatchHint = hint => globalThis.after(hint);
            globalThis.mediaLog = [];
            const play = HTMLMediaElement.prototype.play;
            HTMLMediaElement.prototype.play = function (...args) {
                if (this.src.startsWith('blob:')) {
                    globalThis.mediaLog.push('play');
                    this.addEventListener('ended', () => globalThis.mediaLog.push('end'), { once: true });
                    if (globalThis.holdPlayback) {
                        globalThis.holdPlayback = false;
                        return Promise.resolve();
                    }
                }
                return play.apply(this, args);
            };
        });
        assert.equal(await page.evaluate(() => globalThis.app.initTts()), true);
        const label = '自动朗读新回复';
        const float = page.locator('#xb-tts-floating');
        const dot = button(float, label);
        const floorDot = id => page.locator('.xb-tts-panel[data-message-id="' + id + '"] .xb-tts-auto-dot');
        const check = modal.getByRole('combobox', { name: '收到新回复' });
        const panel = (id, state) => page.locator('.xb-tts-panel[data-message-id="' + id + '"][data-status="' + state + '"]');
        const synced = async (enabled, count) => {
            await page.waitForFunction(({ enabled, count }) => {
                const dots = globalThis.document.querySelectorAll('.xb-tts-panel[data-auto="' + enabled + '"] .xb-tts-auto-dot[aria-pressed="' + enabled + '"]');
                return dots.length === count && globalThis.saved.studio.onReply.agent === (enabled ? 'play' : 'manual');
            }, { enabled, count });
            assert.equal(await dot.getAttribute('aria-pressed'), String(enabled));
            assert.deepEqual(await page.evaluate(() => [globalThis.saved.studio.pacing, globalThis.saved.studio.prefetch]), ['manual', false]);
        };
        const arrive = texts => page.evaluate(({ lines, narrationOnly, longTurn }) => {
            const { document } = globalThis;
            for (const text of lines) {
                const { chat } = globalThis.context;
                const messageId = chat.length;
                const mes = text === narrationOnly ? text : '兰说：「' + text + '」';
                chat.push({ mes, name: '兰', is_user: false });
                const node = document.createElement('div');
                node.className = 'mes';
                node.setAttribute('mesid', messageId);
                const content = document.createElement('div');
                content.className = 'mes_text';
                if (text === longTurn) {
                    const emphasis = document.createElement('strong');
                    emphasis.textContent = text;
                    content.append('兰说：「', emphasis, '」');
                } else content.textContent = mes;
                node.append(content);
                document.querySelector('#chat').append(node);
                globalThis.events.CHARACTER_MESSAGE_RENDERED({ messageId });
                globalThis.events.MESSAGE_RECEIVED(messageId);
                globalThis.events.GENERATION_ENDED();
            }
        }, { lines: texts, narrationOnly, longTurn });
        // The legacy default autoSpeak=true must not opt an Agent into paid calls.
        assert.equal(await dot.getAttribute('aria-pressed'), 'false');
        assert.equal(await floorDot(0).getAttribute('aria-pressed'), 'false');
        await dot.click();
        await synced(true, 1);
        await page.evaluate(() => globalThis.xiaobaixTts.openSettings());
        assert.equal(await check.inputValue(), 'play');
        await check.selectOption('manual');
        await synced(false, 1);
        await button(modal, '关闭').click();
        await floorDot(0).click();
        await synced(true, 1);
        assert.deepEqual(calls, []);

        // Both replies arrive in the same task, before the first draft lookup
        // can finish. Complete playback of one before dequeuing the other.
        await arrive(replies.slice(0, 2));
        await panel(2, 'ended').waitFor();
        await synced(true, 3);
        assert.deepEqual(await page.evaluate(() => globalThis.mediaLog), ['play', 'end', 'play', 'end']);
        await page.evaluate(() => globalThis.events.MESSAGE_RECEIVED(1));
        await shot('自动接播');

        // Keep the active Agent request open while disabling automatic replies.
        // Its pending successor and a fresh reply after opt-out must stay idle.
        const third = page.waitForRequest(req => req.url().includes('agent.test') && req.postData()?.includes(replies[2]));
        await arrive(replies.slice(2, 4));
        await third;
        await floorDot(3).click();
        await synced(false, 5);
        resumeThird();
        await panel(3, 'ended').waitFor();
        await arrive(replies.slice(4));
        await synced(false, 6);
        await page.evaluate(() => globalThis.xiaobaixTts.openSettings());
        assert.equal(await check.inputValue(), 'manual');
        assert.equal(await panel(4, 'idle').count(), 1);
        assert.equal(await panel(5, 'idle').count(), 1);
        assert.deepEqual(await page.evaluate(() => globalThis.mediaLog), ['play', 'end', 'play', 'end', 'play', 'end']);
        assert.equal(calls.length, 6);
        for (let i = 0; i < 3; i++) {
            const [agent, fish] = calls.slice(i * 2, i * 2 + 2);
            assert.match(agent[0], /agent\.test.*chat\/completions$/);
            assert.ok(JSON.parse(agent[1]).messages.at(-1).content.includes(replies[i]));
            assert.match(fish[0], /\/v1\/tts$/);
            assert.ok(JSON.parse(fish[1]).text.includes(replies[i]));
        }
        // 手动接管已排队的楼层后只播一次，后续楼层仍须接播（重复播放、漏播）。
        await button(modal, '关闭').click();
        await dot.click();
        await synced(true, 6);
        await page.evaluate(() => { globalThis.mediaLog = []; globalThis.holdPlayback = true; });
        await arrive(handoff);
        await panel(6, 'playing').waitFor();
        await panel(7, 'idle').locator('.play-btn').click();
        await panel(8, 'ended').waitFor();
        assert.deepEqual(await page.evaluate(() => globalThis.mediaLog), ['play', 'play', 'end', 'play', 'end']);
        assert.equal(calls.length, 12);
        // 纯旁白不挡下一楼；跨节点长对白仅一个句末键、一次播放，服务分段不能多买（漏播、错位、计费）。
        await page.evaluate(() => { globalThis.mediaLog = []; });
        await arrive([narrationOnly, longTurn]);
        await panel(10, 'ended').waitFor();
        assert.deepEqual(await page.evaluate(() => globalThis.mediaLog), ['play', 'end']);
        const markers = page.locator('.mes[mesid="10"] .xb-tts-inline');
        assert.equal(await markers.count(), 1);
        assert.ok(await markers.evaluate(node => node.previousSibling.textContent.endsWith('」')));
        const speech = calls.slice(12).filter(([url]) => url.endsWith('/v1/tts'));
        assert.equal(speech.length, 2);
        assert.ok(speech.every(([, body]) => !JSON.parse(body).text.includes(narrationOnly)));
        await page.evaluate(() => globalThis.app.cleanupTts());
        assert.deepEqual(errors, []);
        console.log(width, 'reply switches + duplicate events + automatic queue + opt-out passed');
    }
    async function verifyTwins() {
        await page.evaluate(() => {
            const {studio}=globalThis.saved;
            Object.assign(studio,{provider:'fish',fishDefaultsApplied:true,pacing:'manual',prefetch:false,inlineSingle:true,
              voices:{characters:[{name:'玛丽娜',provider:'fish',bindings:{fish:{voiceId:'b'.repeat(32)}}},
                   {name:'兰',provider:'fish',bindings:{fish:{voiceId:'c'.repeat(32)}}}]}
            });
            Object.assign(studio.agent,{director:true,avatarChain:true});
            const story='玛丽娜说：「出发！」\n兰说：「等我。」\n玛丽娜说：「放慢脚步。」';
            globalThis.context.chat[0].mes=story;
            globalThis.document.querySelector('.mes_text').textContent=story;
            const old=AudioBufferSourceNode.prototype.start;
            globalThis.loops=[];
            AudioBufferSourceNode.prototype.start=function(...args){if(this.loop)globalThis.loops.push(this.loopStart);return old.apply(this,args)};
        });
        assert.equal(await page.evaluate(()=>globalThis.app.initTts()),true);
        const float=page.locator('#xb-tts-floating'),quick=page.locator('#xb-tts-quick'),radio=page.locator('#xb-tts-radio');
        await page.locator('.expand-btn').first().click();
        await button(quick,'按需生成').click();
        await button(quick,'环境音库').click();
        const catalog = modal.locator('details').filter({hasText:'内置音效 · 免密钥试听'}).last();
        await catalog.locator('summary').click();
        const previews = await catalog.getByRole('button',{name:'试听',exact:true}).all();
        assert.equal(previews.length, 6);
        previews.push(button(modal,'试听女声'), button(modal,'试听男声'));
        const before = calls.length;
        await page.evaluate(() => {
            globalThis.played = [];
            const play = HTMLMediaElement.prototype.play;
            globalThis.restorePlay = () => { HTMLMediaElement.prototype.play = play; };
            HTMLMediaElement.prototype.play = async function(...args) {
                const result = await play.apply(this, args);
                if (this.src.startsWith('blob:')) globalThis.played.push(this.duration);
                return result;
            };
        });
        for (const [i, preview] of previews.entries()) {
            await preview.click();
            await page.waitForFunction(index => globalThis.played.length > index, i);
        }
        const durations = await page.evaluate(() => { globalThis.restorePlay(); return globalThis.played; });
        assert.deepEqual(durations.map(v => Math.round(v * 1000)), [14000,16000,975,1176,911,4600,10130,11870]);
        assert.equal(calls.length, before);
        await catalog.locator('summary').click();
        await modal.getByText('Freesound 实录来源',{exact:true}).click();
        assert.equal(await modal.locator('a[href^="https://freesound.org/people/"]').count(),5);
        await shot('实录来源');
        assert.equal(await modal.locator('.workspace').evaluate(n=>n.scrollWidth<=n.clientWidth+1),true);
        await modal.getByText('Freesound 实录来源',{exact:true}).click();
        await modal.locator('input[type=file]').setInputFiles({name:'小雨.mp3',mimeType:'audio/mpeg',buffer:mp3});
        await modal.getByText('小雨.mp3',{exact:true}).waitFor();
        await modal.getByText('跟随朗读',{exact:true}).click();
        await shot('音效库');
        assert.equal(await modal.locator('.workspace').evaluate(n=>n.scrollWidth<=n.clientWidth+1),true);
        await button(modal,'关闭').click();
        // 准备台词只调用 Agent，句末键独立于楼层播放键（意外合成、重复计费）。
        await page.locator('.expand-btn').first().click();
        await button(quick,'只准备台词').click();
        await status('prepared');
        assert.equal(calls.length,2);
        assert.ok(calls.every(([url]) => url.includes('agent.test')));
        const retry = JSON.parse(JSON.parse(calls[1][1]).messages.at(-1).content);
        assert.deepEqual(retry.missing.map(row => row.id), [2]);
        assert.equal(await page.locator('.xb-tts-inline').count(),3);
        assert.deepEqual(await page.evaluate(()=>globalThis.loops),[]);
        await button(quick,'设置').click();
        const floorSwitch = modal.getByText('楼层播放键',{exact:true});
        await floorSwitch.click();
        await page.waitForFunction(()=>globalThis.saved.showFloorButton === false);
        assert.equal(await page.locator('.xb-tts-inline').count(),3);
        await floorSwitch.click();
        await page.waitForFunction(()=>globalThis.saved.showFloorButton === true);
        await button(modal,'关闭').click();
        await page.locator('.play-btn').first().click();
        await status('waiting');
        assert.equal((await page.locator('.xb-tts-capsule').first().boundingBox()).width,74);
        assert.equal(calls.length,3);
        assert.match(calls[0][1],/小雨/);
        assert.deepEqual(await page.evaluate(()=>globalThis.loops.map(n=>n>0)),[true]);
        await button(float,'展开').click();
        await quick.locator('.avatar-chain').first().waitFor();
        assert.equal(await quick.locator('.avatar-chain').first().getAttribute('title'),'玛丽娜 → 兰');
        await shot('上拉面板');
        await button(quick,'电台模式').click();
        await radio.locator('.radio-hero').waitFor();
        await shot('电台');
        await status('ended');
        assert.equal(calls.length,5);
        await button(radio,'退出电台').click();
        assert.equal(await page.locator('.xb-tts-inline').count(),3);
        assert.ok(await page.locator('.xb-tts-inline').first().evaluate(n=>n.previousSibling.nodeValue.endsWith('」')));
        const mid=page.locator('.xb-tts-inline').nth(1).locator('button');
        await mid.dblclick();
        await lines.locator('textarea').waitFor();
        assert.equal(calls.length,5);
        await button(lines,'收起台词').click();
        await mid.click();
        await page.locator('.xb-tts-inline').nth(1).locator('button.on').waitFor();
        await shot('逐句');
        await status('ended');
        assert.equal(calls.length,5);
        await page.locator('.play-btn').first().click();
        await status('ended');
        assert.equal(calls.length,5);
        await page.evaluate(()=>globalThis.xiaobaixTts.openSettings());
        await button(modal.locator('nav'),'录音库').click();
        await modal.locator('[aria-label="录音范围"]').selectOption({index:1});
        await modal.locator('.rec-item').nth(2).waitFor();
        await shot('当前历史');
        assert.deepEqual(errors,[]);
        console.log(width,'ambience + mobile + radio + chain + partial retry + inline + history passed');
        await page.evaluate(()=>globalThis.app.cleanupTts());
    }
    try {
        if (automatic) return await verifyAutomatic();
        if (twins) return await verifyTwins();
        assert.equal(await page.evaluate(() => globalThis.app.initTts()), true);
        await page.evaluate(() => globalThis.after({ messageId: 0, chatId: globalThis.context.chatId }));
        await page.evaluate(() => globalThis.xiaobaixTts.openSettings());
        assert.equal(await mode.inputValue(), 'agent');
        assert.equal(await mode.locator('option').first().getAttribute('value'), 'agent');
        await button(modal, '配置场景 Agent').click();
        await modal.getByRole('heading', { name: '场景 Agent', exact: true }).waitFor();
        for (const name of ['朗读设置', '角色与音色', '场景 Agent', '提示词', '录音库']) {
            await button(modal.locator('nav'), name).click();
            await modal.locator('.workspace > *').first().waitFor();
            await shot(name);
            assert.equal(await modal.locator('.workspace').evaluate(n => n.scrollWidth <= n.clientWidth + 1), true, name + ' overflow');
        }
        await button(modal.locator('nav'), '朗读设置').click();
        await mode.selectOption('script');
        await modal.getByRole('combobox', { name: '收到新回复' }).waitFor();
        await button(modal, '关闭').click();
        assert.deepEqual(calls, []);
        await page.locator('.play-btn').first().click();
        await status('ended');
        assert.equal(calls.length, 4);
        assert.match(calls[0][1], /第一句/);
        assert.equal(JSON.parse(calls[2][1]).reference_id, voice);
        assert.equal(calls[2][2], 's3-pro-free');
        assert.match(calls[2][1], /\[excited\]第二句。\[sighing\]/);
        assert.match(calls[3][1], /温柔/);
        assert.match(calls[3][1], /<sigh>第三句/);
        assert.equal(await page.evaluate(() => globalThis.saved.studio.voices.characters[0].name), '芙宁娜');
        await shot('播放');
        if (width < 600) await page.evaluate(() => {
            const root = globalThis.document.documentElement;
            root.style.transform = 'translateZ(0)';
            root.style.height = '0';
        });
        await button(page.locator('#xb-tts-floating'), '台词与下载').click();
        await lines.locator('.sheet').waitFor();
        assert.ok((await lines.locator('.sheet').boundingBox()).y >= 0);
        await shot('台本');
        assert.equal(await lines.locator('.line').count(), 1);
        const zipped = page.waitForEvent('download', { predicate: d => d.suggestedFilename().endsWith('.zip') });
        await button(lines, '分段 ZIP').click();
        await zipped;
        const zip = downloads.find(d => d.suggestedFilename().endsWith('.zip'));
        assert.ok(zip);
        const files = unzipSync(await fs.readFile(await zip.path()));
        const lrc = Object.keys(files).find(n => n.endsWith('.lrc'));
        assert.match(strFromU8(files[lrc]), /第二句/);
        assert.doesNotMatch(strFromU8(files[lrc]), /excited|sigh/);
        const wav = page.waitForEvent('download', { predicate: d => d.suggestedFilename().endsWith('.wav') });
        await button(lines, '合并 WAV').click();
        const bytes = await fs.readFile(await (await wav).path());
        assert.equal(bytes.subarray(0, 4).toString(), 'RIFF');
        assert.ok(bytes.length > 48000);
        await button(lines, '第 2 句').click();
        const second = lines.locator('.line');
        await button(second, '编辑台词').click();
        await second.locator('textarea').fill('[excited]第二句修改。');
        await button(second, '保存并重试本句').click();
        await status('ended');
        assert.equal(calls.length, 5);
        await button(second, '重新生成本句').click();
        await status('ended');
        assert.equal(calls.length, 6);
        await button(second, '版本').click();
        await second.locator('select').selectOption({ index: 0 });
        await status('ended');
        assert.equal(calls.length, 6);
        await second.locator('.speaker').click();
        await modal.locator('.vc-root').waitFor();
        await shot('换声');
        await button(modal, '关闭').click();
        await button(lines, '收起台词').click();
        assert.equal(await page.evaluate(() => globalThis.context.chat[0].mes), original);
        await page.evaluate(() => globalThis.xiaobaixTts.openSettings());
        assert.equal(await mode.inputValue(), 'script');
        await mode.selectOption('agent');
        await modal.getByText('包含旁白', { exact: true }).waitFor();
        await button(modal, '关闭').click();
        await page.evaluate(() => {
            globalThis.context.chat[0].mes = '<think>私密</think>芙宁娜说：“你好。”';
            globalThis.events.MESSAGE_EDITED(0);
            globalThis.after({ messageId: 0, chatId: globalThis.context.chatId });
        });
        assert.equal(calls.length, 6);
        await page.locator('.play-btn').first().click();
        await status('ended');
        assert.equal(calls.length, 8);
        assert.doesNotMatch(calls[6][1], /私密/);
        assert.match(calls[7][1], /你\[换气\]好。/);
        await page.evaluate(() => globalThis.app.cleanupTts());
        assert.equal(await page.locator('.xb-studio-host').count(), 0);
        assert.deepEqual(errors, []);
        console.log(width + 'px passed', calls.length, 'requests', bytes.length, 'WAV bytes');
    } catch (error) {
        await shot('failure');
        console.log(calls.map(c => c[0]), await floor.textContent().catch(() => ''));
        throw error;
    } finally { resumeThird(); await context.close(); }
}
try {
    for (const [width, height] of [[390, 844], [1280, 820]]) {
        await verify(width, height, false, true);
        await verify(width, height);
        await verify(width, height, true);
    }
} finally { await browser.close(); }
