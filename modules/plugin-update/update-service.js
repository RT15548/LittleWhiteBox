export const PLUGIN_UPDATE_STATUS = Object.freeze({
    AVAILABLE: 'available',
    CURRENT: 'current',
    FAILED: 'failed',
    UNKNOWN: 'unknown',
    UPDATED: 'updated',
});

const INSTALL_ERRORS = {
    403: '当前账号没有更新权限，请联系酒馆管理员。',
    404: '酒馆找不到小白X，请检查插件是否仍已安装。',
    500: '酒馆更新时出错，请重试。若仍然失败，请查看酒馆日志。',
};

function installFailure(message, cause) {
    const errorText = cause instanceof Error ? cause.message : cause;
    return { status: PLUGIN_UPDATE_STATUS.FAILED, message, errorText };
}

async function readErrorText(response) {
    try {
        return String(await response.text() || response.statusText || '').trim();
    } catch {
        return String(response?.statusText || '').trim();
    }
}

export function createPluginUpdateService({
    extensionFolderId,
    fetchImpl,
    getCachedExtensionType,
    getRequestHeaders,
}) {
    const extensionKey = `third-party/${extensionFolderId}`;
    const nativeExtensionId = `/${extensionFolderId}`;

    async function check() {
        const extensionType = getCachedExtensionType(extensionKey);
        if (extensionType !== 'local' && extensionType !== 'global') {
            return { status: PLUGIN_UPDATE_STATUS.UNKNOWN };
        }

        let response;
        try {
            response = await fetchImpl('/api/extensions/version', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify({
                    extensionName: nativeExtensionId,
                    global: extensionType === 'global',
                }),
            });
        } catch (error) {
            return {
                status: PLUGIN_UPDATE_STATUS.UNKNOWN,
                errorText: error instanceof Error ? error.message : '更新检查失败',
            };
        }

        if (!response.ok) {
            return {
                status: PLUGIN_UPDATE_STATUS.UNKNOWN,
                errorText: await readErrorText(response),
            };
        }

        try {
            const data = await response.json();
            if (typeof data?.isUpToDate !== 'boolean') {
                return { status: PLUGIN_UPDATE_STATUS.UNKNOWN };
            }
            return {
                status: data.isUpToDate ? PLUGIN_UPDATE_STATUS.CURRENT : PLUGIN_UPDATE_STATUS.AVAILABLE,
                data,
            };
        } catch {
            return { status: PLUGIN_UPDATE_STATUS.UNKNOWN };
        }
    }

    async function releaseNotes({ remoteUrl, currentBranchName }, currentVersion, signal) {
        const repository = remoteUrl?.match(/(?:^|[/@])github\.com[:/]([\w-]+\/LittleWhiteBox)(?:\.git)?\/?$/i)?.[1];
        if (!repository || currentBranchName !== 'main') return null;

        // The branch can advance before its Release is published. Only show that version's notes.
        const api = `https://api.github.com/repos/${repository}`;
        const manifest = await fetchImpl(`${api}/contents/manifest.json?ref=main`, {
            headers: { Accept: 'application/vnd.github.raw+json' },
            signal,
        });
        if (!manifest.ok) throw new Error(`GitHub manifest: HTTP ${manifest.status}`);
        const { version } = await manifest.json();
        if (!/^\d+\.\d+\.\d+$/.test(version) || version === currentVersion) return null;

        const response = await fetchImpl(`${api}/releases/tags/v${version}`, { signal });
        if (response.status === 404) return { version, body: '' };
        if (!response.ok) throw new Error(`GitHub Release: HTTP ${response.status}`);
        const release = await response.json();
        return { version, body: release.body?.trim() || '' };
    }

    async function install(initialCommit) {
        const extensionType = getCachedExtensionType(extensionKey);
        if (extensionType !== 'local' && extensionType !== 'global') {
            return installFailure('无法确定小白X的安装位置，请刷新页面后重试。');
        }

        let response;
        try {
            response = await fetchImpl('/api/extensions/update', {
                method: 'POST',
                headers: getRequestHeaders(),
                body: JSON.stringify({
                    extensionName: nativeExtensionId,
                    global: extensionType === 'global',
                }),
            });
        } catch (error) {
            return installFailure('未收到酒馆的更新结果，请检查连接后重试。', error);
        }

        if (!response.ok) {
            return installFailure(INSTALL_ERRORS[response.status] || '酒馆未能完成更新，请稍后重试。', await readErrorText(response));
        }

        let data;
        try {
            data = await response.json();
        } catch (error) {
            return installFailure('无法读取酒馆的更新结果，请重试。', error);
        }
        if (typeof data?.isUpToDate !== 'boolean') {
            return installFailure('酒馆返回的更新结果不完整，请重试。');
        }
        // 酒馆在拉取之前判断 isUpToDate。上次已写入但响应丢失时，重试仍需刷新旧页面。
        const changed = /^[a-f0-9]{40}$/.test(initialCommit) && /^[a-f0-9]{7}$/.test(data.shortCommitHash)
            && !initialCommit.startsWith(data.shortCommitHash);
        return {
            status: !data.isUpToDate || changed ? PLUGIN_UPDATE_STATUS.UPDATED : PLUGIN_UPDATE_STATUS.CURRENT,
            data,
        };
    }

    return Object.freeze({ check, releaseNotes, install });
}
