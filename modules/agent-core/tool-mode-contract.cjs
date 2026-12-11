'use strict';

const NATIVE_SIMPLE = 'native-simple';
const TOOL_MODE_OPTIONS = Object.freeze([
    { value: 'native', label: '原生 Tool Calling' },
    { value: 'tagged-json', label: 'Tagged JSON 兼容模式' },
    { value: NATIVE_SIMPLE, label: '原生工具（简化参数）' },
]);

const isToolModeProvider = provider => provider === 'openai-compatible' || provider === 'sillytavern-openai-compatible';

module.exports = { NATIVE_SIMPLE, TOOL_MODE_OPTIONS, isToolModeProvider };
