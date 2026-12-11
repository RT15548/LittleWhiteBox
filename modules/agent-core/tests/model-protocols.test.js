import assert from 'node:assert/strict';
import test from 'node:test';
import { GoogleAdapter } from '../adapters/google.js';
import { GoogleVertexAdapter } from '../adapters/google-vertex.js';
import { AnthropicAdapter } from '../adapters/anthropic.js';
import { OpenAIResponsesAdapter } from '../adapters/openai-responses.js';
import { OpenAICompatibleAdapter } from '../adapters/openai-compatible.js';

// Contracts (cost: broken relay requests, lost settings or tool calls):
// - Google 2.5 sends budgets; level-based channels gain XHIGH even for aliases.
// - SDK upgrades preserve cross-model Messages and OpenAI-compatible requests.
// - Vertex auth modes preserve opaque model names and the existing channel defaults.
const task = { messages: [{ role: 'user', content: 'offline' }], maxTokens: 8192 };
const config = model => ({ model, apiKey: 'offline-fixture', baseUrl: 'https://relay.invalid' });
const tool = { type: 'function', function: { name: 'read_file', parameters: { type: 'object', properties: {} } } };
const sampling = { topP: { enabled: true, value: 0.83 }, topK: { enabled: true, value: 37 } };

test('Google adds budget and XHIGH support without requiring official addresses or model names', () => {
    for (const model of ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite']) {
        const input = { ...task, reasoning: { mode: 'on', budgetTokens: 2048 } };
        const original = structuredClone(input);
        const body = new GoogleAdapter(config(model)).buildChatPayload(input).createPayload.config;
        assert.equal(body.thinkingConfig.thinkingBudget, 2048);
        assert.equal(body.thinkingConfig.thinkingLevel, undefined);
        assert.deepEqual(input, original);
    }
    for (const model of ['gemini-4-hydrogen', 'gemini-4-argon', 'gemini-4-carbon', '商家/自定义旗舰', 'deepseek-relabelled']) {
        const adapter = new GoogleAdapter(config(model));
        assert.equal(adapter.buildChatPayload({ ...task, reasoning: { mode: 'on', effort: 'xhigh' } })
            .createPayload.config.thinkingConfig.thinkingLevel, 'XHIGH');
        assert.equal(adapter.buildChatPayload({ ...task, reasoning: { mode: 'on', effort: 'minimal' } })
            .createPayload.config.thinkingConfig.thinkingLevel, 'MINIMAL');
    }
});

test('Claude-compatible channels preserve aliased models, sampling and caller settings', () => {
    for (const model of ['deepseek-chat', '商家自定义', 'claude-rebranded']) {
        const saved = { ...config(model), sampling };
        const before = structuredClone(saved);
        const adapter = new AnthropicAdapter(saved);
        const on = adapter.buildRequestBody({ ...task, reasoning: { mode: 'on', effort: 'xhigh' } });
        assert.equal(on.model, model);
        assert.equal(on.thinking.type, 'adaptive');
        assert.equal(on.output_config.effort, 'xhigh');
        assert.equal(adapter.buildRequestBody({ ...task, reasoning: { mode: 'off' } }).thinking.type, 'disabled');
        assert.equal(adapter.buildRequestBody(task).thinking, undefined);
        if (!model.startsWith('claude-')) {
            assert.equal(on.top_p, 0.83);
            assert.equal(on.top_k, 37);
        }
        assert.deepEqual(saved, before);
    }
});

// A wrong thinking mode or effort can make every chat request for a preset fail.
test('native Claude picks thinking, effort and temperature without rewriting model IDs', () => {
    for (const model of ['L/claude-haiku-4.5', 'us.anthropic.claude-sonnet-4-5-20250929-v1:0',
        'claude-opus-4-1-20250805', 'claude-sonnet-4-20250514', 'claude-3-7-sonnet-20250219']) {
        const adapter = new AnthropicAdapter(config(model));
        const body = adapter.buildRequestBody({
            ...task, temperature: 0.4, reasoning: { mode: 'on', effort: 'xhigh', budgetTokens: 2048 },
        });
        assert.equal(body.model, model);
        assert.equal(body.thinking.type, 'enabled');
        assert.equal(body.thinking.budget_tokens, 2048);
        assert.equal(body.output_config, undefined);
        assert.equal(body.temperature, undefined);
    }
    for (const [model, effort] of [['claude-sonnet-4.6', 'max'], ['claude-opus-4-8', 'xhigh']]) {
        const adapter = new AnthropicAdapter(config(model));
        const body = adapter.buildRequestBody({ ...task, temperature: 0.4, reasoning: { mode: 'on', effort } });
        assert.equal(body.thinking.type, 'adaptive');
        assert.equal(body.output_config.effort, effort);
        assert.equal(body.temperature, undefined);
    }
    for (const [model, temperature] of [['claude-haiku-4-5', 0.4], ['claude-opus-4-6', 0.4],
        ['claude-opus-4-7', undefined], ['claude-opus-5-5', undefined], ['claude-unknown-version', undefined]]) {
        const adapter = new AnthropicAdapter(config(model));
        const body = adapter.buildRequestBody({ ...task, temperature: 0.4, reasoning: { mode: 'inherit', effort: 'max', budgetTokens: 2048 } });
        assert.equal(body.thinking, undefined);
        assert.equal(body.output_config, undefined);
        assert.equal(body.temperature, temperature);
    }
});

