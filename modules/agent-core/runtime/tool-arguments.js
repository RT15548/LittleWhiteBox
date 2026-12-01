export const TOOL_ARGUMENTS_INVALID = 'AGENT_TOOL_ARGUMENTS_INVALID';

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
