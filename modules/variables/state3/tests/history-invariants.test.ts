import test from 'node:test';
import assert from 'node:assert/strict';
import { accepted, fixture } from './fixture.js';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { restore, recordResult, isOpeningReceipt } from '../runtime/history.js';
import { createSettlementService } from '../runtime/service.js';
import { CHAT_KEY, CARD_EXTENSION } from '../definition/format.js';
import { decodeBundle } from '../definition/card-files.js';
import { readVariables, writeVariables } from '../runtime/variables.js';
import { createSaveQueue } from '../runtime/persistence.js';
import { migrateHistoryV2 } from '../runtime/history-format.js';
import { clone, equal } from '../engine/data.js';
import { reject } from '../engine/diagnostics.js';
import { captureReplyVersion, leaveReplyVersion } from '../../shared/reply-version.js';
import type { ChatMessage, createHostAdapter } from '../runtime/host.js';
import type { Bundle, JsonObject, Receipt } from '../types.js';

function card(): Bundle {
    return { definition: { format: 1, name: 'Opening history', updates: ['after'], schema: { type: 'object' },
        initial: { v: 1, optional: 7, common: { coin: 2 } }, openings: [{ v: 2 }, { v: 3 }],
        access: [{ path: ['optional'], direct: true, description: 'Optional' }, { path: ['common'], direct: true, description: 'Common progress' }],
        rules: [], actions: [], constraints: [], views: {}, functions: {} }, functions: {} };
}

function hostAt(opening = 0) {
    const host = fixture();
    const capture = host.adapter.capture;
    host.adapter.capture = (index, roots) => ({ ...capture(index, roots), openingIndex: opening });
    return { ...host, async select(index: number, next: Receipt[] = []) {
        const saved = host.saved();
        opening = index;
        host.load({ ...saved, records: [{ entries: next }] });
        await host.service.restoreSelection(saved.records[0].entries, next);
    } };
}

const reopen = (host: ReturnType<typeof hostAt>, opening: number) => {
    const reloaded = hostAt(opening);
    reloaded.load(JSON.parse(JSON.stringify(host.saved())));
    return reloaded;
};

function assertReceipt(start: JsonObject, end: JsonObject, receipt: Receipt) {
    assert.deepEqual(restore(start, [receipt]), end);
    assert.deepEqual(restore(end, [receipt], true), start);
}

test('V09: an owned missing root and independent manual edits survive opening application, reversal and reload', async () => {
    const host = hostAt();
    accepted(await host.service.enable(card()));
    const first = host.saved().records[0].entries;
    await host.select(1);
    accepted(await host.service.apply([{ op: 'remove', path: ['optional'] }]));
    const manual = host.saved();
    (manual.state as JsonObject).common = { coin: 17 };
    host.load(manual);
    const start = host.saved().state as JsonObject;
    assert.deepEqual(start, { v: 1, common: { coin: 17 } });
    accepted((await host.service.initializeOpening())!);
    const loaded = reopen(host, 1);
    const end = loaded.saved().state as JsonObject;
    const second = loaded.saved().records[0].entries;
    assert.deepEqual(end, { v: 3, common: { coin: 17 } });
    assertReceipt(start, end, second.at(-1)!);
    await loaded.select(0, first);
    assert.deepEqual(loaded.saved().state, { v: 2, common: { coin: 17 }, optional: 7 });
    await loaded.select(1, second);
    assert.deepEqual(loaded.saved().state, end);
});

