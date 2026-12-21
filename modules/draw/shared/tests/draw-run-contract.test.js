import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { PROVIDER_OPTIONS, resolveActiveProviderConfig } from '../../../agent-core/provider-resolution.js';
import { prepareScenePlannerInput } from '../scene-planner.js';
import { createDefaultLayout, createCustomBlock } from '../scene-planner-layout.js';
import { createScenePlannerEnvelope } from '../draw-run-coordinator.js';
import { prepareChatSceneSelection, selectionPlannerOptions } from '../scene-selection.js';
import { insertScenePlacementsPreservingSlots } from '../scene-placement.js';
import { hashSceneSource, normalizeMessageSceneSourceText } from '../scene-source.js';
import { submitProviderDrawRun } from '../draw-run-production.js';
import { DRAW_RUN_PLANNER_LAYOUT_CAPABILITY } from '../draw-run-client.js';
import { createGenerationRecipe, compileOpenAi } from '../../providers/multimodal/compiler.js';
import { createDefaultSettings } from '../../providers/multimodal/settings-model.js';
import { naturalPlannerOptions } from '../../providers/multimodal/planning-input.js';
import { normalizeDrawRunHandoff } from '../draw-run-adoption.js';
import { deriveDrawRunItemIds, deriveDrawRunChildJobId } from '../draw-run-identifiers.js';
import { prepareImageInput } from '../prepared-image-input.js';
import { fixture } from './helpers/draw-journey.js';

const require = createRequire(import.meta.url);
const { bundle } = require('../../../../server-plugin/littlewhitebox-server/tests/runtime-fixture.js');
const runtime = bundle.drawRuntime;
const backend = bundle.createRuntime();
const { createEnvelopeValidator } = require('../../server/draw-runs/envelope.js');
const validate = createEnvelopeValidator(runtime);
const source = 'A character stands beside the sea.';

test('backend preparation snapshots tool code without executing it in the browser', async () => {
    const layout = createDefaultLayout();
    const code = 'return {name:"note",action:async()=>"ok"}';
    layout.blocks.push(createCustomBlock({ name: 'note', content: 'note', tool: { code } }));
    let definitions = 0;
    const prepared = await prepareScenePlannerInput({
        messageText: source, maxImages: 1, maxPlanImages: 1, maxCharactersPerImage: 1,
        executionTarget: 'server', customPrompts: { layout },
        customToolHost: { define() { definitions++; throw new Error('Must not execute in browser'); }, dispose() {} },
        agentOptions: { providerConfig: { provider: 'openai-compatible', model: 'offline' } },
        expansionOptions: { runtime: {} },
    });
    assert.equal(definitions, 0);
    assert.equal(prepared.planner.customToolSources[0].code, code);
    assert.equal(prepared.planner.customTools, undefined);
});
const backendStatus = { ready: true, runtimeHostAbi: 1, version: '3.0.0', capabilities: [
    'draw-runs-v1', 'draw-run-runtime-v4', 'draw-work-cancellation-v1', 'draw-run-planner-retry-v1',
    DRAW_RUN_PLANNER_LAYOUT_CAPABILITY,
] };

async function preparedFor(provider, sampling = {}, plannerOptions = {}) {
    const providerConfig = resolveActiveProviderConfig({ provider, model: 'offline-model', baseUrl: 'https://model.invalid', apiKey: 'offline-fixture', sampling });
    assert.equal(providerConfig.provider, provider);
    assert.equal(providerConfig.model, 'offline-model');
    return prepareScenePlannerInput({
        ...plannerOptions,
        messageText: source, maxImages: 1, maxPlanImages: 1, maxCharactersPerImage: 1,
        agentOptions: { providerConfig }, expansionOptions: { runtime: {} },
    });
}

