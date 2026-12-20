import { resolveApiBaseUrl, joinApiUrl } from '../../../shared/common/openai-url-utils.js';
import Anthropic from '@anthropic-ai/sdk';
import { sha256 } from '../../../libs/js-sha256.mjs';
import { buildSamplingParameters } from '../sampling.js';
import { normalizeMaxTokens } from '../config.js';
import { resolveModelFamily } from '../../../shared/host-llm/model-family.js';
import { resolveAgentAuth } from '../provider-auth.js';
import { attachRequestInspection, readResponseCompletion } from '../runtime/response-completion.js';
import {
    buildEffectiveReasoningConfig,
    buildSdkRequestInspection,
} from './request-inspection.js';
import {
    ReasoningCapabilityError,
    resolveReasoningCapability,
    resolveTaskReasoning,
    shouldOmitTemperatureForReasoning,
} from '../reasoning-capabilities.js';
import {
    isReasoningOutputVisible,
    normalizeReasoningConfig,
} from '../reasoning-config.js';
import { stripToolProtocolMarker } from './tool-protocol-marker.js';
import { deepSeekToolIntent } from './deepseek-tool-history.js';

const PROMPT_CACHE_CONTROL = Object.freeze({ type: 'ephemeral' });
const CACHEABLE_MESSAGE_BLOCKS = new Set(['text', 'image', 'tool_use', 'tool_result']);
const ANTHROPIC_USAGE_LOG = '[AgentCore][AnthropicUsage]';
const ANTHROPIC_REPLAY_VERSION = 1;

function cacheable(block) {
    return CACHEABLE_MESSAGE_BLOCKS.has(block?.type) && (block.type !== 'text' || block.text.trim());
}

const cacheTextEncoder = new TextEncoder();
const CACHE_HASH_CHUNK_BYTES = 64 * 1024;
const CACHE_HASH_SLICE_MS = 6;

function yieldCacheHash() {
    return new Promise(resolve => {
        // A task (not a microtask) lets queued input/rendering run without the
        // timer-clamping penalty during a long sequence of slices.
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => {
            port1.close();
            port2.close();
            resolve();
        };
        port2.postMessage(null);
    });
}

// Crypto.subtle is available on HTTPS/localhost. Plain HTTP LAN pages still
// compute the same digest, but yield to the browser between brief CPU slices.
function createCacheHasher(signal) {
    const subtle = globalThis.crypto?.subtle;
    let sliceStartedAt = performance.now();
    return async (prefix, value) => {
        signal?.throwIfAborted();
        const input = cacheTextEncoder.encode(prefix + JSON.stringify(value));
        if (subtle) {
            const digest = new Uint8Array(await subtle.digest('SHA-256', input));
            return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
        }
        const hash = sha256.create();
        for (let offset = 0; offset < input.length; offset += CACHE_HASH_CHUNK_BYTES) {
            hash.update(input.subarray(offset, offset + CACHE_HASH_CHUNK_BYTES));
            if (performance.now() - sliceStartedAt >= CACHE_HASH_SLICE_MS) {
                await yieldCacheHash();
                signal?.throwIfAborted();
                sliceStartedAt = performance.now();
            }
        }
        return hash.hex();
    };
}

async function matchPromptCache(body, { endpoint, auth, previous, signal }) {
    const hash = createCacheHasher(signal);
    let digest = await hash('', [endpoint, auth, body.model, body.tools, body.system, body.tool_choice, body.thinking, body.output_config]);
    let position = 0;
    let previousEnd, breakpoint;
    // Hash one block at a time. Only a position and digest survive the request.
    for (const message of body.messages) {
        digest = await hash(digest, message.role);
        for (const block of message.content) {
            position++;
            digest = await hash(digest, block);
            if (!cacheable(block)) continue;
            breakpoint = { position, digest };
            if (position === previous?.position && digest === previous.digest) previousEnd = block;
        }
    }
    return { previousEnd, breakpoint };
}

function applyPromptCaching(body, previousEnd) {
    const end = body.messages.findLast(message => message.content.some(cacheable))?.content.findLast(cacheable);
    if (body.system) body.system = [{ type: 'text', text: body.system }];
    else delete body.system;
    for (const block of [body.tools?.at(-1), body.system?.at(-1), previousEnd, end]) {
        if (block) block.cache_control = { ...PROMPT_CACHE_CONTROL };
    }
}

