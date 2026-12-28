import assert from 'node:assert/strict';
import test from 'node:test';
import { createMemorySession } from '../maintenance/session.js';
import { commitMemorySession } from '../maintenance/commit.js';
import { editMemoryBatch, restoreMaintenance } from '../maintenance/domain.js';
import { validateMaintenanceReceipt } from '../maintenance/history.js';
import { createSummaryBaseline, createSummaryBatch } from '../data/summary-history.js';
import { buildSummaryUndo, applySummaryUndo } from '../data/summary-undo.js';
import { joinedEventPatch, maintenanceFixture } from './fixtures/memory-maintenance.js';
import { captureDreamEventSource, bindDreamEventSource, DREAM_EVENT_SOURCE_KEY } from '../dream/event-source.js';

function fixture() {
    const current = maintenanceFixture();
    current.store = { json: current.json, lastSummarizedMesId: current.cutoff,
        summaryHistory: [createSummaryBaseline(current.cutoff)] };
    const session = createMemorySession(current);
    let writes = 0;
    const ports = { read: () => current, async commit(next, _previous, _impact, validate) {
        validate(); writes++;
        current.store = next.storySummary; current.json = next.storySummary.json;
        current.atoms = next.stateAtoms; current.l0Index = next.l0Index;
        return next;
    } };
    return { current, session, ports, get writes() { return writes; } };
}
const edit = (key, o) => ({ kind: 'edit', collection: 'facts', key, patch: { o } });
const readFact = (session, key, current) => session.runTool('ReadMemory', { collection: 'facts', key }, current).items[0].value;
const save = h => commitMemorySession(h.session, { runId: 'staged-task', calls: [], mode: 'auto' }, h.ports);

// A normal reply can attach a source while the assistant edits an event.
// Both writes must survive the final save (cost: missing dream or lost edit).
test('dream identity added after a staged edit survives without a story conflict', async () => {
    const h = fixture();
    h.session.initial();
    h.session.runTool('EditMemory', { edits: [{ kind: 'edit', collection: 'events', key: 'evt-1', patch: { title: '项链误会' } }] });
    h.session.runTool('CompleteMaintenance', { from: 1, to: 24 });
    const event = h.current.json.events[0];
    const { id } = bindDreamEventSource(captureDreamEventSource(event), event, event);
    const saved = await save(h);
    assert.equal(saved.current.json.events[0][DREAM_EVENT_SOURCE_KEY], id);
    assert.equal(saved.current.json.events[0].title, '项链误会');
    assert.deepEqual(saved.ranges.pending, []);
    const projected = createMemorySession(h.current).runTool('ReadMemory', { collection: 'events', key: event.id });
    assert.equal(Object.hasOwn(projected.items[0].value, DREAM_EVENT_SOURCE_KEY), false);
});

test('undo preserves a newer dream binding, but refuses to overwrite a player edit', async () => {
    const h = fixture(), before = structuredClone(h.current.json);
    h.session.runTool('EditMemory', { edits: [{ kind: 'edit', collection: 'events', key: 'evt-1', patch: { title: '项链误会' } }] });
    const saved = await save(h);
    const json = structuredClone(saved.current.json), event = json.events[0];
    const undos = [buildSummaryUndo(before, json),
        { version: 1, previousEvents: before.events, generatedEvents: structuredClone(json.events) }];
    const { id } = bindDreamEventSource(captureDreamEventSource(event), event, event);
    const restore = () => restoreMaintenance({ json, atoms: [] }, saved.receipts).json;
    for (const restored of [restore(), ...undos.map(undo => applySummaryUndo(json, undo))]) {
        assert.deepEqual(restored.events[0], { ...before.events[0], [DREAM_EVENT_SOURCE_KEY]: id });
    }
    event.title = '玩家改的标题';
    assert.throws(restore, { code: 'conflict' });
    for (const undo of undos) assert.equal(applySummaryUndo(json, undo), null);
});