function recipeFor(provider) {
    const common = { timeout: 5000, knownCharacters: [], positivePrefix: '', negativePrefix: '' };
    if (provider === 'novelai') return { ...common,
        apiBaseUrl: '', apiKey: 'offline-fixture', insecureTLS: false,
        requestDelay: { min: 1000, max: 1000 }, overrideSize: '', resolveForBackend: true,
        params: { model: 'nai-diffusion-4-full' }, autoLearnEnabled: false, autoLearnMode: 'new_only', seeds: [1],
    };
    const local = { ...common, host: 'http://127.0.0.1:9999', auth: '', delayMs: 1000,
        params: {}, promptOverride: '', negativePromptOverride: '' };
    if (provider === 'sd-webui') return local;
    return { ...local, workflowMode: 'simple', seeds: [1], customWorkflow: {
        json: '', nodePositive: '', nodeNegative: '', nodeWidth: '', nodeHeight: '', nodeSeed: '', nodeSaveImage: '',
    } };
}

function envelopeFor(prepared, imageProvider = 'novelai') {
    return createScenePlannerEnvelope({ runId: 'run-contract-fixture', imageProvider, prepared,
        generationRecipe: recipeFor(imageProvider) });
}

test('background selection transfers only the selected manuscript to the model while its handoff anchors to the full floor', async () => {
    const original = '门开了。\n[image:existing]\n\n> 窗外的雪停了。\n\n不交给模型的后文。';
    const selectionText = '门开了。\n\n窗外的骤雨停了。';
    const selected = prepareChatSceneSelection(original, {
        selectionText, expectedSourceText: original, displayText: `${selectionText}\n\n不交给模型的后文。`,
        selectionStart: 0, selectionEnd: selectionText.length,
    }, []);
    const sourceHash = hashSceneSource(normalizeMessageSceneSourceText(original));
    for (const provider of ['sd-webui', 'comfyui', 'gemini', 'openai']) {
        const multimodal = provider === 'gemini' || provider === 'openai';
        const settings = multimodal && { ...createDefaultSettings(provider), apiKey: 'offline-key' };
        const input = await prepareScenePlannerInput(selectionPlannerOptions(selected, {
            ...(multimodal ? naturalPlannerOptions(provider, settings) : {}),
            executionTarget: 'server',
            maxImages: 4, maxPlanImages: 20,
            agentOptions: { providerConfig: resolveActiveProviderConfig({
                provider: 'openai-compatible', model: 'offline-model', baseUrl: 'https://model.invalid', apiKey: 'offline-fixture',
            }) },
            expansionOptions: { runtime: {} },
        }));
        const generationRecipe = multimodal ? createGenerationRecipe(provider, settings) : recipeFor(provider);
        if (provider === 'comfyui') generationRecipe.params.model = 'fixture.safetensors';
        const envelope = validate(createScenePlannerEnvelope({ runId: 'background-selection', imageProvider: provider, prepared: input, generationRecipe })).envelope;
        const result = { toolCalls: [{ name: 'submit_scene_plan', arguments: { images: [
            { insert_after: 1, scene: 'open door, winter', characters: [] },
        ] } }] };
        const tasks = await runtime.executePreparedScenePlanner(envelope, { agentCaller: async ({ task }) => {
            const materials = JSON.stringify([task.messages, task.tools]);
            assert.ok(materials.includes('窗外的骤雨停了'));
            assert.ok(!materials.includes('窗外的雪停了'));
            assert.ok(!materials.includes('不交给模型的后文'));
            return { result };
        }, logger: () => {} });
        const compiled = runtime.compileDrawRunImages(provider, tasks, envelope.generationRecipe);
        const handoff = runtime.createDrawRunHandoff(envelope.runId, provider, envelope.sourceHash, compiled,
            envelope.planner.validationContext.sceneSource.points);
        assert.equal(handoff.sourceHash, sourceHash);
        assert.equal(handoff.items.length, 1);
        const placed = insertScenePlacementsPreservingSlots(original, [{
            placement: { mode: 'source', sourceHash, offset: handoff.items[0].insertOffset }, content: '[image:selected]',
        }], { block: true });
        assert.ok(placed.includes('[image:existing]'));
        assert.ok(placed.indexOf('窗外的雪停了。') < placed.indexOf('[image:selected]'));
        assert.ok(placed.indexOf('[image:selected]') < placed.indexOf('不交给模型的后文。'));
    }
});