function clearReplayedCacheMarkers(body) {
    // Native response blocks are cloned for replay. A relay may echo markers;
    // only the markers chosen for this request count toward the four-slot limit.
    for (const message of body.messages) {
        for (const block of message.content) if (block && Object.hasOwn(block, 'cache_control')) delete block.cache_control;
    }
}

function parseJson(text) {
    try {
        return JSON.parse(text || '{}');
    } catch {
        return {};
    }
}

function parseDataUrl(dataUrl = '') {
    const match = String(dataUrl || '').match(/^data:([^;,]+);base64,(.+)$/);
    if (!match) {
        return { mediaType: '', data: '' };
    }
    return {
        mediaType: match[1],
        data: match[2],
    };
}

function cloneJson(value) {
    if (value === undefined) return undefined;
    try {
        return JSON.parse(JSON.stringify(value));
    } catch {
        return undefined;
    }
}

function buildMessageContent(content) {
    if (typeof content === 'string') {
        return [{ type: 'text', text: content }];
    }
    if (!Array.isArray(content)) {
        return [{ type: 'text', text: '' }];
    }
    const parts = content.map((part) => {
        if (!part || typeof part !== 'object') return null;
        if (part.type === 'text') {
            return { type: 'text', text: part.text || '' };
        }
        if (part.type === 'image_url' && part.image_url?.url) {
            const parsed = parseDataUrl(part.image_url.url);
            if (!parsed.mediaType || !parsed.data) return null;
            return {
                type: 'image',
                source: {
                    type: 'base64',
                    media_type: parsed.mediaType,
                    data: parsed.data,
                },
            };
        }
        return null;
    }).filter(Boolean);
    return parts.length ? parts : [{ type: 'text', text: '' }];
}

function resolveSystemPrompt(task) {
    const parts = [
        String(task.systemPrompt || '').trim(),
        ...(stripToolProtocolMarker(task.messages || [])
            .filter((message) => message.role === 'system')
            .map((message) => String(message.content || '').trim())),
    ].filter(Boolean);

    if (!parts.length) return '';
    return [...new Set(parts)].join('\n\n');
}

function normalizeAnthropicContent(message) {
    const content = message?.providerPayload?.anthropicContent;
    return Array.isArray(content) && content.length
        ? cloneJson(content) || null
        : null;
}

function buildProviderPayload(response) {
    const content = cloneJson(response?.content);
    if (!Array.isArray(content) || !content.length) return undefined;
    return {
        anthropicContent: content,
        // Saved alongside native content so a reopened chat can tell which
        // projection was used when the provider signed this response.
        anthropicReplayVersion: ANTHROPIC_REPLAY_VERSION,
    };
}

function buildToolResultBlock(message, legacyPrefix) {
    const result = !legacyPrefix && typeof message.content === 'string'
        ? parseJson(message.content) : null;
    return {
        type: 'tool_result',
        tool_use_id: message.tool_call_id,
        content: message.content,
        ...(result?.ok === false || result?.execution?.isError === true ? { is_error: true } : {}),
    };
}

function buildToolUseBlocksFromToolCalls(toolCalls = []) {
    return (Array.isArray(toolCalls) ? toolCalls : [])
        .map((toolCall) => {
            const name = String(toolCall?.function?.name || '').trim();
            if (!name) return null;
            return {
                type: 'tool_use',
                id: toolCall.id,
                name,
                input: parseJson(toolCall.function.arguments),
            };
        })
        .filter(Boolean);
}

