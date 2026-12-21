import assert from 'node:assert/strict';
import test from 'node:test';

import { createPluginUpdateService, PLUGIN_UPDATE_STATUS } from '../update-service.js';

function jsonResponse(data, { status = 200, text = '', statusText = '' } = {}) {
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText,
        async json() {
            return data;
        },
        async text() {
            return text;
        },
    };
}

function createService(fetchImpl, cachedType = null) {
    return createPluginUpdateService({
        extensionFolderId: 'LittleWhiteBox',
        fetchImpl,
        getCachedExtensionType: () => cachedType,
        getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
    });
}

test('an unavailable host extension type leaves update state unknown without making a request', async () => {
    let requests = 0;
    const service = createService(async () => {
        requests++;
        return jsonResponse({ isUpToDate: false });
    });

    const result = await service.check();

    assert.equal(result.status, PLUGIN_UPDATE_STATUS.UNKNOWN);
    assert.equal(requests, 0);
});

test('version checks use the same external id and global scope as the native extension manager', async () => {
    let request = null;
    const service = createService(async (path, options) => {
        request = { path, body: JSON.parse(options.body) };
        return jsonResponse({ isUpToDate: false, currentCommitHash: 'old' });
    }, 'global');

    const result = await service.check();

    assert.equal(result.status, PLUGIN_UPDATE_STATUS.AVAILABLE);
    assert.deepEqual(request, {
        path: '/api/extensions/version',
        body: { extensionName: '/LittleWhiteBox', global: true },
    });
});

test('an up-to-date local repository resolves to current', async () => {
    const service = createService(async () => jsonResponse({ isUpToDate: true }), 'local');

    const result = await service.check();

    assert.equal(result.status, PLUGIN_UPDATE_STATUS.CURRENT);
});

test('release notes follow the installed repository and the version on main, including the publication gap', async () => {
    const source = { remoteUrl: 'https://github.com/RT15548/LittleWhiteBox.git', currentBranchName: 'main' };
    const api = 'https://api.github.com/repos/RT15548/LittleWhiteBox';
    const body = '### 🎨 画图\n\n- 新增画风参考图。';
    let published = false;
    const service = createService(async (url, options) => {
        if (url === api + '/contents/manifest.json?ref=main') {
            assert.deepEqual(options.headers, { Accept: 'application/vnd.github.raw+json' });
            return jsonResponse({ version: '3.4.2' });
        }
        assert.equal(url, api + '/releases/tags/v3.4.2');
        return published ? jsonResponse({ body }) : jsonResponse(null, { status: 404 });
    });

    assert.deepEqual(await service.releaseNotes(source, '3.4.1'), { version: '3.4.2', body: '' });
    published = true;
    assert.deepEqual(await service.releaseNotes(source, '3.4.1'), { version: '3.4.2', body });
    assert.equal(await service.releaseNotes(source, '3.4.2'), null);
});

test('a different branch or an unsupported remote never shows the official release notes', async () => {
    const service = createService(() => assert.fail('unexpected network request'));
    const source = { remoteUrl: 'https://github.com/RT15548/LittleWhiteBox', currentBranchName: 'dev' };
    assert.equal(await service.releaseNotes(source, '3.4.1'), null);
    assert.equal(await service.releaseNotes({ remoteUrl: 'local', currentBranchName: 'main' }, '3.4.1'), null);
});

test('installation uses the native update protocol and reports a pulled revision', async () => {
    let request = null;
    const service = createService(async (path, options) => {
        request = { path, body: JSON.parse(options.body) };
        return jsonResponse({ isUpToDate: false, shortCommitHash: 'abc1234' });
    }, 'local');

    const result = await service.install();

    assert.equal(result.status, PLUGIN_UPDATE_STATUS.UPDATED);
    assert.deepEqual(request, {
        path: '/api/extensions/update',
        body: { extensionName: '/LittleWhiteBox', global: false },
    });
});

// 安装已落盘但响应丢失时，重试必须让新版生效；版本未变化时不能打断聊天。
test('an up-to-date retry requests reload only when the installed revision changed since detection', async () => {
    const initial = 'a'.repeat(40);
    for (const [shortCommitHash, expected] of [
        ['bbbbbbb', PLUGIN_UPDATE_STATUS.UPDATED],
        [initial.slice(0, 7), PLUGIN_UPDATE_STATUS.CURRENT],
        [undefined, PLUGIN_UPDATE_STATUS.CURRENT],
    ]) {
        const service = createService(async () => jsonResponse({ isUpToDate: true, shortCommitHash }), 'local');
        assert.equal((await service.install(initial)).status, expected);
    }
});

test('installation preserves native update failures for diagnostics', async () => {
    const service = createService(
        async () => jsonResponse(null, { status: 403, text: 'Forbidden' }),
        'global',
    );

    const result = await service.install();

    assert.equal(result.status, PLUGIN_UPDATE_STATUS.FAILED);
    assert.equal(result.errorText, 'Forbidden');
});