test('V09: new public roots finish before the greeting and persist across switching and reload', async () => {
    const bundle = card();
    const host = hostAt();
    accepted(await host.service.enable(bundle));
    const first = host.saved().records[0].entries;
    await host.select(1);
    const p = host.saved();
    (p.state as JsonObject).native = { name: 'existing', same: 9 };
    host.load(p);
    bundle.definition.initial.native = { name: 'fallback' };
    bundle.definition.initial.new = { input: 8 };
    bundle.definition.scopes = {
        native: { at: ['native'], use: { init: [{ path: ['seed'], value: { literal: 999 } }] } },
        fresh: { at: ['new'], use: {
            init: [{ path: ['seed'], value: { get: ['input'] } }],
            rules: [
                { id: 'derive', description: 'double', kind: 'derive', path: ['derived'], value: { op: 'add', args: [{ get: ['input'] }, { get: ['input'] }] } },
                { id: 'clamp', description: 'clamp', kind: 'correct', path: ['seed'], value: { op: 'min', args: [{ get: ['seed'] }, { literal: 6 }] } },
            ],
        } },
    };
    bundle.definition.openings![1].new = { input: 11 };
    bundle.definition.schema = { type: 'object', properties: { new: { type: 'object', required: ['seed', 'derived'],
        properties: { seed: { type: 'number' }, derived: { type: 'number' } } } } };
    host.setCard(bundle);
    const result = accepted((await host.service.initializeOpening())!);
    assert.deepEqual(result.state, { ...(p.state as JsonObject), v: 3, new: { input: 11, seed: 6, derived: 22 } });
    const loaded = reopen(host, 1);
    const second = loaded.saved().records[0].entries;
    const u = { ...(p.state as JsonObject), new: { input: 8, seed: 6, derived: 16 } };
    assertReceipt(u, result.state as JsonObject, second.at(-1)!);
    await loaded.select(0, first);
    assert.deepEqual(loaded.saved().state, { ...u, v: 2 });
    assert.equal(await loaded.service.initializeOpening(), undefined);
    await loaded.select(1, second);
    assert.deepEqual(loaded.saved().state, result.state);
});

test('V11: a failed public or opening candidate preserves the restored P and a later retry succeeds', async () => {
    const bundle = card(), host = hostAt();
    const initial = accepted(await host.service.enable(bundle));
    const first = host.saved().records[0].entries;
    await host.select(1);
    const p = host.saved();
    bundle.definition.initial.new = { value: 3 };
    bundle.definition.schema = { type: 'object', properties: {
        new: { type: 'object', properties: { value: { type: 'integer', minimum: 4 } } },
        v: { type: 'integer', maximum: 3 },
    } };
    bundle.definition.openings![1] = { v: 3, new: { value: 5 } };
    host.setCard(bundle);
    const publicFailure = (await host.service.initializeOpening())!;
    assert.equal(publicFailure.ok, false);
    assert.equal(publicFailure.diagnostics[0].code, 'state-schema');
    assert.deepEqual(host.saved().state, p.state);
    assert.deepEqual(host.saved().history, p.history);
    assert.deepEqual(host.saved().records, p.records);
    const loaded = reopen(host, 1);
    bundle.definition.initial.new = { value: 4 };
    bundle.definition.openings![1] = { v: 4 };
    loaded.setCard(bundle);
    const openingFailure = (await loaded.service.initializeOpening())!;
    assert.equal(openingFailure.ok, false);
    assert.deepEqual(loaded.saved().state, p.state);
    assert.deepEqual(loaded.saved().history, p.history);
    assert.deepEqual(loaded.saved().records, p.records);
    await loaded.select(0, first);
    assert.deepEqual(loaded.saved().state, initial.state);
    await loaded.select(1);
    bundle.definition.openings![1] = { v: 3 };
    loaded.setCard(bundle);
    assert.deepEqual(accepted((await loaded.service.initializeOpening())!).state, { ...(p.state as JsonObject), v: 3, new: { value: 4 } });
});

test('V09: opening replaces a non-object with a new object and never seeds an already existing object', async () => {
    const host = hostAt(), bundle = card();
    bundle.definition.initial.common = { subject: { input: 2 }, existing: { input: 5 } };
    bundle.definition.scopes = {
        subject: { at: ['common', 'subject'], use: { init: [{ path: ['seed'], value: { get: ['input'] } }] } },
        existing: { at: ['common', 'existing'], use: { init: [{ path: ['seed'], value: { get: ['input'] } }] } },
    };
    bundle.definition.openings![1].common = { subject: { input: 8 }, existing: { input: 6 } };
    const before = fixture().saved();
    host.load({ ...before, state: structuredClone(bundle.definition.initial) });
    accepted(await host.service.enable(bundle));
    await host.select(1);
    const native = host.saved();
    (native.state as JsonObject).common = { subject: null, existing: { input: 5 } };
    host.load(native);
    const p = host.saved().state as JsonObject;
    accepted((await host.service.initializeOpening())!);
    const loaded = reopen(host, 1);
    const c = loaded.saved().state as JsonObject;
    assert.deepEqual(c.common, { subject: { input: 8, seed: 8 }, existing: { input: 6 } });
    assertReceipt(p, c, loaded.saved().records[0].entries.at(-1)!);
});

