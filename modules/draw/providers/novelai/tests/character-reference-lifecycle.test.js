import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { holdNovelReferenceFiles, queueNovelReferenceCleanup, resumeNovelReferenceCleanup, cancelNovelReferenceCleanup } from '../character-reference-lifecycle.js';
import { hasPendingNovelReferenceWork } from '../character-reference-backend.js';

const file = n => `lwb-novel-character-ref-0b2cde11-542d-474d-8bea-962ac674501${n}.png`;

// Acceptance: confirmed bindings leave cleanup immediately and after reload;
// cancelling that entry must not discard old/orphan files awaiting deletion.
// Cost: redundant server reads or retained private files after removal.
test('confirmed new files need no cleanup reads, while retired and failed uploads still get cleaned', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    const stored = {};
    Object.defineProperties(stored, {
        getItem: { value: key => stored[key] },
        setItem: { value: (key, value) => { stored[key] = value; } },
        removeItem: { value: key => { delete stored[key]; } },
    });
    const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: stored });
    t.after(() => {
        if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
        else delete globalThis.localStorage;
    });
    const activity = [];
    const options = {
        getOwner: () => 'confirmed', getHeaders: () => ({}),
        hasPendingWork: async () => { activity.push('tasks'); return false; },
        readBindings: async () => { activity.push('bindings'); return new Set([file(1)]); },
    };
    t.mock.method(globalThis, 'fetch', async (_url, request) => {
        activity.push(JSON.parse(request.body).path.split('/').at(-1));
        return new Response('');
    });
    const tick = async () => { t.mock.timers.tick(12001); await setImmediate(); };
    resumeNovelReferenceCleanup(options);
    queueNovelReferenceCleanup('confirmed', [file(1)]);
    cancelNovelReferenceCleanup('confirmed', file(1));
    resumeNovelReferenceCleanup(options);
    await tick();
    assert.deepEqual(activity, []);
    assert.deepEqual(Object.keys(stored), []);
    queueNovelReferenceCleanup('confirmed', [file(1), file(2), file(3)]);
    cancelNovelReferenceCleanup('confirmed', file(1));
    await tick();
    assert.deepEqual(activity, ['tasks', 'bindings', file(2), file(3)]);
    assert.deepEqual(Object.keys(stored), []);
});

// Acceptance: saves can finish even when cleanup storage/network fails; files
// held by this page or queued backend work survive, including after reload.
// Cleanup reads bindings once per batch and keeps bound files. Cost: lost photos.
test('cleanup tolerates storage failure, retains in-flight files and retries a batch without blocking writes', async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 });
    t.mock.method(console, 'warn', () => {});
    const stored = { ['lwb:novel-reference-cleanup:owner:' + file(1)]: '1' };
    Object.defineProperties(stored, {
        getItem: { value: key => stored[key] },
        setItem: { value: () => { throw new Error('storage full'); } },
        removeItem: { value: key => { delete stored[key]; } },
    });
    const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: stored });
    t.after(() => {
        if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
        else delete globalThis.localStorage;
    });
    let active = true, readFailed = false, deleteFailed = true, reads = 0;
    const deleted = [];
    t.mock.method(globalThis, 'fetch', async (_url, options) => {
        const path = JSON.parse(options.body).path;
        if (deleteFailed && path.endsWith(file(1))) return new Response('', { status: 500 });
        deleted.push(path.split('/').at(-1));
        return new Response('');
    });
    const release = holdNovelReferenceFiles('owner', [file(2)]);
    resumeNovelReferenceCleanup({
        getOwner: () => 'owner', getHeaders: () => ({}), hasPendingWork: async () => active,
        readBindings: async () => { reads++; if (readFailed) throw new Error('offline'); return new Set([file(3)]); },
    });
    queueNovelReferenceCleanup('owner', [file(2), file(3)]);
    const tick = async ms => { t.mock.timers.tick(ms); await setImmediate(); };
    await tick(12001);
    assert.equal(reads, 0);
    assert.deepEqual(deleted, []);
    active = false;
    readFailed = true;
    await tick(30000);
    assert.deepEqual(deleted, []);
    readFailed = false;
    const before = reads;
    await tick(30000);
    assert.equal(reads - before, 1);
    assert.deepEqual(deleted, []); // file 1 failed, 2 held, 3 still bound.
    release();
    deleteFailed = false;
    const retryReads = reads;
    await tick(30000);
    assert.equal(reads - retryReads, 1);
    assert.deepEqual(deleted, [file(1), file(2)]);
    assert.deepEqual(Object.keys(stored), []);
});

// Acceptance: a planner-to-image-queue handoff must remain visible to cleanup;
// unrelated providers do not hold NovelAI files. Cost: lost queued references.
for (const provider of ['novelai', 'openai', 'gemini']) test(`cleanup observes active ${provider} runs and child jobs across the queue handoff`, async t => {
    let runState = 'compiling', jobState = 'queued';
    const requests = [];
    t.mock.method(globalThis, 'fetch', async url => {
        requests.push(url);
        return Response.json(url.endsWith('draw-runs')
            ? { runs: [{ provider, state: runState }] }
            : { jobs: [{ provider, state: jobState }, { provider: 'comfyui', state: 'running' }] });
    });
    assert.equal(await hasPendingNovelReferenceWork(() => ({})), true);
    assert.equal(requests.length, 1);
    runState = 'dispatched';
    for (const state of ['queued', 'running', 'cooldown']) {
        jobState = state;
        assert.equal(await hasPendingNovelReferenceWork(() => ({})), true);
    }
    jobState = 'completed';
    assert.equal(await hasPendingNovelReferenceWork(() => ({})), false);
});
