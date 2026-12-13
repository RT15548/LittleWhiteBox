export const PLUGIN_UPDATE_STATUS = Object.freeze({
    AVAILABLE: 'available',
    CURRENT: 'current',
    FAILED: 'failed',
    UNKNOWN: 'unknown',
    UPDATED: 'updated',
});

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

    async function install() {
        const extensionType = getCachedExtensionType(extensionKey);
        if (extensionType !== 'local' && extensionType !== 'global') {
            return {
                status: PLUGIN_UPDATE_STATUS.FAILED,
                errorText: '无法确定 LittleWhiteBox 的安装位置',
            };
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
            return {
                status: PLUGIN_UPDATE_STATUS.FAILED,
                errorText: error instanceof Error ? error.message : '更新请求失败',
            };
        }

        if (!response.ok) {
            return {
                status: PLUGIN_UPDATE_STATUS.FAILED,
                errorText: await readErrorText(response),
            };
        }

        try {
            const data = await response.json();
            if (typeof data?.isUpToDate !== 'boolean') {
                return {
                    status: PLUGIN_UPDATE_STATUS.FAILED,
                    errorText: '酒馆返回了无法识别的更新结果',
                };
            }
            return {
                status: data.isUpToDate ? PLUGIN_UPDATE_STATUS.CURRENT : PLUGIN_UPDATE_STATUS.UPDATED,
                data,
            };
        } catch {
            return {
                status: PLUGIN_UPDATE_STATUS.FAILED,
                errorText: '酒馆返回了无法识别的更新结果',
            };
        }
    }

    return Object.freeze({ check, releaseNotes, install });
}