export function buildAnthropicMessages(sourceMessages, { deepSeekThinkingWithTools = false } = {}) {
    const messages = stripToolProtocolMarker(sourceMessages);
    const filtered = [];
    // Before replay v1, outgoing requests moved tool blocks and lacked is_error.
    // Keep that wire shape only *before* the last old signature: changing its
    // prefix could break the chat. The boundary expires when that old reasoning
    // leaves the replay (for example after client-side compaction).
    const legacyPrefixEnd = messages.findLastIndex(message => message.role === 'assistant'
        && message.providerPayload?.anthropicReplayVersion === undefined
        && Array.isArray(message.providerPayload?.anthropicContent)
        && message.providerPayload.anthropicContent.some(block =>
            block?.type === 'thinking' || block?.type === 'redacted_thinking'));

    for (let index = 0; index < messages.length; index += 1) {
        const message = messages[index];
        const legacyPrefix = index < legacyPrefixEnd;
        if (message.role === 'system') continue;

        if (message.role === 'assistant') {
            const preservedContent = normalizeAnthropicContent(message);
            if (preservedContent) {
                // Some synthetic histories provide native-looking text but
                // carry their tool calls only in the portable message fields.
                const addToolUses = legacyPrefix || (message.providerPayload.anthropicReplayVersion === undefined
                    && !preservedContent.some(block => block?.type === 'tool_use'));
                const toolUses = addToolUses ? buildToolUseBlocksFromToolCalls(message.tool_calls) : [];
                filtered.push({
                    role: 'assistant',
                    content: toolUses.length
                        ? preservedContent.filter(block => block?.type !== 'tool_use').concat(toolUses)
                        : preservedContent,
                });
                continue;
            }
        }

        if (message.role === 'tool') {
            const toolResults = [buildToolResultBlock(message, legacyPrefix)];
            while (messages[index + 1]?.role === 'tool') {
                index += 1;
                toolResults.push(buildToolResultBlock(messages[index], legacyPrefix));
            }
            filtered.push({
                role: 'user',
                content: toolResults,
            });
            continue;
        }

        if (message.role === 'assistant' && Array.isArray(message.tool_calls) && message.tool_calls.length) {
            // Native turns (including signatures) were replayed above. Only
            // caller-built calls need a DeepSeek Messages thinking block.
            filtered.push({
                role: 'assistant',
                content: [
                    ...(deepSeekThinkingWithTools ? [{ type: 'thinking', thinking: deepSeekToolIntent(message.content) }] : []),
                    ...(message.content ? [{ type: 'text', text: message.content }] : []),
                    ...buildToolUseBlocksFromToolCalls(message.tool_calls),
                ],
            });
            continue;
        }

        filtered.push({
            role: message.role,
            content: buildMessageContent(message.content),
        });
    }

    return filtered;
}

function emitStreamProgress(task, payload) {
    if (typeof task.onStreamProgress !== 'function') return;
    task.onStreamProgress({
        ...(typeof payload.text === 'string' ? { text: payload.text } : {}),
        ...(Array.isArray(payload.thoughts) ? { thoughts: payload.thoughts } : {}),
        ...(Array.isArray(payload.toolCalls) ? { toolCalls: payload.toolCalls } : {}),
        ...(payload.toolCallDraft ? { toolCallDraft: true } : {}),
    });
}

export function normalizeAnthropicSdkBaseUrl(baseUrl = '') {
    return String(baseUrl || 'https://api.anthropic.com')
        .trim()
        .replace(/\/+$/, '')
        .replace(/\/v1$/i, '');
}

function messagesUrl(config) {
    return joinApiUrl(config.resolvedBaseUrl || resolveApiBaseUrl(config.baseUrl || 'https://api.anthropic.com', '/v1'), '/messages');
}

export function resolveAnthropicToolChoice(toolChoice = 'auto', tools = []) {
    const availableNames = new Set((Array.isArray(tools) ? tools : [])
        .map((tool) => String(tool?.function?.name || '').trim())
        .filter(Boolean));
    const normalizedChoice = String(toolChoice || 'auto').trim() || 'auto';

    if (normalizedChoice === 'auto') return { type: 'auto' };
    if (normalizedChoice === 'required') return { type: 'any' };
    if (normalizedChoice === 'none') return { type: 'none' };
    if (!availableNames.has(normalizedChoice)) {
        throw new Error(`Anthropic toolChoice 指定了不存在的工具：${normalizedChoice}`);
    }
    return { type: 'tool', name: normalizedChoice };
}

export const ANTHROPIC_FORCED_TOOL_REASONING_NOTICE = '当前模型使用手动 thinking，与强制 Tool 调用冲突；本次请求已因强制 Tool 关闭 Reasoning。';

