import { modelInputLimit } from '../../../agent-core/model-fields.js';
import * as contextTokens from '../../../agent-core/runtime/context-tokens.js';
import type { XbTavernContext, XbTavernMessage } from '../../shared/message-assembler';
import type { TavernAssistantPreset } from '../../shared/assistant-presets';
import {
    ensureTavernMemoryDefaultsInitialized,
    getTavernManagerToolDefinitions,
    getTavernMemoryFile,
} from '../../shared/memory-files';
import {
    listTavernAssistantChatMessages,
    type TavernAssistantChatMessageRecord,
} from '../../shared/session-db';
import {
    buildManagerSystemPrompt,
    buildResidentMemoryBlock,
    isManagerWebSearchEnabled,
} from './manager.js';
import {
    buildTavernAssistantTaskContextMessage,
    loadTavernTaskPromptState,
} from './task-context.js';
import { resolveXbTavernProviderConfig } from './provider.js';

const TAVERN_ASSISTANT_CHAT_TIMEOUT_MS = 5 * 60 * 1000;
const resolveConversationTokens = (contextTokens as unknown as {
    resolveConversationTokens: (input: {
        messages?: XbTavernMessage[];
        tools?: unknown[] | null;
        providerConfig?: Record<string, unknown>;
        signal?: AbortSignal;
    }) => Promise<{ tokens: number; source: 'tokenizer' | 'estimated' }>;
}).resolveConversationTokens;
const estimateConversationTokens = (contextTokens as unknown as {
    estimateConversationTokens: (input: {
        messages?: XbTavernMessage[];
        tools?: unknown[] | null;
        providerConfig?: Record<string, unknown>;
    }) => number;
}).estimateConversationTokens;

export interface XbTavernAssistantChatCompactionSnapshot {
    currentTokens: number;
    fixedTokens?: number;
    historyTokens?: number;
    yieldTokens?: number;
    triggerTokens: number;
    status: string;
    preservedTurns?: number;
}

export interface EnsureTavernAssistantChatBudgetInput {
    sessionId: string;
    agentConfig: Record<string, unknown>;
    assistantPreset?: TavernAssistantPreset;
    contextSnapshot?: XbTavernContext;
    question: string;
    history?: TavernAssistantChatMessageRecord[];
    signal?: AbortSignal;
    onCompactionStart?: (snapshot: XbTavernAssistantChatCompactionSnapshot) => void;
    onCompactionProgress?: (snapshot: XbTavernAssistantChatCompactionSnapshot) => void;
    onCompactionComplete?: (snapshot: XbTavernAssistantChatCompactionSnapshot) => void;
    onCompactionUnable?: (snapshot: XbTavernAssistantChatCompactionSnapshot) => void;
}

export function assistantChatInputLimit(config: Record<string, unknown>): number {
    return modelInputLimit(resolveXbTavernProviderConfig(config, { role: 'delegate' }));
}
export const TAVERN_ASSISTANT_CHAT_DEFAULT_PRESERVED_TURNS = 2;
export const TAVERN_ASSISTANT_CHAT_MIN_PRESERVED_TURNS = 1;

function buildAssistantChatUserPrompt(input: {
    question: string;
    memoryFiles: Array<{ path: string; status: string; updatedAt: number; content: string }>;
}): string {
    return [
        buildResidentMemoryBlock(input.memoryFiles),
        '',
        '[Current manager-chat question]',
        input.question,
    ].join('\n');
}

function normalizeReplayAssistantToolCalls(toolCalls: Array<{ id?: string; name?: string; arguments?: string; providerId?: string }> = []): Array<{ id?: string; name?: string; arguments?: string; providerId?: string }> {
    const seen = new Set<string>();
    return (Array.isArray(toolCalls) ? toolCalls : [])
        .map((toolCall) => ({
            id: String(toolCall?.id || ''),
            name: String(toolCall?.name || '').trim(),
            arguments: String(toolCall?.arguments || '{}'),
            ...(Object.prototype.hasOwnProperty.call(toolCall || {}, 'providerId')
                ? { providerId: String(toolCall?.providerId || '') }
                : {}),
        }))
        .filter((toolCall) => {
            if (!toolCall.name) {return false;}
            const key = `${toolCall.id}\u0000${toolCall.name}\u0000${toolCall.arguments}\u0000${Object.prototype.hasOwnProperty.call(toolCall, 'providerId') ? `provider:${toolCall.providerId}` : 'provider:absent'}`;
            if (seen.has(key)) {return false;}
            seen.add(key);
            return true;
        });
}