// A successful review and work that arrived during it are independent. Mixing
// them either charges for another model turn or marks unseen anchors as reviewed.
for (const mode of ['auto', 'chat']) for (const timing of ['before', 'after']) test(`${mode}: an anchor arriving ${timing} declaration belongs to the next run`, async () => {
    const h = fixture();
    h.session.initial();
    h.session.runTool('EditMemory', { edits: [edit('f-1', 'keep')] });
    const append = () => { h.current.atoms = [...h.current.atoms, { ...h.current.atoms[0], floor: 9, atomId: 'later' }]; };
    if (timing === 'before') append();
    const result = h.session.runTool('CompleteMaintenance', { from: 1, to: 24 }, h.current);
    assert.deepEqual(result.task.pending, []);
    if (timing === 'after') append();
    h.session.conclude({ status: 'completed' });
    const saved = await commitMemorySession(h.session, { runId: 'first', mode }, h.ports);
    assert.equal(saved.current.json.facts[0].o, 'keep');
    assert.equal(saved.current.atoms.at(-1).atomId, 'later');
    assert.deepEqual(saved.ranges.pending, [{ from: 10, to: 10 }]);
    assert.equal(saved.outcome.status, 'completed');
    const next = createMemorySession(h.current);
    assert.deepEqual(next.task().pending, saved.ranges.pending);
    next.runTool('CompleteMaintenance', { from: 10, to: 10 }, h.current);
    assert.deepEqual((await save({ ...h, session: next })).ranges.pending, []);
});

test('a task stages multiple edits and completions, reads its draft, then commits once with reversible receipts', async () => {
    const h = fixture(), before = structuredClone({ json: h.current.json, atoms: h.current.atoms });
    h.session.initial();
    assert.equal(h.session.runTool('EditMemory', { edits: [edit('f-1', 'first revision')] }, h.current).status, 'staged');
    assert.equal(readFact(h.session, 'f-1', h.current).o, 'first revision');
    h.session.runTool('EditMemory', { edits: [edit('f-1', 'final revision'), edit('f-2', 'independent edit')] }, h.current);
    const completion = h.session.runTool('CompleteMaintenance', { from: 1, to: 12 }, h.current);
    assert.deepEqual(completion.task.completed, [{ from: 1, to: 12 }]);
    h.session.runTool('CompleteMaintenance', { from: 13, to: 24 }, h.current);
    h.session.conclude({ status: 'completed', summary: 'done' });
    assert.equal(h.writes, 0);
    assert.deepEqual({ json: h.current.json, atoms: h.current.atoms }, before);
    assert.equal(h.session.savedCount, 0);
    assert.equal(h.session.stagedCount, 3);
    assert.deepEqual(h.session.task().completed, []);
    assert.deepEqual(h.session.task({ includeStaged: true }).pending, []);
    const saved = await save(h);
    assert.equal(h.writes, 1);
    saved.receipts.forEach(validateMaintenanceReceipt);
    assert.equal(saved.receipt.outcome.status, 'completed');
    assert.deepEqual(saved.ranges.pending, []);
    assert.equal(h.current.json.facts[0].o, 'final revision');
    assert.equal(h.current.json.facts[1].o, 'independent edit');
    assert.deepEqual(restoreMaintenance({ json: h.current.json, atoms: h.current.atoms }, saved.receipts), before);
    h.session.acknowledge(saved); h.session.acknowledge(saved);
    assert.equal(h.session.savedCount, 3);
    assert.equal(h.session.runTool('CompleteMaintenance', { from: 1, to: 24 }, h.current).status, 'unchanged');
    assert.equal(h.session.hasPending, false);
});

test('an invalid later edit batch cannot mutate published memory or erase earlier staged work', () => {
    const h = fixture(), before = structuredClone(h.current.json);
    h.session.runTool('EditMemory', { edits: [edit('f-1', 'retained')] }, h.current);
    const result = h.session.runTool('EditMemory', { edits: [edit('f-2', 'must not survive'), edit('missing', 'invalid')] }, h.current);
    assert.equal(result.status, 'needs_fix');
    assert.equal(readFact(h.session, 'f-1').o, 'retained');
    assert.equal(readFact(h.session, 'f-2').o, before.facts[1].o);
    assert.equal(h.session.stagedCount, 1);
    assert.deepEqual(h.current.json, before);
});

test('the final commit rebases unrelated current changes and preserves later anchors', async () => {
    const h = fixture();
    h.session.runTool('EditMemory', { edits: [edit('f-1', 'draft')] }, h.current);
    h.current.json = { ...h.current.json, facts: h.current.json.facts.map(fact => fact.id === 'f-2' ? { ...fact, o: 'external' } : fact) };
    h.current.store = { ...h.current.store, json: h.current.json };
    h.current.atoms = [...h.current.atoms, { ...h.current.atoms[0], atomId: 'later-anchor', floor: h.current.cutoff + 1 }];
    const saved = await save(h);
    assert.equal(saved.current.json.facts[0].o, 'draft');
    assert.equal(saved.current.json.facts[1].o, 'external');
    assert.equal(saved.current.atoms.at(-1).atomId, 'later-anchor');
});

