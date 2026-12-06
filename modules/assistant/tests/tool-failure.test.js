import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOL_RESULT_PAGE_CHARS } from '../../agent-core/runtime/tool-result-pages.js';
import { createWebResults } from '../../agent-core/runtime/web-results.js';
import { WEB_RESPONSE_BYTES } from '../../agent-core/web/http.js';
import { projectToolFailure } from '../app-src/runtime/tool-failure.js';
import { hostToolErrorFacts } from '../shared/host-tool-error.js';
import { createHostToolRequestController } from '../app-src/runtime/host-tool-requests.js';
import { callReadableWorkspaceTool } from '../shared/workspace-tool-paths.js';

// 大诊断不撑爆上下文；可取回的分页无需重跑操作，超出保留额度不伪装完整。代价：费用、重复写入。
test('large failure diagnostics are bounded, recoverable within the run budget, and explicit beyond it', () => {
    const results = createWebResults(() => 'fixture');
    const small = { ok: false, error: 'conflict', conflictPaths: ['local/a'] };
    assert.equal(projectToolFailure(results, small), small);
    const large = { ...small, conflictPaths: Array.from({ length: 20000 }, (_, i) => 'local/草稿/' + i) };
    const receipt = projectToolFailure(results, large);
    assert.equal(receipt.ok, false);
    assert.equal(receipt.error, 'conflict');
    let page = receipt.data, text = page.text;
    assert.ok(text.length <= TOOL_RESULT_PAGE_CHARS);
    while (page.nextOffset !== null) {
        page = results.read({ reference: page.reference, offset: page.nextOffset }).data;
        text += page.text;
    }
    assert.deepEqual(JSON.parse(text), large);
    const huge = projectToolFailure(results, { ...small, message: '错'.repeat(WEB_RESPONSE_BYTES + 1) });
    assert.equal(huge.data, undefined);
    assert.ok(huge.preview.length <= TOOL_RESULT_PAGE_CHARS);
    assert.equal(huge.omittedChars, huge.totalChars - huge.preview.length);
    assert.ok(JSON.stringify(huge).length < 2 * TOOL_RESULT_PAGE_CHARS);
    assert.equal(results.read({ reference: receipt.data.reference }).data.text, receipt.data.text);
});

// 卡素材冲突要保留可读路径、状态和错误码，不能把客户端配置或文件正文泄露给模型。
test('host exception carries the actionable facts across serialization without client settings', async () => {
    const source = Object.assign(new Error('asset changed'), { code: 'workspace_conflict', status: 409,
        conflictPaths: ['local/cards/%E6%B5%8B%E8%AF%95.png/avatar.png'], request: { apiKey: 'private-key' }, content: 'private-body' });
    const payload = structuredClone({ error: source.message, ...hostToolErrorFacts(source) });
    const requests = createHostToolRequestController({ describeError: error => error.message });
    const result = await callReadableWorkspaceTool('CardAssets', {}, () => {
        throw Object.assign(new Error(payload.error), hostToolErrorFacts(payload));
    }).catch(error => requests.buildToolFailureResult('CardAssets', {}, error));
    assert.deepEqual(result.conflictPaths, ['local/cards/测试.png/avatar.png']);
    assert.equal(result.error, source.code);
    assert.equal(result.status, 409);
    assert.equal(result.raw, source.message);
    assert.equal(JSON.stringify(result).includes('private-'), false);
});