// 后台聊天配图丢失鉴权选项会让中转站拒绝已完成场景分析的请求。
test('background Gemini images carry the selected auth through the shipped runtime', async () => {
    const settings = { ...createDefaultSettings('gemini'), apiKey: 'offline-key', authMode: 'bearer' };
    const prepared = await preparedFor('openai-compatible', {}, naturalPlannerOptions('gemini', settings));
    const envelope = createScenePlannerEnvelope({ runId: 'gemini-auth', imageProvider: 'gemini', prepared,
        generationRecipe: createGenerationRecipe('gemini', settings) });
    const accepted = validate(envelope).envelope;
    assert.equal(runtime.compileDrawRunImages('gemini', [{ scene: source }], accepted.generationRecipe).context.authMode, 'bearer');
    envelope.generationRecipe.authMode = 'unknown';
    assert.throws(() => validate(envelope), { code: 'invalid_draw_run' });
});

test('background GPT Image floors keep the selected Responses calling model separate from the scene Agent', async () => {
    const settings = { ...createDefaultSettings('openai'), apiKey: 'offline-key', imageApi: 'responses', responsesModel: 'fixture-caller' };
    const prepared = await preparedFor('openai-compatible', {}, naturalPlannerOptions('openai', settings));
    const envelope = createScenePlannerEnvelope({ runId: 'responses-floor', imageProvider: 'openai', prepared,
        generationRecipe: createGenerationRecipe('openai', settings) });
    const accepted = validate(envelope).envelope;
    assert.equal(accepted.agent.providerConfig.model, 'offline-model');
    const { context, items, artifacts } = compileOpenAi([{ scene: source }], accepted.generationRecipe);
    assert.equal(context.imageApi, 'responses');
    assert.equal(context.responsesModel, 'fixture-caller');
    assert.equal(items[0].request.payload.model, settings.paramsPresets[0].params.model);
    assert.deepEqual(artifacts[0].providerMetadata, { imageApi: 'responses', responsesModel: 'fixture-caller', requestedOutputFormat: 'jpeg' });
    envelope.generationRecipe.responsesModel = '';
    assert.throws(() => validate(envelope), { code: 'invalid_draw_run' });
});