for (const inPlace of [false, true]) test(`the saved patch wins on its field and keeps current siblings (in-place: ${inPlace})`, async () => {
    const h = fixture(), { session, current } = h;
    const target = { collection: 'events', key: 'evt-1' };
    session.initial();
    current.json.events[0].title = '玩家先改';
    assert.equal(session.runTool('EditMemory', { edits: [
        edit('f-3', current.json.facts[2].o), { kind: 'edit', ...target, patch: { title: '助手标题' } },
    ] }, current).changed, 1);
    const player = { ...current.json.events[0], title: '玩家又改', summary: '玩家新正文。(#17-20)' };
    if (inPlace) Object.assign(current.json.events[0], player);
    else current.store.json = current.json = { ...current.json, events: [player, ...current.json.events.slice(1)] };
    const view = session.runTool('ReadMemory', target, current).items[0].value;
    assert.equal(view.title, '助手标题');
    assert.equal(view.summary, player.summary);
    session.runTool('CompleteMaintenance', { from: 1, to: 24 }, current);
    const saved = await save(h);
    assert.equal(h.writes, 1);
    assert.deepEqual(current.json.events[0], { ...player, title: '助手标题' });
    assert.deepEqual(saved.receipt.operations[0].changes[0].before, player);
    assert.deepEqual(restoreMaintenance(current, saved.receipts).json.events[0], player);
    assert.deepEqual(saved.ranges.pending, []);
});

test('a deleted target withdraws dependent rename edits but retains independent changes', async () => {
    const h = fixture();
    const original = typeof h.current.json.characters.main[0] === 'string' ? h.current.json.characters.main[0] : h.current.json.characters.main[0].name;
    h.session.runTool('ReadMemory', { collection: 'characters', key: original }, h.current);
    h.session.runTool('EditMemory', { edits: [{ kind: 'edit', collection: 'characters', key: original, patch: { name: 'draft-name' } }, edit('f-1', 'keep')] }, h.current);
    h.session.runTool('EditMemory', { edits: [{ kind: 'edit', collection: 'characters', key: 'draft-name', patch: { name: 'second-draft-name' } }] }, h.current);
    h.current.json = { ...h.current.json, characters: { ...h.current.json.characters, main: h.current.json.characters.main.slice(1) } };
    h.current.store = { ...h.current.store, json: h.current.json };
    h.session.conclude({ status: 'completed' });
    const saved = await save(h);
    assert.equal(saved.current.json.facts[0].o, 'keep');
    assert.equal(saved.current.json.characters.main.some(value => ['draft-name', 'second-draft-name', original].includes(typeof value === 'string' ? value : value.name)), false);
});

test('uncertain persistence retains one prepared result and its receipts for confirmation without another write', async () => {
    const h = fixture();
    h.session.runTool('EditMemory', { edits: [edit('f-1', 'saved but receipt delayed')] }, h.current);
    const commit = h.ports.commit;
    h.ports.commit = async (...args) => { await commit(...args); throw Object.assign(new Error('offline'), { uncertain: true }); };
    let failure;
    const calls = [{ turn: 1, stage: 'tools' }];
    try { await commitMemorySession(h.session, { runId: 'staged-task', calls }, h.ports); } catch (error) { failure = error; }
    calls[0].stage = 'recovery'; calls.push({ turn: 2, stage: 'request' });
    assert.deepEqual(failure.commitResult.receipt.calls, [{ turn: 1, stage: 'tools' }]);
    assert.ok(failure.commitResult);
    assert.deepEqual(failure.receiptIds, failure.commitResult.receipts.map(receipt => receipt.id));
    assert.equal(h.session.savedCount, 0);
    assert.equal(h.session.hasPending, true);
    h.session.acknowledge(failure.commitResult);
    assert.equal(h.session.savedCount, 1);
    assert.equal(h.writes, 1);
});

