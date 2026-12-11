import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { getAssistantToolDefinitions, TOOL_DEFINITIONS, TOOL_NAMES } from '../app-src/tooling.js';

import {
    AnthropicAdapter,
    buildAnthropicMessages,
    resolveAnthropicToolChoice,
} from '../../agent-core/adapters/anthropic.js';

const readTool = {
    type: 'function',
    function: {
        name: 'Read',
        description: 'Read a file.',
        parameters: { type: 'object', properties: {} },
    },
};

// Protocol / paid retries: request early argument delivery only for Assistant file writes
// on the streaming native Claude route, without mutating tool declarations used elsewhere.
test('only Assistant file writers opt into native Claude streamed input', () => {
    const config = { provider: 'anthropic', apiKey: 'fixture', model: 'fixture' };
    const adapter = new AnthropicAdapter(config);
    const task = { messages: [{ role: 'user', content: 'write' }], onStreamProgress() {} };
    const flagged = tools => tools.filter(tool => Object.hasOwn(tool, 'eager_input_streaming'));
    for (const role of ['main', 'delegate']) {
        const tools = getAssistantToolDefinitions({ providerConfig: config, role });
        const wire = adapter.buildRequestBody({ ...task, tools }).tools;
        assert.deepEqual(Object.fromEntries(flagged(wire).map(tool => [tool.name, tool.eager_input_streaming])),
            { [TOOL_NAMES.WRITE]: true, [TOOL_NAMES.APPLY_PATCH]: true });
        assert.deepEqual(flagged(adapter.buildRequestBody({ messages: task.messages, tools }).tools), []);
    }
    for (const provider of ['openai-compatible', 'sillytavern-claude', 'google', 'google-vertex']) {
        assert.deepEqual(flagged(getAssistantToolDefinitions({ providerConfig: { provider } })), []);
    }
    assert.deepEqual(flagged(adapter.buildRequestBody({ ...task, tools: TOOL_DEFINITIONS }).tools), []);
});

test('Anthropic adapter maps every shared tool choice mode', () => {
    assert.deepEqual(resolveAnthropicToolChoice('auto', [readTool]), { type: 'auto' });
    assert.deepEqual(resolveAnthropicToolChoice('required', [readTool]), { type: 'any' });
    assert.deepEqual(resolveAnthropicToolChoice('none', [readTool]), { type: 'none' });
    assert.deepEqual(resolveAnthropicToolChoice('Read', [readTool]), { type: 'tool', name: 'Read' });
    assert.throws(
        () => resolveAnthropicToolChoice('Write', [readTool]),
        /不存在的工具：Write/,
    );
});

test('Anthropic request sends tool_choice only when tools are present', () => {
    const adapter = new AnthropicAdapter({
        apiKey: 'test-key',
        baseUrl: 'https://anthropic.example',
        model: 'claude-test',
    });
    const withTools = adapter.buildRequestBody({
        messages: [{ role: 'user', content: 'read' }],
        tools: [readTool],
        toolChoice: 'required',
    });
    const withoutTools = adapter.buildRequestBody({
        messages: [{ role: 'user', content: 'answer' }],
        tools: [],
        toolChoice: 'required',
    });

    assert.deepEqual(withTools.tool_choice, { type: 'any' });
    assert.equal(withTools.tools.length, 1);
    assert.equal(Object.hasOwn(withoutTools, 'tools'), false);
    assert.equal(Object.hasOwn(withoutTools, 'tool_choice'), false);
});