// Acceptance: the shipped backend parses the character plan and sends the same
// author-owned text as the browser. A mismatch would buy the wrong image.
for (const provider of ['gemini', 'openai']) test(`${provider}: built backend retains author style and selected appearance through the real envelope`, async () => {
    const settings = { ...createDefaultSettings(provider), apiKey: 'offline-key' };
    const style = '90s film snapshot，细腻皮肤，干净无噪点';
    settings.paramsPresets[0].positivePrefix = style;
    const file = 'lwb-novel-character-ref-0b2cde11-542d-474d-8bea-962ac6745011.png';
    const knownCharacters = [{ libraryCharacterId: 'robin', name: 'Robin', appearance: 'chestnut hair', type: 'boy' },
        { libraryCharacterId: 'absent', name: 'Absent', appearance: 'silver hair' }];
    const side = file.replace('5011', '5013');
    settings.characterReferences = [{ id: 'robin', file, extraFiles: [side] }, { id: 'absent', file: file.replace('5011', '5012') }];
    settings.promptPresets[0].characterReferenceGuide = 'Keep identity only.';
    const sample = file.replace('novel-character', 'style');
    Object.assign(settings.paramsPresets[0], { styleReferenceEnabled: true, styleReferenceFiles: [sample] });
    settings.promptPresets[0].styleReferenceGuide = 'Keep brush strokes only.';
    const prepared = await preparedFor('openai-compatible', {}, {
        ...naturalPlannerOptions(provider, settings, { presentCharacters: knownCharacters }), presentCharacters: knownCharacters,
    });
    assert.ok(!JSON.stringify(prepared.planner.prompt).includes(file));
    assert.ok(!JSON.stringify(prepared.planner.prompt).includes('Keep identity only.'));
    assert.ok(!JSON.stringify(prepared.planner.prompt).includes(sample));
    assert.ok(!JSON.stringify(prepared.planner.prompt).includes('Keep brush strokes only.'));
    const accepted = validate(createScenePlannerEnvelope({ runId: `author-style-${provider}`, imageProvider: provider, prepared,
        generationRecipe: createGenerationRecipe(provider, settings) })).envelope;
    const result = { toolCalls: [{ name: 'submit_scene_plan', arguments: { images: [{ insert_after: 1,
        scene: 'Morning in a doorway.', characters: [{ name: 'Robin', appear: 'blond hair', costume: 'school blazer', action: 'straightening a collar' }] }] } }] };
    const tasks = await runtime.executePreparedScenePlanner(accepted, { agentCaller: async () => ({ result }), logger: () => {} });
    const batch = runtime.compileDrawRunImages(provider, tasks, accepted.generationRecipe);
    assert.deepEqual(batch.items[0].request.characterReferenceFiles, [file, side]);
    const payload = batch.items[0].request.payload;
    const text = provider === 'gemini' ? payload.contents[0].parts[0].text : payload.prompt;
    assert.deepEqual(batch.items[0].request.styleReferenceFiles, [sample]);
    assert.match(text, /Images 1–2 show the same person, Robin\./);
    assert.ok(text.endsWith('Image 3: artistic style reference.\n\nKeep identity only.\n\nKeep brush strokes only.'));
    for (const value of [style, 'chestnut hair', 'school blazer', 'straightening a collar']) assert.equal(text.split(value).length - 1, 1);
    for (const value of ['blond hair', 'silver hair']) assert.equal(text.includes(value), false);
    const metadata = runtime.buildDisplayMetadata(batch.artifacts[0]);
    assert.equal(metadata.characterPrompts[0].libraryCharacterId, 'robin');
    assert.equal(metadata.positive, text);
    assert.equal(metadata.tags, tasks[0].scene);
    for (const invalid of [[file], [side, side], [sample], ['../' + side], [side, side, side, side]]) {
        settings.characterReferences[0].extraFiles = invalid;
        assert.throws(() => validate(createScenePlannerEnvelope({ runId: 'invalid-photos', imageProvider: provider, prepared,
            generationRecipe: createGenerationRecipe(provider, settings) })), /characterReferences/);
    }
});

// Acceptance (protocol mismatch / lost paid reference): background requests carry
// the same Vibe encodings and preset provenance as direct generation.
test('background NovelAI accepts Vibe selections and retains them through validation', async () => {
    const envelope = envelopeFor(await preparedFor('openai-compatible'));
    envelope.generationRecipe.presetId = 'preset-offline';
    envelope.generationRecipe.vibeReferences = [{ encoding: 'encoded-reference', strength: .4, name: 'offline' }];
    const accepted = validate(envelope).envelope.generationRecipe;
    assert.equal(accepted.presetId, 'preset-offline');
    assert.deepEqual(accepted.vibeReferences, envelope.generationRecipe.vibeReferences);
    envelope.generationRecipe.vibeReferences[0].strength = 2;
    assert.throws(() => validate(envelope));
});

