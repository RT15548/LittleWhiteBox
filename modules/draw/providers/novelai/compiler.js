import { isNovelFixedDrawSize } from '../../shared/draw-size.js';
import { createIdentifier as createVibeCacheKey } from '../../../../shared/common/identifier.js';
import { assembleCharacterPrompts, joinTags } from '../../shared/character-prompts.js';
import { getNovelModelCapability, isNovelV5Model, supportsNovelCharacterReference } from './novel-model-capabilities.js';
import { resolveNovelAIBackendImageApi, resolveNovelAIImageApi } from './novel-request-config.js';
import { buildNovelV5RequestBody } from './novel-v5-request.js';
import { getVibeModelKey } from './vibe.js';
import { referenceForProvider } from '../../shared/character-reference.js';
import { EASTER_EGG_TASK_KIND } from '../../shared/scene-plan-contract.js';

const MAX_SEED = 0xFFFFFFFF;


// 仅保留结构合法的 Vibe 引用，并把强度钳制到 0～1
function normalizeVibeReferences(value) {
    if (!Array.isArray(value)) return [];
    return value
        .filter(item => item && typeof item.encoding === 'string' && item.encoding)
        .map(item => {
            const strength = Number(item.strength);
            return {
                encoding: item.encoding,
                name: String(item.name || '').trim(),
                strength: Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) : 0.6,
            };
        });
}

// Local provenance only: names never enter the paid image request payload.
export function getNovelVibeNames(model, references) {
    return getVibeModelKey(model)
        ? normalizeVibeReferences(references).map(item => item.name).filter(Boolean).join('、')
        : '';
}

function requireObject(value, label) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        throw new TypeError(`${label}必须是对象`);
    }
    return value;
}

function normalizeSeed(value, index = 0) {
    const seed = Number(value);
    if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) {
        throw new TypeError(`NovelAI 第 ${index + 1} 项 seed 必须是 0～${MAX_SEED} 的整数`);
    }
    return seed;
}

function requireFiniteNumber(value, label, { allowZero = true } = {}) {
    const number = Number(value);
    if (!Number.isFinite(number) || (allowZero ? number < 0 : number <= 0)) {
        throw new TypeError(`${label}必须是${allowZero ? '非负' : '正'}数`);
    }
    return number;
}

function mergeNovelParams(defaultParams, params) {
    const merged = { ...requireObject(defaultParams, 'NovelAI defaultParams') };
    Object.entries(requireObject(params, 'NovelAI params')).forEach(([key, value]) => {
        if (value !== null && value !== undefined) merged[key] = value;
    });
    return merged;
}

// 无规划方向的手动输入沿用预设尺寸，不虚构方向。
const AUTO_ORIENTATION_SIZE = Object.freeze({ portrait: '832x1216', landscape: '1216x832' });

function applySizeOverride(params, overrideSize, orientation) {
    let size = String(overrideSize || '').trim();
    if (size.toLowerCase() === 'auto') {
        size = Object.hasOwn(AUTO_ORIENTATION_SIZE, orientation) ? AUTO_ORIENTATION_SIZE[orientation] : '';
    }
    if (!isNovelFixedDrawSize(size)) return { ...params };
    const [width, height] = size.toLowerCase().split('x').map(Number);
    return { ...params, width, height };
}

