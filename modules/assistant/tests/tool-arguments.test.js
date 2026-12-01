import test from 'node:test';
import assert from 'node:assert/strict';
import { createAssistantRuntime } from '../app-src/runtime.js';
import { TOOL_NAMES, formatToolResultDisplay, getAssistantToolDefinitions } from '../app-src/tooling.js';
import { parseApplyPatch } from '../../agent-core/tools/apply-patch.js';
import { runPatchValidationAndApply } from '../../agent-core/tools/apply-patch-execution.js';
import {
    findLocalSourceFileByPath, getWritableLocalPathError, moveLocalSourceFile,
    normalizeWritableLocalPath, removeLocalSourceFile, upsertLocalSourceFile,
} from '../shared/local-workspace-kernel.js';

const path = 'local/quote.txt';
const original = '原文';
const replacement = '她说"随便"\n他说"我就是想"';
const patch = { files: [{ path, edits: [{ oldString: original, newString: replacement }] }] };
const valid = JSON.stringify(patch);
const invalid = valid.replaceAll('\\"', '"');
const call = (id, argumentsText) => ({ id, name: TOOL_NAMES.APPLY_PATCH, arguments: argumentsText });
const done = { text: '完成。' };
const workspaceAdapter = {
    normalizePath: normalizeWritableLocalPath, getPathError: getWritableLocalPathError,
    findFile: (sources, filePath) => findLocalSourceFileByPath(filePath, sources),
    addFile: upsertLocalSourceFile, writeFile: upsertLocalSourceFile,
    removeFile: removeLocalSourceFile, moveFile: moveLocalSourceFile,
};

function harness(t, role, sessionTransport, responses) {
    t.mock.method(console, 'info', () => {});
    const sources = upsertLocalSourceFile([], path, original).nextSources;
    const run = { id: 'json-fixture', controller: new AbortController(), toolRequestIds: new Set(), workspaceBaseline: sources };
    const state = { activeRun: run, localSources: sources, messages: [{ role: 'user', content: '修改测试文件' }],
        archivedSkillIds: role === 'delegate' ? ['builtin-planning'] : [] };
    const pendingToolCalls = new Map(), dispatched = [], requests = [];
    const queues = {
        main: role === 'main' ? [...responses] : [
            { toolCalls: [{ id: 'delegate', name: TOOL_NAMES.DELEGATE_RUN, arguments: JSON.stringify({ task: '修改测试文件' }) }] }, done,
        ],
        delegate: role === 'delegate' ? [...responses] : [],
    };
    let sequence = 0;
    const runtime = createAssistantRuntime({
        state, TOOL_NAMES, pendingToolCalls, pendingApprovals: new Map(),
        render() {}, persistSession() {}, createRequestId: () => 'json-' + ++sequence,
        safeJsonParse(text, fallback = {}) { try { return JSON.parse(text || '{}'); } catch { return fallback; } },
        describeError: error => error.message, formatToolResultDisplay,
        normalizeAttachments: () => [], normalizeThoughtBlocks: () => [], buildUserContentParts: message => message.content,
        getActiveProviderConfig: () => ({ provider: 'openai-compatible' }),
        getDelegateProviderConfig: () => ({ provider: 'openai-compatible', model: 'delegate-fixture' }),
        getToolDefinitions: options => getAssistantToolDefinitions(options),
        SYSTEM_PROMPT: 'Fixture', MAX_CONTEXT_TOKENS: 100000, SUMMARY_TRIGGER_TOKENS: 90000, REQUEST_TIMEOUT_MS: 1000,
        isAbortError: error => error.name === 'AbortError',
        createAdapter(config) {
            const target = config.model === 'delegate-fixture' ? 'delegate' : 'main';
            return {
                supportsSessionToolLoop: sessionTransport,
                async chat(request) {
                    requests.push({ role: target, request: structuredClone({
                        messages: request.messages, toolResponses: request.toolResponses,
                    }), content: workspaceAdapter.findFile(state.localSources, path).content });
                    assert.ok(queues[target].length, 'No unplanned model requests');
                    return queues[target].shift();
                },
            };
        },
        post(type, payload) {
            if (type !== 'xb-assistant:tool-call') return;
            dispatched.push(payload);
            const { nextState, ...result } = runPatchValidationAndApply(parseApplyPatch(payload.arguments), state.localSources, workspaceAdapter);
            state.localSources = nextState;
            pendingToolCalls.get(payload.requestId).resolve(result);
        },
    });
    return { state, dispatched, requests, start: () => runtime.runAssistantLoop(run) };
}

// 验收：非法 JSON 返回可供模型纠正的解析错误，跳过该调用，同批正常调用继续。代价：误改文件、协议失配。
// 验收：正确转义后重试，写入内容逐字保留。代价：文件内容损坏。
for (const role of ['main', 'delegate']) for (const sessions of [false, true]) {
    test(`${role}: invalid JSON reports its cause and a corrected retry preserves text (sessions=${sessions})`, async t => {
        const other = call('other', JSON.stringify({ files: [{ path: 'local/other.txt', content: 'normal' }] }));
        const h = harness(t, role, sessions, [
            { toolCalls: [call('bad', invalid), other] },
            { toolCalls: [call('corrected', valid)] },
            done,
        ]);
        await h.start();
        const requests = h.requests.filter(entry => entry.role === role);
        const request = requests[1].request;
        const receipts = request.toolResponses || request.messages.filter(message => message.role === 'tool')
            .map(message => ({ id: message.tool_call_id, response: JSON.parse(message.content) }));
        const bad = receipts.find(message => message.id === 'bad').response;
        assert.equal(bad.ok, false);
        assert.equal(bad.error, 'AGENT_TOOL_ARGUMENTS_INVALID');
        assert.equal(bad.toolName, TOOL_NAMES.APPLY_PATCH);
        let parserMessage;
        try { JSON.parse(invalid); } catch (error) { parserMessage = error.message; }
        assert.equal(bad.raw, parserMessage);
        const display = formatToolResultDisplay({ toolName: TOOL_NAMES.APPLY_PATCH, content: JSON.stringify(bad) });
        assert.equal(display.summary, bad.message);
        assert.equal(display.details, parserMessage);
        assert.equal(receipts.find(message => message.id === 'other').response.ok, true);
        assert.equal(requests[1].content, original);
        assert.equal(requests[2].content, replacement);
        assert.equal(h.dispatched.length, 2);
        assert.deepEqual(h.dispatched[1].arguments, patch);
        assert.equal(workspaceAdapter.findFile(h.state.localSources, path).content, replacement);
        if (role === 'main') {
            const savedCall = h.state.messages.flatMap(message => message.toolCalls || []).find(tool => tool.id === 'bad');
            assert.equal(savedCall.arguments, invalid);
        }
    });
}

// 验收：合法空对象、空 files 和省略参数保留补丁自身的字段校验。代价：协议失配、调用中断。
for (const role of ['main', 'delegate']) test(`${role}: empty arguments retain tool validation`, async t => {
    const h = harness(t, role, false, [
        { toolCalls: [call('empty', '{}'), call('files', '{"files":[]}'), call('omitted', '')] }, done,
    ]);
    await h.start();
    const request = h.requests.filter(entry => entry.role === role)[1].request;
    const results = request.messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content));
    assert.equal(results.length, 3);
    assert.ok(results.every(result => result.error === 'apply_patch_invalid_input'));
    assert.equal(h.dispatched.length, 0);
    assert.equal(workspaceAdapter.findFile(h.state.localSources, path).content, original);
});
