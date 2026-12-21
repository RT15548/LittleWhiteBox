import { resolveConversationTokens } from '../../agent-core/runtime/context-tokens.js';
import { resetMessageWindow } from '../../agent-core/ui/message-windowing.js';
import { modelInputLimit } from '../../agent-core/model-fields.js';

export const EBOOK_DEFAULT_PRESERVED_TURNS = 2;
export const EBOOK_MIN_PRESERVED_TURNS = 1;

function throwIfAborted(signal) {
    if (signal?.aborted) {
        const error = new Error('Context compaction aborted.');
        error.name = 'AbortError';
        throw error;
    }
}

export function splitEbookMessagesIntoTurns(messages = []) {
    const turns = [];
    let currentTurn = [];

    (messages || []).forEach((message) => {
        if (!message || !['user', 'assistant', 'tool'].includes(message.role)) return;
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

export function createEbookHistoryCompactionController(deps = {}) {
    const {
        state,
        render = () => {},
        persistConversation = () => {},
        showToast = () => {},
        countTokens = resolveConversationTokens,
        onCompactionStart = () => {},
        onCompactionProgress = () => {},
        onCompactionComplete = () => {},
        onCompactionUnable = () => {},
        defaultPreservedTurns = EBOOK_DEFAULT_PRESERVED_TURNS,
        minPreservedTurns = EBOOK_MIN_PRESERVED_TURNS,
    } = deps;

    function resetCompactionState() {
        state.archivedTurnCount = 0;
        state.historySummary = '';
    }

    async function ensureContextBudget(providerConfig, signal, buildMessages, tools) {
        const triggerTokens = modelInputLimit(providerConfig);
        async function measure(history) {
            throwIfAborted(signal);
            const messages = await buildMessages(history);
            const measurement = await countTokens({ messages, tools, providerConfig, signal });
            throwIfAborted(signal);
            return { messages, ...measurement };
        }
        const initial = await measure(state.messages);
        if (initial.tokens <= triggerTokens) return initial;

        const progress = { currentTokens: initial.tokens, triggerTokens };
        onCompactionStart({ ...progress, status: '正在检查最近的创作上下文…' });
        const turns = splitEbookMessagesIntoTurns(state.messages);
        for (const preservedTurns of [defaultPreservedTurns, minPreservedTurns]) {
            if (turns.length <= preservedTurns) continue;
            onCompactionProgress({ ...progress, status: `正在检查最近 ${preservedTurns} 轮创作上下文…` });
            render();
            const history = turns.slice(-preservedTurns).flat();
            const candidate = await measure(history);
            if (candidate.tokens > triggerTokens) continue;

            // Only commit a candidate that fits; failed counts must leave the book intact.
            const previous = state.messages;
            state.messages = history;
            try {
                const saved = await persistConversation();
                if (saved?.ok === false) throw new Error(saved.error);
            } catch (error) {
                state.messages = previous;
                throw error;
            }
            resetCompactionState();
            resetMessageWindow(state);
            const status = `已释放较早对话，只保留最近 ${preservedTurns} 轮。`;
            showToast(status);
            onCompactionComplete({ ...progress, yieldTokens: candidate.tokens, status });
            render();
            return candidate;
        }

        const status = '当前这一轮超过模型的可用输入上限，已保留历史。请拆分任务或更换模型。';
        onCompactionUnable({ ...progress, status });
        render();
        throw new Error(status);
    }

    return { ensureContextBudget, resetCompactionState };
}
