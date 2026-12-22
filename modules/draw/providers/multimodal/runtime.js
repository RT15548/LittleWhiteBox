import { getRequestHeaders } from '../../../../../../../../script.js';
import { getCurrentUserHandle } from '../../../../../../../user.js';
import { sha256 } from '../../../../libs/js-sha256.mjs';
import { createImageBackendJobsClient, readImageBlobBase64 } from '../../shared/backend-image-jobs.js';
import { resolveDrawAgentProviderConfig } from '../../shared/draw-agent.js';
import { stableSerialize } from '../../shared/generation-fingerprint.js';
import { capturePublicGallery } from '../../shared/public-gallery.js';
import { generateCollectedDrawResult } from '../../shared/public-api.js';
import { createDirectGeneration } from './direct-generation.js';
import { createMultimodalChatRuntime } from './chat-runtime.js';
import { planDirectInput } from './planning.js';
import { directCharacterRoster } from './planning-input.js';
import { captureReferenceSettings, holdReferenceSnapshot, withHeldReferences } from './reference-snapshot.js';
import { prepareNovelReferenceBackend } from '../novelai/character-reference-backend.js';
import { loadSharedDrawSettings } from '../../shared/draw-settings.js';
import { currentCharacterSettings } from '../../shared/character-library-runtime.js';
import { getActiveParamsPreset, PROVIDERS } from './settings-model.js';
import { getSettings, loadSettings } from './settings.js';
import { createMultimodalFrontendTransport } from './frontend-transport.js';
import { drawNotify } from '../../shared/draw-toast.js';
import { formatOpenAiImageMismatch } from './openai-image-errors.js';

const client = createImageBackendJobsClient({ getHeaders: getRequestHeaders, getOwner: getCurrentUserHandle });

export function createMultimodalPublicGeneration(provider, jobs = client, plan = planDirectInput, frontend = createMultimodalFrontendTransport(provider)) {
    const adapter = createDirectGeneration(provider, { jobs, frontend, plan, snapshot: () => loadSettings(provider),
        prepareReferences: signal => prepareNovelReferenceBackend(getRequestHeaders, signal) });
    return { ...adapter, async generate(request, settings, options = {}) {
        options.signal?.throwIfAborted();
        const shared = currentCharacterSettings(await loadSharedDrawSettings());
        const presentCharacters = options.presentCharacters ?? directCharacterRoster(request, shared);
        const captured = settings.characterReferences ? settings : captureReferenceSettings(provider, settings, shared, presentCharacters);
        return withHeldReferences(captured, config => adapter.generate(request, config, { ...options, presentCharacters }));
    } };
}

export function captureMultimodalGeneration(execution, input, resolveScene = resolveDrawAgentProviderConfig, provider) {
    // A style preset can be replaced while the scene connection is still loading.
    return withHeldReferences(execution, settings => prepareSnapshot(settings, input, resolveScene, provider));
}

async function prepareSnapshot(execution, input, resolveScene, provider) {
    const { apiBaseUrl, apiKey, timeout, sendMode, authMode, imageApi, responsesModel, overrideSize, promptPresets, selectedPromptPresetId } = execution;
    const { styleReferenceEnabled, styleReferenceFiles, ...paramsPreset } = getActiveParamsPreset(execution);
    const [{ providerConfig: sceneConfig }, shared] = await Promise.all([resolveScene({ timeout }), loadSharedDrawSettings().then(currentCharacterSettings)]);
    const presentCharacters = directCharacterRoster(input, shared);
    const captured = captureReferenceSettings(provider, execution, shared, presentCharacters);
    // Cache the actual portrait attached to each form, independently of local IDs.
    const files = new Map(captured.characterReferences.map(({ id, ...portrait }) => [id, portrait]));
    const roster = presentCharacters.map(({ libraryCharacterId, ...form }) => ({ ...form, ...files.get(libraryCharacterId) }));
    const fingerprint = {
        characterRoster: sha256(stableSerialize(roster)),
        // Native Gemini requests keep the cache key used before auth was selectable.
        imageConnection: sha256(stableSerialize({ apiBaseUrl, apiKey, sendMode, imageApi, responsesModel,
            ...(authMode === 'bearer' ? { authMode } : {}) })),
        sceneConfig: sha256(stableSerialize(sceneConfig)),
        timeout, overrideSize,
        paramsPreset,
        ...(styleReferenceEnabled ? { styleReferences: sha256(stableSerialize(styleReferenceFiles)) } : {}),
        promptPreset: promptPresets.find(preset => preset.id === selectedPromptPresetId),
    };
    return { execution: captured, sceneConfig, presentCharacters, fingerprint, dispose: holdReferenceSnapshot(captured) };
}

export const multimodalProviders = Object.fromEntries(Object.keys(PROVIDERS).map(provider => {
    const publicGeneration = createMultimodalPublicGeneration(provider);
    const openSettings = options => import('./settings-ui.js').then(ui => ui.openSettings(provider, options));
    const closeSettings = () => import('./settings-ui.js').then(ui => ui.closeSettings(provider));
    const chat = createMultimodalChatRuntime(provider, client, { openSettings, closeSettings });
    const facade = {
        ...chat.facade,
        openSettings,
        buildPromptData(input) {
            const settings = getSettings(provider);
            const preset = getActiveParamsPreset(settings);
            const prompt = input.prompt ?? input.tags;
            // Keep guidance separate until the scene model adapts the request.
            return { tags: prompt, positive: prompt, positivePrefix: input.positivePrefix ?? preset.positivePrefix,
                negativePrompt: input.negativePrompt ?? input.negative, characterPrompts: input.characterPrompts,
                referenceImages: input.referenceImages, params: input.params,
                overrideSize: input.overrideSize };
        },
        getGenerationSnapshot(input = {}) {
            return captureMultimodalGeneration(getSettings(provider), input, resolveDrawAgentProviderConfig, provider);
        },
        async generateImage({ generationConfig = getSettings(provider), sceneConfig, presentCharacters, onPromptData, onQueueStateChange, signal, ...request } = {}) {
            let requested;
            const [image] = await publicGeneration.generate(request, generationConfig, { signal, sceneConfig, presentCharacters,
                onPrepared: ({ providerMetadata, promptData }) => {
                    requested = providerMetadata?.requestedOutputFormat;
                    onPromptData?.(promptData);
                },
                onProgress: ({ state, ...info }) => onQueueStateChange?.(state === 'progress' ? 'start' : state, info) });
            const notice = formatOpenAiImageMismatch(requested, image.type);
            if (notice) drawNotify.warning(notice);
            return readImageBlobBase64(image);
        },
    };
    return [provider, { ...chat, facade, publicGeneration }];
}));

export async function generateTestImage(provider, { settings, signal, onProgress, onAgentRequest, ...request } = {}) {
    const saveImages = capturePublicGallery(request, provider);
    const { publicGeneration: adapter } = multimodalProviders[provider];
    return generateCollectedDrawResult({
        adapter: { generate: (input, config, options) => adapter.generate(input, config, { ...options, onAgentRequest }) },
        request, settings: settings ?? await adapter.snapshot(), saveImages, signal, onProgress,
    });
}
