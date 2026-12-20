import test from 'node:test';
import assert from 'node:assert/strict';
import { accepted, fixture } from './fixture.js';
import { compileDefinition } from '../definition/compile.js';
import { initialize } from '../engine/settle.js';
import { getAt } from '../engine/data.js';
import type { Bundle, Effect, JsonObject, Receipt } from '../types.js';

function card(): Bundle {
    return { definition: {
        format: 1, name: 'Opening party', updates: ['after'],
        schema: { type: 'object', properties: { world: { type: 'object', properties: {
            coins: { type: 'integer' }, team: { type: 'array', items: { type: 'object', properties: {
                gear: { type: 'integer', minimum: 1 }, hp: { type: 'integer' },
            } } },
        } }, bonusCoins: { type: 'integer' } } },
        initial: { world: { coins: 30, team: [] } }, openings: [{}, {}],
        rules: [], actions: [], access: [], constraints: [], functions: {}, views: {},
        scopes: { team: { items: ['world', 'team'], use: { init: [{ path: ['hp'], value: { get: ['gear'] } }] } } },
    }, functions: {} };
}

function openings(host = fixture()) {
    let active = 0;
    const capture = host.adapter.capture;
    host.adapter.capture = index => ({ ...capture(index), openingIndex: active });
    return {
        host,
        async select(opening: number, entries: Receipt[] = []) {
            const saved = host.saved();
            active = opening;
            host.load({ ...saved, records: [{ entries }] });
            await host.service.restoreSelection(saved.records[0].entries, entries);
        },
    };
}

// Coins are common native progress even when a new party template needs a seed;
// a declared seed whose value is already supplied must not claim any state.
test('changing or restoring greetings preserves unrelated progress under the same root', async () => {
    for (const supplied of [false, true]) {
        const bundle = card(), { host, select } = openings();
        bundle.definition.initial.world = { coins: 30, team: [{ gear: 100, ...(supplied ? { hp: 70 } : {}) }, { gear: 25, hp: 17, coins: 20 }] };
        const start = accepted(await host.service.enable(bundle));
        assert.equal(getAt(start.state, ['world', 'team', '0', 'hp']), supplied ? 70 : 100);
        const saved = host.saved();
        const state = saved.state as { world: { coins: number; team: JsonObject[] } };
        state.world.coins = 88;
        state.world.team[1].coins = 50;
        host.load(saved);
        await select(1);
        const alternate = accepted((await host.service.initializeOpening())!);
        assert.deepEqual(alternate.state, { world: { coins: 88, team: [{ gear: 100, hp: supplied ? 70 : 100 }, { gear: 25, hp: 17, coins: 50 }] } });
        await select(0, saved.records[0].entries);
        assert.equal(await host.service.initializeOpening(), undefined);
        const after = host.saved();
        const reopened = fixture(); reopened.load(JSON.parse(JSON.stringify(after)));
        assert.deepEqual(accepted(await reopened.service.inspect()).state, alternate.state);
    }
});

test('a fixed member awaiting a birth value retains its own unrelated coins through failure and reload', async () => {
    const bundle = card(), { host, select } = openings();
    bundle.definition.initial.world = { leader: { gear: 100, coins: 30 } };
    const init: Effect[] = [{ path: ['hp'], value: { get: ['gear'] } }];
    bundle.definition.scopes = { leader: { at: ['world', 'leader'], use: { init } } };
    bundle.definition.openings![1] = { world: { leader: { gear: 'missing' } } };
    bundle.definition.constraints = [{ id: 'health', description: 'Health is a number.',
        test: { op: 'gte', args: [{ get: ['world', 'leader', 'hp'] }, { literal: 0 }] } }];
    accepted(await host.service.enable(bundle));
    const first = host.saved();
    const state = first.state as { world: { leader: JsonObject } };
    state.world.leader.coins = 88;
    host.load(first);
    await select(1);
    const failed = (await host.service.initializeOpening())!;
    assert.equal(failed.ok, false);
    const persisted = JSON.parse(JSON.stringify(host.saved()));
    assert.deepEqual(persisted.state, { world: { leader: { gear: 100, coins: 88 } } });

    const reopened = openings();
    reopened.host.load(persisted);
    await reopened.select(1);
    bundle.definition.openings![1] = { world: { leader: { gear: 75 } } };
    init.push({ path: ['mp'], value: { literal: 10 } });
    reopened.host.setCard(bundle);
    const retry = accepted((await reopened.host.service.initializeOpening())!);
    assert.deepEqual(retry.state, { world: { leader: { gear: 75, coins: 88, hp: 75 } } });
    await reopened.select(0, first.records[0].entries);
    assert.deepEqual(accepted(await reopened.host.service.inspect()).state, { world: { leader: { gear: 100, coins: 88, hp: 100 } } });
});

