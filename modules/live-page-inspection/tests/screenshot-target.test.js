import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { createLivePageInspection } from '../service.ts';
import { captureInspectionPage } from '../screenshot.js';
import { PAGE_VIEW_COPY as C } from '../page-view-copy.js';

test('workspace preview arguments cannot fall through to a live floor, even on list or default inspect', t => {
    const { window } = parseHTML('<html><body></body></html>');
    const previous = globalThis.MutationObserver;
    globalThis.MutationObserver = window.MutationObserver;
    t.after(() => { if (previous) globalThis.MutationObserver = previous; else delete globalThis.MutationObserver; });
    const service = createLivePageInspection(window);
    t.after(() => service.dispose());
    const collect = t.mock.method(window.document, 'querySelectorAll', () => { throw Error('floor accessed'); });
    for (const args of [{ path: 'local/demo.html' }, { action: 'dom', path: 'local/demo.html' },
        { action: 'list', path: 'local/demo.html' }, { action: 'inspect', viewportOffset: 0 }]) {
        const result = service.execute(args);
        assert.equal(result.error, 'invalid_text_target');
        assert.equal(result.content, undefined);
    }
    assert.equal(collect.mock.callCount(), 0);
});

test('a floor screenshot needs an explicit live frame and never asks to share for an impossible row', async t => {
    const signal = new AbortController().signal;
    const requests = [];
    const frame = Object.assign(new EventTarget(), {
        isConnected: true, getBoundingClientRect: () => ({ width: 100, height: 50 }),
    });
    const deps = {
        signal,
        app: { isConnected: true, contentDocument: { getElementById: () => ({}) } },
        getContext: () => ({ chatId: 'test' }),
        inspection: () => ({ captureTarget(...args) { requests.push(args); return { element: frame, floor: 2, isCurrent: () => true }; } }),
    };
    globalThis.window = { RestrictionTarget: {} };
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia: assert.fail } });
    t.after(() => { delete globalThis.window; delete navigator.mediaDevices; });
    await assert.rejects(captureInspectionPage({ action: 'screenshot' }, deps), { message: C.target });
    await assert.rejects(captureInspectionPage({ action: 'screenshot', frameId: 'f', path: 'local/a.html' }, deps), { message: C.target });
    assert.deepEqual(requests, []);
    await assert.rejects(captureInspectionPage({ action: 'screenshot', frameId: 'f', documentId: 'd', viewportOffset: 50 }, deps),
        { message: C.offsetRange(49) });
    assert.deepEqual(requests, [['f']]);
});
