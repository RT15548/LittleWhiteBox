import test from 'node:test';
import assert from 'node:assert/strict';
import Ajv from 'ajv';
import { compileDefinition } from '../definition/compile.js';
import { equipmentExample } from '../definition/example.js';
import { initialize, settle } from '../engine/settle.js';
import { buildDescriptionView, buildUpdateView } from '../model/views.js';
import { getInputSchema, getTools } from '../model/tools.js';
import { buildUpdateTask } from '../model/prompts.js';
import { APPROVAL, GUIDE_RESULT, HANDOFF, MANUSCRIPT_RESULT, REQUIREMENTS_RESULT, WORK_REQUIREMENTS } from '../../updater/handoff.js';
import { correctionTask } from '../../updater/correction.js';
import { accepted, fixture } from './fixture.js';
import { contains, overlaps } from '../engine/data.js';
import { canWriteDirect } from '../definition/stages.js';
import * as agentCore from '../../../agent-core/browser-entry.js';
import { createPublicAgentApi } from '../../../agent-core/public-api.js';
import { prepareSimpleNativeTools } from '../../../agent-core/adapters/simple-native-tools.js';
import type { Json, JsonObject } from '../types.js';

test('K9: V5 supplies four ordered exchanges with payloads mounted in tool descriptions; correction appends the rejected response and diagnostics to the same task', async () => {
    const compiled = compileDefinition(equipmentExample()), start = accepted(await initialize(compiled));
    const context = { target: { floor: 2, swipeId: 0 }, messages: [{ role: 'assistant', content: 'Completed passage.' }] };
    const task = buildUpdateTask(compiled, start.state, context);
    const exchanges = task.messages.filter(message => message.role === 'tool');
    assert.deepEqual(exchanges.map(message => message.toolName),
        [HANDOFF.manuscript, HANDOFF.guide, HANDOFF.requirements, HANDOFF.approval]);
    assert.deepEqual(exchanges.map(message => JSON.parse(String(message.content))), [
        { status: MANUSCRIPT_RESULT },
        { status: GUIDE_RESULT },
        { status: REQUIREMENTS_RESULT },
        { approval: APPROVAL },
    ]);
    assert.equal(task.toolChoice, 'auto');
    assert.deepEqual(task.tools!.map(tool => tool.function.name),
        [HANDOFF.manuscript, HANDOFF.guide, HANDOFF.requirements, HANDOFF.approval, HANDOFF.write]);
    assert.ok(task.tools![0].function.description!.endsWith(JSON.stringify(context)));
    assert.ok(task.tools![1].function.description!.endsWith(JSON.stringify(buildUpdateView(compiled, start.state))));
    assert.ok(task.tools![2].function.description!.endsWith(WORK_REQUIREMENTS));
    const submission = { text: '', toolCalls: [{ id: 'local', name: 'write', arguments: '{"state":[]}' }], completion: 'complete', truncated: false };
    const corrected = correctionTask(task, submission, [{ code: 'action-precondition' }], 'state');
    assert.deepEqual(corrected.messages.slice(0, -1), task.messages);
    const appended = corrected.messages.at(-1)!;
    assert.equal(appended.role, 'user');
    assert.deepEqual(JSON.parse(String(appended.content).slice(String(appended.content).indexOf('\n\n') + 2)), { submission, errors: [{ code: 'action-precondition' }] });
});