test('a ten-thousand-record session reads only requested record bodies and bounded opening content', () => {
    const reads = new Map();
    const facts = Array.from({ length: 10000 }, (_, index) => ({ id: `f-${String(index).padStart(5, '0')}`, s: `subject-${index}`, p: 'location',
        get o() { reads.set(index, (reads.get(index) || 0) + 1); return 'large content '.repeat(2000); } }));
    const current = { chatId: 'large', chat: [], json: { facts }, atoms: [], l0Index: { byFloor: {} }, cutoff: 9999,
        store: { summaryHistory: [createSummaryBaseline(9999)], lastSummarizedMesId: 9999 } };
    const session = createMemorySession(current);
    assert.equal(reads.size, 0);
    const opening = session.initial(1000);
    assert.ok(reads.size <= 1);
    assert.equal(opening.memoryDirectory.find(item => item.collection === 'facts').total, 10000);
    const page = session.runTool('ReadMemory', { collection: 'facts', key: 'f-09999' }, current);
    assert.equal(page.items.length, 1);
    assert.equal(page.items[0].key, 'f-09999');
    assert.ok(reads.size <= 2);
});

test('a narrow source read does not inspect the other ten thousand floor bodies', () => {
    let reads = 0;
    const h = fixture();
    h.current.chat = Array.from({ length: 10000 }, () => ({ is_user: false, get mes() { reads++; return 'body'; } }));
    h.session.runTool('ReadSource', { floor: 2 }, h.current);
    assert.equal(reads, 1);
});

test('automatic opening retains pending backlog and preceding continuity without cloning record bodies', () => {
    const h = fixture();
    h.current.cutoff = 8;
    h.current.json = { facts: [2, 5, 8].map(end => ({ id: `f-${end}`, s: `subject-${end}`, p: 'location', o: 'known', _addedAt: end })) };
    h.current.store = { json: h.current.json, lastSummarizedMesId: 8, summaryHistory: [
        createSummaryBatch(-1, 2, { version: 1 }), createSummaryBatch(2, 5, { version: 1 }), createSummaryBatch(5, 8, { version: 1 }),
    ] };
    h.current.store.summaryHistory[0].maintenance.push({ completion: { from: 1, to: 3 } });
    const session = createMemorySession({ ...h.current, start: 6, atoms: [] });
    const opening = session.initial();
    assert.deepEqual(opening.task.pending, [{ from: 4, to: 9 }]);
    assert.deepEqual(opening.task.contextRanges, [{ from: 1, to: 3 }]);
    assert.deepEqual(opening.memory.map(record => record.key), ['f-2', 'f-5', 'f-8']);
});

test('domain edits share untouched branches and do not inspect untouched large values', () => {
    let reads = 0;
    const input = { json: { facts: [{ id: 'target', s: 'a', p: 'location', o: 'old' },
        { id: 'unrelated', s: 'b', p: 'location', get o() { reads++; throw new Error('unrelated body read'); } }],
    events: [], characters: { main: ['a'] } }, atoms: [] };
    const result = editMemoryBatch(input, [edit('target', 'new')], 10);
    assert.equal(reads, 0);
    assert.equal(input.json.facts[0].o, 'old');
    assert.equal(result.memory.json.facts[0].o, 'new');
    assert.equal(result.memory.json.facts[1], input.json.facts[1]);
    assert.equal(result.memory.json.characters, input.json.characters);
    assert.equal(result.memory.atoms, input.atoms);
});

for (const reverse of [false, true]) test(`atomic reference repair validates the final batch (reverse order: ${reverse})`, () => {
    const sample = maintenanceFixture().json.events[0];
    const memory = { json: { events: [{ ...sample, id: 'first', causedBy: [] }, { ...sample, id: 'second', causedBy: ['first'] }] }, atoms: [] };
    const before = structuredClone(memory);
    const commands = [{ kind: 'delete', collection: 'events', key: 'first' },
        { kind: 'edit', collection: 'events', key: 'second', patch: { causedBy: [] } }];
    if (reverse) commands.reverse();
    const result = editMemoryBatch(memory, commands, 23);
    assert.deepEqual(memory, before);
    assert.deepEqual(result.memory.json.events.map(event => [event.id, event.causedBy]), [['second', []]]);
    assert.throws(() => editMemoryBatch(memory, [{ kind: 'delete', collection: 'events', key: 'first' }], 23), { code: 'invalid_reference' });
    assert.deepEqual(memory, before);
});