// Acceptance: the extra paid request uses the selected recipe and keeps its
// ownership and title when delivered through the backend to a chat slot.
test('NovelAI bonus drawing survives the built backend, the image request, and chat/gallery delivery', async t => {
    const source = '我把伞递给她，她笑着接了过去。';
    const character = { name: '黑发女孩', appear: 'black hair' };
    const companions = Array.from({ length: 10 }, (_, i) => ({ name: `同伴${i}`, appear: `costume ${i}` }));
    const prepared = await prepareScenePlannerInput({
        messageText: source, maxImages: 1, maxPlanImages: 2, maxCharactersPerImage: 0,
        easterEgg: true, plannerRetry: { maxRetries: 0 },
        agentOptions: { providerConfig: resolveActiveProviderConfig({
            provider: 'openai-compatible', model: 'offline-model', baseUrl: 'https://model.invalid', apiKey: 'offline-fixture',
        }) },
        expansionOptions: { runtime: {} },
    });
    const runId = 'bonus-run-fixture';
    const generationRecipe = { ...recipeFor('novelai'), presetId: 'story', seeds: [1, 2],
        easterEggOverride: { presetId: 'bonus', seed: 543, params: { model: 'nai-diffusion-5-full' },
            positivePrefix: 'watercolor', negativePrefix: '', overrideSize: 'default',
            preferCharacterReference: false, vibeReferences: [] },
    };
    const accepted = validate(createScenePlannerEnvelope({ runId, imageProvider: 'novelai', prepared, generationRecipe })).envelope;
    const result = { toolCalls: [{ name: 'submit_scene_plan', arguments: { images: [
        { insert_after: 1, scene: 'holding an umbrella', characters: [character, ...companions] },
        { insert_after: 1, scene: 'ocean festival', title: 'Ocean festival', characters: [
            { ...character, name: '撑伞的女孩' }, ...companions.map((c, i) => ({ ...c, name: `游客${i}` })),
        ] },
    ] } }] };
    const tasks = await runtime.executePreparedScenePlanner(accepted, { agentCaller: async () => ({ result }), logger: () => {} });
    const compiled = runtime.compileDrawRunImages('novelai', tasks, accepted.generationRecipe);
    const direct = prepareImageInput('novelai', tasks, generationRecipe);
    assert.deepEqual(direct.compiledBatch.items, compiled.items);
    assert.equal(compiled.items[0].request.payload.model, 'nai-diffusion-4-full');
    assert.equal(compiled.items[1].request.payload.model, 'nai-diffusion-5-full');
    assert.equal(compiled.items[0].request.payload.parameters.characterPrompts.length, 11);
    assert.equal(compiled.items[1].request.payload.parameters.characterPrompts.length, 10);
    assert.deepEqual(direct.metadata[1].continuityChars.map(c => c.name), tasks[1].chars.slice(0, 10).map(c => c.name));
    assert.equal(compiled.items[1].request.payload.parameters.seed, 543);
    const following = prepareImageInput('novelai', tasks, { ...generationRecipe, easterEggOverride: undefined });
    assert.equal(following.metadata[1].presetId, 'story');
    assert.equal(following.metadata[1].easterEgg, true);
    assert.equal(following.requests[1].characterPrompts.length, 11);

    const sourceHash = accepted.sourceHash;
    const handoff = normalizeDrawRunHandoff({ id: runId, provider: 'novelai', state: 'dispatched', sourceHash,
        handoffManifest: { childJobId: deriveDrawRunChildJobId(runId), provider: 'novelai', sourceHash, placementContract: 1,
            items: compiled.artifacts.map((artifact, index) => ({
                index, ...deriveDrawRunItemIds(runId, index), insertOffset: tasks[index].placement.offset,
                displayMetadata: runtime.buildDisplayMetadata(artifact),
            })) },
    }, { version: 1, provider: 'novelai', sourceHash, targetHash: sourceHash, createdAt: 1 });
    assert.equal(handoff.items[1].previewMetadata.easterEgg, true);
    assert.equal(handoff.items[1].previewMetadata.presetId, 'bonus');

    const h = await fixture([source, 'Other floor']);
    t.after(h.stop);
    let byIndex = [];
    const purchased = [];
    const delivered = await h.api.submitPreparedChatImages({
        ctx: h.ctx, message: h.messages[0], messageId: 0, sourceText: source, tasks,
        metadata: handoff.items.map(item => item.previewMetadata), backend: true,
        run: async handlers => {
            byIndex = handlers.recoverable.plan.items;
            assert.equal(byIndex[1].previewMetadata.easterEgg, true);
            assert.equal(await handlers.recoverable.commitPlacements(), true);
            for (const [index, item] of compiled.items.entries()) {
                if (await handlers.onItemStarting({ index }) === false) continue;
                purchased.push(item.request.payload.model);
                await handlers.onItemReady({ index, base64: 'aGVsbG8=' });
            }
        },
    });
    assert.equal(delivered.success, 2);
    assert.deepEqual(purchased, ['nai-diffusion-4-full', 'nai-diffusion-5-full']);
    assert.ok(byIndex.every(item => h.messages[0].mes.includes(`[image:${item.slotId}]`)));
    // The host owns the eventual chat save for prepared placements.
    await h.ctx.saveChat();
    assert.equal(h.persisted()[0].mes, h.messages[0].mes);
    assert.equal(h.messages[1].mes, 'Other floor');
    const preview = await h.api.getPreview(byIndex[1].imgId);
    assert.equal(preview.easterEgg, true);
    assert.equal(preview.presetId, 'bonus');
    assert.deepEqual(await h.api.getRecentEasterEggTitles({ chatId: h.ctx.chatId }), [preview.title]);
});