test('Anthropic adaptive reasoning keeps mode, effort, and output visibility independent', () => {
    const adapter = new AnthropicAdapter({
        apiKey: 'test-key',
        baseUrl: 'https://anthropic.example',
        model: 'claude-opus-4-7',
    });
    const hiddenTask = {
        messages: [{ role: 'user', content: 'think' }],
        reasoning: { mode: 'on', effort: 'max', output: 'hide' },
    };
    const hiddenBody = adapter.buildRequestBody(hiddenTask);
    assert.deepEqual(hiddenBody.thinking, { type: 'adaptive', display: 'omitted' });
    assert.deepEqual(hiddenBody.output_config, { effort: 'max' });
    assert.deepEqual(adapter.inspectRequest(hiddenTask, { body: hiddenBody }).effectiveConfig, {
        reasoningRequestedMode: 'on',
        reasoningRequestedOutput: 'hide',
        reasoningProfileId: 'anthropic-adaptive',
        reasoningEffectiveMode: 'on',
        reasoningEffort: 'max',
        reasoningBudgetTokens: null,
        reasoningControlFields: {
            thinking: { type: 'adaptive', display: 'omitted' },
            output_config: { effort: 'max' },
        },
        reasoningOutputVisible: false,
    });

    const visibleBody = adapter.buildRequestBody({
        ...hiddenTask,
        reasoning: { ...hiddenTask.reasoning, output: 'show' },
    });
    assert.equal(visibleBody.thinking.display, 'summarized');

    const inheritBody = adapter.buildRequestBody({
        ...hiddenTask,
        reasoning: { mode: 'inherit', output: 'hide' },
    });
    assert.equal(Object.hasOwn(inheritBody, 'thinking'), false);

    const offBody = adapter.buildRequestBody({
        ...hiddenTask,
        reasoning: { mode: 'off', output: 'hide' },
    });
    assert.deepEqual(offBody.thinking, { type: 'disabled' });
});

test('Anthropic uses visible reasoning consistently when output is omitted', async () => {
    const adapter = new AnthropicAdapter({
        apiKey: 'test-key',
        baseUrl: 'https://anthropic.example',
        model: 'claude-opus-4-7',
    });
    let requestBody;
    adapter.client.messages.create = async (body) => {
        requestBody = body;
        return {
            model: 'claude-opus-4-7',
            stop_reason: 'end_turn',
            content: [
                { type: 'thinking', thinking: '默认可见的思考。' },
                { type: 'text', text: '完成。' },
            ],
        };
    };

    const result = await adapter.chat({
        messages: [{ role: 'user', content: 'think' }],
        reasoning: { mode: 'on', effort: 'high' },
    });

    assert.deepEqual(requestBody.thinking, { type: 'adaptive', display: 'summarized' });
    assert.deepEqual(result.thoughts, [{ label: '思考块', text: '默认可见的思考。' }]);
    assert.equal(result.requestInspection.effectiveConfig.reasoningRequestedOutput, 'show');
    assert.equal(result.requestInspection.effectiveConfig.reasoningOutputVisible, true);

    const offTask = {
        messages: [{ role: 'user', content: 'do not think' }],
        reasoning: { mode: 'off', output: 'show' },
    };
    const offBody = adapter.buildRequestBody(offTask);
    const offInspection = adapter.inspectRequest(offTask, { body: offBody });
    assert.deepEqual(offBody.thinking, { type: 'disabled' });
    assert.equal(offInspection.effectiveConfig.reasoningRequestedOutput, 'show');
    assert.equal(offInspection.effectiveConfig.reasoningOutputVisible, false);
    const offResult = await adapter.chat(offTask);
    assert.deepEqual(offResult.thoughts, []);
});

test('manual Claude exposes the actual budget and respects hidden thinking output', () => {
    const adapter = new AnthropicAdapter({
        apiKey: 'test-key',
        baseUrl: 'https://anthropic.example',
        model: 'claude-sonnet-4-5',
    });
    const task = {
        messages: [{ role: 'user', content: 'think' }],
        maxTokens: 16000,
        reasoning: { mode: 'on', effort: 'high', budgetTokens: 8192, output: 'hide' },
    };
    const inspection = adapter.inspectRequest(task);
    assert.deepEqual(inspection.effectiveConfig.reasoningControlFields, {
        thinking: { type: 'enabled', budget_tokens: 8192, display: 'omitted' },
    });
});

