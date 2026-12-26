export const TOOL_ARGUMENTS_INVALID = 'AGENT_TOOL_ARGUMENTS_INVALID';

// A complete but rejected call can inform a revision. Keep it off the public
// error and out of replayable tool calls. Only its originating attempt sees it.
export const rejectedToolCalls = new WeakMap();

export function rememberRejectedCall(result, error, details) {
    if (result.toolCalls.length === 1 && result.completion === 'complete' && !result.truncated) {
        rejectedToolCalls.set(error, { name: error.toolName, ...details });
    }
}

const INVALID_JSON_MESSAGE = name => `${name} 参数 JSON 解析失败，本次调用未执行。请修正 JSON 后重新调用。`;

export function parseToolCallArguments(toolCall) {
    try {
        return { args: JSON.parse(toolCall.arguments || '{}') };
    } catch (error) {
        return {
            failure: {
                ok: false,
                error: TOOL_ARGUMENTS_INVALID,
                toolName: toolCall.name,
                message: INVALID_JSON_MESSAGE(toolCall.name),
                raw: error.message,
            },
        };
    }
}
