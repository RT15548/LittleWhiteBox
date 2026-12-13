import { buildSummaryChunks, buildSummarySource } from '../../agent-core/runtime/summary-chunks.js';
import { buildSummaryRequest, readSubmittedSummary } from '../../agent-core/runtime/summary-request.js';
import { resolveConversationTokens } from '../../agent-core/runtime/context-tokens.js';
import { replayAfterPrefixChange } from '../../agent-core/runtime/history-replay.js';
import { recentTurnArchiveCounts, hasChatAnswer } from '../../agent-core/runtime/recent-turns.js';
import { DEFAULT_MAX_TOKENS } from '../../agent-core/config.js';
import { MEMORY_COMPACTION_PROMPT, getMemoryMaintenancePrompt } from './prompt.js';
import { MEMORY_TOOLS } from './tools.js';
import { MemoryMaintenanceError, requireMemory } from './errors.js';

function splitAtRole(messages, role) {
    const groups = [];
    for (const message of messages) {
        if (message.role === role || !groups.length) groups.push([]);
        groups.at(-1).push(message);
    }
    return groups;
}

// Keep visible text and normalized tool exchanges. Provider replay payloads
// can duplicate the same calls and contain signatures or private thinking.
function formatHistoryMessage(message) {
    if (message.role === 'tool') return `工具 ${message.toolName || ''} [${message.tool_call_id}]: ${message.content}`;
    const calls = (message.tool_calls || []).map(call => `调用 ${call.function.name} [${call.id}]: ${call.function.arguments}`);
    return [`${message.role}: ${message.content || ''}`, ...calls].join('\n');
}

export function createMemoryContext({ config, signal, limits, countTokens = resolveConversationTokens, summarize,
    systemPrompt = getMemoryMaintenancePrompt(), tools = MEMORY_TOOLS }) {
    const count = (messages, prompt = typeof systemPrompt === 'function' ? systemPrompt() : systemPrompt, definitions = tools) => countTokens({
        messages: [{ role: 'system', content: prompt }, ...messages], tools: definitions, providerConfig: config, signal,
    });
    const summaryConfig = { ...config, maxTokens: Math.min(config.maxTokens || DEFAULT_MAX_TOKENS, limits.summaryTokens) };

    async function summarizeHistory(groups, notes) {
        const inputLimit = limits.summaryInputTokens ?? limits.inputTokens;
        const history = groups.map(group => group.filter(message => !message.memoryDeliveryPrelude));
        const chunks = buildSummaryChunks(history, inputLimit, formatHistoryMessage);
        for (const lines of chunks) {
            signal?.throwIfAborted();
            const source = buildSummarySource(lines, notes);
            const request = buildSummaryRequest(source, summaryConfig, signal, MEMORY_COMPACTION_PROMPT);
            const measured = await count(request.messages, request.systemPrompt, request.tools);
            requireMemory(measured.tokens <= inputLimit, 'input_limit');
            const result = await summarize(request, measured);
            signal?.throwIfAborted();
            try {
                notes = readSubmittedSummary(result);
            } catch (error) {
                throw new MemoryMaintenanceError('compaction_failed', error.message);
            }
        }
        return notes;
    }

    async function compact(messages, task, callsRemaining) {
        const prelude = messages.filter(message => message.memoryDeliveryPrelude);
        const cycles = splitAtRole(messages.slice(1 + prelude.length), 'assistant');
        // Only the automatic entry owns this JSON envelope, never an arbitrary user message.
        const old = JSON.parse(messages[0].content);
        let notes = old.workingNotes || '', archived = 0;
        const opening = () => ({ role: 'user', content: JSON.stringify({ task, workingNotes: notes, callsRemaining }) });
        for (const keep of [2, 1]) {
            const boundary = Math.max(0, cycles.length - keep);
            const older = cycles.slice(archived, boundary);
            if (older.length) notes = await summarizeHistory(older, notes);
            archived = boundary;
            const candidate = [opening(), ...prelude, ...replayAfterPrefixChange(cycles.slice(boundary).flat(), config)];
            const measured = await count(candidate);
            if (measured.tokens < limits.compactTokens && measured.tokens <= limits.inputTokens) return { messages: candidate, measured };
        }
        requireMemory(false, 'input_limit');
    }

    async function compactChat(messages) {
        const questionIndex = messages.findLastIndex(message => message.role === 'user');
        requireMemory(questionIndex >= 0, 'invalid_arguments');
        const previous = messages.slice(0, questionIndex);
        let notes = previous.filter(message => message.memoryWorkingNotes === true).map(message => message.content).join('\n');
        const currentMaterial = previous.filter(message => message.memoryRegeneration === true);
        const turns = splitAtRole(previous.filter(message => message.memoryWorkingNotes !== true && message.memoryRegeneration !== true), 'user');
        const question = messages[questionIndex];
        const work = messages.slice(questionIndex + 1);
        const prelude = work.filter(message => message.memoryDeliveryPrelude);
        const cycles = splitAtRole(work.slice(prelude.length), 'assistant');
        let oldTurns = 0, oldCycles = 0;
        // Any prior exchange may become notes; only the current request and
        // latest tool group are required to continue this execution.
        const boundaries = recentTurnArchiveCounts(turns, turn => hasChatAnswer(turn) || turn.some(message => message.memoryDelivered));
        const minimum = replayAfterPrefixChange([...currentMaterial, question, ...prelude, ...cycles.slice(-1).flat()], config);
        requireMemory((await count(minimum)).tokens <= limits.inputTokens, 'input_limit');
        const candidates = boundaries.map(boundary => ({ turns: turns.length - boundary, cycles: cycles.length }));
        for (const keep of [2, 1]) {
            if (keep < cycles.length) candidates.push({ turns: 0, cycles: keep });
        }
        let withinLimit;
        for (const keep of candidates) {
            const turnBoundary = turns.length - keep.turns, cycleBoundary = cycles.length - keep.cycles;
            const older = [...turns.slice(oldTurns, turnBoundary), ...cycles.slice(oldCycles, cycleBoundary)];
            const retained = replayAfterPrefixChange([...turns.slice(turnBoundary).flat(), ...currentMaterial,
                question, ...prelude, ...cycles.slice(cycleBoundary).flat()], config);
            // If the retained part alone already fills the window, fold the older
            // material into the next candidate instead of paying for two summaries.
            if (older.length && keep !== candidates.at(-1)) {
                const tail = await count(retained);
                if (tail.tokens >= limits.compactTokens || tail.tokens > limits.inputTokens) continue;
            }
            if (older.length) notes = await summarizeHistory(older, notes);
            oldTurns = turnBoundary; oldCycles = cycleBoundary;
            const candidate = notes ? [{ role: 'system', content: notes, memoryWorkingNotes: true }, ...retained] : retained;
            const measured = await count(candidate);
            if (measured.tokens < limits.compactTokens && measured.tokens <= limits.inputTokens) return { messages: candidate, measured };
            if (measured.tokens <= limits.inputTokens) withinLimit = { messages: candidate, measured };
        }
        if (withinLimit) return withinLimit;
        requireMemory(false, 'input_limit');
    }
    return { count, compact, compactChat };
}
