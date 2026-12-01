import { resolveActiveProviderConfig } from '../../../agent-core/provider-resolution.js';

export function resolveCompactionProviderConfig(config, role = config?.compactionApi) {
    if (role !== 'logistics') return null;
    return resolveActiveProviderConfig(config, { role });
}
