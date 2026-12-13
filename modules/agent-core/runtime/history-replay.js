import { resolveModelFamily } from '../reasoning-capabilities.js';
import { dropInvalidatedThinkingFromMessage } from './protocol.js';

// DeepSeek Messages requires the entire original tool turn even across a prefix change.
export function preserveToolThinking(config = {}) {
    return config.provider === 'anthropic' && resolveModelFamily(config.model) === 'deepseek';
}

export function replayAfterPrefixChange(messages, config) {
    if (preserveToolThinking(config)) return messages;
    return messages.map(dropInvalidatedThinkingFromMessage);
}
