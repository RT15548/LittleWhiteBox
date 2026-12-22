import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import db from '../shared/session-db.js';
import { createLocalSourceRecord } from '../shared/local-workspace-kernel.js';
import { CURRENT_SESSION_META_KEY as key } from '../shared/session-identity.js';
import { readBackup, replaceFromBackup } from '../backup/repository.js';
import { encodeBackup, decodeBackup } from '../backup/package.js';
import { readBackupBytes } from '../backup/transfer.js';
import { BACKUP_COPY } from '../backup/copy.js';
import { createSessionStore } from '../app-src/state/session-store.js';
import { strToU8, zipSync, unzipSync } from '../../../libs/fflate.mjs';

function chunkedResponse(headers) {
    const parts = [[11], [22, 33], [44]];
    return new Response(new ReadableStream({
        pull(controller) {
            if (parts.length) controller.enqueue(Uint8Array.from(parts.shift()));
            else controller.close();
        },
    }), { headers });
}

// 代理可以省略长度或在传输中压缩；交给解包的字节必须逐个一致（否则无法换设备）。
test('archive downloads preserve all chunks with fixed, missing or HTTP-compressed length', async () => {
    for (const headers of [{ 'Content-Length': '4' }, {}, { 'Content-Encoding': 'gzip', 'Content-Length': '2' }]) {
        const progress = [];
        const options = { maxBytes: 4, onDownload: (received, total) => progress.push([received, total]) };
        assert.deepEqual(await readBackupBytes(chunkedResponse(headers), options), Uint8Array.of(11, 22, 33, 44));
        // 只有与收到字节同口径的文件长度才能用作进度分母。
        assert.deepEqual(progress, headers['Content-Length'] === '4' ? [[0, 4], [1, 4], [3, 4], [4, 4]] : []);
    }
});

// 短包、超限和中断都必须在替换本机内容前失败（聊天或工作区可能丢失）。
test('archive downloads stop on incomplete, oversized and interrupted responses', async () => {
    for (const header of ['3', '5']) {
        await assert.rejects(readBackupBytes(chunkedResponse({ 'Content-Length': header }), { maxBytes: 5 }), { message: BACKUP_COPY.invalid });
    }
    for (const headers of [{ 'Content-Length': '4' }, {}, { 'Content-Encoding': 'gzip', 'Content-Length': '2' }]) {
        await assert.rejects(readBackupBytes(chunkedResponse(headers), { maxBytes: 3 }), { message: BACKUP_COPY.tooLarge });
    }
    for (const headers of [{ 'Content-Length': '4' }, {}]) {
        const stream = new ReadableStream({ start(controller) { controller.error(new Error('interrupted')); } });
        await assert.rejects(readBackupBytes(new Response(stream, { headers })));
    }
});

async function seed() {
    await db.delete(); await db.open();
    await db.meta.bulkPut([{ key, value: 'first' }, { key: 'other', value: 'local-only' }]);
    await db.sessions.put({ id: 'first', compactions: [{ summary: 'summary',
        plan: { steps: [{ content: '起草开场', status: 'in_progress' }], throughUser: true },
        turnStart: { planSteps: [{ content: '核对设定', status: 'in_progress' }], archivedSkillIds: [] },
    }], archivedSkillIds: ['skill'], mainUsage: { total: { inputTokens: 1000, cachedInputTokens: 800, reportedInputTokens: 1000 } } });
    await db.messages.bulkPut([
        { role: 'user', content: '资料', handoff: '位置' },
        { role: 'assistant', content: '', thoughts: [{label:'思考',text:'考虑'}],
            toolCalls: [{id:'call', name:'Read', arguments:'{}'}], providerPayload: { google: { thoughtSignature:'exact' } } },
        { role: 'tool', toolName:'Read', toolCallId:'call', content:'回执' },
    ].map((message, order) => ({ ...message, order, sessionId:'first' })));
    await db.plans.put({sessionId:'first',id:'plan',status:'pending',title:'work'});
    const rootPath = 'local/cards/';
    const src = createLocalSourceRecord({ sourceId:'cards',rootPath, directories:['人物','空目录'],files:[
        { path:rootPath+'人物/a.txt',content:'不同',originalContent:'原文' },
        { path:rootPath+'人物/a.png',kind:'image',blobId:'pic',mimeType:'image/png',sizeBytes:3 },
    ] });
    await db.workspace.put({ id:'main',localSources:[src],deletedCardFiles:[rootPath+'人物/旧.txt'],workspaceWidth:1270 });
    await db.workspaceImageBlobs.put({id:'pic',blob:new Blob([new Uint8Array([1,2,3])],{type:'image/png'})});
}

// 换设备接手：消息原始回放、计划、原文/改文、删除记录、空目录、原图一起换，设备设置不换（丢工作/错上下文）。
test('cross-device archive replaces exactly the assistant documents, survives reopen, and rejects late session saves', async () => {
    await seed();
    const source = await readBackup('first'), archive = await encodeBackup(source);
    assert.equal(source.data.mainUsage.total.cachedInputTokens, 800);
    assert.ok(!JSON.stringify(source.data).includes('workspaceWidth'));
    const state = { messages:[] };
    const stale = createSessionStore({state,createRequestId:()=>'',normalizeAttachments:x=>x||[],normalizeThoughtBlocks:x=>x||[],getActiveContextMessages:()=>state.messages});
    await stale.restoreSession();
    await db.workspace.update('main',{workspaceWidth:390});
    const next = await replaceFromBackup('first',decodeBackup(archive));
    assert.notEqual(next,'first');
    assert.equal((await stale.persistSession()).ok,false);
    assert.equal((await stale.clearSession()).ok,false);
    db.close(); await db.open();
    const restored = await readBackup(next);
    assert.deepEqual(restored.data, source.data);
    assert.deepEqual(new Uint8Array(await restored.blobs[0].arrayBuffer()),new Uint8Array([1,2,3]));
    assert.equal((await db.workspace.get('main')).workspaceWidth,390);
    assert.equal((await db.meta.get('other')).value,'local-only');
    assert.equal(await db.sessions.get('first'),undefined);
});

// 坏包或写到一半空间不足，都不能造成部分覆盖（聊天和图片不可逆丢失）。
test('damaged archive is rejected before writes; failure late in the replacement rolls back all tables', async t => {
    await seed();
    const prior = await readBackup('first'), archive = await encodeBackup(prior);
    const files = unzipSync(archive);
    files['images/0'][2] ^= 1;
    assert.throws(()=>decodeBackup(zipSync(files)));
    assert.throws(()=>decodeBackup(strToU8('error document')));
    const replacement = decodeBackup(archive);
    replacement.data.messages = [];
    replacement.data.localSources = [];
    replacement.blobs = [];
    t.mock.method(db.meta,'put',async()=>{throw new DOMException('fixture','QuotaExceededError');});
    await assert.rejects(replaceFromBackup('first',replacement));
    const after = await readBackup('first');
    assert.deepEqual(after.data,prior.data);
    assert.equal(after.blobs[0].size,3);
    assert.equal((await db.meta.get(key)).value,'first');
});