test('deep valid event references do not overflow the JavaScript call stack', () => {
    const events = Array.from({ length: 10000 }, (_, index) => ({ id: `e-${index}`, causedBy: index < 9999 ? [`e-${index + 1}`] : [] }));
    const memory = { json: { events, facts: [{ id: 'target', s: 'a', p: 'location', o: 'old' }] }, atoms: [] };
    const result = editMemoryBatch(memory, [edit('target', 'new')], 9999);
    assert.equal(result.memory.json.events, events);
    assert.equal(result.memory.json.facts[0].o, 'new');
});

test('repeated completion leaves intervening additions and player changes untouched', async () => {
    const h = fixture(), { session, current } = h;
    const range = { from: 1, to: 24 };
    readFact(session, 'f-1', current);
    session.runTool('CompleteMaintenance', range);
    current.json.facts[0].o = 'player';
    current.json.facts.push({ id: 'new-fact', s: 'new', p: 'location', o: 'new record' });
    assert.equal(session.runTool('CompleteMaintenance', range, current).status, 'unchanged');
    const saved = await save(h);
    assert.equal(current.json.facts[0].o, 'player');
    assert.equal(current.json.facts.at(-1).o, 'new record');
    assert.equal(saved.receipts.length, 1);
    assert.deepEqual(saved.receipt.operations, []);
    assert.deepEqual(saved.ranges.pending, []);
});

test('read-only calls stay clean and their returned values cannot mutate published data', () => {
    const h = fixture(), before = structuredClone(h.current.json);
    const value = readFact(h.session, 'f-1', h.current); value.o = 'caller mutation';
    h.session.runTool('ReadSource', { floor: 2 }, h.current);
    assert.equal(h.session.hasPending, false);
    assert.equal(h.session.savedCount, 0);
    assert.deepEqual(h.current.json, before);
});

for (const name of ['EditMemory', 'CompleteMaintenance']) test(`${name} rejects replaced generation history before staging`, () => {
    const h = fixture();
    h.current.store = { ...h.current.store, summaryHistory: [createSummaryBatch(-1, h.current.cutoff, { version: 1 })] };
    assert.throws(() => h.session.runTool(name, name === 'EditMemory' ? { edits: [edit('f-1', 'invalid owner')] } : { from: 1, to: 24 }, h.current), { code: 'conflict' });
    assert.equal(h.session.hasPending, false);
});

// Acceptance: losing the reviewed history cannot silently consume completion or
// outcome-only submissions (cost: false persisted progress).
for (const complete of [false, true]) test(`replaced history rejects final ${complete ? 'completion' : 'outcome-only'} submission`, async () => {
    const h = fixture();
    if (complete) h.session.runTool('CompleteMaintenance', { from: 1, to: 24 }, h.current);
    h.session.conclude({ status: 'completed', summary: 'done' });
    h.current.store = { ...h.current.store, summaryHistory: [createSummaryBatch(-1, h.current.cutoff, { version: 1 })] };
    await assert.rejects(save(h), { code: 'conflict' });
    assert.equal(h.writes, 0);
    assert.deepEqual(h.current.store.summaryHistory[0].maintenance, []);
});

test('a repeated completion cannot absorb new work or overwrite regenerated anchors', async () => {
    const h = fixture(), { current, session } = h;
    const range = { from: 1, to: 24 };
    const key = current.atoms[0].atomId;
    const edit = session.runTool('EditMemory', { edits: [{ kind: 'edit', collection: 'anchors', key, patch: { semantic: 'old draft' } }] });
    assert.equal(edit.status, 'staged');
    session.runTool('CompleteMaintenance', range, current);
    current.atoms = [{ ...current.atoms[0], semantic: 'new extraction' }, ...current.atoms.slice(1)];
    current.l0Index.byFloor[1] = { ...current.l0Index.byFloor[1], updatedAt: 50 };
    assert.equal(session.runTool('CompleteMaintenance', range, current).status, 'unchanged');
    session.conclude({ status: 'completed' });
    const saved = await save(h);
    assert.equal(saved.current.atoms[0].semantic, 'new extraction');
    assert.equal(saved.outcome.status, 'completed');
    assert.deepEqual(saved.ranges.pending, [{ from: 2, to: 2 }]);
});