export async function buildAssistantChatMessages(input: {
    sessionId: string;
    question: string;
    agentConfig?: Record<string, unknown>;
    assistantPreset?: TavernAssistantPreset;
    contextSnapshot?: XbTavernContext;
    history?: TavernAssistantChatMessageRecord[];
}): Promise<XbTavernMessage[]> {
    await ensureTavernMemoryDefaultsInitialized(input.sessionId);
    const [stateFile, history, tasks] = await Promise.all([
        // The resident block only ever renders memory/state.md; keep the rest
        // of the memory library cold in IndexedDB.
        getTavernMemoryFile(input.sessionId, 'memory/state.md'),
        Array.isArray(input.history) ? input.history : listTavernAssistantChatMessages(input.sessionId),
        loadTavernTaskPromptState(input.sessionId),
    ]);
    const memoryFiles = stateFile ? [stateFile] : [];
    const taskContextMessage = buildTavernAssistantTaskContextMessage(tasks);
    const messages: XbTavernMessage[] = [{
        role: 'system',
        content: buildManagerSystemPrompt(input.assistantPreset, {
            workMode: 'manual-chat',
            includeWebSearch: isManagerWebSearchEnabled(input.agentConfig || {}),
            includeTasks: !!taskContextMessage,
            playerName: String(input.contextSnapshot?.user?.name || '').trim(),
        }),
    }, ...(taskContextMessage ? [taskContextMessage] : [])];
    history.forEach((message) => {
        const canReplayToolCalls = message.role === 'assistant'
            && message.error !== true
            && !['aborted', 'error'].includes(String(message.finishReason || '').trim());
        const toolCalls = canReplayToolCalls && Array.isArray(message.toolCalls)
            ? normalizeReplayAssistantToolCalls(message.toolCalls)
            : [];
        messages.push({
            role: message.role,
            content: String(message.content || ''),
            ...(message.name ? { name: message.name } : {}),
            ...(Array.isArray(message.thoughts) ? { thoughts: message.thoughts } : {}),
            ...('providerPayload' in message ? { providerPayload: message.providerPayload } : {}),
            ...(toolCalls.length ? {
                toolCalls,
                tool_calls: toolCalls.map((toolCall) => ({
                    id: toolCall.id || '',
                    type: 'function',
                    ...(Object.prototype.hasOwnProperty.call(toolCall, 'providerId')
                        ? { providerToolCallId: toolCall.providerId }
                        : {}),
                    function: {
                        name: toolCall.name || '',
                        arguments: toolCall.arguments || '{}',
                    },
                })),
            } : {}),
            ...(message.role === 'tool' ? {
                tool_call_id: message.toolCallId || '',
                toolName: message.toolName || '',
                toolDisplay: message.toolDisplay,
            } : {}),
        });
    });
    messages.push({
        role: 'user',
        content: buildAssistantChatUserPrompt({
            question: input.question,
            memoryFiles,
        }),
    });
    return messages;
}

export function splitTavernAssistantChatMessagesIntoTurns(messages: TavernAssistantChatMessageRecord[] = []): TavernAssistantChatMessageRecord[][] {
    const turns: TavernAssistantChatMessageRecord[][] = [];
    let currentTurn: TavernAssistantChatMessageRecord[] = [];
    (messages || []).forEach((message) => {
        if (!message || !['user', 'assistant', 'tool'].includes(message.role)) {return;}
        if (message.role === 'user' && currentTurn.length) {
            turns.push(currentTurn);
            currentTurn = [message];
            return;
        }
        currentTurn.push(message);
    });
    if (currentTurn.length) {
        turns.push(currentTurn);
    }
    return turns.filter((turn) => turn.length);
}

