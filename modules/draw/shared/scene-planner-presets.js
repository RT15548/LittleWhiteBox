import { updateScenePlannerPresetOpenings } from './scene-planner-opening-migration.js';

export const PHYSICAL_POV_PRESET_NAME = 'Physical POV • Through Your Eyes | V5 Curated EN 1.1 • Stats';
const PHYSICAL_POV_PROMPT_VERSION = 15;

export const SCENE_PLANNER_PRESET_NAMES = Object.freeze({
    normal: '新版-完整规则',
    pov: '新版-第一人称完整规则',
    physicalPov: PHYSICAL_POV_PRESET_NAME,
});

export function isPovPromptPreset(name) {
    return name === SCENE_PLANNER_PRESET_NAMES.pov
        || name === SCENE_PLANNER_PRESET_NAMES.physicalPov
        || name === '默认-第一人称完整规则';
}

function selectAfterInstall(existing, selectedId, added) {
    const current = existing.find(preset => preset?.id === selectedId);
    return isPovPromptPreset(current?.name) ? added[1].id : added[0].id;
}

export function promptPresetKind(preset) {
    if (preset?.name === PHYSICAL_POV_PRESET_NAME) return 'physicalPov';
    if (isPovPromptPreset(preset?.name)) return 'pov';
    return preset?.name === SCENE_PLANNER_PRESET_NAMES.normal ? 'normal' : null;
}

function createPhysicalPovPreset(defaults) {
    const topSystem = typeof defaults?.physicalTopSystem === 'string' ? defaults.physicalTopSystem.trim() : '';
    const sceneRules = typeof defaults?.physicalSceneRules === 'string' ? defaults.physicalSceneRules.trim() : '';
    const guide = typeof defaults?.physicalV5Guide === 'string' ? defaults.physicalV5Guide.trim() : '';
    if (!topSystem || !sceneRules || !guide) return null;
    return {
        id: `prompt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        name: PHYSICAL_POV_PRESET_NAME,
        topSystem,
        sceneRules,
        modelGuideOverrides: { v5: guide },
    };
}

/** Fresh editable copies; the provider supplies its own guide representation. */
export function createScenePlannerDefaultPresets(defaults) {
    const presets = [false, true].map(pov => ({
        id: `prompt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        name: pov ? SCENE_PLANNER_PRESET_NAMES.pov : SCENE_PLANNER_PRESET_NAMES.normal,
        topSystem: pov ? defaults.topSystemPov : defaults.topSystem,
        sceneRules: defaults.sceneRules,
        ...(typeof defaults.tagGuideContent === 'string'
            ? { tagGuideContent: defaults.tagGuideContent }
            : { modelGuideOverrides: {} }),
    }));
    const physicalPov = createPhysicalPovPreset(defaults);
    if (physicalPov) presets.push(physicalPov);
    return presets;
}

/**
 * Install missing bundled presets without replacing the user's selection. The Physical POV
 * prompt is added once at template version 15; deleting it afterwards is respected.
 */
export function installScenePlannerPresets(settings, defaults, targetVersion, { installVersion }) {
    if (!Number.isInteger(targetVersion) || targetVersion <= 0) {
        throw new TypeError('targetVersion is required');
    }
    const source = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
    if (Number(source._promptTemplateVersion) >= targetVersion) {
        return { settings: source, installed: false, changed: false };
    }
    for (const key of ['topSystem', 'topSystemPov', 'sceneRules']) {
        if (typeof defaults?.[key] !== 'string' || !defaults[key].trim()) {
            throw new Error(`提示词模板尚未加载：${key}`);
        }
    }
    if (Object.hasOwn(defaults, 'tagGuideContent') && !defaults.tagGuideContent?.trim()) {
        throw new Error('提示词模板尚未加载：tagGuideContent');
    }
    const existing = Array.isArray(source.promptPresets) ? source.promptPresets : [];
    if (existing.length && Number(source._promptTemplateVersion) >= installVersion) {
        const promptPresets = updateScenePlannerPresetOpenings(existing, defaults);
        const physical = createPhysicalPovPreset(defaults);
        if (physical && Number(source._promptTemplateVersion) < PHYSICAL_POV_PROMPT_VERSION
            && !promptPresets.some(preset => promptPresetKind(preset) === 'physicalPov')) {
            promptPresets.push(physical);
        }
        return {
            settings: { ...source, promptPresets, _promptTemplateVersion: targetVersion },
            installed: false,
            changed: true,
        };
    }
    const added = createScenePlannerDefaultPresets(defaults);
    const existingNames = new Set(existing.map(preset => preset?.name));
    const hasExistingDefaults = added.some(preset => existingNames.has(preset.name));
    const missing = added.filter(preset => !existingNames.has(preset.name));
    const selected = existing.find(preset => preset?.id === source.selectedPromptPresetId);
    const selectedPromptPresetId = hasExistingDefaults
        ? (selected?.id ?? existing.find(preset => added.some(item => item.name === preset?.name))?.id)
        : selectAfterInstall(existing, source.selectedPromptPresetId, added);
    return {
        settings: {
            ...source,
            promptPresets: [...existing, ...missing],
            selectedPromptPresetId,
            _promptTemplateVersion: targetVersion,
        },
        installed: !hasExistingDefaults,
        changed: true,
    };
}

export const SCENE_PLANNER_PRESET_INSTALL_NOTICE =
    `提示词预设已升级：当前已切换到「${SCENE_PLANNER_PRESET_NAMES.normal}」系列，旧预设仍保留在列表中可随时切回。`;