// DeepSeek thinking with tools rejects replayed calls without reasoning; the Agent layer
// derives it from each platform-supplied call's text, so V5 must be sendable with thinking.
for (const provider of ['openai-compatible', 'anthropic']) {
    test(`K9: V5 exchanges are sendable to DeepSeek via ${provider} with provider-default thinking`, async t => {
        const compiled = compileDefinition(equipmentExample()), start = accepted(await initialize(compiled));
        const task = buildUpdateTask(compiled, start.state, { target: { floor: 2, swipeId: 0 }, messages: [] });
        type Block = { type: string, thinking?: string, id?: string, tool_use_id?: string };
        const bodies: { thinking?: unknown, messages: { tool_calls?: unknown[], reasoning_content?: string, content: Block[] | string }[] }[] = [];
        t.mock.method(globalThis, 'fetch', async (input: RequestInfo, init?: RequestInit) => {
            const request = new Request(input, init);
            assert.equal(new URL(request.url).hostname, 'offline.invalid');
            bodies.push(await request.json());
            if (provider === 'anthropic') {
                return Response.json({ id: 'fixture', type: 'message', role: 'assistant', stop_reason: 'end_turn',
                    content: [{ type: 'text', text: 'done' }] });
            }
            return Response.json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'done' } }] });
        });
        const settings = agentCore.normalizeAgentSettings({ currentPresetName: 'offline', presets: { offline: {
            provider, model: 'deepseek-v4-flash', apiKey: 'offline-fixture', baseUrl: 'https://offline.invalid',
            toolMode: 'native', maxTokens: 64, reasoning: { mode: 'inherit' } } } });
        const { api } = createPublicAgentApi({ isEnabled: () => true, loadSettings: () => settings, loadCore: async () => agentCore });
        const session = await api.openSession();
        await session.chat(task);
        session.dispose();
        assert.equal(bodies.length, 1);
        assert.equal(bodies[0].thinking, undefined);
        if (provider === 'anthropic') {
            const { messages } = bodies[0];
            let calls = 0;
            for (const [index, { content }] of messages.entries()) {
                assert.ok(Array.isArray(content));
                const call = content.find(block => block.type === 'tool_use');
                if (!call) {continue;}
                calls++;
                const [thought] = content;
                assert.equal(thought.type, 'thinking');
                assert.ok(thought.thinking?.trim());
                const result = messages[index + 1].content;
                assert.ok(call.id && Array.isArray(result));
                assert.equal(result[0].tool_use_id, call.id);
            }
            assert.equal(calls, 4);
            return;
        }
        const replayed = bodies[0].messages.filter(message => message.tool_calls);
        assert.equal(replayed.length, 4);
        for (const message of replayed) {assert.ok(message.reasoning_content?.trim());}
    });
}

test('simplified writes support actual edits without an invented operation and settlement survives reload', async t => {
    const bundle = equipmentExample(), host = fixture(), compiled = compileDefinition(bundle);
    accepted(await host.service.enable(bundle));
    const state = host.saved().state;
    const task = buildUpdateTask(compiled, state, { messages: [] }, 'after');
    const settings = agentCore.normalizeAgentSettings({ currentPresetName: 'offline', presets: { offline: {
        provider: 'openai-compatible', model: 'fixture', apiKey: 'offline-fixture',
        baseUrl: 'https://offline.invalid', toolMode: 'native-simple', maxTokens: 128,
    } } });
    const { api } = createPublicAgentApi({ isEnabled: () => true, loadSettings: () => settings, loadCore: async () => agentCore });
    const preview = (await api.previewWireTools!(task))!;
    let requests = 0;
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo, init?: RequestInit) => {
        const request = new Request(input, init);
        assert.equal(new URL(request.url).hostname, 'offline.invalid');
        requests++;
        const body = await request.json();
        assert.deepEqual(body.tools, preview);
        assert.equal(task.simpleNative?.examples, undefined);
        const example = { input_json: JSON.stringify({ state: [{ op: 'inc', path: ['hero', 'health'], delta: -1 }] }) };
        return Response.json({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', content: '',
            tool_calls: [{ id: 'example', type: 'function', function: { name: 'write', arguments: JSON.stringify(example) } }],
        } }] });
    });
    const session = await api.openSession();
    t.after(() => session.dispose());
    const result = await session.chat(task);
    assert.equal(result.completion, 'complete');
    assert.deepEqual(result.toolCalls.map(call => call.name), ['write']);
    const { state: batch } = JSON.parse(result.toolCalls[0].arguments);
    const saves = host.counts().saves;
    accepted(await host.service.apply(batch));
    assert.equal(requests, 1);
    assert.equal(host.counts().saves, saves + 1);
    const saved = host.saved();
    const restored = fixture();
    restored.load(saved);
    assert.equal((restored.saved().state as { hero: { health: number } }).hero.health, 79);
});