// Overlay a new array at an existing address: every supplied slot is a new
// member, whereas returning to the saved array neither reseeds nor modifies it.
test('full opening array replacement initializes every new slot, not old members', async () => {
    const bundle = card(), { host, select } = openings();
    const original: JsonObject = { world: { coins: 88, team: [{ gear: 100, hp: 70 }, { gear: 25 }] } };
    bundle.definition.openings![1] = { world: { team: [{ gear: 100 }, { gear: 75 }, { gear: 60, hp: 0 }] } };
    host.load({ state: original, records: [{ entries: [] }] });
    accepted(await host.service.enable(bundle));
    const first = host.saved().records[0].entries;
    await select(1);
    const preview = accepted(await initialize(compileDefinition(bundle), { opening: 1 }));
    const enabled = accepted((await host.service.initializeOpening())!);
    assert.deepEqual(getAt(enabled.state, ['world', 'team']), getAt(preview.state, ['world', 'team']));
    assert.deepEqual(enabled.state, { world: { coins: 88, team: [{ gear: 100, hp: 100 }, { gear: 75, hp: 75 }, { gear: 60, hp: 0 }] } });
    await select(0, first);
    assert.deepEqual(accepted(await host.service.inspect()).state, original);
});

// Card updates can change future birth values but must not repair or reset a saved member.
test('opening overlays keep old keyed members and initialize only the new one', async () => {
    const bundle = card(), { host, select } = openings();
    bundle.definition.initial.world = { coins: 30, roster: { elder: { gear: 150, hp: 70 }, missing: { gear: 50 } } };
    delete bundle.definition.scopes;
    accepted(await host.service.enable(bundle));
    const first = host.saved().records[0].entries;
    bundle.definition.scopes = { roster: { each: ['world', 'roster'], use: {
        init: [{ path: ['hp'], value: { get: ['gear'] } }],
    } } };
    bundle.definition.openings![1] = { world: { roster: { elder: { gear: 200 }, recruit: { gear: 110 } } } };
    host.setCard(bundle);
    await select(1);
    const next = accepted((await host.service.initializeOpening())!);
    assert.deepEqual(getAt(next.state, ['world', 'roster']), {
        elder: { gear: 200, hp: 70 }, missing: { gear: 50 }, recruit: { gear: 110, hp: 110 },
    });
    await select(0, first);
    assert.deepEqual(accepted(await host.service.inspect()).state, bundle.definition.initial);
});

// Initializing a new greeting is atomic even after a card update. A previously
// recorded greeting is restored by receipt, not the edited seed or schema.
test('a failed updated opening keeps common progress; retry and reload preserve recorded starts', async () => {
    const bundle = card(), { host, select } = openings();
    bundle.definition.openings![0] = { world: { team: [{ gear: 80 }] } };
    accepted(await host.service.enable(bundle));
    const saved = host.saved();
    (saved.state as { world: JsonObject }).world.coins = 88;
    host.load(saved);
    bundle.definition.initial.bonusCoins = 10;
    bundle.definition.openings![0] = { world: { team: [{ gear: 99 }] } };
    bundle.definition.openings![1] = { world: { team: [{ gear: 0 }] } };
    host.setCard(bundle);
    await select(1);
    const beforeFailure = host.saved();
    const skipped = (await host.service.initializeOpening())!;
    assert.equal(skipped.ok, false);
    assert.equal(skipped.diagnostics[0].code, 'state-schema');
    assert.deepEqual(host.saved(), beforeFailure);
    assert.deepEqual(beforeFailure.state, { world: { coins: 88, team: [] } });

    const reloaded = openings();
    reloaded.host.load(JSON.parse(JSON.stringify(beforeFailure)));
    await reloaded.select(1);
    bundle.definition.openings![1] = { world: { team: [{ gear: 75 }] } };
    reloaded.host.setCard(bundle);
    const retried = accepted((await reloaded.host.service.initializeOpening())!);
    assert.deepEqual(retried.state, { world: { coins: 88, team: [{ gear: 75, hp: 75 }] }, bonusCoins: 10 });
    const second = reloaded.host.saved().records[0].entries;
    await reloaded.select(0, saved.records[0].entries);
    assert.equal(await reloaded.host.service.initializeOpening(), undefined);
    assert.deepEqual(accepted(await reloaded.host.service.inspect()).state, { world: { coins: 88, team: [{ gear: 80, hp: 80 }] }, bonusCoins: 10 });
    await reloaded.select(1, second);
    assert.deepEqual(accepted(await reloaded.host.service.inspect()).state, retried.state);
});