export function buildNovelAIRequestBody({
    scene,
    characterPrompts = [],
    negativePrompt,
    params = {},
    defaultParams = {},
    seed,
    vibeReferences = [],
} = {}) {
    const vibes = normalizeVibeReferences(vibeReferences);
    const effective = mergeNovelParams(defaultParams, params);
    const width = effective.width;
    const height = effective.height;
    const modelName = String(effective.model || '').trim();
    const normalizedSeed = normalizeSeed(seed);
    if (isNovelV5Model(modelName)) {
        return buildNovelV5RequestBody({
            scene,
            characterPrompts,
            negativePrompt,
            params: { ...effective, model: modelName },
            seed: normalizedSeed,
        });
    }
    const isV3 = modelName.includes('nai-diffusion-3') || modelName.includes('furry-3');
    const isV45 = modelName.includes('nai-diffusion-4-5');
    if (isV3) {
        const allCharPrompts = characterPrompts.map(prompt => prompt.prompt).filter(Boolean).join(', ');
        const fullPrompt = scene ? `${scene}, ${allCharPrompts}` : allCharPrompts;
        const allNegative = [negativePrompt, ...characterPrompts.map(prompt => prompt.uc)].filter(Boolean).join(', ');
        return {
            action: 'generate',
            input: String(fullPrompt || ''),
            model: modelName,
            parameters: {
                width,
                height,
                scale: effective.scale,
                seed: normalizedSeed,
                sampler: effective.sampler,
                noise_schedule: effective.scheduler,
                steps: effective.steps,
                n_samples: 1,
                negative_prompt: String(allNegative || ''),
                ucPreset: effective.ucPreset,
                sm: effective.sm,
                sm_dyn: effective.sm_dyn,
                dynamic_thresholding: effective.decrisper,
            },
        };
    }

    const useCoords = characterPrompts.some(prompt => (
        prompt.center && (prompt.center.x !== 0.5 || prompt.center.y !== 0.5)
    ));
    const skipCfgAboveSigma = isV45 && effective.variety_boost
        ? Math.pow((width * height) / 1011712, 0.5) * 58
        : null;
    const charCaptions = characterPrompts.map(prompt => ({
        char_caption: prompt.prompt || '',
        centers: [prompt.center || { x: 0.5, y: 0.5 }],
    }));
    const negativeCharCaptions = characterPrompts.map(prompt => ({
        char_caption: prompt.uc || '',
        centers: [prompt.center || { x: 0.5, y: 0.5 }],
    }));
    // Vibe 氛围转移（仅 v4 / v4.5；编码与模型绑定，由上层按当前模型预先备好）。
    // 没有参考图时不输出这两个字段，避免给 API 发空数组。
    const vibePayload = vibes.length > 0
        ? {
            reference_image_multiple_cached: vibes.map(vibe => ({
                cache_secret_key: createVibeCacheKey(),
                data: vibe.encoding,
            })),
            reference_strength_multiple: vibes.map(vibe => vibe.strength),
        }
        : {};
    return {
        action: 'generate',
        input: String(scene || ''),
        model: modelName,
        parameters: {
            params_version: 3,
            width,
            height,
            scale: effective.scale,
            seed: normalizedSeed,
            sampler: effective.sampler,
            noise_schedule: effective.scheduler,
            steps: effective.steps,
            n_samples: 1,
            ucPreset: effective.ucPreset,
            qualityToggle: effective.qualityToggle,
            autoSmea: effective.autoSmea,
            cfg_rescale: effective.cfg_rescale,
            dynamic_thresholding: false,
            controlnet_strength: 1,
            legacy: false,
            legacy_v3_extend: false,
            use_coords: useCoords,
            legacy_uc: false,
            normalize_reference_strength_multiple: true,
            ...vibePayload,
            deliberate_euler_ancestral_bug: false,
            prefer_brownian: true,
            image_format: 'png',
            skip_cfg_above_sigma: skipCfgAboveSigma,
            characterPrompts: characterPrompts.map(prompt => ({
                prompt: prompt.prompt || '',
                uc: prompt.uc || '',
                center: prompt.center || { x: 0.5, y: 0.5 },
                enabled: true,
            })),
            v4_prompt: {
                caption: { base_caption: String(scene || ''), char_captions: charCaptions },
                use_coords: useCoords,
                use_order: true,
            },
            v4_negative_prompt: {
                caption: { base_caption: String(negativePrompt || ''), char_captions: negativeCharCaptions },
                legacy_uc: false,
            },
            negative_prompt: String(negativePrompt || ''),
        },
    };
}

export function compileNovelPromptForTask(task, recipe = {}) {
    const characterPrompts = Array.isArray(task?.characterPrompts)
        ? task.characterPrompts.filter(Boolean)
        : assembleCharacterPrompts(task?.chars || [], recipe.knownCharacters || [], { acceptGrid: false, resolvedForms: task?.resolvedForms })
            .map(({ prompt, uc, center }) => ({ prompt, uc, center }));
    return {
        scene: joinTags(recipe.positivePrefix, task?.scene),
        negativePrompt: String(task?.negativePrompt ?? recipe.negativePrefix ?? ''),
        characterPrompts,
    };
}

