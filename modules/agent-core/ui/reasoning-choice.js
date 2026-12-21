import { getReasoningEffortOptions, getReasoningModeOptions } from '../reasoning-capabilities.js';
import { REASONING_MODE_OPTIONS } from '../reasoning-config.js';

// For level-based models, selecting an effort already means "on".
// Display the effective level of old implicit choices without writing it back.
export function reasoningChoice(capability, reasoning) {
    const { intensity } = capability;
    const levels = intensity.kind === 'effort';
    const modes = getReasoningModeOptions(capability).filter(option => !levels || option.value !== 'on');
    return {
        label: levels ? '思考强度' : '思考模式',
        options: [...modes, ...getReasoningEffortOptions(capability)],
        value: levels && reasoning.mode === 'on' ? reasoning.effort || intensity.defaultValue : reasoning.mode,
    };
}

export function applyReasoningChoice(reasoning, value) {
    return REASONING_MODE_OPTIONS.some(option => option.value === value)
        ? { ...reasoning, mode: value }
        : { ...reasoning, mode: 'on', effort: value };
}
