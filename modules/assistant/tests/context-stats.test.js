import test from 'node:test';
import assert from 'node:assert/strict';
import { createContextStatsController, recordMainUsage, reportedContextTokens } from '../app-src/runtime/context-stats.js';
import { recordModelUsage } from '../../agent-core/runtime/prompt-cache-usage.js';

// Wrong usage: only the matching main model measures the window; all reported requests count towards the session.
test('the main input survives auxiliary requests and reload, but not an unmetered main response', () => {
    const state = {};
    const providerConfig = { modelId: 'first', provider: 'anthropic', model: 'fixture' };
    const run = { providerConfig };
    recordMainUsage(state, run, { input_tokens: 1225, cache_read_input_tokens: 106937, output_tokens: 508 });
    recordModelUsage(state, run, { prompt_tokens: 500, prompt_cache_hit_tokens: 400 }, { auxiliary: true });
    const restored = structuredClone(state);
    assert.equal(reportedContextTokens(restored, providerConfig), 108162);
    assert.equal(reportedContextTokens(restored, { ...providerConfig, modelId: 'second' }), undefined);
    assert.equal(reportedContextTokens(restored, { ...providerConfig, model: 'other' }), undefined);
    assert.equal(reportedContextTokens(restored, { ...providerConfig, provider: 'other' }), undefined);
    recordMainUsage(restored, run, undefined);
    assert.equal(reportedContextTokens(restored, providerConfig), undefined);
    assert.equal(restored.modelUsage.total.inputTokens, 108662);
    assert.equal(restored.modelUsage.total.cachedInputTokens, 107337);
});

test('legacy usage falls back to estimates until a main request identifies the model, without losing cache hits', () => {
    const legacy = {};
    const original = { provider: 'openai-compatible', model: 'original' };
    const current = { ...original, modelId: 'second', model: 'other' };
    recordModelUsage(legacy, {}, { prompt_tokens: 108000, prompt_cache_hit_tokens: 99000 });
    const restored = structuredClone(legacy);
    assert.equal(reportedContextTokens(restored, original), undefined);
    assert.equal(reportedContextTokens(restored, current), undefined);
    assert.deepEqual(restored.modelUsage.total, legacy.modelUsage.total);

    recordMainUsage(restored, { providerConfig: current }, { prompt_tokens: 2400, prompt_cache_hit_tokens: 1200 });
    assert.equal(reportedContextTokens(restored, current), 2400);
    assert.equal(reportedContextTokens(restored, original), undefined);
    assert.equal(restored.modelUsage.total.cachedInputTokens, 100200);
    assert.equal(restored.modelUsage.total.reportedInputTokens, 110400);
});

test('matching incomplete provider or model fields do not establish a context measurement', () => {
    for (const identity of [{ provider: 'anthropic' }, { model: 'fixture' }, { provider: 'anthropic', model: 'fixture' }]) {
        const state = { modelUsage: { last: { ...identity, inputTokens: 108000 } } };
        assert.equal(reportedContextTokens(state, identity), undefined);
    }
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
