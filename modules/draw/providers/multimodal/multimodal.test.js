import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSettings, getEffectiveParams, normalizeSettings, getSizeOptions } from './settings-model.js';
import { compileGemini, compileOpenAi, buildMultimodalRequest, createGenerationRecipe } from './compiler.js';
import { adaptedDirectInput, generationGuidance, naturalPlannerOptions, redrawPlannerInput } from './planning-input.js';
import { createSettingsRepository } from './settings-repository.js';
import { createSubmitScenePlanTool } from '../../shared/scene-plan-tool.js';
import { parseSubmittedScenePlan } from '../../shared/scene-plan-contract.js';
import { createSceneSource } from '../../shared/scene-source.js';
import { detectPresentCharacters } from '../../shared/present-characters.js';
import { normalizeScenePlannerProfile } from '../../shared/scene-planner-profile.js';
import { prepareScenePlannerInput } from '../../shared/scene-planner.js';
import { createPreparedScenePlannerTask, executePreparedScenePlanner } from '../../shared/scene-planner-executor.js';
import { NON_EXPLICIT_ILLUSTRATION_INSTRUCTION } from './prompts.js';

const ref = { mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN3sAAAAASUVORK5CYII=' };
const finalScene = 'Two fully clothed adults embrace beside a rain-streaked window.';
const authorStyle = 'captured in a spontaneous 90s film snapshot.authentic disposable-camera grain, imperfect vintage composition, nostalgic photography, subtle realistic skin texture, 平涂上色，干净无噪点';
const knownCharacters = [{ name: 'Robin', aliases: ['Rob'], type: 'boy', appearance: 'chestnut hair，dark brown eyes', enabled: true },
    { name: 'Absent', appearance: 'silver hair', enabled: true }];
function planned(scene, characters, roster = knownCharacters) {
    return parseSubmittedScenePlan({ toolCalls: [{ name: 'submit_scene_plan',
        arguments: { images: [{ insert_after: 1, scene, characters }] } }] },
    { sceneSource: createSceneSource(scene), presentCharacters: roster }).tasks;
}

test('redraw resolves renamed roles by ID, keeps form separate and rejects an obsolete alias after removal', () => {
    const saved = [{ name: 'Alice（Night）', baseName: 'Alice', form: 'Night', libraryCharacterId: 'original' }];
    const input = { prompt: 'Alice at the window', characterPrompts: [{ name: saved[0].name, prompt: 'black dress' }] };
    const other = { id: 'other', name: 'Mia', aliases: ['Alice', 'Eve'] };
    const renamed = { id: 'original', name: 'Eve', formName: 'Day', forms: [{ name: 'Night', appearance: 'red hair' }] };
    const { request, roster } = redrawPlannerInput(input, { characterTags: [other, renamed] }, saved);
    assert.deepEqual(request.characterPrompts, [{ name: 'Eve', form: 'Night', prompt: 'black dress' }]);
    assert.deepEqual(roster.map(form => form.libraryCharacterId), ['original', 'original']);
    for (const name of ['Alice', 'Eve']) {
        const [task] = planned(finalScene, [{ name, form: 'Night' }], roster);
        assert.equal(task.resolvedForms[0].libraryCharacterId, 'original');
        assert.equal(task.resolvedForms[0].appearance, 'red hair');
    }
    for (const characterTags of [[other], [other, { ...renamed, enabled: false }]]) {
        assert.deepEqual(redrawPlannerInput(input, { characterTags }, saved).roster, []);
    }
});
// Acceptance: author text survives once; only selected characters appear, with
// fixed library looks and planned clothing/actions. Failure costs a paid wrong image.
for (const provider of ['gemini', 'openai']) {
    test(`${provider}: portraits follow depicted identities in cast order after manual inputs, including aliases and forms`, () => {
        const settings = createDefaultSettings(provider);
        const first = 'lwb-novel-character-ref-0b2cde11-542d-474d-8bea-962ac6745011.png';
        const second = first.replace('5011', '5012');
        settings.characterReferences = [{ id: 'robin', file: first }, { id: 'mia', file: second }];
        settings.promptPresets[0].characterReferenceGuide = 'Apply only facial identity.';
        const roster = detectPresentCharacters('Rob and Mia', [
            { ...knownCharacters[0], id: 'robin', formName: 'Day', forms: [{ id: 'other', name: 'Night', appearance: 'red hair' }] },
            { id: 'mia', name: 'Mia', appearance: 'black hair' },
        ], { includeLibraryIdentity: true });
        const guidance = JSON.parse(generationGuidance(provider, settings, { presentCharacters: roster }));
        assert.deepEqual(guidance.characterIdentityReferences, ['Robin', 'Mia']);
        assert.match(guidance.characterReferenceUsage, /head angle relative to the camera separately from gaze direction/);
        const tasks = [...planned(finalScene, [{ name: 'Mia' }, { name: 'Rob', form: 'Night' }, { name: 'Robin' }], roster),
            ...planned('Empty street.', [], roster)];
        const recipe = createGenerationRecipe(provider, settings, { referenceImages: [ref] });
        const { items, artifacts } = compileMultimodalBatchFor(provider, tasks, recipe);
        assert.deepEqual(items[0].request.characterReferenceFiles, [second, first]);
        assert.equal(artifacts[0].promptData.characterPrompts[1].libraryCharacterId, 'robin');
        assert.equal(artifacts[0].promptData.characterPrompts[1].form, 'Night');
        assert.equal(items[1].request.characterReferenceFiles, undefined);
        assert.equal(artifacts[1].promptData.positive, 'Empty street.');
        const text = artifacts[0].promptData.positive;
        assert.match(text, /Image 1 is the user-supplied input/);
        assert.match(text, /Image 2: character reference for Mia\.\nImage 3: character reference for Robin（Night）\./);
        assert.ok(text.endsWith('Apply only facial identity.'));
        assert.equal(artifacts[0].tags, finalScene);
        assert.throws(() => compileMultimodalBatchFor(provider, tasks, { ...recipe, referenceImages: Array(13).fill(ref) }), /14/);
        const side = first.replace('5011', '5013');
        const front = first.replace('5011', '5014');
        recipe.characterReferences[0].extraFiles = [side];
        recipe.characterReferences[1].extraFiles = [front];
        recipe.styleReferenceFiles = [first.replace('novel-character', 'style')];
        const mixed = compileMultimodalBatchFor(provider, tasks, recipe);
        assert.deepEqual(mixed.items[0].request.characterReferenceFiles, [second, front, first, side]);
        const labels = 'Images 2–3 show the same person, Mia.\nImages 4–5 show the same person, Robin（Night）.\n\nImage 6: artistic style reference.';
        assert.ok(mixed.artifacts[0].promptData.positive.endsWith(labels + '\n\nApply only facial identity.'));
        const empty = compileMultimodalBatchFor(provider, tasks, { ...recipe, characterReferenceGuide: '' });
        assert.ok(empty.artifacts[0].promptData.positive.endsWith(labels));
        assert.equal(mixed.items[1].request.characterReferenceFiles, undefined);
        assert.throws(() => compileMultimodalBatchFor(provider, tasks, { ...recipe, referenceImages: Array(10).fill(ref) }), /14/);
    });
    test(`${provider}: direct planning preserves style and library looks while adapting the moment`, () => {
        const settings = createDefaultSettings(provider);
        settings.paramsPresets[0].positivePrefix = authorStyle;
        const original = { prompt: 'RAW_SCENE', negativePrompt: 'RAW_EXCLUSIONS', characterPrompts: [{ prompt: 'RAW_CHARACTER', uc: 'RAW_CHARACTER_EXCLUSION' }], referenceImages: [ref] };
        assert.deepEqual(JSON.parse(generationGuidance(provider, settings, original)), {
            canvas: provider === 'gemini' ? '1:1' : 'auto',
            styleRequest: authorStyle, exclusions: 'RAW_EXCLUSIONS', characters: original.characterPrompts, referenceImageCount: 1,
        });
        const adapted = adaptedDirectInput(original, planned(finalScene,
            [{ name: 'Rob', appear: 'blond hair', costume: 'school blazer', action: 'straightening a collar' }]));
        const batch = compileMultimodalBatchFor(provider, [{ scene: adapted.prompt, characterPrompts: adapted.characterPrompts }], createGenerationRecipe(provider, settings, original));
        const request = batch.items[0].request;
        const text = provider === 'gemini' ? request.payload.contents[0].parts[0].text : request.payload.prompt;
        for (const value of [authorStyle, 'chestnut hair，dark brown eyes', 'school blazer', 'straightening a collar']) assert.equal(text.split(value).length - 1, 1);
        for (const value of ['blond hair', 'silver hair', 'RAW_CHARACTER', 'RAW_EXCLUSIONS']) assert.equal(text.includes(value), false);
        assert.deepEqual(request.referenceImages, [ref]);
        assert.equal(original.prompt, 'RAW_SCENE');
        assert.throws(() => buildMultimodalRequest(provider, { ...original, params: getEffectiveParams(provider, settings) }));
    });
    test(`${provider}: style-only scenery, mixed numbering, old presets and shared limits`, () => {
        const settings = createDefaultSettings(provider);
        const preset = settings.paramsPresets[0];
        delete preset.styleReferenceFiles;
        delete preset.styleReferenceEnabled;
        delete settings.promptPresets[0].styleReferenceGuide;
        const legacy = normalizeSettings(provider, settings);
        assert.deepEqual(legacy.paramsPresets[0].styleReferenceFiles, []);
        assert.equal(legacy.paramsPresets[0].styleReferenceEnabled, false);
        assert.match(legacy.promptPresets[0].styleReferenceGuide, /brushwork/);
        const first = 'lwb-style-ref-0b2cde11-542d-474d-8bea-962ac6745011.png';
        const files = [first, first.replace('5011', '5012')];
        Object.assign(preset, { styleReferenceFiles: files, styleReferenceEnabled: true });
        settings.characterReferences = [{ id: 'a', file: first.replace('style', 'novel-character') }];
        settings.promptPresets[0].styleReferenceGuide = 'Use the brushwork.';
        const guidance = generationGuidance(provider, settings);
        assert.ok(!guidance.includes(first));
        assert.ok(JSON.parse(guidance).styleReferenceUsage);
        const tasks = [{ scene: 'Rain.' }, { scene: 'Dawn.', referenceImages: [ref],
            resolvedForms: [{ name: 'Alice', libraryCharacterId: 'a' }] }];
        const recipe = createGenerationRecipe(provider, settings);
        const { artifacts } = compileMultimodalBatchFor(provider, tasks, recipe);
        for (const item of artifacts) assert.deepEqual(item.request.styleReferenceFiles, files);
        assert.equal(artifacts[0].promptData.positive, 'Rain.\n\nImage 1: artistic style reference.\nImage 2: artistic style reference.\n\nUse the brushwork.');
        const text = artifacts[1].promptData.positive;
        assert.match(text, /Image 2: character reference for Alice\./);
        assert.match(text, /Reconstruct the same face from the viewpoint and head angle required by the current scene/);
        assert.match(text, /Do not copy the character reference's pose, outfit, camera angle/);
        assert.match(text, /Image 3: artistic style reference\.\nImage 4: artistic style reference\./);
        assert.ok(text.endsWith('Use the brushwork.'));
        assert.throws(() => compileMultimodalBatchFor(provider, [{ ...tasks[1], referenceImages: Array(12).fill(ref) }], recipe), /14/);
        for (const invalid of [[first, first], ['../' + first], [settings.characterReferences[0].file], Array(5).fill(first)]) {
            assert.throws(() => compileMultimodalBatchFor(provider, tasks, { ...recipe, styleReferenceFiles: invalid }), /画风/);
        }
        preset.styleReferenceEnabled = false;
        const disabled = createGenerationRecipe(provider, normalizeSettings(provider, settings));
        assert.equal(disabled.styleReferenceFiles, undefined);
        assert.equal(compileMultimodalBatchFor(provider, tasks, disabled).artifacts[0].promptData.positive, 'Rain.');
    });
    test(`${provider}: scenery keeps the author style without inserting unused characters`, () => {
        const settings = createDefaultSettings(provider);
        settings.paramsPresets[0].positivePrefix = 'RAW_PRESET';
        const recipe = createGenerationRecipe(provider, settings, { referenceImages: [ref] });
        const compile = provider === 'gemini' ? compileGemini : compileOpenAi;
        const batch = compile(planned(finalScene, []), recipe);
        const payload = batch.items[0].request.payload;
        assert.equal(provider === 'gemini' ? payload.contents[0].parts[0].text : payload.prompt, `RAW_PRESET\n\n${finalScene}`);
        assert.deepEqual(batch.artifacts[0].promptData.characterPrompts, []);
        assert.deepEqual(batch.items[0].request.referenceImages, [ref]);
    });
    test(`${provider}: settings roundtrip preserves shared control choices and parameter overrides`, () => {
        const settings = createDefaultSettings(provider);
        settings.overrideMaxImages = 0; settings.showFloatingButton = false;
        settings.paramsPresets[0].maxImages = 3;
        settings.promptPresets[0].sceneRules = 'atmospheric lighting';
        settings.overrideSize = provider === 'gemini' ? '16:9' : '1536x1024';
        const restored = normalizeSettings(provider, settings);
        assert.deepEqual(restored, settings);
        assert.equal(getEffectiveParams(provider, restored)[provider === 'gemini' ? 'aspectRatio' : 'size'], settings.overrideSize);
        assert.equal(JSON.parse(generationGuidance(provider, restored)).canvas, settings.overrideSize);
        const field = provider === 'gemini' ? 'aspectRatio' : 'size';
        const explicit = provider === 'gemini' ? '4:3' : '1024x1024';
        assert.equal(getEffectiveParams(provider, restored, { [field]: explicit })[field], explicit);
        assert.equal(getSizeOptions(provider)[0].value, 'default');
    });
    test(`${provider}: planner selects library characters and supplies appearance only for new characters`, () => {
        const settings = createDefaultSettings(provider);
        const options = naturalPlannerOptions(provider, settings);
        assert.ok(options.systemInstruction.length);
        assert.equal(options.plannerProfile.promptStyle, 'natural');
        const tool = createSubmitScenePlanTool({ profile: options.plannerProfile });
        assert.match(tool.function.parameters.properties.images.items.properties.orientation.description, /canvas/);
        const properties = tool.function.parameters.properties.images.items.properties.characters.items.properties;
        assert.ok(properties.name && properties.form && properties.appear && properties.costume && properties.action);
        assert.equal(properties.center, undefined);
        assert.equal(properties.uc, undefined);
        const sceneSource = createSceneSource('A scene to illustrate.');
        const args = { images: [{ insert_after: 1, scene: finalScene, characters: [] }] };
        const result = { toolCalls: [{ name: 'submit_scene_plan', arguments: args }] };
        const parsed = parseSubmittedScenePlan(result, { sceneSource, promptStyle: 'natural', centerMode: 'none' });
        assert.equal(parsed.tasks[0].scene, finalScene);
        args.images[0].characters.push({ name: 'Rob', appear: 'blond hair', costume: 'school blazer', action: 'smiling' },
            { name: 'Traveler', appear: 'black hair', costume: 'raincoat', action: 'waving' });
        const selected = parseSubmittedScenePlan(result, { sceneSource, presentCharacters: knownCharacters, promptStyle: 'natural', centerMode: 'none' });
        assert.equal(selected.tasks[0].chars[0].name, 'Robin');
        assert.equal(selected.tasks[0].chars[0].appear, '');
        assert.equal(selected.tasks[0].chars[1].appear, 'black hair');
    });
}
const compileMultimodalBatchFor = (provider, tasks, recipe) => (provider === 'gemini' ? compileGemini : compileOpenAi)(tasks, recipe);

test('saved composition defaults upgrade per field and preserve custom or empty instructions', () => {
    const oldRules = 'Choose a moment with a visible change in action, expression or setting. Let pose, distance and lighting carry the mood.';
    const oldGuide = 'Write in natural sentences. Introduce the subject and action, then describe the framing, surroundings and light. For an edit, name what should stay the same and what should look different.';
    const oldPortraitGuide = `Use each numbered character reference only for the named person's identity. Preserve their facial features, hair, age and proportions, following explicit changes in the story and the selected character form.
Render them in the requested style. Use the current scene for clothing, pose, expression, camera and setting. Do not copy the reference background or composition. Keep each person's features distinct.`;
    const settings = createDefaultSettings('openai');
    const [preset] = settings.promptPresets;
    const [compositionGuide] = preset.tagGuideContent.split('\n\n## 画风适配');
    const [previousCharacterGuide] = preset.characterReferenceGuide.split('\nWhen several images');
    assert.match(preset.characterReferenceGuide, /combine their facial details/);
    settings.promptPresets = [
        { ...preset, sceneRules: oldRules, tagGuideContent: oldGuide, characterReferenceGuide: oldPortraitGuide },
        { ...preset, id: 'custom', name: 'Custom', sceneRules: '固定长镜头', tagGuideContent: oldGuide, characterReferenceGuide: '只参考眼睛' },
        { ...preset, id: 'empty', name: 'Empty', sceneRules: oldRules, tagGuideContent: '', characterReferenceGuide: '' },
        { ...preset, id: 'portrait', name: 'Portrait', characterReferenceGuide: previousCharacterGuide },
        { ...preset, id: 'composition', name: 'Composition', tagGuideContent: compositionGuide },
        { ...preset, id: 'edited', name: 'Edited', tagGuideContent: compositionGuide + '\n按水彩画法处理' },
    ];
    const restored = normalizeSettings('openai', settings);
    assert.deepEqual(restored.promptPresets, [
        preset,
        { ...settings.promptPresets[1], tagGuideContent: preset.tagGuideContent },
        { ...settings.promptPresets[2], sceneRules: preset.sceneRules },
        { ...settings.promptPresets[3], characterReferenceGuide: preset.characterReferenceGuide },
        { ...settings.promptPresets[4], tagGuideContent: preset.tagGuideContent },
        settings.promptPresets[5],
    ]);
    assert.deepEqual(normalizeSettings('openai', restored), restored);
});

test('selected forms and new characters retain their own appearances without pulling library outfits into the picture', () => {
    const library = [{ name: 'Robin', appearance: 'chestnut hair', formName: 'Human',
        outfits: [{ name: 'coat', tags: 'unused coat' }], forms: [{ name: 'Wolf', appearance: 'grey fur', type: 'other' }] }];
    const tasks = planned('At a doorway.', [
        { name: 'Robin', form: 'Wolf', appear: 'wrong fur', costume: '', action: 'sitting' },
        { name: 'Visitor', appear: 'black hair', costume: 'raincoat', action: 'waving' },
    ], detectPresentCharacters('Robin', library));
    const settings = createDefaultSettings('openai');
    const { artifacts: [artifact] } = compileOpenAi(tasks, createGenerationRecipe('openai', settings));
    const prompt = artifact.promptData.positive;
    for (const value of ['grey fur', 'black hair', 'raincoat', 'sitting', 'waving']) assert.equal(prompt.includes(value), true);
    for (const value of ['chestnut hair', 'wrong fur', 'unused coat']) assert.equal(prompt.includes(value), false);
});

test('saved stock field overrides follow the new contract while custom instructions survive', () => {
    const settings = createDefaultSettings('openai');
    settings.promptPresets[0].fieldDescriptions = JSON.stringify({
        'images[].scene': 'A complete visible scene in natural language, including people, their appearance and actions, composition and visual style. This text is the image request.',
        'images[].title': 'user-title-instruction',
    });
    const restored = normalizeSettings('openai', settings);
    assert.deepEqual(JSON.parse(restored.promptPresets[0].fieldDescriptions), { 'images[].title': 'user-title-instruction' });
    settings.promptPresets[0].fieldDescriptions = JSON.stringify({ 'images[].scene': 'user-scene-instruction' });
    assert.equal(normalizeSettings('openai', settings).promptPresets[0].fieldDescriptions, settings.promptPresets[0].fieldDescriptions);
});

test('old tag-based providers keep their existing character contract', () => {
    const profile = normalizeScenePlannerProfile({ imageModelName: 'existing' });
    assert.equal(profile.promptStyle, undefined);
    const characters = createSubmitScenePlanTool({ profile }).function.parameters.properties.images.items.properties.characters;
    assert.ok(characters.items.properties.appear);
    assert.notEqual(characters.maxItems, 0);
});

test('GPT Image presets default to JPEG without losing saved transparency or a selected format', () => {
    const settings = createDefaultSettings('openai');
    const [defaultPreset] = settings.paramsPresets;
    assert.equal(defaultPreset.params.outputFormat, 'jpeg');
    const previousParams = { ...defaultPreset.params };
    delete previousParams.outputFormat;
    settings.paramsPresets = [
        { ...defaultPreset, params: previousParams },
        { ...defaultPreset, id: 'transparent', name: 'Transparent', params: { ...previousParams, background: 'transparent' } },
        { ...defaultPreset, id: 'webp', name: 'WebP', params: { ...previousParams, outputFormat: 'webp' } },
    ];
    const loaded = normalizeSettings('openai', settings);
    assert.deepEqual(loaded.paramsPresets.map(item => item.params.outputFormat), ['jpeg', 'png', 'webp']);
    for (const [selectedParamsPresetId, format] of [['default', 'jpeg'], ['transparent', 'png'], ['webp', 'webp']]) {
        loaded.selectedParamsPresetId = selectedParamsPresetId;
        const batch = compileOpenAi([{ scene: finalScene }], createGenerationRecipe('openai', normalizeSettings('openai', loaded)));
        assert.equal(batch.items[0].request.payload.output_format, format);
    }
});

test('invalid or incomplete adaptation never yields an image request', () => {
    for (const tasks of [[], [{ scene: '' }], [{ scene: finalScene }, { scene: finalScene }]]) {
        assert.throws(() => adaptedDirectInput({ prompt: 'source' }, tasks));
    }
});

test('prepared natural planning retains style and selected library characters across server transfer', async () => {
    const settings = createDefaultSettings('gemini');
    settings.paramsPresets[0].positivePrefix = 'RAW_STYLE_FIXTURE';
    const options = naturalPlannerOptions('gemini', settings, { negativePrompt: 'RAW_EXCLUSION_FIXTURE' });
    const prepared = await prepareScenePlannerInput({ ...options,
        messageText: 'A quiet scene in a room.', maxImages: 1,
        presentCharacters: [{ name: 'Alex', appearance: 'RAW_APPEARANCE_FIXTURE', negativeTags: 'CHARACTER_EXCLUSION_FIXTURE', outfits: [{ name: 'robe', tags: 'RAW_CLOTHING_FIXTURE' }] }],
        expansionOptions: { runtime: { substituteParams: text => text } },
        agentCaller: async () => undefined,
    });
    const transferred = JSON.parse(JSON.stringify(prepared));
    const task = createPreparedScenePlannerTask(transferred);
    assert.equal(task.systemPrompt, NON_EXPLICIT_ILLUSTRATION_INSTRUCTION);
    assert.equal(transferred.planner.validationContext.promptStyle, 'natural');
    assert.equal(transferred.planner.validationContext.centerMode, 'none');
    const documents = task.tools.slice(1).flatMap(tool => Object.values(tool.function.parameters.properties)
        .map(field => field.description)).join('\n');
    assert.match(documents, /视角与构图/);
    assert.match(documents, /景别、观察角度/);
    assert.match(documents, /画风适配/);
    assert.match(documents, /"canvas":"1:1"/);
    for (const source of ['RAW_STYLE_FIXTURE', 'RAW_EXCLUSION_FIXTURE', 'RAW_APPEARANCE_FIXTURE', 'RAW_CLOTHING_FIXTURE', 'CHARACTER_EXCLUSION_FIXTURE']) {
        assert.equal(documents.split(source).length - 1, 1);
    }
    const tasks = await executePreparedScenePlanner(transferred, { agentCaller: async () => ({ result: {
        toolCalls: [{ name: 'submit_scene_plan', arguments: { images: [{ insert_after: 1, scene: finalScene, characters: [] }] } }],
    } }), logger: () => undefined });
    const batch = compileGemini(tasks, createGenerationRecipe('gemini', settings));
    assert.equal(batch.items[0].request.payload.contents[0].parts[0].text, `RAW_STYLE_FIXTURE\n\n${finalScene}`);
});

test('settings writes serialize mutators and publish only confirmed changes', async () => {
    let disk, fail = false;
    const repository = createSettingsRepository(() => ({ getStrict: async () => null, setAndSave: async (_key, value, options) => {
        assert.equal(options.silent, false);
        if (fail) throw new Error('disk_failed');
        disk = structuredClone(value);
    } }));
    const states = [];
    const dispose = repository.subscribe('gemini', value => states.push(value));
    await Promise.all([
        repository.update('gemini', value => { value.mode = 'auto'; }),
        repository.update('gemini', value => { value.overrideMaxImages = 4; }),
    ]);
    assert.equal(repository.get('gemini').mode, 'auto');
    assert.equal(repository.get('gemini').overrideMaxImages, 4);
    assert.equal(states.length, 2);
    assert.equal(disk.apiKey, undefined);
    assert.equal(disk.apiBaseUrl, undefined);
    assert.equal(disk.apiPresets[0].config.apiBaseUrl, repository.get('gemini').apiBaseUrl);
    fail = true;
    await assert.rejects(repository.update('gemini', value => { value.mode = 'manual'; }));
    assert.equal(repository.get('gemini').mode, 'auto');
    assert.equal(states.length, 2);
    fail = false;
    await repository.update('gemini', value => { value.showFloorButton = false; });
    assert.equal(repository.get('gemini').showFloorButton, false);
    dispose();
});

test('API presets keep the transport, image API, and calling model together through saves and switches', async () => {
    let disk;
    const create = () => createSettingsRepository(() => ({
        getStrict: async () => structuredClone(disk),
        setAndSave: async (_key, value) => { disk = structuredClone(value); },
    }));
    const provider = 'openai';
    const repository = create();
    const settings = await repository.load(provider);
    assert.equal(settings.sendMode, 'frontend');
    assert.equal(settings.imageApi, 'images');
    await assert.rejects(repository.update(provider, draft => { draft.imageApi = 'responses'; }), { code: 'missing_responses_model' });
    assert.equal(disk, undefined);
    const switchTo = id => repository.update(provider, draft => {
        draft.activeApiPresetId = id;
        Object.assign(draft, draft.apiPresets.find(preset => preset.id === id).config);
    });
    await repository.update(provider, draft => {
        draft.apiPresets.push({ id: 'proxy', name: 'Proxy', config: { ...draft.apiPresets[0].config, sendMode: 'backend',
            imageApi: 'responses', responsesModel: '  relay-caller  ' } });
    });
    const transport = ({ sendMode, imageApi, responsesModel }) => ({ sendMode, imageApi, responsesModel });
    const proxy = { sendMode: 'backend', imageApi: 'responses', responsesModel: 'relay-caller' };
    assert.deepEqual(transport(await switchTo('proxy')), proxy);
    for (const field of Object.keys(proxy)) assert.equal(Object.hasOwn(disk, field), false);
    assert.deepEqual(transport(await create().load(provider)), proxy);
    assert.deepEqual(transport(await switchTo('default')), { sendMode: 'frontend', imageApi: 'images', responsesModel: '' });
});
