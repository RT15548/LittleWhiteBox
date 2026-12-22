import { getHostRequestHeaders } from '../../../shared/host-request-headers.js';
import { NATIVE_SIMPLE, isToolModeProvider } from '../provider-resolution.js';
import { projectSimpleNativeTools, simpleNativeReplayCalls } from '../adapters/simple-native-tools.js';
import {
    getLastUserMessageIndex,
    shouldPreserveHistoricalReasoning,
    shouldReplayFullNativeMessage,
} from '../adapters/openai-compatible-replay-policy.js';

const TOKEN_ESTIMATE_BYTES_PER_TOKEN = 3.35;
// One image sent within the request image limits (long edge ≤ 1568 px) costs about this many input tokens.
export const IMAGE_PART_TOKEN_ESTIMATE = 1600;
const textEncoder = new TextEncoder();

function imagePartTokens(message) {
    return Array.isArray(message?.content)
        ? message.content.filter(part => part?.type === 'image_url').length * IMAGE_PART_TOKEN_ESTIMATE
        : 0;
}

function imageTokens(messages = []) {
    return messages.reduce((sum, message) => sum + imagePartTokens(message), 0);
}

/** @typedef {{ tokens: number, source: 'tokenizer' | 'estimated' }} ConversationTokenCount */

// Count the native replay data once per assistant reply, independent of how
// the SDK split the stream. This projection is never used to send messages.
function googleReplayForCounting(contents) {
    const text = [], thoughts = [], protocol = [];
    for (const content of Array.isArray(contents) ? contents : [contents]) {
        for (const { text: fragment, thought, ...fields } of content.parts ?? []) {
            if (fragment) (thought ? thoughts : text).push(fragment);
            if (Object.keys(fields).length) protocol.push(JSON.stringify(fields));
        }
    }
    return {
        role: 'assistant',
        content: [text.join(''), ...protocol].filter(Boolean).join('\n'),
        ...(thoughts.length ? { reasoning_content: thoughts.join('') } : {}),
    };
}

function buildTokenCounterMessages(messages = [], tools = [], providerConfig = {}) {
    const preserveHistoricalReasoning = shouldPreserveHistoricalReasoning(providerConfig, tools);
    const nativeReplay = isToolModeProvider(providerConfig.provider)
        && !(providerConfig.toolMode === 'tagged-json' && tools.length);
    const lastUserIndex = getLastUserMessageIndex(messages);
    return messages.map((message, index) => {
        // Native replay can carry thought text/signatures and multiple model contents.
        // Count that representation once rather than just its visible text projection.
        const payload = message.role === 'assistant' ? message.providerPayload : null;
        const googleContent = payload?.googleContents?.length ? payload.googleContents : payload?.googleContent;
        if (googleContent && ['google', 'google-vertex'].includes(providerConfig.provider)) {
            return googleReplayForCounting(googleContent);
        }
        if (providerConfig.provider === 'openai-responses' && payload?.openAIResponseOutput?.length) {
            // Ciphertext is opaque replay state, not text. Keep the original items intact for the next request.
            const content = JSON.stringify(payload.openAIResponseOutput, (key, value) => key === 'encrypted_content' ? undefined : value);
            return { role: message.role, content };
        }
        const nativeContent = providerConfig.provider === 'sillytavern-google' ? googleContent
            : ['anthropic', 'sillytavern-claude'].includes(providerConfig.provider) ? payload?.anthropicContent : null;
        if (nativeContent) return { role: message.role, content: JSON.stringify(nativeContent) };
        const preserved = message.role === 'assistant' ? message.providerPayload?.openaiCompatibleMessage : null;
        const reasoningContent = typeof preserved?.reasoning_content === 'string'
            && (preserveHistoricalReasoning || (nativeReplay && shouldReplayFullNativeMessage(preserved, index, lastUserIndex)))
            ? preserved.reasoning_content : '';
        const reasoningField = reasoningContent ? { reasoning_content: reasoningContent } : {};
        const contentText = Array.isArray(message.content)
            ? message.content.map((part) => {
                if (!part || typeof part !== 'object') return '';
                if (part.type === 'text') return part.text || '';
                if (part.type === 'image_url') return `[image:${part.name || part.mimeType || 'image'}]`;
                return '';
            }).filter(Boolean).join('\n')
            : (message.content || '');

        const replayCalls = (nativeReplay && simpleNativeReplayCalls(payload)) || message.tool_calls;
        if (message.role === 'assistant' && Array.isArray(replayCalls) && replayCalls.length) {
            const toolCalls = replayCalls.map((toolCall) => JSON.stringify({
                id: toolCall.id,
                name: toolCall.function?.name || '',
                arguments: toolCall.function?.arguments || '{}',
            })).join('\n');
            return {
                role: 'assistant',
                content: [contentText, toolCalls].filter(Boolean).join('\n'),
                ...reasoningField,
            };
        }

        if (message.role === 'tool') {
            return {
                role: 'tool',
                content: [message.tool_call_id || '', message.content || ''].filter(Boolean).join('\n'),
            };
        }

        return {
            role: message.role,
            content: contentText,
            ...reasoningField,
        };
    });
}