// Exercise the shipped validator and planner together. Each explicit role must override the model default.
for (const imageProvider of ['novelai', 'sd-webui', 'comfyui', 'gemini', 'openai']) {
    for (const [responsesInstructionRole, model, expectedRole] of [
        ['auto', 'gpt-5', 'developer'], ['system', 'gpt-5', 'system'], ['developer', 'gpt-4.1', 'developer'],
    ]) {
        test(`${imageProvider}: signed background planner sends Responses role ${responsesInstructionRole}`, async t => {
            const settings = ['gemini', 'openai'].includes(imageProvider)
                ? { ...createDefaultSettings(imageProvider), apiKey: 'offline-key' } : null;
            const generationRecipe = settings ? createGenerationRecipe(imageProvider, settings) : recipeFor(imageProvider);
            if (imageProvider === 'comfyui') generationRecipe.params.model = 'fixture.safetensors';
            const providerConfig = resolveActiveProviderConfig({
                provider: 'openai-responses', model, responsesInstructionRole, baseUrl: 'https://model.invalid', apiKey: 'offline-key',
            });
            const prepared = await prepareScenePlannerInput({
                ...(settings ? naturalPlannerOptions(imageProvider, settings) : { systemInstruction: 'Plan this scene.' }),
                messageText: source, maxImages: 1, maxPlanImages: 1, maxCharactersPerImage: 1, executionTarget: 'server',
                agentOptions: { providerConfig }, expansionOptions: { runtime: {} },
            });
            const { envelope } = backend.envelopeValidator(createScenePlannerEnvelope({
                runId: 'responses-role', imageProvider, prepared, generationRecipe,
            }));
            assert.equal(envelope.agent.providerConfig.responsesInstructionRole, responsesInstructionRole);

            const requests = [];
            t.mock.method(globalThis, 'fetch', async (_url, init) => {
                requests.push(JSON.parse(init.body));
                return Response.json({ id: 'resp_1', status: 'completed', output: [{
                    type: 'function_call', call_id: 'plan', name: 'submit_scene_plan', status: 'completed',
                    arguments: JSON.stringify({ images: [{ insert_after: 1, scene: 'By the sea.', characters: [] }] }),
                }] });
            });
            const tasks = await backend.runtime.executePreparedScenePlanner(envelope, { agentCore: backend.agentCore });
            assert.equal(requests.length, 1);
            assert.equal(requests[0].input[0].role, expectedRole);
            assert.ok(requests[0].input[0].content.includes(prepared.planner.prompt.systemPrompt));
            assert.equal(Object.hasOwn(requests[0], 'instructions'), false);
            assert.equal(backend.runtime.compileDrawRunImages(imageProvider, tasks, envelope.generationRecipe).items.length, 1);
        });
    }
}

test('background Responses role is optional, strictly enumerated and exclusive to the Responses planner', async () => {
    const input = envelopeFor(await preparedFor('openai-responses'));
    delete input.agent.providerConfig.responsesInstructionRole;
    assert.doesNotThrow(() => backend.envelopeValidator(input));
    for (const role of ['user', '', 'SYSTEM', ' auto ', null, false, 0, ['system'], {}]) {
        input.agent.providerConfig.responsesInstructionRole = role;
        assert.throws(() => backend.envelopeValidator(input), {
            code: 'invalid_draw_run', status: 400, message: 'agent.providerConfig.responsesInstructionRole is invalid',
        });
    }
    const other = envelopeFor(await preparedFor('openai-compatible'));
    other.agent.providerConfig.responsesInstructionRole = 'system';
    assert.throws(() => backend.envelopeValidator(other), {
        code: 'invalid_draw_run', status: 400, message: 'agent.providerConfig.responsesInstructionRole is not allowed',
    });
});