// A computed field must neither require invented dice nor relax another
// input using the same schema. Wrong requirements lose legitimate actions.
test('converted action inputs preserve unrelated references and model-supplied operands', () => {
    const bundle = equipmentExample(), action = bundle.definition.actions[0];
    action.parameters = {
        type:'object', required:['first','second','amount'],
        properties:{ first:{$ref:'#/definitions/die'}, second:{$ref:'#/definitions/die'}, amount:{type:'number'} },
        definitions:{ die:{type:'object',required:['roll'],properties:{roll:{type:'integer'}}} },
    };
    action.conversions = [{path:['first','roll'],value:{literal:2}}, {path:['amount'],value:{param:['amount']}}];
    const validate = new Ajv({strict:false}).compile(getTools(compileDefinition(bundle))[0].function.parameters);
    const accepts = (params: object) => validate({state:[{action:action.id,params}]});
    assert.equal(accepts({first:{},second:{roll:3},amount:1}),true);
    assert.equal(accepts({first:{},second:{},amount:1}),false);
    assert.equal(accepts({first:{},second:{roll:3}}),false);
});

test('the tool requires conversion inputs and parent objects without requiring computed targets', async () => {
    const bundle = equipmentExample(), { definition } = bundle;
    definition.initial.party = { A: { next: 'B' }, B: { next: 'A' } };
    definition.schema = { type: 'object' };
    definition.scopes = { team: { each: ['party'] } };
    const action = definition.actions[0];
    action.parameters = { type: 'object', additionalProperties: false, required: ['who', 'selected'], properties: {
        who: { target: ['team'] }, selected: { target: ['team'] },
        meta: { type: 'object', required: ['roll'], properties: { roll: { type: 'integer' } } },
    } };
    action.conversions = [
        { path: ['who'], value: { get: { of: { in: 'team', key: { param: ['who'] } }, path: ['next'] } } },
        { path: ['selected'], value: { param: ['who'] } },
        { path: ['meta', 'roll'], value: { literal: 1 } },
    ];
    const compiled = compileDefinition(bundle), start = accepted(await initialize(compiled)).state;
    const tools = getTools(compiled), native = new Ajv({ strict: false }).compile(tools[0].function.parameters);
    const simple = prepareSimpleNativeTools({ tools })!.contracts.get('write')!.validate;
    for (const [params, issue] of [[{ who: 'A', meta: {} }, undefined],
        [{ meta: {} }, 'scope-target'], [{ who: 'A' }, 'missing-parent']] as const) {
        const state = [{ action: action.id, params }];
        assert.equal(native({ state }), !issue);
        assert.equal(simple({ state }), !issue);
        const result = await settle(compiled, start, state);
        if (issue) {assert.equal(result.diagnostics[0].code, issue);}
        else {assert.deepEqual(accepted(result).actions[0].params, { who: 'B', selected: 'B', meta: { roll: 1 } });}
    }
});

test('replacing a converted object preserves references to its original children', () => {
    const bundle = equipmentExample(), action = bundle.definition.actions[0];
    action.parameters = {
        type: 'object', required: ['die', 'other'],
        properties: {
            die: { type: 'object', properties: { roll: { type: 'integer' } } },
            other: { $ref: '#/properties/die/properties/roll' },
        },
    };
    action.conversions = [{ path: ['die'], value: { literal: { roll: 1 } } }];
    const compiled = compileDefinition(bundle);
    const tools = getTools(compiled);
    const simple = prepareSimpleNativeTools({ tools })!.contracts.get('write')!.validate;
    const native = new Ajv({ strict: false }).compile(getInputSchema(compiled));
    for (const other of [2, 'invalid']) {
        const state = [{ action: action.id, params: { other } }];
        assert.equal(simple({ state }), other === 2);
        assert.equal(native(state), other === 2);
    }
});

test('allOf accepts raw operands and validates converted values at settlement', async () => {
    const bundle = equipmentExample(), action = bundle.definition.actions[0];
    action.parameters = {
        type: 'object', allOf: [
            { type: 'object', properties: { amount: { type: 'integer', minimum: 2 }, roll: { type: 'integer' } }, required: ['amount', 'roll'] },
            { $ref: '#/definitions/options' },
        ],
        definitions: { options: { type: 'object', properties: { amount: { type: 'integer' }, name: { type: 'string' } }, required: ['name'] } },
    };
    action.conversions = [
        { path: ['amount'], value: { op: 'length', args: [{ param: ['amount'] }] } },
        { path: ['roll'], value: { literal: 2 } },
    ];
    const compiled = compileDefinition(bundle), start = accepted(await initialize(compiled));
    const validate = prepareSimpleNativeTools({ tools: getTools(compiled) })!.contracts.get('write')!.validate;
    const batch = (params: object) => [{ action: action.id, params }];
    const valid = batch({ amount: 'abc', name: 'test' });
    assert.equal(validate({ state: valid }), true);
    assert.equal(validate({ state: batch({ amount: 'abc' }) }), false);
    assert.equal(validate({ state: batch({ name: 'test' }) }), false);
    assert.deepEqual(accepted(await settle(compiled, start.state, valid)).actions[0].params, { amount: 3, name: 'test', roll: 2 });
    const invalid = batch({ amount: 'a', name: 'test' });
    assert.equal(validate({ state: invalid }), true);
    assert.equal((await settle(compiled, start.state, invalid)).diagnostics[0].code, 'action-parameters');
});

