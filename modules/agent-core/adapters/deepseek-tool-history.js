const TOOL_HISTORY_REASONING_MISSING = Object.freeze({
    code: 'AGENT_TOOL_HISTORY_REASONING_MISSING',
    message: 'DeepSeek 思考模式下调用工具时，历史里每次工具调用都必须带非空思考内容；'
        + '有一条工具调用既无思考也无说明文字。请为该条助手消息补上说明文字，或关闭思考。',
});

// Caller-built exchanges have no provider response to replay. Use only the
// stated intent of this call, never another turn's reasoning or a placeholder.
export function deepSeekToolIntent(content) {
    if (typeof content === 'string' && content.trim()) return content;
    throw Object.assign(new Error(TOOL_HISTORY_REASONING_MISSING.message), { code: TOOL_HISTORY_REASONING_MISSING.code });
}