// Exercise real config resolution and planner preparation against the server validator.
// Hand-written provider configs previously missed new settings leaking into the Draw Run protocol.
for (const imageProvider of ['novelai', 'sd-webui', 'comfyui']) {
    test(`${imageProvider}: every Agent route submits supported fields without changing model settings`, async t => {
        for (const { value: provider } of PROVIDER_OPTIONS) await t.test(provider, async () => {
            for (const sampling of [{}, { topP: { enabled: false, value: 0.83 } }, { topP: { enabled: true, value: 0.83 } }]) {
                const prepared = await preparedFor(provider, sampling);
                const original = structuredClone(prepared);
                const envelope = envelopeFor(prepared, imageProvider);
                assert.deepEqual(envelope.agent.providerConfig.sampling, prepared.agent.providerConfig.sampling);
                assert.equal(Object.hasOwn(envelope.agent.providerConfig, 'modelListAuth'), false);
                assert.doesNotThrow(() => validate(envelope));
                for (const key of ['provider', 'baseUrl', 'model', 'apiKey', 'temperature', 'sendTemperature',
                    'maxTokens', 'timeoutMs', 'toolMode', 'reasoning', 'vertex']) {
                    assert.deepEqual(envelope.agent.providerConfig[key], prepared.agent.providerConfig[key]);
                }
                assert.deepEqual(prepared, original, 'drawing must not change settings used by other Agent callers');
            }
        });
    });
}

test('background drawing submits with existing capabilities even when the model preset enables sampling', async t => {
    // The current backend accepts completed planner tool history without dropping model settings.
    for (const provider of ['openai-compatible', 'anthropic']) await t.test(provider, async () => {
        const prepared = await preparedFor(provider, { topP: { enabled: true, value: 0.83 } });
        const original = structuredClone(prepared);
        const message = { mes: source, swipe_id: 0 };
        const ctx = { chatId: 'offline-chat', chat: [message] };
        let submissions = 0;
        const result = await submitProviderDrawRun({
            runtimePreparer: async () => ({}),
            ctx, message, messageId: 0, provider: 'novelai', getCurrentContext: () => ctx,
            pendingJobsLoader: async () => [], statusLoader: async () => backendStatus,
            preparePlanner: async () => prepared, createGenerationRecipe: () => recipeFor('novelai'),
            submit: async input => {
                submissions += 1;
                const envelope = envelopeFor(input.prepared, input.imageProvider);
                validate(envelope);
                return { status: 'accepted', runId: envelope.runId };
            },
        });
        assert.equal(result.status, 'accepted');
        assert.equal(submissions, 1);
        assert.deepEqual(prepared, original);
    });
});

test('removing drawing-only unsupported settings does not hide an invalid required model field', async () => {
    const prepared = await preparedFor('anthropic');
    prepared.agent.providerConfig.model = '';
    assert.throws(() => validate(envelopeFor(prepared)), { status: 400, code: 'invalid_draw_run' });
});

// Only source snapshots cross this boundary; definitions are derived in the backend sandbox.
test('custom tool sources reach the backend without browser execution or silent removal', async () => {
    const prepared = await preparedFor('openai-compatible');
    prepared.planner.customToolSources = [{ blockId: 'note', code: 'return {name:"note",action:async()=>"ok"};' }];
    const message = { mes: source, swipe_id: 0 };
    const ctx = { chatId: 'offline-chat', chat: [message] };
    let writes = 0;
    await submitProviderDrawRun({
        runtimePreparer: async () => ({}),
        ctx, message, messageId: 0, provider: 'novelai', getCurrentContext: () => ctx,
        pendingJobsLoader: async () => [],
        statusLoader: async () => backendStatus,
        preparePlanner: async () => prepared,
        createGenerationRecipe: () => { writes++; return recipeFor('novelai'); },
        submit: async input => { writes++; validate(envelopeFor(input.prepared)); return { status: 'accepted' }; },
    });
    assert.equal(writes, 2);
    assert.deepEqual(validate(envelopeFor(prepared)).envelope.planner.customToolSources, prepared.planner.customToolSources);
});