// K2/K9: provider-compatible paths retain their shape; forbidden writes publish nothing
// and the update view identifies writable fields (protocol failure / state corruption).
test('K2/K9: path schemas avoid array enums, settlement enforces permissions and RP descriptions expose only facts', async () => {
    const compiled = compileDefinition(equipmentExample());
    const schema = getInputSchema(compiled), validate = new Ajv({ strict: false }).compile(schema);
    for (const variant of (schema.items as JsonObject).anyOf as JsonObject[]) {
        const path = (variant.properties as JsonObject).path as JsonObject | undefined;
        if (!path) {continue;}
        assert.equal(Object.hasOwn(path, 'enum'), false);
        assert.equal(path.type, 'array'); assert.deepEqual(path.items, { type: 'string' });
        assert.equal(path.minItems, 2); assert.equal(typeof path.description, 'string');
    }
    assert.equal(validate([{ op: 'set', path: ['hero', 'health'], value: 50, reason: 'healed', old: 40 }]), true);
    assert.equal(validate([{ op: 'set', path: ['hero'], value: 1 }]), false);
    assert.equal(validate([{ op: 'set', path: ['hero', 1], value: 1 }]), false);
    const host = fixture(); accepted(await host.service.enable(equipmentExample()));
    for (const path of [['hero'], ['hero', 'maxHealth'], ['hero', 'amulet'], ['hero', 'absent']]) {
        const before = host.saved();
        const result = await host.service.apply([{ op: 'set', path: ['hero', 'health'], value: 50 }, { op: 'set', path, value: 1 }]);
        assert.equal(result.ok, false); assert.deepEqual(host.saved(), before);
    }
    const view = buildDescriptionView(compiled, ['equipment']);
    assert.deepEqual(view.fields, [{ path: ['hero', 'amulet'], description: compiled.definition.access[2].description }]);
    for (const key of ['state', 'values', 'result']) {assert.equal(Object.hasOwn(view, key), false);}
    assert.ok(view.actions.every(item => typeof item === 'string'));
    assert.deepEqual(view.rules, [compiled.definition.rules[0].description]);
    assert.deepEqual(view.constraints, []);
    assert.deepEqual(buildDescriptionView(compiled, ['character']).constraints, [compiled.definition.constraints[0].description]);
    const facts = equipmentExample(), get = (...path: string[]) => ({ get: path }), unchanged = { type: 'object', additionalProperties: false, properties: {} };
    facts.definition.rules = []; facts.definition.constraints = [];
    facts.definition.actions.push({ id: 'heal', title: 'Heal', parameters: unchanged, conversions: [], description: 'A healing spell restores 10 health.', requires: { literal: true },
        effects: [{ path: ['hero', 'health'], value: { op: 'add', args: [get('hero', 'health'), { literal: 10 }] } }] });
    facts.definition.triggers = [
        { id: 'amulet-rest', description: 'Resting heals more while wearing the amulet.', when: { literal: false }, effects: [{ path: ['hero', 'health'], value: { op: 'if', args: [get('hero', 'amulet'), { literal: 20 }, { literal: 10 }] } }] },
        { id: 'earlier-amulet', description: 'Removing the amulet leaves a scar.', when: { literal: false }, effects: [{ path: ['hero', 'health'], value: { op: 'if', args: [{ before: ['hero', 'amulet'] }, { literal: 1 }, { literal: 2 }] } }] },
    ];
    const factView = (section: string) => buildDescriptionView(compileDefinition(facts), [section]);
    assert.ok(factView('character').actions.includes('A healing spell restores 10 health.'));
    assert.equal(factView('equipment').actions.includes('A healing spell restores 10 health.'), false);
    assert.deepEqual(factView('equipment').triggers, ['Resting heals more while wearing the amulet.', 'Removing the amulet leaves a scar.']);
    assert.equal(Object.hasOwn(view.sections[0], 'values'), false);
    const guide = buildUpdateView(compiled, accepted(await initialize(compiled)).state);
    assert.deepEqual(guide.writable.map(field => field.path), [['hero', 'health']]);
    assert.equal(guide.fields.find(field => field.path.join('.') === 'hero.health')?.update, compiled.definition.access[1].update);
    assert.equal(new Ajv({ strict: false }).compile(getTools(compiled)[0].function.parameters)({ state: [], noChangeReason: 'No actions apply.' }), true);
});

