import { AGENT_API_ROLES, AGENT_API_COPY, agentApiRole } from './api-roles.js';

export const PRESET_LIBRARY_COPY = Object.freeze({
    changed: '预设库已更新，请重新选择预设。',
    numericOrder: '名称为纯数字的预设会固定排在最前，无法调整到这个顺序',
});

export function presetUsers(config, name) {
    return AGENT_API_ROLES.filter(({ presetKey }) => config[presetKey] === name);
}

// Both the editor preview and the storage transaction apply the same intent.
// Only the transaction owns the final preset contents, order and role bindings.
export function applyPresetLibraryEdit(config, edit) {
    const { presets } = config;
    const names = Object.keys(presets);
    const { type, source, name } = edit;
    if (type === 'reorder') {
        const order = [...new Set([...edit.names.filter(key => Object.hasOwn(presets, key)), ...names])];
        const ordered = Object.fromEntries(order.map(key => [key, presets[key]]));
        if (Object.keys(ordered).some((key, i) => key !== order[i])) throw new Error(PRESET_LIBRARY_COPY.numericOrder);
        return { ...config, presets: ordered };
    }
    const bind = target => {
        const { presetKey } = AGENT_API_ROLES.find(item => item.value === agentApiRole(edit.role));
        return { ...config, [presetKey]: target };
    };
    if (type !== 'create' && !Object.hasOwn(presets, source)) throw new Error(PRESET_LIBRARY_COPY.changed);
    if (type === 'select') return bind(source);
    if (type === 'update') {
        return { ...bind(source), presets: { ...presets, [source]: edit.preset } };
    }
    const index = names.indexOf(source);
    if (type === 'delete') {
        const users = presetUsers(config, source);
        if (users.length) throw new Error(AGENT_API_COPY.inUse(users.map(item => item.label)));
        return { ...config, presets: Object.fromEntries(names.filter(key => key !== source).map(key => [key, presets[key]])) };
    }
    if (!name || Object.hasOwn(presets, name)) throw new Error(PRESET_LIBRARY_COPY.changed);
    if (type === 'rename') {
        return { ...config, presets: Object.fromEntries(names.map(key => [key === source ? name : key, presets[key]])),
            ...Object.fromEntries(AGENT_API_ROLES.map(({ presetKey }) => [presetKey, config[presetKey] === source ? name : config[presetKey]])) };
    }
    if (type !== 'create' && type !== 'duplicate') throw new Error(PRESET_LIBRARY_COPY.changed);
    const entries = Object.entries(presets);
    entries.splice(index + 1, 0, [name, type === 'create' ? edit.preset : presets[source]]);
    return { ...(type === 'create' ? bind(name) : config), presets: Object.fromEntries(entries) };
}