function resolveAnthropicRequestProtocol(config = {}, task = {}) {
    const sourceTools = Array.isArray(task.tools) ? task.tools : [];
    const toolChoice = sourceTools.length
        ? resolveAnthropicToolChoice(task.toolChoice, sourceTools)
        : undefined;
    const requestedOutput = task.reasoning?.output;
    const requestedReasoning = {
        ...normalizeReasoningConfig(task.reasoning),
        ...(requestedOutput === 'show' || requestedOutput === 'hide'
            ? { output: requestedOutput }
            : {}),
    };
    const capability = resolveReasoningCapability({
        provider: 'anthropic',
        baseUrl: config.baseUrl,
        model: config.model,
    });
    const forceTool = toolChoice?.type === 'any' || toolChoice?.type === 'tool';
    const reasoningDisabledForForcedTool = requestedReasoning.mode === 'on'
        && capability.intensity.kind === 'budget' && forceTool;
    const maxTokens = task.maxTokens ?? normalizeMaxTokens(config.maxTokens);
    const effectiveReasoning = resolveTaskReasoning('anthropic', config, {
        ...requestedReasoning,
        ...(reasoningDisabledForForcedTool ? { mode: 'off' } : {}),
    }, {
        maxTokens,
    });
    const deepSeekThinkingWithTools = sourceTools.length > 0 && effectiveReasoning.mode !== 'off'
        && resolveModelFamily(config.model) === 'deepseek';
    if (effectiveReasoning.mode === 'on' && capability.intensity.kind === 'budget') {
        const { budgetTokens } = effectiveReasoning;
        const { min } = capability.intensity;
        if (budgetTokens < min || budgetTokens >= maxTokens) {
            throw new ReasoningCapabilityError({
                ...effectiveReasoning,
                valid: false,
                code: 'REASONING_CONFIG_INVALID',
                error: `Claude 的思考预算至少为 ${min}，且必须小于本次最大输出 Token 数（${maxTokens}）。`,
            });
        }
    }
    return {
        capability,
        maxTokens,
        // DeepSeek defaults to thinking and rejects forced client tools in this mode.
        toolChoice: deepSeekThinkingWithTools && forceTool ? { type: 'auto' } : toolChoice,
        deepSeekThinkingWithTools,
        effectiveReasoning,
        reasoningDisabledForForcedTool,
    };
}

export class AnthropicAdapter {
    constructor(config) {
        this.config = config;
        this.auth = resolveAgentAuth('anthropic', config.apiKey);
        this.client = new Anthropic({
            ...this.auth.sdkOptions,
            baseURL: normalizeAnthropicSdkBaseUrl(config.baseUrl),
            timeout: Number(config.timeoutMs) || 15 * 60 * 1000,
            maxRetries: 0,
            dangerouslyAllowBrowser: true,
        });
    }

    buildRequestBody(task, protocol = resolveAnthropicRequestProtocol(this.config, task)) {
        const body = this.prepareRequest(task, protocol);
        if (resolveModelFamily(this.config.model) === 'claude') applyPromptCaching(body);
        return body;
    }

    prepareRequest(task, protocol) {
        const reasoning = protocol.effectiveReasoning;
        const sourceTools = Array.isArray(task.tools) ? task.tools : [];
        const tools = sourceTools.map((tool) => ({
            name: tool.function.name,
            description: tool.function.description,
            input_schema: tool.function.parameters,
            ...(typeof task.onStreamProgress === 'function' && tool.eager_input_streaming === true ? { eager_input_streaming: true } : {}),
        }));
        const system = resolveSystemPrompt(task);
        const body = {
            model: this.config.model,
            system,
            messages: buildAnthropicMessages(task.messages, protocol),
            ...(tools.length ? {
                tools,
                tool_choice: protocol.toolChoice,
            } : {}),
            max_tokens: protocol.maxTokens,
        };
        if (!shouldOmitTemperatureForReasoning(
            { ...this.config, provider: 'anthropic' },
            reasoning,
        ) && typeof task.temperature === 'number') {
            body.temperature = task.temperature;
        }
        if (reasoning.mode === 'off') {
            body.thinking = { type: protocol.capability.thinkingOffType };
        } else if (reasoning.mode === 'on' && protocol.capability.intensity.kind === 'effort') {
            body.thinking = {
                type: 'adaptive',
                display: isReasoningOutputVisible(reasoning) ? 'summarized' : 'omitted',
            };
            body.output_config = { effort: reasoning.effort };
        } else if (reasoning.mode === 'on' && protocol.capability.intensity.kind === 'budget') {
            body.thinking = {
                type: 'enabled',
                budget_tokens: reasoning.budgetTokens,
                display: isReasoningOutputVisible(reasoning) ? 'summarized' : 'omitted',
            };
        }
        const samplingParams = buildSamplingParameters('anthropic', this.config.sampling, {
            model: this.config.model, reasoning,
        });
        Object.assign(body, samplingParams);
        if (resolveModelFamily(this.config.model) === 'claude') clearReplayedCacheMarkers(body);
        return body;
    }