test('Anthropic preserves forced tool choice, switching off only incompatible manual thinking', () => {
    const adapter = new AnthropicAdapter({
        apiKey: 'test-key',
        baseUrl: 'https://anthropic.example',
        model: 'claude-sonnet-4-6',
    });
    const task = {
        messages: [{ role: 'user', content: 'plan' }],
        tools: [{
            type: 'function',
            function: {
                name: 'submit_scene_plan',
                description: 'Submit the plan.',
                parameters: { type: 'object', properties: {} },
            },
        }],
        toolChoice: 'required',
        temperature: 0.4,
        maxTokens: 1024,
        reasoning: { mode: 'on', effort: 'high', output: 'show' },
    };

    const body = adapter.buildRequestBody(task);
    assert.deepEqual(body.tool_choice, { type: 'any' });
    assert.deepEqual(body.thinking, { type: 'adaptive', display: 'summarized' });
    assert.deepEqual(body.output_config, { effort: 'high' });
    assert.equal(Object.hasOwn(body, 'temperature'), false);

    const inspection = adapter.inspectRequest(task, { body });
    assert.equal(inspection.notices, undefined);
    assert.equal(inspection.effectiveConfig.reasoningRequestedMode, 'on');
    assert.equal(inspection.effectiveConfig.reasoningEffectiveMode, 'on');
    assert.equal(inspection.effectiveConfig.reasoningOutputVisible, true);
    assert.deepEqual(inspection.effectiveConfig.reasoningControlFields, {
        thinking: { type: 'adaptive', display: 'summarized' },
        output_config: { effort: 'high' },
    });
    const manual = new AnthropicAdapter({ ...adapter.config, model: 'claude-sonnet-4-5' });
    const manualBody = manual.buildRequestBody(task);
    assert.deepEqual(manualBody.tool_choice, { type: 'any' });
    assert.deepEqual(manualBody.thinking, { type: 'disabled' });
    const manualInspection = manual.inspectRequest(task, { body: manualBody });
    assert.equal(manualInspection.notices.length, 1);
    assert.equal(manualInspection.effectiveConfig.reasoningRequestedMode, 'on');
    assert.equal(manualInspection.effectiveConfig.reasoningEffectiveMode, 'off');
});

test('Anthropic adapter groups consecutive tool results into one user message', () => {
    const messages = buildAnthropicMessages([
        { role: 'user', content: 'read two files' },
        {
            role: 'assistant',
            content: 'I will read them.',
            providerPayload: {
                anthropicContent: [
                    { type: 'text', text: 'I will read them.' },
                    { type: 'tool_use', id: 'call-1', name: 'Read', input: { filePath: 'book/one.md' } },
                    { type: 'tool_use', id: 'call-2', name: 'Read', input: { filePath: 'book/two.md' } },
                ],
            },
            tool_calls: [
                {
                    id: 'call-1',
                    type: 'function',
                    function: { name: 'Read', arguments: '{"filePath":"book/one.md"}' },
                },
                {
                    id: 'call-2',
                    type: 'function',
                    function: { name: 'Read', arguments: '{"filePath":"book/two.md"}' },
                },
            ],
        },
        { role: 'tool', tool_call_id: 'call-1', content: '{"ok":true,"content":"one"}' },
        { role: 'tool', tool_call_id: 'call-2', content: '{"ok":true,"content":"two"}' },
    ]);

    assert.equal(messages.length, 3);
    assert.equal(messages[1].role, 'assistant');
    assert.equal(messages[1].content.filter((block) => block.type === 'tool_use').length, 2);
    assert.deepEqual(messages[2], {
        role: 'user',
        content: [
            { type: 'tool_result', tool_use_id: 'call-1', content: '{"ok":true,"content":"one"}' },
            { type: 'tool_result', tool_use_id: 'call-2', content: '{"ok":true,"content":"two"}' },
        ],
    });
});

