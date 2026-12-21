import { buildScenePlannerTask, generateAndParseScenePlan } from '../../shared/scene-planner.js';
import { createSceneSource, normalizeMessageSceneSourceText } from '../../shared/scene-source.js';
import { prepareChatSceneSelection } from '../../shared/scene-selection.js';
import { detectPresentCharacters, DEFAULT_MESSAGE_FILTER_RULES, toScenePlannerProgress } from '../../shared/draw-common.js';
import { characterLibraryFromSettings } from '../../shared/character-library.js';
import { getSharedDrawSettings, loadSharedDrawSettings } from '../../shared/draw-settings.js';
import { currentCharacterSettings } from '../../shared/character-library-runtime.js';
import { WorldbookProcessor } from '../../shared/worldbook-processor.js';
import { resolveEffectiveMaxImages } from '../../shared/max-images-override.js';
import { getActiveParamsPreset } from './settings-model.js';
import { naturalPlannerOptions, adaptedDirectInput, directCharacterRoster, redrawPlannerInput } from './planning-input.js';
import { captureReferenceSettings } from './reference-snapshot.js';
import { validateMultimodalInput } from './compiler.js';
import { collectToolBlocks } from '../../shared/custom-tools.js';
import { normalizeLayout } from '../../shared/scene-planner-layout.js';
import { createSandboxToolHost } from '../../shared/custom-tool-sandbox.js';

const plannerRetry = shared => ({ maxRetries: shared.plannerMaxRetries });

export async function buildPlannerOptions(provider, { message, settings, sharedSettings, signal, onStateChange,
    useWorldbook = true, stripImageMarkers = true, selection, ...input }) {
    const shared = currentCharacterSettings(sharedSettings || await loadSharedDrawSettings());
    const filterRules = shared.messageFilterRules?.length ? shared.messageFilterRules : DEFAULT_MESSAGE_FILTER_RULES;
    const selected = selection && prepareChatSceneSelection(message.mes, selection, filterRules);
    const text = stripImageMarkers ? normalizeMessageSceneSourceText(message.mes) : String(message.mes || '');
    const sceneSource = selected ? selected.fullSource : createSceneSource(text, { filterRules });
    const presentCharacters = detectPresentCharacters(sceneSource.content, characterLibraryFromSettings(shared), { includeLibraryIdentity: true });
    const worldbookEntries = useWorldbook && shared.worldbooks?.enabled && shared.worldbooks.uploadedBooks?.length
        ? new WorldbookProcessor().processFromEntries({
            entries: shared.worldbooks.uploadedBooks.flatMap(book => book.entries || []),
            contextText: `${sceneSource.content} ${presentCharacters.map(character => character.name).join(' ')}`,
            keywordFilterMode: shared.worldbooks.keywordFilterMode || 'auto',
        }) : null;
    return { sceneSource, selected, plannerOptions: {
        ...naturalPlannerOptions(provider, settings, { ...input, presentCharacters }), sceneSource, presentCharacters, worldbookEntries,
        useWorldInfo: useWorldbook && shared.useWorldInfo,
        maxImages: resolveEffectiveMaxImages(settings, getActiveParamsPreset(settings)),
        timeout: settings.timeout, plannerRetry: plannerRetry(shared), signal,
        onDiagnosticUpdate: diagnostic => onStateChange?.('llm', toScenePlannerProgress(diagnostic)),
    } };
}

function directPlannerOptions(provider, input, settings, presentCharacters) {
    return { ...naturalPlannerOptions(provider, settings, { ...input, presentCharacters }),
        sceneSource: createSceneSource(input.prompt), maxImages: 1, presentCharacters, useWorldInfo: false };
}

export function previewDirectInput(provider, input, settings, options = {}) {
    const shared = currentCharacterSettings(getSharedDrawSettings());
    const roster = directCharacterRoster(input, shared);
    const config = captureReferenceSettings(provider, settings, shared, roster);
    return buildScenePlannerTask({ ...directPlannerOptions(provider, input, config, roster), ...options, preview: true });
}

export function runMultimodalScenePlan(options, plan = generateAndParseScenePlan) {
    const { layout } = normalizeLayout(options.customPrompts?.layout);
    return plan(collectToolBlocks(layout).length
        ? { ...options, customToolHost: createSandboxToolHost({ document: globalThis.document }) }
        : options);
}

export async function planDirectInput(provider, input, settings, { signal, onStateChange, sceneConfig, onAgentRequest, presentCharacters, savedCharacters,
    plan = generateAndParseScenePlan } = {}) {
    validateMultimodalInput(provider, input);
    signal?.throwIfAborted();
    const shared = currentCharacterSettings(await loadSharedDrawSettings());
    signal?.throwIfAborted();
    onStateChange?.('llm', toScenePlannerProgress());
    const { request, roster } = savedCharacters?.length
        ? redrawPlannerInput(input, shared, savedCharacters)
        : { request: input, roster: presentCharacters ?? directCharacterRoster(input, shared) };
    const options = directPlannerOptions(provider, request, settings, roster);
    const tasks = await runMultimodalScenePlan({ ...options,
        signal, timeout: settings.timeout, plannerRetry: plannerRetry(shared),
        ...(sceneConfig ? { agentOptions: { providerConfig: sceneConfig } } : {}),
        onAgentRequest,
        onDiagnosticUpdate: diagnostic => onStateChange?.('llm', toScenePlannerProgress(diagnostic)),
    }, plan);
    signal?.throwIfAborted();
    return adaptedDirectInput(input, tasks);
}
