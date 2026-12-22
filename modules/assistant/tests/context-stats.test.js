import test from 'node:test';
import assert from 'node:assert/strict';
import { createContextStatsController, invalidateContextUsage, measureContextInput, recordMainUsage } from '../app-src/runtime/context-stats.js';
import { estimateConversationTokens } from '../../agent-core/runtime/context-tokens.js';

// Bad measurements can trigger paid compaction or prevent sending. Only the matching request calibrates the estimate.
test('the main request measures its input before streaming; replies, drafts and attachments change only the delta', () => {
    const state = {};
    const providerConfig = { modelId: 'first', provider: 'anthropic', model: 'fixture' };
    const run = { providerConfig };
    const messages = [{ role: 'user', content: 'history'.repeat(1000) }];
    const estimate = () => estimateConversationTokens({ messages, providerConfig });
    const sent = estimate();
    recordMainUsage(state, run, { input_tokens: 1225, cache_read_input_tokens: 106937, output_tokens: 508 },
        measureContextInput(messages, [], providerConfig));
    const restored = structuredClone(state);
    let config = providerConfig;
    const controller = createContextStatsController({ state: restored, getActiveProviderConfig: () => config,
        TOOL_DEFINITIONS: [], MAX_CONTEXT_TOKENS: 256000, SUMMARY_TRIGGER_TOKENS: 228000 });
    const measure = () => controller.updateContextStats(messages);
    assert.equal(measure(), 108162);
    messages.push({ role: 'assistant', content: 'new answer' });
    const answer = measure();
    assert.equal(answer, 108162 + estimate() - sent);
    restored.draftAttachments = [{}];
    messages.push({ role: 'user', content: [{ type: 'text', text: 'continue' }, { type: 'image_url', image_url: { url: '' } }] });
    const preview = measure();
    assert.equal(preview, 108162 + estimate() - sent);
    restored.draftAttachments = [];
    assert.equal(measure(), preview);
    messages.pop();
    assert.equal(measure(), answer);
    for (const change of [{ modelId: 'other' }, { model: 'other' }, { provider: 'google' }]) {
        config = { ...providerConfig, ...change };
        assert.equal(measure(), estimate());
    }
    config = providerConfig;
    invalidateContextUsage(restored);
    assert.equal(measure(), estimate());
    assert.equal(restored.modelUsage.total.cachedInputTokens, 106937);
});

test('main receipts accumulate by input volume across models; missing cache data does not count as misses', () => {
    const state = {};
    const run = { providerConfig: { provider: 'openai-responses', modelId: 'first', model: 'fixture' } };
    recordMainUsage(state, run, { input_tokens: 1000, input_tokens_details: { cached_tokens: 800 }, output_tokens: 50,
        prompt_tokens: 0, prompt_tokens_details: { cached_tokens: 0 }, completion_tokens: 0 });
    run.providerConfig = { provider: 'openai-compatible', modelId: 'second', model: 'other' };
    recordMainUsage(state, run, { prompt_tokens: 2000, prompt_cache_hit_tokens: 900 });
    recordMainUsage(state, run, { prompt_tokens: 4000 });
    recordMainUsage(state, run, undefined);
    assert.equal(state.modelUsage.last.inputTokens, 4000);
    assert.deepEqual(state.modelUsage.total, { inputTokens: 7000, cachedInputTokens: 1700, reportedInputTokens: 3000, outputTokens: 50 });
});

// Bad budgets can block sending or buy unnecessary summaries. Drop only the anchor when
// tools, system instructions, or replayable images change; keep the lifetime cache counts.
test('changed request layout or missing images use a fresh estimate instead of a negative correction', () => {
    const state = {};
    const providerConfig = { provider: 'openai-responses', modelId: 'main', model: 'gpt-5' };
    const controller = createContextStatsController({ state, getActiveProviderConfig: () => providerConfig,
        TOOL_DEFINITIONS: [], MAX_CONTEXT_TOKENS: 256000, SUMMARY_TRIGGER_TOKENS: 228000 });
    const history = 'history '.repeat(1100);
    const system = { role: 'system', content: 'instructions '.repeat(5000) };
    const text = { type: 'text', text: history };
    const image = { type: 'image_url', image_url: { url: 'data:image/png;base64,AA==' } };
    const messages = [system, { role: 'user', content: [text, image] }];
    const tools = [{ type: 'function', function: { name: 'read_work_requirements', description: 'word '.repeat(8000) } }];
    const sent = measureContextInput(messages, tools, providerConfig);
    recordMainUsage(state, { providerConfig }, { input_tokens: 1100, input_tokens_details: { cached_tokens: 990 } }, sent);
    assert.equal(controller.updateContextStats(messages, tools), 1100);
    for (const [nextMessages, nextTools] of [[messages, []], [[{ ...system, content: 'New instruction.' }, messages[1]], tools],
        [[system, { role: 'user', content: [text] }], tools]]) {
        assert.equal(controller.updateContextStats(nextMessages, nextTools),
            estimateConversationTokens({ messages: nextMessages, tools: nextTools, providerConfig }));
        assert.equal(state.contextStats.source, 'estimated');
    }
    assert.deepEqual(state.modelUsage.total, { inputTokens: 1100, reportedInputTokens: 1100, cachedInputTokens: 990 });
});

test('input budget reserves configured output without a provider-wide discount', () => {
    let config = { maxTokens: 64000 };
    const state = {};
    const controller = createContextStatsController({
        state,
        getActiveProviderConfig: () => config,
        TOOL_DEFINITIONS: [],
        MAX_CONTEXT_TOKENS: 256000,
        SUMMARY_TRIGGER_TOKENS: 228000,
    });
    assert.equal(controller.requestInputLimit(), 192000);
    assert.equal(controller.compactionThreshold(), 192000);
    controller.updateContextStats([]);
    assert.equal(state.contextStats.budgetTokens, controller.requestInputLimit());

    // Switching the active provider's output allowance updates both budgets.
    config = { maxTokens: 32000 };
    assert.equal(controller.requestInputLimit(), 224000);
    assert.equal(controller.compactionThreshold(), 224000);

    config = { maxTokens: 16000 };
    assert.equal(controller.requestInputLimit(), 240000);
    assert.equal(controller.compactionThreshold(), 228000);
    config = { contextWindow: 128000, maxTokens: 8000 };
    assert.equal(controller.requestInputLimit(), 120000);
    assert.equal(controller.compactionThreshold(), 114000);
    state.config = { compactionPercent: 70 };
    assert.equal(controller.compactionThreshold(), 89600);
    state.config.compactionPercent = 0;
    assert.equal(controller.compactionThreshold(), null);
});
