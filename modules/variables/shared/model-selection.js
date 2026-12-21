import { loadSharedAgentSettings } from '../../agent-core/settings-repository.js';
import { findModel, modelLabel, selectedModelId, MODEL_COPY } from '../../agent-core/models.js';

export async function variableModel(scope) {
    const settings = await loadSharedAgentSettings();
    const modelId = selectedModelId(settings, scope);
    const entry = findModel(settings, modelId);
    if (!entry) throw new Error(MODEL_COPY.missing);
    return { modelId, label: modelLabel(entry) };
}