function throwIfAssistantChatAborted(signal?: AbortSignal) {
    if (!signal?.aborted) {return;}
    const error = new Error('assistant_chat_compaction_aborted');
    error.name = 'AbortError';
    throw error;
}

async function estimateAssistantChatContext(input: {
    sessionId: string;
    agentConfig: Record<string, unknown>;
    assistantPreset?: TavernAssistantPreset;
    contextSnapshot?: XbTavernContext;
    question: string;
    history?: TavernAssistantChatMessageRecord[];
    signal?: AbortSignal;
}): Promise<{ messages: XbTavernMessage[]; tokens: number }> {
    throwIfAssistantChatAborted(input.signal);
    const providerConfig = resolveXbTavernProviderConfig(input.agentConfig || {}, {
        role: 'delegate',
        timeoutMs: TAVERN_ASSISTANT_CHAT_TIMEOUT_MS,
    });
    const messages = await buildAssistantChatMessages(input);
    throwIfAssistantChatAborted(input.signal);
    const { tokens } = await resolveConversationTokens({
        messages,
        tools: getTavernManagerToolDefinitions({
            webSearchEnabled: isManagerWebSearchEnabled(input.agentConfig),
        }),
        providerConfig: providerConfig as unknown as Record<string, unknown>,
        signal: input.signal,
    });
    throwIfAssistantChatAborted(input.signal);
    return { messages, tokens };
}

/**
 * Estimates the request-shaped assistant context without compacting or
 * mutating persisted chat history. This stays local for the chat-input meter;
 * `ensureTavernAssistantChatBudget` is the exact send-time authority.
 */
export async function estimateTavernAssistantChatContext(input: {
    sessionId: string;
    agentConfig: Record<string, unknown>;
    assistantPreset?: TavernAssistantPreset;
    contextSnapshot?: XbTavernContext;
    question: string;
    history?: TavernAssistantChatMessageRecord[];
    signal?: AbortSignal;
}): Promise<number> {
    const sessionId = String(input.sessionId || '').trim();
    if (!sessionId) {return 0;}
    throwIfAssistantChatAborted(input.signal);
    const history = Array.isArray(input.history)
        ? [...input.history].sort((left, right) => left.order - right.order)
        : await listTavernAssistantChatMessages(sessionId);
    throwIfAssistantChatAborted(input.signal);
    const messages = await buildAssistantChatMessages({
        ...input,
        sessionId,
        history,
    });
    throwIfAssistantChatAborted(input.signal);
    return estimateConversationTokens({
        messages,
        providerConfig: resolveXbTavernProviderConfig(input.agentConfig || {}, {
            role: 'delegate',
            timeoutMs: TAVERN_ASSISTANT_CHAT_TIMEOUT_MS,
        }) as unknown as Record<string, unknown>,
        tools: getTavernManagerToolDefinitions({
            webSearchEnabled: isManagerWebSearchEnabled(input.agentConfig),
        }),
    });
}

