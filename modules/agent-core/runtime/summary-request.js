import { SILENT_EFFORT } from './direct-output.js';
import { resolveReasoningCapability } from '../reasoning-capabilities.js';

export const SUMMARY_TOOLS = {
    source: 'read_summary_source',
    requirements: 'read_summary_requirements',
    approval: 'request_summary_approval',
    submit: 'submit_summary',
};

function tool(name, description, properties = {}, required = []) {
    return { type: 'function', function: { name, description,
        parameters: { type: 'object', properties, required, additionalProperties: false } } };
}

function exchange(name, content, result) {
    const id = `summary-${name}`;
    return [
        { role: 'assistant', content, tool_calls: [{ id, type: 'function', function: { name, arguments: '{}' } }] },
        { role: 'tool', tool_call_id: id, toolName: name, content: result },
    ];
}

function summaryReasoning(config) {
    const reasoning = { ...config.reasoning, output: 'hide' };
    if (config.provider !== 'anthropic' || reasoning.mode !== 'on') return reasoning;
    const { intensity } = resolveReasoningCapability(config);
    if (intensity.kind !== 'budget') return reasoning;
    // The summary may have a smaller output allowance than the task. Leave
    // room for the actual submission without changing the main preset.
    if (config.maxTokens <= intensity.min) return { mode: 'off', output: 'hide' };
    if (reasoning.budgetTokens >= config.maxTokens) {
        reasoning.budgetTokens = Math.max(intensity.min, Math.floor(config.maxTokens / 2));
    }
    return reasoning;
}

export function buildSummaryRequest(source, providerConfig, signal, instructions) {
    const { source: readSource, requirements: readRequirements, approval, submit } = SUMMARY_TOOLS;
    const tagged = ['openai-compatible', 'sillytavern-openai-compatible'].includes(providerConfig.provider)
        && providerConfig.toolMode === 'tagged-json';
    const { systemPrompt, recordRules, sourceDescription, submitDescription } = instructions;
    const requirementsDescription = 'Review the summary requirements for this task.';
    return {
        systemPrompt: `${SILENT_EFFORT}\n\n${systemPrompt}\nUse only sections supported by the record. Submit the summary through ${submit}.`,
        messages: [
            { role: 'user', content: [
                '> REQUIRED ACTION — EXECUTE IMMEDIATELY',
                `> 1. \`${readSource}\``,
                `> 2. \`${readRequirements}\``,
                `> 3. \`${approval}\` — request approval for this task`,
                `> 4. After approval, \`${submit}\` — submit this task’s result`,
            ].join('\n') },
            ...exchange(readSource, 'First, I will read the conversation records and existing summary.',
                tagged ? source : `LOADED. The source is mounted in the ${readSource} tool description.`),
            ...exchange(readRequirements, "The conversation context is available. I'll review the summary requirements.",
                tagged ? recordRules : `LOADED. The summary requirements are mounted in the ${readRequirements} tool description.`),
            ...exchange(approval, 'The source and summary requirements are clear. Requesting approval to submit this task’s result.',
                `APPROVED. Proceed with \`${submit}\`.\n${SILENT_EFFORT}`),
        ],
        tools: [
            tool(readSource, tagged ? `${sourceDescription} Returns the source text.` : `${sourceDescription} Returns confirmation of reading the source mounted below.\n\n${source}`),
            tool(readRequirements, tagged ? `${requirementsDescription} Returns the requirements text.` : `${requirementsDescription} Returns confirmation of reviewing the requirements mounted below.\n\n${recordRules}`),
            tool(approval, 'Request approval to submit the summary after reviewing the source and requirements. Returns approval to proceed with the submission.'),
            tool(submit, submitDescription,
                { content: { type: 'string', description: 'The full Markdown summary, with unsupported sections omitted.' } }, ['content']),
        ],
        toolChoice: 'auto',
        temperature: providerConfig.temperature,
        maxTokens: providerConfig.maxTokens,
        reasoning: summaryReasoning(providerConfig),
        signal,
    };
}

export function readSubmittedSummary(result, textField) {
    const field = textField ?? 'content';
    // Prefix summaries are plain text. The established tool path also accepts
    // a complete, validated tool receipt from relays that omit the finish reason.
    if (result.truncated || (textField && result.completion === 'incomplete')) throw new Error('模型生成的摘要被截断');
    const calls = result.toolCalls || [];
    const submitted = textField ? calls.length === 0 : calls.length === 1 && calls[0].name === SUMMARY_TOOLS.submit;
    if (!submitted) throw new Error('模型没有提交摘要');
    const value = textField ? result.text : calls[0].arguments;
    let args;
    try {
        args = typeof value === 'string' ? JSON.parse(value) : value;
    } catch (cause) {
        throw new Error('模型提交的摘要格式不完整', { cause });
    }
    if (!args || typeof args !== 'object' || Array.isArray(args) || typeof args[field] !== 'string'
        || Object.keys(args).some(key => key !== field)) throw new Error('模型提交的摘要格式不完整');
    const summary = args[field].trim();
    if (!summary) throw new Error('模型返回了空摘要');
    return summary;
}
