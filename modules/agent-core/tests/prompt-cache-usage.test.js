import assert from 'node:assert/strict';
import test from 'node:test';
import { readPromptCacheUsage } from '../runtime/prompt-cache-usage.js';

// Contract: the assistant's cache log compares channels on one scale (total input, cached part).
// Provider usage shapes are external protocols; a misread makes hit rates look wrong.
test('each provider usage shape yields total input and its cached part', () => {
    const cases = [
        ['Gemini', { promptTokenCount: 1000, cachedContentTokenCount: 800, candidatesTokenCount: 5 }, { inputTokens: 1000, cachedInputTokens: 800 }],
        ['Anthropic', { input_tokens: 50, cache_read_input_tokens: 800, cache_creation_input_tokens: 150, output_tokens: 5 }, { inputTokens: 1000, cachedInputTokens: 800 }],
        ['Chat Completions', { prompt_tokens: 1000, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 800 } }, { inputTokens: 1000, cachedInputTokens: 800 }],
        ['DeepSeek', { prompt_tokens: 1000, prompt_cache_hit_tokens: 800, prompt_cache_miss_tokens: 200 }, { inputTokens: 1000, cachedInputTokens: 800 }],
        ['Responses', { input_tokens: 1000, output_tokens: 5, input_tokens_details: { cached_tokens: 800 } }, { inputTokens: 1000, cachedInputTokens: 800 }],
    ];
    for (const [channel, usage, expected] of cases) assert.deepEqual(readPromptCacheUsage(usage), expected, channel);
});

test('a missing cache count stays missing rather than reading as zero hits', () => {
    assert.deepEqual(readPromptCacheUsage({ prompt_tokens: 1000, completion_tokens: 5 }), { inputTokens: 1000 });
    assert.deepEqual(readPromptCacheUsage({ promptTokenCount: 1000 }), { inputTokens: 1000 });
    assert.equal(readPromptCacheUsage(undefined), null);
    assert.equal(readPromptCacheUsage({ total: 3 }), null);
});
