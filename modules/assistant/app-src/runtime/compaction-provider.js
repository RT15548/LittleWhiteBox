import { resolveActiveProviderConfig } from '../../../agent-core/provider-resolution.js';

export function resolveCompactionProviderConfig(config) {
    if (!Object.hasOwn(config?.selections ?? {}, 'compaction')) return null;
    return resolveActiveProviderConfig(config, { scope: 'compaction' });
}
