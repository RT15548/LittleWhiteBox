import OpenAI from 'openai';
import { Stream } from 'openai/core/streaming';
import { buildSamplingParameters } from '../sampling.js';
import { resolveAgentAuth } from '../provider-auth.js';
import { readResponseCompletion } from '../runtime/response-completion.js';
import { inBandProviderError } from '../runtime/provider-error.js';
import {
    buildEffectiveReasoningConfig,
    buildSdkRequestInspection,
} from './request-inspection.js';
import {
    resolveResponsesInstructionRole,
    resolveTaskReasoning,
    shouldOmitTemperatureForReasoning,
} from '../reasoning-capabilities.js';
import { isReasoningOutputVisible } from '../reasoning-config.js';
import { stripToolProtocolMarker } from './tool-protocol-marker.js';

function cloneJson(value) {
    if (value === undefined) return undefined;
    try {
        return JSON.parse(JSON.stringify(value));
    } catch {
        return undefined;
    }
}

function buildReplayableResponseOutput(output) {
    const cloned = cloneJson(Array.isArray(output) ? output : []);
    if (!Array.isArray(cloned)) return [];

    cloned.forEach((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return;

        // OpenAI's streaming SDK adds parsed projections to finalResponse().
        // They are useful to SDK consumers but are not legal Responses input fields.
        if (item.type === 'function_call') {
            delete item.parsed_arguments;
        }
        if (item.type === 'message' && Array.isArray(item.content)) {
            item.content.forEach((part) => {
                if (!part || typeof part !== 'object' || Array.isArray(part)) return;
                delete part.parsed;
            });
        }
    });

    return cloned;
}

function buildUserOrSystemMessage(role, content) {
    return {
        type: 'message',
        role,
        content: buildInputContent(content),
    };
}

function buildAssistantMessage(content) {
    return {
        role: 'assistant',
        content: typeof content === 'string' ? content : '',
    };
}

function buildInputContent(content) {
    if (typeof content === 'string') {
        return [{ type: 'input_text', text: content }];
    }
    if (!Array.isArray(content)) {
        return [{ type: 'input_text', text: '' }];
    }
    const parts = content.map((part) => {
        if (!part || typeof part !== 'object') return null;
        if (part.type === 'image_url' && part.image_url?.url) {
            return {
                type: 'input_image',
                image_url: part.image_url.url,
            };
        }
        if (part.type === 'text') {
            return {
                type: 'input_text',
                text: part.text || '',
            };
        }
        return null;
    }).filter(Boolean);
    return parts.length ? parts : [{ type: 'input_text', text: '' }];
}

function pushThought(thoughts, label, text) {
    const normalized = String(text || '').trim();
    if (!normalized) return;
    thoughts.push({
        label,
        text: normalized,
    });
}

function collectReasoningParts(thoughts, parts = [], labelMap = {}) {
    (parts || []).forEach((part) => {
        if (!part || typeof part !== 'object') return;
        if (part.type === 'reasoning_text') {
            pushThought(thoughts, labelMap.reasoning || '推理文本', part.text);
            return;
        }
        if (part.type === 'summary_text') {
            pushThought(thoughts, labelMap.summary || '推理摘要', part.text);
        }
    });
}

function extractThoughts(output = []) {
    const thoughts = [];

    (output || []).forEach((item) => {
        if (!item || typeof item !== 'object') return;
        if (item.type !== 'reasoning') return;

        collectReasoningParts(thoughts, item.content, {
            reasoning: '推理文本',
            summary: '推理摘要',
        });
        collectReasoningParts(thoughts, item.summary, {
            reasoning: '推理文本',
            summary: '推理摘要',
        });
    });

    return thoughts;
}