test('K9: optional objects, dynamic keys, arrays and composite schemas remain writable through the model interface', async () => {
    const bundle = equipmentExample();
    bundle.definition.schema = { type: 'object', additionalProperties: false, properties: {
        profile: { type: 'object', required: ['name'], additionalProperties: false, properties: { name: { anyOf: [{ type: 'string' }, { type: 'null' }] } } },
        bag: { type: 'array', items: { type: 'string' } },
        people: { type: 'object', additionalProperties: { type: 'number' } },
    } };
    bundle.definition.initial = {}; bundle.definition.rules = []; bundle.definition.actions = []; bundle.definition.constraints = [];
    bundle.definition.access = ['profile', 'bag', 'people'].map(key => ({ path: [key], direct: true, description: key }));
    const compiled = compileDefinition(bundle), validate = new Ajv({ strict: false }).compile(getInputSchema(compiled));
    const inputs = [
        [{ op: 'set', path: ['profile'], value: { name: 'Alice' } }],
        [{ op: 'set', path: ['bag'], value: [] }, { op: 'set', path: ['bag', '0'], value: 'map' }],
        [{ op: 'set', path: ['people'], value: {} }, { op: 'set', path: ['people', 'Lv.3'], value: 3 }],
    ];
    let state: Json = {};
    for (const input of inputs) {
        assert.equal(validate(input), true, JSON.stringify(validate.errors));
        state = accepted(await settle(compiled, state, input)).state;
    }
});

// M1: referencing the same field structure preserves model permissions and required fields,
// including nested/shared references (cost: omitted updates or forbidden writes).
test('referenced state schemas expose the same writable fields and stage restrictions as expanded schemas', async () => {
    const expanded = equipmentExample();
    expanded.definition.updates = ['before', 'after'];
    expanded.definition.actions.forEach(action => {action.stages = ['before'];});
    expanded.definition.access.filter(entry => entry.direct).forEach(entry => {entry.stages = ['after'];});
    const schema = structuredClone(expanded.definition.schema) as JsonObject;
    const hero = (schema.properties as JsonObject).hero as JsonObject;
    const health = (hero.properties as JsonObject).health;
    const shapes = [
        { $ref: '#/$defs/state', $defs: { state: schema } },
        { ...schema, properties: { hero: { $ref: '#/$defs/hero', title: 'Hero' } }, $defs: { hero } },
        { ...schema, properties: { hero: { type: 'object', $ref: '#/$defs/hero', properties: { amulet: { type: 'boolean' } } } }, $defs: { hero } },
        { ...schema, properties: { hero: { type: 'object', allOf: [hero, { properties: { amulet: { type: 'boolean' } } }] } } },
        { ...schema, properties: { hero: { ...hero, properties: { ...hero.properties as JsonObject, health: { $ref: '#/$defs/health' } } } }, $defs: { health } },
    ];
    for (const shape of shapes) {
        const bundle = structuredClone(expanded); bundle.definition.schema = shape;
        const compiled = compileDefinition(bundle), baseline = compileDefinition(expanded);
        const state = accepted(await initialize(compiled)).state;
        for (const stage of ['before', 'after'] as const) {
            const guide = buildUpdateView(compiled, state, stage);
            assert.deepEqual(guide.writable, buildUpdateView(baseline, state, stage).writable);
            assert.deepEqual(getInputSchema(compiled, stage), getInputSchema(baseline, stage));
            for (const path of [['hero', 'health'], ['hero', 'maxHealth'], ['hero', 'amulet']]) {
                const input = [{ op: 'set', path, value: 20 }];
                assert.equal((await settle(compiled, state, input, { stage })).ok,
                    stage === 'after' && path[1] === 'health');
            }
        }
    }
    const recursive = equipmentExample();
    recursive.definition = { ...recursive.definition, initial: { head: { value: 1 }, backup: { value: 2 } }, rules: [], actions: [], constraints: [],
        access: ['head', 'backup'].map(key => ({ path: [key], direct: true, description: key })),
        schema: { type: 'object', properties: { head: { $ref: '#/$defs/node' }, backup: { $ref: '#/$defs/node' } },
            $defs: { node: { type: 'object', required: ['value'], properties: { value: { type: 'number' }, next: { $ref: '#/$defs/node' } } } } } };
    const compiled = compileDefinition(recursive), state = accepted(await initialize(compiled)).state;
    const writable = buildUpdateView(compiled, state, 'after').writable;
    for (const root of ['head', 'backup']) {
        assert.ok(writable.some(scope => contains(scope.path, [root, 'next', 'next', 'value'])));
        const removal = await settle(compiled, state, [{ op: 'remove', path: [root, 'value'] }], { stage: 'after' });
        assert.equal(removal.ok, false); assert.equal(removal.diagnostics[0].code, 'state-schema');
    }
    const result = accepted(await settle(compiled, state, [{ op: 'set', path: ['head', 'next'], value: { value: 3 } }], { stage: 'after' }));
    assert.deepEqual(result.state, { head: { value: 1, next: { value: 3 } }, backup: { value: 2 } });
});

