'use strict';

const { MAX_TIMEOUT_MS } = require('../providers/upstream.js');
const vertexContract = require('../../../agent-core/vertex-contract.cjs');
const { NATIVE_SIMPLE, TOOL_MODE_OPTIONS, isToolModeProvider } = require('../../../agent-core/tool-mode-contract.cjs');
const { normalizeImageApiContext } = require('../providers/image-api.js');
const { validateReferenceImages, validateStyleFiles, isCharacterReferenceSet } = require('../../shared/reference-image-contract.cjs');
const { readGeminiAuth, readOpenAiImageApi } = require('../../shared/multimodal-image-protocol.cjs');

const { MAX_ENVELOPE_BYTES } = require('../../../../server-plugin/littlewhitebox-server/runtime-contract.js');
const MAX_IMAGE_ITEMS = 20;
// 仅防御荒谬输入；真正的体量上限仍是整份请求的 MAX_ENVELOPE_BYTES。
const MAX_PLANNER_PROMPT_MESSAGES = 1000;
const MAX_CONFIGURED_CHARACTERS_PER_IMAGE = 999;
const NATURAL_IMAGE_PROVIDERS = new Set(['gemini', 'openai']);
const IMAGE_PROVIDERS = new Set(['novelai', 'sd-webui', 'comfyui', ...NATURAL_IMAGE_PROVIDERS]);
const AGENT_CHANNELS = new Set([
    'openai-compatible',
    'openai-responses',
    'anthropic',
    'google',
    'google-vertex',
    'sillytavern-openai-compatible',
    'sillytavern-claude',
    'sillytavern-google',
]);
const HOSTED_AGENT_CHANNELS = new Set([
    'sillytavern-openai-compatible',
    'sillytavern-claude',
    'sillytavern-google',
]);

function invalid(message, status = 400, code = 'invalid_draw_run') {
    const error = new Error(message);
    error.status = status;
    error.code = code;
    return error;
}

function assertPlainObject(value, path) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw invalid(`${path} must be an object`);
    }
    return value;
}

function assertExactKeys(value, allowed, path, required = allowed) {
    const object = assertPlainObject(value, path);
    const allowedSet = new Set(allowed);
    for (const key of Object.keys(object)) {
        if (!allowedSet.has(key)) throw invalid(`${path}.${key} is not allowed`);
    }
    for (const key of required) {
        if (!Object.hasOwn(object, key)) throw invalid(`${path}.${key} is required`);
    }
    return object;
}

function requireString(value, path, { allowEmpty = false } = {}) {
    if (typeof value !== 'string') throw invalid(`${path} must be a string`);
    if (!allowEmpty && !value.trim()) throw invalid(`${path} must not be empty`);
    return value;
}

function requireInteger(value, path, min, max) {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw invalid(`${path} must be an integer between ${min} and ${max}`);
    }
    return value;
}

function requirePositiveNumber(value, path, { allowZero = false } = {}) {
    if (typeof value !== 'number' || !Number.isFinite(value) || (allowZero ? value < 0 : value <= 0)) {
        throw invalid(`${path} must be ${allowZero ? 'non-negative' : 'positive'}`);
    }
    return value;
}

function requireImageDelay(value, path) {
    const normalized = Math.round(value);
    if (typeof value !== 'number' || !Number.isFinite(value)
        || normalized < 1 || normalized > MAX_TIMEOUT_MS) {
        throw invalid(`${path} must round to an integer between 1 and ${MAX_TIMEOUT_MS}`);
    }
    return normalized;
}

function requireBoolean(value, path) {
    if (typeof value !== 'boolean') throw invalid(`${path} must be a boolean`);
    return value;
}

function assertSafeJson(value, path = 'value', seen = new WeakSet()) {
    if (value === null || ['string', 'boolean'].includes(typeof value)) return;
    if (typeof value === 'number' && Number.isFinite(value)) return;
    if (Array.isArray(value)) {
        if (seen.has(value)) throw invalid(`${path} must not be circular`);
        seen.add(value);
        value.forEach((item, index) => assertSafeJson(item, `${path}[${index}]`, seen));
        seen.delete(value);
        return;
    }
    if (!value || typeof value !== 'object') throw invalid(`${path} must contain JSON values only`);
    if (seen.has(value)) throw invalid(`${path} must not be circular`);
    seen.add(value);
    for (const [key, child] of Object.entries(value)) {
        if (key === '__proto__' || key === 'prototype' || key === 'constructor') {
            throw invalid(`${path}.${key} is not allowed`);
        }
        assertSafeJson(child, `${path}.${key}`, seen);
    }
    seen.delete(value);
}