export async function ensureTavernAssistantChatBudget(input: EnsureTavernAssistantChatBudgetInput): Promise<{
    compacted: boolean;
    canProceed: boolean;
    currentTokens: number;
    history: TavernAssistantChatMessageRecord[];
    messages: XbTavernMessage[];
    removedOrders: number[];
    preservedTurns?: number;
}> {
    const sessionId = String(input.sessionId || '').trim();
    if (!sessionId) {
        return { compacted: false, canProceed: false, currentTokens: 0, history: [], messages: [], removedOrders: [] };
    }
    throwIfAssistantChatAborted(input.signal);
    const history = Array.isArray(input.history)
        ? [...input.history].sort((left, right) => left.order - right.order)
        : await listTavernAssistantChatMessages(sessionId);
    const initialContext = await estimateAssistantChatContext({
        sessionId,
        agentConfig: input.agentConfig,
        assistantPreset: input.assistantPreset,
        contextSnapshot: input.contextSnapshot,
        question: input.question,
        history,
        signal: input.signal,
    });
    const limit = assistantChatInputLimit(input.agentConfig);
    const currentTokens = initialContext.tokens;
    if (currentTokens <= limit) {
        return { compacted: false, canProceed: true, currentTokens, history, messages: initialContext.messages, removedOrders: [] };
    }
    const fixedContext = await estimateAssistantChatContext({
        sessionId,
        agentConfig: input.agentConfig,
        assistantPreset: input.assistantPreset,
        contextSnapshot: input.contextSnapshot,
        question: input.question,
        history: [],
        signal: input.signal,
    });
    const fixedTokens = fixedContext.tokens;
    const historyTokens = Math.max(0, currentTokens - fixedTokens);
    input.onCompactionStart?.({
        currentTokens,
        fixedTokens,
        historyTokens,
        triggerTokens: limit,
        status: '正在释放较早助手对话，只保留最近聊天上下文...',
    });
    const turns = splitTavernAssistantChatMessagesIntoTurns(history);
    const preservedCandidates = [...new Set([
        Math.min(TAVERN_ASSISTANT_CHAT_DEFAULT_PRESERVED_TURNS, turns.length),
        Math.min(TAVERN_ASSISTANT_CHAT_MIN_PRESERVED_TURNS, turns.length),
        0,
    ])];
    for (const preservedTurns of preservedCandidates) {
        throwIfAssistantChatAborted(input.signal);
        const candidateHistory = preservedTurns > 0 ? turns.slice(-preservedTurns).flat() : [];
        input.onCompactionProgress?.({
            currentTokens,
            fixedTokens,
            historyTokens: Math.max(0, currentTokens - fixedTokens),
            triggerTokens: limit,
            preservedTurns,
            status: preservedTurns > 0
                ? `正在验证只保留最近 ${preservedTurns} 轮助手对话是否可用...`
                : '正在验证仅保留本轮固定上下文是否可用...',
        });
        const candidateContext = await estimateAssistantChatContext({
            sessionId,
            agentConfig: input.agentConfig,
            assistantPreset: input.assistantPreset,
            contextSnapshot: input.contextSnapshot,
            question: input.question,
            history: candidateHistory,
            signal: input.signal,
        });
        const nextTokens = candidateContext.tokens;
        const status = nextTokens <= limit
            ? (preservedTurns > 0
                ? `已确认只保留最近 ${preservedTurns} 轮助手对话。`
                : '已确认清除较早助手对话后可继续。')
            : `保留的对话仍超过输入上限（${nextTokens} / ${limit}）。`;
        input.onCompactionProgress?.({
            currentTokens: nextTokens,
            fixedTokens,
            historyTokens: Math.max(0, nextTokens - fixedTokens),
            yieldTokens: nextTokens,
            triggerTokens: limit,
            preservedTurns,
            status,
        });
        if (nextTokens <= limit) {
            const keptOrders = new Set(candidateHistory.map((message) => message.order));
            const removedOrders = history.filter((message) => !keptOrders.has(message.order)).map((message) => message.order);
            input.onCompactionComplete?.({
                currentTokens: nextTokens,
                fixedTokens,
                historyTokens: Math.max(0, nextTokens - fixedTokens),
                yieldTokens: nextTokens,
                triggerTokens: limit,
                preservedTurns,
                status,
            });
            return {
                compacted: removedOrders.length > 0,
                canProceed: true,
                currentTokens: nextTokens,
                history: candidateHistory,
                messages: candidateContext.messages,
                removedOrders,
                preservedTurns,
            };
        }
    }

    input.onCompactionUnable?.({
        currentTokens,
        fixedTokens,
        historyTokens: Math.max(0, currentTokens - fixedTokens),
        triggerTokens: limit,
        status: `即使清空较早助手对话仍超过最大上下文（${limit}），未删除任何历史。`,
    });
    return { compacted: false, canProceed: false, currentTokens, history, messages: initialContext.messages, removedOrders: [] };
}
