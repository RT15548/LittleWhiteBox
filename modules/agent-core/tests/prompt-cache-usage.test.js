import assert from 'node:assert/strict';
import test from 'node:test';
import { readPromptCacheUsage } from '../runtime/prompt-cache-usage.js';

// Contract: the assistant's cache log compares channels on one scale (total input, cached part).
// Provider usage shapes are external protocols; a misread makes hit rates look wrong.
test('each provider usage shape yields total input and its cached part', () => {
    const cases = [
        [{ provider: 'google-vertex' }, { promptTokenCount: 1000, cachedContentTokenCount: 800, candidatesTokenCount: 5 }, 5],
        [{ provider: 'anthropic' }, { input_tokens: 50, cache_read_input_tokens: 800, cache_creation_input_tokens: 150, output_tokens: 5 }, 5],
        [{ provider: 'openai-compatible' }, { prompt_tokens: 1000, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 800 } }, 5],
        [{ provider: 'openai-compatible', model: 'relay/deepseek-v4-flash' }, { prompt_tokens: 1000, prompt_cache_hit_tokens: 800, prompt_cache_miss_tokens: 200 }],
        [{ provider: 'openai-responses' }, { input_tokens: 1000, output_tokens: 5, input_tokens_details: { cached_tokens: 800 } }, 5],
    ];
    for (const [config, usage, outputTokens] of cases) assert.deepEqual(readPromptCacheUsage(usage, config),
        { inputTokens: 1000, cachedInputTokens: 800, ...(outputTokens === undefined ? {} : { outputTokens }) });
});

test('a missing cache count stays missing rather than reading as zero hits', () => {
    const chat = { provider: 'openai-compatible' };
    assert.deepEqual(readPromptCacheUsage({ prompt_tokens: 1000, completion_tokens: 5 }, chat), { inputTokens: 1000, outputTokens: 5 });
    assert.deepEqual(readPromptCacheUsage({ promptTokenCount: 1000 }, { provider: 'google' }), { inputTokens: 1000 });
    assert.deepEqual(readPromptCacheUsage({ prompt_tokens: 1000, prompt_cache_hit_tokens: 2000 }, chat), { inputTokens: 1000 });
    assert.equal(readPromptCacheUsage(undefined, chat), null);
    assert.equal(readPromptCacheUsage({ prompt_tokens: 0, prompt_cache_hit_tokens: 0 }, chat), null);
});

// A relay can add empty Chat Completions counters to Responses; pairing the wrong fields hides paid cache reads.
test('a mixed receipt uses the input and cache counters of the requested protocol, including real zeroes', () => {
    const usage = { prompt_tokens: 500, prompt_tokens_details: { cached_tokens: 0 }, completion_tokens: 0,
        input_tokens: 1000, input_tokens_details: { cached_tokens: 800 }, output_tokens: 50 };
    const responses = { provider: 'openai-responses' };
    const chat = { provider: 'openai-compatible', model: 'gpt-5' };
    const deepSeek = { ...chat, model: 'relay/deepseek-v4-flash' };
    usage.prompt_cache_hit_tokens = 450;
    assert.deepEqual(readPromptCacheUsage(usage, responses), { inputTokens: 1000, cachedInputTokens: 800, outputTokens: 50 });
    assert.deepEqual(readPromptCacheUsage(usage, chat), { inputTokens: 500, cachedInputTokens: 0, outputTokens: 0 });
    assert.deepEqual(readPromptCacheUsage(usage, deepSeek), { inputTokens: 500, cachedInputTokens: 450, outputTokens: 0 });
    usage.prompt_tokens_details.cached_tokens = 480;
    usage.input_tokens_details.cached_tokens = 0;
    usage.prompt_cache_hit_tokens = 0;
    assert.deepEqual(readPromptCacheUsage(usage, responses), { inputTokens: 1000, cachedInputTokens: 0, outputTokens: 50 });
    assert.deepEqual(readPromptCacheUsage(usage, deepSeek), { inputTokens: 500, cachedInputTokens: 0, outputTokens: 0 });
});
