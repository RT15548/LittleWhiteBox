import { SERVER_PLUGIN_BASE } from '../../../../shared/server-plugin/identity.js';
import { drawingRuntimeHeaders } from '../../shared/drawing-runtime-client.js';
import transport from './backend-transport-contract.cjs';
import { CHARACTER_REFERENCE_COPY } from './character-reference-files.js';

// Existing host route; authenticated file directories stay inside the runtime.
export async function prepareNovelReferenceBackend(getHeaders, signal) {
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timer = setTimeout(abort, 10000);
    try {
        const response = await fetch(`${SERVER_PLUGIN_BASE}${transport.path}`, {
            method: 'POST', headers: { ...getHeaders(), ...drawingRuntimeHeaders() },
            body: JSON.stringify({ operation: transport.prepareReferencesOperation }),
            signal: controller.signal,
        });
        if (!response.ok || (await response.json()).ok !== true) throw new Error(CHARACTER_REFERENCE_COPY.prepareFailed);
    } catch (cause) {
        if (signal?.aborted) throw cause;
        throw new Error(CHARACTER_REFERENCE_COPY.prepareFailed, { cause });
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', abort); }
}

// Cleanup only: failure leaves files for a later retry, never blocks a save.
// Read runs before jobs so a run-to-job handoff is visible in either response.
export async function hasPendingNovelReferenceWork(getHeaders) {
    for (const [path, field, active] of [
        ['/v1/draw-runs', 'runs', ['queued', 'planning', 'compiling']],
        ['/v1/jobs', 'jobs', ['queued', 'running', 'cooldown']],
    ]) {
        const response = await fetch(SERVER_PLUGIN_BASE + path, {
            headers: getHeaders(), cache: 'no-store', signal: AbortSignal.timeout(5000),
        });
        if (response.status === 404) continue; // Browser-only installation.
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = await response.json();
        if (!Array.isArray(body[field])) throw new Error('无法读取后台画图任务');
        if (body[field].some(task => ['novelai', 'openai', 'gemini'].includes(task.provider) && active.includes(task.state))) return true;
    }
    return false;
}
