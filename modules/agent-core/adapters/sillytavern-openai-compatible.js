import { readResponseCompletion } from '../runtime/response-completion.js';
import { buildSamplingParameters } from '../sampling.js';
import {
    assertHostChatCompletionsClient,
    browserHostChatCompletionsClient,
    buildHostOpenAICompatibleGeneratePayload,
} from '../../../shared/host-llm/chat-completions/client.js';
import {
    buildEffectiveReasoningConfig,
    redactRequestSecrets,
} from './request-inspection.js';
import {
    resolveTaskReasoning,
    shouldOmitTemperatureForReasoning,
} from '../reasoning-capabilities.js';
import { isReasoningOutputVisible } from '../reasoning-config.js';
import { prepareGeminiRelayRequest } from './gemini-relay.js';
import { NATIVE_SIMPLE } from '../provider-resolution.js';
import { assertSimpleNativeCallBatch, decodeSimpleNativeResult, prepareSimpleNativeTools } from './simple-native-tools.js';
import {
    accumulateStreamedAssistantSnapshot,
    applyOpenAICompatibleReasoningControls,
    assertSignedToolCallsIntact,
    buildToolCallResultsFromOpenAI,
    buildNativeMessages,
    buildProviderPayload,
    buildReplayableAssistantMessage,
    buildTaggedMessages,
    captureRawAssistantMessage,
    extractResponseTaggedToolCalls,
    analyzeAssistantText,
    extractThoughtsFromMessage,
    flattenTextContent,
    getStreamedSnapshotText,
    getStreamedSnapshotToolCalls,
} from './openai-compatible.js';

function emitStreamProgress(task, payload, effectiveReasoning) {
    if (typeof task.onStreamProgress !== 'function') return;
    task.onStreamProgress({
        ...(typeof payload.text === 'string' ? { text: payload.text } : {}),
        ...(Array.isArray(payload.thoughts)
            ? { thoughts: isReasoningOutputVisible(effectiveReasoning) ? payload.thoughts : [] }
            : {}),
        ...(Array.isArray(payload.toolCalls) ? { toolCalls: payload.toolCalls } : {}),
        ...(payload.toolCallDraft ? { toolCallDraft: true } : {}),
    });
}

function cleanTextForToolMode(content, standardToolCalls = [], streaming = false) {
    const thinkTagged = analyzeAssistantText(content, { streaming });
    return {
        thinkTagged,
        cleanedText: standardToolCalls.length
            ? thinkTagged.cleaned
            : thinkTagged.text,
    };
}

