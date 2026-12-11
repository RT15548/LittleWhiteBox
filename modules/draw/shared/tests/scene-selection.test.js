import assert from 'node:assert/strict';
import test from 'node:test';
import { acquireFloorImageJob } from '../floor-image-job.js';
import { planChatSceneSelection, prepareChatSceneSelection } from '../scene-selection.js';
import { insertScenePlacementsPreservingSlots } from '../scene-placement.js';
import { EASTER_EGG_TASK_KIND } from '../scene-plan-contract.js';

const selectionText = '她推开门。\n\n窗外已经放晴。';
const original = '她推开门。\n\n> 窗外已经放晴。\n\n后文：她走上街头。';

function floor() {
    const message = { mes: original, swipe_id: 0 };
    const ctx = { chatId: 'selection', chat: [message] };
    const job = acquireFloorImageJob(new Map(), ctx, 0, () => ({ controller: new AbortController() }));
    const selected = prepareChatSceneSelection(original, { selectionText, expectedSourceText: original }, []);
    return { ctx, job, message, selected };
}

function planner(job, onRequest) {
    return {
        signal: job.controller.signal,
        maxImages: 4, maxPlanImages: 4, easterEgg: true,
        expansionOptions: { runtime: {} },
        promptDefaults: { topSystem: 'OPEN', tagGuideContent: 'GUIDE', sceneRules: 'RULES' },
        agentCaller: async input => {
            onRequest?.(input);
            return { result: { toolCalls: [{ name: 'submit_scene_plan', arguments: {
                images: [{ insert_after: 1, scene: 'door, clear sky', characters: [] }],
            } }] } };
        },
    };
}

test('plan one ordinary image from only the selected passage and place it after the selection in the floor', async () => {
    const { ctx, job, selected } = floor();
    const planned = await planChatSceneSelection(selected, planner(job, ({ task }) => {
        const materials = JSON.stringify([task.messages, task.tools]);
        assert.ok(materials.includes('窗外已经放晴'));
        assert.ok(!materials.includes('她走上街头'));
    }), job, () => ctx);
    assert.equal(planned.tasks.length, 1);
    assert.notEqual(planned.tasks[0].kind, EASTER_EGG_TASK_KIND);
    const placed = insertScenePlacementsPreservingSlots(planned.sourceText,
        [{ placement: planned.tasks[0].placement, content: '[image:chosen]' }], { block: true });
    assert.ok(placed.indexOf('窗外已经放晴。') < placed.indexOf('[image:chosen]'));
    assert.ok(placed.indexOf('[image:chosen]') < placed.indexOf('后文：'));
});

test('a selection cannot hand off an image job after the text, reply version, or chat changes', async () => {
    for (const switchTarget of [
        ({ message }) => { message.mes = '已改过的正文'; },
        ({ message }) => { message.swipe_id = 1; },
        ({ ctx }) => { ctx.chatId = 'other-chat'; },
    ]) {
        const target = floor();
        const { ctx, job, selected } = target;
        let requested = 0;
        await assert.rejects(planChatSceneSelection(selected, planner(job, () => {
            requested++;
            switchTarget(target);
        }), job, () => ctx));
        assert.equal(requested, 1);
        assert.ok(!target.message.mes.includes('[image:'));
    }
});