test('the writing guide keeps a member field writable when only one concrete address is protected', async () => {
    const bundle = equipmentExample(), { definition } = bundle;
    definition.initial.party = { 'A.1': { health: 50 }, B: { health: 50 } };
    definition.schema = { type: 'object' };
    definition.scopes = { team: { each: ['party'], use: { access: [
        { path: ['health'], direct: true, description: 'Member health', update: 'Record injury.' },
    ] } } };
    const blocked = ['party', 'A.1', 'health'], allowed = ['party', 'B', 'health'];
    definition.access.push({ path: blocked, direct: false, description: 'Protected health' });
    const compiled = compileDefinition(bundle), state = accepted(await initialize(compiled)).state;
    const guide = buildUpdateView(compiled, state, 'after');
    const fields = guide.fields.filter(field => field.path[0] === 'party');
    assert.deepEqual(fields.map(({ write }) => write), [[], ['direct']]);
    const scope = guide.writable.find(({ path }) => path[0] === 'party')!;
    assert.deepEqual(scope.excluded, [blocked]);
    for (const path of [blocked, allowed]) {
        const result = await settle(compiled, state, [{ op: 'set', path, value: 40 }], { stage: 'after' });
        assert.equal(result.ok, path === allowed);
    }
});

// M1: scope grants and exclusions must match execution for nested and staged paths.
// Cost: omitted legitimate updates or model submissions rejected by the engine.
test('model scope permissions match execution including protected descendants and stage overlaps', async () => {
    const bundle = equipmentExample();
    const paths = [['hero'], ['hero', 'health'], ['hero', 'maxHealth'], ['hero', 'locked'], ['hero', 'locked', 'value'], ['hero', 'free'], ['other']];
    for (let mask = 0; mask < 16; mask++) {
        bundle.definition.updates = ['before', 'after'];
        bundle.definition.actions.forEach(action => {action.stages = ['before'];});
        bundle.definition.access = paths.slice(0, 4).map((path, index) => ({ path, direct: Boolean(mask & (1 << index)),
            stages: index % 2 ? ['after'] : ['before', 'after'], description: 'Scope' }));
        const compiled = compileDefinition(bundle), state = accepted(await initialize(compiled)).state;
        for (const stage of [undefined, 'before', 'after'] as const) {
            const guide = buildUpdateView(compiled, state, stage);
            for (const field of guide.fields) {assert.equal(field.write.includes('direct'), canWriteDirect(bundle.definition, field.path, stage));}
            for (const path of paths) {
                const exposed = guide.writable.some(scope => contains(scope.path, path) && !scope.excluded.some(excluded => overlaps(excluded, path)));
                assert.equal(exposed, canWriteDirect(bundle.definition, path, stage));
            }
        }
    }
});