test('V09: structural replacement revokes only the displaced template seed eligibility across reload', async () => {
    const host = hostAt(), bundle = card();
    bundle.definition.initial.common = { changed: { input: 5 }, retained: { input: 5 } };
    const definition = { init: [{ path: ['seed'], value: { get: ['input'] } }] };
    bundle.definition.scopes = {
        changed: { at: ['common', 'changed'], use: definition },
        retained: { at: ['common', 'retained'], use: definition },
    };
    accepted(await host.service.enable(bundle));
    await host.select(1);
    const replaced = [{ op: 'set', path: ['common', 'changed'], value: { input: 5 } }];
    assert.deepEqual(accepted(await host.service.preview(replaced)).changes, []);
    accepted(await host.service.apply(replaced));
    const loaded = reopen(host, 1);
    const start = loaded.saved().state as JsonObject;
    assert.deepEqual(start.common, { changed: { input: 5 }, retained: { input: 5 } });
    const result = accepted((await loaded.service.initializeOpening())!);
    assert.deepEqual((result.state as JsonObject).common, { changed: { input: 5 }, retained: { input: 5, seed: 5 } });
    assertReceipt(start, result.state as JsonObject, reopen(loaded, 1).saved().records[0].entries.at(-1)!);
});

test('V11: a new public root cannot borrow a field only available in the selected greeting', async () => {
    const host = hostAt(), bundle = card();
    accepted(await host.service.enable(bundle));
    await host.select(1);
    const p = host.saved();
    bundle.definition.initial.new = {};
    bundle.definition.openings![1] = { v: 3, common: { greetingOnly: 4 } };
    bundle.definition.scopes = { fresh: { at: ['new'], use: { init: [{ path: ['seed'], value: { get: { of: 'root', path: ['common', 'greetingOnly'] } } }] } } };
    host.setCard(bundle);
    const failed = (await host.service.initializeOpening())!;
    assert.equal(failed.ok, false);
    assert.equal(failed.diagnostics[0].code, 'json');
    assert.deepEqual(failed.diagnostics[0].path, ['new', 'seed']);
    assert.deepEqual(host.saved().state, p.state);
    assert.deepEqual(host.saved().history, p.history);
    assert.deepEqual(host.saved().records, p.records);
});

function seedCard() {
    const bundle = card();
    bundle.definition.initial.common = { changed: { input: 5 }, retained: { input: 6 } };
    const use = { init: [{ path: ['seed'], value: { get: ['input'] } }] };
    bundle.definition.scopes = {
        changed: { at: ['common', 'changed'], use }, retained: { at: ['common', 'retained'], use },
    };
    return bundle;
}
const replaceSeedOwner = [{ op: 'set', path: ['common', 'changed'], value: { input: 5 } }];
const changeScalar = [{ op: 'inc', path: ['common', 'retained', 'input'], delta: 1 }];
const seedValues = (state: unknown) => {
    const value = state as { common: Record<string, { seed?: number }> };
    return [value.common.changed.seed, value.common.retained.seed];
};

for (const method of ['undo', 'rollback', 'replace', 'legacy'] as const) {
    test(`V09: ${method} restores only proven initialization eligibility`, async () => {
        const host = hostAt();
        accepted(await host.service.enable(seedCard()));
        await host.select(1);
        const first = accepted(await host.service.apply(replaceSeedOwner));
        assert.equal(first.receipt!.delta, null);
        const loaded = reopen(host, 1);
        if (method === 'legacy') {
            const saved = loaded.saved();
            delete saved.records[0].entries[0].openingSeeds;
            loaded.load(saved);
        }
        if (method === 'replace') {
            const before = loaded.saved();
            accepted(await loaded.service.preview([], { replace: true }));
            assert.deepEqual(loaded.saved(), before);
            accepted(await loaded.service.apply(changeScalar, { replace: true }));
        } else if (method === 'rollback') {
            accepted(await loaded.service.rollback());
        } else {
            accepted(await loaded.service.undo());
        }
        const result = accepted((await reopen(loaded, 1).service.initializeOpening())!);
        assert.deepEqual(seedValues(result.state), method === 'legacy' ? [undefined, 6] : [5, method === 'replace' ? 7 : 6]);
    });
}

