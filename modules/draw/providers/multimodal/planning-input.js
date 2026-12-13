import { activeStyleFiles, getActiveParamsPreset, getEffectiveParams, providerDefinition } from './settings-model.js';
import { NON_EXPLICIT_ILLUSTRATION_INSTRUCTION, NATURAL_PROMPT_DEFAULTS } from './prompts.js';
import { MULTIMODAL_COPY as COPY } from './copy.js';
import { assembleNaturalCharacters } from './prompt-assembly.js';
import { detectPresentCharacters } from '../../shared/present-characters.js';
import { characterLibraryFromSettings, selectEnabledCharacters } from '../../shared/character-library.js';

export function directCharacterRoster(input, shared) {
    const characters = Array.isArray(input.characterPrompts) ? input.characterPrompts : [];
    const text = [input.prompt ?? input.tags, ...characters.map(character =>
        `${character?.name || ''} ${character?.prompt || ''}`)].join('\n');
    return detectPresentCharacters(text, characterLibraryFromSettings(shared), { includeLibraryIdentity: true });
}

// Bind saved names before matching the scene text. A deleted or disabled
// character's name must not silently select another person's portrait.
export function redrawPlannerInput(input, shared, savedCharacters) {
    const enabled = selectEnabledCharacters(characterLibraryFromSettings(shared));
    const byId = new Map(enabled.map(character => [character.id, character]));
    const owners = new Map();
    const oldNames = new Map();
    const characterPrompts = input.characterPrompts.map((prompt, index) => {
        const saved = savedCharacters[index];
        const id = saved.libraryCharacterId;
        const previous = saved.baseName || saved.name;
        const current = id && byId.get(id);
        if (id && previous) {
            owners.set(previous.toLowerCase(), id);
            if (current && current.name !== previous) oldNames.set(id, previous);
        }
        if (current) owners.set(current.name.toLowerCase(), id);
        return { ...prompt, name: current?.name || previous, ...(saved.form ? { form: saved.form } : {}) };
    });
    const characterTags = enabled.filter(character => {
        const owner = owners.get(character.name.toLowerCase());
        return !owner || owner === character.id;
    }).map(character => {
        const aliases = (character.aliases || []).filter(alias => !owners.has(alias.toLowerCase()));
        if (oldNames.has(character.id)) aliases.push(oldNames.get(character.id));
        return { ...character, aliases };
    });
    const request = { ...input, characterPrompts };
    return { request, roster: directCharacterRoster(request, { characterTags }) };
}

function getMultimodalPlannerProfile(provider) {
    return { imageModelName: providerDefinition(provider).label, promptStyle: 'natural', centerMode: 'none', interactSyntax: 'plain', ucScope: 'global' };
}

export function generationGuidance(provider, settings, input = {}) {
    const preset = getActiveParamsPreset(settings);
    const params = getEffectiveParams(provider, settings, input.params);
    const ids = new Set(settings.characterReferences?.map(item => item.id));
    const names = (input.presentCharacters || []).filter(character => ids.has(character.libraryCharacterId))
        .map(character => character.baseName ?? character.name);
    return JSON.stringify({
        canvas: params.aspectRatio ?? params.size,
        styleRequest: input.positivePrefix ?? preset.positivePrefix,
        exclusions: input.negativePrompt ?? '',
        characters: input.characterPrompts ?? [],
        referenceImageCount: input.referenceImages?.length ?? 0,
        ...(activeStyleFiles(preset).length ? {
            styleReferenceUsage: 'The image service receives artistic style examples for every image. Follow the written style request and leave unspecified rendering choices to those examples. Plan the composition independently. Leave image numbering to the image service.',
        } : {}),
        ...(names.length ? {
            characterIdentityReferences: [...new Set(names)],
            characterReferenceUsage: 'The image service receives facial identity references for listed characters visible in each image. Choose the camera viewpoint from the story and user request. In action, specify the visible head angle relative to the camera separately from gaze direction, along with body pose, movement and expression. In costume, describe the current story outfit. Leave image numbering to the image service.',
        } : {}),
    });
}

export function naturalPlannerOptions(provider, settings, input = {}) {
    const customPrompts = settings.promptPresets?.find(item => item.id === settings.selectedPromptPresetId) || NATURAL_PROMPT_DEFAULTS;
    return { customPrompts, promptDefaults: NATURAL_PROMPT_DEFAULTS,
        plannerProfile: getMultimodalPlannerProfile(provider), systemInstruction: NON_EXPLICIT_ILLUSTRATION_INSTRUCTION,
        modelGuide: [customPrompts.tagGuideContent, generationGuidance(provider, settings, input)].filter(Boolean).join('\n\n'),
    };
}

export function adaptedDirectInput(input, tasks) {
    if (!Array.isArray(tasks) || tasks.length !== 1 || typeof tasks[0].scene !== 'string' || !tasks[0].scene.trim()) throw new TypeError(COPY.unadaptedInput);
    return { ...input, prompt: tasks[0].scene.trim(), negativePrompt: '', resolvedForms: tasks[0].resolvedForms,
        characterPrompts: assembleNaturalCharacters(tasks[0]) };
}