function isMalformedNativeToolHostError(error) {
    if (error?.code === 'AGENT_PROVIDER_ERROR') return false;
    const message = String(error?.message || error || '');
    return /Cannot read properties of null \(reading ['"]function['"]\)/i.test(message)
        || /reading ['"]function['"]/i.test(message)
        || /badresponsestatuscode/i.test(message);
}

export class SillyTavernOpenAICompatibleAdapter {
    constructor(config, hostClient = browserHostChatCompletionsClient) {
        this.config = config;
        this.hostClient = assertHostChatCompletionsClient(hostClient);
    }

    buildMessages(task) {
        const toolMode = this.config.toolMode || 'native';
        const isTaggedMode = toolMode === 'tagged-json' && Array.isArray(task.tools) && task.tools.length > 0;
        return isTaggedMode
            ? buildTaggedMessages(task, this.config.model)
            : buildNativeMessages(task, this.config.model);
    }

    buildPayload(
        task,
        taggedMode = false,
        effectiveReasoning = resolveTaskReasoning(
            'sillytavern-openai-compatible',
            this.config,
            task.reasoning,
        ),
        simpleNative = !taggedMode && this.config.toolMode === NATIVE_SIMPLE ? prepareSimpleNativeTools(task) : undefined,
    ) {
        const reasoning = effectiveReasoning;
        const messages = taggedMode
            ? buildTaggedMessages(task, this.config.model)
            : buildNativeMessages(task, this.config.model);
        const wireTools = simpleNative?.tools ?? task.tools;
        const prepared = prepareGeminiRelayRequest(this.config.model, wireTools, messages, taggedMode);
        const effectiveTask = {
            ...task,
            tools: prepared.tools,
            temperature: shouldOmitTemperatureForReasoning(
                { ...this.config, provider: 'sillytavern-openai-compatible' },
                reasoning,
            ) ? undefined : task.temperature,
        };
        const samplingParams = buildSamplingParameters('sillytavern-openai-compatible', this.config.sampling);
        const payload = buildHostOpenAICompatibleGeneratePayload(
            this.config,
            taggedMode
                ? {
                    ...effectiveTask,
                    tools: undefined,
                    toolChoice: undefined,
                }
                : effectiveTask,
            prepared.messages,
            typeof task.onStreamProgress === 'function',
        );
        Object.assign(payload, samplingParams);
        return applyOpenAICompatibleReasoningControls(payload, reasoning);
    }

    async inspectRequest(task, options = {}) {
        const effectiveReasoning = options.effectiveReasoning || resolveTaskReasoning(
            'sillytavern-openai-compatible',
            this.config,
            task.reasoning,
        );
        const payload = options.payload
            || this.buildPayload(task, !!options.taggedMode, effectiveReasoning);
        const request = await this.hostClient.buildHostChatCompletionGenerateRequest(
            payload,
            typeof task.onStreamProgress === 'function',
        );
        return this.buildRequestInspection(request, task, effectiveReasoning);
    }

    buildRequestInspection(
        request,
        task = {},
        effectiveReasoning = resolveTaskReasoning(
            'sillytavern-openai-compatible',
            this.config,
            task.reasoning,
        ),
    ) {
        const controlFields = {
            ...(Object.hasOwn(request?.body || {}, 'reasoning_effort')
                ? { reasoning_effort: request.body.reasoning_effort }
                : {}),
            ...(Object.hasOwn(request?.body || {}, 'thinking')
                ? { thinking: request.body.thinking }
                : {}),
        };
        return {
            provider: 'sillytavern-openai-compatible',
            model: this.config.model,
            transport: 'sillytavern-chat-completions',
            request: redactRequestSecrets(request),
            effectiveConfig: {
                ...buildEffectiveReasoningConfig(task, {
                    reasoning: effectiveReasoning,
                    effort: request?.body?.reasoning_effort,
                    controlFields,
                }),
                ...(request?.body?.tool_choice !== undefined ? { toolChoice: request.body.tool_choice } : {}),
            },
        };
    }

    async streamChat(task, payload, effectiveReasoning, options = {}) {
        const assistantSnapshot = {
            role: 'assistant',
        };
        let lastFinishReason;
        let lastModel = this.config.model;

        await this.hostClient.streamHostChatCompletion(payload, (event) => {
            lastModel = event?.model || lastModel;
            const choice = event?.choices?.[0] || {};
            accumulateStreamedAssistantSnapshot(assistantSnapshot, choice, options.simpleNative);

            if (choice.finish_reason) {
                lastFinishReason = choice.finish_reason;
            }

            const standardToolCalls = getStreamedSnapshotToolCalls(assistantSnapshot);
            const { thinkTagged, cleanedText } = cleanTextForToolMode(
                getStreamedSnapshotText(assistantSnapshot),
                standardToolCalls,
                true,
            );
            const progressToolCalls = standardToolCalls.length
                ? standardToolCalls
                : thinkTagged.draft;
            emitStreamProgress(task, {
                text: cleanedText,
                thoughts: isReasoningOutputVisible(effectiveReasoning)
                    ? extractThoughtsFromMessage(assistantSnapshot, choice).concat(thinkTagged.thoughts)
                    : [],
                ...(progressToolCalls.length ? { toolCalls: progressToolCalls } : {}),
                ...(!standardToolCalls.length && progressToolCalls.length ? { toolCallDraft: true } : {}),
            }, effectiveReasoning);
        }, {
            signal: task.signal,
            onRequest: options.onRequest,
            onResponseAccepted: options.onResponseAccepted,
        });

        if (options.simpleNative) assertSimpleNativeCallBatch(assistantSnapshot.tool_calls);
        assertSignedToolCallsIntact(assistantSnapshot);
        const standardToolCalls = getStreamedSnapshotToolCalls(assistantSnapshot);
        const { thinkTagged, cleanedText } = cleanTextForToolMode(
            getStreamedSnapshotText(assistantSnapshot),
            standardToolCalls,
        );
        const thoughts = extractThoughtsFromMessage(assistantSnapshot, {});
        thinkTagged.thoughts.forEach((item) => thoughts.push(item));
        const taggedToolCalls = standardToolCalls.length ? [] : extractResponseTaggedToolCalls(task, thinkTagged, assistantSnapshot);

        return {
            text: cleanedText,
            toolCalls: [...standardToolCalls, ...taggedToolCalls],
            toolCallsAreNative: !options.taggedMode && standardToolCalls.length > 0,
            thoughts: isReasoningOutputVisible(effectiveReasoning) ? thoughts : [],
            ...readResponseCompletion('openai', lastFinishReason, !!assistantSnapshot.refusal, undefined, getStreamedSnapshotText(assistantSnapshot)),
            model: lastModel,
            provider: 'sillytavern-openai-compatible',
            providerPayload: buildProviderPayload(assistantSnapshot),
            ...captureRawAssistantMessage(task, assistantSnapshot),
        };
    }

    async nonStreamingChat(task, payload, effectiveReasoning, options = {}) {
        const response = await this.hostClient.createHostChatCompletion(
            payload,
            { signal: task.signal, onRequest: options.onRequest },
        );
        const choice = response.choices?.[0] || {};
        const message = choice.message || {};
        if (options.simpleNative) assertSimpleNativeCallBatch(message.tool_calls);
        assertSignedToolCallsIntact(message);
        const thoughts = extractThoughtsFromMessage(message, choice);
        const standardToolCalls = buildToolCallResultsFromOpenAI(message.tool_calls || []);
        const contentText = flattenTextContent(message.content);
        const { thinkTagged, cleanedText } = cleanTextForToolMode(contentText, standardToolCalls);
        thinkTagged.thoughts.forEach((item) => thoughts.push(item));
        const taggedToolCalls = standardToolCalls.length ? [] : extractResponseTaggedToolCalls(task, thinkTagged, message);
        const replayableMessage = buildReplayableAssistantMessage(message, choice);

        return {
            text: cleanedText,
            toolCalls: [...standardToolCalls, ...taggedToolCalls],
            toolCallsAreNative: !options.taggedMode && standardToolCalls.length > 0,
            thoughts: isReasoningOutputVisible(effectiveReasoning) ? thoughts : [],
            ...readResponseCompletion('openai', choice.finish_reason, !!message.refusal, undefined, contentText),
            model: response.model || this.config.model,
            provider: 'sillytavern-openai-compatible',
            providerPayload: buildProviderPayload(replayableMessage),
            ...captureRawAssistantMessage(task, message),
        };
    }

    async chat(task, transport) {
        const effectiveReasoning = resolveTaskReasoning(
            'sillytavern-openai-compatible',
            this.config,
            task.reasoning,
        );
        const toolMode = this.config.toolMode || 'native';
        const isTaggedMode = toolMode === 'tagged-json' && Array.isArray(task.tools) && task.tools.length > 0;
        const hasTools = Array.isArray(task.tools) && task.tools.length > 0;
        const simpleNative = toolMode === NATIVE_SIMPLE ? prepareSimpleNativeTools(task) : undefined;
        const run = async (payload, options = {}) => {
            const { taggedMode } = options;
            let requestInspection = null;
            const onRequest = (request) => {
                task.onModelDispatch?.();
                requestInspection = this.buildRequestInspection(request, task, effectiveReasoning);
            };
            try {
                const result = typeof task.onStreamProgress === 'function'
                    ? await this.streamChat(task, payload, effectiveReasoning, {
                        onRequest,
                        onResponseAccepted: options.onResponseAccepted,
                        taggedMode,
                        simpleNative,
                    })
                    : await this.nonStreamingChat(task, payload, effectiveReasoning, { onRequest, taggedMode, simpleNative });
                return {
                    ...decodeSimpleNativeResult(result, simpleNative),
                    requestInspection,
                };
            } catch (error) {
                if (requestInspection && error && typeof error === 'object') {
                    error.requestInspection = requestInspection;
                }
                throw error;
            }
        };
        const payload = this.buildPayload(task, isTaggedMode, effectiveReasoning, simpleNative);

        try {
            return await run(payload, { taggedMode: isTaggedMode });
        } catch (error) {
            if (simpleNative || task.allowToolProtocolFallback === false
                || isTaggedMode
                || !hasTools
                || !isMalformedNativeToolHostError(error)
                || (transport && !transport.claimFallback())) {
                throw error;
            }
        }

        if (typeof task.onToolProtocolFallback === 'function') {
            task.onToolProtocolFallback({
                provider: 'sillytavern-openai-compatible',
                fromToolMode: 'native',
                toToolMode: 'tagged-json',
                reason: 'malformed_native_tool_host_error',
            });
        }
        const fallbackPayload = this.buildPayload(task, true, effectiveReasoning);
        return await run(fallbackPayload, { taggedMode: true });
    }
}
