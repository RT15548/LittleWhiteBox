import assert from 'node:assert/strict';
import test from 'node:test';
import { memoryHost } from './helpers/memory-host.js';
import { createRequestFloorTracker } from '../generate/request-floors.js';
import { captureMemoryPlacement, createMemoryInjection } from '../generate/injection-placement.js';

// Acceptance contracts (failure cost: silently corrupting the model's context):
// 1. Visible/hidden changes cannot relocate a copied request's summary boundary.
// 2. Interceptor inserts/removals, including equal-length edits, count by position.
// 3. Native text injections and continuation never duplicate or shift memory.
// 4. TT 2.5 tool turns stay atomic, with old-tool stripping on or off.
const floors = (length = 12) => Array.from({ length }, (_, floor) => ({ mes: `floor-${floor}`, is_user: floor % 2 === 1, is_system: false, extra: {} }));

async function request({ tauri = false, api = 'openai', type = 'normal', prefill = false, strip = false, chat = floors(), boundary = 5, append, before, after, extra } = {}) {
    const host = memoryHost(tauri, { api, append });
    const context = { chat, chatId: 'test', mainApi: api, chatCompletionSettings: { continue_prefill: prefill } };
    const tracker = createRequestFloorTracker(host.nativeFloor);
    tracker.begin(context);
    const rows = await host.prepare(chat, type, strip);
    before?.(rows);
    const floorOf = tracker.take();
    const placement = captureMemoryPlacement(context, rows, type, 10000, { floorOf, projectTurns: host.projectTurns });
    const memory = createMemoryInjection({ boundary, text: 'MEMORY', role: 0 }, 1, placement);
    const firstRead = memory.depth;
    after?.(rows);
    const order = await host.assemble(rows, memory, { type, prefill, strip, extra });
    assert.equal(order.filter(text => text.includes('MEMORY')).length, 1);
    assert.equal(Object.hasOwn(rows, 'reverse'), false, 'request method restored');
    assert(chat.every(message => Object.getOwnPropertySymbols(message).length === 0), 'no source markers retained');
    return { order, memory, firstRead };
}

for (const tauri of [false, true]) {
    const name = tauri ? 'TauriTavern 2.5' : 'selected SillyTavern';
    test(`${name}: boundary survives a visibility change during native message copying`, async () => {
        for (const api of ['openai', 'textgenerationwebui']) {
            const chat = floors();
            const { order } = await request({ tauri, api, chat, append: async (_message, text) => {
                await Promise.resolve();
                chat[2].is_system = true;
                return text;
            } });
            assert.equal(order[order.indexOf('MEMORY') - 1], 'floor-5');
        }
    });
    test(`${name}: temporary rows, removed anchors and equal-length edits retain the boundary`, async () => {
        for (const api of ['openai', 'textgenerationwebui']) {
            for (const [edit, expected] of [
                [rows => rows.splice(8, 0, { mes: 'TEMP' }), 'floor-5'],
                [rows => rows.splice(2, 0, { mes: 'TEMP' }), 'floor-5'],
                [rows => { rows.splice(2, 1); rows.splice(8, 0, { mes: 'TEMP' }); }, 'floor-5'],
                [rows => rows.splice(5, 1), 'floor-4'],
                [rows => rows.splice(0, 6), undefined],
            ]) {
                const { order } = await request({ tauri, api, after: edit });
                assert.equal(order[order.indexOf('MEMORY') - 1], expected);
            }
        }
    });
    test(`${name}: normal, regenerate, swipe and continue share the native boundary`, async () => {
        for (const api of ['openai', 'textgenerationwebui']) {
            for (const [type, prefill] of [['normal', false], ['regenerate', false], ['swipe', false], ['continue', false], ['continue', true]]) {
                const chat = floors(type === 'swipe' ? 13 : 12);
                chat[1].is_system = chat[7].is_system = true;
                const { order } = await request({ tauri, api, type, prefill, chat, extra: {
                    other: { value: 'OTHER', position: 1, role: 1, depth: 1 },
                } });
                assert.equal(order[order.indexOf('MEMORY') - 1], 'floor-5');
            }
        }
    });
}

test('TauriTavern 2.5: native tool projection and stripping preserve the boundary', async () => {
    for (const strip of [false, true]) {
        for (const [type, prefill] of [['normal', false], ['swipe', false], ['continue', false], ['continue', true]]) {
            for (const callFloor of [2, 6, 8]) {
                const chat = floors(type === 'swipe' ? 13 : 12);
                chat[callFloor].tool_calls = [{ id: 'call', name: 'test', parameters: '{}' }];
                Object.assign(chat[callFloor + 1], { role: 'tool', is_user: false, is_system: true, tool_call_id: 'call' });
                const { order } = await request({ tauri: true, chat, strip, type, prefill });
                assert.equal(order[order.indexOf('MEMORY') - 1], 'floor-5', `strip=${strip} type=${type} call=${callFloor}`);
            }
        }
    }
});

test('TauriTavern 2.5: a summary boundary inside a tool turn stays after the complete turn', async () => {
    const chat = floors();
    chat[4].tool_calls = [{ id: 'a', name: 'test', parameters: '{}' }, { id: 'b', name: 'test', parameters: '{}' }];
    for (const [floor, id] of [[5, 'a'], [6, 'b']]) Object.assign(chat[floor], { role: 'tool', is_user: false, is_system: true, tool_call_id: id });
    const { order } = await request({ tauri: true, chat });
    assert.equal(order[order.indexOf('MEMORY') - 1], 'floor-4');
    assert.equal(order[order.indexOf('MEMORY') + 1], 'floor-7');
});