// Price model-visible history in order, using the same replay policy as the whole request.
export function estimateMessageTokenCosts(messages, tools, providerConfig) {
    return buildTokenCounterMessages(messages, tools, providerConfig).map((entry, index) =>
        (entry.content || entry.reasoning_content ? estimateTokenCount(JSON.stringify(entry) + ',') : 0) + imagePartTokens(messages[index]));
}

export function buildTokenCounterPayload(messages = [], tools = [], providerConfig = {}) {
    const wireTools = isToolModeProvider(providerConfig.provider) && providerConfig.toolMode === NATIVE_SIMPLE
        ? projectSimpleNativeTools(tools) : tools;
    return [
        ...buildTokenCounterMessages(messages, tools, providerConfig),
        {
            role: 'system',
            content: wireTools.length ? `TOOLS\n${JSON.stringify(wireTools)}` : '',
        },
    ].filter((message) => message.content || message.reasoning_content);
}

export function estimateTokenCount(value = '') {
    return Math.ceil(textEncoder.encode(String(value || '')).length / TOKEN_ESTIMATE_BYTES_PER_TOKEN);
}

/** @param {{ messages?: Record<string, unknown>[], tools?: Record<string, unknown>[], providerConfig?: Record<string, unknown> }} [options] */
export function estimateConversationTokens({ messages = [], tools = [], providerConfig = {} } = {}) {
    return estimateTokenCount(JSON.stringify(buildTokenCounterPayload(messages, tools, providerConfig))) + imageTokens(messages);
}

export function getTokenizerModelHint(providerConfig = {}) {
    const model = String(providerConfig?.model || '').trim();
    if (model) return model;
    if (['anthropic', 'sillytavern-claude'].includes(providerConfig?.provider)) return 'claude';
    if (['google', 'google-vertex', 'sillytavern-google'].includes(providerConfig?.provider)) return 'gemini';
    return 'gpt-4o';
}

async function postJson(url, body, signal, requestHeaders) {
    signal?.throwIfAborted();
    const headers = await requestHeaders();
    signal?.throwIfAborted();
    const response = await fetch(url, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...headers,
        },
        body: JSON.stringify(body),
        signal,
    });
    if (!response.ok) {
        throw new Error(`tokenizer_http_${response.status}`);
    }
    return await response.json();
}

/**
 * Host tokenizer count of the text/tool projection plus the fixed image estimate, not provider billing.
 * /count may return an unmarked estimate on failure; /encode lets us verify token IDs.
 * Counting is best-effort: unavailable Host headers or tokenization use the same
 * local estimate as previews. Callers must not cache that estimate as resolved.
 * @param {{ messages?: Record<string, unknown>[], tools?: Record<string, unknown>[] | null, providerConfig?: Record<string, unknown>, signal?: AbortSignal, requestHeaders?: () => object | Promise<object> }} [options]
 * @returns {Promise<ConversationTokenCount>}
 */
export async function resolveConversationTokens({ messages = [], tools = null, providerConfig = {}, signal, requestHeaders = getHostRequestHeaders } = {}) {
    const provider = String(providerConfig?.provider || '');
    const resolvedTools = Array.isArray(tools) ? tools : [];
    const payload = buildTokenCounterPayload(messages, resolvedTools, providerConfig);
    const flattenedText = JSON.stringify(payload);

    try {
        const endpoint = ['anthropic', 'sillytavern-claude'].includes(provider)
            ? '/api/tokenizers/claude/encode'
            : `/api/tokenizers/openai/encode?model=${encodeURIComponent(getTokenizerModelHint(providerConfig))}`;
        const data = await postJson(endpoint, { text: flattenedText }, signal, requestHeaders);
        signal?.throwIfAborted();
        if (!Number.isSafeInteger(data?.count) || data.count <= 0
            || !Array.isArray(data.ids) || data.ids.length !== data.count
            || !data.ids.every(id => Number.isSafeInteger(id) && id >= 0)) {
            throw new Error('tokenizer_invalid_response');
        }
        return { tokens: data.count + imageTokens(messages), source: 'tokenizer' };
    } catch {
        signal?.throwIfAborted();
        return { tokens: estimateTokenCount(flattenedText) + imageTokens(messages), source: 'estimated' };
    }
}