function cloneJson(value) {
    assertSafeJson(value);
    return JSON.parse(JSON.stringify(value));
}

function validateSceneSource(value, runtime) {
    const source = assertExactKeys(
        value,
        ['sourceText', 'sourceHash', 'content', 'numberedContent', 'points'],
        'planner.validationContext.sceneSource',
    );
    const sourceText = requireString(source.sourceText, 'planner.validationContext.sceneSource.sourceText', { allowEmpty: true });
    const sourceHash = requireString(source.sourceHash, 'planner.validationContext.sceneSource.sourceHash');
    if (runtime.hashSceneSource(sourceText) !== sourceHash) {
        throw invalid('planner.validationContext.sceneSource.sourceHash does not match sourceText');
    }
    requireString(source.content, 'planner.validationContext.sceneSource.content', { allowEmpty: true });
    requireString(source.numberedContent, 'planner.validationContext.sceneSource.numberedContent', { allowEmpty: true });
    if (!Array.isArray(source.points) || source.points.length === 0 || source.points.length > 100_000) {
        throw invalid('planner.validationContext.sceneSource.points is invalid');
    }
    let previousOffset = -1;
    source.points.forEach((point, index) => {
        assertExactKeys(point, ['number', 'offset'], `planner.validationContext.sceneSource.points[${index}]`);
        if (point.number !== index + 1) throw invalid('scene point numbers must be consecutive');
        const offset = requireInteger(point.offset, `sceneSource.points[${index}].offset`, 0, sourceText.length);
        if (offset <= previousOffset) throw invalid('scene point offsets must be strictly increasing');
        previousOffset = offset;
    });
    return cloneJson(source);
}