test('native Claude rejects unsupported settings before dispatch, while valid budgets reach the SDK', async t => {
    t.mock.method(console, 'info', () => {});
    const requests = [];
    const adapterFor = model => {
        const adapter = new AnthropicAdapter({ ...config(model), maxTokens: 2048 });
        adapter.client = adapter.client.withOptions({ fetch: async (_url, init) => {
            requests.push(JSON.parse(init.body));
            return Response.json({ id: 'fixture', model, type: 'message', role: 'assistant',
                stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] });
        } });
        return adapter;
    };
    const manual = adapterFor('claude-sonnet-4-5');
    for (const [maxTokens, budgetTokens] of [[8192, 1023], [2048, 2048], [2048, 2049], [1024, undefined]]) {
        await assert.rejects(manual.chat({ ...task, maxTokens, reasoning: { mode: 'on', budgetTokens } }), { code: 'REASONING_CONFIG_INVALID' });
    }
    await assert.rejects(adapterFor('claude-opus-4-6').chat({ ...task, reasoning: { mode: 'on', effort: 'xhigh' } }), { code: 'REASONING_CONFIG_INVALID' });
    for (const model of ['claude-opus-5-5', 'claude-fable-5-2', 'claude-mythos-preview']) {
        await assert.rejects(adapterFor(model).chat({ ...task, reasoning: { mode: 'off' } }), { code: 'REASONING_CAPABILITY_UNSUPPORTED' });
    }
    assert.equal(requests.length, 0);
    await manual.chat({ ...task, maxTokens: undefined, reasoning: { mode: 'on' } });
    await manual.chat({ ...task, maxTokens: 8192, reasoning: { mode: 'on', budgetTokens: 3000 } });
    assert.deepEqual(requests.map(body => [body.thinking.type, body.thinking.budget_tokens, body.max_tokens]), [
        ['enabled', 1024, 2048], ['enabled', 3000, 8192],
    ]);
});

test('Claude off requests use the supported mode and leave the saved on effort alone', () => {
    const reasoning = { mode: 'off', effort: 'max' };
    for (const [model, type, temperature] of [
        ['claude-sonnet-4-5', 'disabled', 0.4], ['claude-sonnet-5', 'disabled', undefined],
        ['claude-opus-5', 'disabled', undefined], ['claude-haiku-5.5', 'disabled', undefined],
        ['L/claude-sonnet-5-5', 'between_tools', undefined],
    ]) {
        const body = new AnthropicAdapter(config(model)).buildRequestBody({ ...task, reasoning, temperature: 0.4 });
        assert.deepEqual(body.thinking, { type });
        assert.equal(body.output_config, undefined);
        assert.equal(body.temperature, temperature);
        assert.deepEqual(reasoning, { mode: 'off', effort: 'max' });
    }
});

test('OpenAI-compatible relays keep native tools, sampling and off controls across model names', () => {
    for (const model of ['gpt-6-astra', 'gpt-6.1-sol', 'gpt-4o', 'gemini-4-hydrogen', 'claude-opus-5-5', '任意别名']) {
        const saved = { ...config(model), sampling };
        const before = structuredClone(saved);
        const adapter = new OpenAICompatibleAdapter(saved);
        for (const mode of ['inherit', 'on', 'off']) {
            const body = adapter.buildRequestBody({ ...task, tools: [tool], reasoning: { mode, effort: 'high' } });
            assert.equal(body.model, model);
            assert.deepEqual(body.tools, [tool]);
            assert.equal(body.top_p, 0.83);
            assert.equal(body.top_k, 37);
        }
        const responses = new OpenAIResponsesAdapter(saved).buildRequestBody({ ...task, tools: [tool], reasoning: { mode: 'off' } });
        assert.equal(responses.tools[0].name, 'read_file');
        assert.equal(responses.reasoning.effort, 'none');
        assert.deepEqual(saved, before);
    }
});

test('Vertex retains its channel contract across relay, Express and service-account modes', () => {
    const account = JSON.stringify({ type: 'service_account', project_id: 'fixture-project',
        client_email: 'fixture@fixture-project.iam.gserviceaccount.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nfixture\n-----END PRIVATE KEY-----' });
    for (const authMode of ['relay', 'api-key', 'service-account']) {
        for (const model of ['gemini-4-hydrogen', '改名/Vertex旗舰', 'gemini-2.5-pro']) {
            const saved = { ...config(model), sampling, vertex: { authMode, serviceAccountJson: account } };
            const before = structuredClone(saved);
            const adapter = new GoogleVertexAdapter(saved);
            const body = adapter.buildChatPayload({ ...task, temperature: 0.2, reasoning: { mode: 'on', effort: 'xhigh' } }).createPayload.config;
            assert.equal(body.thinkingConfig.thinkingLevel, 'XHIGH');
            assert.equal(body.thinkingConfig.thinkingBudget, undefined);
            assert.equal(body.temperature, undefined);
            assert.equal(body.topP, undefined);
            assert.equal(adapter.buildChatPayload({ ...task, reasoning: { mode: 'on' } }).createPayload.config.thinkingConfig.thinkingLevel, 'MEDIUM');
            assert.deepEqual(saved, before);
        }
    }
});
