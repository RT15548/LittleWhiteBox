import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { IFRAME_SOURCE } from '../code-blocks.js';
import { createExternalLoads } from '../external-loads.js';
import { createHistoryViews } from '../history-views.js';

// Acceptance (failure cost: unreadable history, lost input or running partial scripts):
// - Cold web blocks open individually; scans and floor changes preserve the live page.
// - API loads survive a jump to history, but a replaced source cannot inherit a request.
// - A cancelled jump must not leave a page running; a slow visibility event must not erase the reader's page.
// - Streaming never exposes a load action; a failed mount is retryable.
// - Edits and chat switches must stop stale downloads before they can populate the next chat's cache.
function fixture(t) {
    const { document, window } = parseHTML('<html><body><div id="chat"></div></body></html>');
    const chat = document.getElementById('chat');
    const original = window.IntersectionObserver;
    let notify;
    window.IntersectionObserver = class {
        constructor(callback) { notify = callback; }
        observe() {}
        unobserve() {}
        disconnect() {}
    };
    t.after(() => { window.IntersectionObserver = original; });
    const policy = { ready: true, auto: false };
    const released = [];
    const views = createHistoryViews({
        policyFor: () => policy,
        hash: html => html,
        mount(html, pre, slot) {
            if (policy.fail) return null;
            const frame = document.createElement('iframe');
            frame.className = 'xiaobaix-iframe';
            slot.append(frame);
            return frame;
        },
        release: frame => released.push(frame),
    });
    function block(text) {
        const pre = document.createElement('pre');
        const code = document.createElement('code');
        code.textContent = text;
        pre.append(code);
        chat.append(pre);
        return pre;
    }
    const scan = () => {
        for (const code of chat.querySelectorAll('pre > code')) views.reconcile(code, policy);
    };
    const near = (target, ...states) => notify(states.map(isIntersecting => ({ target, isIntersecting })));
    return { views, policy, block, chat, scan, released, near };
}

test('a reader can open one cold block without starting its siblings or losing it to rescans', t => {
    const h = fixture(t);
    const text = h.block('时间：12:00');
    const web = h.block('<div>story</div>');
    h.block('<section>notes</section>');
    h.scan();
    assert.equal(text.hasAttribute(IFRAME_SOURCE), false);
    assert.equal(h.chat.querySelectorAll('button').length, 2);
    assert.equal(h.chat.querySelector('iframe'), null);
    web.previousElementSibling.querySelector('button').click();
    const frame = h.chat.querySelector('iframe');
    assert.ok(frame);
    h.near(frame, true);
    h.scan();
    h.views.refresh(web);
    assert.equal(h.chat.querySelector('iframe'), frame);
    assert.equal(h.chat.querySelectorAll('button').length, 1);
    h.near(frame, false);
    assert.equal(frame.isConnected, false);
    assert.deepEqual(h.released, [frame]);
    web.previousElementSibling.querySelector('button').click();
    assert.ok(h.chat.querySelector('iframe'));
    assert.notEqual(h.chat.querySelector('iframe'), frame);
});

test('a programmatic load survives the jump and expires when the block changes', t => {
    const h = fixture(t);
    const pre = h.block('<div>original</div>');
    const frame = h.views.open('<div>prepared</div>', pre);
    h.near(frame, false);
    h.scan();
    h.near(frame, true);
    h.policy.auto = true;
    h.scan();
    h.policy.auto = false;
    h.views.refresh(pre);
    assert.equal(h.chat.querySelector('iframe'), frame);
    pre.firstElementChild.textContent = 'ordinary text';
    h.scan();
    h.near(frame, false);
    assert.equal(h.chat.querySelector('button,iframe'), null);
    assert.equal(pre.hasAttribute(IFRAME_SOURCE), false);
});

test('ordinary scans retire abandoned jumps but preserve the page reached before the visibility callback', t => {
    t.mock.timers.enable({ apis: ['Date'] });
    const h = fixture(t);
    h.chat.getBoundingClientRect = () => ({ top: 0, bottom: 500, height: 500 });
    const missed = h.views.open('<div>unused</div>', h.block('<div>unused</div>'));
    const reading = h.views.open('<div>reading</div>', h.block('<div>reading</div>'));
    missed.getBoundingClientRect = () => ({ top: -3000, bottom: -2500, height: 500 });
    reading.getBoundingClientRect = () => ({ top: 40, bottom: 540, height: 500 });
    h.near(missed, false);
    h.near(reading, false);
    h.scan();
    assert.ok(missed.isConnected);
    t.mock.timers.tick(60_000);
    h.scan();
    assert.deepEqual(h.released, [missed]);
    assert.ok(h.chat.querySelector('button'));
    h.near(reading, true);
    h.near(reading, false, true);
    t.mock.timers.tick(60_000);
    h.scan();
    assert.equal(h.chat.querySelector('iframe'), reading);
    h.near(reading, false);
    assert.deepEqual(h.released, [missed, reading]);
});

test('incomplete pages cannot be opened and failed manual loads can retry', t => {
    const h = fixture(t);
    h.policy.ready = false;
    h.block('<div>story</div>');
    h.scan();
    assert.equal(h.chat.querySelector('button,iframe'), null);
    h.policy.ready = true;
    h.scan();
    h.policy.fail = true;
    h.chat.querySelector('button').click();
    assert.equal(h.chat.querySelector('iframe'), null);
    h.policy.fail = false;
    h.chat.querySelector('button').click();
    assert.ok(h.chat.querySelector('iframe'));
});

test('pending external pages are retired even when the host removes the message first', async t => {
    const h = fixture(t);
    const loads = createExternalLoads();
    const gate = Promise.withResolvers();
    const applied = [];
    function start(url) {
        const pre = h.block(url);
        const frame = h.views.open(url, pre);
        let signal;
        const done = loads.run(frame, pre, async request => {
            signal = request.signal;
            await gate.promise;
            if (request.isCurrent()) applied.push(url);
        });
        return { pre, frame, signal, done };
    }
    const edited = start('https://example.org/first');
    const active = start('https://example.org/second');
    edited.pre.firstElementChild.textContent = 'ordinary text';
    loads.prune();
    assert.equal(edited.signal.aborted, true);
    assert.equal(active.signal.aborted, false);
    h.chat.replaceChildren();
    loads.reset();
    assert.equal(active.signal.aborted, true);
    const removed = start('https://example.org/third');
    removed.frame.remove();
    const current = start('https://example.org/fourth');
    gate.resolve();
    await Promise.all([edited.done, active.done, removed.done, current.done]);
    assert.deepEqual(applied, [current.pre.firstElementChild.textContent]);
});