export function compileNovelImageRequest(request, generationRecipe, seed) {
    const recipe = requireObject(generationRecipe, 'NovelAI generationRecipe');
    const params = applySizeOverride(mergeNovelParams(
        recipe.defaultParams || {},
        request?.params || recipe.params || {},
    ), recipe.overrideSize, request?.orientation);
    const capability = getNovelModelCapability(params.model);
    const transport = capability.transport === 'msgpack-stream' ? 'msgpack-stream' : 'legacy-image';
    const apiUrl = recipe.resolveForBackend === false
        ? resolveNovelAIImageApi(recipe.apiBaseUrl, capability.transport)
        : resolveNovelAIBackendImageApi(recipe.apiBaseUrl, capability.transport, recipe.baseHref);
    return {
        apiUrl,
        legacyBaseUrl: String(recipe.apiBaseUrl || ''),
        payload: buildNovelAIRequestBody({
            scene: request?.scene,
            characterPrompts: request?.characterPrompts || [],
            negativePrompt: request?.negativePrompt,
            params,
            seed,
            vibeReferences: request?.vibeReferences ?? recipe.vibeReferences ?? [],
        }),
        isV5: capability.transport === 'msgpack-stream',
        transport,
    };
}

function withLibraryIdentity(task) {
    if (!task.resolvedForms) return structuredClone(task.chars || []);
    return (task.chars || []).map((character, index) => {
        const libraryCharacterId = task.resolvedForms[index]?.libraryCharacterId;
        return { ...structuredClone(character), ...(libraryCharacterId ? { libraryCharacterId } : {}) };
    });
}

function referenceOptions(recipe) {
    const model = recipe.params?.model ?? recipe.defaultParams?.model;
    const vibes = getVibeModelKey(model) ? normalizeVibeReferences(recipe.vibeReferences) : [];
    return { vibes, enabled: supportsNovelCharacterReference(model) && (!vibes.length || recipe.preferCharacterReference === true) };
}

export function getPotentialNovelReferenceFiles(cast, recipe) {
    if (!referenceOptions(recipe).enabled) return [];
    const ids = new Set(cast.map(character => character?.libraryCharacterId));
    return [...new Set((recipe.knownCharacters || [])
        .filter(character => ids.has(character.id))
        .map(character => referenceForProvider(character, 'novelai')).filter(Boolean))];
}

function selectImageReferences(continuityChars, knownById, recipe) {
    const { vibes, enabled } = referenceOptions(recipe);
    if (!enabled) {
        return { vibeReferences: vibes };
    }
    const candidates = new Set();
    for (const character of continuityChars) {
        const id = character.libraryCharacterId;
        if (referenceForProvider(knownById.get(id), 'novelai')) candidates.add(id);
        if (candidates.size > 1) return { vibeReferences: vibes };
    }
    const [id] = candidates;
    return id === undefined ? { vibeReferences: vibes } : {
        vibeReferences: [], characterReferenceFile: referenceForProvider(knownById.get(id), 'novelai'),
    };
}

export function resolveNovelTaskRecipe(task, recipe) {
    return task?.kind === EASTER_EGG_TASK_KIND && recipe.easterEggOverride
        ? { ...recipe, ...recipe.easterEggOverride }
        : recipe;
}

// Scene characters are already ordered by importance. Limit only the bonus
// image to its own model's capacity, including reference selection and redraw.
function fitBonusCast(task, taskRecipe) {
    if (task.kind !== EASTER_EGG_TASK_KIND) return task;
    const limit = getNovelModelCapability(taskRecipe.params?.model ?? taskRecipe.defaultParams?.model).maxCharactersPerImage;
    if (!limit || !(task.chars?.length > limit || task.characterPrompts?.length > limit)) return task;
    return { ...task,
        ...(task.chars ? { chars: task.chars.slice(0, limit) } : {}),
        ...(task.resolvedForms ? { resolvedForms: task.resolvedForms.slice(0, limit) } : {}),
        ...(task.characterPrompts ? { characterPrompts: task.characterPrompts.slice(0, limit) } : {}),
    };
}