function extractResponseText(response) {
    if (typeof response?.output_text === 'string' && response.output_text.trim()) {
        return response.output_text.trim();
    }

    const chunks = [];
    (Array.isArray(response?.output) ? response.output : []).forEach((item) => {
        if (!item || typeof item !== 'object') return;
        if (item.type === 'message' && Array.isArray(item.content)) {
            item.content.forEach((part) => {
                if (!part || typeof part !== 'object') return;
                if (part.type === 'output_text' && typeof part.text === 'string' && part.text.trim()) {
                    chunks.push(part.text.trim());
                    return;
                }
                if (part.type === 'refusal' && typeof part.refusal === 'string' && part.refusal.trim()) {
                    chunks.push(part.refusal.trim());
                }
            });
            return;
        }

        if (typeof item.text === 'string' && item.text.trim()) {
            chunks.push(item.text.trim());
        }
    });

    return chunks.join('\n').trim();
}

function assertResponsesResponseShape(response) {
    if (response && typeof response === 'object'
        && !Array.isArray(response)
        && !Object.prototype.hasOwnProperty.call(response, 'choices')
        && Array.isArray(response.output)) {
        return;
    }
    const error = new Error('当前端点返回的不是 Responses API，请改用 OpenAI 兼容。');
    error.name = 'OpenAIResponsesEndpointMismatchError';
    error.code = 'OPENAI_RESPONSES_ENDPOINT_MISMATCH';
    throw error;
}

function responsesTerminationError(status) {
    const error = new Error(status === 'failed' ? 'Responses 生成失败。' : 'Responses 生成已取消。');
    error.name = 'OpenAIResponsesTerminationError';
    error.code = status === 'failed' ? 'OPENAI_RESPONSES_FAILED' : 'OPENAI_RESPONSES_CANCELLED';
    return error;
}

function buildInputMessages(task, instructionRole) {
    const messages = stripToolProtocolMarker(task.messages || []);
    // The same prompt can arrive both as systemPrompt and in the budgeted history.
    const parts = [task.systemPrompt, ...messages.filter(message => message.role === 'system').map(message => message.content)]
        .map(text => String(text || '').trim()).filter(Boolean);
    const input = parts.length ? [{ role: instructionRole, content: [...new Set(parts)].join('\n\n') }] : [];

    for (const message of messages) {
        if (message.role === 'system') continue;

        if (message.role === 'tool') {
            input.push({
                type: 'function_call_output',
                call_id: message.tool_call_id || 'missing_tool_call_id',
                output: message.content,
            });
            continue;
        }

        if (message.role === 'assistant'
            && Array.isArray(message?.providerPayload?.openAIResponseOutput)
            && message.providerPayload.openAIResponseOutput.length) {
            input.push(...buildReplayableResponseOutput(message.providerPayload.openAIResponseOutput));
            continue;
        }

        if (message.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length) {
            if (message.content?.trim()) {
                input.push(buildAssistantMessage(message.content));
            }
            message.tool_calls.forEach((toolCall, index) => {
                input.push({
                    type: 'function_call',
                    call_id: toolCall.id || `function_call_${index + 1}`,
                    name: toolCall.function?.name || '',
                    arguments: toolCall.function?.arguments || '{}',
                    status: 'completed',
                });
            });
            continue;
        }

        if (message.role === 'assistant') {
            input.push(buildAssistantMessage(message.content || ''));
            continue;
        }

        input.push(message.role === 'user'
            ? buildUserOrSystemMessage(message.role, message.content || '')
            : {
                role: message.role,
                content: typeof message.content === 'string' ? message.content : '',
            });
    }

    return input;
}

// ResponseStream validates events before notifying listeners. Keep the SDK's SSE
// decoder and cancellation handling, filtering only relay metadata before aggregation.
function responseEventStream(cursor) {
    return class extends Stream {
        static fromSSEResponse(...args) {
            const source = super.fromSSEResponse(...args);
            return new Stream(async function* () {
                for await (const event of source) {
                    if (event?.type === 'response.metadata' && !event.error) continue;
                    cursor.type = event?.type;
                    cursor.sequence = event?.sequence_number;
                    yield event;
                }
            }, source.controller, args[2]);
        }
    };
}