function validatePlanner(value, runtime, natural) {
    // 工具定义必须由沙盒从源码派生，不接受浏览器声称的可执行定义。
    if (value && typeof value === 'object' && Object.hasOwn(value, 'customTools')) {
        throw invalid('Submit customToolSources; tool definitions are derived by the sandbox', 400, 'custom_tools_unsupported');
    }
    const planner = assertExactKeys(
        value,
        ['prompt', 'tool', 'handoffTools', 'validationContext', 'presentCharacters', 'retry', 'customToolSources', 'refine'],
        'planner',
        ['prompt', 'tool', 'validationContext', 'presentCharacters'],
    );
    const prompt = assertExactKeys(planner.prompt, ['systemPrompt', 'messages'], 'planner.prompt');
    if (planner.customToolSources !== undefined) {
        try { runtime.assertCustomToolSources(planner.customToolSources); }
        catch (error) { throw invalid(error.message); }
    }
    requireString(prompt.systemPrompt, 'planner.prompt.systemPrompt', { allowEmpty: true });
    if (!Array.isArray(prompt.messages) || prompt.messages.length < 1 || prompt.messages.length > MAX_PLANNER_PROMPT_MESSAGES) {
        throw invalid(`planner.prompt.messages must contain 1 to ${MAX_PLANNER_PROMPT_MESSAGES} messages`);
    }
    try {
        runtime.assertScenePlannerMessages(prompt.messages);
    } catch (error) {
        throw invalid(error.message);
    }

    if (planner.handoffTools !== undefined) assertSafeJson(planner.handoffTools, 'planner.handoffTools');
    try { runtime.assertScenePlannerHandoffContext(prompt.messages, planner.handoffTools); }
    catch (error) { throw invalid(error.message); }
    assertSafeJson(planner.tool, 'planner.tool');
    try {
        runtime.assertSubmitScenePlanTool(planner.tool);
    } catch (error) {
        throw invalid(error.message);
    }

    const context = assertExactKeys(
        planner.validationContext,
        ['sceneSource', 'effectiveMaxImages', 'maxPlanImages', 'effectiveMaxCharactersPerImage', 'centerMode',
            ...(natural ? ['promptStyle'] : []), 'easterEgg'],
        'planner.validationContext',
        ['sceneSource', 'effectiveMaxImages', 'maxPlanImages', 'effectiveMaxCharactersPerImage', 'centerMode',
            ...(natural ? ['promptStyle'] : [])],
    );
    const sceneSource = validateSceneSource(context.sceneSource, runtime);
    const effectiveMaxImages = requireInteger(
        context.effectiveMaxImages,
        'planner.validationContext.effectiveMaxImages',
        0,
        MAX_IMAGE_ITEMS,
    );
    const maxPlanImages = requireInteger(
        context.maxPlanImages,
        'planner.validationContext.maxPlanImages',
        1,
        MAX_IMAGE_ITEMS,
    );
    if (effectiveMaxImages > maxPlanImages) throw invalid('effectiveMaxImages exceeds maxPlanImages');
    if (Object.hasOwn(context, 'easterEgg')) requireBoolean(context.easterEgg, 'planner.validationContext.easterEgg');
    const effectiveMaxCharactersPerImage = requireInteger(
        context.effectiveMaxCharactersPerImage,
        'planner.validationContext.effectiveMaxCharactersPerImage',
        0,
        MAX_CONFIGURED_CHARACTERS_PER_IMAGE,
    );
    const centerModes = natural ? ['none'] : ['grid', 'normalized'];
    if (!centerModes.includes(context.centerMode)) throw invalid('planner.validationContext.centerMode is invalid');
    if (natural && context.promptStyle !== 'natural') throw invalid('planner.validationContext.promptStyle is invalid');
    if (!Array.isArray(planner.presentCharacters) || planner.presentCharacters.length > 500) {
        throw invalid('planner.presentCharacters must be an array with at most 500 entries');
    }
    assertSafeJson(planner.presentCharacters, 'planner.presentCharacters');
    let retry;
    if (Object.hasOwn(planner, 'retry')) {
        const source = assertExactKeys(planner.retry, ['maxRetries', 'baseDelayMs'], 'planner.retry');
        retry = {
            maxRetries: requireInteger(source.maxRetries, 'planner.retry.maxRetries', 0, 10),
            baseDelayMs: requireInteger(source.baseDelayMs, 'planner.retry.baseDelayMs', 100, 30_000),
        };
    }
    if (planner.refine !== undefined) {
        // 页面随规划数据送来的收尾设置（补没写的衣着、去重）：形状不对就拒收，不带病执行。
        try { runtime.assertScenePlanRefine(planner.refine); } catch (error) { throw invalid(error.message); }
        assertSafeJson(planner.refine, 'planner.refine');
    }
    return {
        ...(retry ? { retry } : {}),
        ...(planner.refine ? { refine: cloneJson(planner.refine) } : {}),
        ...(planner.customToolSources ? { customToolSources: cloneJson(planner.customToolSources) } : {}),
        prompt: cloneJson(prompt),
        tool: cloneJson(planner.tool),
        ...(planner.handoffTools !== undefined ? { handoffTools: cloneJson(planner.handoffTools) } : {}),
        validationContext: {
            sceneSource,
            effectiveMaxImages,
            maxPlanImages,
            effectiveMaxCharactersPerImage,
            centerMode: context.centerMode,
            ...(natural ? { promptStyle: context.promptStyle } : {}),
            ...(context.easterEgg === true ? { easterEgg: true } : {}),
        },
        presentCharacters: cloneJson(planner.presentCharacters),
    };
}