test('long reads use consecutive offsets and restart from the current version after a change', () => {
    const { current, session } = fixture();
    current.json.facts[0].o = '甲'.repeat(40000);
    const read = args => session.runTool('ReadMemory', args, current);
    const first = read({ collection: 'facts', key: 'f-1' });
    assert.throws(() => read({ ...first.next, textOffset: first.next.textOffset + 1000 }), { code: 'invalid_arguments' });
    current.json.facts[0].o = '乙'.repeat(40000);
    let page = read(first.next);
    assert.equal(page.restarted, true);
    let text = page.items[0].excerpt;
    while (page.next) { page = read(page.next); text += page.items[0].excerpt; }
    assert.equal(JSON.parse(text).value.o, current.json.facts[0].o);
});

for (const floor of [22, 24]) test(`a change on floor ${floor} withdraws both sides of an event deletion`, async () => {
    const h = fixture();
    h.session.runTool('ReadSource', { floor }, h.current);
    h.session.inputProvided();
    const linked = [{ kind: 'delete', collection: 'events', key: 'evt-2' },
        { kind: 'edit', collection: 'events', key: 'evt-4', patch: { causedBy: [] } }];
    if (floor === 24) linked.reverse();
    const independent = { kind: 'edit', collection: 'events', key: 'evt-3', patch: { title: '船票争执' } };
    assert.equal(h.session.runTool('EditMemory', { edits: [...linked, independent] }, h.current).changed, 3);
    h.session.runTool('CompleteMaintenance', { from: 1, to: 24 }, h.current);
    h.current.chat[floor - 1].mes = '新版原文';
    const saved = await save(h);
    assert.equal(saved.current.json.events[1].id, 'evt-2');
    assert.deepEqual(saved.current.json.events[3].causedBy, ['evt-2']);
    assert.equal(saved.current.json.events[2].title, '船票争执');
    assert.deepEqual(saved.receipt.operations.map(op => op.key), ['evt-3']);
    assert.deepEqual(saved.ranges.pending, [{ from: floor, to: floor }]);
});

test('a new summary referencing a merged event keeps both cards intact and the independent edit', async () => {
    const h = fixture(), { session, current } = h;
    const merge = { kind: 'merge', collection: 'events', key: 'evt-1', removeIds: ['evt-2'], patch: joinedEventPatch };
    assert.equal(session.runTool('EditMemory', { edits: [merge, edit('f-2', 'keep')] }).changed, 2);
    session.runTool('CompleteMaintenance', { from: 1, to: 24 });
    session.conclude({ status: 'completed' });
    const before = structuredClone(current.json);
    current.json.events.push({ ...current.json.events[3], id: 'evt-5', summary: '次日出发。(#25-26)', _addedAt: 25 });
    current.cutoff = current.store.lastSummarizedMesId = 25;
    current.store.summaryHistory.push(createSummaryBatch(23, 25, buildSummaryUndo(before, current.json)));
    const expected = structuredClone(current.json.events);
    const saved = await save(h);
    assert.deepEqual(current.json.events, expected);
    assert.deepEqual(saved.receipt.operations.map(op => op.key), ['f-2']);
    assert.equal(saved.outcome.code, 'target_unavailable');
    assert.equal(h.writes, 1);
});

for (const removed of [false, true]) test(`a fact correction and duplicate deletion stay together (target removed: ${removed})`, async () => {
    const h = fixture(), { session, current } = h;
    const correction = { kind: 'edit', collection: 'facts', key: 'f-1', patch: { p: '物品', o: '暂时代管药箱' } };
    const remove = { kind: 'delete', collection: 'facts', key: 'f-2' };
    assert.equal(session.runTool('EditMemory', { edits: [correction, remove, edit('f-3', '北京')] }).changed, 3);
    current.json.facts[1].o = '玩家补记';
    if (removed) current.json.facts.shift();
    const saved = await save(h);
    assert.equal(current.json.facts.find(fact => fact.id === 'f-3').o, '北京');
    if (removed) {
        assert.equal(current.json.facts[0].id, 'f-2');
        assert.equal(current.json.facts[0].o, '玩家补记');
        assert.deepEqual(saved.receipt.operations.map(operation => operation.key), ['f-3']);
        return;
    }
    assert.equal(current.json.facts[0].p, '物品');
    assert.equal(current.json.facts.some(fact => fact.id === 'f-2'), false);
    assert.equal(restoreMaintenance(current, saved.receipts).json.facts[1].o, '玩家补记');
});