function emitStreamProgress(task, payload) {
    if (typeof task.onStreamProgress !== 'function') return;
    task.onStreamProgress({
        activity: payload.activity,
        ...(typeof payload.text === 'string' ? { text: payload.text } : {}),
        ...(Array.isArray(payload.thoughts) ? { thoughts: payload.thoughts } : {}),
        ...(Array.isArray(payload.toolCalls) ? { toolCalls: payload.toolCalls } : {}),
        ...(payload.toolCallDraft === true ? { toolCallDraft: true } : {}),
    });
}

function comparePartKeys(left, right) {
    const [leftA = '0', leftB = '0'] = String(left || '').split(':');
    const [rightA = '0', rightB = '0'] = String(right || '').split(':');
    return Number(leftA) - Number(rightA) || Number(leftB) - Number(rightB);
}

export class OpenAIResponsesAdapter {
    constructor(config) {
        this.config = config;
        this.auth = resolveAgentAuth('openai-responses', config.apiKey);
        this.client = new OpenAI({
            ...this.auth.sdkOptions,
            baseURL: String(config.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, ''),
            timeout: Number(config.timeoutMs) || 15 * 60 * 1000,
            maxRetries: 0,
            dangerouslyAllowBrowser: true,
        });
    }

    buildRequestBody(task, reasoning = resolveTaskReasoning('openai-responses', this.config, task.reasoning)) {
        const body = {
            model: this.config.model,
            input: buildInputMessages(task, resolveResponsesInstructionRole(this.config)),
            ...(task.promptCacheKey ? { prompt_cache_key: task.promptCacheKey } : {}),
            ...(Array.isArray(task.tools) && task.tools.length
                ? {
                    tools: task.tools.map((tool) => ({
                        type: 'function',
                        name: tool.function.name,
                        description: tool.function.description,
                        parameters: tool.function.parameters,
                        // Responses otherwise makes optional fields required when normalizing strict schemas.
                        strict: tool.function.strict ?? false,
                    })),
                    tool_choice: task.toolChoice || 'auto',
                }
                : {}),
            ...(task.maxTokens ? { max_output_tokens: task.maxTokens } : {}),
        };
        if (!shouldOmitTemperatureForReasoning(
            { ...this.config, provider: 'openai-responses' },
            reasoning,
        ) && typeof task.temperature === 'number') {
            body.temperature = task.temperature;
        }
        if (reasoning.mode === 'on' || reasoning.mode === 'off') {
            body.reasoning = {
                effort: reasoning.mode === 'off' ? 'none' : reasoning.effort,
                ...(reasoning.mode === 'on' && isReasoningOutputVisible(reasoning)
                    ? { summary: 'auto' }
                    : {}),
            };
        } else if (isReasoningOutputVisible(reasoning)) {
            body.reasoning = { summary: 'auto' };
        }
        if (reasoning.mode !== 'off' && reasoning.profileId.startsWith('openai-')) {
            body.include = ['reasoning.encrypted_content'];
        }
        const samplingParams = buildSamplingParameters('openai-responses', this.config.sampling);
        Object.assign(body, samplingParams);
        return body;
    }

    inspectRequest(task, options = {}) {
        const stream = typeof task.onStreamProgress === 'function';
        const baseUrl = String(this.config.baseUrl || 'https://api.openai.com/v1').replace(/\/$/, '');
        const effectiveReasoning = options.effectiveReasoning
            || resolveTaskReasoning('openai-responses', this.config, task.reasoning);
        const body = options.body || this.buildRequestBody(task, effectiveReasoning);
        return buildSdkRequestInspection({
            provider: 'openai-responses',
            model: this.config.model,
            transport: 'openai-responses',
            url: `${baseUrl}/responses`,
            headers: this.auth.requestHeaders,
            body,
            sdk: stream ? 'client.responses.stream' : 'client.responses.create',
            effectiveConfig: buildEffectiveReasoningConfig(task, {
                reasoning: effectiveReasoning,
                effort: body.reasoning?.effort,
                controlFields: {
                    ...(body.reasoning ? { reasoning: body.reasoning } : {}),
                    ...(body.include ? { include: body.include } : {}),
                },
            }),
        });
    }

