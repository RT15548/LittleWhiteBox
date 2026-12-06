import { resolveResultToolCalls } from '../../../agent-core/runtime/protocol.js';
import { TOOL_ARGUMENTS_INVALID } from '../../../agent-core/runtime/tool-arguments.js';

// Only a rejected model reply is replaced by a correction request. No tool in it was dispatched.
export function createToolBatchFeedback() {
    let pending = '';
    return {
        get pending() { return pending; },
        resolve(result, config, options) {
            try {
                const calls = resolveResultToolCalls(result, config, options);
                pending = '';
                return calls;
            } catch (error) {
                if (error.code !== TOOL_ARGUMENTS_INVALID) throw error;
                const tool = /^[\w.-]{1,64}$/u.test(error.toolName ?? '') ? `工具「${error.toolName}」` : '工具';
                const issue = { trailing_data: '参数对象结束后还有额外内容', invalid_json: '参数无法解析为 JSON', not_object: '参数不是 JSON 对象' }[error.argumentIssue];
                const feedback = `${result.truncated === true ? '该回复达到了输出上限。' : ''}${tool}的${issue}。该回复中的工具调用均未执行。`;
                if (pending) throw new Error(feedback, { cause: error });
                pending = feedback;
                return null;
            }
        },
    };
}
