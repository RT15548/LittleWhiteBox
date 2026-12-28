import { matchesConfigSave } from '../../agent-core/config.js';
import { observeAsyncCallback } from '../../../shared/common/async-errors.js';

export const SAVE_COPY = {
    saving: '正在保存…',
    checking: '正在后台核对，聊天暂用上次确认的设置。',
    savedEarlier: '上次提交的设置已保存，之后的修改仍在草稿中。',
    retry: '重新核对',
    unknown: '暂时无法确认保存结果，可重新核对或再次保存。',
    mismatch: '保存内容与当前配置不一致，请检查后重试。',
    failure: error => '保存失败：' + (error || '网络异常'),
};

const SAVE_TIMEOUT_MS = 5000;

// Only the foreground request owns the lock and its timer. The panel keeps
// one request per edited scope until a receipt or a read settles it.
export function createConfigSave({ state, panel, write, readBack, render, notify, offerFirstChoice }) {
    let timer;
    const findRequest = id => panel.pendingSaves().find(request => request.requestId === id);

    function showBackground() {
        const pending = panel.pendingSaves();
        const request = pending.find(item => item.retry) ?? pending.at(-1);
        if (!request) state.configSave = { status: 'idle', requestId: '', error: '' };
        else if (request.retry) {
            state.configSave = { status: 'error', requestId: request.requestId, error: SAVE_COPY.unknown, retry: true };
        } else {
            state.configSave = { status: 'checking', requestId: request.requestId, progress: SAVE_COPY.checking, error: '' };
        }
        render();
    }

    function finish(requestId, { config, error }) {
        const request = findRequest(requestId);
        if (!request) return;
        const previous = state.config;
        const { payload, message, background } = request;
        const visible = state.configSave.requestId === requestId;
        const latest = config && previous.updatedAt > config.updatedAt ? previous : config;
        const ok = !!latest && matchesConfigSave(latest, payload);
        if (latest && !ok) {
            panel.acceptSavedConfig(latest);
            error = SAVE_COPY.mismatch;
        }
        panel.completePresetSave(requestId, { ok, config: latest });
        if (!visible) {
            if (!ok) notify(error, false, true);
            return;
        }
        clearTimeout(timer);
        state.configSave = { status: ok ? 'success' : 'error', requestId, error: ok ? '' : error };
        const success = background && state.configDirty ? SAVE_COPY.savedEarlier : message;
        notify(ok ? success : error, ok);
        timer = setTimeout(showBackground, ok ? 1800 : 4200);
        if (ok && !background) offerFirstChoice(previous, payload.serviceEdit?.service);
    }

    async function verify(request) {
        const { requestId } = request;
        request.background = true;
        request.retry = false;
        showBackground();
        let config;
        try {
            config = await readBack();
        } catch {
            if (!findRequest(requestId)) return;
            request.retry = true;
            if (state.configSave.requestId === requestId) {
                showBackground();
                notify(SAVE_COPY.unknown, false);
            }
            return;
        }
        finish(requestId, { config });
    }

    const check = observeAsyncCallback(verify, { source: import.meta.url, operation: 'verifyConfigSave' });

    function start(request) {
        clearTimeout(timer);
        state.configSave = { status: 'saving', requestId: request.requestId, error: '' };
        // Service and web forms already show progress on their save buttons.
        const { selection, serviceEdit } = request.payload;
        if (selection || serviceEdit?.service === null || Object.hasOwn(request.payload, 'compactionPercent')) {
            state.configSave.progress = SAVE_COPY.saving;
        }
        timer = setTimeout(() => check(request), SAVE_TIMEOUT_MS);
        render();
        // The first edit may already be on disk. Only that exact version
        // is an additional valid baseline for a subsequent edit of this supplier.
        const payload = request.unconfirmed
            ? { serviceEdit: { ...serviceEdit, unconfirmed: request.unconfirmed } } : request.payload;
        write({ requestId: request.requestId, payload });
    }

    return {
        start,
        saved: ({ requestId, config }) => finish(requestId, { config }),
        failed: ({ requestId, error }) => finish(requestId, { error: SAVE_COPY.failure(error) }),
        retry() {
            const request = findRequest(state.configSave.requestId);
            if (request?.retry) check(request);
        },
    };
}
