export const AGENT_API_ROLES = Object.freeze([
    { value: 'main', label: '主 API', presetKey: 'currentPresetName', formKey: 'mainConfig' },
    { value: 'delegate', label: '分身 API', presetKey: 'delegatePresetName', formKey: 'delegateConfig' },
    { value: 'logistics', label: '后勤 API', presetKey: 'logisticsPresetName', formKey: 'logisticsConfig' },
]);
export const AGENT_API_LABELS = Object.freeze(Object.fromEntries(AGENT_API_ROLES.map(({ value, label }) => [value, label])));
export const AGENT_API_COPY = Object.freeze({
    execution: '执行 API', configure: '配置 API', unassigned: '选择预设',
    invalidRole: '执行 API 选择无效。',
    missing: role => `请先配置${AGENT_API_LABELS[role]}。`,
    deletePreset: '删除闲置预设',
    noUnused: '所有预设都在使用中',
    inUse: labels => `${labels.join('、')}正在使用该预设，请先切换预设。`,
});

export function isAgentApiRole(value) { return typeof value === 'string' && Object.hasOwn(AGENT_API_LABELS, value); }
export function agentApiRole(value = 'main') {
    if (!isAgentApiRole(value)) throw new Error(AGENT_API_COPY.invalidRole);
    return value;
}
export function rolePresetName(config, role = 'main') {
    return config?.[AGENT_API_ROLES.find(item => item.value === agentApiRole(role)).presetKey] || '';
}
export function rolePreset(config, role = 'main') {
    const name = rolePresetName(config, role);
    return config?.presets && Object.hasOwn(config.presets, name) ? config.presets[name] : undefined;
}
export function executionApi(config, scope) {
    const choices = config?.executionApis;
    return choices && Object.hasOwn(choices, scope) ? agentApiRole(choices[scope]) : 'main';
}