test('Anthropic adapter preserves native tool input instead of overwriting it with portable arguments', () => {
    const messages = buildAnthropicMessages([
        { role: 'user', content: 'write file' },
        {
            role: 'assistant',
            content: '',
            providerPayload: {
                anthropicContent: [
                    { type: 'text', text: 'I will write it.' },
                    { type: 'tool_use', id: 'call-write', name: 'Write', input: {} },
                ],
            },
            tool_calls: [{
                id: 'call-write',
                type: 'function',
                function: {
                    name: 'Write',
                    arguments: '{"filePath":"book/chapters/001.md","content":"正文"}',
                },
            }],
        },
        { role: 'tool', tool_call_id: 'call-write', content: '{"ok":true}' },
    ]);

    assert.equal(messages[1].role, 'assistant');
    assert.deepEqual(messages[1].content, [
        { type: 'text', text: 'I will write it.' },
        {
            type: 'tool_use',
            id: 'call-write',
            name: 'Write',
            input: {},
        },
    ]);
});

test('Anthropic adapter keeps a single tool result immediately after the tool use message', () => {
    const messages = buildAnthropicMessages([
        { role: 'user', content: 'read file' },
        {
            role: 'assistant',
            content: '',
            tool_calls: [{
                id: 'call-1',
                type: 'function',
                function: { name: 'Read', arguments: '{"filePath":"book/one.md"}' },
            }],
        },
        { role: 'tool', tool_call_id: 'call-1', content: '{"ok":true,"content":"one"}' },
        { role: 'assistant', content: 'Done.' },
    ]);

    assert.equal(messages.length, 4);
    assert.equal(messages[1].role, 'assistant');
    assert.equal(messages[2].role, 'user');
    assert.deepEqual(messages[2].content, [
        { type: 'tool_result', tool_use_id: 'call-1', content: '{"ok":true,"content":"one"}' },
    ]);
    assert.equal(messages[3].content[0].text, 'Done.');
});

test('Anthropic adapter streams tool draft arguments from input_json_delta events', async () => {
    const adapter = new AnthropicAdapter({
        apiKey: 'test-key',
        baseUrl: 'https://anthropic.example',
        model: 'claude-test',
    });
    const progress = [];
    adapter.client.messages.stream = () => {
        const stream = new EventEmitter();
        stream.finalMessage = async () => {
            stream.emit('text', 'I will read it.', 'I will read it.');
            stream.emit('streamEvent', {
                type: 'content_block_start',
                index: 1,
                content_block: { type: 'tool_use', id: 'call-read', name: 'Read', input: {} },
            });
            stream.emit('streamEvent', {
                type: 'content_block_delta',
                index: 1,
                delta: { type: 'input_json_delta', partial_json: '{"filePath":"memory/state.md"}' },
            });
            return {
                model: 'claude-test',
                stop_reason: 'tool_use',
                content: [
                    { type: 'text', text: 'I will read it.' },
                    { type: 'tool_use', id: 'call-read', name: 'Read', input: { filePath: 'memory/state.md' } },
                ],
            };
        };
        return stream;
    };

    const result = await adapter.chat({
        messages: [{ role: 'user', content: 'read state' }],
        tools: [{
            function: {
                name: 'Read',
                description: 'Read memory.',
                parameters: { type: 'object', properties: { filePath: { type: 'string' } } },
            },
        }],
        onStreamProgress: (snapshot) => progress.push(snapshot),
    });

    assert.equal(progress.some((snapshot) => snapshot.toolCallDraft === true), true);
    assert.equal(progress.some((snapshot) => snapshot.toolCalls?.[0]?.name === 'Read'), true);
    assert.equal(progress.some((snapshot) => String(snapshot.toolCalls?.[0]?.arguments || '').includes('memory/state.md')), true);
    assert.equal(progress.some((snapshot) => String(snapshot.text || '').includes('I will read it.')), true);
    assert.deepEqual(result.toolCalls, [{
        id: 'call-read',
        name: 'Read',
        arguments: '{"filePath":"memory/state.md"}',
    }]);
});
