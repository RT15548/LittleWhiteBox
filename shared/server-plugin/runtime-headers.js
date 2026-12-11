import { DRAWING_RUNTIME_ID } from './runtime-build.js';

export function serverRuntimeHeaders() {
    const match = new URL(import.meta.url).pathname.match(/\/scripts\/extensions\/third-party\/([^/]+)\//);
    if (!match) throw new Error('无法确定小白盒安装目录');
    return { 'X-LWB-Extension': decodeURIComponent(match[1]), 'X-LWB-Runtime': DRAWING_RUNTIME_ID };
}