export function getSelectedNovelReferenceFiles(tasks, recipe) {
    const knownById = new Map((recipe.knownCharacters || []).map(character => [character.id, character]));
    return [...new Set(tasks.map(task => {
        const taskRecipe = resolveNovelTaskRecipe(task, recipe);
        return selectImageReferences(withLibraryIdentity(fitBonusCast(task, taskRecipe)), knownById, taskRecipe).characterReferenceFile;
    }).filter(Boolean))];
}

export function compile(scenePlan, generationRecipe) {
    const recipe = requireObject(generationRecipe, 'NovelAI generationRecipe');
    const tasks = Array.isArray(scenePlan) ? scenePlan : scenePlan?.tasks;
    if (!Array.isArray(tasks) || tasks.length === 0) throw new TypeError('NovelAI scenePlan 必须包含图片任务');
    if (!Array.isArray(recipe.seeds) || recipe.seeds.length < tasks.length) {
        throw new TypeError('NovelAI generationRecipe.seeds 不足以覆盖全部图片任务');
    }
    const timeout = requireFiniteNumber(recipe.timeout, 'NovelAI generationRecipe.timeout', { allowZero: false });
    const minDelay = requireFiniteNumber(recipe.requestDelay?.min, 'NovelAI generationRecipe.requestDelay.min');
    const maxDelay = requireFiniteNumber(recipe.requestDelay?.max, 'NovelAI generationRecipe.requestDelay.max');
    if (maxDelay < minDelay) {
        throw new TypeError('NovelAI generationRecipe.requestDelay.max 不得小于 min');
    }
    if (typeof recipe.autoLearnEnabled !== 'boolean') {
        throw new TypeError('NovelAI generationRecipe.autoLearnEnabled 必须是布尔值');
    }
    if (!['new_only', 'auto_update'].includes(recipe.autoLearnMode)) {
        throw new TypeError('NovelAI generationRecipe.autoLearnMode 无效');
    }
    const knownById = new Map((recipe.knownCharacters || []).map(character => [character.id, character]));
    const prepared = tasks.map((input, index) => {
        const taskRecipe = resolveNovelTaskRecipe(input, recipe);
        const task = fitBonusCast(input, taskRecipe);
        const easterEgg = task.kind === EASTER_EGG_TASK_KIND;
        const seed = easterEgg ? recipe.easterEggOverride?.seed ?? recipe.seeds[index] : recipe.seeds[index];
        const promptData = compileNovelPromptForTask(task, taskRecipe);
        const continuityChars = withLibraryIdentity(task);
        const { vibeReferences, characterReferenceFile } = selectImageReferences(continuityChars, knownById, taskRecipe);
        const image = compileNovelImageRequest({
            ...promptData, orientation: task.orientation, params: taskRecipe.params, vibeReferences,
        }, taskRecipe, normalizeSeed(seed, index));
        const artifact = {
            task,
            promptData,
            params: taskRecipe.params,
            ...(easterEgg ? { easterEgg } : {}),
            tags: task?.scene || '',
            vibeNames: vibeReferences.map(item => item.name).filter(Boolean).join('、'),
            continuityChars,
            providerMetadata: {
                presetId: String(taskRecipe.presetId || ''),
                autoLearnCharacters: recipe.autoLearnEnabled && !easterEgg && Array.isArray(task.chars)
                    ? task.chars
                    : [],
                autoLearnMode: recipe.autoLearnMode,
                ...(recipe.generationAvatars && { generationAvatars: recipe.generationAvatars }),
            },
        };
        return { artifact, item: { request: {
            transport: image.transport, url: image.apiUrl, payload: image.payload,
            ...(characterReferenceFile ? { characterReferenceFile } : {}),
        }, timeout } };
    });
    return {
        provider: 'novelai',
        context: { key: String(recipe.apiKey || ''), insecure: recipe.insecureTLS === true, retryDelayMs: minDelay },
        delay: { min: minDelay, max: maxDelay },
        items: prepared.map(entry => entry.item),
        artifacts: prepared.map(entry => entry.artifact),
    };
}
