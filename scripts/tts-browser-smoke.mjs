/** Isolated Chromium acceptance. The browser can only reach the in-memory fixtures below. */
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { unzipSync, strFromU8 } from '../libs/fflate.mjs';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const output = path.resolve('output/tts-browser');
await fs.mkdir(output, { recursive: true });
const mock = {
    'script.js': 'export const event_types=new Proxy({}, {get:(x,id)=>id})',
    'extensions.js': 'export const extension_settings={xb:{enabled:true,ttsProvider:"fish"}},getContext=()=>globalThis.context',
    'core/constants.js': 'export const EXT_ID="xb",extensionFolderPath="/plugin"',
    'core/server-storage.js': 'export const TtsStorage={waitForQueuedWrites:async()=>{},load:async()=>globalThis.saved,replaceAndSave:async c=>{globalThis.saved=c}}',
    'core/after-ai-gate.js': 'export const initAfterAiGate=()=>{},notifyAfterAiHint=()=>{},registerAfterAiHandler=(id,f)=>{globalThis.after=f;return ()=>{}}',
    'core/event-manager.js': 'export function createModuleEvents(){return {on:(e,fn)=>globalThis.events[e]=fn,cleanup:()=>globalThis.events={}}}',
    'widgets/message-toolbar.js': 'export function registerToToolbar(i,p){document.querySelector(".mes").append(p);return true} export const removeFromToolbar=()=>{}',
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

async function verify(width, height) {
    const context = await browser.newContext({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600, colorScheme: width < 600 ? 'dark' : 'light' });
    const page = await context.newPage();
    page.setDefaultTimeout(6500);
    const errors = [], calls = [], downloads = [];
    page.on('pageerror', error => { errors.push(error.message); console.error(error.message); });
    page.on('console', message => { if (message.type() === 'error') console.error(message.text()); });
    page.on('download', download => downloads.push(download));
    await page.route('**/*', route => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.href === 'https://host.test/') return route.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{background:#858c91}.mes{margin:auto;max-width:740px}.mes_text{white-space:pre-line;background:#eeece7;padding:15px;border-radius:12px}</style><body><div id="chat"><div class="mes" mesid="0"><div class="mes_text"></div></div></div></body></html>' });
        if (/^\/plugin\/modules\/tts\/studio\/(?:(?:agent|voices|recordings)\/)?style\.css$/.test(url.pathname)) {
            return route.fulfill({ contentType: 'text/css', path: url.pathname.slice(8) });
        }
        const headers = { 'access-control-allow-origin': '*' };
        const json = object => route.fulfill({ headers, json: object });
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        calls.push([url.href, req.postData(), req.headers().model]);
        if (url.hostname === 'edgetts.velure.codes') return json({ code: 3000, data: mp3.toString('base64') });
        if (url.pathname === '/model') return json({ items: [{ title: '芙宁娜', _id: voice, languages: ['zh'] }] });
        if (url.pathname === '/v1/tts') return route.fulfill({ headers, contentType: 'audio/mpeg', body: mp3 });
        if (url.href.includes('generateContent')) return json({ candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/L16;rate=24000', data: pcm.toString('base64') } }] }, finishReason: 'STOP' }] });
        if (url.hostname === 'agent.test' && url.pathname.endsWith('/chat/completions')) return json({
            choices: [{ message: { role: 'assistant', content: JSON.stringify({ segments: [{ line: 1, speaker: '芙宁娜', text: '你[换气]好。' }] }) }, finish_reason: 'stop' }],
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
    try {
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
        await modal.getByText('自动朗读新回复', { exact: true }).waitFor();
        await button(modal, '关闭').click();
        assert.deepEqual(calls, []);
        await page.locator('.play-btn').first().click();
        await status('ended');
        assert.equal(calls.length, 4);
        assert.match(calls[0][1], /第一句/);
        assert.equal(JSON.parse(calls[2][1]).reference_id, voice);
        assert.equal(calls[2][2], 'drama-3');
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
        assert.equal(await lines.locator('.line').count(), 3);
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
        const second = lines.locator('.line').nth(1);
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
    } finally { await context.close(); }
}
try { await verify(1280, 820); await verify(390, 844); } finally { await browser.close(); }