function validateAgent(value) {
    const agent = assertExactKeys(value, ['channel', 'providerConfig'], 'agent');
    const channel = requireString(agent.channel, 'agent.channel');
    if (!AGENT_CHANNELS.has(channel)) throw invalid('agent.channel is invalid');
    const allowedConfigFields = [
        'currentPresetName', 'provider', 'baseUrl', 'model', 'apiKey',
        'temperature', 'sendTemperature', 'maxTokens', 'timeoutMs',
        'toolMode', 'reasoning', 'sampling',
        ...(channel === 'openai-responses' ? ['responsesInstructionRole'] : []),
        ...(channel === 'google-vertex' ? ['vertex'] : []),
    ];
    const config = assertExactKeys(agent.providerConfig, allowedConfigFields, 'agent.providerConfig', [
        'provider', 'baseUrl', 'model', 'maxTokens', 'timeoutMs', 'toolMode', 'reasoning',
    ]);
    if (config.provider !== channel) throw invalid('agent.providerConfig.provider must match agent.channel');
    if (Object.hasOwn(config, 'currentPresetName')) {
        requireString(config.currentPresetName, 'agent.providerConfig.currentPresetName', { allowEmpty: true });
    }
    requireString(config.model, 'agent.providerConfig.model');
    if (Object.hasOwn(config, 'responsesInstructionRole')
        && !['auto', 'system', 'developer'].includes(config.responsesInstructionRole)) {
        throw invalid('agent.providerConfig.responsesInstructionRole is invalid');
    }
    if (channel === 'google-vertex') {
        const vertex = assertExactKeys(config.vertex, Object.keys(vertexContract.defaults), 'agent.providerConfig.vertex');
        for (const [key, value] of Object.entries(vertex)) {
            if (typeof vertexContract.defaults[key] === 'boolean') requireBoolean(value, `agent.providerConfig.vertex.${key}`);
            else requireString(value, `agent.providerConfig.vertex.${key}`, { allowEmpty: true });
        }
        if (!vertexContract.authModes.some(mode => mode.value === vertex.authMode)) throw invalid('agent.providerConfig.vertex.authMode is invalid');
    }
    requireString(config.baseUrl, 'agent.providerConfig.baseUrl', { allowEmpty: true });
    if (Object.hasOwn(config, 'apiKey')) {
        requireString(config.apiKey, 'agent.providerConfig.apiKey', { allowEmpty: true });
    }
    if (Object.hasOwn(config, 'temperature')) {
        requirePositiveNumber(config.temperature, 'agent.providerConfig.temperature', { allowZero: true });
    }
    if (Object.hasOwn(config, 'sendTemperature')) {
        requireBoolean(config.sendTemperature, 'agent.providerConfig.sendTemperature');
    }
    requirePositiveNumber(config.maxTokens, 'agent.providerConfig.maxTokens');
    requirePositiveNumber(config.timeoutMs, 'agent.providerConfig.timeoutMs');
    if (!TOOL_MODE_OPTIONS.some(option => option.value === config.toolMode)
        || (config.toolMode === NATIVE_SIMPLE && !isToolModeProvider(config.provider))) {
        throw invalid('agent.providerConfig.toolMode is invalid');
    }
    assertPlainObject(config.reasoning, 'agent.providerConfig.reasoning');
    assertSafeJson(config.reasoning, 'agent.providerConfig.reasoning');
    return { channel, providerConfig: cloneJson(config) };
}

function validateCommonRecipe(recipe, path) {
    requirePositiveNumber(recipe.timeout, `${path}.timeout`);
    if (!Array.isArray(recipe.knownCharacters) || recipe.knownCharacters.length > 500) {
        throw invalid(`${path}.knownCharacters must be an array with at most 500 entries`);
    }
    assertSafeJson(recipe.knownCharacters, `${path}.knownCharacters`);
    requireString(recipe.positivePrefix, `${path}.positivePrefix`, { allowEmpty: true });
    requireString(recipe.negativePrefix, `${path}.negativePrefix`, { allowEmpty: true });
}

function validateNovelVibeReferences(references, path) {
    if (!Array.isArray(references)) throw invalid(`${path} must be an array`);
    references.forEach((reference, index) => {
        const field = `${path}[${index}]`;
        assertExactKeys(reference, ['encoding', 'strength', 'name'], field, ['encoding', 'strength']);
        requireString(reference.encoding, `${field}.encoding`);
        requirePositiveNumber(reference.strength, `${field}.strength`, { allowZero: true });
        if (reference.strength > 1) throw invalid(`${field}.strength must not exceed 1`);
        if (reference.name !== undefined) requireString(reference.name, `${field}.name`, { allowEmpty: true });
    });
}

