import test from 'node:test';
import assert from 'node:assert/strict';
import { createAssistantRuntime } from '../app-src/runtime.js';
import { TOOL_NAMES, formatToolResultDisplay, getAssistantToolDefinitions } from '../app-src/tooling.js';
import { parseApplyPatch } from '../../agent-core/tools/apply-patch.js';
import { loadWorkspaceHostTools } from './helpers/workspace-host.js';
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

function harness(t, role, sessionTransport, responses, host, delegateResponses = []) {
    t.mock.method(console, 'info', () => {});
    const sources = upsertLocalSourceFile([], path, original).nextSources;
    const run = { id: 'json-fixture', controller: new AbortController(), toolRequestIds: new Set(), workspaceBaseline: sources };
    const state = { activeRun: run, localSources: sources, messages: [{ role: 'user', content: '修改测试文件' }],
    };
    const pendingToolCalls = new Map(), dispatched = [], requests = [];
    const queues = {
        main: role === 'main' ? [...responses] : [
            { toolCalls: [{ id: 'delegate', name: TOOL_NAMES.DELEGATE_RUN, arguments: JSON.stringify({ task: '修改测试文件' }) }] }, done,
        ],
        delegate: role === 'delegate' ? [...responses] : [...delegateResponses],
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
                    const reply = queues[target].shift();
                    if (reply.streamSnapshot) request.onStreamProgress?.(reply.streamSnapshot);
                    return reply;
                },
            };
        },
        post(type, payload) {
            if (type !== 'xb-assistant:tool-call') return;
            dispatched.push(payload);
            if (host) {
                void host(payload.name, payload.arguments, { localSources: state.localSources,
                    onLocalSourcesUpdated: sources => { state.localSources = sources; } })
                    .then(result => pendingToolCalls.get(payload.requestId).resolve(result),
                        error => pendingToolCalls.get(payload.requestId).reject(error));
                return;
            }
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

// A rejected patch must leave the file intact and allow the model to finish by another method.
for (const role of ['main', 'delegate']) for (const session of [false, true]) test(`${role}: repeated patch failures allow a correction (session=${session})`, async t => {
    const host = await loadWorkspaceHostTools();
    const bad = JSON.stringify({ files: [{ path, edits: [{ oldString: '他说"错字"', newString: 'bad' }] }] });
    const h = harness(t, role, session, [
        { toolCalls: [call('initial', valid)] },
        { toolCalls: [call('bad-1', bad)] },
        { toolCalls: [{ id: 'read', name: 'Read', arguments: JSON.stringify({ filePath: path, scope: 'local' }) }] },
        { toolCalls: [call('bad-2', bad)] },
        { toolCalls: [call('fix', JSON.stringify({ files: [{ path, edits: [{ startLine: 2, endLine: 2, newString: '已修正' }] }] }))] },
        done,
    ], host);
    await h.start();
    const requests = h.requests.filter(r => r.role === role);
    assert.equal(requests.length, 6);
    for (const i of [2, 4]) {
        const req = requests[i].request;
        const failure = req.toolResponses?.at(-1)?.response ?? JSON.parse(req.messages.at(-1).content);
        assert.equal(failure.error, 'missing_block_match');
        assert.ok(failure.issue.candidates.length);
        assert.equal(requests[i].content, replacement);
    }
    assert.equal(workspaceAdapter.findFile(h.state.localSources, path).content, '她说"随便"\n已修正');
    assert.equal(h.state.messages.at(-1).content, done.text);
});

test('a delegate following a failed patch in the same batch can complete its work', async t => {
    const bad = valid.replace(original, 'missing');
    const h = harness(t, 'main', true, [
        { toolCalls: [call('first', bad)] },
        { toolCalls: [call('again', bad), { id: 'delegate', name: TOOL_NAMES.DELEGATE_RUN, arguments: '{"task":"review"}' }] },
        done,
    ], await loadWorkspaceHostTools(), [{ toolCalls: [call('correct', valid)] }, done]);
    await h.start();
    assert.equal(workspaceAdapter.findFile(h.state.localSources, path).content, replacement);
    assert.equal(JSON.parse(h.state.messages.find(m => m.toolName === TOOL_NAMES.DELEGATE_RUN).content).ok, true);
});

test('a screenshot from a finished turn leaves the next text-only tool loop incremental', async t => {
    const h = harness(t, 'main', true, [{ toolCalls: [call('patch', valid)] }, done]);
    h.state.messages.unshift({ role: 'user', content: '看页面' },
        { role: 'assistant', content: '', toolCalls: [{ id: 'shot', name: 'InspectPage', arguments: '{"action":"screenshot"}' }] },
        { role: 'tool', toolCallId: 'shot', toolName: 'InspectPage', content: JSON.stringify({ ok: true, action: 'screenshot', screenshot: { id: 'expired', label: 'old' } }) },
        { role: 'assistant', content: '看过了。' });
    await h.start();
    assert.equal(h.requests.length, 2);
    assert.match(JSON.stringify(h.requests[0].request.messages), /image unavailable/);
    assert.equal(h.requests[1].request.messages, undefined);
    assert.equal(h.requests[1].request.toolResponses[0].id, 'patch');
});

// A rejected batch must neither change files nor poison the next wire request; earlier writes stay committed.
for (const role of ['main', 'delegate']) for (const session of [false, true]) test(`${role}: a rejected batch gets one clean correction request (session=${session})`, async t => {
    const bad = session ? '{"secret":"BAD_ARGUMENT_BYTES' : '{}{"secret":"BAD_ARGUMENT_BYTES"}';
    const batch = { text: '准备修改第二处。', completion: session ? 'incomplete' : 'complete', truncated: session,
        toolCalls: [call('skipped-sibling', valid), call('bad', bad)], providerPayload: { marker: 'BAD_PROVIDER_PAYLOAD' } };
    const fixed = JSON.stringify({ files: [{ path, edits: [{ oldString: replacement, newString: '已修正' }] }] });
    const h = harness(t, role, session, [{ toolCalls: [call('committed', valid)] }, batch, { toolCalls: [call('corrected', fixed)] }, done]);
    await h.start();
    const requests = h.requests.filter(entry => entry.role === role);
    assert.equal(requests.length, 4);
    const correction = requests[2].request;
    assert.equal(correction.toolResponses, undefined);
    assert.equal(correction.messages.at(-1).role, 'user');
    assert.match(correction.messages.at(-1).content, /apply_patch/);
    assert.equal(correction.messages.at(-1).content.includes('输出上限'), session);
    assert.equal(correction.messages.at(-1).content.includes('额外内容'), !session);
    assert.ok(correction.messages.some(m => m.role === 'tool' && m.tool_call_id === 'committed'));
    for (const snapshot of [correction, h.state.messages]) assert.doesNotMatch(JSON.stringify(snapshot), /BAD_ARGUMENT_BYTES|BAD_PROVIDER_PAYLOAD|skipped-sibling/);
    assert.equal(requests[2].content, replacement);
    assert.equal(requests[3].content, '已修正');
    assert.equal(h.dispatched.length, 2);
    assert.equal(h.state.messages.filter(m => m.role === 'user').length, 1);
});

// The main loop must not buy a correction for a broken stream. Delegates still own one correction.
for (const role of ['main', 'delegate']) test(`${role}: a broken tool stream stops without claiming an output limit or changing the workspace`, async t => {
    const rejected = { completion: 'incomplete', streamSnapshot: { text: '', thoughts: [] }, toolCalls: [call('missing-finish', '{"secret":"BAD_ARGUMENT_BYTES')] };
    const h = harness(t, role, true, [rejected, rejected]);
    if (role === 'main') {
        t.mock.method(console, 'error', () => {});
        await assert.rejects(h.start(), e => e.cause?.code === 'AGENT_TOOL_ARGUMENTS_INVALID');
    } else {
        await h.start();
        const receipt = JSON.parse(h.state.messages.find(m => m.toolName === TOOL_NAMES.DELEGATE_RUN).content);
        assert.equal(receipt.status, 'failed');
        assert.doesNotMatch(receipt.error, /BAD_ARGUMENT_BYTES|输出上限/);
    }
    const requests = h.requests.filter(entry => entry.role === role);
    assert.equal(requests.length, role === 'main' ? 1 : 2);
    if (role === 'main') assert.deepEqual(h.state.messages.map(m => m.role), ['user']);
    else assert.doesNotMatch(requests[1].request.messages.at(-1).content, /输出上限|额外内容|BAD_ARGUMENT_BYTES/);
    assert.equal(h.dispatched.length, 0);
    assert.equal(workspaceAdapter.findFile(h.state.localSources, path).content, original);
});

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

// 错参绝不能覆盖文件或让模型去查索引；明确的空正文仍应保存。代价：原稿丢失。
for (const role of ['main', 'delegate']) test(`${role}: invalid read/write options do not dispatch; explicit empty text clears the file`, async t => {
    const host = await loadWorkspaceHostTools();
    const action = (name, args) => ({ id: name, name, arguments: JSON.stringify(args) });
    const h = harness(t, role, true, [
        { toolCalls: [action('Write', { filePath: path, text: 'private-file-content' }), action('Read', { filename: path })] },
        { toolCalls: [action('Write', { filePath: path, content: '' })] }, done,
    ], host);
    await h.start();
    const requests = h.requests.filter(entry => entry.role === role);
    const [write, read] = requests[1].request.toolResponses.map(item => item.response);
    for (const [receipt, missing, unknown] of [[write, 'content', 'text'], [read, 'filePath', 'filename']]) {
        assert.equal(receipt.executed, false);
        assert.ok(receipt.issues.some(issue => issue.path === missing && issue.code === 'required'));
        assert.ok(receipt.issues.some(issue => issue.path === unknown && issue.expected.fields.includes(missing)));
    }
    assert.equal(JSON.stringify(write).includes('private-file-content'), false);
    assert.equal(requests[1].content, original);
    assert.equal(requests[2].content, '');
    assert.equal(h.dispatched.length, 1);
});
