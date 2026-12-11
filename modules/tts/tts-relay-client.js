import { getHostRequestHeaders } from '../../shared/host-request-headers.js';
import { SERVER_PLUGIN_BASE } from '../../shared/server-plugin/identity.js';
import { serverRuntimeHeaders } from '../../shared/server-plugin/runtime-headers.js';

export const RELAY_COPY = Object.freeze({
    invalidAddress: '请输入有效的接口根地址。由酒馆发送时，请使用公开的 HTTPS 地址。',
    missing: '请安装或更新小白盒后端，再重启酒馆。',
    unavailable: '语音组件未能加载，请刷新页面后重试。',
    access: '酒馆拒绝了请求，请重新登录或刷新页面。',
    network: '酒馆连不上语音接口，请检查酒馆所在机器的网络。',
});

export async function requestTtsRelay(service, operation, payload, signal) {
    // The settings panel is a same-origin iframe; playback uses the current host.
    const host = globalThis.SillyTavern ?? globalThis.parent?.SillyTavern;
    const headers = host ? host.getContext().getRequestHeaders() : await getHostRequestHeaders();
    signal?.throwIfAborted();
    return fetch(`${SERVER_PLUGIN_BASE}/v1/services/${service}/${operation}`, {
        method: 'POST', headers: { ...headers, ...serverRuntimeHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), signal, credentials: 'same-origin', redirect: 'error',
    });
}

export function relayHostMessage(status, code, fallback) {
    if (code === 'service_operation_unavailable' || status === 404) return RELAY_COPY.missing;
    if (status === 401 || status === 403) return RELAY_COPY.access;
    if (status === 503) return RELAY_COPY.unavailable;
    return fallback;
}
