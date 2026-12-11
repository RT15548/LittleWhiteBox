const origin = window.location.origin;

export function postSettings(type, payload) {
    window.parent.postMessage({ type: `xb-tts:${type}`, payload }, origin);
}

export function listenSettings(handler) {
    // eslint-disable-next-line no-restricted-syntax -- Only the same-origin settings host can reply.
    window.addEventListener('message', event => {
        if (event.source !== window.parent || event.origin !== origin) return;
        const { type, payload } = event.data ?? {};
        if (typeof type === 'string' && type.startsWith('xb-tts:')) handler(type.slice(7), payload);
    });
}

export function createSettingsSession(onConfig) {
    const pending = new Map();
    let sequence = 0;
    listenSettings((type, payload) => {
        if (type === 'config') onConfig(payload, null);
        if (type !== 'config-saved' && type !== 'config-save-error') return;
        const request = pending.get(payload.requestId);
        if (!request) return;
        pending.delete(payload.requestId);
        if (type === 'config-saved') {
            onConfig(payload, request.patch);
            request.resolve(payload);
        } else request.reject(new Error(payload.message));
    });
    return {
        ready: () => postSettings('ready'),
        save(patch) {
            return new Promise((resolve, reject) => {
                const requestId = ++sequence;
                pending.set(requestId, { patch, resolve, reject });
                postSettings('save-config', { requestId, patch });
            });
        },
    };
}
