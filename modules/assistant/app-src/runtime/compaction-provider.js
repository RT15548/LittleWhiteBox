import { resolveActiveProviderConfig } from '../../../agent-core/provider-resolution.js';
import { selectedModelId } from '../../../agent-core/models.js';

export function resolveCompactionProviderConfig(config) {
    if (!Object.hasOwn(config?.selections ?? {}, 'compaction')) return null;
    const modelId = selectedModelId(config, 'compaction');
    return { ...resolveActiveProviderConfig(config, { modelId }), modelId };
}