    inspectRequest(task, options = {}) {
        const stream = typeof task.onStreamProgress === 'function';
        const protocol = options.protocol || resolveAnthropicRequestProtocol(this.config, task);
        const body = options.body || this.buildRequestBody(task, protocol);
        const reasoning = protocol.effectiveReasoning;
        const inspection = buildSdkRequestInspection({
            provider: 'anthropic',
            model: this.config.model,
            transport: 'anthropic-sdk',
            url: messagesUrl(this.config),
            headers: {
                'Content-Type': 'application/json',
                ...this.auth.headers,
            },
            body,
            sdk: stream ? 'client.messages.stream' : 'client.messages.create',
            effectiveConfig: buildEffectiveReasoningConfig(task, {
                reasoning,
                effort: body.output_config?.effort,
                budgetTokens: body.thinking?.budget_tokens,
                controlFields: {
                    ...(body.thinking ? { thinking: body.thinking } : {}),
                    ...(body.output_config ? { output_config: body.output_config } : {}),
                },
            }),
        });
        return {
            ...inspection,
            ...(protocol.reasoningDisabledForForcedTool
                ? { notices: [ANTHROPIC_FORCED_TOOL_REASONING_NOTICE] }
                : {}),
        };
    }

    async chat(task) {
        const sent = {};
        try {
            return await this.runChat(task, sent);
        } catch (error) {
            throw attachRequestInspection(error, sent.requestInspection);
        }
    }