test('V09: same-address zero-delta receipts release eligibility only when the last active write is removed', async () => {
    const host = hostAt();
    accepted(await host.service.enable(seedCard()));
    await host.select(1);
    const start = host.saved().state;
    for (let i = 0; i < 2; i++) {assert.equal(accepted(await host.service.apply(replaceSeedOwner)).receipt!.delta, null);}
    const loaded = reopen(host, 1);
    accepted(await loaded.service.undo());
    assert.deepEqual(loaded.saved().state, start);
    assert.deepEqual(seedValues(accepted((await reopen(loaded, 1).service.initializeOpening())!).state), [undefined, 6]);
    accepted(await loaded.service.undo());
    assert.deepEqual(seedValues(accepted((await reopen(loaded, 1).service.initializeOpening())!).state), [5, 6]);
});

const hostSource = ts.transpileModule(readFileSync(new URL('../runtime/host.ts', import.meta.url), 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText.replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '');

function liveHost(saved?: { chat: ChatMessage[]; chatMetadata: Record<string, unknown> }) {
    const ctx = { chat: saved?.chat ?? [{ swipe_id: 0, swipes: ['start', 'next'], swipe_info: [{}, {}] }],
        chatMetadata: saved?.chatMetadata ?? {}, chatId: 'seed-history', characterId: 0,
        characters: [{ name: 'test', chat: 'test', avatar: 'test.png', data: { extensions: { [CARD_EXTENSION]: seedCard() } } }],
        saveChat: async () => {}, };
    const env = { getContext: () => ctx, getRequestHeaders: () => ({}), CHAT_KEY, CARD_EXTENSION, clone, equal, reject,
        recordResult, isOpeningReceipt, captureReplyVersion, leaveReplyVersion, decodeBundle, createSaveQueue, readVariables, writeVariables, migrateHistoryV2,
        fetch: async () => ({ ok: true, json: async () => [{ chat_metadata: clone(ctx.chatMetadata) }] }), };
    const factory = runInNewContext(`${hostSource}\ncreateHostAdapter`, env) as typeof createHostAdapter;
    const adapter = factory(), service = createSettlementService(adapter);
    async function restoreHost(kind: 'delete' | 'swipe', index?: number) {
        const change = adapter.selectionChange(kind, index);
        await service.restoreSelection(change.previous, change.next, { check: change.historical });
    }
    return { ctx, adapter, service, restoreHost, saved: () => JSON.parse(JSON.stringify({ chat: ctx.chat, chatMetadata: ctx.chatMetadata })) as NonNullable<typeof saved> };
}

test('V09: host swipes and tail deletion rebase zero-delta eligibility across reload', async () => {
    const first = liveHost();
    accepted(await first.service.enable());
    first.ctx.chat[0].swipe_id = 1;
    await first.restoreHost('swipe', 0);
    first.ctx.chat.push({ swipe_id: 0, swipes: ['write', 'none'], swipe_info: [{}, {}] });
    accepted(await first.service.apply(replaceSeedOwner));
    first.ctx.chat.push({ swipe_id: 0, swipes: ['again', 'none'], swipe_info: [{}, {}] });
    accepted(await first.service.apply(replaceSeedOwner));
    const host = liveHost(first.saved());
    const start = host.adapter.capture().state;
    assert.equal(host.adapter.capture(1).records[2].entries[0].delta, null);
    host.ctx.chat[1].swipe_id = 1;
    await host.restoreHost('swipe', 1);
    assert.deepEqual(host.adapter.capture().state, start);
    assert.deepEqual(clone(host.adapter.capture(1, [], 'replace').rollback!.targets), [
        { index: 1, current: false, alternatives: true }, { index: 2, current: true, alternatives: false },
    ]);
    host.ctx.chat[1].swipe_id = 0;
    await host.restoreHost('swipe', 1);
    host.ctx.chat.pop();
    await host.restoreHost('delete');
    const withoutTail = liveHost(host.saved());
    withoutTail.ctx.chat.pop();
    await withoutTail.restoreHost('delete');
    assert.deepEqual(seedValues(accepted((await withoutTail.service.initializeOpening())!).state), [5, 6]);
    const laterOnly = liveHost(first.saved());
    laterOnly.ctx.chat[1].swipe_id = 1;
    await laterOnly.restoreHost('swipe', 1);
    const reloaded = liveHost(laterOnly.saved());
    reloaded.ctx.chat.splice(1);
    await reloaded.restoreHost('delete');
    assert.deepEqual(seedValues(accepted((await reloaded.service.initializeOpening())!).state), [5, 6]);
});