    async chat(task) {
        const effectiveReasoning = resolveTaskReasoning('openai-responses', this.config, task.reasoning);
        const body = this.buildRequestBody(task, effectiveReasoning);
        const inspection = this.inspectRequest(task, { body, effectiveReasoning });
        const requestInspection = {
            ...inspection,
            requestCount: 1,
            fallbackCount: 0,
            requests: [{ index: 1, reason: 'initial', request: inspection.request, effectiveConfig: inspection.effectiveConfig }],
        };
        const parseResponse = (response) => {
            task.onModelUsage?.(response?.usage);
            if (response?.error && response.status !== 'cancelled') {
                throw inBandProviderError(response.error, this.auth.apiKey);
            }
            assertResponsesResponseShape(response);
            if (response.status === 'failed' || response.status === 'cancelled') {
                throw responsesTerminationError(response.status);
            }
            const output = response.output;
            const thoughts = isReasoningOutputVisible(effectiveReasoning) ? extractThoughts(output) : [];
            const toolCalls = output
                .filter((item) => item.type === 'function_call' && item.name)
                .map((item, index) => ({
                    id: item.call_id || `response-tool-${index + 1}`,
                    name: item.name || '',
                    arguments: item.arguments ?? '',
                }));
            const text = extractResponseText(response);
            const refused = output.some(item => item?.type === 'message' && Array.isArray(item.content)
                && item.content.some(part => part?.type === 'refusal'));
            const finish = readResponseCompletion('responses', response.incomplete_details?.reason || response.status, refused);
            return { output, thoughts, toolCalls, text, finish, refused };
        };

        const createStreamRequest = async () => {
            const cursor = {};
            try {
                const stream = this.client.responses.stream(body, {
                    signal: task.signal,
                    __streamClass: responseEventStream(cursor),
                });
                const textByPart = new Map();
                const reasoningByPart = new Map();
                const summaryByPart = new Map();
                const callsByOutput = new Map();
                let activity = 'waiting';
                let activeOutput;
                let terminal;
                for (const type of ['response.completed', 'response.incomplete', 'response.failed']) {
                    stream.on(type, event => {
                        // A malformed stream must not turn a failure into a successful tool call.
                        if (terminal?.type !== 'response.failed') terminal = event;
                    });
                }

                const emitSnapshot = (nextActivity, outputIndex) => {
                    activity = nextActivity;
                    activeOutput = outputIndex;
                    const thoughts = [];
                    if (isReasoningOutputVisible(effectiveReasoning)) {
                        Array.from(reasoningByPart.entries())
                            .sort(([left], [right]) => comparePartKeys(left, right))
                            .forEach(([, text]) => pushThought(thoughts, '推理文本', text));
                        Array.from(summaryByPart.entries())
                            .sort(([left], [right]) => comparePartKeys(left, right))
                            .forEach(([, text]) => pushThought(thoughts, '推理摘要', text));
                    }
                    emitStreamProgress(task, {
                        activity,
                        text: Array.from(textByPart.entries())
                            .sort(([left], [right]) => comparePartKeys(left, right))
                            .map(([, text]) => text)
                            .join('\n')
                            .trim(),
                        thoughts,
                        ...(callsByOutput.size ? {
                            toolCalls: Array.from(callsByOutput.entries())
                                .sort(([left], [right]) => left - right)
                                .map(([, item]) => ({ id: item.call_id, name: item.name, arguments: item.arguments })),
                            toolCallDraft: true,
                        } : {}),
                    });
                };

                stream.on('response.output_item.added', (event) => {
                    if (event.item.type === 'reasoning') {
                        emitSnapshot('thinking', event.output_index);
                        return;
                    }
                    if (event.item.type !== 'function_call') return;
                    callsByOutput.set(event.output_index, { ...event.item });
                    emitSnapshot('tool-call', event.output_index);
                });
                stream.on('response.output_item.done', (event) => {
                    if (event.item.type === 'reasoning' && activeOutput === event.output_index && activity === 'thinking') {
                        emitSnapshot('waiting', event.output_index);
                    }
                });
                stream.on('response.function_call_arguments.delta', (event) => {
                    const item = callsByOutput.get(event.output_index);
                    if (!item) return;
                    item.arguments += event.delta;
                    emitSnapshot('tool-call', event.output_index);
                });
                stream.on('response.function_call_arguments.done', (event) => {
                    const item = callsByOutput.get(event.output_index);
                    if (!item) return;
                    item.arguments = event.arguments;
                    emitSnapshot('tool-call', event.output_index);
                });
                stream.on('response.output_text.delta', (event) => {
                    if (!event.delta) return;
                    const key = `${event.output_index}:${event.content_index}`;
                    textByPart.set(key, `${textByPart.get(key) || ''}${event.delta}`);
                    emitSnapshot('replying', event.output_index);
                });
                stream.on('response.reasoning_text.delta', (event) => {
                    if (!event.delta) return;
                    const key = `${event.output_index}:${event.content_index}`;
                    reasoningByPart.set(key, `${reasoningByPart.get(key) || ''}${event.delta}`);
                    emitSnapshot('thinking', event.output_index);
                });
                stream.on('response.reasoning_summary_text.delta', (event) => {
                    if (!event.delta) return;
                    const key = `${event.output_index}:${event.summary_index}`;
                    summaryByPart.set(key, `${summaryByPart.get(key) || ''}${event.delta}`);
                    emitSnapshot('thinking', event.output_index);
                });

                const response = await stream.finalResponse();
                // The SDK only installs completed terminal snapshots. Incomplete/failed
                // events carry the actual final output and status in their own response.
                if (terminal?.type === 'response.failed') return { ...terminal.response, status: 'failed' };
                return terminal?.response || response;
            } catch (error) {
                // Even a missing response object can make the SDK reject before the listener runs.
                if (cursor.type === 'response.failed') throw responsesTerminationError('failed');
                if (error?.message === 'Unhandled response stream event: unknown') {
                    const type = typeof cursor.type === 'string' && /^[\w.-]{1,100}$/.test(cursor.type) ? cursor.type : 'unknown';
                    const sequence = Number.isSafeInteger(cursor.sequence) ? ` (sequence_number=${cursor.sequence})` : '';
                    error.code = 'OPENAI_RESPONSES_UNKNOWN_EVENT';
                    error.message = `Unhandled response stream event: ${type}${sequence}`;
                }
                throw error;
            }
        };

        let response, parsed;
        try {
            task.onModelDispatch?.();
            response = typeof task.onStreamProgress === 'function'
                ? await createStreamRequest()
                : await this.client.responses.create(body, { signal: task.signal });
            parsed = parseResponse(response);
        } catch (error) {
            if (error && typeof error === 'object') error.requestInspection = requestInspection;
            throw error;
        }

        return {
            text: parsed.text,
            toolCalls: parsed.toolCalls,
            toolCallsAreNative: true,
            thoughts: parsed.thoughts,
            ...parsed.finish,
            refused: parsed.refused,
            ...(response.usage ? { usage: response.usage } : {}),
            model: response.model || this.config.model,
            provider: 'openai-responses',
            providerPayload: parsed.output.length
                ? { openAIResponseOutput: buildReplayableResponseOutput(parsed.output) }
                : undefined,
            requestInspection,
        };
    }
}
