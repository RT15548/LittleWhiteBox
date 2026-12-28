import { resolveResultToolCalls } from '../../../agent-core/runtime/protocol.js';
import { TOOL_ARGUMENTS_INVALID } from '../../../agent-core/runtime/tool-arguments.js';
import { toolOutcome } from '../ui/tool-activity.js';

const SPLIT_OUTPUT = '上一条回复达到了输出上限。请从已完成的部分接着做，每次只写一个能独立完成的小段。';

export function continuationPrompt(truncated, deliveryStep) {
    if (deliveryStep && !truncated) return deliveryStep;
    const resume = truncated ? SPLIT_OUTPUT : '上一条回复没有正文或工具调用。还有未完成的工作时，请继续执行。';
    return [resume, deliveryStep || '任务完成后再给出最终答复。'].join('\n');
}

// Compare parsed arguments, ignoring object key order but preserving array order.
export function orderedObject(_key, value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
}

export function createSuccessReminder() {
    let previous;
    let count = 0;
    return (name, args, result) => {
        if (toolOutcome(result, name).status !== 'succeeded') {
            previous = undefined;
            return result;
        }
        const key = JSON.stringify([name, args], orderedObject);
        count = key === previous ? count + 1 : 1;
        previous = key;
        if (![3, 5, 8].includes(count)) return result;
        return { ...result, reminder: `你已连续 ${count} 次用相同参数成功调用 ${name}。请先核对现有结果。若仍缺信息，换一组参数或换个方法。` };
    };
}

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
                const feedback = [result.truncated === true && SPLIT_OUTPUT, `${tool}的${issue}。该回复中的工具调用均未执行。`].filter(Boolean).join('\n');
                if (pending) throw new Error(feedback, { cause: error });
                pending = feedback;
                return null;
            }
        },
    };
}
