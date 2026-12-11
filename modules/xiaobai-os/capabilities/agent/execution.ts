import { normalizeAgentSettings } from '../../../agent-core/config.js';
import { resolveExecutionProviderConfig } from '../../../agent-core/provider-resolution.js';

export const OS_AGENT_SCOPE = 'xiaobai-os';
export function resolveOsAgentProvider(value: unknown) {
    return resolveExecutionProviderConfig(normalizeAgentSettings((value || {}) as Record<string, unknown>), OS_AGENT_SCOPE);
}