function validateNovelEggOverride(value, path) {
    const preset = assertExactKeys(value, ['presetId', 'seed', 'positivePrefix', 'negativePrefix',
        'params', 'vibeReferences', 'preferCharacterReference', 'overrideSize'], path);
    requireString(preset.presetId, `${path}.presetId`);
    requireInteger(preset.seed, `${path}.seed`, 0, 0xFFFFFFFF);
    requireString(preset.positivePrefix, `${path}.positivePrefix`, { allowEmpty: true });
    requireString(preset.negativePrefix, `${path}.negativePrefix`, { allowEmpty: true });
    requireString(preset.overrideSize, `${path}.overrideSize`, { allowEmpty: true });
    requireBoolean(preset.preferCharacterReference, `${path}.preferCharacterReference`);
    assertPlainObject(preset.params, `${path}.params`);
    validateNovelVibeReferences(preset.vibeReferences, `${path}.vibeReferences`);
}

function validateGenerationRecipe(provider, value, imageCount) {
    const path = 'generationRecipe';
    let recipe;
    if (provider === 'novelai') {
        recipe = assertExactKeys(value, [
            'apiBaseUrl', 'apiKey', 'insecureTLS', 'timeout', 'requestDelay', 'overrideSize',
            'baseHref', 'resolveForBackend', 'params', 'positivePrefix', 'negativePrefix',
            'knownCharacters', 'autoLearnEnabled', 'autoLearnMode', 'generationAvatars', 'seeds', 'vibeReferences', 'presetId', 'preferCharacterReference', 'easterEggOverride',
        ], path, [
            'apiBaseUrl', 'apiKey', 'insecureTLS', 'timeout', 'requestDelay', 'overrideSize',
            'resolveForBackend', 'params', 'positivePrefix', 'negativePrefix', 'knownCharacters',
            'autoLearnEnabled', 'autoLearnMode', 'seeds',
        ]);
        validateCommonRecipe(recipe, path);
        if (recipe.presetId !== undefined) requireString(recipe.presetId, 'generationRecipe.presetId', { allowEmpty: true });
        if (recipe.vibeReferences !== undefined) validateNovelVibeReferences(recipe.vibeReferences, `${path}.vibeReferences`);
        if (recipe.easterEggOverride !== undefined) validateNovelEggOverride(recipe.easterEggOverride, `${path}.easterEggOverride`);
        // 空值是 NovelAI 官方图片域名的现行设置语义；compiler 会在服务端解析为官方端点。
        requireString(recipe.apiBaseUrl, `${path}.apiBaseUrl`, { allowEmpty: true });
        requireString(recipe.apiKey, `${path}.apiKey`);
        requireBoolean(recipe.insecureTLS, `${path}.insecureTLS`);
        if (recipe.resolveForBackend !== true) throw invalid(`${path}.resolveForBackend must be true`);
        requireString(recipe.overrideSize, `${path}.overrideSize`, { allowEmpty: true });
        if (Object.hasOwn(recipe, 'baseHref')) {
            requireString(recipe.baseHref, `${path}.baseHref`, { allowEmpty: true });
        }
        const delay = assertExactKeys(recipe.requestDelay, ['min', 'max'], `${path}.requestDelay`);
        const min = requireImageDelay(delay.min, `${path}.requestDelay.min`);
        const max = requireImageDelay(delay.max, `${path}.requestDelay.max`);
        if (min > max) throw invalid(`${path}.requestDelay.min must not exceed max`);
        assertPlainObject(recipe.params, `${path}.params`);
        requireBoolean(recipe.autoLearnEnabled, `${path}.autoLearnEnabled`);
        if (recipe.generationAvatars !== undefined && (!Array.isArray(recipe.generationAvatars)
            || recipe.generationAvatars.some(avatar => typeof avatar !== 'string' || !avatar))) {
            throw invalid(`${path}.generationAvatars must contain avatar names`);
        }
        if (!['new_only', 'auto_update'].includes(recipe.autoLearnMode)) {
            throw invalid(`${path}.autoLearnMode must be new_only or auto_update`);
        }
        if (!Array.isArray(recipe.seeds) || recipe.seeds.length !== imageCount) {
            throw invalid(`${path}.seeds must match maxPlanImages`);
        }
        recipe.seeds.forEach((seed, index) => requireInteger(
            seed,
            `${path}.seeds[${index}]`,
            0,
            0xFFFFFFFF,
        ));
    } else if (provider === 'sd-webui') {
        recipe = assertExactKeys(value, [
            'host', 'auth', 'timeout', 'delayMs', 'params', 'positivePrefix', 'negativePrefix',
            'knownCharacters', 'promptOverride', 'negativePromptOverride',
        ], path);
        validateCommonRecipe(recipe, path);
        requireString(recipe.host, `${path}.host`);
        requireString(recipe.auth, `${path}.auth`, { allowEmpty: true });
        requireImageDelay(recipe.delayMs, `${path}.delayMs`);
        assertPlainObject(recipe.params, `${path}.params`);
        requireString(recipe.promptOverride, `${path}.promptOverride`, { allowEmpty: true });
        requireString(recipe.negativePromptOverride, `${path}.negativePromptOverride`, { allowEmpty: true });
    } else if (NATURAL_IMAGE_PROVIDERS.has(provider)) {
        const fields = ['apiBaseUrl', 'apiKey', 'timeout', 'delayMs', 'params', 'referenceImages', 'positivePrefix'];
        const allowed = [...fields, 'characterReferences', 'characterReferenceGuide', 'styleReferenceFiles', 'styleReferenceGuide'];
        if (provider === 'openai') allowed.push('imageApi', 'responsesModel');
        else allowed.push('authMode');
        recipe = assertExactKeys(value, allowed, path, fields);
        if (recipe.characterReferences !== undefined) {
            if (!Array.isArray(recipe.characterReferences) || recipe.characterReferences.length > 500) {
                throw invalid(`${path}.characterReferences is invalid`);
            }
            const ids = new Set();
            for (const entry of recipe.characterReferences) {
                assertExactKeys(entry, ['id', 'file', 'extraFiles'], `${path}.characterReferences`, ['id', 'file']);
                requireString(entry.id, `${path}.characterReferences.id`);
                if (ids.has(entry.id) || !isCharacterReferenceSet(entry)) throw invalid(`${path}.characterReferences is invalid`);
                ids.add(entry.id);
            }
        }
        if (recipe.styleReferenceGuide !== undefined) requireString(recipe.styleReferenceGuide, `${path}.styleReferenceGuide`, { allowEmpty: true });
        if (recipe.characterReferenceGuide !== undefined) requireString(recipe.characterReferenceGuide, `${path}.characterReferenceGuide`, { allowEmpty: true });
        requireString(recipe.positivePrefix, `${path}.positivePrefix`, { allowEmpty: true });
        requirePositiveNumber(recipe.timeout, `${path}.timeout`);
        requireImageDelay(recipe.delayMs, `${path}.delayMs`);
        assertPlainObject(recipe.params, `${path}.params`);
        try {
            normalizeImageApiContext({ url: recipe.apiBaseUrl, key: recipe.apiKey }, { urlField: `${path}.apiBaseUrl`, keyField: `${path}.apiKey` });
            validateStyleFiles(recipe.styleReferenceFiles);
            validateReferenceImages(recipe.referenceImages, `${path}.referenceImages`);
            if (provider === 'openai') readOpenAiImageApi(recipe);
            else readGeminiAuth(recipe);
        } catch (error) {
            throw invalid(error.message);
        }
    } else {
        recipe = assertExactKeys(value, [
            'host', 'auth', 'timeout', 'delayMs', 'workflowMode', 'customWorkflow', 'params',
            'positivePrefix', 'negativePrefix', 'knownCharacters', 'promptOverride',
            'negativePromptOverride', 'seeds',
        ], path);
        validateCommonRecipe(recipe, path);
        requireString(recipe.host, `${path}.host`);
        requireString(recipe.auth, `${path}.auth`, { allowEmpty: true });
        requireImageDelay(recipe.delayMs, `${path}.delayMs`);
        if (recipe.workflowMode !== 'simple' && recipe.workflowMode !== 'custom') {
            throw invalid(`${path}.workflowMode is invalid`);
        }
        const customWorkflow = assertExactKeys(recipe.customWorkflow, [
            'json', 'nodePositive', 'nodeNegative', 'nodeWidth', 'nodeHeight', 'nodeSeed', 'nodeSaveImage',
        ], `${path}.customWorkflow`);
        Object.keys(customWorkflow).forEach(key => requireString(
            customWorkflow[key],
            `${path}.customWorkflow.${key}`,
            { allowEmpty: true },
        ));
        assertPlainObject(recipe.params, `${path}.params`);
        requireString(recipe.promptOverride, `${path}.promptOverride`, { allowEmpty: true });
        requireString(recipe.negativePromptOverride, `${path}.negativePromptOverride`, { allowEmpty: true });
        if (!Array.isArray(recipe.seeds) || recipe.seeds.length !== imageCount) {
            throw invalid(`${path}.seeds must match maxPlanImages`);
        }
        recipe.seeds.forEach((seed, index) => requireInteger(
            seed,
            `${path}.seeds[${index}]`,
            0,
            0xFFFFFFFF,
        ));
    }
    assertSafeJson(recipe, path);
    return cloneJson(recipe);
}