    async runChat(task, sent) {
        const protocol = resolveAnthropicRequestProtocol(this.config, task);
        const effectiveReasoning = protocol.effectiveReasoning;
        const body = this.prepareRequest(task, protocol);
        let cacheMatch;
        if (resolveModelFamily(this.config.model) === 'claude') {
            if (task.anthropicPromptCache) cacheMatch = await matchPromptCache(body, {
                endpoint: messagesUrl(this.config), auth: this.auth.headers, previous: task.anthropicPromptCache.previous, signal: task.signal,
            });
            applyPromptCaching(body, cacheMatch?.previousEnd);
        }
        // Hashing yields to the page. A caller whose request inputs changed in
        // that window rebuilds the request instead of sending the old one.
        if (task.isCurrent && !task.isCurrent()) {
            const error = new Error('Request inputs changed before dispatch.');
            error.code = 'AGENT_REQUEST_STALE';
            throw error;
        }
        const requestInspection = this.inspectRequest(task, { body, protocol });
        sent.requestInspection = requestInspection;
        task.onModelDispatch?.();
        let response;
        const toolDraftMap = new Map();

        if (typeof task.onStreamProgress === 'function') {
            const stream = this.client.messages.stream(body, {
                signal: task.signal,
                path: messagesUrl(this.config),
            });
            const thoughtMap = new Map();
            let receivedMessage;
            let streamText = '';
            const buildThoughts = () => isReasoningOutputVisible(effectiveReasoning)
                ? Array.from(thoughtMap.entries())
                    .sort(([left], [right]) => left.localeCompare(right))
                    .map(([key, text]) => ({
                        label: key.startsWith('redacted:') ? '已脱敏思考块' : '思考块',
                        text,
                    }))
                    .filter((item) => item.text)
                : [];
            const buildToolDrafts = () => Array.from(toolDraftMap.entries())
                .sort(([left], [right]) => Number(left) - Number(right))
                .map(([, toolCall]) => ({
                    id: toolCall.id || 'anthropic-tool-draft',
                    name: toolCall.name || '工具调用',
                    arguments: toolCall.inputJson || '{}',
                    draft: true,
                }))
                .filter((item) => item.name);
            const emitToolDraftProgress = () => {
                const toolCalls = buildToolDrafts();
                if (!toolCalls.length) return;
                emitStreamProgress(task, {
                    text: streamText,
                    thoughts: buildThoughts(),
                    toolCalls,
                    toolCallDraft: true,
                });
            };

            stream.on('text', (_delta, snapshot) => {
                streamText = snapshot || '';
                emitStreamProgress(task, {
                    text: streamText,
                    thoughts: buildThoughts(),
                    ...(buildToolDrafts().length ? { toolCalls: buildToolDrafts(), toolCallDraft: true } : {}),
                });
            });
            stream.on('thinking', (_delta, snapshot) => {
                thoughtMap.set('thinking:0', snapshot || '');
                emitStreamProgress(task, {
                    thoughts: buildThoughts(),
                    ...(buildToolDrafts().length ? { text: streamText, toolCalls: buildToolDrafts(), toolCallDraft: true } : {}),
                });
            });
            stream.on('streamEvent', (event, snapshot) => {
                receivedMessage = snapshot;
                if (event?.type === 'content_block_start' && event.content_block?.type === 'tool_use') {
                    const initialInput = event.content_block.input && typeof event.content_block.input === 'object'
                        ? event.content_block.input
                        : {};
                    toolDraftMap.set(event.index, {
                        id: event.content_block.id || `anthropic-tool-draft-${event.index + 1}`,
                        name: event.content_block.name || '工具调用',
                        inputJson: Object.keys(initialInput).length ? JSON.stringify(initialInput) : '',
                    });
                    emitToolDraftProgress();
                    return;
                }
                if (event?.type === 'content_block_delta' && event.delta?.type === 'input_json_delta') {
                    const existing = toolDraftMap.get(event.index) || {
                        id: `anthropic-tool-draft-${event.index + 1}`,
                        name: '工具调用',
                        inputJson: '',
                    };
                    toolDraftMap.set(event.index, {
                        ...existing,
                        inputJson: `${existing.inputJson || ''}${event.delta.partial_json || ''}`,
                    });
                    emitToolDraftProgress();
                }
            });
            stream.on('contentBlock', (contentBlock) => {
                if (contentBlock?.type !== 'redacted_thinking') return;
                thoughtMap.set('redacted:0', contentBlock.data || '');
                emitStreamProgress(task, {
                    thoughts: buildThoughts(),
                    ...(buildToolDrafts().length ? { text: streamText, toolCalls: buildToolDrafts(), toolCallDraft: true } : {}),
                });
            });
            try { response = await stream.finalMessage(); }
            catch (error) {
                // done() still rejects real transport/provider errors. A clean EOF
                // without message_stop only prevents the SDK from publishing its
                // final message; the accumulated content remains usable.
                await stream.done();
                if (!receivedMessage) { throw error; }
                response = receivedMessage;
            }
        } else {
            response = await this.client.messages.create(body, {
                signal: task.signal,
                path: messagesUrl(this.config),
            });
        }

        // A failed dispatch does not establish a known cache write. Inspection
        // and other requests that do not carry this conversation state cannot replace it.
        if (task.anthropicPromptCache) task.anthropicPromptCache.previous = cacheMatch?.breakpoint;

        task.onModelUsage?.(response.usage);
        const completion = readResponseCompletion('anthropic', response.stop_reason);
        const toolCalls = (response.content || [])
            .filter((item) => item.type === 'tool_use' && item.name)
            .map((item, index) => {
                const rawInput = toolDraftMap.get(response.content.indexOf(item))?.inputJson;
                // The SDK's partial JSON parser may complete cut-off input. Keep
                // the actual received bytes for downstream argument validation.
                return {
                    id: item.id || `anthropic-tool-${index + 1}`,
                    name: item.name,
                    arguments: completion.completion === 'incomplete'
                        ? rawInput ?? JSON.stringify(item.input || {})
                        : rawInput || JSON.stringify(item.input || {}),
                };
            });

        const text = (response.content || [])
            .filter((item) => item.type === 'text')
            .map((item) => item.text || '')
            .join('\n');
        const thoughts = isReasoningOutputVisible(effectiveReasoning)
            ? (response.content || [])
                .filter((item) => item.type === 'thinking' || item.type === 'redacted_thinking')
                .map((item) => ({
                    label: item.type === 'thinking' ? '思考块' : '已脱敏思考块',
                    text: item.type === 'thinking' ? (item.thinking || '') : (item.data || ''),
                }))
                .filter((item) => item.text)
            : [];

        const usage = response.usage;
        console.info(ANTHROPIC_USAGE_LOG, {
            messageId: response.id,
            model: response.model || this.config.model,
            usage,
        });

        return {
            text,
            toolCalls,
            toolCallsAreNative: true,
            thoughts,
            ...completion,
            usage,
            model: response.model || this.config.model,
            provider: 'anthropic',
            providerPayload: buildProviderPayload(response),
            requestInspection,
        };
    }
}
