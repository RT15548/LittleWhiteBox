import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { build } from 'esbuild';

function chromiumPath() {
    const candidates = process.platform === 'win32'
        ? [
            join(process.env.ProgramFiles || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
            join(process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
        ]
        : ['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
    return process.env.LWB_TEST_CHROMIUM || candidates.find(file => existsSync(file));
}

// Chromium's DevTools pipe uses NUL-delimited frames. No HTTP server or browser driver is needed.
async function* devToolsFrames(stream) {
    let data = '';
    for await (const chunk of stream.setEncoding('utf8')) {
        data += chunk;
        for (let end = data.indexOf('\0'); end >= 0; end = data.indexOf('\0')) {
            const frame = data.slice(0, end);
            data = data.slice(end + 1);
            yield JSON.parse(frame);
        }
    }
}

export async function runInChromium(t, checkInBrowser) {
    const executable = chromiumPath();
    if (!executable) {
        t.skip('Chromium not installed; set LWB_TEST_CHROMIUM to its executable to run browser checks');
        return;
    }
    const { outputFiles: [script] } = await build({
        stdin: { contents: `globalThis.checkInBrowser = ${checkInBrowser.toString()};`, resolveDir: join(import.meta.dirname, '..') },
        bundle: true,
        platform: 'browser',
        write: false,
    });
    const profile = mkdtempSync(join(tmpdir(), 'lwb-assistant-'));
    const browser = spawn(executable, [
        '--headless', '--remote-debugging-pipe', '--disable-background-networking', '--no-first-run',
        `--user-data-dir=${profile}`, ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []), 'about:blank',
    ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
    const [, , , input, output] = browser.stdio;
    const closed = new Promise(resolve => browser.once('close', resolve));
    t.after(async () => {
        browser.kill();
        // The frame reader stops after the last reply; unread frames must not keep close pending.
        input.destroy();
        output.destroy();
        await closed;
        await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    });
    await once(browser, 'spawn');
    input.on('error', error => output.destroy(error));
    const frames = devToolsFrames(output);
    let id = 0;
    const command = async (method, params, sessionId) => {
        input.write(`${JSON.stringify({ id: ++id, method, params, sessionId })}\0`);
        while (true) {
            const { done, value } = await frames.next();
            assert.ok(!done, `Chromium closed before replying to ${method}`);
            if (value.id !== id) continue;
            assert.equal(value.error, undefined, value.error?.message);
            return value.result;
        }
    };
    const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
    const { exceptionDetails } = await command('Runtime.evaluate', {
        expression: `${script.text}\ncheckInBrowser()`, awaitPromise: true,
    }, sessionId);
    assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description ?? exceptionDetails?.text);
}