function createEnvelopeValidator(runtime) {
    if (!runtime || typeof runtime.hashSceneSource !== 'function'
        || typeof runtime.assertDrawRunId !== 'function'
        || typeof runtime.assertScenePlannerMessages !== 'function'
        || typeof runtime.assertSubmitScenePlanTool !== 'function'
        || typeof runtime.getNovelModelCapability !== 'function') {
        throw new TypeError('Draw Run envelope validator requires the Node runtime');
    }
    return function validateEnvelope(raw) {
        let serialized;
        try {
            serialized = JSON.stringify(raw);
        } catch {
            throw invalid('Draw Run envelope must be serializable');
        }
        const inputBytes = Buffer.byteLength(serialized || '');
        if (inputBytes > MAX_ENVELOPE_BYTES) {
            throw invalid('Draw Run envelope is too large', 413, 'draw_run_input_limit');
        }
        const envelope = assertExactKeys(
            raw,
            ['version', 'runId', 'sourceHash', 'imageProvider', 'planner', 'agent', 'generationRecipe'],
            'envelope',
        );
        if (envelope.version !== 1) throw invalid('envelope.version must be 1');
        let runId;
        try {
            runId = runtime.assertDrawRunId(envelope.runId);
        } catch (error) {
            throw invalid(String(error?.message || 'envelope.runId is invalid'));
        }
        const sourceHash = requireString(envelope.sourceHash, 'envelope.sourceHash');
        const imageProvider = requireString(envelope.imageProvider, 'envelope.imageProvider');
        if (!IMAGE_PROVIDERS.has(imageProvider)) throw invalid('envelope.imageProvider is invalid');
        const planner = validatePlanner(envelope.planner, runtime, NATURAL_IMAGE_PROVIDERS.has(imageProvider));
        if (planner.validationContext.sceneSource.sourceHash !== sourceHash) {
            throw invalid('envelope.sourceHash must match planner sceneSource');
        }
        const agent = validateAgent(envelope.agent);
        const generationRecipe = validateGenerationRecipe(
            imageProvider,
            envelope.generationRecipe,
            planner.validationContext.maxPlanImages,
        );
        if (imageProvider === 'novelai') {
            const capability = runtime.getNovelModelCapability(generationRecipe.params?.model);
            const characterLimit = Number(capability?.maxCharactersPerImage) || 0;
            if (characterLimit > 0 && (
                planner.validationContext.effectiveMaxCharactersPerImage < 1
                || planner.validationContext.effectiveMaxCharactersPerImage > characterLimit
            )) {
                throw invalid(
                    `planner.validationContext.effectiveMaxCharactersPerImage must be between 1 and ${characterLimit} for this NovelAI model`,
                );
            }
        }
        return {
            envelope: {
                version: 1,
                runId,
                sourceHash,
                imageProvider,
                planner,
                agent,
                generationRecipe,
            },
            inputBytes,
        };
    };
}

module.exports = {
    AGENT_CHANNELS,
    HOSTED_AGENT_CHANNELS,
    IMAGE_PROVIDERS,
    MAX_ENVELOPE_BYTES,
    createEnvelopeValidator,
};
